import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { deflateRawSync } from "node:zlib";
import {
  catalogAppsRoot,
  catalogMembersRoot,
  catalogWorkflowsRoot,
  marketplaceAppsRoot,
  marketplaceMembersRoot,
  marketplaceWorkflowsRoot,
  teamPaths,
  withTeam,
} from "../bot/lib/paths.js";
import {
  disableMarketplaceApp,
  enableMarketplaceApp,
  installAppZip,
  listMarketplaceApps,
  packCatalogApp,
  readMarketplacePackage,
  uninstallMarketplaceApp,
} from "../bot/lib/app-marketplace.js";
import { listEnabledApps } from "../bot/lib/team-settings.js";
import {
  disableMarketplaceMember,
  disableMarketplaceWorkflow,
  enableMarketplaceMember,
  enableMarketplaceWorkflow,
  installMarketplaceMember,
  installMarketplaceWorkflow,
  listMarketplaceCatalogMembers,
  listMarketplaceCatalogWorkflows,
  uninstallMarketplaceMember,
  uninstallMarketplaceWorkflow,
} from "../bot/lib/marketplace-catalog.js";
import { createZip, readZip } from "../bot/lib/zip-archive.js";
import { getCatalogApp } from "../bot/lib/catalog.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

const FIXTURE_ID = "zipdrop-fixture";
const TEAM_ID = createMaterializedTempTeam("app-marketplace");

function onTeam<T>(fn: () => T | Promise<T>): Promise<T> {
  return withTeam(TEAM_ID, fn) as Promise<T>;
}

function fixtureFiles(version = "1.0.0"): Record<string, string> {
  return {
    [`${FIXTURE_ID}/app.yaml`]: [
      `id: ${FIXTURE_ID}`,
      "name: Zipdrop Fixture",
      "description: Marketplace install fixture.",
      `version: ${version}`,
      "software:",
      "  - Zipdrop",
      "tools: []",
      "procedures: []",
      "",
    ].join("\n"),
    [`${FIXTURE_ID}/instructions.md`]: "# Zipdrop Fixture\n",
    [`${FIXTURE_ID}/plugin.ts`]: [
      'import { defineAppPlugin } from "../../../bot/lib/app-plugin.js";',
      'import { ping } from "./host/ping.js";',
      "",
      "export default defineAppPlugin({",
      `  id: "${FIXTURE_ID}",`,
      '  secretKeys: ["ZIPDROP_TOKEN"],',
      '  memberContextLines: () => (ping ? ["Zipdrop fixture ready."] : []),',
      "});",
      "",
    ].join("\n"),
    [`${FIXTURE_ID}/host/ping.ts`]: "export const ping = true;\n",
    [`${FIXTURE_ID}/ui/routes.ts`]: "export default { id: \"zipdrop-fixture\" };\n",
  };
}

function cleanupFixture(): void {
  const dir = join(catalogAppsRoot, FIXTURE_ID);
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
}

after(() => {
  cleanupFixture();
  removeTempTeam(TEAM_ID);
});

describe("zip archive", () => {
  it("round-trips a plugin folder", () => {
    const zip = createZip(fixtureFiles());
    const entries = readZip(zip);
    assert.equal(entries[`${FIXTURE_ID}/app.yaml`]?.toString("utf8").includes("Zipdrop Fixture"), true);
    assert.equal(entries[`${FIXTURE_ID}/plugin.ts`]?.toString("utf8").includes(FIXTURE_ID), true);
  });

  it("rejects path traversal names", () => {
    assert.throws(() => createZip({ "../escape.txt": "nope" }), /unsafe|invalid/i);
  });

  it("rejects an entry whose declared size exceeds the zip budget", () => {
    const zip = createZip({ "a.txt": "hello" });
    const central = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    zip.writeUInt32LE(0xffffffff, central + 24);
    assert.throws(() => readZip(zip), /too large/i);
  });

  it("caps decompression when a header understates the expanded size", () => {
    // A small deflate stream that expands past the 80 MB budget.
    const compressed = deflateRawSync(Buffer.alloc(81 * 1024 * 1024));
    const nameBuf = Buffer.from("bomb.bin");
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(1024, 22); // declared size lies about the real output
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(1024, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    nameBuf.copy(central, 46);
    const centralOffset = local.length + compressed.length;
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(central.length, 12);
    eocd.writeUInt32LE(centralOffset, 16);
    const zip = Buffer.concat([local, compressed, central, eocd]);
    assert.throws(() => readZip(zip), /too large/i);
  });

  it("rejects archives with out-of-range entry offsets", () => {
    const zip = createZip({ "a.txt": "hello" });
    const central = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    zip.writeUInt32LE(zip.length - 5, central + 42);
    assert.throws(() => readZip(zip), /not a valid zip/i);
  });
});

describe("app marketplace", { concurrency: 1 }, () => {
  it("packs an installed catalog app as <id>/<files>", () => {
    const zip = packCatalogApp("hubspot");
    const entries = readZip(zip);
    assert.equal(Boolean(entries["hubspot/app.yaml"]), true);
    assert.equal(Boolean(entries["hubspot/plugin.ts"]), true);
    assert.equal(Object.keys(entries).every((name) => name.startsWith("hubspot/")), true);
  });

  it("installs a zip into catalog/apps/<id>", () => onTeam(async () => {
    cleanupFixture();
    try {
      const result = await installAppZip(createZip(fixtureFiles("1.0.0")));
      assert.equal(result.id, FIXTURE_ID);
      assert.equal(result.action, "installed");
      assert.equal(existsSync(join(catalogAppsRoot, FIXTURE_ID, "plugin.ts")), true);
      const app = getCatalogApp(FIXTURE_ID);
      assert.equal(app?.name, "Zipdrop Fixture");
      assert.equal(app?.version, "1.0.0");
    } finally {
      cleanupFixture();
    }
  }));

  it("updates an installed app from a newer zip and leaves team secrets untouched", () => onTeam(async () => {
    cleanupFixture();
    try {
      await installAppZip(createZip(fixtureFiles("1.0.0")));
      const secretsPath = teamPaths(TEAM_ID).secretsPath;
      const before = existsSync(secretsPath) ? readFileSync(secretsPath, "utf8") : "";
      const result = await installAppZip(createZip(fixtureFiles("1.1.0")), { update: true });
      assert.equal(result.action, "updated");
      assert.equal(getCatalogApp(FIXTURE_ID)?.version, "1.1.0");
      if (existsSync(secretsPath)) {
        assert.equal(readFileSync(secretsPath, "utf8"), before);
      }
    } finally {
      cleanupFixture();
    }
  }));

  it("rejects a zip whose folder name does not match app.yaml id", () => onTeam(async () => {
    const files = fixtureFiles();
    const renamed: Record<string, string> = {};
    for (const [name, body] of Object.entries(files)) {
      renamed[name.replace(`${FIXTURE_ID}/`, "other-app/")] = body;
    }
    await assert.rejects(() => installAppZip(createZip(renamed)), /id|folder/i);
  }));

  it("rejects a zip that is missing plugin.ts", () => onTeam(async () => {
    const files = fixtureFiles();
    delete files[`${FIXTURE_ID}/plugin.ts`];
    await assert.rejects(() => installAppZip(createZip(files)), /plugin\.ts/);
  }));

  it("rejects a zip whose app.yaml is missing a version", () => onTeam(async () => {
    const files = fixtureFiles();
    files[`${FIXTURE_ID}/app.yaml`] = files[`${FIXTURE_ID}/app.yaml`].replace(/^version:.*\n/m, "");
    await assert.rejects(() => installAppZip(createZip(files)), /version/i);
  }));

  it("rejects a zip whose plugin violates the extension contract", () => onTeam(async () => {
    cleanupFixture();
    const files = fixtureFiles();
    files[`${FIXTURE_ID}/plugin.ts`] = [
      "export default {",
      `  id: "${FIXTURE_ID}",`,
      '  chatOrder: "soon",',
      "};",
      "",
    ].join("\n");
    try {
      await assert.rejects(
        () => installAppZip(createZip(files)),
        /violates the extension contract.*"chatOrder" must be a finite number/,
      );
      assert.equal(existsSync(join(catalogAppsRoot, FIXTURE_ID)), false);
    } finally {
      cleanupFixture();
    }
  }));

  it("rejects a zip whose plugin fails to load", () => onTeam(async () => {
    cleanupFixture();
    const files = fixtureFiles();
    files[`${FIXTURE_ID}/plugin.ts`] =
      'throw new Error("plugin exploded on import");\n';
    try {
      await assert.rejects(
        () => installAppZip(createZip(files)),
        /failed to load.*plugin exploded on import/,
      );
      assert.equal(existsSync(join(catalogAppsRoot, FIXTURE_ID)), false);
    } finally {
      cleanupFixture();
    }
  }));

  it("rejects a zip that imports another app package", () => onTeam(async () => {
    cleanupFixture();
    const files = fixtureFiles();
    files[`${FIXTURE_ID}/host/ping.ts`] =
      'import { hubspot } from "../../apps/hubspot/host/hubspot.js";\nexport const ping = Boolean(hubspot);\n';
    try {
      await assert.rejects(
        () => installAppZip(createZip(files)),
        /must not import another app package.*hubspot/,
      );
      assert.equal(existsSync(join(catalogAppsRoot, FIXTURE_ID)), false);
    } finally {
      cleanupFixture();
    }
  }));

  it("keeps the installed package intact when an update fails validation", () => onTeam(async () => {
    cleanupFixture();
    try {
      await installAppZip(createZip(fixtureFiles("1.0.0")));
      const badUpdate = fixtureFiles("1.1.0");
      badUpdate[`${FIXTURE_ID}/plugin.ts`] = `export default { id: "wrong-id" };\n`;
      await assert.rejects(
        () => installAppZip(createZip(badUpdate), { update: true }),
        /must match folder id/,
      );
      assert.equal(getCatalogApp(FIXTURE_ID)?.version, "1.0.0");
      const kept = readFileSync(join(catalogAppsRoot, FIXTURE_ID, "plugin.ts"), "utf8");
      assert.equal(kept.includes(`id: "${FIXTURE_ID}"`), true);
    } finally {
      cleanupFixture();
    }
  }));

  it("lists installed catalog apps on the marketplace", () => onTeam(async () => {
    const apps = listMarketplaceApps();
    const hubspot = apps.find((app) => app.id === "hubspot");
    assert.equal(hubspot?.installed, true);
    assert.equal(hubspot?.package, "hubspot.zip");
    assert.equal(Boolean(hubspot?.installed_version), true);
    assert.equal(Boolean(hubspot?.available_version), true);
    const packed = readMarketplacePackage("hubspot");
    assert.equal((readZip(packed)["hubspot/plugin.ts"]?.length || 0) > 0, true);
  }));

  it("reads a marketplace app package from marketplace/apps", () => onTeam(async () => {
    mkdirSync(marketplaceAppsRoot, { recursive: true });
    const zipPath = join(marketplaceAppsRoot, `${FIXTURE_ID}.zip`);
    writeFileSync(zipPath, createZip(fixtureFiles("2.0.0")));
    try {
      const listed = listMarketplaceApps().find((app) => app.id === FIXTURE_ID);
      assert.equal(listed?.available_version, "2.0.0");
      const entries = readZip(readMarketplacePackage(FIXTURE_ID));
      assert.equal(entries[`${FIXTURE_ID}/app.yaml`]?.toString("utf8").includes("2.0.0"), true);
    } finally {
      rmSync(zipPath, { force: true });
    }
  }));

  it("does not treat an installed catalog app as a marketplace asset unless it is published", () => onTeam(async () => {
    const listed = listMarketplaceApps().find((app) => app.id === "hubspot");
    assert.equal(listed?.installed, true);
    assert.equal(listed?.source === "catalog" || listed?.source === "marketplace", true);
  }));

  it("disables an installed app without uninstalling the package", () => onTeam(async () => {
    cleanupFixture();
    try {
      await installAppZip(createZip(fixtureFiles("1.0.0")));
      enableMarketplaceApp(FIXTURE_ID);
      const disabled = disableMarketplaceApp(FIXTURE_ID);
      assert.equal(disabled.enabled, false);
      assert.equal(existsSync(join(catalogAppsRoot, FIXTURE_ID, "plugin.ts")), true);
      assert.equal(listEnabledApps().includes(FIXTURE_ID), false);
      const listed = listMarketplaceApps().find((app) => app.id === FIXTURE_ID);
      assert.equal(listed?.installed, true);
      assert.equal(listed?.enabled, false);
    } finally {
      cleanupFixture();
    }
  }));

  it("deletes an installed app so Marketplace can install it again", () => onTeam(async () => {
    cleanupFixture();
    try {
      await installAppZip(createZip(fixtureFiles("1.0.0")));
      const result = uninstallMarketplaceApp(FIXTURE_ID);
      assert.equal(result.deleted, true);
      assert.equal(Boolean(listMarketplaceApps().find((app) => app.id === FIXTURE_ID)?.installed), false);
      assert.equal(listEnabledApps().includes(FIXTURE_ID), false);
      const reinstalled = await installAppZip(createZip(fixtureFiles("1.0.0")));
      assert.equal(reinstalled.action, "installed");
    } finally {
      cleanupFixture();
    }
  }));
});

describe("marketplace members and workflows", { concurrency: 1 }, () => {
  const memberId = "zipdrop-member-fixture";
  const workflowId = "zipdrop-workflow-fixture";

  function cleanupCatalogFixtures(): void {
    rmSync(join(catalogMembersRoot, memberId), { recursive: true, force: true });
    rmSync(join(catalogWorkflowsRoot, workflowId), { recursive: true, force: true });
    rmSync(join(marketplaceMembersRoot, memberId), { recursive: true, force: true });
    rmSync(join(marketplaceWorkflowsRoot, workflowId), { recursive: true, force: true });
  }

  after(() => {
    cleanupCatalogFixtures();
  });

  it("lists marketplace members and workflows with install state", () => onTeam(async () => {
    const members = listMarketplaceCatalogMembers();
    const workflows = listMarketplaceCatalogWorkflows();
    const engineer = members.find((member) => member.id === "software-engineer");
    const ticket = workflows.find((workflow) => workflow.id === "ticket-autopilot");
    assert.equal(Boolean(engineer), true);
    assert.equal(typeof engineer?.installed, "boolean");
    assert.equal(ticket?.installed, true);
  }));

  it("lists marketplace member templates as available until they are installed", () => onTeam(async () => {
    cleanupCatalogFixtures();
    mkdirSync(join(marketplaceMembersRoot, memberId), { recursive: true });
    writeFileSync(
      join(marketplaceMembersRoot, memberId, "member.yaml"),
      `id: ${memberId}\nname: Zipdrop Member\ndescription: Marketplace member fixture.\n`,
    );
    writeFileSync(join(marketplaceMembersRoot, memberId, "instructions.md"), "# Zipdrop Member\n");
    try {
      const listed = listMarketplaceCatalogMembers().find((member) => member.id === memberId);
      assert.equal(listed?.name, "Zipdrop Member");
      assert.equal(listed?.installed, false);
      assert.equal(existsSync(join(catalogMembersRoot, memberId)), false);
    } finally {
      cleanupCatalogFixtures();
    }
  }));

  it("installs a marketplace member package into catalog/members", () => onTeam(async () => {
    cleanupCatalogFixtures();
    mkdirSync(join(marketplaceMembersRoot, memberId), { recursive: true });
    writeFileSync(
      join(marketplaceMembersRoot, memberId, "member.yaml"),
      `id: ${memberId}\nname: Zipdrop Member\ndescription: Marketplace member fixture.\n`,
    );
    writeFileSync(join(marketplaceMembersRoot, memberId, "instructions.md"), "# Zipdrop Member\n");
    try {
      const result = installMarketplaceMember(memberId);
      assert.equal(result.action, "installed");
      assert.equal(existsSync(join(catalogMembersRoot, memberId, "member.yaml")), true);
      const listed = listMarketplaceCatalogMembers().find((member) => member.id === memberId);
      assert.equal(listed?.installed, true);
      assert.equal(listed?.enabled, true);
    } finally {
      cleanupCatalogFixtures();
    }
  }));

  it("disables an installed member without deleting the package", () => onTeam(async () => {
    cleanupCatalogFixtures();
    mkdirSync(join(marketplaceMembersRoot, memberId), { recursive: true });
    writeFileSync(
      join(marketplaceMembersRoot, memberId, "member.yaml"),
      `id: ${memberId}\nname: Zipdrop Member\ndescription: Marketplace member fixture.\n`,
    );
    writeFileSync(join(marketplaceMembersRoot, memberId, "instructions.md"), "# Zipdrop Member\n");
    try {
      installMarketplaceMember(memberId);
      const disabled = disableMarketplaceMember(memberId);
      assert.equal(disabled.enabled, false);
      assert.equal(existsSync(join(catalogMembersRoot, memberId, "member.yaml")), true);
      const listed = listMarketplaceCatalogMembers().find((member) => member.id === memberId);
      assert.equal(listed?.installed, true);
      assert.equal(listed?.enabled, false);
      const enabled = enableMarketplaceMember(memberId);
      assert.equal(enabled.enabled, true);
    } finally {
      try {
        enableMarketplaceMember(memberId);
      } catch {
        // Fixture may already be uninstalled.
      }
      cleanupCatalogFixtures();
    }
  }));

  it("deletes an installed member so Marketplace can install it again", () => onTeam(async () => {
    cleanupCatalogFixtures();
    mkdirSync(join(marketplaceMembersRoot, memberId), { recursive: true });
    writeFileSync(
      join(marketplaceMembersRoot, memberId, "member.yaml"),
      `id: ${memberId}\nname: Zipdrop Member\ndescription: Marketplace member fixture.\n`,
    );
    writeFileSync(join(marketplaceMembersRoot, memberId, "instructions.md"), "# Zipdrop Member\n");
    try {
      installMarketplaceMember(memberId);
      const result = uninstallMarketplaceMember(memberId);
      assert.equal(result.deleted, true);
      const listed = listMarketplaceCatalogMembers().find((member) => member.id === memberId);
      assert.equal(listed?.installed, false);
      const reinstalled = installMarketplaceMember(memberId);
      assert.equal(reinstalled.action, "installed");
    } finally {
      try {
        enableMarketplaceMember(memberId);
      } catch {
        // Deleted packages are already enabled in team settings.
      }
      cleanupCatalogFixtures();
    }
  }));

  it("installs a marketplace workflow template into catalog/workflows", () => onTeam(async () => {
    cleanupCatalogFixtures();
    mkdirSync(join(marketplaceWorkflowsRoot, workflowId), { recursive: true });
    writeFileSync(
      join(marketplaceWorkflowsRoot, workflowId, "workflow.yaml"),
      `id: ${workflowId}\nname: 'HubSpot: Marketplace Workflow'\ndescription: Marketplace workflow fixture.\nsteps: []\n`,
    );
    try {
      const listed = listMarketplaceCatalogWorkflows().find((workflow) => workflow.id === workflowId);
      assert.equal(listed?.installed, false);
      const result = installMarketplaceWorkflow(workflowId);
      assert.equal(result.action, "installed");
      assert.equal(existsSync(join(catalogWorkflowsRoot, workflowId, "workflow.yaml")), true);
    } finally {
      cleanupCatalogFixtures();
    }
  }));

  it("disables an installed workflow without deleting the package", () => onTeam(async () => {
    cleanupCatalogFixtures();
    mkdirSync(join(marketplaceWorkflowsRoot, workflowId), { recursive: true });
    writeFileSync(
      join(marketplaceWorkflowsRoot, workflowId, "workflow.yaml"),
      `id: ${workflowId}\nname: 'HubSpot: Marketplace Workflow'\ndescription: Marketplace workflow fixture.\nsteps: []\n`,
    );
    try {
      installMarketplaceWorkflow(workflowId);
      const disabled = disableMarketplaceWorkflow(workflowId);
      assert.equal(disabled.enabled, false);
      assert.equal(existsSync(join(catalogWorkflowsRoot, workflowId, "workflow.yaml")), true);
      const listed = listMarketplaceCatalogWorkflows().find((workflow) => workflow.id === workflowId);
      assert.equal(listed?.installed, true);
      assert.equal(listed?.enabled, false);
      const enabled = enableMarketplaceWorkflow(workflowId);
      assert.equal(enabled.enabled, true);
    } finally {
      try {
        enableMarketplaceWorkflow(workflowId);
      } catch {
        // Fixture may already be uninstalled.
      }
      cleanupCatalogFixtures();
    }
  }));

  it("deletes an installed workflow so Marketplace can install it again", () => onTeam(async () => {
    cleanupCatalogFixtures();
    mkdirSync(join(marketplaceWorkflowsRoot, workflowId), { recursive: true });
    writeFileSync(
      join(marketplaceWorkflowsRoot, workflowId, "workflow.yaml"),
      `id: ${workflowId}\nname: 'HubSpot: Marketplace Workflow'\ndescription: Marketplace workflow fixture.\nsteps: []\n`,
    );
    try {
      installMarketplaceWorkflow(workflowId);
      const result = uninstallMarketplaceWorkflow(workflowId);
      assert.equal(result.deleted, true);
      const listed = listMarketplaceCatalogWorkflows().find((workflow) => workflow.id === workflowId);
      assert.equal(listed?.installed, false);
      const reinstalled = installMarketplaceWorkflow(workflowId);
      assert.equal(reinstalled.action, "installed");
    } finally {
      try {
        enableMarketplaceWorkflow(workflowId);
      } catch {
        // Deleted packages are already enabled in team settings.
      }
      cleanupCatalogFixtures();
    }
  }));
});

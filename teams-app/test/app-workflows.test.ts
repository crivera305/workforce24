import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import {
  createCatalogWorkflow,
  deleteCatalogWorkflow,
  getCatalogWorkflow,
  listCatalogWorkflows,
  updateCatalogWorkflow,
} from "../bot/lib/catalog.js";
import { installAppZip, packCatalogApp } from "../bot/lib/app-marketplace.js";
import {
  dismissAppWorkflowStarter,
  ensureEnabledAppWorkflows,
} from "../bot/lib/app-workflow-starters.js";
import { deleteWorkflow, listWorkflowIds, readWorkflow, workflowConfigRef } from "../bot/lib/team.js";
import { catalogAppsRoot, catalogWorkflowsRoot, teamPaths, withTeam } from "../bot/lib/paths.js";
import { createZip, readZip } from "../bot/lib/zip-archive.js";
import { loadCatalogAppPlugins } from "../bot/lib/app-registry.js";
import { isKnownWorkflowStepType } from "../bot/lib/app-metadata.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

const FIXTURE_ID = "zipflow-fixture";
const FIXTURE_WORKFLOW_ID = "zipflow-ping-fixture";

function fixtureFiles(): Record<string, string> {
  return {
    [`${FIXTURE_ID}/app.yaml`]: [
      `id: ${FIXTURE_ID}`,
      "name: Zipdrop Fixture",
      "description: Marketplace install fixture.",
      "version: 1.0.0",
      "software:",
      "  - Zipdrop",
      "tools: []",
      "procedures: []",
      "",
    ].join("\n"),
    [`${FIXTURE_ID}/instructions.md`]: "# Zipdrop Fixture\n",
    [`${FIXTURE_ID}/plugin.ts`]: [
      "const plugin = {",
      `  id: "${FIXTURE_ID}",`,
      "  secretKeys: [\"ZIPDROP_TOKEN\"],",
      "};",
      "export default plugin;",
      "",
    ].join("\n"),
    [`${FIXTURE_ID}/host/ping.ts`]: "export const ping = true;\n",
    [`${FIXTURE_ID}/ui/routes.ts`]: "export default { id: \"zipflow-fixture\" };\n",
    [`${FIXTURE_ID}/workflows/${FIXTURE_WORKFLOW_ID}/workflow.yaml`]: [
      `id: ${FIXTURE_WORKFLOW_ID}`,
      "name: 'Zipdrop Fixture: Ping'",
      "description: App-packaged workflow fixture.",
      "members: []",
      "steps:",
      "  - name: Ping",
      "    type: set_value",
      "    config:",
      "      value: pong",
      "",
    ].join("\n"),
  };
}

const TEAM_ID = createMaterializedTempTeam("app-workflows");

function cleanupFixture(): void {
  const dir = join(catalogAppsRoot, FIXTURE_ID);
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
}

after(() => {
  cleanupFixture();
  removeTempTeam(TEAM_ID);
});

describe("app-packaged workflows", { concurrency: 1 }, () => {
  it("lists workflows from catalog/apps/<id>/workflows as catalog templates", async () => {
    cleanupFixture();
    try {
      await withTeam(TEAM_ID, () => installAppZip(createZip(fixtureFiles())));
      const listed = listCatalogWorkflows().find((workflow) => workflow.id === FIXTURE_WORKFLOW_ID);
      assert.equal(listed?.name, "Zipdrop Fixture: Ping");
      assert.equal(listed?.app, FIXTURE_ID);
      assert.equal(getCatalogWorkflow(FIXTURE_WORKFLOW_ID)?.app, FIXTURE_ID);
    } finally {
      cleanupFixture();
    }
  });

  it("keeps shared catalog workflows without an app id", () => {
    const shared = listCatalogWorkflows().find((workflow) => workflow.id === "ticket-autopilot");
    assert.equal(Boolean(shared), true);
    assert.equal(shared?.app, undefined);
  });

  it("resolves an app-packaged workflow from the catalog fallback", async () => {
    cleanupFixture();
    try {
      await withTeam(TEAM_ID, () => installAppZip(createZip(fixtureFiles())));
      withTeam("1", () => {
        const workflow = readWorkflow(FIXTURE_WORKFLOW_ID);
        assert.equal(workflow.name, "Zipdrop Fixture: Ping");
        assert.equal(
          workflowConfigRef(FIXTURE_WORKFLOW_ID),
          `catalog/apps/${FIXTURE_ID}/workflows/${FIXTURE_WORKFLOW_ID}/workflow.yaml`,
        );
      });
    } finally {
      cleanupFixture();
    }
  });

  it("packs app workflows into the marketplace zip", async () => {
    cleanupFixture();
    try {
      await withTeam(TEAM_ID, () => installAppZip(createZip(fixtureFiles())));
      const packed = packCatalogApp(FIXTURE_ID);
      const entries = readZip(packed);
      assert.equal(
        Boolean(entries[`${FIXTURE_ID}/workflows/${FIXTURE_WORKFLOW_ID}/workflow.yaml`]),
        true,
      );
    } finally {
      cleanupFixture();
    }
  });

  it("updates and deletes an app-packaged workflow in the app folder", async () => {
    cleanupFixture();
    try {
      await withTeam(TEAM_ID, () => installAppZip(createZip(fixtureFiles())));
      const updated = updateCatalogWorkflow(FIXTURE_WORKFLOW_ID, {
        name: "Zipdrop Fixture: Ping Updated",
      });
      assert.equal(updated.name, "Zipdrop Fixture: Ping Updated");
      assert.equal(updated.app, FIXTURE_ID);
      assert.equal(
        existsSync(
          join(catalogAppsRoot, FIXTURE_ID, "workflows", FIXTURE_WORKFLOW_ID, "workflow.yaml"),
        ),
        true,
      );
      assert.equal(existsSync(join(catalogWorkflowsRoot, FIXTURE_WORKFLOW_ID)), false);
      deleteCatalogWorkflow(FIXTURE_WORKFLOW_ID);
      assert.equal(getCatalogWorkflow(FIXTURE_WORKFLOW_ID), null);
      assert.equal(
        existsSync(join(catalogAppsRoot, FIXTURE_ID, "workflows", FIXTURE_WORKFLOW_ID)),
        false,
      );
    } finally {
      cleanupFixture();
    }
  });

  it("rejects a shared catalog workflow id that an app already ships", async () => {
    cleanupFixture();
    const sharedDir = join(catalogWorkflowsRoot, FIXTURE_WORKFLOW_ID);
    try {
      await withTeam(TEAM_ID, () => installAppZip(createZip(fixtureFiles())));
      assert.throws(
        () =>
          createCatalogWorkflow({
            id: FIXTURE_WORKFLOW_ID,
            name: "Zipdrop Fixture: Collision",
          }),
        /already exists/,
      );
    } finally {
      cleanupFixture();
      if (existsSync(sharedDir)) rmSync(sharedDir, { recursive: true, force: true });
    }
  });
});

function listAppWorkflowIds(appId: string): string[] {
  const root = join(catalogAppsRoot, appId, "workflows");
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, "workflow.yaml")))
    .map((entry) => entry.name)
    .sort();
}

describe("app workflow package integrity", () => {
  it("ships the GitHub clone workflow inside the GitHub app package", () => {
    const appPath = join(
      catalogAppsRoot,
      "github",
      "workflows",
      "clone-repo-to-workspace",
      "workflow.yaml",
    );
    assert.equal(existsSync(appPath), true);
    assert.equal(existsSync(join(catalogWorkflowsRoot, "clone-repo-to-workspace")), false);
    const listed = listCatalogWorkflows().find((workflow) => workflow.id === "clone-repo-to-workspace");
    assert.equal(listed?.app, "github");
  });

  it("ships at least three registered workflows with every catalog app", async () => {
    await loadCatalogAppPlugins();
    const bad: string[] = [];
    const appIds = readdirSync(catalogAppsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(catalogAppsRoot, entry.name, "app.yaml")))
      .map((entry) => entry.name)
      // Parallel suites install transient "*-fixture" apps into catalog/apps.
      .filter((id) => !id.endsWith("-fixture"))
      .sort();
    for (const appId of appIds) {
      const workflowIds = listAppWorkflowIds(appId);
      if (workflowIds.length < 3) {
        bad.push(`${appId} has ${workflowIds.length} workflows`);
      }
      for (const workflowId of workflowIds) {
        const listed = listCatalogWorkflows().find((workflow) => workflow.id === workflowId);
        if (!listed) {
          bad.push(`${appId}/${workflowId} missing from catalog templates`);
          continue;
        }
        if (listed.app !== appId) bad.push(`${workflowId} app ${listed.app || "none"}`);
        if (!listed.steps.length) bad.push(`${appId}/${workflowId} has no steps`);
        for (const step of listed.steps) {
          if (!isKnownWorkflowStepType(step.type)) {
            bad.push(`${appId}/${workflowId} unknown step ${step.type}`);
          }
        }
      }
    }
    assert.deepEqual(bad, []);
  });

  it("includes the extra easy-to-run starters for each app", () => {
    const expected = [
      ["github", "github-recent-commits-digest"],
      ["github", "github-dependabot-brief"],
      ["github", "github-pr-review-brief"],
      ["hubspot", "hubspot-update-ticket"],
      ["ftp", "ftp-delete-file"],
      ["slack", "slack-channel-thread"],
      ["twilio", "twilio-number-inventory"],
      ["elevenlabs", "elevenlabs-text-to-speech"],
      ["openai", "openai-generate-image"],
      ["openai", "openai-generate-high-detail-image"],
      ["openai", "openai-generate-transparent-graphic"],
    ];
    const missing = expected.filter(([appId, workflowId]) => {
      const listed = listCatalogWorkflows().find((workflow) => workflow.id === workflowId);
      return listed?.app !== appId;
    });
    assert.deepEqual(missing, []);
  });
});

describe("team app workflow starters", () => {
  it("copies enabled app workflows onto the team and does not restore dismissed ones", () => {
    withTeam("1", () => {
      const startersPath = join(teamPaths().root, "workflow-starters.yaml");
      const beforeIds = new Set(listWorkflowIds());
      const beforeStarters = existsSync(startersPath) ? readFileSync(startersPath, "utf8") : null;
      try {
        const first = ensureEnabledAppWorkflows();
        assert.equal(first.added.includes("github-open-pr-digest"), !beforeIds.has("github-open-pr-digest"));
        assert.equal(listWorkflowIds().includes("github-open-pr-digest"), true);
        assert.equal(listWorkflowIds().includes("twilio-number-inventory"), true);
        const second = ensureEnabledAppWorkflows();
        assert.deepEqual(second.added, []);
        if (!beforeIds.has("github-open-pr-digest")) {
          deleteWorkflow("github-open-pr-digest");
          dismissAppWorkflowStarter("github-open-pr-digest");
          ensureEnabledAppWorkflows();
          assert.equal(listWorkflowIds().includes("github-open-pr-digest"), false);
        }
      } finally {
        for (const id of listWorkflowIds()) {
          if (!beforeIds.has(id)) {
            rmSync(join(teamPaths().workflowsRoot, id), { recursive: true, force: true });
          }
        }
        if (beforeStarters == null) rmSync(startersPath, { force: true });
        else writeFileSync(startersPath, beforeStarters);
      }
    });
  });
});

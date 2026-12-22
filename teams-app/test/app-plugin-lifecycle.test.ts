import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import {
  installAppZip,
  uninstallMarketplaceApp,
} from "../bot/lib/app-marketplace.js";
import { listCatalogPluginSecretMeta } from "../bot/lib/app-metadata.js";
import {
  loadCatalogAppPlugins,
  reloadCatalogAppPlugins,
} from "../bot/lib/app-registry.js";
import { catalogAppsRoot, withTeam } from "../bot/lib/paths.js";
import { workflowStepTypes } from "../bot/lib/workflow-steps.js";
import { createZip } from "../bot/lib/zip-archive.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

const BROKEN_ID = "zipbroken-fixture";
const WRONG_ID = "zipwrongid-fixture";
const LIFECYCLE_ID = "ziplifecycle-fixture";
const TEAM_ID = createMaterializedTempTeam("app-plugin-lifecycle");

function removeCatalogFixture(id: string): void {
  const dir = join(catalogAppsRoot, id);
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
}

function writeCatalogPlugin(id: string, pluginSource: string): void {
  const dir = join(catalogAppsRoot, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "plugin.ts"), pluginSource);
}

function lifecycleZip(version: string, secretKey: string): Buffer {
  return createZip({
    [`${LIFECYCLE_ID}/app.yaml`]: [
      `id: ${LIFECYCLE_ID}`,
      "name: Zip Lifecycle Fixture",
      "description: Plugin reload fixture.",
      `version: ${version}`,
      "software: []",
      "tools: []",
      "procedures: []",
      "",
    ].join("\n"),
    [`${LIFECYCLE_ID}/instructions.md`]: "# Zip Lifecycle Fixture\n",
    [`${LIFECYCLE_ID}/plugin.ts`]: [
      "const plugin = {",
      `  id: "${LIFECYCLE_ID}",`,
      `  secretKeys: ["${secretKey}"],`,
      "  workflowSteps: [",
      "    {",
      `      type: "${LIFECYCLE_ID.replace("-fixture", "")}.step",`,
      "      label: \"Zip Lifecycle Step\",",
      "      description: \"Reloadable test step.\",",
      "      fields: [],",
      "      outputs: [],",
      "    },",
      "  ],",
      "};",
      "export default plugin;",
      "",
    ].join("\n"),
  });
}

after(async () => {
  removeCatalogFixture(BROKEN_ID);
  removeCatalogFixture(WRONG_ID);
  removeCatalogFixture(LIFECYCLE_ID);
  removeTempTeam(TEAM_ID);
  await reloadCatalogAppPlugins();
});

describe("catalog plugin lifecycle", () => {
  it("skips a broken plugin import without blocking healthy plugins", async () => {
    removeCatalogFixture(BROKEN_ID);
    removeCatalogFixture(WRONG_ID);
    writeCatalogPlugin(BROKEN_ID, "throw new Error(\"broken plugin import\");\n");
    writeCatalogPlugin(
      WRONG_ID,
      `export default { id: "not-${WRONG_ID}", secretKeys: ["WRONG_SECRET"] };\n`,
    );
    const warnings: string[] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(" "));
    };
    try {
      const plugins = await reloadCatalogAppPlugins();
      assert.equal(plugins.some((plugin) => plugin.id === BROKEN_ID), false);
      assert.equal(plugins.some((plugin) => plugin.id === WRONG_ID), false);
      assert.equal(plugins.some((plugin) => plugin.id === "github"), true);
      assert.equal(
        warnings.some((line) => line.includes(BROKEN_ID) && line.includes("broken plugin import")),
        true,
      );
      assert.equal(warnings.some((line) => line.includes(WRONG_ID)), true);
      const secretMeta = listCatalogPluginSecretMeta();
      assert.equal(secretMeta.secretKeys.includes("WRONG_SECRET"), false);
    } finally {
      console.warn = originalWarn;
      removeCatalogFixture(BROKEN_ID);
      removeCatalogFixture(WRONG_ID);
    }
  });

  it("reloads plugin metadata and workflow steps after marketplace install, update, and uninstall", async () => {
    removeCatalogFixture(LIFECYCLE_ID);
    await withTeam(TEAM_ID, async () => {
      try {
        const installed = installAppZip(lifecycleZip("1.0.0", "ZIPLIFE_TOKEN"));
        assert.equal(installed.action, "installed");

        const first = await loadCatalogAppPlugins();
        assert.equal(first.some((plugin) => plugin.id === LIFECYCLE_ID), true);
        assert.equal(listCatalogPluginSecretMeta().secretKeys.includes("ZIPLIFE_TOKEN"), true);
        assert.equal(
          workflowStepTypes().some((def) => def.type === "ziplifecycle.step"),
          true,
        );

        const updated = installAppZip(lifecycleZip("1.1.0", "ZIPLIFE_TOKEN_V2"), {
          update: true,
        });
        assert.equal(updated.action, "updated");

        const second = await loadCatalogAppPlugins();
        const plugin = second.find((item) => item.id === LIFECYCLE_ID);
        assert.deepEqual(plugin?.secretKeys, ["ZIPLIFE_TOKEN_V2"]);
        const metaAfterUpdate = listCatalogPluginSecretMeta().secretKeys;
        assert.equal(metaAfterUpdate.includes("ZIPLIFE_TOKEN_V2"), true);
        assert.equal(metaAfterUpdate.includes("ZIPLIFE_TOKEN"), false);

        uninstallMarketplaceApp(LIFECYCLE_ID);
        const third = await loadCatalogAppPlugins();
        assert.equal(third.some((item) => item.id === LIFECYCLE_ID), false);
        assert.equal(listCatalogPluginSecretMeta().secretKeys.includes("ZIPLIFE_TOKEN_V2"), false);
        assert.equal(
          workflowStepTypes().some((def) => def.type === "ziplifecycle.step"),
          false,
        );
      } finally {
        removeCatalogFixture(LIFECYCLE_ID);
      }
    });
  });
});

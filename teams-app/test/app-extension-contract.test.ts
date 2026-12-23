import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import {
  defineAppPlugin,
  validateAppPlugin,
} from "../bot/lib/app-plugin.js";
import {
  listCatalogAppIds,
  loadCatalogAppPlugins,
  reloadCatalogAppPlugins,
} from "../bot/lib/app-registry.js";
import { catalogAppsRoot } from "../bot/lib/paths.js";

const BAD_ID = "badcontract-fixture";

function removeFixture(id: string): void {
  const dir = join(catalogAppsRoot, id);
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
}

after(async () => {
  removeFixture(BAD_ID);
  await reloadCatalogAppPlugins();
});

describe("app plugin extension contract", () => {
  it("accepts a minimal plugin through defineAppPlugin", () => {
    const plugin = defineAppPlugin({ id: "sample-app" });
    assert.equal(plugin.id, "sample-app");
  });

  it("rejects malformed plugins with a field-specific message", () => {
    assert.throws(
      () => defineAppPlugin({ id: "Bad_Id" } as never),
      /lowercase kebab-case/,
    );
    assert.throws(
      () => defineAppPlugin({ id: "sample-app", mystery: true } as never),
      /unknown field "mystery"/,
    );
    assert.throws(
      () => defineAppPlugin({ id: "sample-app", buildMemberTools: [] } as never),
      /"buildMemberTools" must be a function/,
    );
    assert.throws(
      () => defineAppPlugin({ id: "sample-app", chatOrder: Number.NaN }),
      /"chatOrder" must be a finite number/,
    );
    assert.throws(
      () => defineAppPlugin({ id: "sample-app", secretKeys: ["A", "A"] }),
      /duplicate "A"/,
    );
    assert.throws(
      () => defineAppPlugin({ id: "sample-app", credentialPatterns: [{ label: "x", re: "nope" }] as never }),
      /label: string, re: RegExp/,
    );
    assert.throws(
      () =>
        defineAppPlugin({
          id: "sample-app",
          workflowSteps: [{ type: "other.step" }] as never,
        }),
      /must be namespaced as "sample-app\.<name>"/,
    );
    assert.throws(
      () =>
        defineAppPlugin({
          id: "sample-app",
          workflowSteps: [{ type: "sample-app.step" }, { type: "sample-app.step" }] as never,
        }),
      /more than once/,
    );
    assert.throws(
      () =>
        defineAppPlugin({
          id: "sample-app",
          executeWorkflowStep: async () => undefined,
        }),
      /executeWorkflowStep without workflowSteps/,
    );
    assert.throws(
      () =>
        defineAppPlugin({
          id: "sample-app",
          webhookAdapter: { matches: () => true } as never,
        }),
      /matches, authorize, and prepareWorkflow/,
    );
  });

  it("requires the plugin id to match its package folder id", () => {
    const plugin = { id: "sample-app" };
    assert.equal(validateAppPlugin(plugin, "sample-app").id, "sample-app");
    assert.throws(
      () => validateAppPlugin(plugin, "other-app"),
      /must match folder id "other-app"/,
    );
  });

  it("loads every shipped catalog plugin through the validated contract", async () => {
    // Parallel suites install transient "*-fixture" apps into catalog/apps;
    // they are not shipped catalog packages.
    const isShipped = (id: string) => !id.endsWith("-fixture");
    const plugins = (await loadCatalogAppPlugins()).filter((plugin) => isShipped(plugin.id));
    assert.deepEqual(
      plugins.map((plugin) => plugin.id).sort(),
      listCatalogAppIds().filter(isShipped).sort(),
    );
    for (const plugin of plugins) {
      assert.equal(validateAppPlugin(plugin, plugin.id), plugin);
    }
  });

  it("skips a plugin that violates the contract without blocking healthy plugins", async () => {
    removeFixture(BAD_ID);
    const dir = join(catalogAppsRoot, BAD_ID);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "plugin.ts"),
      [
        `export default { id: "${BAD_ID}", chatOrder: "soon" };`,
        "",
      ].join("\n"),
    );
    const warnings: string[] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(" "));
    };
    try {
      const plugins = await reloadCatalogAppPlugins();
      assert.equal(plugins.some((plugin) => plugin.id === BAD_ID), false);
      assert.equal(plugins.some((plugin) => plugin.id === "github"), true);
      assert.equal(
        warnings.some(
          (line) => line.includes(BAD_ID) && line.includes('"chatOrder" must be a finite number'),
        ),
        true,
      );
    } finally {
      console.warn = originalWarn;
      removeFixture(BAD_ID);
      await reloadCatalogAppPlugins();
    }
  });
});

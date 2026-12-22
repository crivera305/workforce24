import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { catalogAppsRoot, marketplaceAppsRoot } from "../bot/lib/paths.js";
import {
  collectMarketplaceDrift,
  syncMarketplaceToCatalog,
} from "../scripts/marketplace-sync.js";

const FIXTURE_ID = "zipdrift-fixture";

function cleanupFixture(): void {
  rmSync(join(marketplaceAppsRoot, FIXTURE_ID), { recursive: true, force: true });
  rmSync(join(catalogAppsRoot, FIXTURE_ID), { recursive: true, force: true });
}

function writePackage(root: string, writeFiles: (dir: string) => void): void {
  const dir = join(root, FIXTURE_ID);
  mkdirSync(dir, { recursive: true });
  writeFiles(dir);
}

after(() => cleanupFixture());

describe("marketplace / catalog drift", { concurrency: 1 }, () => {
  it("detects drift and syncs an installed package from the marketplace template", () => {
    cleanupFixture();
    try {
      writePackage(marketplaceAppsRoot, (dir) => {
        writeFileSync(
          join(dir, "app.yaml"),
          [
            `id: ${FIXTURE_ID}`,
            "name: Zipdrift Fixture",
            "description: Marketplace drift fixture.",
            "version: 2.0.0",
            "software: []",
            "tools: []",
            "procedures: []",
            "",
          ].join("\n"),
        );
        writeFileSync(join(dir, "instructions.md"), "# Zipdrift Fixture\n");
        writeFileSync(
          join(dir, "plugin.ts"),
          `const plugin = { id: "${FIXTURE_ID}" };\nexport default plugin;\n`,
        );
      });
      writePackage(catalogAppsRoot, (dir) => {
        writeFileSync(
          join(dir, "app.yaml"),
          [
            `id: ${FIXTURE_ID}`,
            "name: Zipdrift Fixture",
            "description: Stale installed copy.",
            "version: 1.0.0",
            "software: []",
            "tools: []",
            "procedures: []",
            "",
          ].join("\n"),
        );
        writeFileSync(join(dir, "stale.txt"), "not in marketplace\n");
      });

      const drift = collectMarketplaceDrift().filter((item) => item.id === FIXTURE_ID);
      assert.equal(drift.length, 1);
      assert.deepEqual(drift[0], {
        kind: "apps",
        id: FIXTURE_ID,
        missing: ["instructions.md", "plugin.ts"],
        extra: ["stale.txt"],
        changed: ["app.yaml"],
      });

      const updated = syncMarketplaceToCatalog();
      assert.equal(updated.some((item) => item.kind === "apps" && item.id === FIXTURE_ID), true);
      assert.deepEqual(
        collectMarketplaceDrift().filter((item) => item.id === FIXTURE_ID),
        [],
      );
      assert.equal(
        readFileSync(join(catalogAppsRoot, FIXTURE_ID, "app.yaml"), "utf8"),
        readFileSync(join(marketplaceAppsRoot, FIXTURE_ID, "app.yaml"), "utf8"),
      );
      assert.equal(existsSync(join(catalogAppsRoot, FIXTURE_ID, "stale.txt")), false);
    } finally {
      cleanupFixture();
    }
  });

  it("keeps every installed shipped package in sync with its marketplace template", () => {
    assert.deepEqual(
      collectMarketplaceDrift(),
      [],
      "Run `npm run marketplace:sync` after changing a shipped package template or installed copy.",
    );
  });
});

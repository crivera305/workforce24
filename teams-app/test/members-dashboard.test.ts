import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";
import { readClientAsset } from "../ui/client-source.js";

const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");

describe("members dashboard", () => {
  it("builds the Members directory from the member Home dashboard primitives", () => {
    const page = read("ui/public/index.html");
    const start = page.indexOf('id="members-view"');
    const end = page.indexOf('id="knowledge-base-view"');
    const slice = page.slice(start, end);
    for (const token of [
      "mw-members-inner",
      "mw-members-head",
      "mw-home-eyebrow",
      "mw-hero-title",
      "mw-home-sub",
      'id="members-stats"',
      "mw-home-stats",
      "mw-members-toolbar",
      'id="members-count"',
      'id="members" class="stack members-list"',
      'id="members-quick-panel"',
    ]) {
      assert.ok(slice.includes(token), `${token} should be in the Members view`);
    }
  });

  it("renders team directory stats and compact member cards", () => {
    const core = read("ui/client/app/01-core.js");
    assert.match(core, /function memberDirectoryStatsHtml\(/);
    assert.match(core, /function renderMembers\(\)/);
    assert.match(core, /getElementById\("members-stats"\)/);
    assert.match(core, /member-card-facts/);
    assert.match(core, /member-card-category/);
  });

  it("styles the Members directory with the Agents tokens used by member Home", () => {
    const styles = readClientAsset("styles.css").text;
    assert.match(
      styles,
      /body:has\(#members-view:not\(\.hidden\)\) \.hs-main-canvas\s*\{[^}]*background:\s*#f6f7f4;/s,
    );
    assert.match(styles, /#members-view \.member-card\s*\{[^}]*border-radius:\s*14px;/s);
    assert.match(styles, /#members-view \.members-quick-panel\s*\{[^}]*border-radius:\s*14px;/s);
    assert.match(styles, /#members-view \.mw-members-toolbar\s*\{/);
  });
});

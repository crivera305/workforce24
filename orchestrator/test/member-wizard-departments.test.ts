import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";

describe("member enable wizard departments", () => {
  it("only lists departments that have installed roles", () => {
    const js = readFileSync(join(projectRoot, "ui/public/app.js"), "utf8");
    const start = js.indexOf("function renderMemberWizardRoleGroups()");
    const end = js.indexOf("function renderMemberWizardRolesInGroup()");
    const render = js.slice(start, end);
    assert.equal(start >= 0, true);
    assert.equal(end > start, true);
    assert.equal(render.includes("return true;"), false);
    assert.match(render, /count\s*>\s*0/);
  });
});

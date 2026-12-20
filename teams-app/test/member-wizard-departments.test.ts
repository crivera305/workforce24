import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readClientAppSource } from "../ui/client-source.js";

describe("member enable wizard departments", () => {
  it("only lists departments that have installed roles", () => {
    const js = readClientAppSource();
    const start = js.indexOf("function renderMemberWizardRoleGroups()");
    const end = js.indexOf("function renderMemberWizardRolesInGroup()");
    const render = js.slice(start, end);
    assert.equal(start >= 0, true);
    assert.equal(end > start, true);
    assert.equal(render.includes("return true;"), false);
    assert.match(render, /count\s*>\s*0/);
  });
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";
import { readClientAppSource } from "../ui/client-source.js";

describe("workspace workflows page", () => {
  const html = () => readFileSync(join(projectRoot, "ui/public/index.html"), "utf8");
  const js = () => readClientAppSource();

  it("shows Assigned and Available Workflows tabs", () => {
    const page = html();
    const src = js();
    assert.equal(page.includes('data-ws-wf-tab="assigned"'), true);
    assert.equal(page.includes('data-ws-wf-tab="available"'), true);
    assert.equal(page.includes(">Assigned<"), true);
    assert.equal(page.includes(">Available Workflows<"), true);
    assert.equal(src.includes('rest === "/workflows/available"'), true);
  });

  it("lists assigned workflows on the Assigned tab", () => {
    const src = js();
    assert.equal(src.includes("function workspaceAssignedWorkflows"), true);
    assert.equal(
      src.includes('(w) => (w.assigned_members || []).length > 0'),
      true,
    );
  });

  it("lists unassigned workflows on the Available Workflows tab", () => {
    const src = js();
    assert.equal(src.includes("function workspaceAvailableWorkflows"), true);
    assert.equal(
      src.includes('(w) => (w.assigned_members || []).length === 0'),
      true,
    );
  });

  it("offers an app filter on Available Workflows", () => {
    const page = html();
    const src = js();
    assert.equal(page.includes('id="ws-wf-app"'), true);
    assert.equal(page.includes('aria-label="Filter available workflows by app"'), true);
    assert.equal(src.includes("function workspaceWorkflowAppIds"), true);
    assert.equal(src.includes("workspaceWorkflowFilters.app"), true);
    assert.equal(src.includes("ws-wf-app"), true);
    assert.equal(src.includes('workspaceWorkflowTab === "available"'), true);
    assert.equal(
      src.includes("workspaceWorkflowAppIds(w).includes(workspaceWorkflowFilters.app)"),
      true,
    );
  });
});

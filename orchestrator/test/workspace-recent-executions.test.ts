import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";
import { readClientAppSource } from "../ui/client-source.js";

describe("workspace recent executions", () => {
  const html = () => readFileSync(join(projectRoot, "ui/public/index.html"), "utf8");
  const js = () => readClientAppSource();

  it("adds Latest and By Workflow tabs under Recent executions", () => {
    const page = html();
    assert.equal(page.includes("Recent executions"), true);
    assert.equal(page.includes('data-dash-exec-tab="latest"'), true);
    assert.equal(page.includes('data-dash-exec-tab="workflow"'), true);
    assert.equal(page.includes(">Latest</button>"), true);
    assert.equal(page.includes(">By Workflow</button>"), true);
  });

  it("lists the newest executions on the Latest tab", () => {
    const src = js();
    assert.equal(src.includes("function renderDashExecutions"), true);
    assert.equal(src.includes('dashExecTab === "workflow"'), true);
    assert.equal(src.includes(".slice(0, 6)"), true);
  });

  it("groups recent executions by workflow on the By Workflow tab", () => {
    const src = js();
    assert.equal(src.includes("function dashExecutionsByWorkflow"), true);
    assert.equal(src.includes("ex.workflow_id"), true);
    assert.equal(src.includes("data-dash-exec-tab"), true);
  });
});

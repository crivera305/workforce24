import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";
import { readClientAppSource } from "../ui/client-source.js";

describe("new workflow starting points", () => {
  const html = () => readFileSync(join(projectRoot, "ui/public/index.html"), "utf8");
  const js = () => readClientAppSource();

  it("offers search and an app filter on the new workflow screen", () => {
    const page = html();
    assert.equal(page.includes('id="workflow-template-search"'), true);
    assert.equal(page.includes('aria-label="Search starting points"'), true);
    assert.equal(page.includes('id="workflow-template-app"'), true);
    assert.equal(page.includes('aria-label="Filter starting points by app"'), true);
    assert.equal(page.includes('id="workflow-template-clear"'), true);
    assert.equal(page.includes('id="workflow-template-count"'), true);
  });

  it("filters starting points by search text and app", () => {
    const src = js();
    assert.equal(src.includes("function catalogWorkflowTemplateApps"), true);
    assert.equal(src.includes("function catalogWorkflowMatchesTemplateFilters"), true);
    assert.equal(src.includes("workflowTemplateFilters.search"), true);
    assert.equal(src.includes("workflowTemplateFilters.app"), true);
    assert.equal(src.includes('id="workflow-template-search"') || src.includes("workflow-template-search"), true);
    assert.equal(src.includes("workflow-template-app"), true);
    assert.equal(src.includes("templates.filter(catalogWorkflowMatchesTemplateFilters)"), true);
  });
});

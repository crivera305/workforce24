import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";

describe("execution activity heatmap", () => {
  const js = () => readFileSync(join(projectRoot, "ui/public/app.js"), "utf8");

  it("scrolls the contribution grid to the latest week after rendering", () => {
    const src = js();
    assert.equal(src.includes("function scrollContribScrollToActivity(scroll"), true);
    assert.equal(src.includes("scroll.scrollLeft = scroll.scrollWidth"), true);
    const renderStart = src.indexOf("function renderExecutionContributionGraph(executions)");
    const renderBody = src.slice(renderStart, renderStart + 4000);
    assert.equal(
      renderBody.includes("scrollContribScrollToActivity(scroll, selectedDay)"),
      true,
    );
  });

  it("re-syncs the heatmap scroll when the analytics tab becomes visible", () => {
    const src = js();
    assert.equal(src.includes("function syncVisibleContribScrolls()"), true);
    const tabStart = src.indexOf("function setWorkspaceExecTab(tab");
    const tabBody = src.slice(tabStart, tabStart + 1500);
    assert.equal(tabBody.includes('if (next === "analytics") syncVisibleContribScrolls();'), true);
  });
});

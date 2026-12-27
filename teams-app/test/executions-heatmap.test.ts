import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";
import { readClientAppSource } from "../ui/client-source.js";

describe("execution activity heatmap", () => {
  const js = () => readClientAppSource();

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

  it("renders a separate error heatmap for failed executions in Executions → Analytics", () => {
    const page = readFileSync(join(projectRoot, "ui/public/index.html"), "utf8");
    const analyticsStart = page.indexOf('id="ws-exec-tab-analytics"');
    const analyticsEnd = page.indexOf('id="workspace-apps-view"');
    const analytics = page.slice(analyticsStart, analyticsEnd);
    assert.ok(analyticsStart > 0 && analytics.length > 0, "expected executions analytics panel");
    assert.ok(analytics.includes('data-contrib-graph="errors"'), "error heatmap host should live in Analytics");
    assert.ok(analytics.includes('id="exec-error-title"'), "error heatmap needs its own heading");
    assert.ok(analytics.includes("failed executions in the last year"), "error heatmap heading copy");
    assert.match(analytics, /class="[^"]*contrib-graph--errors[^"]*"/, "error heatmap uses the error graph style hook");

    const src = js();
    assert.equal(src.includes("function isFailedExecution(ex)"), true);
    assert.equal(src.includes("function buildErrorContributionData(executions)"), true);
    assert.equal(src.includes('buildExecutionContributionData(executions, { include: isFailedExecution })'), true);
    assert.equal(src.includes("function buildContributionGraphMarkup("), true);
    assert.equal(src.includes("contribDaysByGraph"), true);
    assert.match(src, /getAttribute\("data-contrib-graph"\) === "errors" \? "errors" : "activity"/);
  });

  it("filters Details to failed runs when an error-heatmap day is clicked", () => {
    const bindings = readFileSync(
      join(projectRoot, "ui/client/app/19-workspace-event-bindings.js"),
      "utf8",
    );
    assert.ok(
      bindings.includes('applyWorkspaceExecDayFilter(cell.getAttribute("data-date"), isErrorGraph ? { status: "failed" } : {})'),
      "error heatmap clicks should filter to failed executions",
    );
    const actions = readFileSync(
      join(projectRoot, "ui/client/app/18-chat-submit-and-workflow-actions.js"),
      "utf8",
    );
    assert.ok(actions.includes("function applyWorkspaceExecDayFilter(dateKey, { status = \"\" } = {})"));
    assert.ok(actions.includes("workspaceExecFilters.status = status;"));
  });

  it("styles the error heatmap with a red palette", () => {
    const styles = readFileSync(join(projectRoot, "ui/client/styles/30-agents-global-theme.css"), "utf8");
    assert.match(styles, /#executions-view \.contrib-graph--errors \.contrib-cell\.level-4\s*\{[^}]*#aa3f2b;/s);
    assert.match(styles, /#executions-view \.contrib-graph--errors \.contrib-cell\.level-1\s*\{[^}]*#f7d9d1;/s);
    assert.match(styles, /#executions-view \.contrib-graph--errors \.contrib-cell\.is-selected\s*\{[^}]*var\(--ag-danger-ink\);/s);
  });
});

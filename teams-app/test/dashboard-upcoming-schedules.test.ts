import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";
import { readClientAppSource } from "../ui/client-source.js";

function extractFunction(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} not found in client source`);
  const open = source.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`unterminated function ${name}`);
}

describe("dashboard upcoming schedules", () => {
  const html = () => readFileSync(join(projectRoot, "ui/public/index.html"), "utf8");
  const js = () => readClientAppSource();

  it("adds a What's next panel with Next up and Today sections on the home dashboard", () => {
    const page = html();
    const homeStart = page.indexOf('id="home-view"');
    const homeEnd = page.indexOf('id="members-view"');
    const home = page.slice(homeStart, homeEnd);
    assert.equal(home.includes('id="dash-upcoming-panel"'), true);
    assert.equal(home.includes("What's next"), true);
    assert.equal(home.includes('id="dash-next-runs"'), true);
    assert.equal(home.includes('id="dash-today-runs"'), true);
    assert.equal(home.includes('id="dash-view-all-schedules"'), true);
  });

  it("renders upcoming schedules on the dashboard and loads them for the home view", () => {
    const src = js();
    assert.equal(src.includes("function renderDashUpcoming()"), true);
    assert.equal(src.includes("function dashRunsLeftToday("), true);
    const dashboardStart = src.indexOf("function renderDashboard()");
    const dashboardBody = src.slice(dashboardStart, dashboardStart + 2500);
    assert.equal(dashboardBody.includes("renderDashUpcoming();"), true);
    const showHomeStart = src.indexOf("function showHome()");
    const showHomeBody = src.slice(showHomeStart, showHomeStart + 2500);
    assert.equal(showHomeBody.includes('api("/api/schedules")'), true);
    assert.equal(src.includes("dash-view-all-schedules"), true);
    assert.equal(src.includes("data-dash-open-schedule"), true);
  });

  it("groups today's projected runs into one row per scheduled workflow", () => {
    const src = js();
    const fn = extractFunction(src, "dashGroupRunsBySchedule");
    const dashGroupRunsBySchedule = new Function(`${fn}; return dashGroupRunsBySchedule;`)() as (
      runs: Array<Record<string, unknown>>,
    ) => Array<{
      schedule: { id: string };
      runs: unknown[];
      firstAtMs: number;
      lastAtMs: number;
      overdue: boolean;
    }>;
    const a = { id: "a" };
    const b = { id: "b" };
    const groups = dashGroupRunsBySchedule([
      { schedule: a, atMs: 100, overdue: true },
      { schedule: b, atMs: 200, overdue: false },
      { schedule: a, atMs: 300, overdue: false },
      { schedule: a, atMs: 400, overdue: false },
    ]);
    assert.deepEqual(
      groups.map((group) => group.schedule.id),
      ["a", "b"],
    );
    assert.equal(groups[0].runs.length, 3);
    assert.equal(groups[0].firstAtMs, 100);
    assert.equal(groups[0].lastAtMs, 400);
    assert.equal(groups[0].overdue, true);
    assert.equal(groups[1].runs.length, 1);
  });

  it("keeps enabled schedules with a next run, sorted soonest first", () => {
    const fn = extractFunction(js(), "dashActiveSchedules");
    const dashActiveSchedules = new Function(`${fn}; return dashActiveSchedules;`)() as (
      schedules: unknown[],
    ) => Array<{ id: string; nextMs: number }>;
    const soon = new Date(2026, 11, 22, 13, 8, 0).toISOString();
    const later = new Date(2026, 11, 22, 18, 32, 0).toISOString();
    const result = dashActiveSchedules([
      { id: "later", enabled: true, next_run_at: later },
      { id: "disabled", enabled: false, next_run_at: soon },
      { id: "missing", enabled: true, next_run_at: null },
      { id: "soon", enabled: true, next_run_at: soon },
    ]);
    assert.deepEqual(
      result.map((sch) => sch.id),
      ["soon", "later"],
    );
  });

  it("projects recurring occurrences for the rest of today and skips future days", () => {
    const src = js();
    const helpers = ["startOfLocalDay", "addLocalDays", "dashRunsLeftToday"]
      .map((name) => extractFunction(src, name))
      .join("\n");
    const api = new Function(`${helpers}; return { dashRunsLeftToday };`)() as {
      dashRunsLeftToday: (
        schedules: Array<Record<string, unknown>>,
        now: Date,
      ) => Array<{ schedule: { id: string }; atMs: number; overdue: boolean }>;
    };
    const now = new Date(2026, 11, 22, 12, 41, 0);
    const hourly = {
      id: "hourly",
      mode: "recurring",
      interval_minutes: 60,
      nextMs: new Date(2026, 11, 22, 13, 8, 0).getTime(),
    };
    const once = {
      id: "once",
      mode: "once",
      interval_minutes: null,
      nextMs: new Date(2026, 11, 22, 18, 32, 0).getTime(),
    };
    const tomorrow = {
      id: "tomorrow",
      mode: "recurring",
      interval_minutes: 1440,
      nextMs: new Date(2026, 11, 23, 11, 59, 0).getTime(),
    };
    const runs = api.dashRunsLeftToday([hourly, once, tomorrow], now);
    assert.equal(runs.length, 12);
    assert.equal(runs.filter((run) => run.schedule.id === "hourly").length, 11);
    assert.equal(runs.some((run) => run.schedule.id === "tomorrow"), false);
    for (let i = 1; i < runs.length; i += 1) {
      assert.ok(runs[i - 1].atMs <= runs[i].atMs);
    }

    const overdue = {
      id: "overdue",
      mode: "recurring",
      interval_minutes: 60,
      nextMs: new Date(2026, 11, 22, 12, 30, 0).getTime(),
    };
    const overdueRuns = api.dashRunsLeftToday([overdue], now);
    assert.equal(overdueRuns.length, 12);
    assert.equal(overdueRuns[0].overdue, true);
    assert.equal(overdueRuns[0].atMs, now.getTime());
  });
});

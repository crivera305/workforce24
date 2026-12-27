import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import vm from "node:vm";
import { projectRoot } from "../bot/lib/paths.js";
import { readClientAppSource, readClientAsset } from "../ui/client-source.js";

type Listener = (event: any) => void;

function loadSharedUi() {
  const listeners: Record<string, Listener[]> = { click: [], change: [], input: [] };
  const doc = {
    addEventListener(type: string, fn: Listener) {
      (listeners[type] ||= []).push(fn);
    },
    activeElement: null,
    querySelector() {
      return null;
    },
  };
  const context = vm.createContext({
    document: doc,
    window: { addEventListener() {} },
    CSS: { escape: (value: string) => value },
    console,
  });
  const source = readFileSync(join(projectRoot, "ui/client/app/00-shared-ui.js"), "utf8");
  vm.runInContext(source, context);
  vm.runInContext(
    `function escapeHtml(value) {
      return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
    }`,
    context,
  );
  const run = <T = any>(code: string): T => vm.runInContext(code, context) as T;
  return { run, listeners };
}

function fakeTarget(selectors: Record<string, any>) {
  return {
    closest(selector: string) {
      return selectors[selector] || null;
    },
  };
}

describe("table pagination primitives", () => {
  it("paginates, clamps, and reports ranges", () => {
    const { run } = loadSharedUi();
    const items = Array.from({ length: 379 }, (_, i) => i + 1);

    const first = run(`paginateItems(Array.from({ length: 379 }, (_, i) => i + 1), 1, 25)`);
    assert.equal(first.page, 1);
    assert.equal(first.pageSize, 25);
    assert.equal(first.totalPages, 16);
    assert.equal(first.totalItems, 379);
    assert.equal(first.from, 1);
    assert.equal(first.to, 25);
    assert.equal(first.rows.length, 25);
    assert.equal(first.rows[0], 1);
    assert.equal(first.rows[24], 25);

    const middle = run(`paginateItems(Array.from({ length: 379 }, (_, i) => i + 1), 2, 25)`);
    assert.equal(middle.from, 26);
    assert.equal(middle.to, 50);
    assert.equal(middle.rows[0], 26);

    const last = run(`paginateItems(Array.from({ length: 379 }, (_, i) => i + 1), 99, 25)`);
    assert.equal(last.page, 16);
    assert.equal(last.from, 376);
    assert.equal(last.to, 379);
    assert.equal(last.rows.length, 4);
    assert.equal(last.rows[3], 379);

    const low = run(`paginateItems(Array.from({ length: 379 }, (_, i) => i + 1), 0, 25)`);
    assert.equal(low.page, 1);

    const empty = run(`paginateItems([], 3, 25)`);
    assert.equal(empty.page, 1);
    assert.equal(empty.totalPages, 1);
    assert.equal(empty.from, 0);
    assert.equal(empty.to, 0);
    assert.equal(empty.rows.length, 0);
    assert.equal(items.length, 379);
  });

  it("keeps per-table state and clamps the page when rows shrink", () => {
    const { run } = loadSharedUi();
    run(`tableUi("alpha").page = 5; tableUi("alpha").pageSize = 10;`);
    const shrunk = run(`sliceTablePage("alpha", Array.from({ length: 12 }, (_, i) => i + 1))`);
    assert.equal(shrunk.page, 2);
    assert.equal(shrunk.from, 11);
    assert.equal(shrunk.to, 12);

    // Deleting/filtering rows shrinks the list and clamps back to the last valid page.
    const clamped = run(`sliceTablePage("alpha", [1, 2, 3])`);
    assert.equal(clamped.page, 1);
    assert.equal(clamped.totalPages, 1);
    assert.equal(clamped.from, 1);
    assert.equal(clamped.to, 3);

    // Separate tables keep independent state.
    assert.equal(run(`tableUi("beta").page`), 1);
    assert.equal(run(`tableUi("beta").pageSize`), 25);
  });

  it("matches a table's search query across multiple fields", () => {
    const { run } = loadSharedUi();
    assert.equal(run(`matchesTableQuery("gamma", ["Alpha", "beta"])`), true);
    run(`tableUi("gamma").query = "  BETA "`);
    assert.equal(run(`matchesTableQuery("gamma", ["Alpha", "beta"])`), true);
    assert.equal(run(`matchesTableQuery("gamma", ["Alpha", "gamma"])`), false);
    run(`tableUi("gamma").query = ""`);
    assert.equal(run(`matchesTableQuery("gamma", [null, undefined])`), true);
  });

  it("renders a pager wired to shared bindings and state", () => {
    const { run } = loadSharedUi();
    const html: string = run(`renderTablePagerHtml({
      id: "ws-exec", page: 2, pageSize: 25, totalPages: 16, totalItems: 379, from: 26, to: 50
    })`);
    assert.ok(html.includes('data-table-pager="ws-exec"'));
    assert.ok(html.includes("Showing 26–50 of 379"));
    assert.ok(html.includes('data-table-page-size="ws-exec"'));
    assert.ok(html.includes(">10</option>"));
    assert.ok(html.includes(">25</option>"));
    assert.ok(html.includes(">50</option>"));
    assert.ok(html.includes(">100</option>"));
    assert.match(html, /<option value="25" selected>25<\/option>/);
    assert.ok(html.includes("Page 2 of 16"));
    const prev = html.match(/data-table-page-nav="prev"[^>]*>/)?.[0] || "";
    const next = html.match(/data-table-page-nav="next"[^>]*>/)?.[0] || "";
    assert.equal(prev.includes("disabled"), false);
    assert.equal(next.includes("disabled"), false);

    const first: string = run(`renderTablePagerHtml({
      id: "t", page: 1, pageSize: 10, totalPages: 3, totalItems: 21, from: 1, to: 10
    })`);
    assert.match(first, /data-table-page-nav="prev"[^>]*disabled/);
    assert.equal(/data-table-page-nav="next"[^>]*disabled/.test(first), false);

    const last: string = run(`renderTablePagerHtml({
      id: "t", page: 3, pageSize: 10, totalPages: 3, totalItems: 21, from: 21, to: 21
    })`);
    assert.match(last, /data-table-page-nav="next"[^>]*disabled/);

    const customSize: string = run(`renderTablePagerHtml({
      id: "t", page: 1, pageSize: 30, totalPages: 2, totalItems: 50, from: 1, to: 30
    })`);
    assert.match(customSize, /<option value="30" selected>30<\/option>/);
  });

  it("renders search markup with a clear button only while filtering", () => {
    const { run } = loadSharedUi();
    const empty: string = run(`renderTableSearchHtml("search-me", "Search rows…")`);
    assert.ok(empty.includes('data-table-search="search-me"'));
    assert.ok(empty.includes('placeholder="Search rows…"'));
    assert.equal(empty.includes("data-table-search-clear"), false);
    run(`tableUi("search-me").query = "foo"`);
    const filled: string = run(`renderTableSearchHtml("search-me", "Search rows…")`);
    assert.ok(filled.includes('value="foo"'));
    assert.ok(filled.includes('data-table-search-clear="search-me"'));
  });

  it("limits rendered execution rows to one page of the DOM", () => {
    const { run } = loadSharedUi();
    const rows = run(`renderExecutionTableHtml(
      Array.from({ length: 60 }, (_, i) => ({
        id: "exec-" + i,
        status: "completed",
        workflow_id: "wf",
        workflow_name: "Workflow",
        steps: [],
        created_at: "2026-01-01T00:00:00Z",
      })),
      { tableId: "dom-exec-test" }
    )`);
    assert.equal((rows.match(/<tr class="exec-clickable"/g) || []).length, 25);
    assert.ok(rows.includes('data-table-pager="dom-exec-test"'));
    assert.ok(rows.includes("Showing 1–25 of 60"));
    assert.ok(rows.includes("Page 1 of 3"));
    assert.equal(rows.includes('data-execution-id="exec-25"'), false);

    run(`tableUi("dom-exec-test").page = 3`);
    const nextPage = run(`renderExecutionTableHtml(
      Array.from({ length: 60 }, (_, i) => ({
        id: "exec-" + i,
        status: "completed",
        workflow_id: "wf",
        workflow_name: "Workflow",
        steps: [],
        created_at: "2026-01-01T00:00:00Z",
      })),
      { tableId: "dom-exec-test" }
    )`);
    assert.equal((nextPage.match(/<tr class="exec-clickable"/g) || []).length, 10);
    assert.ok(nextPage.includes("Showing 51–60 of 60"));
    assert.ok(nextPage.includes("Page 3 of 3"));
  });

  it("handles page navigation, per-page size, search, and clear via delegation", () => {
    const { run, listeners } = loadSharedUi();
    run(`globalThis.__renderCount = 0;`);
    run(`registerTableRenderer("delegate-test", () => { globalThis.__renderCount += 1; });`);
    run(`tableUi("delegate-test").page = 2; tableUi("delegate-test").totalPages = 4;`);

    const clickPrev = listeners.click[0];
    const change = listeners.change[0];
    const input = listeners.input[0];
    let prevented = false;

    clickPrev({
      target: fakeTarget({
        "[data-table-page-nav]": {
          disabled: false,
          getAttribute: (name: string) =>
            name === "data-table-id" ? "delegate-test" : name === "data-table-page-nav" ? "prev" : null,
        },
      }),
      preventDefault() {
        prevented = true;
      },
    });
    assert.equal(prevented, true);
    assert.equal(run(`tableUi("delegate-test").page`), 1);
    assert.equal(run(`globalThis.__renderCount`), 1);

    clickPrev({
      target: fakeTarget({
        "[data-table-page-nav]": {
          disabled: false,
          getAttribute: (name: string) =>
            name === "data-table-id" ? "delegate-test" : name === "data-table-page-nav" ? "next" : null,
        },
      }),
      preventDefault() {},
    });
    assert.equal(run(`tableUi("delegate-test").page`), 2);
    assert.equal(run(`globalThis.__renderCount`), 2);

    change({
      target: fakeTarget({
        "[data-table-page-size]": {
          value: "50",
          getAttribute: (name: string) => (name === "data-table-page-size" ? "delegate-test" : null),
        },
      }),
    });
    assert.equal(run(`tableUi("delegate-test").pageSize`), 50);
    assert.equal(run(`tableUi("delegate-test").page`), 1);
    assert.equal(run(`globalThis.__renderCount`), 3);

    run(`tableUi("delegate-test").page = 3`);
    input({
      target: fakeTarget({
        "[data-table-search]": {
          value: "needle",
          getAttribute: (name: string) => (name === "data-table-search" ? "delegate-test" : null),
        },
      }),
    });
    assert.equal(run(`tableUi("delegate-test").query`), "needle");
    assert.equal(run(`tableUi("delegate-test").page`), 1);
    assert.equal(run(`globalThis.__renderCount`), 4);

    run(`tableUi("delegate-test").page = 3`);
    listeners.click[0]({
      target: fakeTarget({
        "[data-table-search-clear]": {
          getAttribute: (name: string) => (name === "data-table-search-clear" ? "delegate-test" : null),
        },
      }),
      preventDefault() {},
    });
    assert.equal(run(`tableUi("delegate-test").query`), "");
    assert.equal(run(`tableUi("delegate-test").page`), 1);
    assert.equal(run(`globalThis.__renderCount`), 5);
  });
});

describe("every Teams data table is paginated and filterable", () => {
  const js = () => readClientAppSource();
  const html = () => readFileSync(join(projectRoot, "ui/public/index.html"), "utf8");
  const styles = () => readClientAsset("styles.css").text;

  const EXEC_TABLE_IDS = ["ws-exec", "member-exec"];
  const DIRECT_TABLE_IDS = [
    "ws-wf",
    "ws-sch",
    "ws-installed-apps",
    "member-logs",
    "member-analytics-model",
    "member-analytics-exec",
    "member-analytics-turns",
    "member-workflows",
    "exec-detail-logs",
    "member-sch",
    "kb-docs",
    "mkb-docs",
    "team-mem",
    "member-memory",
    "admin-teams",
    "admin-members",
    "admin-workflows",
    "admin-skills",
    "admin-skillmd",
    "members-directory",
  ];

  it("slices and registers a renderer for every table", () => {
    const src = js();
    for (const id of DIRECT_TABLE_IDS) {
      assert.ok(src.includes(`sliceTablePage("${id}"`), `${id} should slice through sliceTablePage`);
      assert.ok(src.includes(`registerTableRenderer("${id}"`), `${id} should register a pager renderer`);
    }
    for (const id of EXEC_TABLE_IDS) {
      assert.ok(src.includes(`tableId: "${id}"`), `${id} should paginate via renderExecutionTableHtml`);
      assert.ok(src.includes(`registerTableRenderer("${id}"`), `${id} should register a pager renderer`);
    }
    for (const id of [
      "compliance-policies",
      "compliance-roles",
      "compliance-subprocessors",
      "compliance-baas",
    ]) {
      assert.ok(src.includes(`"${id}"`), `${id} should be wired into the compliance table helper`);
      assert.ok(
        src.includes(`registerComplianceTableRenderer("${id}")`),
        `${id} should register its renderer`,
      );
    }
    assert.ok(src.includes("function complianceRecordPanelTable(id, items, fieldsFor, placeholder)"));
    assert.ok(src.includes("sliceTablePage(id, filtered)"));
    assert.ok(src.includes("renderTablePagerHtml({ id, ...page })"));
  });

  it("renders pagers and search/filter controls in the shared markup paths", () => {
    const src = js();
    const page = html();
    // Shared execution table renders a pager and member executions reuse it.
    assert.ok(src.includes("const pagerHtml = renderTablePagerHtml({ id: tableId, ...page });"));
    assert.ok(src.includes('tableId: "ws-exec"'));
    assert.ok(src.includes('tableId: "member-exec"'));
    // Workspace toolbars provide search/filter inputs.
    for (const id of ["ws-wf-search", "ws-sch-search", "ws-exec-search", "ws-exec-status", "ws-exec-member"]) {
      assert.ok(page.includes(`id="${id}"`), `${id} should exist in index.html`);
    }
    // Admin sections expose search inputs.
    for (const hook of [
      'data-table-search="admin-teams"',
      'data-table-search="admin-members"',
      'data-table-search="admin-workflows"',
      'id="admin-skills-filter"',
      'id="admin-skillmd-filter"',
    ]) {
      assert.ok(page.includes(hook), `${hook} should exist in index.html`);
    }
    // Shared search helper is used by tables that previously lacked filtering.
    for (const id of [
      "ws-installed-apps",
      "member-workflows",
      "exec-detail-logs",
      "member-sch",
      "mkb-docs",
      "member-memory",
    ]) {
      assert.ok(src.includes(`renderTableSearchHtml("${id}"`), `${id} should render a search control`);
    }
    // Member analytics renders its own search bar for each of its three tables.
    assert.ok(src.includes('renderTableSearchHtml(id, "Search analytics…")'));
    assert.ok(src.includes('member-analytics-model') && src.includes("member-analytics-turns"));
    // Compliance tables reuse a shared helper that renders search + pager per table.
    assert.ok(src.includes("renderTableSearchHtml(id, placeholder)"));
    // Knowledge base and Brain use their existing toolbar search plus paginated rendering.
    assert.ok(src.includes("renderTablePagerHtml({ id: \"kb-docs\""));
    assert.ok(src.includes("renderTablePagerHtml({ id: \"team-mem\""));
  });

  it("resets to page 1 when filters, searches, sorts, or tabs change", () => {
    const src = js();
    const expectations: Array<[string, string]> = [
      ["ws-exec", 'resetTablePage("ws-exec")'],
      ["ws-wf", 'resetTablePage("ws-wf")'],
      ["ws-sch", 'resetTablePage("ws-sch")'],
      ["member-exec", 'resetTablePage("member-exec")'],
      ["member-logs", 'resetTablePage("member-logs")'],
      ["kb-docs", 'resetTablePage("kb-docs")'],
      ["mkb-docs", 'resetTablePage("mkb-docs")'],
      ["team-mem", 'resetTablePage("team-mem")'],
      ["member-memory", 'resetTablePage("member-memory")'],
      ["admin-skills", 'resetTablePage("admin-skills")'],
      ["admin-skillmd", 'resetTablePage("admin-skillmd")'],
      ["member-sch", 'resetTablePage("member-sch")'],
      ["members-directory", 'resetTablePage("members-directory")'],
    ];
    for (const [id, needle] of expectations) {
      assert.ok(src.includes(needle), `${id} should reset to page 1 on filter/search changes`);
    }
    // Execution toolbar bindings cover status/member/search/sort/day/clear.
    const bindStart = src.indexOf('document.getElementById("ws-exec-search")?.addEventListener');
    const bindRegion = src.slice(bindStart, bindStart + 6000);
    assert.ok(bindStart >= 0);
    assert.ok(bindRegion.includes('resetTablePage("ws-exec")'));
    assert.ok(src.includes("function resetTableState(id, options = {})"));
  });

  it("ships the pagination/filter stylesheet in the Agents token system", () => {
    const css = styles();
    assert.ok(css.includes("31-table-pagination.css"));
    assert.ok(css.includes(".table-pager"));
    assert.ok(css.includes(".table-filter-bar"));
    assert.ok(css.includes("border-top: 1px solid var(--ag-line)"));
    assert.ok(css.includes("border-radius: var(--ag-r-pill)"));
  });
});

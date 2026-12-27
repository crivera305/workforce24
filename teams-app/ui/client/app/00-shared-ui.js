// 00-shared-ui.js — Helpers shared across workspace and member UI pages (executions, file trees, automations, memory tags).

/* -------------------------------------------------------------------------- */
/* Table pagination + filtering primitives (shared by all Teams data tables)  */
/* -------------------------------------------------------------------------- */

const TABLE_PAGE_SIZE_OPTIONS = [10, 25, 50, 100];
const TABLE_DEFAULT_PAGE_SIZE = 25;

/** Per-table UI state (page, pageSize, query) survives host re-renders. */
const tableUiStates = new Map();
const tableUiRenderers = new Map();

function tableUi(id, defaults = {}) {
  const key = String(id || "table");
  let st = tableUiStates.get(key);
  if (!st) {
    const size = Number(defaults.pageSize);
    st = {
      page: 1,
      pageSize: Number.isFinite(size) && size > 0 ? Math.floor(size) : TABLE_DEFAULT_PAGE_SIZE,
      query: String(defaults.query || ""),
      totalPages: 1,
      totalItems: 0,
    };
    tableUiStates.set(key, st);
  }
  return st;
}

function resetTablePage(id) {
  const st = tableUiStates.get(String(id || "table"));
  if (st) st.page = 1;
}

function resetTableState(id, options = {}) {
  const st = tableUi(id, options);
  st.page = 1;
  if (options.query !== undefined) st.query = String(options.query || "");
  return st;
}

function tableSearchQuery(id) {
  return String(tableUi(id).query || "").trim().toLowerCase();
}

/** True when any of the supplied fields contains the table's current query. */
function matchesTableQuery(id, fields) {
  const q = tableSearchQuery(id);
  if (!q) return true;
  const values = Array.isArray(fields) ? fields : [fields];
  return values
    .filter((value) => value !== undefined && value !== null)
    .join(" ")
    .toLowerCase()
    .includes(q);
}

function registerTableRenderer(id, renderFn) {
  if (typeof renderFn === "function") tableUiRenderers.set(String(id || "table"), renderFn);
}

function rerenderTable(id) {
  const fn = tableUiRenderers.get(String(id || "table"));
  if (fn) fn();
}

/**
 * Clamp + slice items for one page.
 * Returns { page, pageSize, totalPages, totalItems, from, to, rows }.
 */
function paginateItems(items, page = 1, pageSize = TABLE_DEFAULT_PAGE_SIZE) {
  const list = Array.isArray(items) ? items : [];
  const size = Math.max(1, Math.floor(Number(pageSize) || TABLE_DEFAULT_PAGE_SIZE));
  const totalItems = list.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / size));
  const current = Math.min(Math.max(1, Math.floor(Number(page) || 1)), totalPages);
  const start = (current - 1) * size;
  const rows = list.slice(start, start + size);
  const from = totalItems ? start + 1 : 0;
  const to = totalItems ? start + rows.length : 0;
  return { page: current, pageSize: size, totalPages, totalItems, from, to, rows };
}

/** Paginate using the table registry state and keep state clamped. */
function sliceTablePage(id, items, defaults = {}) {
  const st = tableUi(id, defaults);
  const result = paginateItems(items, st.page, st.pageSize);
  st.page = result.page;
  st.totalPages = result.totalPages;
  st.totalItems = result.totalItems;
  return result;
}

function renderTablePagerHtml({
  id,
  page,
  pageSize,
  totalPages,
  totalItems,
  from,
  to,
  pageSizeOptions = TABLE_PAGE_SIZE_OPTIONS,
  rangeLabel = "",
} = {}) {
  const safeId = escapeHtml(String(id || "table"));
  const current = Math.max(1, Number(page) || 1);
  const pages = Math.max(1, Number(totalPages) || 1);
  const size = Math.max(1, Number(pageSize) || TABLE_DEFAULT_PAGE_SIZE);
  const options = [...new Set([...pageSizeOptions, size].map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0))].sort(
    (a, b) => a - b,
  );
  const label = rangeLabel || `Showing ${Number(from) || 0}–${Number(to) || 0} of ${Number(totalItems) || 0}`;
  return `
    <div class="table-pager" data-table-pager="${safeId}" role="navigation" aria-label="Table pagination">
      <span class="table-pager-range" data-table-range="${safeId}">${escapeHtml(label)}</span>
      <div class="table-pager-controls">
        <label class="table-pager-size">
          <span class="table-pager-size-label">Rows per page</span>
          <select data-table-page-size="${safeId}" aria-label="Rows per page">
            ${options
              .map(
                (n) =>
                  `<option value="${n}"${n === size ? " selected" : ""}>${n}</option>`,
              )
              .join("")}
          </select>
        </label>
        <div class="table-pager-nav">
          <button type="button" class="ghost small table-pager-btn" data-table-page-nav="prev" data-table-id="${safeId}"${current <= 1 ? " disabled" : ""} aria-label="Previous page">Prev</button>
          <span class="table-pager-page mono" data-table-page-label="${safeId}">Page ${current} of ${pages}</span>
          <button type="button" class="ghost small table-pager-btn" data-table-page-nav="next" data-table-id="${safeId}"${current >= pages ? " disabled" : ""} aria-label="Next page">Next</button>
        </div>
      </div>
    </div>`;
}

/** Search/filter input wired to a table's shared state (for tables without a toolbar). */
function renderTableSearchHtml(id, placeholder = "Search…", options = {}) {
  const safeId = escapeHtml(String(id || "table"));
  const st = tableUi(id);
  const label = options.label || placeholder;
  const extra = options.extraHtml || "";
  return `
    <div class="table-filter-bar" role="search">
      <input type="search" class="table-filter-input" data-table-search="${safeId}" placeholder="${escapeHtml(placeholder)}" aria-label="${escapeHtml(label)}" value="${escapeHtml(st.query || "")}" autocomplete="off" />
      ${st.query ? `<button type="button" class="ghost small table-filter-clear" data-table-search-clear="${safeId}">Clear</button>` : ""}
      ${extra}
    </div>`;
}

/** Re-render after a table search input changed and keep keyboard focus in the input. */
function rerenderTablePreservingSearchFocus(id) {
  const wasFocused = document.activeElement?.matches?.(`[data-table-search="${CSS.escape(String(id))}"]`);
  rerenderTable(id);
  if (!wasFocused) return;
  const input = document.querySelector(`[data-table-search="${CSS.escape(String(id))}"]`);
  if (!input) return;
  if (document.activeElement !== input) input.focus();
  try {
    const end = input.value.length;
    input.setSelectionRange(end, end);
  } catch {
    /* Non-text search controls ignore selection APIs. */
  }
}

document.addEventListener("click", (event) => {
  const nav = event.target.closest?.("[data-table-page-nav]");
  if (nav && !nav.disabled) {
    const id = nav.getAttribute("data-table-id") || nav.closest("[data-table-pager]")?.getAttribute("data-table-pager");
    if (id) {
      event.preventDefault();
      const st = tableUi(id);
      const dir = nav.getAttribute("data-table-page-nav");
      if (dir === "prev") st.page = Math.max(1, st.page - 1);
      else if (dir === "next") st.page = Math.min(st.totalPages || st.page + 1, st.page + 1);
      else if (dir === "first") st.page = 1;
      else if (dir === "last") st.page = st.totalPages || st.page;
      rerenderTable(id);
    }
    return;
  }
  const clear = event.target.closest?.("[data-table-search-clear]");
  if (clear) {
    const id = clear.getAttribute("data-table-search-clear");
    if (!id) return;
    event.preventDefault();
    const st = tableUi(id);
    st.query = "";
    st.page = 1;
    rerenderTable(id);
  }
});

document.addEventListener("change", (event) => {
  const sizeSel = event.target.closest?.("[data-table-page-size]");
  if (!sizeSel) return;
  const id = sizeSel.getAttribute("data-table-page-size");
  if (!id) return;
  const st = tableUi(id);
  st.pageSize = Math.max(1, Math.floor(Number(sizeSel.value) || TABLE_DEFAULT_PAGE_SIZE));
  st.page = 1;
  rerenderTable(id);
});

document.addEventListener("input", (event) => {
  const input = event.target.closest?.("[data-table-search]");
  if (!input) return;
  const id = input.getAttribute("data-table-search");
  if (!id) return;
  const st = tableUi(id);
  st.query = String(input.value || "");
  st.page = 1;
  rerenderTablePreservingSearchFocus(id);
});

/* -------------------------------------------------------------------------- */
/* Executions (workspace Executions page + member Executions tab)             */
/* -------------------------------------------------------------------------- */

function execMemberLabel(ex) {
  return ex.member_name || ex.member_id || "—";
}

function formatExecDuration(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.round((ms % 60_000) / 1000);
  return `${mins}m ${secs}s`;
}

function formatExecCost(cost) {
  if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0) return "—";
  if (cost === 0) return "$0.00";
  return `$${cost < 0.01 ? cost.toFixed(4) : cost.toFixed(2)}`;
}

function formatExecTokens(tokens) {
  const total = typeof tokens === "number" ? tokens : Number(tokens?.total) || 0;
  if (!total) return "—";
  if (total >= 1_000_000) return `${(total / 1_000_000).toFixed(2)}M`;
  if (total >= 1_000) return `${(total / 1_000).toFixed(1)}k`;
  return String(total);
}

function formatExecWhen(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatExecSteps(steps) {
  if (!steps || typeof steps !== "object") return "—";
  const total = Number(steps.total) || 0;
  const ok = Number(steps.succeeded) || 0;
  const fail = Number(steps.failed) || 0;
  if (!total && !ok && !fail) return "—";
  const label = `${ok}/${total || ok + fail}`;
  return fail ? `${label} · ${fail} failed` : label;
}

function execWorkflowLabel(ex) {
  return ex.workflow_name || workflowLabel(ex.workflow_id) || ex.workflow_id || "—";
}

/** Lower-cased searchable text for an execution row; extraFields adds page-specific values. */
function executionSearchHaystack(ex, extraFields = []) {
  return [
    ex.id,
    ex.status,
    ex.workflow_id,
    execWorkflowLabel(ex),
    ...extraFields,
    ...(Array.isArray(ex.apps) ? ex.apps : []),
    formatExecSteps(ex.steps),
    formatExecCost(ex.cost_usd),
    formatExecTokens(ex.tokens),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function sortExecutionRows(list, sortKey) {
  const sorted = [...list];
  const key = sortKey || "created_desc";
  const byStr = (a, b, getter, dir = 1) =>
    String(getter(a) || "").localeCompare(String(getter(b) || ""), undefined, { sensitivity: "base" }) * dir;
  const byNum = (a, b, getter, dir = 1) => {
    const av = getter(a);
    const bv = getter(b);
    const an = typeof av === "number" && Number.isFinite(av) ? av : dir > 0 ? -Infinity : Infinity;
    const bn = typeof bv === "number" && Number.isFinite(bv) ? bv : dir > 0 ? -Infinity : Infinity;
    return (an - bn) * dir;
  };
  switch (key) {
    case "created_asc":
      return sorted.sort((a, b) => byStr(a, b, (x) => x.created_at, 1));
    case "updated_desc":
      return sorted.sort((a, b) => byStr(a, b, (x) => x.updated_at || x.created_at, -1));
    case "duration_desc":
      return sorted.sort((a, b) => byNum(a, b, (x) => x.duration_ms, -1));
    case "duration_asc":
      return sorted.sort((a, b) => byNum(a, b, (x) => x.duration_ms, 1));
    case "cost_desc":
      return sorted.sort((a, b) => byNum(a, b, (x) => x.cost_usd, -1));
    case "cost_asc":
      return sorted.sort((a, b) => byNum(a, b, (x) => x.cost_usd, 1));
    case "status":
      return sorted.sort((a, b) => byStr(a, b, (x) => x.status, 1) || byStr(a, b, (x) => x.created_at, -1));
    case "workflow":
      return sorted.sort((a, b) => byStr(a, b, execWorkflowLabel, 1) || byStr(a, b, (x) => x.created_at, -1));
    case "member":
      return sorted.sort((a, b) => byStr(a, b, execMemberLabel, 1) || byStr(a, b, (x) => x.created_at, -1));
    case "created_desc":
    default:
      return sorted.sort((a, b) => byStr(a, b, (x) => x.created_at, -1));
  }
}

function executionSortHeader(col, label, sortKey, sortAttr, options = {}) {
  const active =
    (col === "created" && (sortKey === "created_desc" || sortKey === "created_asc")) ||
    (col === "updated" && sortKey === "updated_desc") ||
    (col === "duration" && (sortKey === "duration_desc" || sortKey === "duration_asc")) ||
    (col === "cost" && (sortKey === "cost_desc" || sortKey === "cost_asc")) ||
    (col === "status" && sortKey === "status") ||
    (col === "workflow" && sortKey === "workflow") ||
    (options.includeMember && col === "member" && sortKey === "member");
  const asc =
    sortKey.endsWith("_asc") ||
    sortKey === "status" ||
    sortKey === "workflow" ||
    (options.includeMember && sortKey === "member");
  return `<th class="sortable${active ? ` is-sorted${asc ? " is-sorted-asc" : ""}` : ""}" ${sortAttr}="${col}" scope="col">${label}</th>`;
}

function executionKpisHtml(list) {
  const completed = list.filter((ex) => String(ex.status).toLowerCase() === "completed").length;
  const failed = list.filter((ex) => String(ex.status).toLowerCase() === "failed").length;
  const running = list.filter((ex) => ["running", "queued", "pending"].includes(String(ex.status).toLowerCase())).length;
  const totalTokens = list.reduce((sum, ex) => sum + (Number(ex.tokens?.total) || 0), 0);
  const costs = list
    .map((ex) => ex.cost_usd)
    .filter((n) => typeof n === "number" && Number.isFinite(n) && n >= 0);
  const totalCost = costs.length ? costs.reduce((sum, n) => sum + n, 0) : null;
  const durations = list.map((ex) => ex.duration_ms).filter((n) => typeof n === "number" && Number.isFinite(n) && n >= 0);
  const avg = durations.length ? durations.reduce((sum, n) => sum + n, 0) / durations.length : null;
  return `
    <div class="emp-kpi"><span class="meta">Total</span><strong>${list.length}</strong></div>
    <div class="emp-kpi"><span class="meta">Completed</span><strong>${completed}</strong><span class="meta">${failed} failed · ${running} active</span></div>
    <div class="emp-kpi"><span class="meta">Tokens</span><strong>${escapeHtml(formatExecTokens(totalTokens))}</strong><span class="meta">${avg != null ? `avg ${formatExecDuration(avg)}` : "duration n/a"}</span></div>
    <div class="emp-kpi"><span class="meta">Cost</span><strong>${escapeHtml(formatExecCost(totalCost))}</strong><span class="meta">${costs.length} priced run${costs.length === 1 ? "" : "s"}</span></div>
  `;
}

function renderExecutionRowHtml(ex, options = {}) {
  const includeMember = Boolean(options.includeMember);
  const apps = Array.isArray(ex.apps) ? ex.apps : [];
  const appsHtml = apps.length
    ? apps.map((a) => `<span class="badge">${escapeHtml(a)}</span>`).join("")
    : `<span class="meta">—</span>`;
  const memberCell = includeMember
    ? `<td>${
        ex.member_id
          ? `<button type="button" class="ghost small" data-open-exec-member="${escapeHtml(ex.member_id)}">${escapeHtml(execMemberLabel(ex))}</button>`
          : `<span class="meta">—</span>`
      }</td>`
    : "";
  return `
            <tr class="exec-clickable" role="button" tabindex="0" data-execution-id="${escapeHtml(ex.id)}">
              <td>
                <button type="button" class="exec-chip" data-execution-id="${escapeHtml(ex.id)}" title="Open execution">
                  <span class="exec-chip-id">${escapeHtml(ex.id)}</span>
                </button>
              </td>
              <td><span class="badge ${escapeHtml(ex.status || "")}">${escapeHtml(ex.status || "unknown")}</span></td>
              ${memberCell}
              <td>
                <div class="emp-exec-workflow">
                  <strong>${escapeHtml(execWorkflowLabel(ex))}</strong>
                  <span class="meta">${escapeHtml(ex.workflow_id || "")}</span>
                </div>
              </td>
              <td>${escapeHtml(formatExecSteps(ex.steps))}</td>
              <td>${escapeHtml(formatExecDuration(ex.duration_ms))}</td>
              <td>${escapeHtml(formatExecTokens(ex.tokens))}</td>
              <td><strong>${escapeHtml(formatExecCost(ex.cost_usd))}</strong></td>
              <td><div class="emp-exec-apps">${appsHtml}</div></td>
              <td title="${escapeHtml(ex.created_at || "")}">${escapeHtml(formatExecWhen(ex.created_at))}</td>
              <td title="${escapeHtml(ex.updated_at || ex.created_at || "")}">${escapeHtml(formatExecWhen(ex.updated_at || ex.created_at))}</td>
            </tr>`;
}

function renderExecutionTableHtml(list, options = {}) {
  const sortKey = options.sortKey || "created_desc";
  const sortAttr = options.sortAttr || "data-exec-sort-col";
  const includeMember = Boolean(options.includeMember);
  const tableId = options.tableId || "executions";
  const page = sliceTablePage(tableId, list, { pageSize: options.pageSize });
  const pagerHtml = renderTablePagerHtml({ id: tableId, ...page });
  const th = (col, label) => executionSortHeader(col, label, sortKey, sortAttr, { includeMember });
  return `
    <div class="table-pagination-block">
      <div class="emp-exec-table-wrap">
        <table class="emp-exec-table">
          <thead>
            <tr>
              <th scope="col">Execution</th>
              ${th("status", "Status")}
              ${includeMember ? th("member", "Member") : ""}
              ${th("workflow", "Workflow")}
              <th scope="col">Steps</th>
              ${th("duration", "Duration")}
              <th scope="col">Tokens</th>
              ${th("cost", "Cost")}
              <th scope="col">Apps</th>
              ${th("created", "Created")}
              ${th("updated", "Updated")}
            </tr>
          </thead>
          <tbody>
            ${page.rows.map((ex) => renderExecutionRowHtml(ex, { includeMember })).join("")}
          </tbody>
        </table>
      </div>
      ${pagerHtml}
    </div>`;
}

/** Fill a "member" filter <select> with an "All members" option (shared by workflow + execution toolbars). */
function fillMemberFilterOptions(select, current, options = {}) {
  if (!select) return;
  const members = (state.members || []).slice();
  if (options.sortByName) {
    members.sort((a, b) =>
      String(a.name || a.id).localeCompare(String(b.name || b.id), undefined, { sensitivity: "base" }),
    );
  }
  select.innerHTML =
    `<option value="">All members</option>` +
    members
      .map(
        (m) =>
          `<option value="${escapeHtml(m.id)}"${m.id === current ? " selected" : ""}>${escapeHtml(m.name || m.id)}</option>`,
      )
      .join("");
  if (current && !members.some((m) => m.id === current)) {
    select.insertAdjacentHTML(
      "beforeend",
      `<option value="${escapeHtml(current)}" selected>${escapeHtml(current)}</option>`,
    );
  }
}

/* -------------------------------------------------------------------------- */
/* File trees (team settings files + member workspace files)                  */
/* -------------------------------------------------------------------------- */

const GH_ICON_DIR =
  '<svg class="gh-tree-icon is-dir" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M1.75 1A1.75 1.75 0 000 2.75v10.5C0 14.216.784 15 1.75 15h12.5A1.75 1.75 0 0016 13.25v-8.5A1.75 1.75 0 0014.25 3H7.5a.25.25 0 01-.2-.1l-.9-1.2C6.07 1.26 5.55 1 5 1H1.75z"/></svg>';
const GH_ICON_FILE =
  '<svg class="gh-tree-icon is-file" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M2 1.75C2 .784 2.784 0 3.75 0h6.586c.464 0 .909.184 1.237.513l2.914 2.914c.329.328.513.773.513 1.237v9.586A1.75 1.75 0 0113.25 16h-9.5A1.75 1.75 0 012 14.25Zm1.75-.25a.25.25 0 00-.25.25v12.5c0 .138.112.25.25.25h9.5a.25.25 0 00.25-.25V6h-2.75A1.75 1.75 0 019 4.25V1.5Zm6.75.062V4.25c0 .138.112.25.25.25h2.688l-.011-.013-2.914-2.914-.013-.011Z"/></svg>';
const GH_ICON_CHEVRON =
  '<svg class="gh-tree-chevron-icon" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M4.427 3.427 6.896 5.896a.25.25 0 0 1 0 .354L4.427 8.719A.25.25 0 0 1 4 8.542V3.604a.25.25 0 0 1 .427-.177Z"/></svg>';

/**
 * Render a gh-tree file tree.
 * options: { expandedDirs: Set, selectedPath: string, dirAttr: string, fileAttr: string }
 */
function renderGhTreeNodes(node, depth = 0, options) {
  const level = depth + 1;
  return sortedTeamTreeChildren(node)
    .map((child) => {
      if (child.kind === "dir") {
        const open = options.expandedDirs.has(child.path);
        return `
          <div class="gh-tree-group" role="group">
            <button type="button" class="gh-tree-item is-dir${open ? " is-open" : ""}" role="treeitem" aria-expanded="${open}" aria-level="${level}" ${options.dirAttr}="${escapeHtml(child.path)}" style="--level:${level}">
              <span class="gh-tree-spacer" aria-hidden="true"></span>
              <span class="gh-tree-toggle" aria-hidden="true">${GH_ICON_CHEVRON}</span>
              <span class="gh-tree-content">
                <span class="gh-tree-visual" aria-hidden="true">${GH_ICON_DIR}</span>
                <span class="gh-tree-label">${escapeHtml(child.name)}</span>
              </span>
            </button>
            ${open ? `<div class="gh-tree-children">${renderGhTreeNodes(child, depth + 1, options)}</div>` : ""}
          </div>`;
      }
      const selected = child.path === options.selectedPath;
      return `
        <button type="button" class="gh-tree-item is-file${selected ? " is-selected" : ""}" role="treeitem"${selected ? ' aria-current="true"' : ""} aria-selected="${selected}" aria-level="${level}" ${options.fileAttr}="${escapeHtml(child.path)}" style="--level:${level}" title="${escapeHtml(child.path)}">
          <span class="gh-tree-spacer" aria-hidden="true"></span>
          <span class="gh-tree-toggle is-empty" aria-hidden="true"></span>
          <span class="gh-tree-content">
            <span class="gh-tree-visual" aria-hidden="true">${GH_ICON_FILE}</span>
            <span class="gh-tree-label">${escapeHtml(child.name)}</span>
          </span>
        </button>`;
    })
    .join("");
}

function renderGhFilePathCrumbs(containerId, filePath, repoFallback) {
  const el = document.getElementById(containerId);
  if (!el) return;
  const repo = repoFallback;
  if (!filePath) {
    el.innerHTML = `<span class="gh-crumb-current">${escapeHtml(repo)}</span>`;
    return;
  }
  const parts = filePath.split("/").filter(Boolean);
  const bits = [`<span class="gh-crumb-root">${escapeHtml(repo)}</span>`];
  parts.forEach((part, index) => {
    bits.push(`<span class="gh-crumb-sep">/</span>`);
    if (index === parts.length - 1) {
      bits.push(`<strong class="gh-crumb-current">${escapeHtml(part)}</strong>`);
    } else {
      bits.push(`<span class="gh-crumb-seg">${escapeHtml(part)}</span>`);
    }
  });
  el.innerHTML = bits.join("");
}

/* -------------------------------------------------------------------------- */
/* Automations (workspace Automations page + member scheduler table)          */
/* -------------------------------------------------------------------------- */

function automationKpiCardsHtml(list) {
  const active = list.filter((sch) => sch.enabled).length;
  const paused = list.length - active;
  const recurring = list.filter((sch) => sch.mode === "recurring").length;
  return `
      <div class="emp-kpi"><span class="meta">Automations</span><strong>${list.length}</strong></div>
      <div class="emp-kpi"><span class="meta">Active</span><strong>${active}</strong><span class="meta">${paused} paused</span></div>
      <div class="emp-kpi"><span class="meta">Recurring</span><strong>${recurring}</strong></div>
      <div class="emp-kpi"><span class="meta">One-time</span><strong>${list.length - recurring}</strong></div>`;
}

function automationNameCellHtml(sch) {
  return `<td>
                <div class="emp-exec-workflow">
                  <strong>${escapeHtml(sch.name || sch.workflow_id || sch.id)}</strong>
                  <span class="meta">${escapeHtml(sch.id || "")}</span>
                </div>
              </td>`;
}

function automationStatusCellHtml(sch) {
  return `<td><span class="badge ${sch.enabled ? "completed" : "pending"}">${sch.enabled ? "active" : "paused"}</span></td>`;
}

function automationCadenceCellHtml(sch) {
  return `<td>
                <div class="emp-exec-workflow">
                  <strong>${escapeHtml(sch.mode || "—")}</strong>
                  <span class="meta">${escapeHtml(formatCadence(sch))}</span>
                </div>
              </td>`;
}

function automationWorkflowCellHtml(sch) {
  return `<td>
                <div class="emp-exec-workflow">
                  <strong>${escapeHtml(sch.workflow_name || scheduleWorkflowLabel(sch))}</strong>
                  <span class="meta">${escapeHtml(sch.workflow_id || "")}</span>
                </div>
              </td>`;
}

function automationNextRunInputHtml(sch, attrs = "") {
  const nextLocal = toDatetimeLocalValue(sch.next_run_at || sch.run_at);
  return `<input
                    type="datetime-local"
                    class="emp-sch-next-run-input"
                    ${attrs}
                    value="${escapeHtml(nextLocal)}"
                    title="${escapeHtml(sch.next_run_at || "Set next run")}"
                    aria-label="Next run for ${escapeHtml(sch.name || sch.id)}"
                  />`;
}

function automationLastRunCellHtml(sch) {
  const lastHtml = sch.last_execution_id
    ? `<button type="button" class="exec-chip" data-execution-id="${escapeHtml(sch.last_execution_id)}" title="Open execution">
                    <span class="exec-chip-id">${escapeHtml(sch.last_execution_id)}</span>
                    ${
                      sch.last_status
                        ? `<span class="badge ${escapeHtml(sch.last_status)}">${escapeHtml(sch.last_status)}</span>`
                        : ""
                    }
                  </button>`
    : `<span class="meta">—</span>`;
  return `<td>${lastHtml}</td>`;
}

function automationRunsCellHtml(sch) {
  const runCount = Number(sch.run_count) || 0;
  return `<td><strong title="Executions for this member + workflow">${runCount}</strong></td>`;
}

/* -------------------------------------------------------------------------- */
/* Memory tags (team Brain + member Brain)                                    */
/* -------------------------------------------------------------------------- */

function memoryTagsHtml(tags) {
  const list = Array.isArray(tags) ? tags : [];
  if (!list.length) return "";
  return `<div class="mem-tags">${list
    .slice(0, 6)
    .map((tag) => `<span class="mem-tag">#${escapeHtml(tag)}</span>`)
    .join("")}</div>`;
}

function memoryTagSpansHtml(tags) {
  const list = Array.isArray(tags) ? tags : [];
  return list.map((tag) => `<span class="mem-tag">#${escapeHtml(tag)}</span>`).join("");
}

/* -------------------------------------------------------------------------- */
/* Modal dialogs (shared shell for knowledge base, confirm, and compliance)   */
/* -------------------------------------------------------------------------- */

const modalShellStack = [];

function onModalShellKeydown(event) {
  if (event.key !== "Escape") return;
  while (modalShellStack.length) {
    const shell = modalShellStack[modalShellStack.length - 1];
    if (!shell.backdrop.isConnected) {
      modalShellStack.pop();
      continue;
    }
    if (!shell.escape) return;
    event.preventDefault();
    shell.close("escape");
    return;
  }
}

window.addEventListener("keydown", onModalShellKeydown);

/**
 * Mount a modal backdrop + dialog shell and wire Escape (LIFO across stacked
 * modals), backdrop click, and close-button delegation.
 *
 * options: {
 *   host, id, backdropClass, dialogClass, labelledBy, label, html,
 *   closeSelector, locked, escape, focusSelector, onClose
 * }
 * Returns { backdrop, dialog, close }.
 */
function openModalShell(options = {}) {
  const host = options.host || document.body;
  const backdrop = document.createElement("div");
  if (options.id) backdrop.id = options.id;
  backdrop.className = ["exec-modal-backdrop", options.backdropClass || ""].filter(Boolean).join(" ");
  const dialog = document.createElement("div");
  dialog.className = ["exec-modal", options.dialogClass || ""].filter(Boolean).join(" ");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  if (options.labelledBy) dialog.setAttribute("aria-labelledby", options.labelledBy);
  else dialog.setAttribute("aria-label", options.label || "Dialog");
  dialog.innerHTML = options.html || "";
  backdrop.appendChild(dialog);

  let closed = false;
  const close = (reason = "close") => {
    if (closed) return;
    closed = true;
    const index = modalShellStack.indexOf(shell);
    if (index >= 0) modalShellStack.splice(index, 1);
    backdrop.remove();
    options.onClose?.(reason);
  };
  const shell = { backdrop, dialog, close, escape: options.escape !== false };
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) {
      if (!options.locked) close("backdrop");
      return;
    }
    if (options.closeSelector && event.target.closest?.(options.closeSelector)) close("button");
  });
  modalShellStack.push(shell);
  host.appendChild(backdrop);
  if (options.focusSelector) dialog.querySelector(options.focusSelector)?.focus();
  return shell;
}

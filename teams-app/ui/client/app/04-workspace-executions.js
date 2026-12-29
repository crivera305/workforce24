// 04-workspace-executions.js — Workspace executions page (filters, KPIs, charts, heatmap, tabs). (source lines 1583-2051; concatenated in filename order into /app.js)
function formatWorkspaceExecDayLabel(dayKey) {
  if (!dayKey) return "";
  const d = new Date(`${dayKey}T12:00:00`);
  if (Number.isNaN(d.getTime())) return dayKey;
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function workspaceExecutionMatchesFilters(ex, options = {}) {
  const dayFilter = workspaceExecFilters.day;
  if (dayFilter && toLocalDateKey(ex.created_at) !== dayFilter) return false;
  const status = String(ex.status || "").toLowerCase();
  const statusFilter = workspaceExecFilters.status;
  if (!options.ignoreStatus) {
    if (statusFilter === "queued") {
      if (!["queued", "pending"].includes(status)) return false;
    } else if (statusFilter === "active") {
      if (!["running", "queued", "pending"].includes(status)) return false;
    } else if (statusFilter && status !== statusFilter) {
      return false;
    }
  }
  const memberFilter = workspaceExecFilters.member;
  if (memberFilter && String(ex.member_id || "") !== memberFilter) return false;
  const q = workspaceExecFilters.search.trim().toLowerCase();
  if (!q) return true;
  return executionSearchHaystack(ex, [ex.member_id, ex.member_name]).includes(q);
}

function sortWorkspaceExecutions(list) {
  return sortExecutionRows(list, workspaceExecFilters.sort);
}

function syncWorkspaceExecToolbar() {
  const search = document.getElementById("ws-exec-search");
  const status = document.getElementById("ws-exec-status");
  const member = document.getElementById("ws-exec-member");
  const sort = document.getElementById("ws-exec-sort");
  const dayWrap = document.getElementById("ws-exec-day-filter");
  const dayLabel = document.getElementById("ws-exec-day-label");
  if (search) search.value = workspaceExecFilters.search;
  if (status) status.value = workspaceExecFilters.status;
  if (sort) sort.value = workspaceExecFilters.sort;
  if (dayWrap && dayLabel) {
    const day = workspaceExecFilters.day;
    if (day) {
      dayLabel.textContent = formatWorkspaceExecDayLabel(day);
      dayWrap.hidden = false;
    } else {
      dayLabel.textContent = "";
      dayWrap.hidden = true;
    }
  }
  if (member) fillMemberFilterOptions(member, workspaceExecFilters.member, { sortByName: true });
}

function renderWorkspaceExecKpis(list) {
  const host = document.getElementById("ws-exec-kpis");
  if (!host) return;
  if (!list.length) {
    host.hidden = true;
    host.innerHTML = "";
    return;
  }
  host.hidden = false;
  host.innerHTML = executionKpisHtml(list);
}

function buildExecutionStatusBreakdown(list) {
  let completed = 0;
  let failed = 0;
  let active = 0;
  let waiting = 0;
  let other = 0;
  for (const ex of list || []) {
    const status = String(ex.status || "").toLowerCase();
    if (status === "completed") completed += 1;
    else if (status === "failed") failed += 1;
    else if (status === "waiting_approval") waiting += 1;
    else if (["running", "queued", "pending"].includes(status)) active += 1;
    else other += 1;
  }
  return [
    { key: "completed", label: "Completed", count: completed, color: "#00a38d", filter: "completed" },
    { key: "failed", label: "Failed", count: failed, color: "#e02424", filter: "failed" },
    {
      key: "waiting",
      label: "Awaiting approval",
      count: waiting,
      color: "#b7791f",
      filter: "waiting_approval",
    },
    { key: "active", label: "Active", count: active, color: "#ff7a59", filter: "active" },
    { key: "other", label: "Other", count: other, color: "#7c98b6", filter: "" },
  ].filter((s) => s.count > 0);
}

function buildExecutionModelBreakdown(list) {
  const byKey = new Map();
  for (const ex of list || []) {
    const models = Array.isArray(ex.models) ? ex.models : [];
    if (!models.length) continue;
    for (const entry of models) {
      const model = String(entry?.model || "").trim();
      if (!model) continue;
      const provider = String(entry?.provider || "").trim() || "unknown";
      const key = `${provider}\0${model}`;
      const cur = byKey.get(key) || {
        model,
        provider,
        steps: 0,
        tokens: 0,
        executions: 0,
      };
      cur.steps += Number(entry.steps) || 0;
      cur.tokens += Number(entry.tokens) || 0;
      cur.executions += 1;
      byKey.set(key, cur);
    }
  }
  return [...byKey.values()].sort(
    (a, b) => b.tokens - a.tokens || b.steps - a.steps || b.executions - a.executions,
  );
}

function renderStatusDonutSvg(segments) {
  const total = segments.reduce((sum, s) => sum + s.count, 0);
  if (!total) return "";
  const size = 148;
  const stroke = 22;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const selectedStatus = workspaceExecFilters.status;
  let offset = 0;
  const arcs = segments
    .map((s) => {
      const len = (s.count / total) * circumference;
      const activeClass = s.filter && s.filter === selectedStatus ? " is-active" : "";
      const interactive = s.filter
        ? `class="exec-donut-arc${activeClass}" data-exec-status-filter="${escapeHtml(s.filter)}" style="cursor:pointer"`
        : `class="exec-donut-arc"`;
      const arc = `<circle
        ${interactive}
        cx="${size / 2}" cy="${size / 2}" r="${radius}"
        fill="none"
        stroke="${escapeHtml(s.color)}"
        stroke-width="${stroke}"
        stroke-dasharray="${len.toFixed(2)} ${(circumference - len).toFixed(2)}"
        stroke-dashoffset="${(-offset).toFixed(2)}"
        transform="rotate(-90 ${size / 2} ${size / 2})"
      ><title>${escapeHtml(s.label)}: ${s.count}</title></circle>`;
      offset += len;
      return arc;
    })
    .join("");
  const successRate = Math.round(((segments.find((s) => s.key === "completed")?.count || 0) / total) * 100);
  return `
    <svg class="exec-donut-svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="Execution outcomes">
      <circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none" stroke="#e8eef4" stroke-width="${stroke}"></circle>
      ${arcs}
      <text x="50%" y="48%" text-anchor="middle" class="exec-donut-center-value">${successRate}%</text>
      <text x="50%" y="62%" text-anchor="middle" class="exec-donut-center-label">success</text>
    </svg>`;
}

function renderExecutionVisualizations(list) {
  const host = document.getElementById("exec-viz-charts");
  const subtitle = document.getElementById("exec-viz-subtitle");
  if (!host) return;
  const rows = Array.isArray(list) ? list : [];
  if (subtitle) {
    subtitle.textContent = workspaceExecFilters.day
      ? `Filtered to ${formatWorkspaceExecDayLabel(workspaceExecFilters.day)}`
      : "Based on the current filters";
  }
  if (!rows.length) {
    host.innerHTML = `<p class="empty">No executions match these filters.</p>`;
    return;
  }

  const statusSegments = buildExecutionStatusBreakdown(rows);
  const selectedStatus = workspaceExecFilters.status;
  const models = buildExecutionModelBreakdown(rows).slice(0, 6);
  const maxModelTokens = Math.max(1, ...models.map((m) => m.tokens || m.steps || m.executions));
  const statusLegend = statusSegments
    .map(
      (s) => `
      <button type="button" class="exec-viz-legend-item${s.filter && s.filter === selectedStatus ? " is-active" : ""}" data-exec-status-filter="${escapeHtml(s.filter)}" ${s.filter ? "" : "disabled"}>
        <span class="exec-viz-swatch" style="background:${escapeHtml(s.color)}"></span>
        <span>${escapeHtml(s.label)}</span>
        <strong>${s.count}</strong>
      </button>`,
    )
    .join("");

  const modelRows = models.length
    ? models
        .map((m) => {
          const value = m.tokens || m.steps || m.executions;
          const width = Math.max(4, Math.round((value / maxModelTokens) * 100));
          const label = m.provider && m.provider !== "unknown" ? `${m.model} · ${m.provider}` : m.model;
          return `
          <div class="exec-model-row" title="${escapeHtml(label)}">
            <div class="exec-model-label">${escapeHtml(m.model)}</div>
            <div class="exec-model-track"><span class="exec-model-fill" style="width:${width}%"></span></div>
            <div class="exec-model-meta">
              <strong>${escapeHtml(formatExecTokens(m.tokens))}</strong>
              <span class="meta">${m.executions} run${m.executions === 1 ? "" : "s"} · ${m.steps} step${m.steps === 1 ? "" : "s"}</span>
            </div>
          </div>`;
        })
        .join("")
    : `<p class="empty">No model usage recorded on these runs.</p>`;

  host.innerHTML = `
    <article class="exec-viz-card">
      <h3>Outcomes</h3>
      <div class="exec-donut-layout">
        ${renderStatusDonutSvg(statusSegments)}
        <div class="exec-viz-legend">${statusLegend}</div>
      </div>
    </article>
    <article class="exec-viz-card">
      <h3>Models</h3>
      <div class="exec-model-bars">${modelRows}</div>
    </article>`;
}

function renderWorkspaceExecutions(executions) {
  const host = document.getElementById("workspace-executions");
  const countEl = document.getElementById("ws-exec-count");
  if (!host) return;
  syncWorkspaceExecToolbar();
  const list = Array.isArray(executions) ? executions : [];
  if (!list.length) {
    renderWorkspaceExecKpis([]);
    renderExecutionVisualizations([]);
    if (countEl) countEl.textContent = "";
    host.innerHTML = `<p class="empty">No executions yet. Start a workflow to create one.</p>`;
    return;
  }
  const filtered = sortWorkspaceExecutions(list.filter((ex) => workspaceExecutionMatchesFilters(ex)));
  const vizSource = list.filter((ex) => workspaceExecutionMatchesFilters(ex, { ignoreStatus: true }));
  renderWorkspaceExecKpis(filtered);
  renderExecutionVisualizations(vizSource);
  if (countEl) {
    const dayNote = workspaceExecFilters.day
      ? ` on ${formatWorkspaceExecDayLabel(workspaceExecFilters.day)}`
      : "";
    countEl.textContent =
      filtered.length === list.length && !workspaceExecFilters.day
        ? `Showing ${list.length} execution${list.length === 1 ? "" : "s"}`
        : `Showing ${filtered.length} of ${list.length} executions${dayNote}`;
  }
  if (!filtered.length) {
    host.innerHTML = workspaceExecFilters.day
      ? `<p class="empty">No executions on ${escapeHtml(formatWorkspaceExecDayLabel(workspaceExecFilters.day))}.</p>`
      : `<p class="empty">No executions match these filters.</p>`;
    return;
  }
  host.innerHTML = renderExecutionTableHtml(filtered, {
    tableId: "ws-exec",
    sortKey: workspaceExecFilters.sort,
    sortAttr: "data-ws-exec-sort-col",
    includeMember: true,
  });
}

function resetWorkspaceExecPage() {
  resetTablePage("ws-exec");
}

registerTableRenderer("ws-exec", () => renderWorkspaceExecutions(workspaceExecutionsCache));

function renderWorkspaceApprovals(approvals) {
  const host = document.getElementById("ws-approvals-panel");
  if (!host) return;
  const list = Array.isArray(approvals) ? approvals : [];
  if (!list.length) {
    host.hidden = true;
    host.innerHTML = "";
    return;
  }
  host.hidden = false;
  host.innerHTML = `
    <div class="ws-approvals-head">
      <h3>Awaiting approval (${list.length})</h3>
      <p class="meta">Runs paused at an Approval: request step until an operator decides.</p>
    </div>
    ${list
      .map(
        (a) => `
      <article class="ws-approval-item" data-approval-execution="${escapeHtml(a.execution_id)}" data-approval-step="${escapeHtml(a.step_id)}">
        <div class="ws-approval-main">
          <strong>${escapeHtml(a.title || "Approval required")}</strong>
          ${a.message ? `<p class="ws-approval-message">${escapeHtml(a.message)}</p>` : ""}
          <span class="meta">${escapeHtml(a.workflow_name || a.workflow_id || "")} · ${escapeHtml(a.execution_id)} · ${escapeHtml(a.step_id)}${a.member_name ? ` · ${escapeHtml(a.member_name)}` : ""}${a.requested_at ? ` · ${escapeHtml(formatExecWhen(a.requested_at))}` : ""}</span>
        </div>
        <div class="ws-approval-actions">
          <button type="button" class="primary small" data-approval-action="approve">Approve</button>
          <button type="button" class="ghost small" data-approval-action="reject">Reject</button>
          <button type="button" class="ghost small" data-execution-id="${escapeHtml(a.execution_id)}">Open run</button>
        </div>
      </article>`,
      )
      .join("")}`;
}

async function loadWorkspaceExecutions() {
  const host = document.getElementById("workspace-executions");
  if (host) host.innerHTML = `<p class="meta">Loading executions…</p>`;
  const [payload, approvalsPayload] = await Promise.all([
    api("/api/executions"),
    api("/api/approvals").catch(() => ({ approvals: [] })),
  ]);
  workspaceExecutionsCache = Array.isArray(payload.executions) ? payload.executions : [];
  state.executions = workspaceExecutionsCache;
  renderExecutionContributionGraph(workspaceExecutionsCache);
  renderWorkspaceApprovals(approvalsPayload?.approvals);
  renderWorkspaceExecutions(workspaceExecutionsCache);
}

function setWorkspaceExecTab(tab, { persist = true } = {}) {
  const next = tab === "analytics" ? "analytics" : "details";
  if (persist) workspaceExecTab = next;
  const meta = document.getElementById("ws-exec-panel-meta");
  if (meta) {
    meta.textContent =
      next === "analytics"
        ? "Activity heatmap and outcome charts for the current filters. Click a day to filter the Details list."
        : "All workflow runs across this team. Search, filter, or sort — open a row to inspect steps and events.";
  }
  document.querySelectorAll("[data-ws-exec-tab]").forEach((btn) => {
    const active = btn.getAttribute("data-ws-exec-tab") === next;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  document.querySelectorAll("[data-ws-exec-panel]").forEach((panel) => {
    const active = panel.getAttribute("data-ws-exec-panel") === next;
    panel.hidden = !active;
  });
  if (next === "analytics") syncVisibleContribScrolls();
}

function showExecutionsPage() {
  hideAllViews();
  executionsViewEl?.classList.remove("hidden");
  stopMemberLogsPolling();
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  activeWorkflowId = null;
  setChromeMode("team");
  setWorkspaceNavActive("hs-nav-executions");
  setWorkspaceExecTab(workspaceExecTab, { persist: false });
  document.title = `Executions · ${document.getElementById("team-name").textContent || "Team"} · Team`;
  loadWorkspaceExecutions().catch((err) => {
    toast(err.message, true);
    const host = document.getElementById("workspace-executions");
    if (host) host.innerHTML = `<p class="empty">Could not load executions.</p>`;
  });
}

let workspaceSchedulesCache = [];
const workspaceSchFilters = {
  search: "",
  status: "",
  member: "",
  sort: "next_asc",
};


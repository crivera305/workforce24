// 04-workspace-executions.js — Workspace executions page (filters, KPIs, charts, heatmap, tabs). (source lines 1583-2051; concatenated in filename order into /app.js)
function execMemberLabel(ex) {
  return ex.member_name || ex.member_id || "—";
}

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
  const hay = [
    ex.id,
    ex.status,
    ex.workflow_id,
    execWorkflowLabel(ex),
    ex.member_id,
    ex.member_name,
    ...(Array.isArray(ex.apps) ? ex.apps : []),
    formatExecSteps(ex.steps),
    formatExecCost(ex.cost_usd),
    formatExecTokens(ex.tokens),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

function sortWorkspaceExecutions(list) {
  const sorted = [...list];
  const key = workspaceExecFilters.sort || "created_desc";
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
  if (member) {
    const members = (state.members || []).slice().sort((a, b) =>
      String(a.name || a.id).localeCompare(String(b.name || b.id), undefined, { sensitivity: "base" }),
    );
    const current = workspaceExecFilters.member;
    member.innerHTML =
      `<option value="">All members</option>` +
      members
        .map(
          (m) =>
            `<option value="${escapeHtml(m.id)}"${m.id === current ? " selected" : ""}>${escapeHtml(m.name || m.id)}</option>`,
        )
        .join("");
    if (current && !members.some((m) => m.id === current)) {
      member.insertAdjacentHTML(
        "beforeend",
        `<option value="${escapeHtml(current)}" selected>${escapeHtml(current)}</option>`,
      );
    }
  }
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
  const completed = list.filter((ex) => String(ex.status).toLowerCase() === "completed").length;
  const failed = list.filter((ex) => String(ex.status).toLowerCase() === "failed").length;
  const running = list.filter((ex) => ["running", "queued", "pending"].includes(String(ex.status).toLowerCase())).length;
  const totalTokens = list.reduce((sum, ex) => sum + (Number(ex.tokens?.total) || 0), 0);
  const costs = list.map((ex) => ex.cost_usd).filter((c) => typeof c === "number" && Number.isFinite(c));
  const totalCost = costs.reduce((sum, c) => sum + c, 0);
  const durations = list.map((ex) => ex.duration_ms).filter((d) => typeof d === "number" && Number.isFinite(d) && d >= 0);
  const avg = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : null;
  host.innerHTML = `
    <div class="emp-kpi"><span class="meta">Total</span><strong>${list.length}</strong></div>
    <div class="emp-kpi"><span class="meta">Completed</span><strong>${completed}</strong><span class="meta">${failed} failed · ${running} active</span></div>
    <div class="emp-kpi"><span class="meta">Tokens</span><strong>${escapeHtml(formatExecTokens(totalTokens))}</strong><span class="meta">${avg != null ? `avg ${formatExecDuration(avg)}` : "duration n/a"}</span></div>
    <div class="emp-kpi"><span class="meta">Cost</span><strong>${escapeHtml(formatExecCost(totalCost))}</strong><span class="meta">${costs.length} priced run${costs.length === 1 ? "" : "s"}</span></div>
  `;
}

function buildExecutionStatusBreakdown(list) {
  let completed = 0;
  let failed = 0;
  let active = 0;
  let other = 0;
  for (const ex of list || []) {
    const status = String(ex.status || "").toLowerCase();
    if (status === "completed") completed += 1;
    else if (status === "failed") failed += 1;
    else if (["running", "queued", "pending"].includes(status)) active += 1;
    else other += 1;
  }
  return [
    { key: "completed", label: "Completed", count: completed, color: "#00a38d", filter: "completed" },
    { key: "failed", label: "Failed", count: failed, color: "#e02424", filter: "failed" },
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
  const sortKey = workspaceExecFilters.sort;
  const thSort = (col, label) => {
    const active =
      (col === "created" && (sortKey === "created_desc" || sortKey === "created_asc")) ||
      (col === "updated" && sortKey === "updated_desc") ||
      (col === "duration" && (sortKey === "duration_desc" || sortKey === "duration_asc")) ||
      (col === "cost" && (sortKey === "cost_desc" || sortKey === "cost_asc")) ||
      (col === "status" && sortKey === "status") ||
      (col === "workflow" && sortKey === "workflow") ||
      (col === "member" && sortKey === "member");
    const asc = sortKey.endsWith("_asc") || sortKey === "status" || sortKey === "workflow" || sortKey === "member";
    return `<th class="sortable${active ? ` is-sorted${asc ? " is-sorted-asc" : ""}` : ""}" data-ws-exec-sort-col="${col}" scope="col">${label}</th>`;
  };
  host.innerHTML = `
    <div class="emp-exec-table-wrap">
      <table class="emp-exec-table">
        <thead>
          <tr>
            <th scope="col">Execution</th>
            ${thSort("status", "Status")}
            ${thSort("member", "Member")}
            ${thSort("workflow", "Workflow")}
            <th scope="col">Steps</th>
            ${thSort("duration", "Duration")}
            <th scope="col">Tokens</th>
            ${thSort("cost", "Cost")}
            <th scope="col">Apps</th>
            ${thSort("created", "Created")}
            ${thSort("updated", "Updated")}
          </tr>
        </thead>
        <tbody>
          ${filtered
            .map((ex) => {
              const apps = Array.isArray(ex.apps) ? ex.apps : [];
              const appsHtml = apps.length
                ? apps.map((a) => `<span class="badge">${escapeHtml(a)}</span>`).join("")
                : `<span class="meta">—</span>`;
              const memberHtml = ex.member_id
                ? `<button type="button" class="ghost small" data-open-exec-member="${escapeHtml(ex.member_id)}">${escapeHtml(execMemberLabel(ex))}</button>`
                : `<span class="meta">—</span>`;
              return `
            <tr class="exec-clickable" role="button" tabindex="0" data-execution-id="${escapeHtml(ex.id)}">
              <td>
                <button type="button" class="exec-chip" data-execution-id="${escapeHtml(ex.id)}" title="Open execution">
                  <span class="exec-chip-id">${escapeHtml(ex.id)}</span>
                </button>
              </td>
              <td><span class="badge ${escapeHtml(ex.status || "")}">${escapeHtml(ex.status || "unknown")}</span></td>
              <td>${memberHtml}</td>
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
            })
            .join("")}
        </tbody>
      </table>
    </div>`;
}

async function loadWorkspaceExecutions() {
  const host = document.getElementById("workspace-executions");
  if (host) host.innerHTML = `<p class="meta">Loading executions…</p>`;
  const payload = await api("/api/executions");
  workspaceExecutionsCache = Array.isArray(payload.executions) ? payload.executions : [];
  state.executions = workspaceExecutionsCache;
  renderExecutionContributionGraph(workspaceExecutionsCache);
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


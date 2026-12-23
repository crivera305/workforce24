// 10-member-executions-analytics.js — Execution formatting helpers, member executions page, and analytics panel. (source lines 5882-6288; concatenated in filename order into /app.js)
function formatAnalyticsTokens(n) {
  const num = Number(n) || 0;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return String(num);
}

function formatAnalyticsCost(cost) {
  if (typeof cost !== "number" || !Number.isFinite(cost)) return "n/a";
  return `$${cost < 0.01 ? cost.toFixed(4) : cost.toFixed(2)}`;
}

/** Step cost primary; when cumulative agent totals were recorded, show Σ underneath. */
function formatLogCostCell(analytics) {
  if (!analytics) return "—";
  const stepRaw = Number(analytics.cost_step_usd);
  const cumRaw = Number(analytics.cost_usd_cumulative ?? analytics.cost_usd);
  const plainRaw = Number(analytics.cost_usd);
  const hasStep = Number.isFinite(stepRaw) && stepRaw >= 0;
  const hasCum = Number.isFinite(cumRaw) && cumRaw >= 0;
  const hasPlain = Number.isFinite(plainRaw) && plainRaw >= 0;
  if (hasStep && hasCum && Math.abs(cumRaw - stepRaw) > 1e-9) {
    return `<strong title="This step">${escapeHtml(formatAnalyticsCost(stepRaw))}</strong><div class="meta log-cost-cum" title="Agent cumulative total">Σ ${escapeHtml(
      formatAnalyticsCost(cumRaw),
    )}</div>`;
  }
  if (hasStep) {
    return `<strong>${escapeHtml(formatAnalyticsCost(stepRaw))}</strong>`;
  }
  if (hasPlain) {
    return `<strong>${escapeHtml(formatAnalyticsCost(plainRaw))}</strong>`;
  }
  return "—";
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

function memberExecutionMatchesFilters(ex) {
  const status = String(ex.status || "").toLowerCase();
  const statusFilter = memberExecFilters.status;
  if (statusFilter === "queued") {
    if (!["queued", "pending"].includes(status)) return false;
  } else if (statusFilter && status !== statusFilter) {
    return false;
  }
  const q = memberExecFilters.search.trim().toLowerCase();
  if (!q) return true;
  const hay = [
    ex.id,
    ex.status,
    ex.workflow_id,
    execWorkflowLabel(ex),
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

function sortMemberExecutions(list) {
  const sorted = [...list];
  const key = memberExecFilters.sort || "created_desc";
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
    case "created_desc":
    default:
      return sorted.sort((a, b) => byStr(a, b, (x) => x.created_at, -1));
  }
}

function syncMemberExecToolbar() {
  const search = document.getElementById("emp-exec-search");
  const status = document.getElementById("emp-exec-status");
  const sort = document.getElementById("emp-exec-sort");
  if (search) search.value = memberExecFilters.search;
  if (status) status.value = memberExecFilters.status;
  if (sort) sort.value = memberExecFilters.sort;
}

function renderMemberExecKpis(list) {
  const host = document.getElementById("emp-exec-kpis");
  if (!host) return;
  if (!list.length) {
    host.hidden = true;
    host.innerHTML = "";
    return;
  }
  const completed = list.filter((ex) => String(ex.status).toLowerCase() === "completed").length;
  const running = list.filter((ex) => ["running", "queued", "pending"].includes(String(ex.status).toLowerCase())).length;
  const failed = list.filter((ex) => String(ex.status).toLowerCase() === "failed").length;
  const durations = list.map((ex) => ex.duration_ms).filter((n) => typeof n === "number" && Number.isFinite(n) && n >= 0);
  const avg =
    durations.length > 0 ? durations.reduce((sum, n) => sum + n, 0) / durations.length : null;
  const costs = list
    .map((ex) => ex.cost_usd)
    .filter((n) => typeof n === "number" && Number.isFinite(n) && n >= 0);
  const totalCost = costs.length ? costs.reduce((sum, n) => sum + n, 0) : null;
  const totalTokens = list.reduce((sum, ex) => sum + (Number(ex.tokens?.total) || 0), 0);
  host.hidden = false;
  host.innerHTML = `
    <div class="emp-kpi"><span class="meta">Total</span><strong>${list.length}</strong></div>
    <div class="emp-kpi"><span class="meta">Completed</span><strong>${completed}</strong><span class="meta">${failed} failed · ${running} active</span></div>
    <div class="emp-kpi"><span class="meta">Tokens</span><strong>${escapeHtml(formatExecTokens(totalTokens))}</strong><span class="meta">${avg != null ? `avg ${formatExecDuration(avg)}` : "duration n/a"}</span></div>
    <div class="emp-kpi"><span class="meta">Cost</span><strong>${escapeHtml(formatExecCost(totalCost))}</strong><span class="meta">${costs.length} priced run${costs.length === 1 ? "" : "s"}</span></div>
  `;
}

function renderMemberExecutions(executions) {
  const host = document.getElementById("detail-executions");
  const countEl = document.getElementById("emp-exec-count");
  if (!host) return;
  syncMemberExecToolbar();
  const list = Array.isArray(executions) ? executions : [];
  renderMemberExecKpis(list);
  if (!list.length) {
    if (countEl) countEl.textContent = "";
    host.innerHTML = `<p class="empty">No executions yet. Run a workflow or schedule to create one.</p>`;
    return;
  }
  const filtered = sortMemberExecutions(list.filter(memberExecutionMatchesFilters));
  if (countEl) {
    countEl.textContent =
      filtered.length === list.length
        ? `Showing ${list.length} execution${list.length === 1 ? "" : "s"}`
        : `Showing ${filtered.length} of ${list.length} executions`;
  }
  if (!filtered.length) {
    host.innerHTML = `<p class="empty">No executions match these filters.</p>`;
    return;
  }
  const sortKey = memberExecFilters.sort;
  const thSort = (col, label) => {
    const active =
      (col === "created" && (sortKey === "created_desc" || sortKey === "created_asc")) ||
      (col === "updated" && sortKey === "updated_desc") ||
      (col === "duration" && (sortKey === "duration_desc" || sortKey === "duration_asc")) ||
      (col === "cost" && (sortKey === "cost_desc" || sortKey === "cost_asc")) ||
      (col === "status" && sortKey === "status") ||
      (col === "workflow" && sortKey === "workflow");
    const asc = sortKey.endsWith("_asc") || sortKey === "status" || sortKey === "workflow";
    return `<th class="sortable${active ? ` is-sorted${asc ? " is-sorted-asc" : ""}` : ""}" data-exec-sort-col="${col}" scope="col">${label}</th>`;
  };
  host.innerHTML = `
    <div class="emp-exec-table-wrap">
      <table class="emp-exec-table">
        <thead>
          <tr>
            <th scope="col">Execution</th>
            ${thSort("status", "Status")}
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
              return `
            <tr class="exec-clickable" role="button" tabindex="0" data-execution-id="${escapeHtml(ex.id)}">
              <td>
                <button type="button" class="exec-chip" data-execution-id="${escapeHtml(ex.id)}" title="Open execution">
                  <span class="exec-chip-id">${escapeHtml(ex.id)}</span>
                </button>
              </td>
              <td><span class="badge ${escapeHtml(ex.status || "")}">${escapeHtml(ex.status || "unknown")}</span></td>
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

async function loadMemberExecutions() {
  if (!activeMemberId) return;
  const host = document.getElementById("detail-executions");
  if (!host) return;
  host.innerHTML = `<p class="meta">Loading executions…</p>`;
  const payload = await api(`/api/members/${encodeURIComponent(activeMemberId)}/executions`);
  memberExecutionsCache = Array.isArray(payload.executions) ? payload.executions : [];
  renderMemberExecutions(memberExecutionsCache);
}

async function loadMemberAnalytics() {
  if (!activeMemberId) return;
  const host = document.getElementById("detail-analytics");
  if (!host) return;
  host.innerHTML = `<p class="meta">Loading AI analytics…</p>`;
  const payload = await api(`/api/members/${encodeURIComponent(activeMemberId)}/analytics`);
  const data = payload.analytics;
  const s = data?.summary || {};
  const byModel = Array.isArray(data?.by_model) ? data.by_model : [];
  const byExecution = Array.isArray(data?.by_execution) ? data.by_execution : [];
  const turns = Array.isArray(data?.recent_turns) ? data.recent_turns : [];

  if (!s.turns) {
    host.innerHTML = `<div class="wf-empty">No AI turns recorded for this member yet. Run a chat or workflow step to see token usage, latency, and cost here.</div>`;
    return;
  }

  const kpis = `
    <div class="emp-analytics-kpis">
      <div class="emp-kpi">
        <span class="meta">AI Turns</span>
        <strong>${s.turns}</strong>
        <span class="meta">${s.chats_with_ai} chat${s.chats_with_ai === 1 ? "" : "s"}</span>
      </div>
      <div class="emp-kpi">
        <span class="meta">Attributed</span>
        <strong>${s.attributed_turns ?? 0}</strong>
        <span class="meta">${s.executions_with_ai ?? 0} execution${(s.executions_with_ai ?? 0) === 1 ? "" : "s"}</span>
      </div>
      <div class="emp-kpi">
        <span class="meta">Total Tokens</span>
        <strong>${formatAnalyticsTokens(s.total_tokens)}</strong>
        <span class="meta">${formatAnalyticsTokens(s.input_tokens)} in · ${formatAnalyticsTokens(s.output_tokens)} out</span>
      </div>
      <div class="emp-kpi">
        <span class="meta">Total Cost</span>
        <strong>${formatAnalyticsCost(s.total_cost_usd)}</strong>
        <span class="meta">${s.avg_duration_ms ? `avg ${(s.avg_duration_ms / 1000).toFixed(1)}s` : "duration n/a"}</span>
      </div>
    </div>`;

  const modelRows = byModel
    .map(
      (m) => `<tr>
        <td><strong>${escapeHtml(m.model)}</strong> <span class="meta">${escapeHtml(m.provider)}</span></td>
        <td>${m.turns}</td>
        <td>${formatAnalyticsTokens(m.input_tokens)}</td>
        <td>${formatAnalyticsTokens(m.output_tokens)}</td>
        <td>${formatAnalyticsTokens(m.cache_read_tokens)}</td>
        <td><strong>${formatAnalyticsTokens(m.total_tokens)}</strong></td>
        <td>${m.priced_turns ? formatAnalyticsCost(m.cost_usd) : "n/a"}</td>
      </tr>`,
    )
    .join("");

  const executionRows = byExecution.length
    ? byExecution
        .map(
          (ex) => `<tr>
            <td><button type="button" class="emp-analytics-chat-link" data-execution-id="${escapeHtml(ex.execution_id)}">${escapeHtml(ex.execution_id)}</button></td>
            <td class="meta">${escapeHtml(ex.workflow_id || "—")}</td>
            <td>${ex.turns}</td>
            <td><strong>${formatAnalyticsTokens(ex.total_tokens)}</strong></td>
            <td>${ex.priced_turns ? formatAnalyticsCost(ex.cost_usd) : "n/a"}</td>
          </tr>`,
        )
        .join("")
    : `<tr><td colspan="5" class="meta">No AI turns attributed to executions yet.</td></tr>`;

  const turnRows = turns
    .map((t) => {
      const executionCell = t.execution_id
        ? `<button type="button" class="emp-analytics-chat-link" data-execution-id="${escapeHtml(t.execution_id)}" title="${escapeHtml(t.attribution || "stored")}">${escapeHtml(t.execution_id)}</button>${
            t.step_id ? ` <span class="meta">${escapeHtml(t.step_id)}</span>` : ""
          }`
        : `<span class="meta">Chat</span>`;
      const chatCell = t.chat_deleted
        ? `<span title="Chat transcript deleted — usage and cost are retained">${escapeHtml(t.chat_title)} <span class="meta">· deleted</span></span>`
        : `<button type="button" class="emp-analytics-chat-link" data-open-analytics-turn data-chat-id="${escapeHtml(t.chat_id)}" data-message-at="${escapeHtml(t.at || "")}">${escapeHtml(t.chat_title)}</button>`;
      return `<tr>
        <td class="meta">${escapeHtml((t.at || "").replace("T", " ").slice(0, 19))}</td>
        <td>${executionCell}</td>
        <td>${chatCell}</td>
        <td>${escapeHtml(t.model)} <span class="meta">${escapeHtml(t.provider)}</span></td>
        <td>${formatAnalyticsTokens(t.usage?.input_tokens)} / ${formatAnalyticsTokens(t.usage?.output_tokens)}</td>
        <td><strong>${formatAnalyticsTokens(t.usage?.total_tokens)}</strong></td>
        <td>${formatAnalyticsCost(t.cost_usd)}</td>
        <td>${t.duration_ms != null ? `${(t.duration_ms / 1000).toFixed(1)}s` : "—"}</td>
      </tr>`;
    })
    .join("");

  host.innerHTML = `
    ${kpis}
    <section class="emp-analytics-block">
      <h3>By Model</h3>
      <div class="emp-analytics-table-wrap">
        <table class="emp-analytics-table">
          <thead>
            <tr><th>Model</th><th>Turns</th><th>Input</th><th>Output</th><th>Cache Read</th><th>Total</th><th>Cost</th></tr>
          </thead>
          <tbody>${modelRows}</tbody>
        </table>
      </div>
    </section>
    <section class="emp-analytics-block">
      <h3>By Execution (${byExecution.length})</h3>
      <div class="emp-analytics-table-wrap">
        <table class="emp-analytics-table">
          <thead>
            <tr><th>Execution</th><th>Workflow</th><th>Turns</th><th>Tokens</th><th>Cost</th></tr>
          </thead>
          <tbody>${executionRows}</tbody>
        </table>
      </div>
    </section>
    <section class="emp-analytics-block">
      <h3>Recent AI Turns (${turns.length})</h3>
      <div class="emp-analytics-table-wrap">
        <table class="emp-analytics-table">
          <thead>
            <tr><th>Time (UTC)</th><th>Execution</th><th>Chat</th><th>Model</th><th>In / Out</th><th>Total</th><th>Cost</th><th>Duration</th></tr>
          </thead>
          <tbody>${turnRows}</tbody>
        </table>
      </div>
    </section>`;
}



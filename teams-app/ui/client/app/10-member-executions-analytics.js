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
  return executionSearchHaystack(ex).includes(q);
}

function sortMemberExecutions(list) {
  return sortExecutionRows(list, memberExecFilters.sort);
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
  host.hidden = false;
  host.innerHTML = executionKpisHtml(list);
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
    host.innerHTML = `<p class="empty">No executions yet. Run a workflow or automation to create one.</p>`;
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
  host.innerHTML = renderExecutionTableHtml(filtered, {
    tableId: "member-exec",
    sortKey: memberExecFilters.sort,
    sortAttr: "data-exec-sort-col",
  });
}

registerTableRenderer("member-exec", () => renderMemberExecutions(memberExecutionsCache));

async function loadMemberExecutions() {
  if (!activeMemberId) return;
  const host = document.getElementById("detail-executions");
  if (!host) return;
  host.innerHTML = `<p class="meta">Loading executions…</p>`;
  const payload = await api(`/api/members/${encodeURIComponent(activeMemberId)}/executions`);
  memberExecutionsCache = Array.isArray(payload.executions) ? payload.executions : [];
  renderMemberExecutions(memberExecutionsCache);
}

let memberAnalyticsCache = null;

function analyticsSharePercent(part, total) {
  const p = Number(part) || 0;
  const t = Number(total) || 0;
  if (t <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((p / t) * 100)));
}

function renderAnalyticsSourceBreakdown(data) {
  const s = data?.summary || {};
  const rows = Array.isArray(data?.by_source) ? data.by_source : [];
  const byKey = new Map(rows.map((row) => [row?.source, row]));
  const totalTokens = Number(s.total_tokens) || 0;
  const totalCost = Number(s.total_cost_usd);
  const hasCost = typeof s.total_cost_usd === "number" && Number.isFinite(totalCost);

  const sourceCard = (key, label, hint, countLabel, fallback) => {
    const row = byKey.get(key) || fallback;
    const turns = Number(row?.turns) || 0;
    const tokens = Number(row?.total_tokens) || 0;
    const chatsOrExecutions = key === "execution" ? Number(row?.executions) || 0 : Number(row?.chats) || 0;
    const costAvailable = row?.cost_available ?? (Number(row?.priced_turns) > 0);
    const cost = Number(row?.cost_usd) || 0;
    const tokenPct = analyticsSharePercent(tokens, totalTokens);
    const turnPct = analyticsSharePercent(turns, Number(s.turns) || 0);
    const costPct = costAvailable && hasCost ? analyticsSharePercent(cost, totalCost) : null;
    return `
      <div class="emp-source-card" data-analytics-source="${key}">
        <div class="emp-source-card-head">
          <div>
            <strong>${label}</strong>
            <span class="meta">${hint}</span>
          </div>
          <div class="emp-source-share">
            <strong>${tokenPct}%</strong>
            <span class="meta">of tokens</span>
          </div>
        </div>
        <div class="emp-source-bar" role="presentation"><span style="width:${tokenPct}%"></span></div>
        <p class="meta emp-source-split-note">
          ${turnPct}% of turns${costPct !== null ? ` · ${costPct}% of cost` : ""}
        </p>
        <div class="emp-source-metrics">
          <div><span class="meta">Turns</span><strong>${turns}</strong></div>
          <div><span class="meta">${countLabel}</span><strong>${chatsOrExecutions}</strong></div>
          <div><span class="meta">Tokens</span><strong>${formatAnalyticsTokens(tokens)}</strong></div>
          <div><span class="meta">Cost</span><strong>${costAvailable ? formatAnalyticsCost(cost) : "n/a"}</strong></div>
        </div>
      </div>`;
  };

  return `
    <section class="emp-analytics-block emp-source-section" aria-labelledby="member-analytics-source-title">
      <h3 id="member-analytics-source-title">Where the AI ran: Chat vs Executions</h3>
      <div class="emp-source-split">
        ${sourceCard("chat", "Chat", "Interactive member chat", "Chats", {
          turns: s.chat_turns,
          total_tokens: s.chat_tokens,
          chats: s.chats_with_ai,
          cost_usd: s.chat_cost_usd,
          cost_available: typeof s.chat_cost_usd === "number",
        })}
        ${sourceCard("execution", "Executions", "Workflow & automation AI steps", "Executions", {
          turns: s.execution_turns,
          total_tokens: s.execution_tokens,
          executions: s.executions_with_ai,
          cost_usd: s.execution_cost_usd,
          cost_available: typeof s.execution_cost_usd === "number",
        })}
      </div>
    </section>`;
}

function renderMemberAnalytics(data) {
  const host = document.getElementById("detail-analytics");
  if (!host) return;
  const s = data?.summary || {};
  const byModel = Array.isArray(data?.by_model) ? data.by_model : [];
  const byExecution = Array.isArray(data?.by_execution) ? data.by_execution : [];
  const turns = Array.isArray(data?.recent_turns) ? data.recent_turns : [];

  if (!s.turns) {
    host.innerHTML = `<div class="wf-empty">No AI turns recorded for this member yet. Run a chat or workflow step to see token usage, latency, and cost here.</div>`;
    return;
  }

  const sourceBreakdown = renderAnalyticsSourceBreakdown(data);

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

  const filteredModels = byModel.filter((m) =>
    matchesTableQuery("member-analytics-model", [m.model, m.provider]),
  );
  const modelPage = sliceTablePage("member-analytics-model", filteredModels);
  const modelRows = modelPage.rows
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

  const filteredExecutions = byExecution.filter((ex) =>
    matchesTableQuery("member-analytics-exec", [ex.execution_id, ex.workflow_id]),
  );
  const executionPage = sliceTablePage("member-analytics-exec", filteredExecutions);
  const executionRows = executionPage.rows
    .map(
      (ex) => `<tr>
        <td><button type="button" class="emp-analytics-chat-link" data-execution-id="${escapeHtml(ex.execution_id)}">${escapeHtml(ex.execution_id)}</button></td>
        <td class="meta">${escapeHtml(ex.workflow_id || "—")}</td>
        <td>${ex.turns}</td>
        <td><strong>${formatAnalyticsTokens(ex.total_tokens)}</strong></td>
        <td>${ex.priced_turns ? formatAnalyticsCost(ex.cost_usd) : "n/a"}</td>
      </tr>`,
    )
    .join("");

  const filteredTurns = turns.filter((t) =>
    matchesTableQuery("member-analytics-turns", [
      t.execution_id,
      t.step_id,
      t.chat_title,
      t.model,
      t.provider,
      t.at,
      t.attribution,
    ]),
  );
  const turnPage = sliceTablePage("member-analytics-turns", filteredTurns);
  const turnRows = turnPage.rows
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

  const tableSection = (id, title, filtered, page, headHtml, rowsHtml, colspan, emptyMessage) => `
    <section class="emp-analytics-block">
      <h3>${title} (${filtered.length}${filtered.length !== (id === "member-analytics-model" ? byModel.length : id === "member-analytics-exec" ? byExecution.length : turns.length) ? ` of ${id === "member-analytics-model" ? byModel.length : id === "member-analytics-exec" ? byExecution.length : turns.length}` : ""})</h3>
      ${renderTableSearchHtml(id, "Search analytics…")}
      ${
        filtered.length
          ? `<div class="emp-analytics-table-wrap">
        <table class="emp-analytics-table">
          <thead><tr>${headHtml}</tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
      ${renderTablePagerHtml({ id, ...page })}`
          : `<p class="empty">${emptyMessage}</p>`
      }
    </section>`;

  host.innerHTML = `
    ${kpis}
    ${sourceBreakdown}
    ${tableSection(
      "member-analytics-model",
      "By Model",
      filteredModels,
      modelPage,
      `<th>Model</th><th>Turns</th><th>Input</th><th>Output</th><th>Cache Read</th><th>Total</th><th>Cost</th>`,
      modelRows,
      7,
      "No models match your filter.",
    )}
    ${tableSection(
      "member-analytics-exec",
      "By Execution",
      filteredExecutions,
      executionPage,
      `<th>Execution</th><th>Workflow</th><th>Turns</th><th>Tokens</th><th>Cost</th>`,
      byExecution.length ? executionRows : `<tr><td colspan="5" class="meta">No AI turns attributed to executions yet.</td></tr>`,
      5,
      "No executions match your filter.",
    )}
    ${tableSection(
      "member-analytics-turns",
      "Recent AI Turns",
      filteredTurns,
      turnPage,
      `<th>Time (UTC)</th><th>Execution</th><th>Chat</th><th>Model</th><th>In / Out</th><th>Total</th><th>Cost</th><th>Duration</th>`,
      turnRows,
      8,
      "No AI turns match your filter.",
    )}`;
}

registerTableRenderer("member-analytics-model", () => renderMemberAnalytics(memberAnalyticsCache));
registerTableRenderer("member-analytics-exec", () => renderMemberAnalytics(memberAnalyticsCache));
registerTableRenderer("member-analytics-turns", () => renderMemberAnalytics(memberAnalyticsCache));

async function loadMemberAnalytics() {
  if (!activeMemberId) return;
  const host = document.getElementById("detail-analytics");
  if (!host) return;
  host.innerHTML = `<p class="meta">Loading AI analytics…</p>`;
  const payload = await api(`/api/members/${encodeURIComponent(activeMemberId)}/analytics`);
  memberAnalyticsCache = payload.analytics || null;
  renderMemberAnalytics(memberAnalyticsCache);
}



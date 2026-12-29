// 21-execution-detail-and-scheduler.js — Webhook code samples, execution detail modal/events/retry, and member scheduler. (source lines 14097-15145; concatenated in filename order into /app.js)
function readWebhookCodeContext(kind) {
  const secret = document.getElementById("emp-wh-secret")?.value?.trim() || WH_SECRET_PLACEHOLDER;
  const parseJson = (raw, fallback) => {
    try {
      return JSON.stringify(JSON.parse(raw || "{}"), null, 2);
    } catch {
      return JSON.stringify(fallback, null, 2);
    }
  };
  if (kind === "chat") {
    const url = document.getElementById("emp-wh-url")?.textContent?.trim() || "";
    const message = document.getElementById("emp-wh-message")?.value?.trim() || "Hello";
    const chatId = document.getElementById("emp-wh-chat-id")?.value?.trim();
    return { url, secret, json: JSON.stringify(chatId ? { message, chat_id: chatId } : { message }, null, 2) };
  }
  if (kind === "workflow") {
    const url = document.getElementById("emp-wh-wf-url")?.textContent?.trim() || "";
    return { url, secret, json: parseJson(document.getElementById("emp-wh-wf-body")?.value, {}) };
  }
  const url = document.getElementById("wf-webhook-url")?.textContent?.trim() || "";
  return { url, secret, json: parseJson(document.getElementById("workflow-test-input")?.value, {}) };
}

function renderWebhookCodeBox(box) {
  const select = box.querySelector(".wh-code-lang");
  const out = box.querySelector(".wh-code-pre code");
  if (!select || !out) return;
  const ctx = readWebhookCodeContext(box.dataset.whCode);
  const lang = WH_LANGUAGES[select.value] || WH_LANGUAGES.curl;
  try {
    out.textContent = ctx.url ? lang.build(ctx) : "Select a workflow or member to generate code.";
  } catch (err) {
    out.textContent = `Could not generate code: ${err.message}`;
  }
}

function initWebhookCodeBoxes() {
  const saved = localStorage.getItem("wh-code-lang") || "curl";
  document.querySelectorAll(".wh-code-box").forEach((box) => {
    const select = box.querySelector(".wh-code-lang");
    select.innerHTML = Object.entries(WH_LANGUAGES)
      .map(([key, { label }]) => `<option value="${key}">${label}</option>`)
      .join("");
    select.value = WH_LANGUAGES[saved] ? saved : "curl";
    select.addEventListener("change", () => {
      localStorage.setItem("wh-code-lang", select.value);
      document.querySelectorAll(".wh-code-lang").forEach((other) => {
        other.value = select.value;
        renderWebhookCodeBox(other.closest(".wh-code-box"));
      });
    });
    box.addEventListener("toggle", () => box.open && renderWebhookCodeBox(box));
    box.querySelector(".wh-code-copy").addEventListener("click", () => {
      copyToClipboard(box.querySelector(".wh-code-pre code").textContent, "code sample");
    });
  });
  const refreshOpen = () =>
    document.querySelectorAll(".wh-code-box[open]").forEach(renderWebhookCodeBox);
  ["input", "change"].forEach((evt) => document.addEventListener(evt, () => setTimeout(refreshOpen, 0)));
}

initWebhookCodeBoxes();

function readMemberSdkContext() {
  const chatUrl =
    document.getElementById("emp-wh-url")?.textContent?.trim() ||
    (activeTeamId && activeMemberId
      ? `${location.origin}/api/webhooks/team/${encodeURIComponent(activeTeamId)}/members/${encodeURIComponent(activeMemberId)}`
      : "");
  const workflowId = document.getElementById("emp-wh-wf-select")?.value?.trim() || "";
  const workflowUrlRaw = document.getElementById("emp-wh-wf-url")?.textContent?.trim() || "";
  const hasWorkflow = Boolean(workflowId) && /^https?:\/\/.+\/workflows\/.+/.test(workflowUrlRaw);
  const workflowUrl = hasWorkflow
    ? workflowUrlRaw
    : chatUrl
      ? `${chatUrl}/workflows/WORKFLOW_ID`
      : "";
  return {
    chatUrl,
    workflowUrl,
    hasWorkflow,
    token: document.getElementById("emp-wh-secret")?.value?.trim() || WH_SECRET_PLACEHOLDER,
  };
}

function renderMemberSdkSnippet() {
  const select = document.getElementById("emp-wh-sdk-lang");
  const out = document.getElementById("emp-wh-sdk-code");
  if (!select || !out) return;
  const ctx = readMemberSdkContext();
  const chatUrlEl = document.getElementById("emp-wh-sdk-chat-url");
  const workflowUrlEl = document.getElementById("emp-wh-sdk-workflow-url");
  const workflowNoteEl = document.getElementById("emp-wh-sdk-workflow-note");
  if (chatUrlEl) chatUrlEl.textContent = ctx.chatUrl || "Select a member to generate endpoints.";
  if (workflowUrlEl) {
    workflowUrlEl.textContent = ctx.workflowUrl || "Select a member to generate endpoints.";
  }
  if (workflowNoteEl) {
    workflowNoteEl.textContent = ctx.hasWorkflow
      ? "Uses the workflow selected on the Webhook API tab."
      : "Assign a workflow to this member, then select it on the Webhook API tab (WORKFLOW_ID is a placeholder).";
  }
  try {
    out.textContent = ctx.chatUrl
      ? buildMemberSdkSnippet(select.value, ctx)
      : "Select a member to generate the SDK.";
  } catch (err) {
    out.textContent = `Could not generate SDK: ${err.message}`;
  }
}

function initMemberSdkBox() {
  const select = document.getElementById("emp-wh-sdk-lang");
  if (!select) return;
  const saved = localStorage.getItem("wh-sdk-lang") || "javascript";
  select.innerHTML = MEMBER_SDK_LANGUAGE_OPTIONS.map(
    ({ id, label }) => `<option value="${id}">${label}</option>`,
  ).join("");
  select.value = MEMBER_SDK_LANGUAGE_OPTIONS.some((opt) => opt.id === saved) ? saved : "javascript";
  select.addEventListener("change", () => {
    localStorage.setItem("wh-sdk-lang", select.value);
    renderMemberSdkSnippet();
  });
  document.getElementById("emp-wh-sdk-copy")?.addEventListener("click", () => {
    copyToClipboard(document.getElementById("emp-wh-sdk-code")?.textContent || "", "SDK code");
  });
  document.getElementById("emp-wh-secret")?.addEventListener("input", renderMemberSdkSnippet);
  document.getElementById("emp-wh-sdk-open-api")?.addEventListener("click", () => {
    document.querySelector('[data-wh-tab="api"]')?.click();
  });
  renderMemberSdkSnippet();
}

initMemberSdkBox();

function initWebhookSubTabs() {
  const buttons = Array.from(document.querySelectorAll("[data-wh-tab]"));
  const panels = Array.from(document.querySelectorAll("[data-wh-panel]"));
  if (!buttons.length) return;
  const setTab = (tab) => {
    for (const btn of buttons) {
      const active = btn.dataset.whTab === tab;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    }
    for (const panel of panels) {
      panel.classList.toggle("hidden", panel.dataset.whPanel !== tab);
    }
    if (tab === "sdk") renderMemberSdkSnippet();
  };
  for (const btn of buttons) {
    btn.addEventListener("click", () => setTab(btn.dataset.whTab || "api"));
  }
}

initWebhookSubTabs();

function formatExecModalCost(cost, source) {
  if (cost == null || !Number.isFinite(Number(cost))) return "—";
  const usd = Number(cost);
  const prefix = source === "estimated" ? "~" : "";
  if (usd > 0 && usd < 0.0001) return `${prefix}<$0.0001`;
  return `${prefix}$${usd.toFixed(4)}`;
}

function formatExecModalTokens(n) {
  const v = Number(n) || 0;
  if (!Number.isFinite(v) || v <= 0) return "0";
  return Math.round(v).toLocaleString("en-US");
}

function renderExecutionCostTab(analytics) {
  const a = analytics || {};
  const tokens = a.tokens || {};
  const steps = Array.isArray(a.cost_steps) ? a.cost_steps : [];
  const costSource =
    a.cost_source && a.cost_source !== "unavailable" ? ` (${a.cost_source})` : "";
  const totals = [
    ["Total cost", `${formatExecModalCost(a.cost_usd, a.cost_source)}${costSource}`],
    ["Total tokens", formatExecModalTokens(tokens.total)],
    ["Input", formatExecModalTokens(tokens.input)],
    ["Output", formatExecModalTokens(tokens.output)],
    ["Cache read", formatExecModalTokens(tokens.cache_read)],
    ["Cache write", formatExecModalTokens(tokens.cache_write)],
    ["Reasoning", formatExecModalTokens(tokens.reasoning)],
  ];
  const stepRows = steps.length
    ? steps
        .map((step) => {
          const t = step.tokens || {};
          const modelLabel = [step.provider, step.model].filter(Boolean).join("/") || "—";
          const dur =
            typeof step.duration_ms === "number"
              ? step.duration_ms >= 1000
                ? `${(step.duration_ms / 1000).toFixed(1)}s`
                : `${step.duration_ms}ms`
              : "—";
          return `<div class="exec-cost-step">
            <div class="exec-event-head">
              <div>
                <strong>${escapeHtml(step.step_id || "AI step")}</strong>
                <div class="meta">${escapeHtml(String(step.step_type || "ai"))} · ${escapeHtml(modelLabel)}</div>
              </div>
              <strong>${escapeHtml(formatExecModalCost(step.cost_usd, step.cost_source))}</strong>
            </div>
            <div class="exec-cost-step-meta">
              <span>${escapeHtml(formatExecModalTokens(t.total))} tok</span>
              <span>in ${escapeHtml(formatExecModalTokens(t.input))}</span>
              <span>out ${escapeHtml(formatExecModalTokens(t.output))}</span>
              <span>cache ${escapeHtml(formatExecModalTokens(t.cache_read))}/${escapeHtml(formatExecModalTokens(t.cache_write))}</span>
              <span>reason ${escapeHtml(formatExecModalTokens(t.reasoning))}</span>
              <span>${escapeHtml(dur)}</span>
              <span class="meta">${escapeHtml(step.cost_source || "unavailable")}</span>
            </div>
          </div>`;
        })
        .join("")
    : `<p class="empty">No AI cost details recorded for this run.</p>`;

  return `
    <section class="exec-cost-panel">
      <dl class="wf-analytics-grid exec-cost-totals">
        ${totals
          .map(
            ([label, value]) =>
              `<div class="wf-analytics-row"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(String(value))}</dd></div>`,
          )
          .join("")}
      </dl>
      <h4 class="exec-cost-heading">Priced steps (${steps.length})</h4>
      <div class="exec-events-list">${stepRows}</div>
    </section>
  `;
}

function formatExecutionEventHeadline(ev) {
  const p = ev.payload || {};
  const stepId = p.step_id ? String(p.step_id) : "";
  const stepType = p.step_type || p.type || "";
  if (ev.type === "approval-requested" || p.pending) {
    return `${stepId || "step"} awaiting approval${p.title ? `: ${p.title}` : ""}`;
  }
  if (ev.type === "approval-decided") {
    const decision = p.decision || (p.approved ? "approved" : "rejected");
    const by = p.decided_by ? ` by ${p.decided_by}` : "";
    return `Approval ${decision}${p.title ? `: ${p.title}` : ""}${by}`;
  }
  if (ev.type === "step-skipped" || p.skipped) {
    return `${stepId || "step"} skipped${stepType ? ` (${stepType})` : ""}`;
  }
  if (ev.type === "step-succeeded") {
    if (p.handled_error) {
      return `${stepId || "step"} failed but continued${stepType ? ` (${stepType})` : ""}`;
    }
    return `${stepId || "step"} succeeded${stepType ? ` (${stepType})` : ""}`;
  }
  if (ev.type === "step-failed") {
    return `${stepId || "step"} failed${stepType ? ` (${stepType})` : ""}`;
  }
  if (ev.type === "step-retry") {
    return `Retry ${stepId || "failed step"}${stepType ? ` (${stepType})` : ""}`;
  }
  return ev.type || "event";
}

function renderExecutionEventDetailText(ev) {
  const p = ev.payload || {};
  const lines = [];
  if (ev.type === "approval-requested" || ev.type === "approval-decided") {
    if (p.title) lines.push(String(p.title));
    if (p.message) lines.push(String(p.message));
    if (p.comment) lines.push(`Comment: ${String(p.comment)}`);
  }
  if (p.summary) lines.push(String(p.summary));
  else if (p.error) lines.push(String(p.error));
  else if (Array.isArray(p.log_messages) && p.log_messages.length) {
    lines.push(p.log_messages.map((m) => String(m)).join("\n"));
  }
  if (
    typeof p.markdown === "string" &&
    p.markdown.trim() &&
    !lines.join("\n").includes(p.markdown.trim())
  ) {
    if (lines.length) lines.push("");
    lines.push(p.markdown.trim());
  }
  const meta = [];
  if (p.detail_source === "chat" && p.chat_id) {
    meta.push(`from chat ${p.chat_id}`);
  }
  if (p.count != null) meta.push(`${p.count} result${Number(p.count) === 1 ? "" : "s"}`);
  if (p.empty === true) meta.push("empty");
  if (p.exists === true) meta.push("exists");
  if (p.repo) meta.push(String(p.repo));
  if (p.subject) meta.push(String(p.subject));
  if (p.id && !p.step_id) meta.push(`id ${p.id}`);
  if (Array.isArray(p.ticket_ids) && p.ticket_ids.length) {
    meta.push(`tickets ${p.ticket_ids.join(", ")}`);
  }
  if (typeof p.duration_ms === "number") {
    meta.push(p.duration_ms >= 1000 ? `${(p.duration_ms / 1000).toFixed(1)}s` : `${p.duration_ms}ms`);
  }
  if (meta.length) {
    if (lines.length) lines.push("");
    lines.push(meta.join(" · "));
  }
  return lines.join("\n").trim();
}

/** Step output JSON — keep the resolved chat reply so AI step output is readable here. */
function renderExecutionEventStructuredText(ev) {
  const raw = ev?.payload;
  if (!raw || typeof raw !== "object") return "";
  const p = { ...raw };
  if (p.detail_source === "chat" || (p.chat_id && p.member_id)) {
    delete p.reply;
    delete p.text;
  }
  return JSON.stringify(p, null, 2);
}

function renderExecEventCodeBlock(text) {
  if (!text) return `<p class="empty exec-event-empty">Nothing recorded.</p>`;
  return `<pre class="exec-event-code"><code>${escapeHtml(text)}</code></pre>`;
}

function renderExecEventDetailBlock(text) {
  if (!text) return `<p class="empty exec-event-empty">Nothing recorded.</p>`;
  if (/!\[[^\]]*\]\([^)]+\)/.test(text)) {
    return `<div class="exec-event-detail-md wf-inspector-markdown">${renderMarkdown(text)}</div>`;
  }
  return renderExecEventCodeBlock(text);
}

function renderExecutionEventsTab(events, tasks, retryOpts = null) {
  const retryExecutionId = retryOpts?.executionId || "";
  const retryEventAt = typeof retryOpts?.eventAt === "number" ? retryOpts.eventAt : -1;
  const eventRows = events.length
    ? events
        .map((ev, at) => {
          const p = ev.payload || {};
          const skipped = ev.type === "step-skipped" || p.skipped === true;
          const failed = ev.type === "step-failed";
          const handled = p.handled_error === true;
          const retrying = ev.type === "step-retry";
          const approvalPending = ev.type === "approval-requested" || p.pending === true;
          const approvalDecided = ev.type === "approval-decided";
          const showRetry =
            Boolean(retryExecutionId) && failed && at === retryEventAt && Boolean(p.step_id);
          const badge = approvalPending
            ? `<span class="badge waiting_approval">approval pending</span>`
            : approvalDecided
              ? `<span class="badge ${p.approved ? "completed" : "rejected"}">${p.approved ? "approved" : "rejected"}</span>`
              : skipped
                ? `<span class="badge">skipped</span>`
                : handled
                  ? `<span class="badge" title="Step failed but on_error=continue let the workflow proceed">continued</span>`
                  : failed
                    ? `<span class="badge failed">failed</span>`
                    : retrying
                      ? `<span class="badge">retry</span>`
                      : ev.type === "step-succeeded"
                        ? `<span class="badge completed">ok</span>`
                        : "";
          const detailText = renderExecutionEventDetailText(ev);
          const structuredText = renderExecutionEventStructuredText(ev);
          const defaultTab = detailText ? "detail" : "output";
          return `
      <div class="exec-event-row${skipped ? " exec-event-skipped" : ""}${failed ? " exec-event-failed" : ""}">
        <div class="exec-event-head">
          <div>
            <strong>${escapeHtml(formatExecutionEventHeadline(ev))}</strong>
            ${badge}
          </div>
          <div class="exec-event-head-meta">
            ${
              showRetry
                ? `<button type="button" class="primary small" data-retry-failed-step="${escapeHtml(
                    retryExecutionId,
                  )}" title="Re-run from this failed step using rebuilt prior outputs">Retry step</button>`
                : ""
            }
            <span class="meta">${escapeHtml(ev.at || "")}</span>
          </div>
        </div>
        <div class="exec-event-subtabs" role="tablist" aria-label="Event content">
          <button type="button" class="exec-event-subtab${defaultTab === "detail" ? " is-active" : ""}" role="tab" aria-selected="${defaultTab === "detail" ? "true" : "false"}" data-event-tab="detail">Event detail</button>
          <button type="button" class="exec-event-subtab${defaultTab === "output" ? " is-active" : ""}" role="tab" aria-selected="${defaultTab === "output" ? "true" : "false"}" data-event-tab="output">Step output</button>
        </div>
        <div class="exec-event-subpanel${defaultTab === "detail" ? " is-active" : ""}" data-event-panel="detail" role="tabpanel"${defaultTab === "detail" ? "" : " hidden"}>
          ${renderExecEventDetailBlock(detailText)}
        </div>
        <div class="exec-event-subpanel${defaultTab === "output" ? " is-active" : ""}" data-event-panel="output" role="tabpanel"${defaultTab === "output" ? "" : " hidden"}>
          ${renderExecEventCodeBlock(structuredText)}
        </div>
      </div>`;
        })
        .join("")
    : `<p class="empty">No events recorded.</p>`;
  const taskBlock = tasks.length
    ? `<h4 class="exec-cost-heading">Tasks (${tasks.length})</h4>
       <div class="exec-events-list">
         ${tasks
           .map(
             (t) => `<div class="exec-event-row"><strong>${escapeHtml(t.id)}</strong> <span class="badge ${escapeHtml(t.status)}">${escapeHtml(t.status)}</span> <span class="meta">${escapeHtml(t.title || t.member_id || "")}</span></div>`,
           )
           .join("")}
       </div>`
    : "";
  return `<div class="exec-events-list">${eventRows}</div>${taskBlock}`;
}

let lastExecutionDetailLogs = [];
function renderExecutionLogsTab(logs) {
  const list = Array.isArray(logs) ? logs : [];
  if (Array.isArray(logs)) lastExecutionDetailLogs = list;
  if (!list.length) {
    return `<p class="empty">No member logs reference this execution yet.</p>`;
  }
  const filtered = list.filter((entry) =>
    matchesTableQuery("exec-detail-logs", [
      entry.at,
      entry.level,
      entry.source,
      entry.message,
      entry.details?.step_id,
      entry.details?.analytics?.model,
    ]),
  );
  const page = sliceTablePage("exec-detail-logs", filtered);
  if (!filtered.length) {
    return `<p class="meta" style="margin:0 0 8px;">Member activity linked to this execution (${list.length}).</p>
      ${renderTableSearchHtml("exec-detail-logs", "Search execution logs…")}
      <p class="empty">No logs match your filter.</p>`;
  }
  const rows = page.rows
    .map((entry) => {
      const details = entry.details || {};
      const analytics = details.analytics || null;
      const level = entry.level || "info";
      const preview = logPreviewText(entry);
      const logId = entry.id || `${entry.at || ""}:${entry.source || ""}:${entry.message || ""}`;
      const detailKeys = Object.keys(details).filter(
        (key) => !["execution_id", "workflow_id"].includes(key),
      );
      const hasDetails = detailKeys.length > 0;
      const detailsPayload = Object.fromEntries(detailKeys.map((k) => [k, details[k]]));
      const memberLabel = entry.member_name || entry.member_id || "—";
      const modelCell = analytics?.model
        ? `<strong>${escapeHtml(analytics.model)}</strong>${
            analytics.provider ? ` <span class="meta">${escapeHtml(analytics.provider)}</span>` : ""
          }`
        : `<span class="meta">—</span>`;
      const tokensCell = analytics?.usage?.total_tokens
        ? escapeHtml(formatAnalyticsTokens(analytics.usage.total_tokens))
        : "—";
      const costCell = formatLogCostCell(analytics);
      return `
        <tr class="log-row log-${escapeHtml(level)}" data-exec-log-id="${escapeHtml(logId)}">
          <td class="log-col-time">
            <time datetime="${escapeHtml(entry.at || "")}" title="${escapeHtml(entry.at || "")}">${escapeHtml(formatLogTime(entry.at))}</time>
          </td>
          <td class="log-col-level"><span class="badge">${escapeHtml(level)}</span></td>
          <td class="log-col-source">
            <strong>${escapeHtml(entry.source || "system")}</strong>
            <div class="meta">${escapeHtml(memberLabel)}</div>
          </td>
          <td class="log-col-message">
            <div class="log-message-main">${escapeHtml(entry.message || "")}</div>
            ${preview ? `<div class="meta log-message-preview">${escapeHtml(preview)}</div>` : ""}
            ${details.step_id ? `<div class="meta">step ${escapeHtml(details.step_id)}</div>` : ""}
          </td>
          <td class="log-col-model">${modelCell}</td>
          <td class="log-col-tokens">${tokensCell}</td>
          <td class="log-col-cost">${costCell}</td>
          <td class="log-col-duration">${escapeHtml(formatLogDuration(analytics?.duration_ms))}</td>
          <td class="log-col-actions">
            ${
              hasDetails
                ? `<button type="button" class="ghost log-toggle" data-exec-log-toggle="${escapeHtml(logId)}" aria-expanded="false">Details</button>`
                : `<span class="meta">—</span>`
            }
          </td>
        </tr>
        ${
          hasDetails
            ? `<tr class="log-detail-row" hidden data-exec-log-detail-for="${escapeHtml(logId)}">
                <td colspan="9"><pre class="log-details">${escapeHtml(JSON.stringify(detailsPayload, null, 2))}</pre></td>
              </tr>`
            : ""
        }`;
    })
    .join("");
  return `
    <p class="meta" style="margin:0 0 8px;">Member activity linked to this execution (${list.length}).</p>
    <div class="table-pagination-block">
      ${renderTableSearchHtml("exec-detail-logs", "Search execution logs…")}
      <div class="emp-logs-table-wrap exec-logs-table-wrap">
        <table class="emp-logs-table exec-logs-table">
          <thead>
            <tr>
              <th scope="col">When</th>
              <th scope="col">Level</th>
              <th scope="col">Source</th>
              <th scope="col">Message</th>
              <th scope="col">Model</th>
              <th scope="col">Tokens</th>
              <th scope="col" title="Step cost; Σ is agent cumulative when recorded that way">Cost</th>
              <th scope="col">Duration</th>
              <th scope="col"></th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      ${renderTablePagerHtml({ id: "exec-detail-logs", ...page })}
    </div>`;
}

registerTableRenderer("exec-detail-logs", () => {
  const panel = document.querySelector(".exec-modal-tab-panel[data-exec-panel='logs']");
  if (!panel) return;
  panel.innerHTML = renderExecutionLogsTab(lastExecutionDetailLogs);
});

function openExecutionDetail(executionId) {
  if (!executionId) return;
  document.getElementById("exec-detail-backdrop")?.remove();
  navigate(teamHash(`/executions/${encodeURIComponent(executionId)}`));
}

function bindExecutionDetailInteractions(root) {
  if (!root) return;
  root.querySelectorAll("[data-exec-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.getAttribute("data-exec-tab");
      root.querySelectorAll("[data-exec-tab]").forEach((el) => {
        const on = el.getAttribute("data-exec-tab") === tab;
        el.classList.toggle("is-active", on);
        el.setAttribute("aria-selected", on ? "true" : "false");
      });
      root.querySelectorAll("[data-exec-panel]").forEach((panel) => {
        const on = panel.getAttribute("data-exec-panel") === tab;
        panel.classList.toggle("is-active", on);
        panel.hidden = !on;
      });
    });
  });
  root.querySelectorAll(".exec-event-row").forEach((row) => {
    row.querySelectorAll("[data-event-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.getAttribute("data-event-tab");
        row.querySelectorAll("[data-event-tab]").forEach((el) => {
          const on = el.getAttribute("data-event-tab") === tab;
          el.classList.toggle("is-active", on);
          el.setAttribute("aria-selected", on ? "true" : "false");
        });
        row.querySelectorAll("[data-event-panel]").forEach((panel) => {
          const on = panel.getAttribute("data-event-panel") === tab;
          panel.classList.toggle("is-active", on);
          panel.hidden = !on;
        });
      });
    });
  });
  root.querySelector("[data-exec-panel='logs']")?.addEventListener("click", (event) => {
    const toggle = event.target.closest?.("[data-exec-log-toggle]");
    if (!toggle) return;
    const logId = toggle.getAttribute("data-exec-log-toggle");
    if (!logId) return;
    const detail = root.querySelector(`[data-exec-log-detail-for="${CSS.escape(logId)}"]`);
    const row = root.querySelector(`tr[data-exec-log-id="${CSS.escape(logId)}"]`);
    if (!detail) return;
    const open = detail.hasAttribute("hidden");
    detail.toggleAttribute("hidden", !open);
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    toggle.textContent = open ? "Hide" : "Details";
    row?.classList.toggle("is-expanded", open);
  });
}

async function showExecutionDetail(executionId) {
  hideAllViews();
  executionViewEl?.classList.remove("hidden");
  setChromeMode("team");
  setWorkspaceNavActive("hs-nav-executions");
  stopMemberLogsPolling();
  document.title = `${executionId} · Executions · Team`;
  if (!executionDetailEl) return;
  executionDetailEl.innerHTML = `<p class="meta">Loading execution details…</p>`;
  try {
    const data = await api(`/api/executions/${encodeURIComponent(executionId)}`);
    const ex = data.execution || {};
    const st = data.state || {};
    const a = data.analytics || {};
    const events = Array.isArray(data.events) ? data.events : [];
    const tasks = Array.isArray(data.tasks) ? data.tasks : [];
    const logs = Array.isArray(data.logs) ? data.logs : [];
    const durationLabel =
      typeof a.duration_ms === "number"
        ? a.duration_ms >= 1000
          ? `${(a.duration_ms / 1000).toFixed(1)}s`
          : `${a.duration_ms}ms`
        : "—";
    const stepsTotal = a.steps?.total ?? 0;
    const stepsOk = a.steps?.succeeded ?? 0;
    const stepsFail = a.steps?.failed ?? 0;
    const stepsSkipped = a.steps?.skipped ?? 0;
    const stepsLabel = stepsTotal
      ? `${stepsOk}/${stepsTotal}${stepsFail ? ` (${stepsFail} failed)` : ""}${
          stepsSkipped ? ` (${stepsSkipped} skipped)` : ""
        }`
      : "—";
    const appsList = Array.isArray(a.apps) ? a.apps : [];
    const appsHtml = appsList.length
      ? appsList.map((app) => `<span class="badge">${escapeHtml(app)}</span>`).join(" ")
      : `<span class="meta">None</span>`;
    const costLabel = formatExecModalCost(a.cost_usd, a.cost_source);
    const tokenLabel = a.tokens?.total ? `${formatExecModalTokens(a.tokens.total)} tok` : "—";
    const workflowId = a.workflow_id || ex.workflow_id || "";
    const approvals = Array.isArray(data.approvals) ? data.approvals : [];
    const pendingApproval =
      String(ex.status || "").toLowerCase() === "waiting_approval"
        ? approvals.find((ap) => ap && ap.status === "pending")
        : null;
    const failedStep = findRetryableFailedStepFromEvents(events);
    const canRetryFailed =
      String(ex.status || "").toLowerCase() === "failed" && Boolean(failedStep?.step_id);
    const retryOpts = canRetryFailed
      ? { executionId: ex.id || executionId, eventAt: failedStep.at }
      : null;
    executionDetailEl.innerHTML = `
      <header class="exec-detail-head">
        <div class="exec-detail-title-row">
          <h2 id="execution-detail-title">${escapeHtml(ex.id || executionId)}</h2>
          <span class="badge ${escapeHtml(ex.status || "")}">${escapeHtml(ex.status || "unknown")}</span>
        </div>
        <div class="exec-detail-actions">
          ${
            workflowId
              ? `<button type="button" class="ghost" data-open-workflow="${escapeHtml(workflowId)}">Open workflow</button>`
              : ""
          }
        </div>
      </header>
      <div class="exec-analytics-strip">
        <div class="exec-stat">
          <span class="meta">Workflow</span>
          <strong>${escapeHtml(a.workflow_name || ex.workflow_id || "—")}</strong>
        </div>
        <div class="exec-stat">
          <span class="meta">Steps</span>
          <strong>${escapeHtml(stepsLabel)}</strong>
        </div>
        <div class="exec-stat">
          <span class="meta">Duration</span>
          <strong>${escapeHtml(durationLabel)}</strong>
        </div>
        <div class="exec-stat">
          <span class="meta">Apps</span>
          <div class="exec-stat-apps">${appsHtml}</div>
        </div>
      </div>
      <div class="exec-meta-grid">
        <div><span class="meta">Member</span><div><strong>${escapeHtml(a.member_name || a.member_id || "—")}</strong></div></div>
        <div><span class="meta">Created</span><div title="${escapeHtml(ex.created_at || "")}">${escapeHtml(formatExecWhen(ex.created_at) || "—")}</div></div>
        <div><span class="meta">Updated</span><div title="${escapeHtml(st.updated_at || ex.created_at || "")}">${escapeHtml(formatExecWhen(st.updated_at || ex.created_at) || "—")}</div></div>
        <div><span class="meta">Tokens / Cost</span><div>${escapeHtml(`${tokenLabel} · ${costLabel}`)}</div></div>
      </div>
      ${
        pendingApproval
          ? `<section class="exec-approval-card" data-approval-step="${escapeHtml(pendingApproval.step_id || "")}">
        <div class="exec-approval-body">
          <h3>Approval required: ${escapeHtml(pendingApproval.title || "Approval required")}</h3>
          ${pendingApproval.message ? `<p class="exec-approval-message">${escapeHtml(pendingApproval.message)}</p>` : ""}
          <label class="meta" for="exec-approval-comment">Comment (optional)</label>
          <input type="text" id="exec-approval-comment" maxlength="2000" placeholder="Why approve or reject?" />
        </div>
        <div class="exec-approval-actions">
          <button type="button" class="primary small" data-decide-approval="approve">Approve &amp; continue</button>
          <button type="button" class="ghost small" data-decide-approval="reject">Reject</button>
        </div>
      </section>`
          : ""
      }
      <div class="exec-detail-tabs" role="tablist" aria-label="Execution details">
        <button type="button" class="exec-modal-tab is-active" role="tab" aria-selected="true" data-exec-tab="events">Events (${events.length})</button>
        <button type="button" class="exec-modal-tab" role="tab" aria-selected="false" data-exec-tab="logs">Logs (${logs.length})</button>
        <button type="button" class="exec-modal-tab" role="tab" aria-selected="false" data-exec-tab="cost">Cost</button>
      </div>
      <div class="exec-modal-tab-panels">
        <div class="exec-modal-tab-panel is-active" data-exec-panel="events" role="tabpanel">
          ${renderExecutionEventsTab(events, tasks, retryOpts)}
        </div>
        <div class="exec-modal-tab-panel" data-exec-panel="logs" role="tabpanel" hidden>
          ${renderExecutionLogsTab(logs)}
        </div>
        <div class="exec-modal-tab-panel" data-exec-panel="cost" role="tabpanel" hidden>
          ${renderExecutionCostTab(a)}
        </div>
      </div>
    `;
    bindExecutionDetailInteractions(executionDetailEl);
    executionDetailEl.querySelector("[data-open-workflow]")?.addEventListener("click", (event) => {
      const id = event.currentTarget.getAttribute("data-open-workflow");
      if (id) openWorkflowBuilder(id);
    });
    executionDetailEl.querySelector("[data-retry-failed-step]")?.addEventListener("click", (event) => {
      const btn = event.currentTarget;
      const id = btn.getAttribute("data-retry-failed-step");
      if (!id || btn.disabled) return;
      retryFailedExecutionStep(id, btn).catch((err) => toast(err.message, true));
    });
    executionDetailEl.querySelectorAll("[data-decide-approval]").forEach((btn) => {
      btn.addEventListener("click", (event) => {
        const action = event.currentTarget.getAttribute("data-decide-approval");
        const stepId = pendingApproval?.step_id || "";
        const comment = executionDetailEl.querySelector("#exec-approval-comment")?.value || "";
        if (!action || !stepId || event.currentTarget.disabled) return;
        decideExecutionApproval(executionId, stepId, action, comment, event.currentTarget).catch(
          (err) => toast(err.message, true),
        );
      });
    });
  } catch (err) {
    executionDetailEl.innerHTML = `<p class="empty">${escapeHtml(err instanceof Error ? err.message : String(err))}</p>`;
    throw err;
  }
}

function findRetryableFailedStepFromEvents(events) {
  const list = Array.isArray(events) ? events : [];
  let lastFailed = null;
  list.forEach((ev, at) => {
    if (ev?.type !== "step-failed") return;
    const stepId = typeof ev.payload?.step_id === "string" ? ev.payload.step_id.trim() : "";
    if (!stepId) return;
    lastFailed = {
      step_id: stepId,
      step_type: ev.payload?.step_type || ev.payload?.type || null,
      at,
    };
  });
  if (!lastFailed) return null;
  const later = list.slice(lastFailed.at + 1).some((ev) => {
    if (ev?.type !== "step-succeeded" && ev?.type !== "step-failed" && ev?.type !== "step-skipped") {
      return false;
    }
    return ev?.payload?.step_id === lastFailed.step_id;
  });
  return later ? null : lastFailed;
}

async function decideExecutionApproval(executionId, stepId, action, comment, buttonEl) {
  if (!executionId || !stepId) return;
  const btn = buttonEl || null;
  const prevLabel = btn?.textContent || "";
  if (btn) {
    btn.disabled = true;
    btn.textContent = action === "reject" ? "Rejecting…" : "Approving…";
  }
  try {
    const result = await api(
      `/api/executions/${encodeURIComponent(executionId)}/approvals/${encodeURIComponent(stepId)}/${action}`,
      { method: "POST", body: { comment: String(comment || "").trim() || undefined } },
    );
    const status = String(result?.execution?.status || "").toLowerCase();
    if (action === "reject") {
      toast(`Rejected — execution ${executionId} ended.`);
    } else if (status === "waiting_approval") {
      toast(`Approved — execution ${executionId} is paused at another approval.`);
    } else if (status === "failed") {
      toast(`Approved — a later step failed on ${executionId}.`, true);
    } else {
      toast(`Approved — execution ${executionId} completed.`);
    }
    await showExecutionDetail(executionId);
  } catch (err) {
    if (btn) {
      btn.disabled = false;
      btn.textContent = prevLabel;
    }
    throw err;
  }
}

async function retryFailedExecutionStep(executionId, buttonEl) {
  if (!executionId) return;
  const btn = buttonEl || null;
  const prevLabel = btn?.textContent || "Retry failed step";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Retrying…";
  }
  try {
    toast(`Retrying failed step on ${executionId}…`);
    const result = await api(`/api/executions/${encodeURIComponent(executionId)}/retry-failed-step`, {
      method: "POST",
      body: {},
    });
    const stepId = result?.retried_step_id || "failed step";
    if (result?.ok) {
      toast(`Retry succeeded — ${stepId} and remaining steps completed.`);
    } else {
      toast(`Retry finished — ${stepId} still failed (or a later step failed).`, true);
    }
    await showExecutionDetail(executionId);
  } catch (err) {
    if (btn) {
      btn.disabled = false;
      btn.textContent = prevLabel;
    }
    throw err;
  }
}

document.getElementById("back-executions")?.addEventListener("click", () => {
  navigate(teamHash("/executions"));
});

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-execution-id]");
  if (!el) return;
  // Don't hijack plain links that already point at an execution URL.
  if (el.tagName === "A" && el.getAttribute("href")) return;
  const id = el.getAttribute("data-execution-id");
  if (id) openExecutionDetail(id);
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    const el = e.target.closest?.("[data-execution-id]");
    if (!el) return;
    if (el.tagName === "A" && el.getAttribute("href")) return;
    e.preventDefault();
    const id = el.getAttribute("data-execution-id");
    if (id) openExecutionDetail(id);
  }
});

/* ---------------- Member Scheduler ---------------- */

let memberSchedulesState = [];
let editingScheduleId = null;

function populateSchedulerWorkflowSelect(workflows) {
  const sel = document.getElementById("emp-sch-workflow");
  if (!sel) return;
  const list = Array.isArray(workflows) ? workflows : [];
  if (!list.length) {
    sel.innerHTML = `<option value="">No workflows assigned</option>`;
    return;
  }
  sel.innerHTML = list
    .map((w) => `<option value="${escapeHtml(w.id)}">${escapeHtml(w.name || w.id)} (${escapeHtml(w.id)})</option>`)
    .join("");
}

function formatScheduleClockTime(raw) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(raw || "").trim());
  if (!match) return "";
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const suffix = hours >= 12 ? "PM" : "AM";
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

function formatCadence(sch) {
  if (sch.mode === "once") {
    return `One-time · ${sch.run_at ? new Date(sch.run_at).toLocaleString() : "—"}`;
  }
  const mins = Number(sch.interval_minutes) || 60;
  let base;
  if (mins === 10080) base = "Recurring · Weekly";
  else if (mins === 1440) base = "Recurring · Daily";
  else if (mins % 60 === 0) base = `Recurring · Every ${mins / 60}h`;
  else base = `Recurring · Every ${mins}m`;
  const days = Array.isArray(sch.days_of_week)
    ? [...new Set(sch.days_of_week.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))]
    : [];
  const dayLabels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  let daysPart = "";
  if (days.length && days.length < 7) {
    const ordered = [1, 2, 3, 4, 5, 6, 0].filter((day) => days.includes(day));
    daysPart = ` · ${ordered.map((day) => dayLabels[day]).join(" ")}`;
  }
  const timePart = sch.time_of_day
    ? ` at ${formatScheduleClockTime(sch.time_of_day) || sch.time_of_day}`
    : "";
  return `${base}${daysPart}${timePart}`;
}

function scheduleWorkflowLabel(sch) {
  const fromState = (state.workflows || []).find((w) => w.id === sch.workflow_id);
  return fromState?.name || sch.workflow_id || "—";
}

function toDatetimeLocalValue(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function syncSchedulerModeFields(mode) {
  document.getElementById("emp-sch-run-at-wrap")?.classList.toggle("hidden", mode !== "once");
  document.getElementById("emp-sch-interval-wrap")?.classList.toggle("hidden", mode !== "recurring");
  document.getElementById("emp-sch-next-run-wrap")?.classList.toggle("hidden", mode !== "recurring");
}

function setSchedulerIntervalValue(minutes) {
  const sel = document.getElementById("emp-sch-interval");
  if (!sel) return;
  const value = String(Math.max(1, Math.round(Number(minutes) || 60)));
  if (![...sel.options].some((opt) => opt.value === value)) {
    const opt = document.createElement("option");
    opt.value = value;
    opt.textContent = `Every ${value} minutes`;
    sel.appendChild(opt);
  }
  sel.value = value;
}

function resetSchedulerForm() {
  editingScheduleId = null;
  const editId = document.getElementById("emp-sch-edit-id");
  if (editId) editId.value = "";
  const title = document.getElementById("emp-sch-form-title");
  if (title) title.textContent = "New automation";
  const hint = document.getElementById("emp-sch-edit-hint");
  if (hint) {
    hint.textContent = "";
    hint.classList.add("hidden");
  }
  const btn = document.getElementById("emp-sch-create-btn");
  if (btn) btn.textContent = "Create automation";
  document.getElementById("emp-sch-cancel-btn")?.classList.add("hidden");
  const modeSel = document.getElementById("emp-sch-mode");
  if (modeSel) modeSel.value = "once";
  syncSchedulerModeFields("once");
  const runAt = document.getElementById("emp-sch-run-at");
  if (runAt) runAt.value = "";
  const nextRun = document.getElementById("emp-sch-next-run");
  if (nextRun) nextRun.value = "";
  setSchedulerIntervalValue(60);
  const nameInput = document.getElementById("emp-sch-name");
  if (nameInput) nameInput.value = "";
  const inputEl = document.getElementById("emp-sch-input");
  if (inputEl) inputEl.value = "{}";
  const workflowSel = document.getElementById("emp-sch-workflow");
  if (workflowSel && workflowSel.options.length) workflowSel.selectedIndex = 0;
}

function beginEditSchedule(sch) {
  if (!sch?.id) return;
  editingScheduleId = sch.id;
  const editId = document.getElementById("emp-sch-edit-id");
  if (editId) editId.value = sch.id;
  const title = document.getElementById("emp-sch-form-title");
  if (title) title.textContent = "Edit automation";
  const hint = document.getElementById("emp-sch-edit-hint");
  if (hint) {
    hint.textContent = `Editing ${sch.name || sch.id}. Save to update label, cadence, next run, workflow, or input.`;
    hint.classList.remove("hidden");
  }
  const btn = document.getElementById("emp-sch-create-btn");
  if (btn) btn.textContent = "Save changes";
  document.getElementById("emp-sch-cancel-btn")?.classList.remove("hidden");

  const workflowSel = document.getElementById("emp-sch-workflow");
  if (workflowSel && sch.workflow_id) {
    if (![...workflowSel.options].some((opt) => opt.value === sch.workflow_id)) {
      const opt = document.createElement("option");
      opt.value = sch.workflow_id;
      opt.textContent = `${scheduleWorkflowLabel(sch)} (${sch.workflow_id})`;
      workflowSel.appendChild(opt);
    }
    workflowSel.value = sch.workflow_id;
  }

  const mode = sch.mode === "recurring" ? "recurring" : "once";
  const modeSel = document.getElementById("emp-sch-mode");
  if (modeSel) modeSel.value = mode;
  syncSchedulerModeFields(mode);
  const runAt = document.getElementById("emp-sch-run-at");
  if (runAt) runAt.value = toDatetimeLocalValue(sch.run_at || sch.next_run_at);
  const nextRun = document.getElementById("emp-sch-next-run");
  if (nextRun) nextRun.value = toDatetimeLocalValue(sch.next_run_at || sch.run_at);
  setSchedulerIntervalValue(sch.interval_minutes || 60);
  const nameInput = document.getElementById("emp-sch-name");
  if (nameInput) nameInput.value = sch.name || "";
  const inputEl = document.getElementById("emp-sch-input");
  if (inputEl) {
    try {
      inputEl.value = JSON.stringify(sch.input && typeof sch.input === "object" ? sch.input : {}, null, 2);
    } catch {
      inputEl.value = "{}";
    }
  }
  document.getElementById("emp-sch-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function saveScheduleNextRun(scheduleId, localValue, memberId = activeMemberId, { reload = "member" } = {}) {
  if (!memberId || !scheduleId) return;
  const trimmed = String(localValue || "").trim();
  if (!trimmed) {
    toast("Pick a next run date/time.");
    return;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    toast("Invalid next run date/time.");
    return;
  }
  const iso = parsed.toISOString();
  const sch =
    memberSchedulesState.find((s) => s.id === scheduleId) ||
    workspaceSchedulesCache.find((s) => s.id === scheduleId);
  await api(`/api/members/${encodeURIComponent(memberId)}/schedules/${encodeURIComponent(scheduleId)}`, {
    method: "PATCH",
    body: JSON.stringify({
      next_run_at: iso,
      ...(sch?.mode === "once" ? { run_at: iso } : {}),
    }),
  });
  toast("Next run updated.");
  if (reload === "workspace") {
    await loadWorkspaceSchedules();
  } else {
    await loadMemberSchedules(memberId);
  }
}

let memberSchedulesMemberId = "";
function renderMemberSchedulesTable() {
  const listEl = document.getElementById("emp-sch-list");
  if (!listEl) return;
  const items = Array.isArray(memberSchedulesState) ? memberSchedulesState : [];
  if (!items.length) {
    listEl.innerHTML = `<p class="empty">No automations yet — create one to put this member on a schedule.</p>`;
    return;
  }
  const filtered = items.filter((sch) =>
    matchesTableQuery("member-sch", [
      sch.id,
      sch.name,
      sch.workflow_id,
      sch.workflow_name,
      sch.mode,
      sch.last_status,
      sch.last_execution_id,
    ]),
  );
  const page = sliceTablePage("member-sch", filtered);
  const filterHtml = renderTableSearchHtml("member-sch", "Search automations…");
  const countHtml = `<p class="meta">Showing ${filtered.length === items.length ? items.length : `${filtered.length} of ${items.length}`} automation${items.length === 1 ? "" : "s"}</p>`;
  if (!filtered.length) {
    listEl.innerHTML = `<div class="emp-analytics-kpis emp-exec-kpis">${automationKpiCardsHtml(items)}</div>${countHtml}${filterHtml}<p class="empty">No automations match your filter.</p>`;
    return;
  }
  listEl.innerHTML = `
    <div class="emp-analytics-kpis emp-exec-kpis">${automationKpiCardsHtml(items)}</div>
    ${countHtml}
    <div class="table-pagination-block">
      ${filterHtml}
      <div class="emp-exec-table-wrap">
        <table class="emp-exec-table">
          <thead>
            <tr>
              <th scope="col">Automation</th>
              <th scope="col">Status</th>
              <th scope="col">Cadence</th>
              <th scope="col">Workflow</th>
              <th scope="col">Next run</th>
              <th scope="col">Last run</th>
              <th scope="col">Runs</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${page.rows
              .map((sch) => {
                return `
              <tr>
                ${automationNameCellHtml(sch)}
                ${automationStatusCellHtml(sch)}
                ${automationCadenceCellHtml(sch)}
                ${automationWorkflowCellHtml(sch)}
                <td>
                  ${automationNextRunInputHtml(sch, `data-sch-next-run="${escapeHtml(sch.id)}"`)}
                </td>
                ${automationLastRunCellHtml(sch)}
                ${automationRunsCellHtml(sch)}
                <td>
                  <button type="button" class="ghost small" data-sch-edit="${escapeHtml(sch.id)}">Edit</button>
                  <button type="button" class="ghost small" data-sch-run="${escapeHtml(sch.id)}">Run now</button>
                  <button type="button" class="ghost small" data-sch-toggle="${escapeHtml(sch.id)}" data-sch-enabled="${sch.enabled ? "1" : "0"}">${sch.enabled ? "Pause" : "Resume"}</button>
                  <button type="button" class="ghost small" data-sch-delete="${escapeHtml(sch.id)}">Delete</button>
                </td>
              </tr>`;
              })
              .join("")}
          </tbody>
        </table>
      </div>
      ${renderTablePagerHtml({ id: "member-sch", ...page })}
    </div>`;
}

registerTableRenderer("member-sch", () => renderMemberSchedulesTable());

async function loadMemberSchedules(memberId = activeMemberId) {
  const listEl = document.getElementById("emp-sch-list");
  if (!listEl || !memberId) return;
  try {
    const data = await api(`/api/members/${encodeURIComponent(memberId)}/schedules`);
    const items = Array.isArray(data.schedules) ? data.schedules : [];
    if (memberId !== memberSchedulesMemberId) {
      memberSchedulesMemberId = memberId;
      resetTablePage("member-sch");
    }
    memberSchedulesState = items;
    if (typeof mwAgentPanelSyncSchedules === "function") mwAgentPanelSyncSchedules(memberId, items);
    renderMemberSchedulesTable();
  } catch (err) {
    memberSchedulesState = [];
    listEl.innerHTML = `<p class="empty">${escapeHtml(err instanceof Error ? err.message : String(err))}</p>`;
  }
}

document.getElementById("emp-sch-mode")?.addEventListener("change", (e) => {
  syncSchedulerModeFields(e.target.value);
});

document.getElementById("emp-sch-cancel-btn")?.addEventListener("click", () => {
  resetSchedulerForm();
});

document.getElementById("emp-sch-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activeMemberId) return;
  const workflowId = document.getElementById("emp-sch-workflow")?.value?.trim();
  if (!workflowId) {
    toast("Select a workflow first.");
    return;
  }
  const mode = document.getElementById("emp-sch-mode")?.value === "recurring" ? "recurring" : "once";
  const runAtVal = document.getElementById("emp-sch-run-at")?.value?.trim();
  const nextRunVal = document.getElementById("emp-sch-next-run")?.value?.trim();
  const intervalVal = Number(document.getElementById("emp-sch-interval")?.value || 60);
  const nameVal = document.getElementById("emp-sch-name")?.value?.trim();
  const rawInput = document.getElementById("emp-sch-input")?.value?.trim() || "{}";
  const editId =
    document.getElementById("emp-sch-edit-id")?.value?.trim() || editingScheduleId || "";
  let parsedInput = {};
  try {
    parsedInput = JSON.parse(rawInput);
  } catch {
    toast("Input payload must be valid JSON.");
    return;
  }
  const nextRunIso =
    mode === "recurring" && nextRunVal ? new Date(nextRunVal).toISOString() : undefined;
  if (mode === "recurring" && nextRunVal && Number.isNaN(new Date(nextRunVal).getTime())) {
    toast("Invalid next run date/time.");
    return;
  }
  const payload = {
    workflow_id: workflowId,
    name: nameVal || undefined,
    mode,
    run_at: mode === "once" && runAtVal ? new Date(runAtVal).toISOString() : null,
    interval_minutes: mode === "recurring" ? intervalVal : null,
    ...(nextRunIso ? { next_run_at: nextRunIso } : {}),
    input: parsedInput,
  };
  try {
    if (editId) {
      await api(`/api/members/${encodeURIComponent(activeMemberId)}/schedules/${encodeURIComponent(editId)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      toast("Automation updated.");
      resetSchedulerForm();
    } else {
      await api(`/api/members/${encodeURIComponent(activeMemberId)}/schedules`, {
        method: "POST",
        body: JSON.stringify({
          ...payload,
          run_at: mode === "once" && runAtVal ? new Date(runAtVal).toISOString() : undefined,
          interval_minutes: mode === "recurring" ? intervalVal : undefined,
          next_run_at: nextRunIso,
        }),
      });
      toast("Automation created.");
      resetSchedulerForm();
    }
    await loadMemberSchedules(activeMemberId);
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err));
  }
});

document.getElementById("emp-sch-list")?.addEventListener("change", async (e) => {
  const nextInput = e.target.closest("[data-sch-next-run]");
  if (!nextInput || !activeMemberId) return;
  const id = nextInput.getAttribute("data-sch-next-run");
  nextInput.disabled = true;
  try {
    await saveScheduleNextRun(id, nextInput.value);
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err));
    await loadMemberSchedules(activeMemberId);
  } finally {
    nextInput.disabled = false;
  }
});

document.getElementById("emp-sch-list")?.addEventListener("click", async (e) => {
  if (!activeMemberId) return;
  const editBtn = e.target.closest("[data-sch-edit]");
  if (editBtn) {
    const id = editBtn.getAttribute("data-sch-edit");
    const sch = memberSchedulesState.find((s) => s.id === id);
    if (!sch) {
      toast("Automation not found. Refresh and try again.");
      return;
    }
    beginEditSchedule(sch);
    return;
  }
  const runBtn = e.target.closest("[data-sch-run]");
  if (runBtn) {
    const id = runBtn.getAttribute("data-sch-run");
    runBtn.disabled = true;
    runBtn.textContent = "Running…";
    try {
      await api(`/api/members/${encodeURIComponent(activeMemberId)}/schedules/${encodeURIComponent(id)}/run`, {
        method: "POST",
      });
      toast("Automation ran.");
      await loadMemberSchedules(activeMemberId);
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err));
    } finally {
      runBtn.disabled = false;
      runBtn.textContent = "Run now";
    }
    return;
  }
  const toggleBtn = e.target.closest("[data-sch-toggle]");
  if (toggleBtn) {
    const id = toggleBtn.getAttribute("data-sch-toggle");
    const enabled = toggleBtn.getAttribute("data-sch-enabled") !== "1";
    await api(`/api/members/${encodeURIComponent(activeMemberId)}/schedules/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ enabled }),
    });
    await loadMemberSchedules(activeMemberId);
    return;
  }
  const delBtn = e.target.closest("[data-sch-delete]");
  if (delBtn) {
    const id = delBtn.getAttribute("data-sch-delete");
    if (editingScheduleId === id) resetSchedulerForm();
    await api(`/api/members/${encodeURIComponent(activeMemberId)}/schedules/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    toast("Automation deleted.");
    await loadMemberSchedules(activeMemberId);
  }
});


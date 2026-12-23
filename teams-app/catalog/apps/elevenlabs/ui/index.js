import {
  escapeHtml,
  formatCallSecs,
  formatCallClockOffset,
  formatCallTimestamp,
} from "../../core/format.js";

let ctx = null;
let mountEl = null;
let isMounted = false;
let currentMemberId = null;

// ---------------- Workspace App State & Rendering ----------------
const workspaceElevenLabsState = {
  teamId: null,
  tab: "calls", // "calls" | "agents"
  loading: false,
  loaded: false,
  lastUpdatedAt: null,
  playbackRate: 1,
  error: "",
  agents: [],
  phoneNumbers: [],
  subscription: null,
  items: [],
  selectedId: null,
  detailTab: "transcript", // "transcript" | "webhook"
  details: {},
  detailLoading: {},
  detailError: {},
  filters: {
    search: "",
    agentId: "",
    status: "",
    direction: "",
  },
  dialer: {
    open: false,
    calling: false,
    agentId: "",
    phoneNumberId: "",
    toNumber: "",
    firstMessage: "",
    result: null,
    error: "",
  },
};

function resetWorkspaceElevenLabsState(teamId) {
  workspaceElevenLabsState.teamId = teamId;
  workspaceElevenLabsState.tab = "calls";
  workspaceElevenLabsState.loading = false;
  workspaceElevenLabsState.loaded = false;
  workspaceElevenLabsState.lastUpdatedAt = null;
  workspaceElevenLabsState.playbackRate = 1;
  workspaceElevenLabsState.error = "";
  workspaceElevenLabsState.agents = [];
  workspaceElevenLabsState.phoneNumbers = [];
  workspaceElevenLabsState.subscription = null;
  workspaceElevenLabsState.items = [];
  workspaceElevenLabsState.selectedId = null;
  workspaceElevenLabsState.detailTab = "transcript";
  workspaceElevenLabsState.details = {};
  workspaceElevenLabsState.detailLoading = {};
  workspaceElevenLabsState.detailError = {};
  workspaceElevenLabsState.filters = { search: "", agentId: "", status: "", direction: "" };
  workspaceElevenLabsState.dialer = {
    open: false,
    calling: false,
    agentId: "",
    phoneNumberId: "",
    toNumber: "",
    firstMessage: "",
    result: null,
    error: "",
  };
}

function elCallChannel(c) {
  const dir = String(c?.direction || "").toLowerCase();
  if (dir === "inbound") return "inbound";
  if (dir === "outbound") return "outbound";
  return "web";
}

function elCallChannelLabel(channel) {
  if (channel === "inbound") return "Inbound";
  if (channel === "outbound") return "Outbound";
  return "Web";
}

function formatElPhoneMeta(phone) {
  const provider = String(phone?.provider || "").trim();
  const rawLabel = String(phone?.label || "").trim();
  const looksLikeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(rawLabel);
  const cleanLabel = rawLabel && !looksLikeUuid ? rawLabel : "";
  const providerLabel = provider ? provider.charAt(0).toUpperCase() + provider.slice(1) : "";
  return [providerLabel, cleanLabel].filter(Boolean).join(" · ");
}

function formatElTranscriptPlainText(detail) {
  const turns = Array.isArray(detail?.transcript) ? detail.transcript : [];
  return turns
    .map((t) => {
      const role = t.role === "user" ? "Caller" : t.role === "agent" ? "Agent" : String(t.role || "Speaker");
      const ts = formatCallClockOffset(t.time_in_call_secs);
      const tools = Array.isArray(t.tool_calls) && t.tool_calls.length ? ` [tools: ${t.tool_calls.join(", ")}]` : "";
      const msg = String(t.message || "").trim();
      if (!msg && !tools) return "";
      return `[${ts}] ${role}${tools}: ${msg}`;
    })
    .filter(Boolean)
    .join("\n");
}

function elWebhookStatusBadge(delivery) {
  const status = String(delivery?.status || "").toLowerCase();
  if (status === "delivered" || status === "success" || status === "completed") {
    return { cls: "completed", label: "Delivered" };
  }
  if (status === "failed" || status === "error") {
    return { cls: "failed", label: "Failed" };
  }
  if (status === "skipped" || status === "disabled") {
    return { cls: "pending", label: "Skipped" };
  }
  if (status === "pending" || status === "in_progress" || status === "queued") {
    return { cls: "pending", label: "Pending" };
  }
  return { cls: "pending", label: delivery?.status ? String(delivery.status) : "Unknown" };
}

function elWebhookReasonText(reason) {
  const key = String(reason || "").toLowerCase();
  if (key === "configuration_error") {
    return "ElevenLabs could not deliver the webhook (configuration or endpoint error).";
  }
  if (key === "webhook_disabled") {
    return "The webhook endpoint was disabled when the call ended, so no delivery was attempted.";
  }
  if (key === "not_configured") {
    return "No post-call webhook was configured when the call ended.";
  }
  if (key === "delivery_failed") {
    return "The webhook endpoint did not accept the delivery.";
  }
  return reason ? `Reason: ${reason}` : "";
}

function formatElIsoTimestamp(iso) {
  const ms = Date.parse(String(iso || ""));
  if (!Number.isFinite(ms)) return "";
  return formatCallTimestamp(Math.floor(ms / 1000));
}

function renderWorkspaceElevenLabsWebhookHtml(detail) {
  const info = detail?.webhook || null;
  const delivery = info?.delivery || null;
  const configured = Boolean(info?.configured);
  const configuredWebhook = info?.configured_webhook || null;
  const configuredId = info?.configured_webhook_id || null;
  const executions = Array.isArray(info?.executions) ? info.executions : [];
  const deliveryStatus = String(delivery?.status || "").toLowerCase();
  const deliveryOk = ["delivered", "success", "completed"].includes(deliveryStatus);
  const badge = delivery
    ? elWebhookStatusBadge(delivery)
    : { cls: configured ? "pending" : "pending", label: configured ? "No delivery record" : "Not configured" };

  if (!configured && !delivery && !executions.length && !info?.workspace_error) {
    return `<div class="ws-el-webhook-card" data-ws-el-webhook>
      <div class="ws-el-webhook-head">
        <span class="member-el-section-label">Post-Call Webhook</span>
        <span class="badge pending">Not configured</span>
      </div>
      <p class="meta" style="margin: 0;">No ElevenLabs post-call webhook is configured for this workspace.</p>
    </div>`;
  }

  const facts = [];
  if (delivery) {
    const webhookLabel = delivery.webhook_name || delivery.webhook_id || "—";
    facts.push({
      label: "Webhook",
      value:
        delivery.webhook_name && delivery.webhook_id
          ? `${delivery.webhook_name} (${delivery.webhook_id})`
          : webhookLabel,
      mono: !delivery.webhook_name,
    });
    if (delivery.webhook_url) {
      facts.push({ label: "Endpoint", value: delivery.webhook_url, mono: true });
    }
    if (delivery.http_status_code != null) {
      facts.push({ label: "HTTP status", value: String(delivery.http_status_code) });
    }
    if (delivery.attempts != null) {
      facts.push({ label: "Attempts", value: String(delivery.attempts) });
    }
    if (delivery.updated_at_unix_secs) {
      facts.push({
        label: "Delivery updated",
        value: formatCallTimestamp(delivery.updated_at_unix_secs) || String(delivery.updated_at_unix_secs),
      });
    }
    if (delivery.reason) {
      facts.push({ label: "Reason", value: delivery.reason, mono: true });
    }
  } else if (configured) {
    const configuredLabel = configuredWebhook?.name || configuredId || "—";
    facts.push({
      label: "Configured webhook",
      value: configuredWebhook?.name
        ? `${configuredWebhook.name} (${configuredId})`
        : configuredLabel,
      mono: !configuredWebhook?.name,
    });
    if (configuredWebhook?.url) {
      facts.push({ label: "Endpoint", value: configuredWebhook.url, mono: true });
    }
  }

  const reasonText = delivery ? elWebhookReasonText(delivery.reason) : "";
  const showCurrentDiff =
    Boolean(configuredId) &&
    Boolean(delivery?.webhook_id) &&
    configuredId !== delivery.webhook_id;
  const currentWebhookLabel = configuredWebhook?.name
    ? `${configuredWebhook.name} (${configuredId})`
    : configuredId;

  const executionsHtml = executions.length
    ? executions
        .map((ex) => {
          const href = ctx?.workspaceHashFor
            ? ctx.workspaceHashFor(`/executions/${encodeURIComponent(ex.id)}`)
            : "";
          const status = String(ex.status || "").toLowerCase();
          const statusCls =
            status === "completed"
              ? "completed"
              : status === "failed"
                ? "failed"
                : status === "running"
                  ? "running"
                  : "pending";
          const steps = ex.steps || {};
          const stepParts = [];
          if (steps.total) {
            stepParts.push(`${steps.succeeded || 0}/${steps.total} steps`);
            if (steps.failed) stepParts.push(`${steps.failed} failed`);
          }
          const metaParts = [
            formatElIsoTimestamp(ex.created_at),
            ex.workflow_id ? ex.workflow_id : null,
            ...stepParts,
          ].filter(Boolean);
          return `<div class="ws-el-webhook-exec">
            <div class="ws-el-webhook-exec-top">
              ${href ? `<a class="mono" href="${escapeHtml(href)}">${escapeHtml(ex.id)}</a>` : `<span class="mono">${escapeHtml(ex.id)}</span>`}
              <span class="badge ${escapeHtml(statusCls)}">${escapeHtml(ex.status || "unknown")}</span>
              <span>${escapeHtml(ex.workflow_name || ex.workflow_id || "")}</span>
            </div>
            <div class="meta">${escapeHtml(metaParts.join(" · "))}</div>
          </div>`;
        })
        .join("")
    : `<p class="meta" style="margin: 0;">No Teams workflow execution recorded for this conversation${
        delivery && !deliveryOk ? " — the webhook did not reach Teams for this call." : "."
      }</p>`;

  return `<div class="ws-el-webhook-card" data-ws-el-webhook>
    <div class="ws-el-webhook-head">
      <span class="member-el-section-label">Post-Call Webhook</span>
      <span class="badge ${escapeHtml(badge.cls)}">${escapeHtml(badge.label)}</span>
    </div>
    ${
      reasonText
        ? `<div class="ws-el-webhook-note${deliveryStatus === "failed" ? " is-warn" : ""}">${escapeHtml(reasonText)}</div>`
        : ""
    }
    ${
      facts.length
        ? `<div class="ws-el-facts-grid">
            ${facts
              .map(
                (f) => `<div class="ws-el-fact">
                  <span class="meta">${escapeHtml(f.label)}</span>
                  <span class="${f.mono ? "mono" : ""}" style="overflow-wrap: anywhere;">${escapeHtml(f.value)}</span>
                </div>`,
              )
              .join("")}
          </div>`
        : ""
    }
    ${
      showCurrentDiff
        ? `<div class="ws-el-webhook-note">Current workspace webhook: <strong>${escapeHtml(currentWebhookLabel)}</strong>${
            configuredWebhook
              ? configuredWebhook.disabled
                ? " (disabled)"
                : " (enabled)"
              : ""
          }${configuredWebhook?.url ? ` — <span class="mono">${escapeHtml(configuredWebhook.url)}</span>` : ""}</div>`
        : configuredWebhook?.disabled
          ? `<div class="ws-el-webhook-note is-warn">The current workspace post-call webhook is disabled.</div>`
          : ""
    }
    ${
      info?.workspace_error
        ? `<div class="ws-el-webhook-note">Could not load workspace webhook settings: ${escapeHtml(info.workspace_error)}</div>`
        : ""
    }
    <div class="ws-el-webhook-execs">
      <div class="member-el-section-label">Teams Workflow Execution</div>
      ${executionsHtml}
    </div>
  </div>`;
}

function workspaceElevenLabsFilteredCalls() {
  const items = workspaceElevenLabsState.items || [];
  const f = workspaceElevenLabsState.filters;
  const q = String(f.search || "").trim().toLowerCase();
  return items.filter((c) => {
    if (f.agentId && c.agent_id !== f.agentId) return false;
    if (f.status) {
      const s = String(c.status || "").toLowerCase();
      if (f.status === "completed" && s !== "done" && s !== "completed") return false;
      if (f.status === "failed" && s !== "failed") return false;
      if (f.status === "active" && (s === "done" || s === "completed" || s === "failed")) return false;
    }
    if (f.direction) {
      if (elCallChannel(c) !== f.direction) return false;
    }
    if (q) {
      const memberNames = (c.members || []).map((m) => `${m.name || ""} ${m.id || ""}`).join(" ");
      const hay = [
        c.conversation_id,
        c.agent_name,
        c.agent_id,
        c.call_summary_title,
        c.transcript_summary,
        c.user_phone_number,
        c.agent_phone_number,
        c.termination_reason,
        elCallChannel(c),
        c.status,
        memberNames,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function ensureWorkspaceElevenLabsSelection(filtered) {
  const st = workspaceElevenLabsState;
  if (!filtered.length) {
    st.selectedId = null;
    return null;
  }
  const stillVisible = filtered.some((c) => c.conversation_id === st.selectedId);
  if (!stillVisible) {
    st.selectedId = filtered[0].conversation_id;
  }
  if (st.selectedId && !st.details[st.selectedId] && !st.detailLoading[st.selectedId]) {
    loadWorkspaceElevenLabsCallDetail(st.selectedId);
  }
  return st.selectedId;
}

function renderWorkspaceElevenLabsQueueHtml(filtered) {
  const st = workspaceElevenLabsState;
  if (st.loading && !st.loaded) {
    return `<div class="ws-el-pane-state"><p class="meta">Loading recent calls from ElevenLabs…</p></div>`;
  }
  if (st.error) {
    return `<div class="ws-el-pane-state"><p class="meta" style="color: #b42318;">${escapeHtml(st.error)}</p></div>`;
  }
  if (!st.items.length) {
    return `<div class="ws-el-pane-state"><p class="empty">No calls recorded yet.</p></div>`;
  }
  if (!filtered.length) {
    return `<div class="ws-el-pane-state"><p class="empty">No calls match your current filters.</p></div>`;
  }

  return filtered
    .map((c) => {
      const selected = st.selectedId === c.conversation_id;
      const badgeCls = elCallStatusBadgeClass(c.status, c.call_successful);
      const channel = elCallChannel(c);
      const channelLabel = elCallChannelLabel(channel);
      const title = c.call_summary_title || `${channelLabel} call`;
      const agentChip = c.agent_name || c.agent_id || "";
      const linkedMember = Array.isArray(c.members) && c.members.length ? c.members[0] : null;
      const metaParts = [
        c.user_phone_number || null,
        formatCallTimestamp(c.start_time_unix_secs) || null,
        formatCallSecs(c.call_duration_secs),
      ].filter(Boolean);

      return `
        <button type="button" class="ws-el-queue-item is-${escapeHtml(badgeCls)}${selected ? " is-selected" : ""}" data-ws-el-select-call="${escapeHtml(c.conversation_id)}" aria-current="${selected ? "true" : "false"}">
          <div class="ws-el-queue-top">
            <span class="ws-el-queue-title">${escapeHtml(title)}</span>
            <span class="badge ${escapeHtml(badgeCls)}">${escapeHtml(c.status || "unknown")}</span>
          </div>
          <div class="ws-el-queue-pills">
            <span class="pill ws-el-dir-pill is-${escapeHtml(channel)}">${escapeHtml(channelLabel)}</span>
            ${agentChip ? `<span class="pill ws-el-agent-pill">${escapeHtml(agentChip)}</span>` : ""}
            ${linkedMember ? `<span class="pill ws-el-member-pill" data-ws-el-open-member="${escapeHtml(linkedMember.id)}" title="Open member ${escapeHtml(linkedMember.name || linkedMember.id)}">${escapeHtml(linkedMember.name || linkedMember.id)}</span>` : ""}
          </div>
          <div class="ws-el-queue-meta">
            <span>${escapeHtml(metaParts.join(" · "))}</span>
            ${c.message_count ? `<span>${c.message_count} msgs</span>` : ""}
          </div>
          ${
            c.termination_reason && String(c.status || "").toLowerCase() === "failed"
              ? `<div class="ws-el-queue-err">${escapeHtml(c.termination_reason)}</div>`
              : ""
          }
        </button>
      `;
    })
    .join("");
}

function renderWorkspaceElevenLabsInspectorHtml(filtered) {
  const st = workspaceElevenLabsState;
  const convId = st.selectedId;
  if (!convId) {
    return `<div class="ws-el-inspector-empty">
      <p class="empty">${st.items.length ? "Select a call from the list to inspect its diagnostics, audio recording, and transcript." : "No call selected yet."}</p>
    </div>`;
  }

  const listRow =
    filtered.find((c) => c.conversation_id === convId) ||
    (st.items || []).find((c) => c.conversation_id === convId) ||
    null;

  if (st.detailLoading[convId] && !st.details[convId]) {
    return `<div class="ws-el-inspector-empty">
      <p class="meta">Loading diagnostics, audio, and transcript for <span class="mono">${escapeHtml(convId)}</span>…</p>
    </div>`;
  }
  if (st.detailError[convId] && !st.details[convId]) {
    return `<div class="ws-el-inspector-empty">
      <p class="meta" style="color: #b42318;">${escapeHtml(st.detailError[convId])}</p>
      <button type="button" class="ghost small" data-ws-el-retry-detail="${escapeHtml(convId)}" style="margin-top: 0.5rem;">Retry</button>
    </div>`;
  }

  const d = st.details[convId];
  if (!d) {
    return `<div class="ws-el-inspector-empty"><p class="meta">Loading call details…</p></div>`;
  }

  const badgeCls = elCallStatusBadgeClass(d.status, d.call_successful);
  const channel = elCallChannel(d.direction ? d : listRow);
  const channelLabel = elCallChannelLabel(channel);
  const title = d.call_summary_title || listRow?.call_summary_title || `${channelLabel} call`;
  const linkedMembers = Array.isArray(d.members) && d.members.length
    ? d.members
    : Array.isArray(listRow?.members)
      ? listRow.members
      : [];
  const audioUrl = `/api/team/${encodeURIComponent(ctx.getTeamId() || "1")}/elevenlabs/conversations/${encodeURIComponent(convId)}/audio`;

  const hasFailure =
    String(d.status || "").toLowerCase() === "failed" ||
    String(d.call_successful || "").toLowerCase() === "failure" ||
    Boolean(d.error_reason || d.error_code);

  const errorLines = [
    d.error_code || d.error_type
      ? `Error ${[d.error_code, d.error_type].filter(Boolean).join(" · ")}`
      : null,
    d.error_reason || null,
    d.termination_reason && d.termination_reason !== d.error_reason
      ? `Termination: ${d.termination_reason}`
      : null,
  ].filter(Boolean);

  const turns = (Array.isArray(d.transcript) ? d.transcript : []).filter(
    (t) => String(t.message || "").trim() || (Array.isArray(t.tool_calls) && t.tool_calls.length),
  );
  const hasTranscript = turns.length > 0;
  const rates = [1, 1.25, 1.5, 2];

  const evalItems = Array.isArray(d.evaluation_criteria) ? d.evaluation_criteria : [];
  const dataItems = Array.isArray(d.data_collection) ? d.data_collection.filter((x) => x.value) : [];

  const activeDetailTab = st.detailTab === "webhook" ? "webhook" : "transcript";
  const webhookInfo = d.webhook || null;
  const webhookBadge = webhookInfo?.delivery
    ? elWebhookStatusBadge(webhookInfo.delivery)
    : webhookInfo?.configured
      ? { cls: "pending", label: "Configured" }
      : { cls: "pending", label: "Not set" };

  const detailFacts = [
    { label: "Conversation ID", value: d.conversation_id, mono: true },
    { label: "Started", value: formatCallTimestamp(d.start_time_unix_secs || listRow?.start_time_unix_secs) || "—" },
    { label: "Duration", value: formatCallSecs(d.call_duration_secs ?? listRow?.call_duration_secs) },
    d.call_successful ? { label: "Evaluation", value: d.call_successful } : null,
    d.cost_credits != null ? { label: "Credits", value: `${Number(d.cost_credits).toLocaleString()} credits` } : null,
    d.main_language ? { label: "Language", value: d.main_language.toUpperCase() } : null,
    d.agent_phone_number ? { label: "Agent line", value: d.agent_phone_number, mono: true } : null,
    d.user_phone_number || listRow?.user_phone_number
      ? { label: "Caller number", value: d.user_phone_number || listRow.user_phone_number, mono: true }
      : null,
    d.call_sid ? { label: "Twilio Call SID", value: d.call_sid, mono: true } : null,
    d.termination_reason ? { label: "Termination", value: d.termination_reason } : null,
  ].filter(Boolean);

  return `
    <div class="ws-el-inspector-head">
      <div class="ws-el-inspector-title-block">
        <div class="ws-el-inspector-badges">
          <span class="badge ${escapeHtml(badgeCls)}">${escapeHtml(d.status || "unknown")}</span>
          <span class="pill ws-el-dir-pill is-${escapeHtml(channel)}">${escapeHtml(channelLabel)}</span>
          ${d.agent_name ? `<span class="pill ws-el-agent-pill">${escapeHtml(d.agent_name)}</span>` : ""}
          ${linkedMembers
            .map(
              (m) =>
                `<button type="button" class="pill ws-el-member-pill" data-ws-el-open-member="${escapeHtml(m.id)}" title="Open member ${escapeHtml(m.name || m.id)}">${escapeHtml(m.name || m.id)} →</button>`,
            )
            .join("")}
        </div>
        <h3 class="ws-el-inspector-title">${escapeHtml(title)}</h3>
      </div>
      <div class="ws-el-inspector-actions">
        ${hasTranscript ? `<button type="button" class="ghost small" data-ws-el-copy-transcript="${escapeHtml(convId)}">Copy transcript</button>` : ""}
        <button type="button" class="ghost small" data-ws-el-copy-id="${escapeHtml(convId)}">Copy ID</button>
        ${d.has_audio ? `<a class="ghost small button-link" href="${escapeHtml(audioUrl)}" download="${escapeHtml(convId)}.mp3">Download MP3</a>` : ""}
      </div>
    </div>

    ${
      hasFailure && errorLines.length
        ? `<div class="member-el-call-alert" role="alert">
            <strong>Call diagnostic</strong>
            <div>${errorLines.map((l) => escapeHtml(l)).join("<br />")}</div>
          </div>`
        : ""
    }

    <div class="ws-el-audio-card">
      <div class="ws-el-audio-head">
        <span class="member-el-section-label">Call Recording</span>
        ${
          d.has_audio
            ? `<div class="ws-el-speed-group" role="group" aria-label="Playback speed">
                ${rates
                  .map(
                    (r) =>
                      `<button type="button" class="ws-el-speed-btn${st.playbackRate === r ? " is-active" : ""}" data-ws-el-speed="${r}">${r}×</button>`,
                  )
                  .join("")}
              </div>`
            : ""
        }
      </div>
      ${
        d.has_audio
          ? `<audio id="ws-el-inspector-audio" controls preload="metadata" src="${escapeHtml(audioUrl)}" style="width: 100%; height: 36px;"></audio>
             <p class="meta" style="margin: 0.35rem 0 0; font-size: 0.75rem;">Tip: click any timestamp in the transcript to jump to that moment in the recording.</p>`
          : `<p class="meta" style="margin: 0;">No audio recording stored for this call.</p>`
      }
    </div>

    ${
      d.summary
        ? `<div class="member-el-call-summary">
            <div class="member-el-section-label" style="margin-bottom: 0.3rem;">AI Summary</div>
            <p style="margin: 0; line-height: 1.5;">${escapeHtml(d.summary)}</p>
          </div>`
        : ""
    }

    <div class="ws-el-detail-tabs">
      <div class="ws-el-detail-tablist" role="tablist" aria-label="Call details">
        <button
          type="button"
          role="tab"
          id="ws-el-detail-tab-transcript"
          class="ws-el-detail-tab${activeDetailTab === "transcript" ? " is-active" : ""}"
          data-ws-el-detail-tab="transcript"
          aria-selected="${activeDetailTab === "transcript" ? "true" : "false"}"
          aria-controls="ws-el-detail-panel-transcript"
        >Transcript <span class="ws-el-detail-tab-count">${turns.length} turn${turns.length === 1 ? "" : "s"}</span></button>
        <button
          type="button"
          role="tab"
          id="ws-el-detail-tab-webhook"
          class="ws-el-detail-tab${activeDetailTab === "webhook" ? " is-active" : ""}"
          data-ws-el-detail-tab="webhook"
          aria-selected="${activeDetailTab === "webhook" ? "true" : "false"}"
          aria-controls="ws-el-detail-panel-webhook"
        >Webhook <span class="badge ${escapeHtml(webhookBadge.cls)} ws-el-detail-tab-badge">${escapeHtml(webhookBadge.label)}</span></button>
      </div>
      <div
        class="ws-el-detail-panel"
        role="tabpanel"
        id="ws-el-detail-panel-transcript"
        aria-labelledby="ws-el-detail-tab-transcript"
        data-ws-el-detail-panel="transcript"
        ${activeDetailTab === "transcript" ? "" : "hidden"}
      >
        ${
          hasTranscript
            ? `<div class="ws-el-chat-transcript">
                ${turns
                  .map((t) => {
                    const isCaller = t.role === "user";
                    const roleLabel = isCaller ? "Caller" : t.role === "agent" ? "Agent" : t.role;
                    const secs = typeof t.time_in_call_secs === "number" ? t.time_in_call_secs : null;
                    const tools =
                      Array.isArray(t.tool_calls) && t.tool_calls.length
                        ? `<span class="member-el-tool-pills">${t.tool_calls
                            .map((name) => `<span class="member-el-tool-pill">${escapeHtml(name)}</span>`)
                            .join("")}</span>`
                        : "";
                    const msg = String(t.message || "").trim();
                    const timeEl =
                      secs != null && d.has_audio
                        ? `<button type="button" class="ws-el-seek-btn mono" data-ws-el-seek="${secs}" title="Jump audio to ${escapeHtml(formatCallClockOffset(secs))}">▶ ${escapeHtml(formatCallClockOffset(secs))}</button>`
                        : `<span class="mono">${escapeHtml(formatCallClockOffset(secs))}</span>`;
                    return `<div class="ws-el-bubble ${isCaller ? "is-caller" : "is-agent"}">
                      <div class="member-el-turn-meta">
                        <span class="member-el-turn-role">${escapeHtml(roleLabel)}</span>
                        ${timeEl}
                        ${tools}
                      </div>
                      ${msg ? `<div class="member-el-turn-text">${escapeHtml(msg)}</div>` : ""}
                    </div>`;
                  })
                  .join("")}
              </div>`
            : `<p class="meta" style="margin: 0.35rem 0;">No transcript turns captured for this call.</p>`
        }
      </div>
      <div
        class="ws-el-detail-panel"
        role="tabpanel"
        id="ws-el-detail-panel-webhook"
        aria-labelledby="ws-el-detail-tab-webhook"
        data-ws-el-detail-panel="webhook"
        ${activeDetailTab === "webhook" ? "" : "hidden"}
      >
        ${renderWorkspaceElevenLabsWebhookHtml(d)}
      </div>
    </div>

    ${
      evalItems.length || dataItems.length
        ? `<div class="ws-el-analysis-box">
            ${
              evalItems.length
                ? `<div>
                    <div class="member-el-section-label" style="margin-bottom: 0.35rem;">Evaluation Criteria</div>
                    <div class="ws-el-eval-list">
                      ${evalItems
                        .map((ev) => {
                          const ok = String(ev.result || "").toLowerCase() === "success";
                          const bad = String(ev.result || "").toLowerCase() === "failure";
                          return `<div class="ws-el-eval-row">
                            <span class="badge ${ok ? "running" : bad ? "failed" : "pending"}">${escapeHtml(ev.result)}</span>
                            <div>
                              <strong>${escapeHtml(ev.id)}</strong>
                              ${ev.rationale ? `<div class="meta">${escapeHtml(ev.rationale)}</div>` : ""}
                            </div>
                          </div>`;
                        })
                        .join("")}
                    </div>
                  </div>`
                : ""
            }
            ${
              dataItems.length
                ? `<div>
                    <div class="member-el-section-label" style="margin-bottom: 0.35rem;">Collected Data</div>
                    <div class="ws-el-facts-grid">
                      ${dataItems
                        .map(
                          (item) => `<div class="ws-el-fact">
                            <span class="meta">${escapeHtml(item.id)}</span>
                            <strong>${escapeHtml(item.value)}</strong>
                          </div>`,
                        )
                        .join("")}
                    </div>
                  </div>`
                : ""
            }
          </div>`
        : ""
    }

    <div class="ws-el-details-box">
      <div class="member-el-section-label" style="margin-bottom: 0.45rem;">Call Metadata</div>
      <div class="ws-el-facts-grid">
        ${detailFacts
          .map(
            (f) => `<div class="ws-el-fact">
              <span class="meta">${escapeHtml(f.label)}</span>
              <span class="${f.mono ? "mono" : ""}" style="overflow-wrap: anywhere;">${escapeHtml(f.value)}</span>
            </div>`,
          )
          .join("")}
      </div>
    </div>
  `;
}

function updateWorkspaceElevenLabsCallsRegion() {
  const countEl = document.getElementById("ws-el-calls-count");
  const queueEl = document.getElementById("ws-el-queue");
  const inspectorEl = document.getElementById("ws-el-inspector");
  const total = (workspaceElevenLabsState.items || []).length;
  const filtered = workspaceElevenLabsFilteredCalls();
  ensureWorkspaceElevenLabsSelection(filtered);

  if (countEl) {
    countEl.textContent =
      total === 0
        ? ""
        : filtered.length === total
          ? `Showing ${total} recent call${total === 1 ? "" : "s"}`
          : `Showing ${filtered.length} of ${total} recent calls`;
  }
  if (queueEl) {
    queueEl.innerHTML = renderWorkspaceElevenLabsQueueHtml(filtered);
  }
  if (inspectorEl) {
    inspectorEl.innerHTML = renderWorkspaceElevenLabsInspectorHtml(filtered);
    const audio = document.getElementById("ws-el-inspector-audio");
    if (audio) {
      audio.playbackRate = workspaceElevenLabsState.playbackRate || 1;
    }
  }
}

function renderWorkspaceElevenLabsAgentsTabHtml() {
  const st = workspaceElevenLabsState;
  if (st.loading && !st.loaded) {
    return `<p class="meta">Loading ElevenLabs voice agents…</p>`;
  }
  const agents = st.agents || [];
  const unassignedPhones = (st.phoneNumbers || []).filter((p) => !p.assigned_agent_id);
  if (!agents.length) {
    return `<p class="empty">No voice agents found on this ElevenLabs account.</p>`;
  }
  const statsByAgent = new Map();
  for (const c of st.items || []) {
    if (!c.agent_id) continue;
    const entry = statsByAgent.get(c.agent_id) || { total: 0, done: 0, failed: 0, dur: 0 };
    entry.total += 1;
    const s = String(c.status || "").toLowerCase();
    if (s === "failed") entry.failed += 1;
    else if (s === "done" || s === "completed") entry.done += 1;
    entry.dur += Number(c.call_duration_secs) || 0;
    statsByAgent.set(c.agent_id, entry);
  }

  return `
    <div class="ws-el-agents-grid">
      ${agents
        .map((a) => {
          const phones = Array.isArray(a.phone_numbers) ? a.phone_numbers : [];
          const members = Array.isArray(a.members) ? a.members : [];
          const s = statsByAgent.get(a.id) || { total: 0, done: 0, failed: 0, dur: 0 };
          const rate = s.total ? Math.round((s.done / s.total) * 100) : null;
          const avgSecs = s.total ? Math.round(s.dur / s.total) : 0;
          return `
            <div class="ws-el-agent-card">
              <div class="ws-el-agent-head">
                <div>
                  <div style="display: flex; align-items: center; gap: 0.45rem; flex-wrap: wrap;">
                    <strong>${escapeHtml(a.name || a.id)}</strong>
                    ${phones.length ? `<span class="badge running">Phone live</span>` : `<span class="pill">Web only</span>`}
                  </div>
                  <div class="meta mono" style="font-size: 0.74rem; margin-top: 0.15rem;">${escapeHtml(a.id)}</div>
                </div>
                <button type="button" class="ghost small" data-ws-el-filter-agent="${escapeHtml(a.id)}">
                  View calls (${s.total})
                </button>
              </div>
              ${
                s.total > 0
                  ? `<div class="ws-el-agent-health">
                      <div class="ws-el-health-bar" aria-label="${rate}% completed">
                        <span class="is-ok" style="width: ${rate}%;"></span>
                        ${s.failed ? `<span class="is-fail" style="width: ${100 - rate}%;"></span>` : ""}
                      </div>
                      <div class="ws-el-health-meta">
                        <span><strong>${rate}%</strong> completed (${s.done}/${s.total})</span>
                        <span>avg ${escapeHtml(formatCallSecs(avgSecs))}${s.failed ? ` · <strong style="color:#b42318;">${s.failed} failed</strong>` : ""}</span>
                      </div>
                    </div>`
                  : ""
              }
              <div class="ws-el-agent-rows">
                <div class="ws-el-agent-row">
                  <span class="meta">Phone line</span>
                  <span>${
                    phones.length
                      ? phones
                          .map((p) => {
                            const extra = formatElPhoneMeta(p);
                            return `<span class="mono" style="font-weight: 600;">${escapeHtml(p.phone_number)}</span>${extra ? ` <span class="pill">${escapeHtml(extra)}</span>` : ""}`;
                          })
                          .join(" ")
                      : `<span class="meta">Unassigned</span>`
                  }</span>
                </div>
                <div class="ws-el-agent-row">
                  <span class="meta">Assigned member</span>
                  <span style="display: inline-flex; align-items: center; gap: 0.35rem; flex-wrap: wrap;">${
                    members.length
                      ? members
                          .map(
                            (m) =>
                              `<button type="button" class="pill ws-el-member-pill" data-ws-el-open-member="${escapeHtml(m.id)}">${escapeHtml(m.name || m.id)} →</button>
                               <button type="button" class="ghost small" data-ws-el-config-member="${escapeHtml(m.id)}" title="Configure ElevenLabs settings on ${escapeHtml(m.name || m.id)}">Voice settings</button>`,
                          )
                          .join(" ")
                      : `<span class="meta">Not linked to a member</span>`
                  }</span>
                </div>
              </div>
            </div>
          `;
        })
        .join("")}
    </div>
    ${
      unassignedPhones.length
        ? `<div style="margin-top: 1rem;">
            <div class="member-el-section-label" style="margin-bottom: 0.4rem;">Unassigned ElevenLabs Phone Numbers</div>
            <div class="meta">${unassignedPhones.map((p) => `<span class="mono">${escapeHtml(p.phone_number)}</span>`).join(" · ")}</div>
          </div>`
        : ""
    }
  `;
}

function normalizeWorkspaceDialNumber(raw) {
  const trimmed = String(raw || "").trim();
  const digits = trimmed.replace(/\D/g, "");
  if (!trimmed) return "";
  if (!trimmed.startsWith("+") && digits.length === 10) {
    return `+1${digits}`;
  }
  if (!trimmed.startsWith("+") && digits.length === 11 && digits.startsWith("1")) {
    return `+${digits}`;
  }
  return `+${digits}`;
}

function renderWorkspaceElevenLabsDialerHtml() {
  const st = workspaceElevenLabsState;
  const d = st.dialer;
  if (!d.open) return "";

  const phoneOptions = [];
  for (const a of st.agents || []) {
    for (const p of a.phone_numbers || []) {
      phoneOptions.push({
        key: `${a.id}::${p.phone_number_id}`,
        agentId: a.id,
        phoneNumberId: p.phone_number_id,
        label: `${a.name || a.id} · ${p.phone_number}${a.members?.length ? ` (${a.members.map((m) => m.name).join(", ")})` : ""}`,
      });
    }
  }
  const selectedKey =
    d.agentId && d.phoneNumberId
      ? `${d.agentId}::${d.phoneNumberId}`
      : phoneOptions[0]?.key || "";
  const is21216 = String(d.error || "").includes("21216") || /not allowed to call/i.test(String(d.error || ""));
  const firstMsgOverrideBlocked = st.subscription?.supports_first_message_override === false;
  const planTier = st.subscription?.tier || "free";

  return `
    <form class="ws-el-dialer" id="ws-el-dialer-form">
      <div class="ws-el-dialer-head">
        <div>
          <strong>Place Outbound Call</strong>
          <p class="meta" style="margin: 0.15rem 0 0;">Dial a phone number using one of your connected ElevenLabs Twilio lines. The live call appears in Call History below.</p>
        </div>
        <button type="button" class="ghost small" id="ws-el-dialer-close">Close</button>
      </div>
      ${
        !phoneOptions.length
          ? `<p class="meta" style="margin: 0; color: #b42318;">No phone-enabled ElevenLabs voice agents found. Import a Twilio phone number under Member → Apps → ElevenLabs first.</p>`
          : `
            <div class="ws-el-dialer-grid">
              <label>From voice agent &amp; line
                <select id="ws-el-dialer-line" required>
                  ${phoneOptions
                    .map(
                      (o) =>
                        `<option value="${escapeHtml(o.key)}"${o.key === selectedKey ? " selected" : ""}>${escapeHtml(o.label)}</option>`,
                    )
                    .join("")}
                </select>
              </label>
              <label>Destination number (US or E.164)
                <input id="ws-el-dialer-to" type="tel" value="${escapeHtml(d.toNumber)}" placeholder="+17862173303" autocomplete="tel" required />
              </label>
            </div>
            <label style="margin-top: 0.5rem;">Opening greeting override <span class="meta">${
              firstMsgOverrideBlocked
                ? `(unavailable on ElevenLabs ${escapeHtml(planTier)} plan — uses agent default)`
                : `(optional — leave blank for agent default)`
            }</span>
              <input id="ws-el-dialer-greeting" type="text" value="${firstMsgOverrideBlocked ? "" : escapeHtml(d.firstMessage)}" placeholder="${
                firstMsgOverrideBlocked
                  ? "Upgrade ElevenLabs plan to enable per-call greeting overrides"
                  : "Hi! This is a quick test call from VisitorHive Support."
              }"${firstMsgOverrideBlocked ? " disabled" : ""} />
            </label>
            ${
              firstMsgOverrideBlocked
                ? `<p class="meta" style="margin: 0.3rem 0 0; font-size: 0.76rem; color: #9a3412;">Your ElevenLabs workspace is on the <strong>${escapeHtml(planTier)}</strong> plan, which blocks per-call <span class="mono">first_message</span> overrides (Error 1008). Outbound calls will use the agent's default greeting — update it in Voice Settings or <a href="https://elevenlabs.io/app/subscription" target="_blank" rel="noopener noreferrer" style="color: inherit; font-weight: 600;">upgrade ElevenLabs ↗</a>.</p>`
                : ""
            }
            <div class="ws-el-dialer-actions">
              <button type="submit" class="primary small"${d.calling ? " disabled" : ""}>${d.calling ? "Dialing…" : "Dial Now"}</button>
              <span class="meta" style="font-size: 0.76rem;">10-digit US numbers auto-format to <span class="mono">+1…</span></span>
            </div>
          `
      }
      ${
        d.error
          ? `<div class="member-el-call-alert" role="alert" style="margin-top: 0.65rem;">
              <strong>Call could not be placed</strong>
              <div>${escapeHtml(d.error)}</div>
              ${
                is21216
                  ? `<div style="margin-top: 0.4rem;">Twilio rejected outbound dialing for this account (<span class="mono">Error 21216</span>). <a href="https://console.twilio.com/us1/monitor/logs/errors" target="_blank" rel="noopener noreferrer" style="color: inherit; font-weight: 600;">Open Twilio Error Logs ↗</a> or <a href="https://support.twilio.com/hc/en-us/requests/new" target="_blank" rel="noopener noreferrer" style="color: inherit; font-weight: 600;">Contact Twilio Support ↗</a> to lift the outbound restriction.</div>`
                  : ""
              }
            </div>`
          : ""
      }
      ${
        d.result
          ? `<div class="ws-el-dialer-ok" role="status" style="margin-top: 0.65rem;">
              <strong>Outbound call initiated</strong> — ${escapeHtml(d.result.message || "Ringing destination…")}
              <div class="meta mono" style="margin-top: 0.25rem; font-size: 0.75rem;">
                To: ${escapeHtml(d.result.to_number || "")}${d.result.conversation_id ? ` · Conversation: ${escapeHtml(d.result.conversation_id)}` : ""}${d.result.call_sid ? ` · Twilio SID: ${escapeHtml(d.result.call_sid)}` : ""}
              </div>
            </div>`
          : ""
      }
    </form>
  `;
}

async function submitWorkspaceElevenLabsOutboundCall() {
  const st = workspaceElevenLabsState;
  const d = st.dialer;
  if (d.calling) return;
  const lineVal = document.getElementById("ws-el-dialer-line")?.value || "";
  const rawTo = document.getElementById("ws-el-dialer-to")?.value || "";
  const firstMsgOverrideBlocked = st.subscription?.supports_first_message_override === false;
  const greeting = firstMsgOverrideBlocked
    ? ""
    : document.getElementById("ws-el-dialer-greeting")?.value || "";
  const [agentId, phoneNumberId] = lineVal.split("::");
  const toNumber = normalizeWorkspaceDialNumber(rawTo);

  d.agentId = agentId || "";
  d.phoneNumberId = phoneNumberId || "";
  d.toNumber = toNumber || rawTo;
  d.firstMessage = greeting;
  d.error = "";
  d.result = null;

  if (!toNumber || !/^\+[1-9]\d{9,14}$/.test(toNumber)) {
    d.error = "Enter a valid phone number in E.164 format (for US numbers, include +1, e.g. +17862173303).";
    renderWorkspaceElevenLabsApp();
    return;
  }

  d.calling = true;
  renderWorkspaceElevenLabsApp();
  try {
    const payload = await ctx.api("/api/elevenlabs/outbound-call", {
      method: "POST",
      body: JSON.stringify({
        to_number: toNumber,
        agent_id: agentId || undefined,
        agent_phone_number_id: phoneNumberId || undefined,
        first_message: greeting.trim() || undefined,
      }),
    });
    if (payload.ok === false || payload.result?.success === false) {
      throw new Error(payload.error || payload.result?.message || "Outbound call failed.");
    }
    d.result = payload.result || { message: "Outbound call started.", to_number: toNumber };
    ctx.toast(`Calling ${toNumber}…`);
    if (d.result?.conversation_id) {
      st.selectedId = d.result.conversation_id;
    }
    await loadWorkspaceElevenLabsApp({ force: true, silent: true });
  } catch (err) {
    d.error = err.message || "Outbound call failed.";
    await loadWorkspaceElevenLabsApp({ force: true, silent: true }).catch(() => {});
  } finally {
    d.calling = false;
    if (isMounted) {
      renderWorkspaceElevenLabsApp();
    }
  }
}

function renderWorkspaceElevenLabsApp() {
  if (!mountEl) return;
  const st = workspaceElevenLabsState;
  const items = st.items || [];
  const failedCount = items.filter((c) => String(c.status || "").toLowerCase() === "failed").length;
  const doneCount = items.filter((c) => ["done", "completed"].includes(String(c.status || "").toLowerCase())).length;
  const inboundCount = items.filter((c) => elCallChannel(c) === "inbound").length;
  const outboundCount = items.filter((c) => elCallChannel(c) === "outbound").length;
  const webCount = items.filter((c) => elCallChannel(c) === "web").length;
  const totalSecs = items.reduce((sum, c) => sum + (Number(c.call_duration_secs) || 0), 0);
  const avgSecs = items.length ? Math.round(totalSecs / items.length) : 0;
  const successRate = items.length ? Math.round((doneCount / items.length) * 100) : 0;

  const updatedLabel = st.lastUpdatedAt
    ? `Updated ${new Date(st.lastUpdatedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" })}`
    : "";

  const agentOptions = (st.agents || [])
    .map((a) => {
      const memberTag = a.members?.length ? ` · ${a.members.map((m) => m.name).join(", ")}` : "";
      return `<option value="${escapeHtml(a.id)}"${st.filters.agentId === a.id ? " selected" : ""}>${escapeHtml(a.name || a.id)}${escapeHtml(memberTag)}</option>`;
    })
    .join("");

  const hasActiveFilter = Boolean(
    st.filters.search || st.filters.agentId || st.filters.status || st.filters.direction,
  );

  mountEl.innerHTML = `
    <section class="panel ws-el-panel" aria-labelledby="ws-el-title">
      <div class="panel-head">
        <div>
          <div class="ws-app-breadcrumb">
            <button type="button" class="link-btn" data-ws-apps-home>← Apps</button>
            <span class="meta">/</span>
            <span class="badge running">Connected</span>
            ${updatedLabel ? `<span class="meta" style="font-size: 0.78rem;">· ${escapeHtml(updatedLabel)}</span>` : ""}
          </div>
          <h2 id="ws-el-title" style="margin-top: 0.25rem;">ElevenLabs</h2>
          <p class="meta">Live call history, failure diagnostics, recordings, transcripts, and voice agents across this team.</p>
        </div>
        <div class="actions">
          <button type="button" class="primary small" id="ws-el-dialer-toggle">${st.dialer.open ? "Hide dialer" : "Place call"}</button>
          <a class="ghost small button-link" href="https://elevenlabs.io/app/conversational-ai/history" target="_blank" rel="noopener noreferrer">Open in ElevenLabs</a>
        </div>
      </div>

      ${renderWorkspaceElevenLabsDialerHtml()}

      <div class="emp-analytics-kpis emp-exec-kpis" style="margin-bottom: 1rem;">
        <div class="emp-kpi">
          <span class="meta">Voice agents</span>
          <strong>${st.agents.length}</strong>
          <span class="meta">${st.phoneNumbers.length} phone line${st.phoneNumbers.length === 1 ? "" : "s"} connected</span>
        </div>
        <div class="emp-kpi">
          <span class="meta">Recent calls</span>
          <strong>${items.length}</strong>
          <span class="meta">${items.length ? `${successRate}% completed (${doneCount}/${items.length})` : "No calls yet"}</span>
          ${
            items.length
              ? `<div class="ws-el-health-bar" style="margin-top: 0.35rem;">
                  <span class="is-ok" style="width: ${successRate}%;"></span>
                  ${failedCount ? `<span class="is-fail" style="width: ${100 - successRate}%;"></span>` : ""}
                </div>`
              : ""
          }
        </div>
        <button type="button" class="emp-kpi ws-el-kpi-btn${st.filters.status === "failed" ? " is-active" : ""}" data-ws-el-quick-status="${st.filters.status === "failed" ? "" : "failed"}" title="Click to filter failed calls">
          <span class="meta">Failed calls</span>
          <strong${failedCount ? ' style="color: #b42318;"' : ""}>${failedCount}</strong>
          <span class="meta">${failedCount ? (st.filters.status === "failed" ? "Showing failures · click to reset" : "Click to filter failures") : "No recent failures"}</span>
        </button>
        <div class="emp-kpi">
          <span class="meta">Total talk time</span>
          <strong>${escapeHtml(formatCallSecs(totalSecs))}</strong>
          <span class="meta">${items.length ? `avg ${escapeHtml(formatCallSecs(avgSecs))} / call` : "Across loaded calls"}</span>
        </div>
      </div>

      <div class="wh-tabs" role="tablist" aria-label="ElevenLabs views">
        <button type="button" class="wh-tab${st.tab === "calls" ? " is-active" : ""}" role="tab" data-ws-el-tab="calls" aria-selected="${st.tab === "calls" ? "true" : "false"}">Call History (${items.length})</button>
        <button type="button" class="wh-tab${st.tab === "agents" ? " is-active" : ""}" role="tab" data-ws-el-tab="agents" aria-selected="${st.tab === "agents" ? "true" : "false"}">Voice Agents &amp; Lines (${st.agents.length})</button>
      </div>

      ${
        st.tab === "calls"
          ? `
            <div class="ws-el-quick-bar" role="group" aria-label="Quick filters">
              <button type="button" class="ws-el-chip${!st.filters.status && !st.filters.direction ? " is-active" : ""}" data-ws-el-quick-reset>All (${items.length})</button>
              <button type="button" class="ws-el-chip${st.filters.status === "completed" ? " is-active" : ""}" data-ws-el-quick-status="${st.filters.status === "completed" ? "" : "completed"}">Completed (${doneCount})</button>
              <button type="button" class="ws-el-chip is-danger${st.filters.status === "failed" ? " is-active" : ""}" data-ws-el-quick-status="${st.filters.status === "failed" ? "" : "failed"}">Failed (${failedCount})</button>
              <span class="ws-el-chip-sep" aria-hidden="true"></span>
              <button type="button" class="ws-el-chip${st.filters.direction === "inbound" ? " is-active" : ""}" data-ws-el-quick-dir="${st.filters.direction === "inbound" ? "" : "inbound"}">Inbound (${inboundCount})</button>
              <button type="button" class="ws-el-chip${st.filters.direction === "outbound" ? " is-active" : ""}" data-ws-el-quick-dir="${st.filters.direction === "outbound" ? "" : "outbound"}">Outbound (${outboundCount})</button>
              <button type="button" class="ws-el-chip${st.filters.direction === "web" ? " is-active" : ""}" data-ws-el-quick-dir="${st.filters.direction === "web" ? "" : "web"}">Web (${webCount})</button>
            </div>

            <div class="ws-el-toolbar" role="search">
              <input type="search" id="ws-el-search" placeholder="Search phone, title, summary, error, member, ID…" aria-label="Search ElevenLabs calls" value="${escapeHtml(st.filters.search)}" />
              <select id="ws-el-filter-agent" aria-label="Filter by voice agent">
                <option value="">All voice agents</option>
                ${agentOptions}
              </select>
              <button type="button" class="ghost small" id="ws-el-filter-clear"${hasActiveFilter ? "" : " disabled"}>Clear</button>
            </div>

            <p class="meta" id="ws-el-calls-count" style="margin: 0.45rem 0 0.65rem; font-size: 0.8rem;"></p>

            <div class="ws-el-split">
              <div class="ws-el-queue" id="ws-el-queue" role="list" aria-label="Recent ElevenLabs calls"></div>
              <div class="ws-el-inspector" id="ws-el-inspector" aria-live="polite"></div>
            </div>
          `
          : `<div style="margin-top: 0.9rem;">${renderWorkspaceElevenLabsAgentsTabHtml()}</div>`
      }
    </section>
  `;

  if (st.tab === "calls") {
    updateWorkspaceElevenLabsCallsRegion();
  }
}

async function loadWorkspaceElevenLabsApp({ force = false, silent = false } = {}) {
  const st = workspaceElevenLabsState;
  if (st.teamId !== ctx.getTeamId()) {
    resetWorkspaceElevenLabsState(ctx.getTeamId());
  }
  if (st.loading) return;
  if (st.loaded && !force) {
    renderWorkspaceElevenLabsApp();
    return;
  }
  st.loading = true;
  st.error = "";
  if (!silent) renderWorkspaceElevenLabsApp();
  try {
    const [agentsPayload, convsPayload] = await Promise.all([
      ctx.api("/api/elevenlabs/agents").catch((err) => ({ agents: [], phone_numbers: [], error: err.message })),
      ctx.api("/api/elevenlabs/conversations?limit=50"),
    ]);
    st.agents = Array.isArray(agentsPayload.agents) ? agentsPayload.agents : [];
    st.phoneNumbers = Array.isArray(agentsPayload.phone_numbers) ? agentsPayload.phone_numbers : [];
    st.subscription = agentsPayload.subscription || null;
    st.items = Array.isArray(convsPayload.conversations) ? convsPayload.conversations : [];
    // Invalidate cached call details for any call whose status/duration changed (e.g., initiated -> done/failed).
    for (const item of st.items) {
      const cached = st.details[item.conversation_id];
      if (!cached) continue;
      const cachedStatus = String(cached.status || "").toLowerCase();
      const itemStatus = String(item.status || "").toLowerCase();
      const nonTerminal = cachedStatus !== "done" && cachedStatus !== "completed" && cachedStatus !== "failed";
      if (nonTerminal || cachedStatus !== itemStatus || cached.call_duration_secs !== item.call_duration_secs) {
        delete st.details[item.conversation_id];
      }
    }
    st.loaded = true;
    st.lastUpdatedAt = Date.now();
    st.error = "";
  } catch (err) {
    st.error = err.message || "Failed to load ElevenLabs data.";
    st.loaded = true;
  } finally {
    st.loading = false;
    if (isMounted) {
      renderWorkspaceElevenLabsApp();
    }
  }
}

async function loadWorkspaceElevenLabsCallDetail(conversationId, { force = false } = {}) {
  const st = workspaceElevenLabsState;
  if ((!force && st.details[conversationId]) || st.detailLoading[conversationId]) return;
  st.detailLoading[conversationId] = true;
  st.detailError[conversationId] = "";
  updateWorkspaceElevenLabsCallsRegion();
  try {
    const payload = await ctx.api(`/api/elevenlabs/conversations/${encodeURIComponent(conversationId)}`);
    st.details[conversationId] = payload.conversation || null;
  } catch (err) {
    st.detailError[conversationId] = err.message || "Could not load call details.";
  } finally {
    st.detailLoading[conversationId] = false;
    if (isMounted) {
      updateWorkspaceElevenLabsCallsRegion();
    }
  }
}

// ---------------- Member Settings State & Rendering ----------------
let memberElevenLabsConfig = null;
let memberElevenLabsTab = "configuration";

let elevenLabsCallHistory = {
  memberId: null,
  agentId: null,
  loaded: false,
  loading: false,
  error: "",
  items: [],
  expandedId: null,
  details: {},
  detailLoading: {},
  detailError: {},
};

const ELEVENLABS_LANGUAGE_OPTIONS = [
  { value: "en", label: "English (en)" },
  { value: "es", label: "Spanish (es)" },
  { value: "fr", label: "French (fr)" },
  { value: "de", label: "German (de)" },
  { value: "it", label: "Italian (it)" },
  { value: "pt", label: "Portuguese (pt)" },
  { value: "nl", label: "Dutch (nl)" },
  { value: "pl", label: "Polish (pl)" },
  { value: "sv", label: "Swedish (sv)" },
  { value: "tr", label: "Turkish (tr)" },
  { value: "ja", label: "Japanese (ja)" },
  { value: "ko", label: "Korean (ko)" },
  { value: "zh", label: "Chinese (zh)" },
  { value: "hi", label: "Hindi (hi)" },
  { value: "ar", label: "Arabic (ar)" },
];

const ELEVENLABS_LLM_OPTIONS = [
  { value: "gemini-3.5-flash", label: "Gemini 3.5 Flash" },
  { value: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
  { value: "gemini-2.0-flash", label: "Gemini 2.0 Flash" },
  { value: "gpt-4o-mini", label: "GPT-4o mini" },
  { value: "gpt-4o", label: "GPT-4o" },
  { value: "gpt-4.1-mini", label: "GPT-4.1 mini" },
  { value: "gpt-4.1", label: "GPT-4.1" },
  { value: "claude-sonnet-4-5", label: "Claude Sonnet 4.5" },
  { value: "claude-3-7-sonnet", label: "Claude 3.7 Sonnet" },
  { value: "claude-3-5-sonnet", label: "Claude 3.5 Sonnet" },
];

const ELEVENLABS_TTS_MODEL_OPTIONS = [
  { value: "eleven_v3_conversational", label: "Eleven v3 Conversational (Expressive)" },
  { value: "eleven_turbo_v2", label: "Eleven Turbo v2 (English, low latency)" },
  { value: "eleven_turbo_v2_5", label: "Eleven Turbo v2.5 (Multilingual, low latency)" },
  { value: "eleven_flash_v2", label: "Eleven Flash v2 (English, ultra-fast)" },
  { value: "eleven_flash_v2_5", label: "Eleven Flash v2.5 (Multilingual, ultra-fast)" },
  { value: "eleven_multilingual_v2", label: "Eleven Multilingual v2 (High quality)" },
];

function renderSelectOptions(options, selected) {
  const value = String(selected || "");
  const hasMatch = options.some((o) => o.value === value);
  const list = hasMatch || !value ? options : [{ value, label: value }, ...options];
  return list
    .map(
      (o) =>
        `<option value="${escapeHtml(o.value)}"${o.value === value ? " selected" : ""}>${escapeHtml(o.label)}</option>`,
    )
    .join("");
}

function memberElevenLabsPanelHtml(toolChecks, procedureChecks) {
  const cfg = memberElevenLabsConfig || {
    configured: false,
    apiKeyConfigured: false,
    agent_id: "",
    agent_phone_number_id: "",
    voice_id: "",
    settings: {},
  };
  const s = {
    first_message: "",
    system_prompt: "",
    language: "en",
    llm: "gpt-4o-mini",
    temperature: 0.5,
    max_tokens: -1,
    tts_model_id: "eleven_turbo_v2",
    stability: 0.5,
    similarity_boost: 0.8,
    speed: 1.0,
    turn_timeout: 7,
    max_duration_seconds: 600,
    interruptions_enabled: true,
    end_call_enabled: true,
    record_calls: false,
    recording_disclosure_enabled: true,
    recording_disclosure_text: "This call may be recorded for quality and support tracking.",
    ...(cfg.settings || {}),
  };
  const activeTab = memberElevenLabsTab || "configuration";
  const status = !cfg.apiKeyConfigured
    ? "Team ELEVENLABS_API_KEY is missing. Add it in Team Settings → Apps → ElevenLabs first."
    : cfg.agent_id
      ? `Voice agent ${cfg.agent_id}${cfg.agent_phone_number_id ? ` · phone ${cfg.agent_phone_number_id}` : ""}.`
      : cfg.voice_id
        ? `Default voice ${cfg.voice_id}. Add a Voice Agent ID to run Conversational AI calls.`
        : "Set this member's ElevenLabs Voice Agent ID and linked Phone Number ID so each member can use its own voice agent and phone number.";

  return `
    <div class="member-el-tabs-wrap" data-member-elevenlabs-root>
      <div class="member-app-subtabs" role="tablist" aria-label="ElevenLabs member configuration">
        <button type="button" role="tab" class="member-app-subtab ${activeTab === "configuration" ? "is-active" : ""}" aria-selected="${activeTab === "configuration"}" data-member-el-tab="configuration">Configuration</button>
        <button type="button" role="tab" class="member-app-subtab ${activeTab === "permissions" ? "is-active" : ""}" aria-selected="${activeTab === "permissions"}" data-member-el-tab="permissions">Permissions</button>
        <button type="button" role="tab" class="member-app-subtab ${activeTab === "settings" ? "is-active" : ""}" aria-selected="${activeTab === "settings"}" data-member-el-tab="settings">Settings</button>
        <button type="button" role="tab" class="member-app-subtab ${activeTab === "history" ? "is-active" : ""}" aria-selected="${activeTab === "history"}" data-member-el-tab="history">Call History</button>
      </div>

      <div class="member-app-tabpanel" role="tabpanel" data-member-el-panel="configuration" ${activeTab === "configuration" ? "" : "hidden"}>
        <div class="skill-perm-block member-elevenlabs-config" data-member-elevenlabs-config>
          <div class="item-title" style="margin-bottom: 0.4rem;">
            <span class="skill-perm-title" style="margin: 0;">ElevenLabs keys &amp; identifiers</span>
            <span class="badge ${cfg.configured ? "running" : "pending"}" data-member-elevenlabs-badge>
              ${cfg.configured ? "configured" : "missing"}
            </span>
          </div>
          <p class="meta">Uses the team's <span class="mono">ELEVENLABS_API_KEY</span> from Team Settings. Each member has its own Voice Agent ID, linked Phone Number ID (<span class="mono">phnum_…</span>), and default Voice ID.</p>
          <label>Voice Agent (from ElevenLabs)
            <div class="member-el-picker-row">
              <select data-emp-el-agent-select>${renderElevenLabsAgentOptions(cfg.agent_id || "")}</select>
            </div>
          </label>
          <label>Voice Agent ID
            <input data-emp-elevenlabs-agent type="text" value="${escapeHtml(cfg.agent_id || "")}" placeholder="agent_…" autocomplete="off" />
          </label>
          <label>Linked Phone Number (from ElevenLabs)
            <div class="member-el-picker-row">
              <select data-emp-el-phone-select>${renderElevenLabsPhoneOptions(cfg.agent_phone_number_id || "")}</select>
            </div>
          </label>
          <label>Linked Phone Number ID (outbound calls)
            <input data-emp-elevenlabs-phone-id type="text" value="${escapeHtml(cfg.agent_phone_number_id || "")}" placeholder="phnum_…" autocomplete="off" />
          </label>
          <label>Default Voice ID (text-to-speech, optional)
            <input data-emp-elevenlabs-voice type="text" value="${escapeHtml(cfg.voice_id || "")}" placeholder="21m00Tcm4TlvDq8ikWAM" autocomplete="off" />
          </label>
          <p class="meta" data-member-elevenlabs-status aria-live="polite">${escapeHtml(status)}</p>
          <div class="form-actions">
            <button type="button" class="ghost small" data-member-elevenlabs-validate>Validate agent</button>
            <a class="ghost small" href="https://elevenlabs.io/app/conversational-ai/agents" target="_blank" rel="noreferrer">Open ElevenLabs Agents</a>
            <button type="button" class="primary small" data-member-elevenlabs-save>Save Configuration</button>
          </div>
        </div>
      </div>

      <div class="member-app-tabpanel" role="tabpanel" data-member-el-panel="permissions" ${activeTab === "permissions" ? "" : "hidden"}>
        <div class="skill-perm-block">
          <div class="skill-perm-title">Enabled tools</div>
          <div class="skill-perm-list">${toolChecks}</div>
        </div>
        <div class="skill-perm-block">
          <div class="skill-perm-title">Enabled procedures</div>
          <div class="skill-perm-list">${procedureChecks}</div>
        </div>
      </div>

      <div class="member-app-tabpanel" role="tabpanel" data-member-el-panel="settings" ${activeTab === "settings" ? "" : "hidden"}>
        <div class="skill-perm-block member-elevenlabs-settings" data-member-elevenlabs-settings>
          <div class="item-title" style="margin-bottom: 0.4rem;">
            <span class="skill-perm-title" style="margin: 0;">Voice Agent Settings</span>
            <span class="meta mono" data-member-el-agent-label>${cfg.agent_id ? escapeHtml(cfg.agent_id) : "No agent ID yet"}</span>
          </div>
          <p class="meta">Configure greeting, prompt, language, LLM, voice tuning, and call controls for this member's ElevenLabs voice agent. Save locally or pull/push directly with ElevenLabs.</p>

          <div class="member-el-settings-section">
            <div class="member-el-section-label">Conversation &amp; Prompt</div>
            <label>First message (greeting spoken on answer)
              <input data-emp-el-first-message type="text" value="${escapeHtml(s.first_message || "")}" placeholder="Hi! Thanks for calling, how can I help you today?" autocomplete="off" />
            </label>
            <label>System prompt (voice agent persona &amp; rules)
              <textarea data-emp-el-system-prompt rows="4" placeholder="You are a helpful receptionist for…">${escapeHtml(s.system_prompt || "")}</textarea>
            </label>
            <label>Primary language
              <select data-emp-el-language>${renderSelectOptions(ELEVENLABS_LANGUAGE_OPTIONS, s.language)}</select>
            </label>
          </div>

          <div class="member-el-settings-section">
            <div class="member-el-section-label">LLM &amp; Response</div>
            <label>Conversational LLM
              <select data-emp-el-llm>${renderSelectOptions(ELEVENLABS_LLM_OPTIONS, s.llm)}</select>
            </label>
            <div class="grid-2">
              <label>Temperature (0 – 1)
                <input data-emp-el-temperature type="number" min="0" max="1" step="0.05" value="${escapeHtml(String(s.temperature))}" />
              </label>
              <label>Max tokens (-1 = unlimited)
                <input data-emp-el-max-tokens type="number" min="-1" max="8192" step="1" value="${escapeHtml(String(s.max_tokens))}" />
              </label>
            </div>
          </div>

          <div class="member-el-settings-section">
            <div class="member-el-section-label">Voice &amp; Speech (TTS)</div>
            <label>Voice
              <div class="member-el-picker-row">
                <select data-emp-el-voice-select>${renderElevenLabsVoiceOptions(cfg.voice_id || "")}</select>
                <button type="button" class="ghost small" data-member-el-voice-preview ${findElevenLabsVoice(cfg.voice_id)?.preview_url ? "" : "disabled"} title="${findElevenLabsVoice(cfg.voice_id)?.preview_url ? "Play audio sample" : "Load voices from ElevenLabs to preview"}">▶ Preview</button>
              </div>
            </label>
            <p class="meta member-el-voice-meta" data-member-el-voice-meta>${
              findElevenLabsVoice(cfg.voice_id)
                ? escapeHtml(
                    [
                      `ID: ${cfg.voice_id}`,
                      findElevenLabsVoice(cfg.voice_id)?.category,
                      findElevenLabsVoice(cfg.voice_id)?.description,
                    ]
                      .filter(Boolean)
                      .join(" · "),
                  )
                : cfg.voice_id
                  ? escapeHtml(`Custom Voice ID: ${cfg.voice_id}`)
                  : cfg.apiKeyConfigured
                    ? elevenLabsCatalog.loaded
                      ? escapeHtml(
                          elevenLabsCatalog.voices.length
                            ? `${elevenLabsCatalog.voices.length} voices available from your ElevenLabs account.`
                            : "No voices returned for this ElevenLabs account.",
                        )
                      : "Click Load from ElevenLabs to browse and preview voices from your account."
                    : "Add ELEVENLABS_API_KEY in Team Settings → Apps → ElevenLabs to browse & preview voices, or paste a Voice ID on the Configuration tab."
            }</p>
            <label>TTS model
              <select data-emp-el-tts-model>${renderSelectOptions(ELEVENLABS_TTS_MODEL_OPTIONS, s.tts_model_id)}</select>
            </label>
            <div class="grid-3">
              <label>Stability (0 – 1)
                <input data-emp-el-stability type="number" min="0" max="1" step="0.05" value="${escapeHtml(String(s.stability))}" />
              </label>
              <label>Similarity (0 – 1)
                <input data-emp-el-similarity type="number" min="0" max="1" step="0.05" value="${escapeHtml(String(s.similarity_boost))}" />
              </label>
              <label>Speed (0.7 – 1.2)
                <input data-emp-el-speed type="number" min="0.7" max="1.2" step="0.05" value="${escapeHtml(String(s.speed))}" />
              </label>
            </div>
          </div>

          <div class="member-el-settings-section">
            <div class="member-el-section-label">Turn-Taking &amp; Call Controls</div>
            <div class="grid-2">
              <label>Turn timeout (seconds)
                <input data-emp-el-turn-timeout type="number" min="1" max="60" step="1" value="${escapeHtml(String(s.turn_timeout))}" />
              </label>
              <label>Max call duration (seconds)
                <input data-emp-el-max-duration type="number" min="30" max="7200" step="30" value="${escapeHtml(String(s.max_duration_seconds))}" />
              </label>
            </div>
            <div class="member-el-checkbox-row">
              <label class="member-el-check">
                <input data-emp-el-interruptions type="checkbox" ${s.interruptions_enabled ? "checked" : ""} />
                <span>Allow caller interruptions</span>
              </label>
              <label class="member-el-check">
                <input data-emp-el-end-call type="checkbox" ${s.end_call_enabled ? "checked" : ""} />
                <span>Allow agent to end call</span>
              </label>
            </div>
          </div>

          <div class="member-el-settings-section">
            <div class="member-el-section-label">Privacy &amp; Call Recording (Per Member)</div>
            <div class="member-el-checkbox-row">
              <label class="member-el-check">
                <input data-emp-el-record-calls type="checkbox" ${s.record_calls ? "checked" : ""} />
                <span>Record call audio</span>
              </label>
              <label class="member-el-check">
                <input data-emp-el-recording-disclosure type="checkbox" ${s.recording_disclosure_enabled !== false ? "checked" : ""} ${s.record_calls ? "" : "disabled"} />
                <span>Ensure recording disclosure in greeting</span>
              </label>
            </div>
            <label>Recording disclosure text (spoken when recording is ON)
              <input data-emp-el-recording-disclosure-text type="text" value="${escapeHtml(s.recording_disclosure_text || "This call may be recorded for quality and support tracking.")}" placeholder="This call may be recorded for quality and support tracking." autocomplete="off" ${s.record_calls && s.recording_disclosure_enabled !== false ? "" : "disabled"} />
            </label>
            <p class="meta" data-member-el-privacy-hint>${
              s.record_calls
                ? s.recording_disclosure_enabled !== false
                  ? "Recording is ON for this member. Pushing to ElevenLabs enables audio recording and guarantees the disclosure is included in the opening greeting."
                  : "Recording is ON for this member with auto-disclosure disabled — verify your opening greeting manually discloses call recording."
                : "Recording is OFF for this member. Pushing to ElevenLabs disables call audio recording (PII minimized)."
            }</p>
          </div>

          <p class="meta" data-member-el-settings-status aria-live="polite">Configure voice agent settings and save locally, or sync with ElevenLabs.</p>
          <div class="form-actions">
            <button type="button" class="ghost small" data-member-elevenlabs-pull>Pull from ElevenLabs</button>
            <button type="button" class="ghost small" data-member-elevenlabs-push>Push to ElevenLabs</button>
            <button type="button" class="primary small" data-member-elevenlabs-save-settings>Save Settings</button>
          </div>
        </div>
      </div>

      <div class="member-app-tabpanel" role="tabpanel" data-member-el-panel="history" ${activeTab === "history" ? "" : "hidden"}>
        <div class="skill-perm-block member-elevenlabs-history" data-member-elevenlabs-history>
          <div class="member-el-history-head">
            <div>
              <span class="skill-perm-title" style="margin: 0;">Call History</span>
              <span class="meta mono" style="margin-left: 0.45rem;">${cfg.agent_id ? escapeHtml(cfg.agent_id) : "All account agents"}</span>
            </div>
            <div class="member-el-history-actions">
              <a class="ghost small" href="https://elevenlabs.io/app/agents/history" target="_blank" rel="noreferrer">Open in ElevenLabs</a>
            </div>
          </div>
          <div data-member-el-history-body>${renderElevenLabsCallHistoryBody(cfg)}</div>
        </div>
      </div>
    </div>`;
}

function elCallStatusBadgeClass(status, callSuccessful) {
  const s = String(status || "").toLowerCase();
  if (s === "failed" || String(callSuccessful || "").toLowerCase() === "failure") return "failed";
  if (s === "done" || s === "completed") return "running";
  return "pending";
}

function renderElevenLabsCallDetailHtml(convId, opts = {}) {
  const store = opts.store || elevenLabsCallHistory;
  if (store.detailLoading[convId]) {
    return `<p class="meta" style="margin: 0.4rem 0;">Loading transcript, diagnostics, and audio status…</p>`;
  }
  if (store.detailError[convId]) {
    return `<p class="meta" style="color: #b42318; margin: 0.4rem 0;">${escapeHtml(store.detailError[convId])}</p>`;
  }
  const d = store.details[convId];
  if (!d) {
    return `<p class="meta" style="margin: 0.4rem 0;">Loading call details…</p>`;
  }
  const hasFailure =
    String(d.status || "").toLowerCase() === "failed" ||
    String(d.call_successful || "").toLowerCase() === "failure" ||
    Boolean(d.error_reason || d.error_code);
  const errorLines = [
    d.error_code || d.error_type
      ? `Error ${[d.error_code, d.error_type].filter(Boolean).join(" · ")}`
      : null,
    d.error_reason || null,
    d.termination_reason && d.termination_reason !== d.error_reason
      ? `Termination: ${d.termination_reason}`
      : null,
  ].filter(Boolean);

  const audioUrl =
    opts.audioUrl ||
    `/api/team/${encodeURIComponent(ctx.getTeamId() || "1")}/members/${encodeURIComponent(currentMemberId || "")}/apps/elevenlabs/conversations/${encodeURIComponent(convId)}/audio`;

  const turns = Array.isArray(d.transcript) ? d.transcript : [];
  const transcriptHtml = turns.length
    ? `<div class="member-el-transcript">
        ${turns
          .map((t) => {
            const roleLabel = t.role === "user" ? "Caller" : t.role === "agent" ? "Agent" : t.role;
            const roleCls = t.role === "user" ? "is-caller" : "is-agent";
            const tools = Array.isArray(t.tool_calls) && t.tool_calls.length
              ? `<span class="member-el-tool-pills">${t.tool_calls
                  .map((name) => `<span class="member-el-tool-pill">${escapeHtml(name)}</span>`)
                  .join("")}</span>`
              : "";
            const msg = String(t.message || "").trim();
            if (!msg && !tools) return "";
            return `<div class="member-el-turn ${roleCls}">
              <div class="member-el-turn-meta">
                <span class="member-el-turn-role">${escapeHtml(roleLabel)}</span>
                <span class="mono">${escapeHtml(formatCallClockOffset(t.time_in_call_secs))}</span>
                ${tools}
              </div>
              ${msg ? `<div class="member-el-turn-text">${escapeHtml(msg)}</div>` : ""}
            </div>`;
          })
          .filter(Boolean)
          .join("")}
      </div>`
    : `<p class="meta" style="margin: 0.35rem 0;">No transcript turns captured for this call.</p>`;

  const metaBits = [
    `ID: ${d.conversation_id}`,
    d.call_sid ? `Twilio SID: ${d.call_sid}` : null,
    d.agent_phone_number ? `Agent line: ${d.agent_phone_number}` : null,
    d.user_phone_number ? `External: ${d.user_phone_number}` : null,
  ].filter(Boolean);

  return `
    ${
      hasFailure && errorLines.length
        ? `<div class="member-el-call-alert" role="alert">
            <strong>Call diagnostic</strong>
            <div>${errorLines.map((l) => escapeHtml(l)).join("<br />")}</div>
          </div>`
        : ""
    }
    ${
      d.summary
        ? `<div class="member-el-call-summary">
            <div class="member-el-section-label" style="margin-bottom: 0.25rem;">Summary</div>
            <p style="margin: 0;">${escapeHtml(d.summary)}</p>
          </div>`
        : ""
    }
    <div class="member-el-call-audio">
      <div class="member-el-section-label" style="margin-bottom: 0.3rem;">Call Audio</div>
      ${
        d.has_audio
          ? `<audio controls preload="metadata" src="${escapeHtml(audioUrl)}" style="width: 100%; height: 34px;"></audio>`
          : `<p class="meta" style="margin: 0;">No audio recording stored for this call.</p>`
      }
    </div>
    <div>
      <div class="member-el-section-label" style="margin-bottom: 0.35rem;">Transcript (${turns.filter((t) => (t.message || "").trim() || t.tool_calls?.length).length} turns)</div>
      ${transcriptHtml}
    </div>
    <p class="meta mono" style="margin: 0.5rem 0 0; font-size: 0.74rem; overflow-wrap: anywhere;">${escapeHtml(metaBits.join(" · "))}</p>
  `;
}

function renderElevenLabsCallHistoryBody(cfg) {
  if (!cfg?.apiKeyConfigured) {
    return `<p class="meta">Configure <span class="mono">ELEVENLABS_API_KEY</span> in Team Settings → Apps → ElevenLabs to inspect call history.</p>`;
  }
  if (elevenLabsCallHistory.loading && !elevenLabsCallHistory.loaded) {
    return `<p class="meta">Loading recent calls from ElevenLabs…</p>`;
  }
  if (elevenLabsCallHistory.error) {
    return `<p class="meta" style="color: #b42318;">${escapeHtml(elevenLabsCallHistory.error)}</p>`;
  }
  if (!elevenLabsCallHistory.loaded) {
    return `<p class="meta">Loading recent calls for this voice agent…</p>`;
  }
  const items = elevenLabsCallHistory.items || [];
  if (!items.length) {
    return `<p class="meta">No calls recorded yet for this voice agent.</p>`;
  }

  const failedCount = items.filter((c) => String(c.status || "").toLowerCase() === "failed").length;
  const doneCount = items.filter((c) => ["done", "completed"].includes(String(c.status || "").toLowerCase())).length;
  const totalSecs = items.reduce((sum, c) => sum + (Number(c.call_duration_secs) || 0), 0);

  const rowsHtml = items
    .map((c) => {
      const expanded = elevenLabsCallHistory.expandedId === c.conversation_id;
      const badgeCls = elCallStatusBadgeClass(c.status, c.call_successful);
      const dirLabel = c.direction ? c.direction.charAt(0).toUpperCase() + c.direction.slice(1) : "Voice";
      const title = c.call_summary_title || `${dirLabel} call`;
      const meta = [
        c.user_phone_number || null,
        formatCallTimestamp(c.start_time_unix_secs) || null,
        formatCallSecs(c.call_duration_secs),
        c.message_count ? `${c.message_count} msgs` : null,
      ].filter(Boolean);
      return `
        <div class="member-el-call-item ${expanded ? "is-expanded" : ""}" data-el-call-item="${escapeHtml(c.conversation_id)}">
          <button type="button" class="member-el-call-row" data-el-call-toggle="${escapeHtml(c.conversation_id)}" aria-expanded="${expanded ? "true" : "false"}">
            <div class="member-el-call-main">
              <div class="member-el-call-top">
                <span class="badge ${badgeCls}">${escapeHtml(c.status)}</span>
                <span class="member-el-dir-pill">${escapeHtml(dirLabel)}</span>
                <span class="member-el-call-title">${escapeHtml(title)}</span>
              </div>
              <div class="member-el-call-meta">${escapeHtml(meta.join(" · "))}</div>
              ${
                c.termination_reason
                  ? `<div class="member-el-call-err-preview">${escapeHtml(c.termination_reason)}</div>`
                  : ""
              }
            </div>
            <span class="member-el-call-caret" aria-hidden="true">${expanded ? "▾" : "▸"}</span>
          </button>
          ${
            expanded
              ? `<div class="member-el-call-detail" data-el-call-detail="${escapeHtml(c.conversation_id)}">${renderElevenLabsCallDetailHtml(c.conversation_id)}</div>`
              : ""
          }
        </div>
      `;
    })
    .join("");

  return `
    <div class="member-el-history-stats">
      <span><strong>${items.length}</strong> recent call${items.length === 1 ? "" : "s"}</span>
      <span><strong>${doneCount}</strong> completed</span>
      <span class="${failedCount ? "is-danger" : ""}"><strong>${failedCount}</strong> failed</span>
      <span><strong>${escapeHtml(formatCallSecs(totalSecs))}</strong> total duration</span>
    </div>
    <div class="member-el-call-list">${rowsHtml}</div>
  `;
}

function rerenderElevenLabsHistoryDom() {
  const body = document.querySelector("[data-member-el-history-body]");
  if (body) {
    body.innerHTML = renderElevenLabsCallHistoryBody(memberElevenLabsConfig);
  }
}

async function loadElevenLabsCallHistory(force = false) {
  if (!currentMemberId || !memberElevenLabsConfig?.apiKeyConfigured) return;
  const agentId = String(
    document.querySelector("[data-emp-elevenlabs-agent]")?.value ||
      memberElevenLabsConfig.agent_id ||
      "",
  ).trim();
  if (
    !force &&
    elevenLabsCallHistory.loaded &&
    elevenLabsCallHistory.memberId === currentMemberId &&
    elevenLabsCallHistory.agentId === agentId
  ) {
    rerenderElevenLabsHistoryDom();
    return;
  }
  elevenLabsCallHistory = {
    ...elevenLabsCallHistory,
    memberId: currentMemberId,
    agentId,
    loading: true,
    error: "",
    ...(force ? { details: {}, detailError: {}, detailLoading: {} } : {}),
  };
  rerenderElevenLabsHistoryDom();
  try {
    const qs = new URLSearchParams({ limit: "25" });
    if (agentId) qs.set("agent_id", agentId);
    const data = await ctx.api(
      `/api/members/${encodeURIComponent(currentMemberId)}/apps/elevenlabs/conversations?${qs.toString()}`,
    );
    elevenLabsCallHistory.items = Array.isArray(data.conversations) ? data.conversations : [];
    elevenLabsCallHistory.loaded = true;
    elevenLabsCallHistory.error = "";
  } catch (err) {
    elevenLabsCallHistory.error = err.message || "Could not load ElevenLabs call history.";
  } finally {
    elevenLabsCallHistory.loading = false;
    rerenderElevenLabsHistoryDom();
  }
}

async function loadElevenLabsCallDetail(convId) {
  if (!currentMemberId || !convId) return;
  if (elevenLabsCallHistory.details[convId] || elevenLabsCallHistory.detailLoading[convId]) {
    rerenderElevenLabsHistoryDom();
    return;
  }
  elevenLabsCallHistory.detailLoading[convId] = true;
  delete elevenLabsCallHistory.detailError[convId];
  rerenderElevenLabsHistoryDom();
  try {
    const data = await ctx.api(
      `/api/members/${encodeURIComponent(currentMemberId)}/apps/elevenlabs/conversations/${encodeURIComponent(convId)}`,
    );
    elevenLabsCallHistory.details[convId] = data.conversation;
  } catch (err) {
    elevenLabsCallHistory.detailError[convId] = err.message || "Could not load call details.";
  } finally {
    elevenLabsCallHistory.detailLoading[convId] = false;
    rerenderElevenLabsHistoryDom();
  }
}

let elevenLabsCatalog = {
  teamId: null,
  loaded: false,
  loading: false,
  error: "",
  voices: [],
  agents: [],
  phone_numbers: [],
};
let elevenLabsPreviewAudio = null;
let elevenLabsPreviewVoiceId = null;

function stopElevenLabsVoicePreview() {
  if (elevenLabsPreviewAudio) {
    try {
      elevenLabsPreviewAudio.pause();
      elevenLabsPreviewAudio.currentTime = 0;
    } catch {
      // ignore audio stop errors
    }
    elevenLabsPreviewAudio = null;
  }
  elevenLabsPreviewVoiceId = null;
  for (const btn of document.querySelectorAll("[data-member-el-voice-preview]")) {
    btn.textContent = "▶ Preview";
    btn.classList.remove("is-playing");
  }
}

function findElevenLabsVoice(voiceId) {
  const id = String(voiceId || "").trim();
  if (!id) return null;
  return (elevenLabsCatalog.voices || []).find((v) => v.voice_id === id) || null;
}

function renderElevenLabsVoiceOptions(selectedVoiceId) {
  const selected = String(selectedVoiceId || "").trim();
  const voices = elevenLabsCatalog.voices || [];
  const options = [
    `<option value="">— ${voices.length ? "Select an ElevenLabs voice" : "Use agent's default voice"} —</option>`,
  ];
  const groups = new Map();
  const groupLabel = (cat) => {
    const c = String(cat || "").toLowerCase();
    if (c === "cloned" || c === "professional" || c === "generated") return "My Voices (Custom / Cloned)";
    if (c === "premade") return "Premade Voices";
    return "Other Voices";
  };
  const order = ["My Voices (Custom / Cloned)", "Premade Voices", "Other Voices"];
  for (const v of voices) {
    const g = groupLabel(v.category);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(v);
  }
  let matched = false;
  for (const g of order) {
    const list = groups.get(g);
    if (!list?.length) continue;
    const items = list
      .map((v) => {
        if (v.voice_id === selected) matched = true;
        return `<option value="${escapeHtml(v.voice_id)}"${v.voice_id === selected ? " selected" : ""}>${escapeHtml(v.label || v.name)}</option>`;
      })
      .join("");
    options.push(`<optgroup label="${escapeHtml(g)}">${items}</optgroup>`);
  }
  if (selected && !matched) {
    options.push(
      `<option value="${escapeHtml(selected)}" selected>Custom Voice (${escapeHtml(selected)})</option>`,
    );
  }
  return options.join("");
}

function renderElevenLabsAgentOptions(selectedAgentId) {
  const selected = String(selectedAgentId || "").trim();
  const agents = elevenLabsCatalog.agents || [];
  const options = [
    `<option value="">— ${agents.length ? "Pick from your ElevenLabs agents" : "Enter Voice Agent ID below"} —</option>`,
  ];
  let matched = false;
  for (const a of agents) {
    const id = String(a.id || a.value || "");
    if (!id) continue;
    if (id === selected) matched = true;
    options.push(
      `<option value="${escapeHtml(id)}"${id === selected ? " selected" : ""}>${escapeHtml(a.label || a.name || id)}</option>`,
    );
  }
  if (selected && !matched) {
    options.push(`<option value="${escapeHtml(selected)}" selected>${escapeHtml(selected)}</option>`);
  }
  return options.join("");
}

function renderElevenLabsPhoneOptions(selectedPhoneId) {
  const selected = String(selectedPhoneId || "").trim();
  const phones = elevenLabsCatalog.phone_numbers || [];
  const options = [
    `<option value="">— ${phones.length ? "Pick from linked ElevenLabs numbers" : "Enter Phone Number ID below"} —</option>`,
  ];
  let matched = false;
  for (const p of phones) {
    const id = String(p.phone_number_id || "");
    if (!id) continue;
    if (id === selected) matched = true;
    const text = [p.phone_number, p.label && p.label !== p.phone_number ? p.label : null, `(${id})`]
      .filter(Boolean)
      .join(" · ");
    options.push(
      `<option value="${escapeHtml(id)}"${id === selected ? " selected" : ""}>${escapeHtml(text)}</option>`,
    );
  }
  if (selected && !matched) {
    options.push(`<option value="${escapeHtml(selected)}" selected>${escapeHtml(selected)}</option>`);
  }
  return options.join("");
}

function updateElevenLabsVoicePreviewUi(root) {
  if (!root) return;
  const select = root.querySelector("[data-emp-el-voice-select]");
  const input = root.querySelector("[data-emp-elevenlabs-voice]");
  const voiceId = String(select?.value || input?.value || "").trim();
  const voice = findElevenLabsVoice(voiceId);
  const previewBtn = root.querySelector("[data-member-el-voice-preview]");
  if (previewBtn) {
    const playingThis = Boolean(elevenLabsPreviewAudio && elevenLabsPreviewVoiceId === voiceId);
    previewBtn.disabled = !voice?.preview_url;
    previewBtn.textContent = playingThis ? "■ Stop" : "▶ Preview";
    previewBtn.classList.toggle("is-playing", playingThis);
    previewBtn.title = voice?.preview_url
      ? `Play sample for ${voice.name}`
      : elevenLabsCatalog.voices.length
        ? "Select a voice with an audio sample to preview"
        : "Load voices from ElevenLabs to preview audio samples";
  }
  const metaEl = root.querySelector("[data-member-el-voice-meta]");
  if (metaEl) {
    if (voice) {
      metaEl.textContent = [
        `ID: ${voice.voice_id}`,
        voice.category ? voice.category : null,
        voice.description ? voice.description : null,
      ]
        .filter(Boolean)
        .join(" · ");
    } else if (voiceId) {
      metaEl.textContent = `Custom Voice ID: ${voiceId}`;
    } else if (elevenLabsCatalog.loading) {
      metaEl.textContent = "Loading voices from ElevenLabs…";
    } else if (elevenLabsCatalog.error) {
      metaEl.textContent = `Could not load ElevenLabs voices: ${elevenLabsCatalog.error}`;
    } else if (!memberElevenLabsConfig?.apiKeyConfigured) {
      metaEl.textContent =
        "Add ELEVENLABS_API_KEY in Team Settings → Apps → ElevenLabs to browse & preview voices, or paste a Voice ID on the Configuration tab.";
    } else if (elevenLabsCatalog.loaded) {
      metaEl.textContent = elevenLabsCatalog.voices.length
        ? `${elevenLabsCatalog.voices.length} voices available from your ElevenLabs account.`
        : "No voices returned for this ElevenLabs account.";
    } else {
      metaEl.textContent = "Click Load from ElevenLabs to browse and preview voices from your account.";
    }
  }
}

function syncElevenLabsCatalogPickers(root) {
  if (!root) return;
  const agentInput = root.querySelector("[data-emp-elevenlabs-agent]");
  const phoneInput = root.querySelector("[data-emp-elevenlabs-phone-id]");
  const voiceInput = root.querySelector("[data-emp-elevenlabs-voice]");
  const agentSelect = root.querySelector("[data-emp-el-agent-select]");
  const phoneSelect = root.querySelector("[data-emp-el-phone-select]");
  const voiceSelect = root.querySelector("[data-emp-el-voice-select]");

  if (agentSelect) {
    const val = String(agentInput?.value || agentSelect.value || "").trim();
    agentSelect.innerHTML = renderElevenLabsAgentOptions(val);
  }
  if (phoneSelect) {
    const val = String(phoneInput?.value || phoneSelect.value || "").trim();
    phoneSelect.innerHTML = renderElevenLabsPhoneOptions(val);
  }
  if (voiceSelect) {
    const val = String(voiceInput?.value || voiceSelect.value || "").trim();
    voiceSelect.innerHTML = renderElevenLabsVoiceOptions(val);
  }
  updateElevenLabsVoicePreviewUi(root);
}

async function loadElevenLabsCatalog(force = false) {
  const teamKey = ctx.getTeamId() || "default";
  if (elevenLabsCatalog.loading) return elevenLabsCatalog;
  if (!force && elevenLabsCatalog.loaded && elevenLabsCatalog.teamId === teamKey) {
    syncElevenLabsCatalogPickers(document.querySelector("[data-member-elevenlabs-root]"));
    return elevenLabsCatalog;
  }
  elevenLabsCatalog = {
    ...elevenLabsCatalog,
    teamId: teamKey,
    loading: true,
    error: "",
  };
  syncElevenLabsCatalogPickers(document.querySelector("[data-member-elevenlabs-root]"));
  try {
    const [voicesRes, agentsRes] = await Promise.all([
      ctx.api("/api/elevenlabs/voices").catch((err) => ({
        voices: [],
        error: err instanceof Error ? err.message : String(err),
      })),
      ctx.api("/api/elevenlabs/agents").catch((err) => ({
        agents: [],
        phone_numbers: [],
        error: err instanceof Error ? err.message : String(err),
      })),
    ]);
    elevenLabsCatalog = {
      teamId: teamKey,
      loaded: true,
      loading: false,
      error: voicesRes.error || agentsRes.error || "",
      voices: Array.isArray(voicesRes.voices) ? voicesRes.voices : [],
      agents: Array.isArray(agentsRes.agents) ? agentsRes.agents : [],
      phone_numbers: Array.isArray(agentsRes.phone_numbers) ? agentsRes.phone_numbers : [],
    };
  } catch (err) {
    elevenLabsCatalog = {
      teamId: teamKey,
      loaded: true,
      loading: false,
      error: err instanceof Error ? err.message : String(err),
      voices: [],
      agents: [],
      phone_numbers: [],
    };
  }
  syncElevenLabsCatalogPickers(document.querySelector("[data-member-elevenlabs-root]"));
  return elevenLabsCatalog;
}

function syncElevenLabsPrivacyControls(root) {
  if (!root) return;
  const recordEl = root.querySelector("[data-emp-el-record-calls]");
  const disclosureEl = root.querySelector("[data-emp-el-recording-disclosure]");
  const textEl = root.querySelector("[data-emp-el-recording-disclosure-text]");
  const hintEl = root.querySelector("[data-member-el-privacy-hint]");
  const recordOn = Boolean(recordEl?.checked);
  const disclosureOn = Boolean(disclosureEl?.checked);
  if (disclosureEl) disclosureEl.disabled = !recordOn;
  if (textEl) textEl.disabled = !(recordOn && disclosureOn);
  if (hintEl) {
    hintEl.textContent = recordOn
      ? disclosureOn
        ? "Recording is ON for this member. Pushing to ElevenLabs enables audio recording and guarantees the disclosure is included in the opening greeting."
        : "Recording is ON for this member with auto-disclosure disabled — verify your opening greeting manually discloses call recording."
      : "Recording is OFF for this member. Pushing to ElevenLabs disables call audio recording (PII minimized).";
  }
}

function readMemberElevenLabsSettingsFromPanel(panel) {
  return {
    first_message: String(panel?.querySelector("[data-emp-el-first-message]")?.value || "").trim(),
    system_prompt: String(panel?.querySelector("[data-emp-el-system-prompt]")?.value || "").trim(),
    language: String(panel?.querySelector("[data-emp-el-language]")?.value || "en").trim(),
    llm: String(panel?.querySelector("[data-emp-el-llm]")?.value || "gpt-4o-mini").trim(),
    temperature: Number(panel?.querySelector("[data-emp-el-temperature]")?.value ?? 0.5),
    max_tokens: Number(panel?.querySelector("[data-emp-el-max-tokens]")?.value ?? -1),
    tts_model_id: String(panel?.querySelector("[data-emp-el-tts-model]")?.value || "eleven_turbo_v2").trim(),
    stability: Number(panel?.querySelector("[data-emp-el-stability]")?.value ?? 0.5),
    similarity_boost: Number(panel?.querySelector("[data-emp-el-similarity]")?.value ?? 0.8),
    speed: Number(panel?.querySelector("[data-emp-el-speed]")?.value ?? 1.0),
    turn_timeout: Number(panel?.querySelector("[data-emp-el-turn-timeout]")?.value ?? 7),
    max_duration_seconds: Number(panel?.querySelector("[data-emp-el-max-duration]")?.value ?? 600),
    interruptions_enabled: Boolean(panel?.querySelector("[data-emp-el-interruptions]")?.checked),
    end_call_enabled: Boolean(panel?.querySelector("[data-emp-el-end-call]")?.checked),
    record_calls: Boolean(panel?.querySelector("[data-emp-el-record-calls]")?.checked),
    recording_disclosure_enabled: Boolean(
      panel?.querySelector("[data-emp-el-recording-disclosure]")?.checked,
    ),
    recording_disclosure_text: String(
      panel?.querySelector("[data-emp-el-recording-disclosure-text]")?.value ||
        "This call may be recorded for quality and support tracking.",
    ).trim(),
  };
}

function applyMemberElevenLabsSettingsToPanel(root, cfg) {
  if (!root || !cfg) return;
  const s = cfg.settings || {};
  const setVal = (sel, v) => {
    const el = root.querySelector(sel);
    if (!el || v === undefined || v === null) return;
    const str = String(v);
    if (el.tagName === "SELECT" && str && ![...el.options].some((o) => o.value === str)) {
      const opt = document.createElement("option");
      opt.value = str;
      opt.textContent = str;
      el.appendChild(opt);
    }
    el.value = str;
  };
  const setCheck = (sel, v) => {
    const el = root.querySelector(sel);
    if (el && typeof v === "boolean") el.checked = v;
  };
  setVal("[data-emp-elevenlabs-agent]", cfg.agent_id || "");
  setVal("[data-emp-elevenlabs-phone-id]", cfg.agent_phone_number_id || "");
  setVal("[data-emp-elevenlabs-voice]", cfg.voice_id || "");
  setVal("[data-emp-el-first-message]", s.first_message || "");
  setVal("[data-emp-el-system-prompt]", s.system_prompt || "");
  setVal("[data-emp-el-language]", s.language || "en");
  setVal("[data-emp-el-llm]", s.llm || "gpt-4o-mini");
  setVal("[data-emp-el-temperature]", s.temperature ?? 0.5);
  setVal("[data-emp-el-max-tokens]", s.max_tokens ?? -1);
  setVal("[data-emp-el-tts-model]", s.tts_model_id || "eleven_turbo_v2");
  setVal("[data-emp-el-stability]", s.stability ?? 0.5);
  setVal("[data-emp-el-similarity]", s.similarity_boost ?? 0.8);
  setVal("[data-emp-el-speed]", s.speed ?? 1.0);
  setVal("[data-emp-el-turn-timeout]", s.turn_timeout ?? 7);
  setVal("[data-emp-el-max-duration]", s.max_duration_seconds ?? 600);
  setCheck("[data-emp-el-interruptions]", s.interruptions_enabled !== false);
  setCheck("[data-emp-el-end-call]", s.end_call_enabled !== false);
  setCheck("[data-emp-el-record-calls]", Boolean(s.record_calls));
  setCheck("[data-emp-el-recording-disclosure]", s.recording_disclosure_enabled !== false);
  setVal(
    "[data-emp-el-recording-disclosure-text]",
    s.recording_disclosure_text || "This call may be recorded for quality and support tracking.",
  );
  syncElevenLabsPrivacyControls(root);
  const badge = root.querySelector("[data-member-elevenlabs-badge]");
  if (badge) {
    badge.textContent = cfg.configured ? "configured" : "missing";
    badge.className = `badge ${cfg.configured ? "running" : "pending"}`;
  }
  const agentLabel = root.querySelector("[data-member-el-agent-label]");
  if (agentLabel) {
    agentLabel.textContent = cfg.agent_id || "No agent ID yet";
  }
  syncElevenLabsCatalogPickers(root);
}

function mountElevenLabsWorkspace(container, hostCtx) {
  ctx = hostCtx;
  mountEl = container;
  isMounted = true;
  const ac = new AbortController();
  const { signal } = ac;

  container.addEventListener("click", (e) => {
      const memberLink = e.target.closest?.("[data-ws-el-open-member]");
  if (memberLink) {
    e.stopPropagation();
    const memberId = memberLink.getAttribute("data-ws-el-open-member");
    if (memberId) ctx.navigate(ctx.workspaceHashFor(`/members/${encodeURIComponent(memberId)}`));
    return;
  }

  const configMemberBtn = e.target.closest?.("[data-ws-el-config-member]");
  if (configMemberBtn) {
    e.stopPropagation();
    const memberId = configMemberBtn.getAttribute("data-ws-el-config-member");
    if (memberId) ctx.navigate(ctx.workspaceHashFor(`/members/${encodeURIComponent(memberId)}/apps`));
    return;
  }

  if (e.target.closest?.("#ws-el-dialer-toggle")) {
    workspaceElevenLabsState.dialer.open = !workspaceElevenLabsState.dialer.open;
    renderWorkspaceElevenLabsApp();
    if (workspaceElevenLabsState.dialer.open) {
      document.getElementById("ws-el-dialer-to")?.focus();
    }
    return;
  }

  if (e.target.closest?.("#ws-el-dialer-close")) {
    workspaceElevenLabsState.dialer.open = false;
    renderWorkspaceElevenLabsApp();
    return;
  }

  const tabBtn = e.target.closest?.("[data-ws-el-tab]");
  if (tabBtn) {
    const nextTab = tabBtn.getAttribute("data-ws-el-tab");
    if (nextTab && workspaceElevenLabsState.tab !== nextTab) {
      workspaceElevenLabsState.tab = nextTab;
      renderWorkspaceElevenLabsApp();
    }
    return;
  }

  const filterAgentBtn = e.target.closest?.("[data-ws-el-filter-agent]");
  if (filterAgentBtn) {
    const agentId = filterAgentBtn.getAttribute("data-ws-el-filter-agent") || "";
    workspaceElevenLabsState.filters.agentId = agentId;
    workspaceElevenLabsState.tab = "calls";
    renderWorkspaceElevenLabsApp();
    return;
  }

  if (e.target.closest?.("[data-ws-el-quick-reset]")) {
    workspaceElevenLabsState.filters.status = "";
    workspaceElevenLabsState.filters.direction = "";
    renderWorkspaceElevenLabsApp();
    return;
  }

  const quickStatusBtn = e.target.closest?.("[data-ws-el-quick-status]");
  if (quickStatusBtn) {
    workspaceElevenLabsState.filters.status = quickStatusBtn.getAttribute("data-ws-el-quick-status") || "";
    workspaceElevenLabsState.tab = "calls";
    renderWorkspaceElevenLabsApp();
    return;
  }

  const quickDirBtn = e.target.closest?.("[data-ws-el-quick-dir]");
  if (quickDirBtn) {
    workspaceElevenLabsState.filters.direction = quickDirBtn.getAttribute("data-ws-el-quick-dir") || "";
    workspaceElevenLabsState.tab = "calls";
    renderWorkspaceElevenLabsApp();
    return;
  }

  if (e.target.closest?.("#ws-el-filter-clear")) {
    workspaceElevenLabsState.filters = { search: "", agentId: "", status: "", direction: "" };
    renderWorkspaceElevenLabsApp();
    return;
  }

  const selectBtn = e.target.closest?.("[data-ws-el-select-call]");
  if (selectBtn) {
    const convId = selectBtn.getAttribute("data-ws-el-select-call");
    if (!convId) return;
    if (workspaceElevenLabsState.selectedId !== convId) {
      workspaceElevenLabsState.selectedId = convId;
      updateWorkspaceElevenLabsCallsRegion();
      loadWorkspaceElevenLabsCallDetail(convId);
    }
    return;
  }

  const detailTabBtn = e.target.closest?.("[data-ws-el-detail-tab]");
  if (detailTabBtn) {
    const nextTab = detailTabBtn.getAttribute("data-ws-el-detail-tab") === "webhook" ? "webhook" : "transcript";
    if (workspaceElevenLabsState.detailTab !== nextTab) {
      workspaceElevenLabsState.detailTab = nextTab;
      const inspectorEl = document.getElementById("ws-el-inspector");
      if (inspectorEl) {
        inspectorEl.innerHTML = renderWorkspaceElevenLabsInspectorHtml(workspaceElevenLabsFilteredCalls());
        const audio = document.getElementById("ws-el-inspector-audio");
        if (audio) audio.playbackRate = workspaceElevenLabsState.playbackRate || 1;
      }
    }
    return;
  }

  const retryBtn = e.target.closest?.("[data-ws-el-retry-detail]");
  if (retryBtn) {
    const convId = retryBtn.getAttribute("data-ws-el-retry-detail");
    if (convId) loadWorkspaceElevenLabsCallDetail(convId, { force: true });
    return;
  }

  const speedBtn = e.target.closest?.("[data-ws-el-speed]");
  if (speedBtn) {
    const rate = Number(speedBtn.getAttribute("data-ws-el-speed"));
    if (Number.isFinite(rate) && rate > 0) {
      workspaceElevenLabsState.playbackRate = rate;
      const audio = document.getElementById("ws-el-inspector-audio");
      if (audio) audio.playbackRate = rate;
      mountEl
        .querySelectorAll("[data-ws-el-speed]")
        .forEach((b) => b.classList.toggle("is-active", Number(b.getAttribute("data-ws-el-speed")) === rate));
    }
    return;
  }

  const seekBtn = e.target.closest?.("[data-ws-el-seek]");
  if (seekBtn) {
    const secs = Number(seekBtn.getAttribute("data-ws-el-seek"));
    const audio = document.getElementById("ws-el-inspector-audio");
    if (audio && Number.isFinite(secs) && secs >= 0) {
      const jump = () => {
        try {
          audio.currentTime = secs;
          audio.playbackRate = workspaceElevenLabsState.playbackRate || 1;
          audio.play().catch(() => {});
        } catch {}
      };
      if (audio.readyState >= 1) {
        jump();
      } else {
        audio.addEventListener("loadedmetadata", jump, { once: true });
        audio.load();
      }
      audio.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    return;
  }

  const copyTranscriptBtn = e.target.closest?.("[data-ws-el-copy-transcript]");
  if (copyTranscriptBtn) {
    const convId = copyTranscriptBtn.getAttribute("data-ws-el-copy-transcript");
    const detail = convId ? workspaceElevenLabsState.details[convId] : null;
    const text = formatElTranscriptPlainText(detail);
    if (text) {
      ctx.copyText(text)
        .then(() => ctx.toast("Transcript copied to clipboard"))
        .catch(() => ctx.toast("Could not copy transcript", true));
    }
    return;
  }

  const copyIdBtn = e.target.closest?.("[data-ws-el-copy-id]");
  if (copyIdBtn) {
    const convId = copyIdBtn.getAttribute("data-ws-el-copy-id");
    if (convId) {
      ctx.copyText(convId)
        .then(() => ctx.toast("Conversation ID copied"))
        .catch(() => ctx.toast("Could not copy ID", true));
    }
    return;
  }

  }, { signal });

  container.addEventListener("input", (e) => {
    if (e.target?.id === "ws-el-search") {
      workspaceElevenLabsState.filters.search = e.target.value || "";
      const clearBtn = document.getElementById("ws-el-filter-clear");
      if (clearBtn) {
        const f = workspaceElevenLabsState.filters;
        clearBtn.disabled = !(f.search || f.agentId || f.status || f.direction);
      }
      updateWorkspaceElevenLabsCallsRegion();
    }
  }, { signal });

  container.addEventListener("change", (e) => {
    if (e.target?.id === "ws-el-filter-agent") {
      workspaceElevenLabsState.filters.agentId = e.target.value || "";
      renderWorkspaceElevenLabsApp();
    }
  }, { signal });

  container.addEventListener("submit", (e) => {
    if (e.target?.id === "ws-el-dialer-form") {
      e.preventDefault();
      submitWorkspaceElevenLabsOutboundCall();
    }
  }, { signal });

  loadWorkspaceElevenLabsApp();

  return {
    unmount() {
      isMounted = false;
      mountEl = null;
      ac.abort();
    },
  };
}

function mountWorkflowWebhook(container, { workflow, steps, teamId, signal, ctx: hostCtx }) {
  ctx = hostCtx;
  const ownerEmp = (workflow?.members || [])[0] || hostCtx.getActiveMemberId?.() || "";
  if (!ownerEmp) return false;
  const baseWebhookUrl = `${location.origin}/api/webhooks/team/${encodeURIComponent(teamId)}/members/${encodeURIComponent(ownerEmp)}/workflows/${encodeURIComponent(workflow.id)}`;
  const elStep = (steps || []).find((s) => String(s?.type || "").startsWith("elevenlabs.") && s?.config?.agent_id);
  const pinnedAgentId = String(elStep?.config?.agent_id || "").trim();
  const elWebhookUrl =
    pinnedAgentId && !pinnedAgentId.includes("{{")
      ? `${baseWebhookUrl}?agent_id=${encodeURIComponent(pinnedAgentId)}`
      : baseWebhookUrl;

  container.innerHTML = `
    <div id="wf-webhook-el-box" style="margin-top: 0.75rem; padding-top: 0.75rem; border-top: 1px solid rgba(15, 23, 42, 0.08);">
      <div style="display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap;">
        <strong style="font-size: 0.82rem;">ElevenLabs Post-Call Webhook</strong>
        <span id="wf-webhook-el-secret-status" class="meta" style="font-size: 0.76rem;">Checking signing secret…</span>
      </div>
      <p class="meta" style="margin: 0.25rem 0 0.45rem; font-size: 0.78rem;">
        Paste this public HTTPS URL into <strong>ElevenLabs → Agents → Settings → Webhooks</strong> (Post-call transcription). Requests are verified via <code>ElevenLabs-Signature</code> HMAC-SHA256, return <code>200 OK</code> immediately, and run asynchronously.
      </p>
      <code id="wf-webhook-el-url" class="wf-webhook-url">${escapeHtml(elWebhookUrl)}</code>
      <div class="wf-webhook-actions" style="margin-top: 0.4rem;">
        <button type="button" class="ghost wf-add-input-btn" id="wf-webhook-el-copy-url">Copy ElevenLabs URL</button>
      </div>
      <div style="display: flex; gap: 0.45rem; align-items: center; margin-top: 0.55rem; flex-wrap: wrap;">
        <input id="wf-webhook-el-secret-input" type="password" placeholder="Paste ElevenLabs signing secret (wsec_…)" autocomplete="off" style="flex: 1; min-width: 240px;" />
        <button type="button" class="ghost wf-add-input-btn" id="wf-webhook-el-secret-save">Save secret</button>
        <button type="button" class="ghost wf-add-input-btn hidden" id="wf-webhook-el-secret-clear">Clear</button>
      </div>
    </div>
  `;

  async function refreshSecretStatus() {
    const statusEl = container.querySelector("#wf-webhook-el-secret-status");
    const clearBtn = container.querySelector("#wf-webhook-el-secret-clear");
    if (!statusEl) return;
    try {
      const data = await hostCtx.api("/api/team-settings/elevenlabs-webhook-secret");
      if (data.configured) {
        statusEl.textContent = `Signing secret active (${data.preview})`;
        clearBtn?.classList.remove("hidden");
      } else {
        statusEl.textContent = "No ElevenLabs signing secret saved yet";
        clearBtn?.classList.add("hidden");
      }
    } catch {
      statusEl.textContent = "Could not load signing secret status";
    }
  }

  container.querySelector("#wf-webhook-el-copy-url")?.addEventListener("click", () => {
    const url = container.querySelector("#wf-webhook-el-url")?.textContent?.trim();
    if (url) {
      hostCtx.copyText(url)
        .then(() => hostCtx.toast("Copied ElevenLabs webhook URL"))
        .catch(() => hostCtx.toast("Could not copy URL", true));
    }
  }, { signal });

  container.querySelector("#wf-webhook-el-secret-save")?.addEventListener("click", async () => {
    const input = container.querySelector("#wf-webhook-el-secret-input");
    const secret = input?.value?.trim() || "";
    if (!secret) {
      hostCtx.toast("Paste the ElevenLabs webhook signing secret (wsec_…) first.");
      input?.focus();
      return;
    }
    try {
      await hostCtx.api("/api/team-settings/elevenlabs-webhook-secret", {
        method: "PUT",
        body: JSON.stringify({ secret }),
      });
      if (input) input.value = "";
      hostCtx.toast("ElevenLabs webhook signing secret saved.");
      await refreshSecretStatus();
    } catch (err) {
      hostCtx.toast(err.message || "Could not save ElevenLabs signing secret.");
    }
  }, { signal });

  container.querySelector("#wf-webhook-el-secret-clear")?.addEventListener("click", async () => {
    try {
      await hostCtx.api("/api/team-settings/elevenlabs-webhook-secret", { method: "DELETE" });
      hostCtx.toast("ElevenLabs webhook signing secret cleared.");
      await refreshSecretStatus();
    } catch (err) {
      hostCtx.toast(err.message || "Could not clear ElevenLabs signing secret.");
    }
  }, { signal });

  void refreshSecretStatus();
  return true;
}

export default {
  id: "elevenlabs",

  teamSettings: {
    title: "ElevenLabs API key",
    introHtml: `<p class="meta">Shared team API key for ElevenLabs Conversational AI. Voice Agent IDs, linked Phone Number IDs (<span class="mono">phnum_…</span>), and default Voice IDs are configured per member under <strong>Member → Apps → ElevenLabs</strong> so different members can use different voice agents and phone numbers.</p>`,
    isConfigured: (secrets) => Boolean(secrets.ELEVENLABS_API_KEY),
    statusText: (secrets) =>
      secrets.ELEVENLABS_API_KEY
        ? "ElevenLabs API key saved. Configure each member's Voice Agent ID and Phone Number ID under Member → Apps → ElevenLabs."
        : "Add the team's ElevenLabs API key here, then assign each member its own Voice Agent ID and Phone Number ID under Member → Apps → ElevenLabs.",
    fields: [
      {
        key: "ELEVENLABS_API_KEY",
        label: "ELEVENLABS_API_KEY",
        type: "password",
        placeholder: "sk_…",
        configuredKey: "ELEVENLABS_API_KEY",
        trim: false,
      },
    ],
    validateEndpoint: "/api/team-settings/secrets/elevenlabs/validate",
    validateLabel: "Validate key",
    validatingMessage: "Checking with ElevenLabs…",
    formatValidation: (result) => {
      const who = [result.user, result.tier ? `tier ${result.tier}` : null].filter(Boolean).join(" · ");
      return who ? `Valid (${result.source}): ${who}` : `Valid (${result.source})`;
    },
    formatValidationToast: (result) => {
      const who = [result.user, result.tier ? `tier ${result.tier}` : null].filter(Boolean).join(" · ");
      return who ? `ElevenLabs key ok — ${who}` : "ElevenLabs key ok";
    },
    docsLink: { label: "Open ElevenLabs API keys", href: "https://elevenlabs.io/app/settings/api-keys" },
    saveLabel: "Save ElevenLabs",
    toastSaved: "ElevenLabs API key saved",
  },

  memberSettings: {
    wrapPermissions: true,
    async load(memberId, hostCtx) {
      ctx = hostCtx;
      currentMemberId = memberId;
      const data = await hostCtx.api(`/api/members/${encodeURIComponent(memberId)}/apps/elevenlabs`);
      memberElevenLabsConfig = data;
      return data;
    },
    render(data, { toolChecks, procedureChecks, ctx: hostCtx }) {
      ctx = hostCtx;
      memberElevenLabsConfig = data;
      return memberElevenLabsPanelHtml(toolChecks, procedureChecks);
    },
    bind(panelEl, { memberId, data, signal, ctx: hostCtx }) {
      ctx = hostCtx;
      currentMemberId = memberId;
      memberElevenLabsConfig = data;
      if (memberElevenLabsConfig?.apiKeyConfigured) {
        loadElevenLabsCatalog(false);
      }

      panelEl.addEventListener("click", async (event) => {
          const elTabBtn = event.target.closest("[data-member-el-tab]");
  if (elTabBtn) {
    event.preventDefault();
    const nextTab = elTabBtn.dataset.memberElTab;
    const root = elTabBtn.closest("[data-member-elevenlabs-root]");
    if (!nextTab || !root) return;
    memberElevenLabsTab = nextTab;
    root.querySelectorAll("[data-member-el-tab]").forEach((btn) => {
      const active = btn.dataset.memberElTab === nextTab;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    root.querySelectorAll("[data-member-el-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.memberElPanel !== nextTab;
    });
    if (memberElevenLabsConfig?.apiKeyConfigured && !elevenLabsCatalog.loaded && !elevenLabsCatalog.loading) {
      loadElevenLabsCatalog(false);
    }
    if (nextTab === "history") {
      loadElevenLabsCallHistory(false);
    }
    return;
  }

  const elCallToggleBtn = event.target.closest("[data-el-call-toggle]");
  if (elCallToggleBtn) {
    event.preventDefault();
    const convId = elCallToggleBtn.dataset.elCallToggle;
    if (!convId) return;
    if (elevenLabsCallHistory.expandedId === convId) {
      elevenLabsCallHistory.expandedId = null;
      rerenderElevenLabsHistoryDom();
    } else {
      elevenLabsCallHistory.expandedId = convId;
      rerenderElevenLabsHistoryDom();
      await loadElevenLabsCallDetail(convId);
    }
    return;
  }

  const elPreviewBtn = event.target.closest("[data-member-el-voice-preview]");
  if (elPreviewBtn) {
    event.preventDefault();
    const root = elPreviewBtn.closest("[data-member-elevenlabs-root]");
    const voiceId = String(
      root?.querySelector("[data-emp-el-voice-select]")?.value ||
        root?.querySelector("[data-emp-elevenlabs-voice]")?.value ||
        "",
    ).trim();
    if (elevenLabsPreviewAudio && elevenLabsPreviewVoiceId === voiceId) {
      stopElevenLabsVoicePreview();
      return;
    }
    stopElevenLabsVoicePreview();
    const voice = findElevenLabsVoice(voiceId);
    if (!voice?.preview_url) {
      ctx.toast("No audio preview URL available for this voice", true);
      return;
    }
    try {
      const audio = new Audio(voice.preview_url);
      elevenLabsPreviewAudio = audio;
      elevenLabsPreviewVoiceId = voiceId;
      updateElevenLabsVoicePreviewUi(root);
      audio.addEventListener("ended", () => {
        stopElevenLabsVoicePreview();
        updateElevenLabsVoicePreviewUi(document.querySelector("[data-member-elevenlabs-root]"));
      });
      audio.addEventListener("error", () => {
        stopElevenLabsVoicePreview();
        ctx.toast("Could not play voice audio preview", true);
      });
      await audio.play();
    } catch (err) {
      stopElevenLabsVoicePreview();
      ctx.toast(err instanceof Error ? err.message : "Could not play voice preview", true);
    }
    return;
  }

  const elValidateBtn = event.target.closest("[data-member-elevenlabs-validate]");
  if (elValidateBtn && currentMemberId) {
    event.preventDefault();
    const panel = elValidateBtn.closest("[data-member-elevenlabs-config]");
    const statusEl = panel?.querySelector("[data-member-elevenlabs-status]");
    const payload = {
      agent_id: String(panel?.querySelector("[data-emp-elevenlabs-agent]")?.value || "").trim(),
      agent_phone_number_id: String(
        panel?.querySelector("[data-emp-elevenlabs-phone-id]")?.value || "",
      ).trim(),
    };
    elValidateBtn.disabled = true;
    if (statusEl) statusEl.textContent = "Checking with ElevenLabs…";
    try {
      const result = await ctx.api(
        `/api/members/${encodeURIComponent(currentMemberId)}/apps/elevenlabs/validate`,
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
      );
      const who = [
        result.agent_name ? `agent "${result.agent_name}"` : result.agent_id ? `agent ${result.agent_id}` : null,
        result.phone_number ? `phone ${result.phone_number}` : result.phone_number_id ? `phone ${result.phone_number_id}` : null,
        result.user,
      ]
        .filter(Boolean)
        .join(" · ");
      if (statusEl) {
        statusEl.textContent = who ? `Valid: ${who}` : "Valid ElevenLabs configuration";
      }
      ctx.toast(who ? `ElevenLabs ok — ${who}` : "ElevenLabs configuration ok");
    } catch (err) {
      if (statusEl) statusEl.textContent = err.message || "Validation failed";
      ctx.toast(err.message || "ElevenLabs validation failed", true);
    } finally {
      elValidateBtn.disabled = false;
    }
    return;
  }

  const elSaveBtn = event.target.closest("[data-member-elevenlabs-save]");
  if (elSaveBtn && currentMemberId) {
    event.preventDefault();
    const panel = elSaveBtn.closest("[data-member-elevenlabs-config]");
    const statusEl = panel?.querySelector("[data-member-elevenlabs-status]");
    const payload = {
      agent_id: String(panel?.querySelector("[data-emp-elevenlabs-agent]")?.value || "").trim(),
      agent_phone_number_id: String(
        panel?.querySelector("[data-emp-elevenlabs-phone-id]")?.value || "",
      ).trim(),
      voice_id: String(panel?.querySelector("[data-emp-elevenlabs-voice]")?.value || "").trim(),
    };
    elSaveBtn.disabled = true;
    if (statusEl) statusEl.textContent = "Saving…";
    try {
      const saved = await ctx.api(
        `/api/members/${encodeURIComponent(currentMemberId)}/apps/elevenlabs`,
        {
          method: "PUT",
          body: JSON.stringify(payload),
        },
      );
      memberElevenLabsConfig = saved;
      const root = elSaveBtn.closest("[data-member-elevenlabs-root]");
      applyMemberElevenLabsSettingsToPanel(root, saved);
      if (statusEl) {
        statusEl.textContent = !saved.apiKeyConfigured
          ? "Saved for this member. Add ELEVENLABS_API_KEY in Team Settings → Apps → ElevenLabs to activate."
          : saved.agent_id
            ? `Saved — voice agent ${saved.agent_id}${saved.agent_phone_number_id ? ` · phone ${saved.agent_phone_number_id}` : ""}.`
            : saved.voice_id
              ? `Saved — default voice ${saved.voice_id}.`
              : "Saved. Add a Voice Agent ID or Voice ID for this member.";
      }
      ctx.toast("ElevenLabs configuration saved for this member");
    } catch (err) {
      if (statusEl) statusEl.textContent = `Save failed: ${err.message}`;
      ctx.toast(err.message, true);
    } finally {
      elSaveBtn.disabled = false;
    }
    return;
  }

  const elSaveSettingsBtn = event.target.closest("[data-member-elevenlabs-save-settings]");
  if (elSaveSettingsBtn && currentMemberId) {
    event.preventDefault();
    const root = elSaveSettingsBtn.closest("[data-member-elevenlabs-root]");
    const panel = elSaveSettingsBtn.closest("[data-member-elevenlabs-settings]");
    const statusEl = panel?.querySelector("[data-member-el-settings-status]");
    const settings = readMemberElevenLabsSettingsFromPanel(panel);
    const voiceSelect = root?.querySelector("[data-emp-el-voice-select]");
    const voiceInput = root?.querySelector("[data-emp-elevenlabs-voice]");
    const voiceId = String(voiceSelect ? voiceSelect.value : voiceInput?.value || "").trim();
    elSaveSettingsBtn.disabled = true;
    if (statusEl) statusEl.textContent = "Saving voice agent settings…";
    try {
      const saved = await ctx.api(
        `/api/members/${encodeURIComponent(currentMemberId)}/apps/elevenlabs`,
        {
          method: "PUT",
          body: JSON.stringify({ voice_id: voiceId, settings }),
        },
      );
      memberElevenLabsConfig = saved;
      applyMemberElevenLabsSettingsToPanel(root, saved);
      const pickedVoice = findElevenLabsVoice(saved.voice_id);
      if (statusEl) {
        statusEl.textContent = `Saved locally (${[
          pickedVoice?.name || (saved.voice_id ? `voice ${saved.voice_id}` : null),
          saved.settings.language,
          saved.settings.llm,
          saved.settings.tts_model_id,
        ]
          .filter(Boolean)
          .join(" · ")}).`;
      }
      ctx.toast("ElevenLabs voice agent settings saved");
    } catch (err) {
      if (statusEl) statusEl.textContent = `Save failed: ${err.message}`;
      ctx.toast(err.message, true);
    } finally {
      elSaveSettingsBtn.disabled = false;
    }
    return;
  }

  const elPullBtn = event.target.closest("[data-member-elevenlabs-pull]");
  if (elPullBtn && currentMemberId) {
    event.preventDefault();
    const root = elPullBtn.closest("[data-member-elevenlabs-root]");
    const panel = elPullBtn.closest("[data-member-elevenlabs-settings]");
    const statusEl = panel?.querySelector("[data-member-el-settings-status]");
    const agentId = String(root?.querySelector("[data-emp-elevenlabs-agent]")?.value || "").trim();
    elPullBtn.disabled = true;
    if (statusEl) statusEl.textContent = "Pulling live agent settings from ElevenLabs…";
    try {
      const result = await ctx.api(
        `/api/members/${encodeURIComponent(currentMemberId)}/apps/elevenlabs/pull`,
        {
          method: "POST",
          body: JSON.stringify({ agent_id: agentId }),
        },
      );
      memberElevenLabsConfig = result.config;
      applyMemberElevenLabsSettingsToPanel(root, result.config);
      if (statusEl) {
        statusEl.textContent = `Pulled settings from "${result.agent_name}" (${result.agent_id}).`;
      }
      ctx.toast(`Pulled settings from ${result.agent_name}`);
    } catch (err) {
      if (statusEl) statusEl.textContent = err.message || "Pull failed";
      ctx.toast(err.message || "Pull from ElevenLabs failed", true);
    } finally {
      elPullBtn.disabled = false;
    }
    return;
  }

  const elPushBtn = event.target.closest("[data-member-elevenlabs-push]");
  if (elPushBtn && currentMemberId) {
    event.preventDefault();
    const root = elPushBtn.closest("[data-member-elevenlabs-root]");
    const panel = elPushBtn.closest("[data-member-elevenlabs-settings]");
    const statusEl = panel?.querySelector("[data-member-el-settings-status]");
    const agentId = String(root?.querySelector("[data-emp-elevenlabs-agent]")?.value || "").trim();
    const voiceSelect = root?.querySelector("[data-emp-el-voice-select]");
    const voiceInput = root?.querySelector("[data-emp-elevenlabs-voice]");
    const voiceId = String(voiceSelect ? voiceSelect.value : voiceInput?.value || "").trim();
    const settings = readMemberElevenLabsSettingsFromPanel(panel);
    elPushBtn.disabled = true;
    if (statusEl) statusEl.textContent = "Pushing settings to ElevenLabs voice agent…";
    try {
      const result = await ctx.api(
        `/api/members/${encodeURIComponent(currentMemberId)}/apps/elevenlabs/push`,
        {
          method: "POST",
          body: JSON.stringify({ agent_id: agentId, voice_id: voiceId, settings }),
        },
      );
      memberElevenLabsConfig = result.config;
      applyMemberElevenLabsSettingsToPanel(root, result.config);
      if (statusEl) {
        statusEl.textContent = `Pushed settings to "${result.agent_name}" (${result.agent_id}).`;
      }
      ctx.toast(`Pushed settings to ${result.agent_name}`);
    } catch (err) {
      if (statusEl) statusEl.textContent = err.message || "Push failed";
      ctx.toast(err.message || "Push to ElevenLabs failed", true);
    } finally {
      elPushBtn.disabled = false;
    }
    return;
  }
      }, { signal });

      panelEl.addEventListener("change", (event) => {
        if (event.target.matches("[data-emp-el-record-calls], [data-emp-el-recording-disclosure]")) {
          syncElevenLabsPrivacyControls(event.target.closest("[data-member-elevenlabs-root]"));
          return;
        }
        const elAgentSelect = event.target.closest("[data-emp-el-agent-select]");
        if (elAgentSelect) {
          const root = elAgentSelect.closest("[data-member-elevenlabs-root]");
          const input = root?.querySelector("[data-emp-elevenlabs-agent]");
          if (input) input.value = elAgentSelect.value;
          const label = root?.querySelector("[data-member-el-agent-label]");
          if (label) label.textContent = elAgentSelect.value || "No agent ID yet";
          return;
        }
        const elPhoneSelect = event.target.closest("[data-emp-el-phone-select]");
        if (elPhoneSelect) {
          const root = elPhoneSelect.closest("[data-member-elevenlabs-root]");
          const input = root?.querySelector("[data-emp-elevenlabs-phone-id]");
          if (input) input.value = elPhoneSelect.value;
          return;
        }
        const elVoiceSelect = event.target.closest("[data-emp-el-voice-select]");
        if (elVoiceSelect) {
          stopElevenLabsVoicePreview();
          const root = elVoiceSelect.closest("[data-member-elevenlabs-root]");
          const input = root?.querySelector("[data-emp-elevenlabs-voice]");
          if (input) input.value = elVoiceSelect.value;
          updateElevenLabsVoicePreviewUi(root);
          return;
        }
      }, { signal });

      panelEl.addEventListener("input", (event) => {
        const voiceInput = event.target.closest("[data-emp-elevenlabs-voice]");
        if (voiceInput) {
          const root = voiceInput.closest("[data-member-elevenlabs-root]");
          const select = root?.querySelector("[data-emp-el-voice-select]");
          if (select) select.innerHTML = renderElevenLabsVoiceOptions(voiceInput.value);
          updateElevenLabsVoicePreviewUi(root);
          return;
        }
        const agentInput = event.target.closest("[data-emp-elevenlabs-agent]");
        if (agentInput) {
          const root = agentInput.closest("[data-member-elevenlabs-root]");
          const select = root?.querySelector("[data-emp-el-agent-select]");
          if (select) select.innerHTML = renderElevenLabsAgentOptions(agentInput.value);
          return;
        }
        const phoneInput = event.target.closest("[data-emp-elevenlabs-phone-id]");
        if (phoneInput) {
          const root = phoneInput.closest("[data-member-elevenlabs-root]");
          const select = root?.querySelector("[data-emp-el-phone-select]");
          if (select) select.innerHTML = renderElevenLabsPhoneOptions(phoneInput.value);
        }
      }, { signal });
    },
  },

  workflowWebhook: {
    mount: mountWorkflowWebhook,
  },

  workspaceApp: {
    name: "ElevenLabs",
    badge: "Voice AI",
    tagline: "Voice agents, connected phone lines, call history, audio playback, transcripts, and failure diagnostics.",
    iconSvg: `<svg viewBox="0 0 20 20" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M9.383 3.076A1 1 0 0110 4v12a1 1 0 01-1.707.707L4.586 13H2a1 1 0 01-1-1V8a1 1 0 011-1h2.586l3.707-3.707a1 1 0 011.09-.217zM14.657 2.929a1 1 0 011.414 0A9.972 9.972 0 0119 10a9.972 9.972 0 01-2.929 7.071 1 1 0 01-1.414-1.414A7.971 7.971 0 0017 10c0-2.21-.894-4.208-2.343-5.657a1 1 0 010-1.414zm-2.829 2.828a1 1 0 011.415 0A5.983 5.983 0 0115 10a5.984 5.984 0 01-1.757 4.243 1 1 0 01-1.415-1.415A3.984 3.984 0 0013 10a3.983 3.983 0 00-1.172-2.828 1 1 0 010-1.415z"/></svg>`,
    mount: mountElevenLabsWorkspace,
    onTeamChange: resetWorkspaceElevenLabsState,
  },
};

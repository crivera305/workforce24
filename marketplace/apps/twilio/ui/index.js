import { escapeHtml, formatCallSecs, normalizeDialNumber as normalizeWorkspaceDialNumber } from "../../core/format.js";

const TWILIO_VOICE_STORAGE_KEY = "ws_tw_tts_voice";

const TWILIO_ERROR_HINTS = {
  "21216": "Outbound calling is not permitted on this account. Confirm your Trust Hub Primary Customer Profile is approved and Voice Geographic Permissions allow the destination country.",
  "30034": "US A2P 10DLC: Message blocked because the sending 10-digit long code number is not linked to an approved A2P 10DLC Brand & Campaign in Trust Hub.",
  "30032": "Toll-Free SMS Blocked: Toll-free sending number has not completed Twilio Toll-Free Verification.",
  "31921": "Media Streams WebSocket was closed by the remote voice server (for example, ElevenLabs rejected or closed the session).",
  "30003": "Unreachable destination handset — the phone is powered off, out of range, or unreachable.",
  "30005": "Unknown destination handset — the number is invalid or cannot receive SMS.",
  "30006": "Landline or unreachable carrier — destination number does not support SMS.",
  "30007": "Message filtered by carrier as spam or policy violation.",
  "11200": "HTTP retrieval failure — Twilio could not reach the configured webhook URL.",
};

let ctx = null;
let mountEl = null;
let isMounted = false;

function loadSavedTwilioVoice() {
  try {
    return localStorage.getItem(TWILIO_VOICE_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

function saveTwilioVoice(voice) {
  try {
    if (voice) localStorage.setItem(TWILIO_VOICE_STORAGE_KEY, voice);
  } catch {}
}

const workspaceTwilioState = {
  teamId: null,
  tab: "calls", // "calls" | "messages" | "alerts" | "numbers"
  loading: false,
  loaded: false,
  lastUpdatedAt: null,
  error: "",
  account: null,
  ttsVoices: [],
  defaultTtsVoice: "Google.en-US-Chirp3-HD-Aoede",
  numbers: [],
  calls: [],
  messages: [],
  alerts: [],
  selectedCallSid: null,
  selectedMessageSid: null,
  selectedAlertSid: null,
  alertDetails: {},
  alertDetailLoading: {},
  alertDetailError: {},
  callFilters: { search: "", status: "", direction: "" },
  msgFilters: { search: "", status: "", direction: "" },
  alertFilters: { search: "", level: "" },
  drawer: {
    mode: "", // "" | "sms" | "call"
    submitting: false,
    from: "",
    to: "",
    voice: loadSavedTwilioVoice(),
    body: "",
    result: null,
    error: "",
  },
};

function resetWorkspaceTwilioState(teamId) {
  workspaceTwilioState.teamId = teamId;
  workspaceTwilioState.tab = "calls";
  workspaceTwilioState.loading = false;
  workspaceTwilioState.loaded = false;
  workspaceTwilioState.lastUpdatedAt = null;
  workspaceTwilioState.error = "";
  workspaceTwilioState.account = null;
  workspaceTwilioState.numbers = [];
  workspaceTwilioState.calls = [];
  workspaceTwilioState.messages = [];
  workspaceTwilioState.alerts = [];
  workspaceTwilioState.selectedCallSid = null;
  workspaceTwilioState.selectedMessageSid = null;
  workspaceTwilioState.selectedAlertSid = null;
  workspaceTwilioState.alertDetails = {};
  workspaceTwilioState.alertDetailLoading = {};
  workspaceTwilioState.alertDetailError = {};
  workspaceTwilioState.callFilters = { search: "", status: "", direction: "" };
  workspaceTwilioState.msgFilters = { search: "", status: "", direction: "" };
  workspaceTwilioState.alertFilters = { search: "", level: "" };
  workspaceTwilioState.drawer = {
    mode: "",
    submitting: false,
    from: "",
    to: "",
    voice: loadSavedTwilioVoice(),
    body: "",
    result: null,
    error: "",
  };
}

function twDirectionKind(dir) {
  const s = String(dir || "").toLowerCase();
  if (s.includes("inbound")) return "inbound";
  if (s.includes("outbound")) return "outbound";
  return "other";
}

function twDirectionLabel(dir) {
  const k = twDirectionKind(dir);
  if (k === "inbound") return "Inbound";
  if (k === "outbound") return "Outbound";
  return String(dir || "Unknown");
}

function twCallStatusTone(status) {
  const s = String(status || "").toLowerCase();
  if (s === "completed") return "running";
  if (["failed", "busy", "no-answer", "canceled"].includes(s)) return "failed";
  return "pending";
}

function twMsgStatusTone(status, errorCode) {
  const s = String(status || "").toLowerCase();
  if (errorCode || s === "failed" || s === "undelivered") return "failed";
  if (["delivered", "sent", "received"].includes(s)) return "running";
  return "pending";
}

function twFormatDate(raw) {
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function twFormatPrice(price, unit) {
  if (price == null || price === "") return "—";
  const num = Number(price);
  if (!Number.isFinite(num)) return String(price);
  const abs = Math.abs(num);
  const formatted = abs < 0.01 && abs > 0 ? abs.toFixed(5) : abs.toFixed(4);
  return `$${formatted} ${unit || "USD"}`;
}

function twFormatBalance(balance, currency) {
  if (balance == null || balance === "") return "—";
  const num = Number(balance);
  if (!Number.isFinite(num)) return `${balance} ${currency || ""}`.trim();
  const sym = !currency || currency === "USD" ? "$" : "";
  return `${sym}${num.toFixed(2)}${currency ? ` ${currency}` : ""}`;
}

function twDecodeAlertText(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (s.includes("=") && (s.includes("&") || s.startsWith("Msg=") || s.startsWith("ErrorCode="))) {
    try {
      const params = new URLSearchParams(s);
      const lines = [];
      for (const [k, v] of params.entries()) {
        if (v) lines.push(`${k}: ${v}`);
      }
      if (lines.length) return lines.join("\n");
    } catch {}
  }
  return s;
}

function twErrorHint(code) {
  if (code == null || code === "") return "";
  return TWILIO_ERROR_HINTS[String(code)] || "";
}

function twAlertsByResourceSid() {
  const map = new Map();
  for (const a of workspaceTwilioState.alerts || []) {
    if (!a.resource_sid) continue;
    const list = map.get(a.resource_sid) || [];
    list.push(a);
    map.set(a.resource_sid, list);
  }
  return map;
}

function twRoutingByPhone() {
  const map = new Map();
  for (const n of workspaceTwilioState.numbers || []) {
    if (n.phone_number) map.set(n.phone_number, n.routing || "none");
  }
  return map;
}

function workspaceTwilioFilteredCalls() {
  const f = workspaceTwilioState.callFilters;
  const q = String(f.search || "").trim().toLowerCase();
  const alertMap = twAlertsByResourceSid();
  return (workspaceTwilioState.calls || []).filter((c) => {
    const tone = twCallStatusTone(c.status);
    const linkedAlerts = alertMap.get(c.sid) || [];
    if (f.status === "completed" && tone !== "running") return false;
    if (f.status === "issues" && tone !== "failed" && linkedAlerts.length === 0) return false;
    if (f.direction && twDirectionKind(c.direction) !== f.direction) return false;
    if (q) {
      const hay = [
        c.sid,
        c.from,
        c.to,
        c.status,
        c.direction,
        ...linkedAlerts.map((a) => `${a.error_code} ${a.alert_text || ""}`),
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function workspaceTwilioFilteredMessages() {
  const f = workspaceTwilioState.msgFilters;
  const q = String(f.search || "").trim().toLowerCase();
  return (workspaceTwilioState.messages || []).filter((m) => {
    const tone = twMsgStatusTone(m.status, m.error_code);
    if (f.status === "delivered" && tone !== "running") return false;
    if (f.status === "failed" && tone !== "failed") return false;
    if (f.direction && twDirectionKind(m.direction) !== f.direction) return false;
    if (q) {
      const hay = [m.sid, m.from, m.to, m.status, m.direction, m.body, m.error_code, m.error_message]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function workspaceTwilioFilteredAlerts() {
  const f = workspaceTwilioState.alertFilters;
  const q = String(f.search || "").trim().toLowerCase();
  return (workspaceTwilioState.alerts || []).filter((a) => {
    const lvl = String(a.log_level || "error").toLowerCase();
    if (f.level && lvl !== f.level) return false;
    if (q) {
      const hay = [a.sid, a.error_code, a.log_level, a.resource_sid, a.alert_text, a.request_url, twErrorHint(a.error_code)]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderWorkspaceTwilioDrawerHtml() {
  const st = workspaceTwilioState;
  const d = st.drawer;
  if (!d.mode) return "";
  const isSms = d.mode === "sms";
  const numbers = st.numbers || [];
  const defaultNum = st.account?.default_phone_number || numbers[0]?.phone_number || "";
  const selectedFrom = d.from || defaultNum;
  const bodyLen = (d.body || "").length;
  const smsSegs = bodyLen === 0 ? 0 : Math.ceil(bodyLen / 160);

  const voices = Array.isArray(st.ttsVoices) && st.ttsVoices.length
    ? st.ttsVoices
    : [
        { id: "Google.en-US-Chirp3-HD-Aoede", label: "Aoede (US Female · Google Chirp3-HD)", provider: "Google", tier: "Generative" },
        { id: "Polly.Joanna-Generative", label: "Joanna (US Female · Polly Generative)", provider: "Polly", tier: "Generative" },
        { id: "Polly.Matthew-Generative", label: "Matthew (US Male · Polly Generative)", provider: "Polly", tier: "Generative" },
        { id: "ElevenLabs.UgBBYS2sOqTuMpoF3BR0", label: "Mark (US Male · ElevenLabs Flash 2)", provider: "ElevenLabs", tier: "Generative" },
      ];
  const selectedVoice =
    d.voice && voices.some((v) => v.id === d.voice)
      ? d.voice
      : st.defaultTtsVoice || voices[0]?.id || "Google.en-US-Chirp3-HD-Aoede";
  const voiceGroups = [
    { label: "Generative — Google Chirp3-HD (Most natural)", items: voices.filter((v) => v.tier === "Generative" && v.provider === "Google") },
    { label: "Generative — Amazon Polly", items: voices.filter((v) => v.tier === "Generative" && v.provider === "Polly") },
    { label: "Generative — ElevenLabs (Twilio <Say>)", items: voices.filter((v) => v.tier === "Generative" && v.provider === "ElevenLabs") },
    { label: "Neural — Amazon Polly & Google (Lower cost)", items: voices.filter((v) => v.tier === "Neural") },
    { label: "Basic — Legacy (Free, robotic)", items: voices.filter((v) => v.tier === "Basic") },
  ].filter((g) => g.items.length > 0);

  return `
    <form class="ws-el-dialer" id="ws-tw-drawer-form">
      <div class="ws-el-dialer-head">
        <div>
          <strong>${isSms ? "Send Test SMS" : "Place Test Voice Call (TwiML)"}</strong>
          <p class="meta" style="margin: 0.15rem 0 0;">${
            isSms
              ? "Send a live SMS from one of your Twilio numbers. Delivery status and any carrier error codes appear in SMS Messages below."
              : 'Place a live Twilio call using Google Chirp3-HD, Amazon Polly Generative/Neural, or ElevenLabs &lt;Say&gt; voices. For two-way AI conversations, use <button type="button" data-ws-open-app="elevenlabs" style="background:none;border:0;padding:0;font:inherit;color:inherit;text-decoration:underline;cursor:pointer;">Apps → ElevenLabs</button>.'
          }</p>
        </div>
        <button type="button" class="ghost small" id="ws-tw-drawer-close">Close</button>
      </div>
      ${
        !numbers.length
          ? `<p class="meta" style="margin: 0; color: #b42318;">No Twilio phone numbers found on this account.</p>`
          : `
            <div class="ws-el-dialer-grid">
              <label>From Twilio line
                <select id="ws-tw-drawer-from" required>
                  ${numbers
                    .map(
                      (n) =>
                        `<option value="${escapeHtml(n.phone_number)}"${n.phone_number === selectedFrom ? " selected" : ""}>${escapeHtml(n.phone_number)}${n.friendly_name && n.friendly_name !== n.phone_number ? ` · ${escapeHtml(n.friendly_name)}` : ""}${n.is_default ? " (default)" : ""}</option>`,
                    )
                    .join("")}
                </select>
              </label>
              <label>Destination number (US or E.164)
                <input id="ws-tw-drawer-to" type="tel" value="${escapeHtml(d.to)}" placeholder="+17862173303" autocomplete="tel" required />
              </label>
            </div>
            ${
              !isSms
                ? `<label style="margin-top: 0.5rem;">Voice (TwiML &lt;Say&gt;)
                    <select id="ws-tw-drawer-voice">
                      ${voiceGroups
                        .map(
                          (g) =>
                            `<optgroup label="${escapeHtml(g.label)}">${g.items
                              .map(
                                (v) =>
                                  `<option value="${escapeHtml(v.id)}"${v.id === selectedVoice ? " selected" : ""}>${escapeHtml(v.label)}</option>`,
                              )
                              .join("")}</optgroup>`,
                        )
                        .join("")}
                    </select>
                  </label>`
                : ""
            }
            <label style="margin-top: 0.5rem;">${isSms ? "SMS message" : "Spoken message (TwiML &lt;Say&gt;)"} ${
              isSms
                ? `<span class="meta" id="ws-tw-sms-counter">(${bodyLen} chars · ${smsSegs} segment${smsSegs === 1 ? "" : "s"})</span>`
                : `<span class="meta">(spoken when the call is answered)</span>`
            }
              <textarea id="ws-tw-drawer-body" rows="3" placeholder="${
                isSms
                  ? "Hello from VisitorHive via Twilio!"
                  : "Hello! This is a quick Twilio connectivity test from VisitorHive."
              }" required>${escapeHtml(d.body)}</textarea>
            </label>
            <div class="ws-el-dialer-actions">
              <button type="submit" class="primary small"${d.submitting ? " disabled" : ""}>${
                d.submitting ? (isSms ? "Sending…" : "Dialing…") : isSms ? "Send SMS" : "Place Call"
              }</button>
              <span class="meta" style="font-size: 0.76rem;">10-digit US numbers auto-format to <span class="mono">+1…</span></span>
            </div>
          `
      }
      ${
        d.error
          ? `<div class="member-el-call-alert" role="alert" style="margin-top: 0.65rem;">
              <strong>${isSms ? "SMS could not be sent" : "Call could not be placed"}</strong>
              <div>${escapeHtml(d.error)}</div>
            </div>`
          : ""
      }
      ${
        d.result
          ? `<div class="ws-el-dialer-ok" role="status" style="margin-top: 0.65rem;">
              <strong>${isSms ? "SMS queued" : "Voice call placed"}</strong> — ${escapeHtml(d.result.status || "queued")}
              <div class="meta mono" style="margin-top: 0.25rem; font-size: 0.75rem;">
                ${escapeHtml(d.result.from || "")} → ${escapeHtml(d.result.to || "")}${d.result.voice ? ` · Voice: ${escapeHtml(d.result.voice)}` : ""}${d.result.sid ? ` · SID: ${escapeHtml(d.result.sid)}` : ""}
              </div>
            </div>`
          : ""
      }
    </form>
  `;
}

function renderWorkspaceTwilioCallsTabHtml() {
  const st = workspaceTwilioState;
  const all = st.calls || [];
  const alertMap = twAlertsByResourceSid();
  const routingMap = twRoutingByPhone();
  const filtered = workspaceTwilioFilteredCalls();
  if (filtered.length && !filtered.some((c) => c.sid === st.selectedCallSid)) {
    st.selectedCallSid = filtered[0].sid;
  } else if (!filtered.length) {
    st.selectedCallSid = null;
  }

  const completedCount = all.filter((c) => twCallStatusTone(c.status) === "running").length;
  const issuesCount = all.filter((c) => twCallStatusTone(c.status) === "failed" || (alertMap.get(c.sid) || []).length > 0).length;
  const inboundCount = all.filter((c) => twDirectionKind(c.direction) === "inbound").length;
  const outboundCount = all.filter((c) => twDirectionKind(c.direction) === "outbound").length;
  const f = st.callFilters;
  const hasFilters = Boolean(f.search || f.status || f.direction);

  const selected = filtered.find((c) => c.sid === st.selectedCallSid) || null;
  const selectedAlerts = selected ? alertMap.get(selected.sid) || [] : [];
  const usesElevenLabs = selected
    ? routingMap.get(selected.from) === "elevenlabs" || routingMap.get(selected.to) === "elevenlabs"
    : false;
  const elevenLabsAvailable = ctx.isWorkspaceAppAvailable("elevenlabs");

  const queueHtml = !filtered.length
    ? `<div class="ws-el-pane-state"><p class="empty">${all.length ? "No calls match the active filters." : "No recent Twilio voice calls found."}</p></div>`
    : filtered
        .map((c) => {
          const dir = twDirectionKind(c.direction);
          const tone = twCallStatusTone(c.status);
          const linkedAlerts = alertMap.get(c.sid) || [];
          const durSecs = c.duration != null && c.duration !== "" ? Number(c.duration) : null;
          const peer = dir === "inbound" ? c.from : c.to;
          const line = dir === "inbound" ? c.to : c.from;
          const isSelected = c.sid === st.selectedCallSid;
          const rowTone = linkedAlerts.length && tone !== "failed" ? "failed" : tone;
          return `
            <button type="button" class="ws-el-queue-item is-${rowTone}${isSelected ? " is-selected" : ""}" data-ws-tw-select-call="${escapeHtml(c.sid)}" aria-current="${isSelected ? "true" : "false"}">
              <div class="ws-el-queue-top">
                <span class="ws-el-queue-title mono">${escapeHtml(peer || c.sid)}</span>
                <span class="badge ${tone}">${escapeHtml(c.status || "unknown")}</span>
              </div>
              <div class="ws-el-queue-pills">
                <span class="pill ws-el-dir-pill is-${dir === "inbound" ? "inbound" : "outbound"}">${escapeHtml(twDirectionLabel(c.direction))}</span>
                ${line ? `<span class="pill mono">${escapeHtml(line)}</span>` : ""}
                ${routingMap.get(line) === "elevenlabs" ? `<span class="pill ws-el-agent-pill">ElevenLabs</span>` : ""}
                ${linkedAlerts.length ? `<span class="badge failed">${linkedAlerts.length} alert${linkedAlerts.length === 1 ? "" : "s"}</span>` : ""}
              </div>
              <div class="ws-el-queue-meta">
                <span>${escapeHtml(twFormatDate(c.start_time || c.date_created))}${durSecs != null && Number.isFinite(durSecs) ? ` · ${escapeHtml(formatCallSecs(durSecs))}` : ""}</span>
                ${c.price ? `<span class="mono">${escapeHtml(twFormatPrice(c.price, c.price_unit))}</span>` : ""}
              </div>
              ${
                linkedAlerts.length
                  ? `<div class="ws-el-queue-err">Error ${escapeHtml(linkedAlerts[0].error_code)}${twErrorHint(linkedAlerts[0].error_code) ? ` · ${escapeHtml(twErrorHint(linkedAlerts[0].error_code))}` : ""}</div>`
                  : ""
              }
            </button>
          `;
        })
        .join("");

  const inspectorHtml = !selected
    ? `<div class="ws-el-inspector-empty"><p class="meta">Select a voice call to inspect metadata, duration, cost, and correlated Twilio Monitor alerts.</p></div>`
    : (() => {
        const dir = twDirectionKind(selected.direction);
        const tone = twCallStatusTone(selected.status);
        const durSecs = selected.duration != null && selected.duration !== "" ? Number(selected.duration) : null;
        return `
          <div class="ws-el-inspector-head">
            <div class="ws-el-inspector-title-block">
              <div class="ws-el-inspector-badges">
                <span class="badge ${tone}">${escapeHtml(selected.status || "unknown")}</span>
                <span class="pill ws-el-dir-pill is-${dir === "inbound" ? "inbound" : "outbound"}">${escapeHtml(twDirectionLabel(selected.direction))}</span>
                ${usesElevenLabs ? `<span class="pill ws-el-agent-pill">ElevenLabs line</span>` : ""}
              </div>
              <h3 class="ws-el-inspector-title mono">${escapeHtml(selected.from || "—")} → ${escapeHtml(selected.to || "—")}</h3>
            </div>
            <div class="ws-el-inspector-actions">
              <button type="button" class="ghost small" data-ws-tw-copy-id="${escapeHtml(selected.sid)}">Copy SID</button>
              ${
                usesElevenLabs && elevenLabsAvailable
                  ? `<button type="button" class="ghost small" data-ws-open-app="elevenlabs">Open ElevenLabs →</button>`
                  : ""
              }
              <a class="ghost small button-link" href="https://console.twilio.com/us1/monitor/logs/calls/${encodeURIComponent(selected.sid)}" target="_blank" rel="noopener noreferrer">Console ↗</a>
            </div>
          </div>

          ${
            selectedAlerts.length
              ? `<div class="member-el-call-alert" role="alert">
                  <strong>Correlated Twilio Monitor Alert${selectedAlerts.length === 1 ? "" : "s"} (${selectedAlerts.length})</strong>
                  ${selectedAlerts
                    .map((a) => {
                      const hint = twErrorHint(a.error_code);
                      return `
                        <div style="margin-top: 0.35rem;">
                          <span class="mono" style="font-weight: 600;">Error ${escapeHtml(a.error_code || "unknown")}</span>
                          ${hint ? ` — ${escapeHtml(hint)}` : ""}
                          <div style="margin-top: 0.25rem; display: flex; gap: 0.5rem; flex-wrap: wrap;">
                            <button type="button" class="ghost small" data-ws-tw-jump-alert="${escapeHtml(a.sid)}">Inspect alert log →</button>
                            ${a.more_info ? `<a class="ghost small button-link" href="${escapeHtml(a.more_info)}" target="_blank" rel="noopener noreferrer">Twilio Error Docs ↗</a>` : ""}
                          </div>
                        </div>
                      `;
                    })
                    .join("")}
                </div>`
              : ""
          }

          <div class="ws-el-details-box">
            <div class="member-el-detail-label">Call Metadata</div>
            <div class="ws-el-facts-grid">
              <div class="ws-el-fact"><span class="meta">Call SID</span><span class="mono" style="word-break: break-all;">${escapeHtml(selected.sid)}</span></div>
              <div class="ws-el-fact"><span class="meta">Direction</span><span>${escapeHtml(selected.direction || "—")}</span></div>
              <div class="ws-el-fact"><span class="meta">From</span><span class="mono">${escapeHtml(selected.from || "—")}</span></div>
              <div class="ws-el-fact"><span class="meta">To</span><span class="mono">${escapeHtml(selected.to || "—")}</span></div>
              <div class="ws-el-fact"><span class="meta">Started</span><span>${escapeHtml(twFormatDate(selected.start_time || selected.date_created))}</span></div>
              <div class="ws-el-fact"><span class="meta">Ended</span><span>${escapeHtml(twFormatDate(selected.end_time))}</span></div>
              <div class="ws-el-fact"><span class="meta">Duration</span><span>${durSecs != null && Number.isFinite(durSecs) ? escapeHtml(formatCallSecs(durSecs)) : "—"}</span></div>
              <div class="ws-el-fact"><span class="meta">Price</span><span class="mono">${escapeHtml(twFormatPrice(selected.price, selected.price_unit))}</span></div>
              ${selected.answered_by ? `<div class="ws-el-fact"><span class="meta">Answered by</span><span>${escapeHtml(selected.answered_by)}</span></div>` : ""}
            </div>
          </div>
        `;
      })();

  return `
    <div class="ws-el-quick-bar" role="group" aria-label="Filter Twilio calls">
      <button type="button" class="ws-el-chip${!f.status && !f.direction ? " is-active" : ""}" data-ws-tw-call-reset>All (${all.length})</button>
      <button type="button" class="ws-el-chip${f.status === "completed" ? " is-active" : ""}" data-ws-tw-call-status="completed">Completed (${completedCount})</button>
      <button type="button" class="ws-el-chip is-danger${f.status === "issues" ? " is-active" : ""}" data-ws-tw-call-status="issues">With issues (${issuesCount})</button>
      <span class="ws-el-chip-sep" aria-hidden="true"></span>
      <button type="button" class="ws-el-chip${f.direction === "inbound" ? " is-active" : ""}" data-ws-tw-call-dir="inbound">Inbound (${inboundCount})</button>
      <button type="button" class="ws-el-chip${f.direction === "outbound" ? " is-active" : ""}" data-ws-tw-call-dir="outbound">Outbound (${outboundCount})</button>
    </div>
    <div class="ws-el-toolbar" style="grid-template-columns: minmax(220px, 1fr) auto;">
      <input id="ws-tw-call-search" type="search" value="${escapeHtml(f.search)}" placeholder="Search phone, Call SID, status, error code…" aria-label="Search Twilio voice calls" />
      <button type="button" class="ghost small" id="ws-tw-call-clear"${hasFilters ? "" : " disabled"}>Clear</button>
    </div>
    <p class="meta" style="margin: 0 0 0.5rem; font-size: 0.78rem;">Showing ${filtered.length}${filtered.length !== all.length ? ` of ${all.length}` : ""} recent call${filtered.length === 1 ? "" : "s"}</p>
    <div class="ws-el-split">
      <div class="ws-el-queue">${queueHtml}</div>
      <div class="ws-el-inspector">${inspectorHtml}</div>
    </div>
  `;
}

function renderWorkspaceTwilioMessagesTabHtml() {
  const st = workspaceTwilioState;
  const all = st.messages || [];
  const filtered = workspaceTwilioFilteredMessages();
  if (filtered.length && !filtered.some((m) => m.sid === st.selectedMessageSid)) {
    st.selectedMessageSid = filtered[0].sid;
  } else if (!filtered.length) {
    st.selectedMessageSid = null;
  }

  const deliveredCount = all.filter((m) => twMsgStatusTone(m.status, m.error_code) === "running").length;
  const failedCount = all.filter((m) => twMsgStatusTone(m.status, m.error_code) === "failed").length;
  const inboundCount = all.filter((m) => twDirectionKind(m.direction) === "inbound").length;
  const outboundCount = all.filter((m) => twDirectionKind(m.direction) === "outbound").length;
  const f = st.msgFilters;
  const hasFilters = Boolean(f.search || f.status || f.direction);
  const selected = filtered.find((m) => m.sid === st.selectedMessageSid) || null;

  const queueHtml = !filtered.length
    ? `<div class="ws-el-pane-state"><p class="empty">${all.length ? "No SMS messages match the active filters." : "No recent Twilio SMS messages found."}</p></div>`
    : filtered
        .map((m) => {
          const dir = twDirectionKind(m.direction);
          const tone = twMsgStatusTone(m.status, m.error_code);
          const peer = dir === "inbound" ? m.from : m.to;
          const isSelected = m.sid === st.selectedMessageSid;
          const preview = String(m.body || "").trim();
          return `
            <button type="button" class="ws-el-queue-item is-${tone}${isSelected ? " is-selected" : ""}" data-ws-tw-select-msg="${escapeHtml(m.sid)}" aria-current="${isSelected ? "true" : "false"}">
              <div class="ws-el-queue-top">
                <span class="ws-el-queue-title mono">${escapeHtml(peer || m.sid)}</span>
                <span class="badge ${tone}">${escapeHtml(m.status || "unknown")}</span>
              </div>
              <div class="ws-el-queue-pills">
                <span class="pill ws-el-dir-pill is-${dir === "inbound" ? "inbound" : "outbound"}">${escapeHtml(twDirectionLabel(m.direction))}</span>
                ${m.error_code ? `<span class="badge failed">Error ${escapeHtml(String(m.error_code))}</span>` : ""}
              </div>
              <div class="ws-el-queue-meta">
                <span>${escapeHtml(twFormatDate(m.date_sent || m.date_created))}</span>
                ${m.num_segments ? `<span>${escapeHtml(m.num_segments)} seg</span>` : ""}
              </div>
              ${preview ? `<div class="meta" style="font-size: 0.76rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(preview)}</div>` : ""}
            </button>
          `;
        })
        .join("");

  const inspectorHtml = !selected
    ? `<div class="ws-el-inspector-empty"><p class="meta">Select an SMS message to inspect full text, delivery status, segments, and carrier error codes.</p></div>`
    : (() => {
        const dir = twDirectionKind(selected.direction);
        const tone = twMsgStatusTone(selected.status, selected.error_code);
        const hint = twErrorHint(selected.error_code);
        return `
          <div class="ws-el-inspector-head">
            <div class="ws-el-inspector-title-block">
              <div class="ws-el-inspector-badges">
                <span class="badge ${tone}">${escapeHtml(selected.status || "unknown")}</span>
                <span class="pill ws-el-dir-pill is-${dir === "inbound" ? "inbound" : "outbound"}">${escapeHtml(twDirectionLabel(selected.direction))}</span>
              </div>
              <h3 class="ws-el-inspector-title mono">${escapeHtml(selected.from || "—")} → ${escapeHtml(selected.to || "—")}</h3>
            </div>
            <div class="ws-el-inspector-actions">
              <button type="button" class="ghost small" data-ws-tw-copy-id="${escapeHtml(selected.sid)}">Copy SID</button>
              <a class="ghost small button-link" href="https://console.twilio.com/us1/monitor/logs/sms/${encodeURIComponent(selected.sid)}" target="_blank" rel="noopener noreferrer">Console ↗</a>
            </div>
          </div>

          ${
            tone === "failed"
              ? `<div class="member-el-call-alert" role="alert">
                  <strong>Delivery error${selected.error_code ? ` · Code ${escapeHtml(String(selected.error_code))}` : ""}</strong>
                  <div>${escapeHtml(selected.error_message || hint || `Message status: ${selected.status}`)}</div>
                  ${
                    selected.error_code
                      ? `<div style="margin-top: 0.35rem;"><a href="https://www.twilio.com/docs/errors/${encodeURIComponent(String(selected.error_code))}" target="_blank" rel="noopener noreferrer" style="color: inherit; font-weight: 600;">Twilio Error ${escapeHtml(String(selected.error_code))} Docs ↗</a></div>`
                      : ""
                  }
                </div>`
              : ""
          }

          <div class="ws-el-details-box">
            <div class="member-el-detail-label">Message Body</div>
            <div class="ws-tw-sms-body${dir === "inbound" ? " is-inbound" : ""}">${escapeHtml(selected.body || "(empty message)")}</div>
          </div>

          <div class="ws-el-details-box">
            <div class="member-el-detail-label">Message Metadata</div>
            <div class="ws-el-facts-grid">
              <div class="ws-el-fact"><span class="meta">Message SID</span><span class="mono" style="word-break: break-all;">${escapeHtml(selected.sid)}</span></div>
              <div class="ws-el-fact"><span class="meta">Direction</span><span>${escapeHtml(selected.direction || "—")}</span></div>
              <div class="ws-el-fact"><span class="meta">From</span><span class="mono">${escapeHtml(selected.from || "—")}</span></div>
              <div class="ws-el-fact"><span class="meta">To</span><span class="mono">${escapeHtml(selected.to || "—")}</span></div>
              <div class="ws-el-fact"><span class="meta">Sent</span><span>${escapeHtml(twFormatDate(selected.date_sent || selected.date_created))}</span></div>
              <div class="ws-el-fact"><span class="meta">Segments</span><span>${escapeHtml(selected.num_segments || "—")}</span></div>
              <div class="ws-el-fact"><span class="meta">Price</span><span class="mono">${escapeHtml(twFormatPrice(selected.price, selected.price_unit))}</span></div>
              <div class="ws-el-fact"><span class="meta">Error code</span><span class="mono">${selected.error_code != null ? escapeHtml(String(selected.error_code)) : "None"}</span></div>
            </div>
          </div>
        `;
      })();

  return `
    <div class="ws-el-quick-bar" role="group" aria-label="Filter Twilio SMS messages">
      <button type="button" class="ws-el-chip${!f.status && !f.direction ? " is-active" : ""}" data-ws-tw-msg-reset>All (${all.length})</button>
      <button type="button" class="ws-el-chip${f.status === "delivered" ? " is-active" : ""}" data-ws-tw-msg-status="delivered">Delivered / Sent (${deliveredCount})</button>
      <button type="button" class="ws-el-chip is-danger${f.status === "failed" ? " is-active" : ""}" data-ws-tw-msg-status="failed">Undelivered / Failed (${failedCount})</button>
      <span class="ws-el-chip-sep" aria-hidden="true"></span>
      <button type="button" class="ws-el-chip${f.direction === "inbound" ? " is-active" : ""}" data-ws-tw-msg-dir="inbound">Inbound (${inboundCount})</button>
      <button type="button" class="ws-el-chip${f.direction === "outbound" ? " is-active" : ""}" data-ws-tw-msg-dir="outbound">Outbound (${outboundCount})</button>
    </div>
    <div class="ws-el-toolbar" style="grid-template-columns: minmax(220px, 1fr) auto;">
      <input id="ws-tw-msg-search" type="search" value="${escapeHtml(f.search)}" placeholder="Search phone, message body, SID, error code…" aria-label="Search Twilio SMS messages" />
      <button type="button" class="ghost small" id="ws-tw-msg-clear"${hasFilters ? "" : " disabled"}>Clear</button>
    </div>
    <p class="meta" style="margin: 0 0 0.5rem; font-size: 0.78rem;">Showing ${filtered.length}${filtered.length !== all.length ? ` of ${all.length}` : ""} recent message${filtered.length === 1 ? "" : "s"}</p>
    <div class="ws-el-split">
      <div class="ws-el-queue">${queueHtml}</div>
      <div class="ws-el-inspector">${inspectorHtml}</div>
    </div>
  `;
}

function renderWorkspaceTwilioAlertsTabHtml() {
  const st = workspaceTwilioState;
  const all = st.alerts || [];
  const filtered = workspaceTwilioFilteredAlerts();
  if (filtered.length && !filtered.some((a) => a.sid === st.selectedAlertSid)) {
    st.selectedAlertSid = filtered[0].sid;
  } else if (!filtered.length) {
    st.selectedAlertSid = null;
  }
  if (st.selectedAlertSid && !st.alertDetails[st.selectedAlertSid] && !st.alertDetailLoading[st.selectedAlertSid] && !st.alertDetailError[st.selectedAlertSid]) {
    queueMicrotask(() => loadWorkspaceTwilioAlertDetail(st.selectedAlertSid));
  }

  const errorCount = all.filter((a) => String(a.log_level || "").toLowerCase() === "error").length;
  const warningCount = all.filter((a) => String(a.log_level || "").toLowerCase() === "warning").length;
  const f = st.alertFilters;
  const hasFilters = Boolean(f.search || f.level);
  const selected = filtered.find((a) => a.sid === st.selectedAlertSid) || null;
  const fullAlert = selected ? st.alertDetails[selected.sid] || selected : null;
  const detailLoading = selected ? Boolean(st.alertDetailLoading[selected.sid]) : false;

  const queueHtml = !filtered.length
    ? `<div class="ws-el-pane-state"><p class="empty">${all.length ? "No alerts match the active filters." : "No recent Twilio Monitor alerts — account is clean."}</p></div>`
    : filtered
        .map((a) => {
          const isWarn = String(a.log_level || "").toLowerCase() === "warning";
          const tone = isWarn ? "pending" : "failed";
          const hint = twErrorHint(a.error_code);
          const isSelected = a.sid === st.selectedAlertSid;
          return `
            <button type="button" class="ws-el-queue-item is-${tone}${isSelected ? " is-selected" : ""}" data-ws-tw-select-alert="${escapeHtml(a.sid)}" aria-current="${isSelected ? "true" : "false"}">
              <div class="ws-el-queue-top">
                <span class="ws-el-queue-title">Error ${escapeHtml(a.error_code || "Alert")}</span>
                <span class="badge ${tone}">${escapeHtml(a.log_level || "error")}</span>
              </div>
              <div class="ws-el-queue-meta">
                <span>${escapeHtml(twFormatDate(a.date_generated || a.date_created))}</span>
                ${a.resource_sid ? `<span class="mono">${escapeHtml(a.resource_sid)}</span>` : ""}
              </div>
              ${hint ? `<div class="ws-el-queue-err">${escapeHtml(hint)}</div>` : ""}
            </button>
          `;
        })
        .join("");

  const inspectorHtml = !fullAlert
    ? `<div class="ws-el-inspector-empty"><p class="meta">Select a Twilio Monitor alert to inspect the full diagnostic payload and webhook details.</p></div>`
    : (() => {
        const isWarn = String(fullAlert.log_level || "").toLowerCase() === "warning";
        const tone = isWarn ? "pending" : "failed";
        const hint = twErrorHint(fullAlert.error_code);
        const decoded = twDecodeAlertText(fullAlert.alert_text);
        const linkedCall = fullAlert.resource_sid
          ? (st.calls || []).find((c) => c.sid === fullAlert.resource_sid)
          : null;
        const linkedMsg = fullAlert.resource_sid
          ? (st.messages || []).find((m) => m.sid === fullAlert.resource_sid)
          : null;
        return `
          <div class="ws-el-inspector-head">
            <div class="ws-el-inspector-title-block">
              <div class="ws-el-inspector-badges">
                <span class="badge ${tone}">${escapeHtml(fullAlert.log_level || "error")}</span>
                <span class="pill mono">Code ${escapeHtml(fullAlert.error_code || "—")}</span>
              </div>
              <h3 class="ws-el-inspector-title">Twilio Error ${escapeHtml(fullAlert.error_code || fullAlert.sid)}</h3>
            </div>
            <div class="ws-el-inspector-actions">
              <button type="button" class="ghost small" data-ws-tw-copy-id="${escapeHtml(fullAlert.sid)}">Copy SID</button>
              ${fullAlert.more_info ? `<a class="ghost small button-link" href="${escapeHtml(fullAlert.more_info)}" target="_blank" rel="noopener noreferrer">Twilio Docs ↗</a>` : ""}
              <a class="ghost small button-link" href="https://console.twilio.com/us1/monitor/logs/debugger/${encodeURIComponent(fullAlert.sid)}" target="_blank" rel="noopener noreferrer">Console ↗</a>
            </div>
          </div>

          ${
            hint
              ? `<div class="member-el-call-alert" role="alert">
                  <strong>Diagnostic summary</strong>
                  <div>${escapeHtml(hint)}</div>
                </div>`
              : ""
          }

          ${
            linkedCall || linkedMsg
              ? `<div style="margin-bottom: 0.65rem; display: flex; gap: 0.45rem; flex-wrap: wrap;">
                  ${linkedCall ? `<button type="button" class="ghost small" data-ws-tw-jump-call="${escapeHtml(linkedCall.sid)}">Inspect linked Call (${escapeHtml(linkedCall.to || linkedCall.sid)}) →</button>` : ""}
                  ${linkedMsg ? `<button type="button" class="ghost small" data-ws-tw-jump-msg="${escapeHtml(linkedMsg.sid)}">Inspect linked SMS (${escapeHtml(linkedMsg.to || linkedMsg.sid)}) →</button>` : ""}
                </div>`
              : ""
          }

          <div class="ws-el-details-box">
            <div class="member-el-detail-label">Alert Details${detailLoading ? " (loading full payload…)" : ""}</div>
            <div class="ws-el-facts-grid">
              <div class="ws-el-fact"><span class="meta">Alert SID</span><span class="mono" style="word-break: break-all;">${escapeHtml(fullAlert.sid)}</span></div>
              <div class="ws-el-fact"><span class="meta">Resource SID</span><span class="mono" style="word-break: break-all;">${escapeHtml(fullAlert.resource_sid || "—")}</span></div>
              <div class="ws-el-fact"><span class="meta">Generated</span><span>${escapeHtml(twFormatDate(fullAlert.date_generated || fullAlert.date_created))}</span></div>
              <div class="ws-el-fact"><span class="meta">Log level</span><span>${escapeHtml(fullAlert.log_level || "—")}</span></div>
              ${fullAlert.request_url ? `<div class="ws-el-fact" style="grid-column: 1 / -1;"><span class="meta">Request</span><span class="mono" style="word-break: break-all;">${escapeHtml(`${fullAlert.request_method || "GET"} ${fullAlert.request_url}`)}</span></div>` : ""}
            </div>
            ${decoded ? `<pre class="ws-tw-alert-pre">${escapeHtml(decoded)}</pre>` : ""}
            ${fullAlert.response_body ? `<div class="member-el-detail-label" style="margin-top: 0.65rem;">Webhook Response Body</div><pre class="ws-tw-alert-pre">${escapeHtml(fullAlert.response_body)}</pre>` : ""}
          </div>
        `;
      })();

  return `
    <div class="ws-el-quick-bar" role="group" aria-label="Filter Twilio Monitor alerts">
      <button type="button" class="ws-el-chip${!f.level ? " is-active" : ""}" data-ws-tw-alert-level="">All (${all.length})</button>
      <button type="button" class="ws-el-chip is-danger${f.level === "error" ? " is-active" : ""}" data-ws-tw-alert-level="error">Errors (${errorCount})</button>
      <button type="button" class="ws-el-chip${f.level === "warning" ? " is-active" : ""}" data-ws-tw-alert-level="warning">Warnings (${warningCount})</button>
    </div>
    <div class="ws-el-toolbar" style="grid-template-columns: minmax(220px, 1fr) auto;">
      <input id="ws-tw-alert-search" type="search" value="${escapeHtml(f.search)}" placeholder="Search error code, resource SID, webhook URL…" aria-label="Search Twilio error logs" />
      <button type="button" class="ghost small" id="ws-tw-alert-clear"${hasFilters ? "" : " disabled"}>Clear</button>
    </div>
    <p class="meta" style="margin: 0 0 0.5rem; font-size: 0.78rem;">Showing ${filtered.length}${filtered.length !== all.length ? ` of ${all.length}` : ""} recent alert${filtered.length === 1 ? "" : "s"}</p>
    <div class="ws-el-split">
      <div class="ws-el-queue">${queueHtml}</div>
      <div class="ws-el-inspector">${inspectorHtml}</div>
    </div>
  `;
}

function renderWorkspaceTwilioNumbersTabHtml() {
  const st = workspaceTwilioState;
  const numbers = st.numbers || [];
  const acct = st.account;
  const elevenLabsAvailable = ctx.isWorkspaceAppAvailable("elevenlabs");

  const routingBadge = (routing) => {
    if (routing === "elevenlabs") return `<span class="badge running">ElevenLabs</span>`;
    if (routing === "studio") return `<span class="pill">Twilio Studio</span>`;
    if (routing === "webhook") return `<span class="pill">Custom Webhook</span>`;
    return `<span class="pill">Unrouted</span>`;
  };

  const numbersHtml = !numbers.length
    ? `<p class="empty">No Twilio phone numbers found on this account.</p>`
    : `<div class="ws-el-agents-grid">
        ${numbers
          .map(
            (n) => `
              <div class="ws-el-agent-card">
                <div class="ws-el-agent-head">
                  <div>
                    <div style="display: flex; align-items: center; gap: 0.45rem; flex-wrap: wrap;">
                      <strong class="mono">${escapeHtml(n.phone_number)}</strong>
                      ${n.is_default ? `<span class="badge running">Default line</span>` : ""}
                      ${routingBadge(n.routing)}
                    </div>
                    <div class="meta" style="font-size: 0.76rem; margin-top: 0.15rem;">${escapeHtml(n.friendly_name || n.sid)}</div>
                  </div>
                  <div style="display: flex; gap: 0.35rem; flex-wrap: wrap;">
                    <button type="button" class="ghost small" data-ws-tw-quick-sms="${escapeHtml(n.phone_number)}">SMS</button>
                    <button type="button" class="ghost small" data-ws-tw-quick-call="${escapeHtml(n.phone_number)}">Call</button>
                    ${
                      n.routing === "elevenlabs" && elevenLabsAvailable
                        ? `<button type="button" class="ghost small" data-ws-open-app="elevenlabs">ElevenLabs →</button>`
                        : ""
                    }
                  </div>
                </div>
                <div class="ws-el-agent-rows">
                  <div class="ws-el-agent-row">
                    <span class="meta">Capabilities</span>
                    <span style="display: inline-flex; gap: 0.3rem; flex-wrap: wrap;">
                      ${n.voice ? `<span class="pill">Voice</span>` : ""}
                      ${n.sms ? `<span class="pill">SMS</span>` : ""}
                      ${n.mms ? `<span class="pill">MMS</span>` : ""}
                    </span>
                  </div>
                  <div class="ws-el-agent-row">
                    <span class="meta">Voice URL</span>
                    <span class="ws-tw-webhook-url">${escapeHtml(n.voice_url || "—")}</span>
                  </div>
                  <div class="ws-el-agent-row">
                    <span class="meta">SMS URL</span>
                    <span class="ws-tw-webhook-url">${escapeHtml(n.sms_url || "—")}</span>
                  </div>
                  ${
                    n.status_callback
                      ? `<div class="ws-el-agent-row">
                          <span class="meta">Status callback</span>
                          <span class="ws-tw-webhook-url">${escapeHtml(n.status_callback)}</span>
                        </div>`
                      : ""
                  }
                  <div class="ws-el-agent-row">
                    <span class="meta">Number SID</span>
                    <span class="mono" style="font-size: 0.74rem;">${escapeHtml(n.sid)}</span>
                  </div>
                </div>
              </div>
            `,
          )
          .join("")}
      </div>`;

  const profiles = Array.isArray(acct?.trust_hub_profiles) ? acct.trust_hub_profiles : [];
  const accountHtml = acct
    ? `
      <div class="ws-tw-account-card">
        <div class="ws-el-agent-head" style="margin-bottom: 0.65rem;">
          <div>
            <strong>Account &amp; Trust Hub Compliance</strong>
            <div class="meta" style="font-size: 0.76rem; margin-top: 0.1rem;">${escapeHtml(acct.friendly_name || acct.account_sid)}</div>
          </div>
          <div style="display: flex; gap: 0.4rem; flex-wrap: wrap;">
            <button type="button" class="ghost small" data-ws-tw-copy-id="${escapeHtml(acct.account_sid)}">Copy Account SID</button>
            <a class="ghost small button-link" href="https://console.twilio.com/us1/account/trust-hub/customer-profiles" target="_blank" rel="noopener noreferrer">Trust Hub ↗</a>
          </div>
        </div>
        <div class="ws-el-facts-grid">
          <div class="ws-el-fact"><span class="meta">Account SID</span><span class="mono">${escapeHtml(acct.account_sid)}</span></div>
          <div class="ws-el-fact"><span class="meta">Status &amp; Type</span><span><span class="badge ${String(acct.status).toLowerCase() === "active" ? "running" : "pending"}">${escapeHtml(acct.status)}</span> <span class="pill">${escapeHtml(acct.type)}</span></span></div>
          <div class="ws-el-fact"><span class="meta">Balance</span><span class="mono" style="font-weight: 600;">${escapeHtml(twFormatBalance(acct.balance, acct.currency))}</span></div>
          <div class="ws-el-fact"><span class="meta">Default team line</span><span class="mono">${escapeHtml(acct.default_phone_number || "Not set")}</span></div>
        </div>
        <div class="member-el-detail-label" style="margin-top: 0.85rem;">Trust Hub Customer Profiles (${profiles.length})</div>
        ${
          profiles.length
            ? `<div class="ws-el-eval-list">
                ${profiles
                  .map((p) => {
                    const approved = String(p.status || "").toLowerCase().includes("approved");
                    return `
                      <div class="ws-el-eval-row">
                        <span><strong>${escapeHtml(p.friendly_name)}</strong> <span class="meta mono" style="font-size: 0.74rem;">${escapeHtml(p.sid)}</span></span>
                        <span class="badge ${approved ? "running" : "pending"}">${escapeHtml(p.status)}</span>
                      </div>
                    `;
                  })
                  .join("")}
              </div>`
            : `<p class="meta" style="margin: 0.35rem 0 0;">No Trust Hub Customer Profiles returned for this account.</p>`
        }
      </div>
    `
    : "";

  return `${numbersHtml}${accountHtml}`;
}

function renderWorkspaceTwilioApp() {
  if (!mountEl) return;
  const st = workspaceTwilioState;
  const acct = st.account;
  const numbers = st.numbers || [];
  const calls = st.calls || [];
  const messages = st.messages || [];
  const alerts = st.alerts || [];

  const completedCalls = calls.filter((c) => twCallStatusTone(c.status) === "running").length;
  const callRate = calls.length ? Math.round((completedCalls / calls.length) * 100) : null;
  const failedMsgs = messages.filter((m) => twMsgStatusTone(m.status, m.error_code) === "failed").length;
  const errorAlerts = alerts.filter((a) => String(a.log_level || "").toLowerCase() === "error").length;
  const elevenLabsLines = numbers.filter((n) => n.routing === "elevenlabs").length;
  const approvedProfiles = (acct?.trust_hub_profiles || []).filter((p) =>
    String(p.status || "").toLowerCase().includes("approved"),
  ).length;
  const updatedText = st.lastUpdatedAt
    ? `Updated ${new Date(st.lastUpdatedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" })}`
    : "";

  let tabBody = "";
  if (st.loading && !st.loaded) {
    tabBody = `<p class="meta" style="margin-top: 0.75rem;">Loading Twilio account, phone lines, calls, SMS messages, and Monitor alerts…</p>`;
  } else if (st.tab === "messages") {
    tabBody = renderWorkspaceTwilioMessagesTabHtml();
  } else if (st.tab === "alerts") {
    tabBody = renderWorkspaceTwilioAlertsTabHtml();
  } else if (st.tab === "numbers") {
    tabBody = renderWorkspaceTwilioNumbersTabHtml();
  } else {
    tabBody = renderWorkspaceTwilioCallsTabHtml();
  }

  mountEl.innerHTML = `
    <section class="panel" aria-labelledby="ws-tw-title">
      <div class="panel-head">
        <div>
          <div class="ws-app-breadcrumb">
            <button type="button" class="link-btn" data-ws-apps-home>← Apps</button>
            <span class="meta">/</span>
            <span class="badge running">${escapeHtml(acct ? `${acct.status} · ${acct.type}` : "Connected")}</span>
            ${acct?.friendly_name ? `<span class="meta">· ${escapeHtml(acct.friendly_name)}</span>` : ""}
            ${updatedText ? `<span class="meta">· ${escapeHtml(updatedText)}</span>` : ""}
          </div>
          <h2 id="ws-tw-title" style="margin-top: 0.25rem;">Twilio</h2>
          <p class="meta">Account balance, Trust Hub compliance, phone numbers &amp; webhooks, voice calls, SMS delivery, and Monitor error logs.</p>
        </div>
        <div class="actions" style="flex-wrap: wrap;">
          <button type="button" class="primary small" id="ws-tw-sms-toggle">${st.drawer.mode === "sms" ? "Hide SMS" : "Send SMS"}</button>
          <button type="button" class="ghost small" id="ws-tw-call-toggle">${st.drawer.mode === "call" ? "Hide call" : "Test call"}</button>
          <a class="ghost small button-link" href="https://console.twilio.com/" target="_blank" rel="noopener noreferrer">Open Console ↗</a>
        </div>
      </div>

      ${renderWorkspaceTwilioDrawerHtml()}

      ${st.error ? `<div class="member-el-call-alert" role="alert" style="margin-bottom: 0.85rem;"><strong>Could not refresh Twilio</strong><div>${escapeHtml(st.error)}</div></div>` : ""}

      <div class="emp-analytics-kpis emp-exec-kpis" style="margin-bottom: 1rem;">
        <button type="button" class="emp-kpi ws-el-kpi-btn${st.tab === "numbers" ? " is-active" : ""}" data-ws-tw-tab="numbers">
          <span class="meta">Account balance</span>
          <strong class="mono">${escapeHtml(acct ? twFormatBalance(acct.balance, acct.currency) : "—")}</strong>
          <span class="meta">${approvedProfiles > 0 ? `${approvedProfiles} Trust Hub profile${approvedProfiles === 1 ? "" : "s"} approved` : acct?.friendly_name || "Loading account…"}</span>
        </button>
        <button type="button" class="emp-kpi ws-el-kpi-btn" data-ws-tw-tab="numbers">
          <span class="meta">Phone numbers</span>
          <strong>${numbers.length}</strong>
          <span class="meta">${elevenLabsLines > 0 ? `${elevenLabsLines} linked to ElevenLabs` : acct?.default_phone_number || "No default line set"}</span>
        </button>
        <button type="button" class="emp-kpi ws-el-kpi-btn${st.tab === "calls" ? " is-active" : ""}" data-ws-tw-tab="calls">
          <span class="meta">Voice calls</span>
          <strong>${calls.length}</strong>
          <span class="meta">${callRate != null ? `${callRate}% completed (${completedCalls}/${calls.length})` : "No recent calls"}</span>
          ${
            callRate != null
              ? `<div class="ws-el-health-bar" style="margin-top: 0.35rem;">
                  <span class="is-ok" style="width: ${callRate}%;"></span>
                  ${completedCalls < calls.length ? `<span class="is-fail" style="width: ${100 - callRate}%;"></span>` : ""}
                </div>`
              : ""
          }
        </button>
        <button type="button" class="emp-kpi ws-el-kpi-btn${st.tab === "alerts" ? " is-active" : ""}" data-ws-tw-tab="alerts">
          <span class="meta">Monitor alerts</span>
          <strong${errorAlerts > 0 ? ' style="color: #b42318;"' : ""}>${alerts.length}</strong>
          <span class="meta">${messages.length} SMS (${failedMsgs} undelivered) · click for logs</span>
        </button>
      </div>

      <div class="wh-tabs" role="tablist" aria-label="Twilio views">
        <button type="button" role="tab" class="wh-tab${st.tab === "calls" ? " is-active" : ""}" aria-selected="${st.tab === "calls" ? "true" : "false"}" data-ws-tw-tab="calls">Voice Calls (${calls.length})</button>
        <button type="button" role="tab" class="wh-tab${st.tab === "messages" ? " is-active" : ""}" aria-selected="${st.tab === "messages" ? "true" : "false"}" data-ws-tw-tab="messages">SMS Messages (${messages.length})</button>
        <button type="button" role="tab" class="wh-tab${st.tab === "alerts" ? " is-active" : ""}" aria-selected="${st.tab === "alerts" ? "true" : "false"}" data-ws-tw-tab="alerts">Error Logs (${alerts.length})</button>
        <button type="button" role="tab" class="wh-tab${st.tab === "numbers" ? " is-active" : ""}" aria-selected="${st.tab === "numbers" ? "true" : "false"}" data-ws-tw-tab="numbers">Phone Numbers &amp; Account (${numbers.length})</button>
      </div>

      ${tabBody}
    </section>
  `;
}

async function loadWorkspaceTwilioApp({ force = false, silent = false } = {}) {
  const st = workspaceTwilioState;
  if (st.teamId !== ctx.getTeamId()) {
    resetWorkspaceTwilioState(ctx.getTeamId());
  }
  if (st.loading) return;
  if (st.loaded && !force) {
    renderWorkspaceTwilioApp();
    return;
  }
  st.loading = true;
  st.error = "";
  if (!silent) renderWorkspaceTwilioApp();
  try {
    const [overview, callsRes, msgsRes, alertsRes] = await Promise.all([
      ctx.api("/api/twilio/overview"),
      ctx.api("/api/twilio/calls?limit=50").catch((err) => {
        console.warn("[twilio] failed to load calls:", err);
        return { calls: [] };
      }),
      ctx.api("/api/twilio/messages?limit=50").catch((err) => {
        console.warn("[twilio] failed to load messages:", err);
        return { messages: [] };
      }),
      ctx.api("/api/twilio/alerts?limit=50").catch((err) => {
        console.warn("[twilio] failed to load alerts:", err);
        return { alerts: [] };
      }),
    ]);
    st.account = overview.account || null;
    st.ttsVoices = Array.isArray(overview.tts_voices) ? overview.tts_voices : st.ttsVoices;
    if (overview.default_tts_voice) st.defaultTtsVoice = overview.default_tts_voice;
    st.numbers = Array.isArray(overview.numbers) ? overview.numbers : [];
    st.calls = Array.isArray(callsRes.calls) ? callsRes.calls : [];
    st.messages = Array.isArray(msgsRes.messages) ? msgsRes.messages : [];
    st.alerts = Array.isArray(alertsRes.alerts) ? alertsRes.alerts : [];
    st.loaded = true;
    st.lastUpdatedAt = Date.now();
    st.error = "";
  } catch (err) {
    st.error = err.message || "Failed to load Twilio data.";
    st.loaded = true;
  } finally {
    st.loading = false;
    if (isMounted) {
      renderWorkspaceTwilioApp();
    }
  }
}

async function loadWorkspaceTwilioAlertDetail(alertSid) {
  const st = workspaceTwilioState;
  if (!alertSid || st.alertDetails[alertSid] || st.alertDetailLoading[alertSid]) return;
  st.alertDetailLoading[alertSid] = true;
  st.alertDetailError[alertSid] = "";
  if (isMounted && st.tab === "alerts") {
    renderWorkspaceTwilioApp();
  }
  try {
    const payload = await ctx.api(`/api/twilio/alerts/${encodeURIComponent(alertSid)}`);
    if (payload.alert) st.alertDetails[alertSid] = payload.alert;
  } catch (err) {
    st.alertDetailError[alertSid] = err.message || "Could not load alert details.";
  } finally {
    st.alertDetailLoading[alertSid] = false;
    if (isMounted && st.tab === "alerts") {
      renderWorkspaceTwilioApp();
    }
  }
}

async function submitWorkspaceTwilioDrawer() {
  const st = workspaceTwilioState;
  const d = st.drawer;
  if (d.submitting || !d.mode) return;
  const isSms = d.mode === "sms";
  const from = document.getElementById("ws-tw-drawer-from")?.value || "";
  const rawTo = document.getElementById("ws-tw-drawer-to")?.value || "";
  const body = document.getElementById("ws-tw-drawer-body")?.value || "";
  const voice = !isSms ? (document.getElementById("ws-tw-drawer-voice")?.value || st.defaultTtsVoice || "") : "";
  const to = normalizeWorkspaceDialNumber(rawTo);

  d.from = from;
  d.to = to || rawTo;
  d.body = body;
  if (!isSms && voice) {
    d.voice = voice;
    saveTwilioVoice(voice);
  }
  d.error = "";
  d.result = null;

  if (!to || !/^\+[1-9]\d{9,14}$/.test(to)) {
    d.error = "Enter a valid phone number in E.164 format (for US numbers, include +1, e.g. +17862173303).";
    renderWorkspaceTwilioApp();
    return;
  }
  if (!body.trim()) {
    d.error = isSms ? "Enter an SMS message to send." : "Enter a spoken message for the test call.";
    renderWorkspaceTwilioApp();
    return;
  }

  d.submitting = true;
  renderWorkspaceTwilioApp();
  try {
    const endpoint = isSms ? "/api/twilio/messages/send" : "/api/twilio/calls/place";
    const reqBody = isSms
      ? { to, from: from || undefined, body: body.trim() }
      : { to, from: from || undefined, message: body.trim(), voice: voice || undefined };
    const payload = await ctx.api(endpoint, {
      method: "POST",
      body: JSON.stringify(reqBody),
    });
    if (payload.ok === false) {
      throw new Error(payload.error || "Twilio request failed.");
    }
    d.result = payload.result || { status: "queued", from, to };
    ctx.toast(isSms ? `SMS sent to ${to}` : `Calling ${to}…`);
    if (isSms) {
      st.tab = "messages";
      if (d.result?.sid) st.selectedMessageSid = d.result.sid;
    } else {
      st.tab = "calls";
      if (d.result?.sid) st.selectedCallSid = d.result.sid;
    }
    await loadWorkspaceTwilioApp({ force: true, silent: true });
  } catch (err) {
    d.error = err.message || "Twilio request failed.";
    await loadWorkspaceTwilioApp({ force: true, silent: true }).catch(() => {});
  } finally {
    d.submitting = false;
    if (isMounted) {
      renderWorkspaceTwilioApp();
    }
  }
}

// ---------------------------------------------------------------------------
// Workspace Apps → GitHub
// ---------------------------------------------------------------------------

function mountTwilioWorkspace(container, hostCtx) {
  ctx = hostCtx;
  mountEl = container;
  isMounted = true;
  const ac = new AbortController();
  const { signal } = ac;

  container.addEventListener("click", (e) => {
      if (e.target.closest?.("#ws-tw-sms-toggle")) {
    const d = workspaceTwilioState.drawer;
    d.mode = d.mode === "sms" ? "" : "sms";
    d.error = "";
    d.result = null;
    renderWorkspaceTwilioApp();
    if (d.mode) document.getElementById("ws-tw-drawer-to")?.focus();
    return;
  }

  if (e.target.closest?.("#ws-tw-call-toggle")) {
    const d = workspaceTwilioState.drawer;
    d.mode = d.mode === "call" ? "" : "call";
    d.error = "";
    d.result = null;
    renderWorkspaceTwilioApp();
    if (d.mode) document.getElementById("ws-tw-drawer-to")?.focus();
    return;
  }

  if (e.target.closest?.("#ws-tw-drawer-close")) {
    workspaceTwilioState.drawer.mode = "";
    renderWorkspaceTwilioApp();
    return;
  }

  const twQuickSms = e.target.closest?.("[data-ws-tw-quick-sms]");
  if (twQuickSms) {
    const num = twQuickSms.getAttribute("data-ws-tw-quick-sms") || "";
    workspaceTwilioState.drawer.mode = "sms";
    workspaceTwilioState.drawer.from = num;
    workspaceTwilioState.drawer.error = "";
    workspaceTwilioState.drawer.result = null;
    renderWorkspaceTwilioApp();
    document.getElementById("ws-tw-drawer-to")?.focus();
    return;
  }

  const twQuickCall = e.target.closest?.("[data-ws-tw-quick-call]");
  if (twQuickCall) {
    const num = twQuickCall.getAttribute("data-ws-tw-quick-call") || "";
    workspaceTwilioState.drawer.mode = "call";
    workspaceTwilioState.drawer.from = num;
    workspaceTwilioState.drawer.error = "";
    workspaceTwilioState.drawer.result = null;
    renderWorkspaceTwilioApp();
    document.getElementById("ws-tw-drawer-to")?.focus();
    return;
  }

  const twTabBtn = e.target.closest?.("[data-ws-tw-tab]");
  if (twTabBtn) {
    const nextTab = twTabBtn.getAttribute("data-ws-tw-tab");
    if (nextTab && workspaceTwilioState.tab !== nextTab) {
      workspaceTwilioState.tab = nextTab;
      renderWorkspaceTwilioApp();
    }
    return;
  }

  if (e.target.closest?.("[data-ws-tw-call-reset]")) {
    workspaceTwilioState.callFilters.status = "";
    workspaceTwilioState.callFilters.direction = "";
    renderWorkspaceTwilioApp();
    return;
  }
  const twCallStatus = e.target.closest?.("[data-ws-tw-call-status]");
  if (twCallStatus) {
    workspaceTwilioState.callFilters.status = twCallStatus.getAttribute("data-ws-tw-call-status") || "";
    renderWorkspaceTwilioApp();
    return;
  }
  const twCallDir = e.target.closest?.("[data-ws-tw-call-dir]");
  if (twCallDir) {
    workspaceTwilioState.callFilters.direction = twCallDir.getAttribute("data-ws-tw-call-dir") || "";
    renderWorkspaceTwilioApp();
    return;
  }
  if (e.target.closest?.("#ws-tw-call-clear")) {
    workspaceTwilioState.callFilters = { search: "", status: "", direction: "" };
    renderWorkspaceTwilioApp();
    return;
  }
  const twSelectCall = e.target.closest?.("[data-ws-tw-select-call]");
  if (twSelectCall) {
    workspaceTwilioState.selectedCallSid = twSelectCall.getAttribute("data-ws-tw-select-call");
    renderWorkspaceTwilioApp();
    return;
  }

  if (e.target.closest?.("[data-ws-tw-msg-reset]")) {
    workspaceTwilioState.msgFilters.status = "";
    workspaceTwilioState.msgFilters.direction = "";
    renderWorkspaceTwilioApp();
    return;
  }
  const twMsgStatus = e.target.closest?.("[data-ws-tw-msg-status]");
  if (twMsgStatus) {
    workspaceTwilioState.msgFilters.status = twMsgStatus.getAttribute("data-ws-tw-msg-status") || "";
    renderWorkspaceTwilioApp();
    return;
  }
  const twMsgDir = e.target.closest?.("[data-ws-tw-msg-dir]");
  if (twMsgDir) {
    workspaceTwilioState.msgFilters.direction = twMsgDir.getAttribute("data-ws-tw-msg-dir") || "";
    renderWorkspaceTwilioApp();
    return;
  }
  if (e.target.closest?.("#ws-tw-msg-clear")) {
    workspaceTwilioState.msgFilters = { search: "", status: "", direction: "" };
    renderWorkspaceTwilioApp();
    return;
  }
  const twSelectMsg = e.target.closest?.("[data-ws-tw-select-msg]");
  if (twSelectMsg) {
    workspaceTwilioState.selectedMessageSid = twSelectMsg.getAttribute("data-ws-tw-select-msg");
    renderWorkspaceTwilioApp();
    return;
  }

  const twAlertLevel = e.target.closest?.("[data-ws-tw-alert-level]");
  if (twAlertLevel) {
    workspaceTwilioState.alertFilters.level = twAlertLevel.getAttribute("data-ws-tw-alert-level") || "";
    renderWorkspaceTwilioApp();
    return;
  }
  if (e.target.closest?.("#ws-tw-alert-clear")) {
    workspaceTwilioState.alertFilters = { search: "", level: "" };
    renderWorkspaceTwilioApp();
    return;
  }
  const twSelectAlert = e.target.closest?.("[data-ws-tw-select-alert]");
  if (twSelectAlert) {
    const sid = twSelectAlert.getAttribute("data-ws-tw-select-alert");
    workspaceTwilioState.selectedAlertSid = sid;
    renderWorkspaceTwilioApp();
    if (sid) loadWorkspaceTwilioAlertDetail(sid);
    return;
  }

  const twJumpAlert = e.target.closest?.("[data-ws-tw-jump-alert]");
  if (twJumpAlert) {
    const sid = twJumpAlert.getAttribute("data-ws-tw-jump-alert");
    workspaceTwilioState.tab = "alerts";
    workspaceTwilioState.alertFilters = { search: "", level: "" };
    workspaceTwilioState.selectedAlertSid = sid;
    renderWorkspaceTwilioApp();
    if (sid) loadWorkspaceTwilioAlertDetail(sid);
    return;
  }

  const twJumpCall = e.target.closest?.("[data-ws-tw-jump-call]");
  if (twJumpCall) {
    const sid = twJumpCall.getAttribute("data-ws-tw-jump-call");
    workspaceTwilioState.tab = "calls";
    workspaceTwilioState.callFilters = { search: "", status: "", direction: "" };
    workspaceTwilioState.selectedCallSid = sid;
    renderWorkspaceTwilioApp();
    return;
  }

  const twJumpMsg = e.target.closest?.("[data-ws-tw-jump-msg]");
  if (twJumpMsg) {
    const sid = twJumpMsg.getAttribute("data-ws-tw-jump-msg");
    workspaceTwilioState.tab = "messages";
    workspaceTwilioState.msgFilters = { search: "", status: "", direction: "" };
    workspaceTwilioState.selectedMessageSid = sid;
    renderWorkspaceTwilioApp();
    return;
  }

  const twCopyId = e.target.closest?.("[data-ws-tw-copy-id]");
  if (twCopyId) {
    const sid = twCopyId.getAttribute("data-ws-tw-copy-id");
    if (sid) {
      ctx.copyText(sid)
        .then(() => ctx.toast("Twilio SID copied"))
        .catch(() => ctx.toast("Could not copy SID", true));
    }
    return;
  }

  }, { signal });

  container.addEventListener("input", (e) => {
    if (e.target?.id === "ws-tw-call-search") {
      const pos = e.target.selectionStart;
      workspaceTwilioState.callFilters.search = e.target.value || "";
      renderWorkspaceTwilioApp();
      const el = document.getElementById("ws-tw-call-search");
      if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch {} }
    } else if (e.target?.id === "ws-tw-msg-search") {
      const pos = e.target.selectionStart;
      workspaceTwilioState.msgFilters.search = e.target.value || "";
      renderWorkspaceTwilioApp();
      const el = document.getElementById("ws-tw-msg-search");
      if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch {} }
    } else if (e.target?.id === "ws-tw-alert-search") {
      const pos = e.target.selectionStart;
      workspaceTwilioState.alertFilters.search = e.target.value || "";
      renderWorkspaceTwilioApp();
      const el = document.getElementById("ws-tw-alert-search");
      if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch {} }
    } else if (e.target?.id === "ws-tw-drawer-body") {
      workspaceTwilioState.drawer.body = e.target.value || "";
      const counter = document.getElementById("ws-tw-sms-counter");
      if (counter) {
        const len = workspaceTwilioState.drawer.body.length;
        const segs = len === 0 ? 0 : Math.ceil(len / 160);
        counter.textContent = `(${len} chars · ${segs} segment${segs === 1 ? "" : "s"})`;
      }
    }
  }, { signal });

  container.addEventListener("change", (e) => {
    if (e.target?.id === "ws-tw-drawer-voice") {
      workspaceTwilioState.drawer.voice = e.target.value || "";
      saveTwilioVoice(workspaceTwilioState.drawer.voice);
    }
  }, { signal });

  container.addEventListener("submit", (e) => {
    if (e.target?.id === "ws-tw-drawer-form") {
      e.preventDefault();
      submitWorkspaceTwilioDrawer();
    }
  }, { signal });

  loadWorkspaceTwilioApp();

  return {
    unmount() {
      isMounted = false;
      mountEl = null;
      ac.abort();
    },
  };
}

export default {
  id: "twilio",

  teamSettings: {
    title: "Twilio Mobile Number credentials",
    introHtml: `<p class="meta">Connect a Twilio mobile/local number (E.164 format like <span class="mono">+15551234567</span>) so members and workflows can send/read SMS messages, place voice calls, and pair the number with ElevenLabs voice agents.</p>`,
    isConfigured: (secrets) =>
      Boolean(secrets.TWILIO_ACCOUNT_SID && secrets.TWILIO_AUTH_TOKEN && secrets.TWILIO_PHONE_NUMBER),
    statusText: (secrets) => {
      const sidConfigured = Boolean(secrets.TWILIO_ACCOUNT_SID);
      const tokenConfigured = Boolean(secrets.TWILIO_AUTH_TOKEN);
      const phoneVal = secrets.TWILIO_PHONE_NUMBER_VALUE || "";
      if (sidConfigured && tokenConfigured && Boolean(phoneVal)) {
        return `Twilio connected · mobile number ${phoneVal}.`;
      }
      if (sidConfigured && tokenConfigured) {
        return "Account SID and Auth Token saved. Add TWILIO_PHONE_NUMBER (+1…) for your team's mobile number.";
      }
      return "Add your Twilio Account SID, Auth Token, and mobile phone number (+1…) for SMS and voice calls.";
    },
    fields: [
      {
        key: "TWILIO_ACCOUNT_SID",
        label: "TWILIO_ACCOUNT_SID",
        type: "text",
        valueKey: "TWILIO_ACCOUNT_SID_VALUE",
        placeholder: "ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      },
      {
        key: "TWILIO_AUTH_TOKEN",
        label: "TWILIO_AUTH_TOKEN",
        type: "password",
        placeholder: "Twilio Auth Token",
        configuredKey: "TWILIO_AUTH_TOKEN",
        trim: false,
      },
      {
        key: "TWILIO_PHONE_NUMBER",
        label: "TWILIO_PHONE_NUMBER (mobile number in E.164)",
        type: "text",
        valueKey: "TWILIO_PHONE_NUMBER_VALUE",
        placeholder: "+15551234567",
      },
    ],
    validateEndpoint: "/api/team-settings/secrets/twilio/validate",
    validateLabel: "Validate credentials",
    validatingMessage: "Checking with Twilio…",
    formatValidation: (result, values, panel) => {
      const phoneInput = panel?.querySelector('[data-team-field="TWILIO_PHONE_NUMBER"]');
      if (phoneInput && !values.TWILIO_PHONE_NUMBER && result.owned_numbers?.length) {
        phoneInput.value = result.owned_numbers[0];
      }
      const ownedHint = result.owned_numbers?.length
        ? `numbers: ${result.owned_numbers.slice(0, 3).join(", ")}`
        : "no owned numbers found";
      const who = [result.friendly_name, result.status, ownedHint].filter(Boolean).join(" · ");
      return who ? `Valid (${result.source}): ${who}` : `Valid (${result.source})`;
    },
    formatValidationToast: (result) => {
      const ownedHint = result.owned_numbers?.length
        ? `numbers: ${result.owned_numbers.slice(0, 3).join(", ")}`
        : "no owned numbers found";
      const who = [result.friendly_name, result.status, ownedHint].filter(Boolean).join(" · ");
      return who ? `Twilio ok — ${who}` : "Twilio credentials ok";
    },
    docsLink: { label: "Open Twilio Console", href: "https://console.twilio.com/" },
    saveLabel: "Save Twilio",
    toastSaved: "Twilio credentials saved",
  },

  workspaceApp: {
    name: "Twilio",
    badge: "Telephony & SMS",
    tagline: "Account balance, Trust Hub compliance, phone numbers & webhooks, voice calls, SMS delivery, and Monitor error logs.",
    iconSvg: `<svg viewBox="0 0 20 20" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M2 3a1 1 0 011-1h2.153a1 1 0 01.986.836l.74 4.435a1 1 0 01-.54 1.06l-1.548.773a11.037 11.037 0 006.105 6.105l.774-1.548a1 1 0 011.059-.54l4.435.74a1 1 0 01.836.986V17a1 1 0 01-1 1h-2C7.82 18 2 12.18 2 5V3z"/></svg>`,
    mount: mountTwilioWorkspace,
    onTeamChange: resetWorkspaceTwilioState,
  },
};

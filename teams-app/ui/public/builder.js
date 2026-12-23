// In-app Teams Builder Studio:
// - Conversational interview (clickable Question Cards)
// - Creates shareable config under team/<id>/ (members, workflows)
// - Live workflow self-tests

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatTime(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

export function createBuilderStudio({ api, toast, navigate, teamHash, getTeamId }) {
  const state = {
    sessions: [],
    activeSessionId: null,
    session: null,
    members: [],
    workflows: [],
    enabledProviders: [],
    defaultProvider: "",
    defaultProviderLabel: "",
    busy: false,
    optimisticMessages: [],
    lastError: null,
    questionAnswers: {},
  };

  function el(id) {
    return document.getElementById(id);
  }

  function renderProviderSelector() {
    const select = el("builder-provider-select");
    if (!select) return;
    const prev = select.value;
    const defaultLabel = state.defaultProviderLabel || state.defaultProvider;
    const defaultOptionText = defaultLabel
      ? `Team default (${defaultLabel})`
      : "Team default provider";
    const options = [
      `<option value="">${esc(defaultOptionText)}</option>`,
      ...state.enabledProviders.map(
        (p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`,
      ),
    ];
    select.innerHTML = options.join("");
    if (prev && state.enabledProviders.some((p) => p.id === prev)) {
      select.value = prev;
    } else {
      select.value = "";
    }
  }

  async function refreshSideData() {
    const [teamRes, membersRes, workflowsRes] = await Promise.all([
      api("/api/team-settings").catch((err) => {
        console.warn("[builder] failed to load team settings:", err);
        return null;
      }),
      api("/api/members").catch((err) => {
        console.warn("[builder] failed to load members:", err);
        return { members: [] };
      }),
      api("/api/workflows").catch((err) => {
        console.warn("[builder] failed to load workflows:", err);
        return { workflows: [] };
      }),
    ]);
    if (teamRes?.team?.settings) {
      const settings = teamRes.team.settings;
      const enabledIds = Array.isArray(settings.enabled_providers) ? settings.enabled_providers : [];
      const registryList = Array.isArray(teamRes.all_providers)
        ? teamRes.all_providers
        : Array.isArray(teamRes.providers)
          ? teamRes.providers
          : [];
      const registryById = new Map(registryList.map((p) => [p.id, p]));
      state.defaultProvider = String(settings.default_provider || "");
      state.defaultProviderLabel =
        registryById.get(state.defaultProvider)?.label || state.defaultProvider;
      state.enabledProviders = enabledIds.map((id) => ({
        id,
        label: registryById.get(id)?.label || id,
      }));
    } else {
      state.defaultProvider = "";
      state.defaultProviderLabel = "";
      state.enabledProviders = [];
    }
    state.members = Array.isArray(membersRes.members) ? membersRes.members : [];
    state.workflows = Array.isArray(workflowsRes.workflows) ? workflowsRes.workflows : [];
    renderProviderSelector();
  }

  async function loadSessions() {
    const res = await api("/api/builder/sessions");
    state.sessions = Array.isArray(res.sessions) ? res.sessions : [];
    renderSessionSelector();
  }

  async function selectSession(sessionId) {
    state.optimisticMessages = [];
    state.lastError = null;
    if (!sessionId) {
      state.activeSessionId = null;
      state.session = null;
      renderAll();
      return;
    }
    const res = await api(`/api/builder/sessions/${encodeURIComponent(sessionId)}`);
    state.activeSessionId = res.session.id;
    state.session = res.session;
    state.questionAnswers = {};
    renderAll();
  }

  async function startNewSession({ keepOptimistic = false } = {}) {
    if (!keepOptimistic) {
      state.optimisticMessages = [];
    }
    state.lastError = null;
    const providerSelect = el("builder-provider-select");
    const provider = providerSelect?.value || undefined;
    const res = await api("/api/builder/sessions", {
      method: "POST",
      body: JSON.stringify({ title: "New Teams Build", provider }),
    });
    state.activeSessionId = res.session.id;
    state.session = res.session;
    state.questionAnswers = {};
    await loadSessions();
    renderAll();
  }

  async function ensureActiveSession() {
    if (state.activeSessionId && state.session) return state.activeSessionId;
    await startNewSession({ keepOptimistic: true });
    return state.activeSessionId;
  }

  async function sendMessage(text) {
    const trimmed = String(text || "").trim();
    if (!trimmed || state.busy) return;

    state.busy = true;
    state.lastError = null;
    state.optimisticMessages = [
      {
        role: "user",
        content: trimmed,
        at: new Date().toISOString(),
      },
    ];
    renderChat();

    try {
      const sessionId = await ensureActiveSession();
      const provider = el("builder-provider-select")?.value || undefined;
      const res = await api(`/api/builder/sessions/${encodeURIComponent(sessionId)}/message`, {
        method: "POST",
        body: JSON.stringify({ message: trimmed, provider }),
      });
      state.optimisticMessages = [];
      state.session = res.session;
      state.questionAnswers = {};
      await Promise.all([loadSessions(), refreshSideData()]);
      renderAll();
    } catch (err) {
      const msg = err?.message || "Builder request failed";
      state.lastError = { message: msg, retryText: trimmed };
      if (state.activeSessionId) {
        await api(`/api/builder/sessions/${encodeURIComponent(state.activeSessionId)}`)
          .then((res) => {
            if (res?.session) {
              state.session = res.session;
              state.optimisticMessages = [];
            }
          })
          .catch((refreshErr) => {
            console.warn("[builder] session refresh failed:", refreshErr?.message || refreshErr);
          });
        await loadSessions().catch((sessionsErr) => {
          console.warn("[builder] session list refresh failed:", sessionsErr?.message || sessionsErr);
        });
      }
      toast(msg, true);
    } finally {
      state.busy = false;
      renderChat();
    }
  }

  function renderSessionSelector() {
    const select = el("builder-session-select");
    if (!select) return;
    if (state.sessions.length === 0) {
      select.innerHTML = `<option value="">No saved builds yet</option>`;
      return;
    }
    select.innerHTML = state.sessions
      .map(
        (s) =>
          `<option value="${esc(s.id)}" ${s.id === state.activeSessionId ? "selected" : ""}>${esc(
            s.title,
          )} (${s.message_count} msgs)</option>`,
      )
      .join("");
  }

  function renderQuestionCard() {
    const pending = state.session?.pending_questions;
    if (!pending || !Array.isArray(pending.questions) || pending.questions.length === 0) {
      return "";
    }
    const items = pending.questions
      .map((q) => {
        const answer = state.questionAnswers[q.id];
        if (q.type === "text" || !Array.isArray(q.options) || q.options.length === 0) {
          return `
            <div class="builder-q-item" data-qid="${esc(q.id)}">
              <label class="builder-q-prompt">${esc(q.prompt)}</label>
              <input
                type="text"
                class="builder-q-text"
                data-qid="${esc(q.id)}"
                placeholder="${esc(q.placeholder || "Type your answer…")}"
                value="${esc(typeof answer === "string" ? answer : "")}"
              />
            </div>
          `;
        }
        const selected = new Set(Array.isArray(answer) ? answer : answer ? [answer] : []);
        const opts = q.options
          .map(
            (opt) => `
              <button
                type="button"
                class="builder-q-chip ${selected.has(opt.label) ? "is-selected" : ""}"
                data-qid="${esc(q.id)}"
                data-qtype="${esc(q.type)}"
                data-label="${esc(opt.label)}"
              >${esc(opt.label)}</button>
            `,
          )
          .join("");
        return `
          <div class="builder-q-item" data-qid="${esc(q.id)}">
            <div class="builder-q-prompt">${esc(q.prompt)} <span class="meta">(${q.type === "multi" ? "choose one or more" : "choose one"})</span></div>
            <div class="builder-q-chips">${opts}</div>
          </div>
        `;
      })
      .join("");

    return `
      <div class="builder-card builder-question-card" id="builder-question-card">
        <div class="builder-card-head">
          <strong>${esc(pending.title || "Quick questions")}</strong>
          <span class="builder-pill">Interview</span>
        </div>
        <div class="builder-q-list">${items}</div>
        <div class="form-actions">
          <button type="button" class="primary" id="builder-submit-questions">Continue with these answers</button>
        </div>
      </div>
    `;
  }

  function renderChat() {
    const feed = el("builder-chat-feed");
    const sendBtn = el("builder-send-btn");
    const input = el("builder-chat-input");
    if (sendBtn) {
      sendBtn.disabled = state.busy;
      sendBtn.textContent = state.busy ? "Sending…" : "Send";
    }
    if (input) input.disabled = state.busy;
    if (!feed) return;

    const savedMsgs = Array.isArray(state.session?.messages) ? state.session.messages : [];
    const msgs =
      state.optimisticMessages.length > 0
        ? [...savedMsgs, ...state.optimisticMessages]
        : savedMsgs;

    if (msgs.length === 0 && !state.busy && !state.lastError) {
      feed.innerHTML = `
        <div class="builder-empty">
          <h3>Build members &amp; workflows 100% in-app</h3>
          <p class="meta">
            Tell the Builder what you want automated. It asks quick questions, writes shareable
            <code>team/${esc(getTeamId() || "1")}/</code> config (zero secrets), and tests workflows
            automatically. Configure app credentials in Team Settings → Apps or Member → Apps.
          </p>
          <div class="builder-starters">
            <button type="button" class="ghost builder-starter-btn" data-prompt="Help me build a new AI team member, assign the right apps, and generate a workflow for it. Ask me a few quick questions first.">
              Build member + workflow
            </button>
            <button type="button" class="ghost builder-starter-btn" data-prompt="Help me design a multi-step workflow for an existing member on this team. Ask me a few questions to scope it.">
              Generate a workflow
            </button>
          </div>
        </div>
      `;
    } else {
      const bubbles = msgs
        .map((m) => {
          const toolHtml =
            Array.isArray(m.tool_calls) && m.tool_calls.length > 0
              ? `<div class="builder-tools-row">${m.tool_calls
                  .map(
                    (tc) =>
                      `<span class="builder-tool-pill ${tc.ok ? "is-ok" : "is-err"}" title="${esc(
                        JSON.stringify(tc.output).slice(0, 300),
                      )}">${tc.ok ? "✓" : "✕"} ${esc(tc.name)}</span>`,
                  )
                  .join("")}</div>`
              : "";
          return `
            <div class="builder-msg builder-msg-${esc(m.role)}">
              <div class="builder-msg-meta">
                <strong>${m.role === "user" ? "You" : "Teams Builder"}</strong>
                <span class="meta">${esc(formatTime(m.at))}</span>
              </div>
              <div class="builder-msg-body">${esc(m.content).replace(/\n/g, "<br>")}</div>
              ${toolHtml}
            </div>
          `;
        })
        .join("");

      const busyHtml = state.busy
        ? `<div class="builder-msg builder-msg-assistant is-thinking"><span class="builder-thinking-dot" aria-hidden="true"></span><span>Builder is thinking &amp; running tools<span class="builder-thinking-dots" aria-hidden="true"></span></span></div>`
        : "";

      const errorHtml =
        !state.busy && state.lastError
          ? `<div class="builder-msg builder-msg-error" role="alert">
              <div class="builder-msg-meta"><strong>Builder error</strong></div>
              <div class="builder-msg-body">${esc(state.lastError.message)}</div>
              <div class="form-actions" style="margin-top:8px;">
                <button type="button" class="ghost" id="builder-retry-btn">Retry</button>
              </div>
            </div>`
          : "";

      feed.innerHTML = `${bubbles}${renderQuestionCard()}${busyHtml}${errorHtml}`;
    }

    feed.scrollTop = feed.scrollHeight;
  }

  function renderArtifactsTab() {
    const host = el("builder-right-body");
    if (!host) return;
    const teamId = getTeamId() || "1";
    const artifacts = state.session?.artifacts || { members: [], workflows: [] };
    const tests = state.session?.test_results || [];

    const memberRows =
      state.members.length === 0
        ? `<p class="meta">No team members yet.</p>`
        : state.members
            .map((m) => {
              const isSession = (artifacts.members || []).includes(m.id);
              return `
                <div class="builder-artifact-row">
                  <div>
                    <strong>${esc(m.name)}</strong> <code>${esc(m.id)}</code>
                    ${isSession ? `<span class="builder-pill">This build</span>` : ""}
                    <div class="meta">${esc(m.description || "")}</div>
                  </div>
                  <button type="button" class="ghost builder-nav-btn" data-route="${esc(teamHash(`/members/${encodeURIComponent(m.id)}`))}">Open</button>
                </div>
              `;
            })
            .join("");

    const workflowRows =
      state.workflows.length === 0
        ? `<p class="meta">No workflows yet.</p>`
        : state.workflows
            .map((w) => {
              const isSession = (artifacts.workflows || []).includes(w.id);
              return `
                <div class="builder-artifact-row">
                  <div>
                    <strong>${esc(w.name)}</strong> <code>${esc(w.id)}</code>
                    ${isSession ? `<span class="builder-pill">This build</span>` : ""}
                    <div class="meta">${(w.steps || []).length} step(s)</div>
                  </div>
                  <button type="button" class="ghost builder-nav-btn" data-route="${esc(teamHash(`/workflows/${encodeURIComponent(w.id)}`))}">Open</button>
                </div>
              `;
            })
            .join("");

    const testRows =
      tests.length === 0
        ? `<p class="meta">No test runs recorded in this session yet.</p>`
        : tests
            .slice(0, 6)
            .map(
              (t) => `
                <div class="builder-artifact-row">
                  <div>
                    <span class="builder-pill ${t.ok ? "is-ok" : "is-err"}">${t.ok ? "PASS" : "FAIL"}</span>
                    <strong>${esc(t.kind)}:${esc(t.id)}</strong>
                    <div class="meta">${esc(t.summary)}</div>
                  </div>
                  <span class="meta">${esc(formatTime(t.at))}</span>
                </div>
              `,
            )
            .join("");

    host.innerHTML = `
      <div class="builder-boundary-banner">
        <strong>Config vs. Runtime Separation</strong>
        <div class="meta">
          Shareable config writes to <code>team/${esc(teamId)}/</code> (zero secrets).
          App credentials are configured in Team Settings / Member → Apps and stay in the private state directory.
        </div>
      </div>

      <div class="builder-section">
        <h4>Members</h4>
        <div class="stack">${memberRows}</div>
      </div>

      <div class="builder-section">
        <h4>Workflows</h4>
        <div class="stack">${workflowRows}</div>
      </div>

      <div class="builder-section">
        <h4>Recent Self-Tests</h4>
        <div class="stack">${testRows}</div>
      </div>
    `;
  }

  function renderAll() {
    renderSessionSelector();
    renderProviderSelector();
    renderChat();
    renderArtifactsTab();
  }

  function bindEventsOnce() {
    const root = el("builder-view");
    if (!root || root.dataset.bound === "1") return;
    root.dataset.bound = "1";

    el("builder-new-session-btn")?.addEventListener("click", () => {
      startNewSession().catch((err) => toast(err.message, true));
    });

    el("builder-session-select")?.addEventListener("change", (e) => {
      const id = e.target.value;
      if (id) selectSession(id).catch((err) => toast(err.message, true));
    });

    el("builder-chat-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const input = el("builder-chat-input");
      if (!input) return;
      const text = input.value.trim();
      if (!text) return;
      input.value = "";
      sendMessage(text);
    });

    el("builder-chat-input")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        el("builder-chat-form")?.requestSubmit();
      }
    });

    root.addEventListener("click", async (e) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;

      const starter = target.closest(".builder-starter-btn");
      if (starter) {
        const prompt = starter.dataset.prompt || "";
        if (prompt) sendMessage(prompt);
        return;
      }

      if (target.closest("#builder-retry-btn")) {
        const retryText = state.lastError?.retryText;
        if (retryText) sendMessage(retryText);
        return;
      }

      const navBtn = target.closest(".builder-nav-btn");
      if (navBtn) {
        const route = navBtn.dataset.route;
        if (route) navigate(route);
        return;
      }

      const chip = target.closest(".builder-q-chip");
      if (chip) {
        const qid = chip.dataset.qid;
        const qtype = chip.dataset.qtype;
        const label = chip.dataset.label;
        if (qtype === "multi") {
          const cur = new Set(Array.isArray(state.questionAnswers[qid]) ? state.questionAnswers[qid] : []);
          if (cur.has(label)) cur.delete(label);
          else cur.add(label);
          state.questionAnswers[qid] = [...cur];
        } else {
          state.questionAnswers[qid] = label;
        }
        renderChat();
        return;
      }

      if (target.closest("#builder-submit-questions")) {
        const pending = state.session?.pending_questions;
        if (!pending) return;
        const lines = pending.questions.map((q) => {
          const ans = state.questionAnswers[q.id];
          const formatted = Array.isArray(ans) ? ans.join(", ") : String(ans || "").trim();
          return `- ${q.prompt}: ${formatted || "(no preference)"}`;
        });
        await sendMessage(`Here are my answers:\n${lines.join("\n")}`);
        return;
      }
    });

    root.addEventListener("input", (e) => {
      const target = e.target;
      if (target instanceof HTMLInputElement && target.classList.contains("builder-q-text")) {
        state.questionAnswers[target.dataset.qid] = target.value;
      }
    });
  }

  async function open() {
    bindEventsOnce();
    state.activeSessionId = null;
    state.session = null;
    await Promise.all([
      loadSessions().catch((err) => {
        state.sessions = [];
        toast(err.message || "Could not load builder sessions (restart UI server if recently updated)", true);
      }),
      refreshSideData(),
    ]);
    if (state.sessions.length > 0) {
      await selectSession(state.sessions[0].id);
    } else {
      renderAll();
    }
  }

  return { open };
}

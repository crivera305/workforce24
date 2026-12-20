// In-app Workforce Builder Studio:
// - Conversational interview (clickable Question Cards)
// - Creates shareable config under team/<id>/ (apps, members, workflows)
// - Collects credentials directly into gitignored runtime/team/<id>/ (never via LLM chat)
// - Live connection & workflow testing

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatTime(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

const DEFAULT_ACTIONS_SAMPLE = JSON.stringify(
  {
    health_check: {
      label: "Verify connection",
      method: "GET",
      path: "/get",
      extract: {
        url: "url",
      },
    },
  },
  null,
  2,
);

const DEFAULT_CREDENTIALS_SAMPLE = JSON.stringify(
  [
    {
      key: "api_key",
      label: "API Key",
      secret: true,
      scope: "team",
      required: true,
      placeholder: "Paste key into runtime vault",
    },
  ],
  null,
  2,
);

export function createBuilderStudio({ api, toast, navigate, teamHash, getTeamId }) {
  const state = {
    sessions: [],
    activeSessionId: null,
    session: null,
    pendingCredStatus: null,
    declarativeApps: [],
    selectedAppId: null,
    selectedAppCredScope: "team",
    selectedAppMemberId: "",
    members: [],
    workflows: [],
    enabledProviders: [],
    defaultProvider: "",
    defaultProviderLabel: "",
    rightTab: "artifacts",
    busy: false,
    optimisticMessages: [],
    lastError: null,
    questionAnswers: {},
    showNewAppForm: false,
    lastManualTestResult: null,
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
    const [teamRes, appsRes, membersRes, workflowsRes] = await Promise.all([
      api("/api/team-settings").catch(() => null),
      api("/api/declarative-apps").catch(() => ({ apps: [] })),
      api("/api/members").catch(() => ({ members: [] })),
      api("/api/workflows").catch(() => ({ workflows: [] })),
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
    state.declarativeApps = Array.isArray(appsRes.apps) ? appsRes.apps : [];
    state.members = Array.isArray(membersRes.members) ? membersRes.members : [];
    state.workflows = Array.isArray(workflowsRes.workflows) ? workflowsRes.workflows : [];
    if (!state.selectedAppId && state.declarativeApps.length > 0) {
      state.selectedAppId = state.declarativeApps[0].id;
    }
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
      state.pendingCredStatus = null;
      renderAll();
      return;
    }
    const res = await api(`/api/builder/sessions/${encodeURIComponent(sessionId)}`);
    state.activeSessionId = res.session.id;
    state.session = res.session;
    state.pendingCredStatus = res.pending_credentials_status || null;
    state.questionAnswers = {};
    renderAll();
  }

  async function startNewSession({ keepOptimistic = false } = {}) {
    if (!keepOptimistic) {
      state.optimisticMessages = [];
      state.lastError = null;
    }
    const providerSelect = el("builder-provider-select");
    const provider = providerSelect?.value || undefined;
    const res = await api("/api/builder/sessions", {
      method: "POST",
      body: JSON.stringify({ title: "New Workforce Build", provider }),
    });
    state.activeSessionId = res.session.id;
    state.session = res.session;
    state.pendingCredStatus = null;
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
      state.pendingCredStatus = res.pending_credentials_status || null;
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
          .catch(() => {});
        await loadSessions().catch(() => {});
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

  function renderPendingCredentialsCard() {
    const req = state.session?.pending_credentials;
    const status = state.pendingCredStatus;
    if (!req || !status) return "";

    const fieldsHtml = (status.fields || [])
      .map(
        (f) => `
          <label class="builder-cred-field">
            <span>
              <strong>${esc(f.label)}</strong>
              <code>${esc(f.key)}</code>
              ${f.configured ? `<span class="builder-pill is-ok">Configured (${esc(f.source || "runtime")})</span>` : `<span class="builder-pill is-warn">Required</span>`}
            </span>
            <input
              type="${f.secret ? "password" : "text"}"
              name="${esc(f.key)}"
              autocomplete="off"
              placeholder="${esc(f.secret ? (f.configured ? "•••••••• (leave blank to keep)" : f.placeholder || "Enter secret…") : f.placeholder || "")}"
              value="${esc(!f.secret && f.value ? f.value : "")}"
            />
            ${f.help ? `<span class="meta">${esc(f.help)}</span>` : ""}
          </label>
        `,
      )
      .join("");

    return `
      <form class="builder-card builder-cred-card" id="builder-pending-cred-form" autocomplete="off">
        <div class="builder-card-head">
          <strong>Runtime Credentials · ${esc(req.app_id)}</strong>
          <span class="builder-pill is-secure">Saved in runtime/ only</span>
        </div>
        <p class="meta" style="margin:0 0 10px;">${esc(req.reason || "Credentials are written straight to gitignored runtime storage and never sent to the AI or saved in config.")}</p>
        <div class="stack">${fieldsHtml}</div>
        <div class="form-actions" style="margin-top:12px;">
          <button type="submit" class="primary" id="builder-pending-cred-submit">Save to Runtime &amp; Test Connection</button>
        </div>
      </form>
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
          <h3>Build members, workflows &amp; integrations 100% in-app</h3>
          <p class="meta">
            Tell the Builder what you want automated. It asks quick questions, writes shareable
            <code>team/${esc(getTeamId() || "1")}/</code> config (zero secrets), collects credentials directly
            into gitignored <code>runtime/</code>, and tests connections automatically.
          </p>
          <div class="builder-starters">
            <button type="button" class="ghost builder-starter-btn" data-prompt="Help me build a new AI team member, connect an external REST API integration, and generate a workflow for it. Ask me a few quick questions first.">
              Build member + integration + workflow
            </button>
            <button type="button" class="ghost builder-starter-btn" data-prompt="Create a declarative REST integration for an external API and test its connection using runtime credentials. Ask me which API and endpoints I need.">
              Create a new REST integration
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
                <strong>${m.role === "user" ? "You" : "Workforce Builder"}</strong>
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

      feed.innerHTML = `${bubbles}${renderQuestionCard()}${renderPendingCredentialsCard()}${busyHtml}${errorHtml}`;
    }

    feed.scrollTop = feed.scrollHeight;
  }

  function renderArtifactsTab() {
    const host = el("builder-right-body");
    if (!host) return;
    const teamId = getTeamId() || "1";
    const artifacts = state.session?.artifacts || { apps: [], members: [], workflows: [] };
    const tests = state.session?.test_results || [];

    const appRows =
      state.declarativeApps.length === 0
        ? `<p class="meta">No declarative integrations yet. Ask the Builder to create one or add one in the Integrations tab.</p>`
        : state.declarativeApps
            .map((a) => {
              const ready = a.credential_status?.ready;
              const isSession = artifacts.apps.includes(a.id);
              return `
                <div class="builder-artifact-row">
                  <div>
                    <strong>${esc(a.name)}</strong> <code>${esc(a.id)}</code>
                    ${isSession ? `<span class="builder-pill">This build</span>` : ""}
                    <div class="meta">${esc(a.integration.base_url)} · ${Object.keys(a.integration.actions).length} action(s)</div>
                  </div>
                  <div class="builder-artifact-actions">
                    <span class="builder-pill ${ready ? "is-ok" : "is-warn"}">${ready ? "Runtime ready" : "Needs credentials"}</span>
                    <button type="button" class="ghost builder-open-vault-btn" data-app-id="${esc(a.id)}">Vault &amp; Test</button>
                  </div>
                </div>
              `;
            })
            .join("");

    const memberRows =
      state.members.length === 0
        ? `<p class="meta">No team members yet.</p>`
        : state.members
            .map((m) => {
              const isSession = artifacts.members.includes(m.id);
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
              const isSession = artifacts.workflows.includes(w.id);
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
          Credentials write only to gitignored <code>runtime/team/${esc(teamId)}/</code>.
        </div>
      </div>

      <div class="builder-section">
        <h4>Declarative Integrations (Shareable Config)</h4>
        <div class="stack">${appRows}</div>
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

  function renderIntegrationsTab() {
    const host = el("builder-right-body");
    if (!host) return;
    const teamId = getTeamId() || "1";
    const selected = state.declarativeApps.find((a) => a.id === state.selectedAppId) || null;

    const appPicker = state.declarativeApps
      .map(
        (a) => `
          <button
            type="button"
            class="builder-app-chip ${a.id === state.selectedAppId && !state.showNewAppForm ? "is-selected" : ""}"
            data-select-app="${esc(a.id)}"
          >
            <span>${esc(a.name)}</span>
            <span class="builder-dot ${a.credential_status?.ready ? "is-ok" : "is-warn"}"></span>
          </button>
        `,
      )
      .join("");

    const newAppFormHtml = state.showNewAppForm
      ? `
        <form id="builder-new-app-form" class="builder-card stack" autocomplete="off">
          <div class="builder-card-head">
            <strong>New Declarative Integration (Shareable Config)</strong>
            <span class="builder-pill">team/${esc(teamId)}/apps/</span>
          </div>
          <p class="meta" style="margin:0;">Define endpoints, credential key names (never secret values!), and REST actions. Literal tokens are automatically rejected.</p>
          <div class="wh-try-row">
            <label>App ID (kebab-case)
              <input name="id" required placeholder="e.g. linear" pattern="[a-z0-9]+(-[a-z0-9]+)*" />
            </label>
            <label>Display Name
              <input name="name" required placeholder="e.g. Linear" />
            </label>
          </div>
          <label>Description
            <input name="description" placeholder="Manage Linear issues and teams" />
          </label>
          <div class="wh-try-row">
            <label>Base URL
              <input name="base_url" required placeholder="https://api.example.com" />
            </label>
            <label>Auth Type
              <select name="auth_type">
                <option value="bearer">Bearer Token ({{credential.api_key}})</option>
                <option value="header">Custom Header</option>
                <option value="basic">Basic Auth</option>
                <option value="query">Query Param</option>
                <option value="none">No Auth</option>
              </select>
            </label>
          </div>
          <div class="wh-try-row">
            <label>Header / Query Param (if custom/query)
              <input name="auth_header" placeholder="Authorization or X-API-Key" />
            </label>
            <label>Test Action Key
              <input name="test_action" value="health_check" placeholder="health_check" />
            </label>
          </div>
          <label>Credential Schema (JSON array — key names only, never secret values)
            <textarea name="credentials_json" rows="6" class="builder-mono">${esc(DEFAULT_CREDENTIALS_SAMPLE)}</textarea>
          </label>
          <label>Actions Spec (JSON object)
            <textarea name="actions_json" rows="8" class="builder-mono">${esc(DEFAULT_ACTIONS_SAMPLE)}</textarea>
          </label>
          <div class="form-actions">
            <button type="submit" class="primary">Save Shareable App Config</button>
            <button type="button" class="ghost" id="builder-cancel-new-app">Cancel</button>
          </div>
        </form>
      `
      : "";

    let detailHtml = "";
    if (!state.showNewAppForm && selected) {
      const credStatus = selected.credential_status;
      const memberOptions = [
        `<option value="">Team default (runtime/team/${esc(teamId)}/secrets.json)</option>`,
        ...state.members.map(
          (m) =>
            `<option value="${esc(m.id)}" ${state.selectedAppMemberId === m.id ? "selected" : ""}>Member: ${esc(
              m.name,
            )} (runtime/team/${esc(teamId)}/member/${esc(m.id)}/apps/${esc(selected.id)}.json)</option>`,
        ),
      ].join("");

      const credInputs = (credStatus?.fields || [])
        .map(
          (f) => `
            <label class="builder-cred-field">
              <span>
                <strong>${esc(f.label)}</strong> <code>${esc(f.key)}</code>
                ${f.configured ? `<span class="builder-pill is-ok">Configured (${esc(f.source || "runtime")})</span>` : `<span class="builder-pill is-warn">Not set</span>`}
              </span>
              <input
                type="${f.secret ? "password" : "text"}"
                name="${esc(f.key)}"
                autocomplete="off"
                placeholder="${esc(f.secret ? (f.configured ? "•••••••• (blank keeps existing, - clears)" : f.placeholder || "Enter secret…") : f.placeholder || "")}"
                value="${esc(!f.secret && f.value ? f.value : "")}"
              />
            </label>
          `,
        )
        .join("");

      const actionList = Object.entries(selected.integration.actions)
        .map(
          ([k, act]) => `
            <div class="builder-action-item">
              <span class="wh-method-badge">${esc(act.method)}</span>
              <code>${esc(selected.id)}.${esc(k)}</code>
              <span class="meta">${esc(act.path)}</span>
            </div>
          `,
        )
        .join("");

      const testBanner =
        state.lastManualTestResult && state.lastManualTestResult.app_id === selected.id
          ? `
            <div class="builder-test-result ${state.lastManualTestResult.ok ? "is-ok" : "is-err"}">
              <strong>${state.lastManualTestResult.ok ? "Connection verified" : "Connection failed"}</strong>
              <span class="meta">(${esc(state.lastManualTestResult.action)} · HTTP ${esc(state.lastManualTestResult.status)})</span>
              <pre>${esc(state.lastManualTestResult.text || state.lastManualTestResult.error || "")}</pre>
            </div>
          `
          : "";

      detailHtml = `
        <div class="builder-card stack">
          <div class="builder-card-head">
            <div>
              <strong>${esc(selected.name)}</strong> <code>${esc(selected.id)}</code>
              <div class="meta">${esc(selected.description || selected.integration.base_url)}</div>
            </div>
            <span class="builder-pill">${esc(selected.source === "team" ? `team/${teamId}/apps/` : "catalog/apps/")}</span>
          </div>
          <div>
            <div class="meta" style="margin-bottom:6px;">Declared Actions (usable via <code>app.action</code> workflow step):</div>
            <div class="stack">${actionList}</div>
          </div>
        </div>

        <form id="builder-vault-form" class="builder-card stack" autocomplete="off">
          <div class="builder-card-head">
            <strong>Runtime Credential Vault</strong>
            <span class="builder-pill is-secure">Gitignored runtime/ only</span>
          </div>
          <label>Credential Scope
            <select id="builder-vault-scope">
              ${memberOptions}
            </select>
          </label>
          ${credInputs || `<p class="meta">This integration requires no credentials.</p>`}
          <div class="form-actions">
            <button type="submit" class="primary">Save Credentials to Runtime</button>
            <button type="button" class="ghost" id="builder-test-app-btn">Test Connection</button>
          </div>
          ${testBanner}
        </form>
      `;
    } else if (!state.showNewAppForm) {
      detailHtml = `<p class="meta">No declarative integrations defined yet. Click <strong>+ New Integration</strong> above or ask the Builder chat to create one.</p>`;
    }

    host.innerHTML = `
      <div class="builder-apps-toolbar">
        <div class="builder-app-chips">${appPicker}</div>
        <button type="button" class="primary" id="builder-open-new-app">+ New Integration</button>
      </div>
      ${newAppFormHtml}
      ${detailHtml}
    `;
  }

  function renderRightPane() {
    document.querySelectorAll(".builder-right-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === state.rightTab);
    });
    if (state.rightTab === "integrations") renderIntegrationsTab();
    else renderArtifactsTab();
  }

  function renderAll() {
    renderSessionSelector();
    renderProviderSelector();
    renderChat();
    renderRightPane();
  }

  async function refreshSelectedAppStatus() {
    if (!state.selectedAppId) return;
    const qs = state.selectedAppMemberId
      ? `?member_id=${encodeURIComponent(state.selectedAppMemberId)}`
      : "";
    try {
      const status = await api(
        `/api/runtime/apps/${encodeURIComponent(state.selectedAppId)}/credentials${qs}`,
      );
      const app = state.declarativeApps.find((a) => a.id === state.selectedAppId);
      if (app) app.credential_status = status;
    } catch {
      // ignore
    }
    renderRightPane();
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

      const tabBtn = target.closest(".builder-right-tab");
      if (tabBtn) {
        state.rightTab = tabBtn.dataset.tab || "artifacts";
        renderRightPane();
        return;
      }

      const navBtn = target.closest(".builder-nav-btn");
      if (navBtn) {
        const route = navBtn.dataset.route;
        if (route) navigate(route);
        return;
      }

      const vaultBtn = target.closest(".builder-open-vault-btn");
      if (vaultBtn) {
        state.selectedAppId = vaultBtn.dataset.appId;
        state.showNewAppForm = false;
        state.rightTab = "integrations";
        renderRightPane();
        return;
      }

      const selectAppBtn = target.closest("[data-select-app]");
      if (selectAppBtn) {
        state.selectedAppId = selectAppBtn.dataset.selectApp;
        state.showNewAppForm = false;
        state.lastManualTestResult = null;
        await refreshSelectedAppStatus();
        return;
      }

      if (target.closest("#builder-open-new-app")) {
        state.showNewAppForm = true;
        renderRightPane();
        return;
      }

      if (target.closest("#builder-cancel-new-app")) {
        state.showNewAppForm = false;
        renderRightPane();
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

      if (target.closest("#builder-test-app-btn")) {
        if (!state.selectedAppId) return;
        const btn = el("builder-test-app-btn");
        if (btn) btn.disabled = true;
        try {
          const res = await api(
            `/api/runtime/apps/${encodeURIComponent(state.selectedAppId)}/test`,
            {
              method: "POST",
              body: JSON.stringify({
                member_id: state.selectedAppMemberId || null,
              }),
            },
          );
          state.lastManualTestResult = res;
          toast(`Connection verified for ${state.selectedAppId} (HTTP ${res.status})`);
        } catch (err) {
          state.lastManualTestResult = {
            app_id: state.selectedAppId,
            ok: false,
            action: "test",
            status: 0,
            error: err.message,
            text: err.message,
          };
          toast(err.message || "Connection test failed", true);
        } finally {
          if (btn) btn.disabled = false;
          renderRightPane();
        }
      }
    });

    root.addEventListener("input", (e) => {
      const target = e.target;
      if (target instanceof HTMLInputElement && target.classList.contains("builder-q-text")) {
        state.questionAnswers[target.dataset.qid] = target.value;
      }
    });

    root.addEventListener("change", (e) => {
      const target = e.target;
      if (target instanceof HTMLSelectElement && target.id === "builder-vault-scope") {
        state.selectedAppMemberId = target.value;
        state.selectedAppCredScope = target.value ? "member" : "team";
        refreshSelectedAppStatus();
      }
    });

    root.addEventListener("submit", async (e) => {
      const form = e.target;
      if (!(form instanceof HTMLFormElement)) return;
      const formId = form.getAttribute("id") || "";

      if (formId === "builder-pending-cred-form") {
        e.preventDefault();
        const req = state.session?.pending_credentials;
        if (!req || !state.activeSessionId) return;
        const fd = new FormData(form);
        const values = {};
        for (const [k, v] of fd.entries()) {
          const s = String(v || "").trim();
          if (s) values[k] = s;
        }
        const submitBtn = el("builder-pending-cred-submit");
        if (submitBtn) submitBtn.disabled = true;
        try {
          await api(`/api/runtime/apps/${encodeURIComponent(req.app_id)}/credentials`, {
            method: "PUT",
            body: JSON.stringify({
              values,
              scope: req.scope,
              member_id: req.member_id || null,
            }),
          });
          const res = await api(
            `/api/builder/sessions/${encodeURIComponent(state.activeSessionId)}/credentials-saved`,
            {
              method: "POST",
              body: JSON.stringify({
                app_id: req.app_id,
                member_id: req.member_id || null,
                auto_continue: true,
              }),
            },
          );
          state.session = res.session;
          state.pendingCredStatus = null;
          await refreshSideData();
          toast(
            res.test?.ok
              ? `Credentials saved to runtime & verified for ${req.app_id}!`
              : `Credentials saved to runtime (test returned: ${res.test?.error || "error"})`,
            !res.test?.ok,
          );
          renderAll();
        } catch (err) {
          toast(err.message || "Could not save runtime credentials", true);
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
        return;
      }

      if (formId === "builder-new-app-form") {
        e.preventDefault();
        const fd = new FormData(form);
        const id = String(fd.get("id") || "").trim().toLowerCase();
        const name = String(fd.get("name") || "").trim();
        const description = String(fd.get("description") || "").trim();
        const base_url = String(fd.get("base_url") || "").trim();
        const authType = String(fd.get("auth_type") || "bearer");
        const authHeader = String(fd.get("auth_header") || "").trim();
        const test_action = String(fd.get("test_action") || "").trim() || undefined;

        let credentials;
        let actions;
        try {
          credentials = JSON.parse(String(fd.get("credentials_json") || "[]"));
          actions = JSON.parse(String(fd.get("actions_json") || "{}"));
        } catch (err) {
          toast(`Invalid JSON: ${err.message}`, true);
          return;
        }

        const firstKey = credentials[0]?.key || "api_key";
        let auth = { type: "none" };
        if (authType === "bearer") auth = { type: "bearer", secret_key: firstKey };
        else if (authType === "header") {
          auth = {
            type: "header",
            header: authHeader || "X-API-Key",
            template: `{{credential.${firstKey}}}`,
          };
        } else if (authType === "basic") {
          auth = {
            type: "basic",
            username_key: credentials[0]?.key || "username",
            password_key: credentials[1]?.key || "password",
          };
        } else if (authType === "query") {
          auth = { type: "query", param: authHeader || "api_key", secret_key: firstKey };
        }

        try {
          const res = await api(`/api/apps/${encodeURIComponent(id)}/spec`, {
            method: "PUT",
            body: JSON.stringify({
              name,
              description,
              integration: {
                kind: "rest",
                base_url,
                credentials,
                auth,
                test_action,
                actions,
              },
              enable_for_team: true,
            }),
          });
          state.showNewAppForm = false;
          state.selectedAppId = res.app.id;
          state.lastManualTestResult = null;
          await refreshSideData();
          toast(`Saved shareable app config "${res.app.name}" (no secrets in config).`);
          renderAll();
        } catch (err) {
          toast(err.message || "Could not save integration", true);
        }
        return;
      }

      if (formId === "builder-vault-form") {
        e.preventDefault();
        if (!state.selectedAppId) return;
        const fd = new FormData(form);
        const values = {};
        for (const [k, v] of fd.entries()) {
          const s = String(v || "").trim();
          if (s) values[k] = s;
        }
        if (Object.keys(values).length === 0) {
          toast("Enter at least one credential value (or '-' to clear).", true);
          return;
        }
        try {
          await api(`/api/runtime/apps/${encodeURIComponent(state.selectedAppId)}/credentials`, {
            method: "PUT",
            body: JSON.stringify({
              values,
              scope: state.selectedAppMemberId ? "member" : "team",
              member_id: state.selectedAppMemberId || null,
            }),
          });
          await refreshSideData();
          await refreshSelectedAppStatus();
          toast(
            `Saved credentials for ${state.selectedAppId} strictly in runtime/ (never in config).`,
          );
        } catch (err) {
          toast(err.message || "Failed to save runtime credentials", true);
        }
      }
    });
  }

  async function open() {
    bindEventsOnce();
    state.activeSessionId = null;
    state.session = null;
    state.pendingCredStatus = null;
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

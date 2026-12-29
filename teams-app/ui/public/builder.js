// In-app Teams Builder — the ambient AI agent available on every page.
// - Slide-over drawer with conversational interview (clickable Question Cards)
// - Creates shareable config under team/<id>/ (members, workflows, skills, schedules)
// - Live workflow self-tests
// - Context-aware: when opened on the workflow editor, sessions are scoped to that workflow

import { renderMarkdown } from "./core/markdown.js";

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

function normalizeContext(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out = {};
  for (const key of ["workflow_id", "workflow_name", "member_id", "member_name", "page"]) {
    const value = typeof raw[key] === "string" ? raw[key].trim() : "";
    if (value) out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : null;
}

function contextTitle(ctx) {
  if (ctx?.workflow_id) return `Edit workflow: ${ctx.workflow_name || ctx.workflow_id}`;
  if (ctx?.member_id) return `Edit member: ${ctx.member_name || ctx.member_id}`;
  return "New Teams Build";
}

export function createBuilderStudio({
  api,
  toast,
  navigate,
  teamHash,
  getTeamId,
  onWorkflowUpdated,
  onDataChanged,
}) {
  const state = {
    open: false,
    tab: "chat",
    context: null,
    sessions: [],
    activeSessionId: null,
    session: null,
    members: [],
    workflows: [],
    skills: [],
    schedules: [],
    enabledSkillIds: [],
    enabledProviders: [],
    defaultProvider: "",
    defaultProviderLabel: "",
    busy: false,
    optimisticMessages: [],
    lastError: null,
    questionAnswers: {},
    // In-app Builder Browser window state (live remote page + login handoff).
    browserSessionId: null,
    browserWindowOpen: false,
    browserState: null,
    browserExpired: false,
    browserHasFrame: false,
    browserStreamState: "idle",
    browserAutoOpenedKey: "",
    browserHandoffBusy: false,
    browserComposing: false,
    browserInputErrorAt: 0,
    browserUrlEditing: false,
    browserUrlDirty: false,
  };

  let browserEventSource = null;
  let browserStreamSessionId = null;
  let browserWheelAccum = null;
  let browserWheelTimer = null;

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

  function syncProviderSelectToSession(session = state.session) {
    const select = el("builder-provider-select");
    if (!select) return;
    const explicit =
      Boolean(session?.provider_override) &&
      state.enabledProviders.some((p) => p.id === session.provider);
    const desired = explicit ? String(session.provider || "") : "";
    if (select.value !== desired) select.value = desired;
  }

  async function refreshSideData() {
    const [teamRes, membersRes, workflowsRes, skillsRes, schedulesRes] = await Promise.all([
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
      api("/api/skills").catch((err) => {
        console.warn("[builder] failed to load skills:", err);
        return { skills: [] };
      }),
      api("/api/schedules").catch((err) => {
        console.warn("[builder] failed to load schedules:", err);
        return { schedules: [] };
      }),
    ]);
    if (teamRes?.team?.settings) {
      const settings = teamRes.team.settings;
      state.enabledSkillIds = Array.isArray(settings.enabled_skills) ? settings.enabled_skills : [];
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
      state.enabledSkillIds = [];
      state.enabledProviders = [];
    }
    state.members = Array.isArray(membersRes.members) ? membersRes.members : [];
    state.workflows = Array.isArray(workflowsRes.workflows) ? workflowsRes.workflows : [];
    state.skills = Array.isArray(skillsRes.skills) ? skillsRes.skills : [];
    state.schedules = Array.isArray(schedulesRes.schedules) ? schedulesRes.schedules : [];
    renderProviderSelector();
  }

  async function loadSessions() {
    const res = await api("/api/builder/sessions");
    state.sessions = Array.isArray(res.sessions) ? res.sessions : [];
    renderSessionSelector();
  }

  async function loadSessionIntoState(sessionId) {
    const res = await api(`/api/builder/sessions/${encodeURIComponent(sessionId)}`);
    state.activeSessionId = res.session.id;
    state.session = res.session;
    syncProviderSelectToSession();
    renderAll();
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
    syncProviderSelectToSession();
    renderAll();
  }

  async function startNewSession({
    keepOptimistic = false,
    context = state.context,
    title,
  } = {}) {
    if (!keepOptimistic) {
      state.optimisticMessages = [];
    }
    state.lastError = null;
    const providerSelect = el("builder-provider-select");
    const provider = providerSelect?.value || undefined;
    const ctx = normalizeContext(context);
    const res = await api("/api/builder/sessions", {
      method: "POST",
      body: JSON.stringify({
        title: title || contextTitle(ctx),
        provider,
        ...(ctx ? { context: ctx } : {}),
      }),
    });
    state.activeSessionId = res.session.id;
    state.session = res.session;
    state.questionAnswers = {};
    await loadSessions();
    syncProviderSelectToSession();
    renderAll();
  }

  async function ensureActiveSession() {
    if (state.activeSessionId && state.session) return state.activeSessionId;
    await startNewSession({ keepOptimistic: true });
    return state.activeSessionId;
  }

  /**
   * Pick (or create) the session that matches the current page context.
   * On the workflow editor this keeps workflow-scoped chat separate from a
   * general build chat, and reuses an existing session for the same workflow.
   */
  async function ensureSessionForContext() {
    const ctx = state.context;
    const workflowId = ctx?.workflow_id || "";
    if (workflowId) {
      if (
        state.activeSessionId &&
        state.session &&
        state.session.context?.workflow_id === workflowId
      ) {
        return state.activeSessionId;
      }
      const match = state.sessions.find((s) => s.context?.workflow_id === workflowId);
      if (match) {
        const res = await api(`/api/builder/sessions/${encodeURIComponent(match.id)}`);
        state.activeSessionId = res.session.id;
        state.session = res.session;
        state.questionAnswers = {};
        syncProviderSelectToSession();
        return state.activeSessionId;
      }
      await startNewSession({ keepOptimistic: true, context: ctx });
      return state.activeSessionId;
    }
    if (state.activeSessionId && state.session) return state.activeSessionId;
    if (state.sessions.length > 0) {
      const res = await api(`/api/builder/sessions/${encodeURIComponent(state.sessions[0].id)}`);
      state.activeSessionId = res.session.id;
      state.session = res.session;
      state.questionAnswers = {};
      syncProviderSelectToSession();
      return state.activeSessionId;
    }
    await startNewSession({ keepOptimistic: true, context: ctx });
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
      const sessionId = await ensureSessionForContext();
      const provider = el("builder-provider-select")?.value || undefined;
      const res = await api(`/api/builder/sessions/${encodeURIComponent(sessionId)}/message`, {
        method: "POST",
        body: JSON.stringify({
          message: trimmed,
          provider,
          ...(state.context ? { context: state.context } : {}),
        }),
      });
      await applyTurnResult(res);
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

  async function applyTurnResult(res) {
    state.optimisticMessages = [];
    state.session = res.session;
    state.questionAnswers = {};
    await Promise.all([loadSessions(), refreshSideData()]);
    syncProviderSelectToSession();

    // Keep the active context label in sync after renames/updates.
    if (state.context?.workflow_id) {
      const wf = state.workflows.find((w) => w.id === state.context.workflow_id);
      if (wf?.name) state.context = { ...state.context, workflow_name: wf.name };
    }
    renderContextChip();

    const toolCalls = Array.isArray(res.tool_calls) ? res.tool_calls : [];
    const touchedWorkflow = toolCalls.some(
      (tc) =>
        tc?.ok &&
        (tc.name === "create_or_update_workflow" || tc.name === "delete_workflow"),
    );
    if (touchedWorkflow && typeof onWorkflowUpdated === "function") {
      const changedId =
        state.context?.workflow_id ||
        toolCalls.find((tc) => tc?.ok && tc.name === "create_or_update_workflow")?.input?.id ||
        toolCalls.find((tc) => tc?.ok && tc.name === "delete_workflow")?.input?.id ||
        "";
      try {
        await onWorkflowUpdated(changedId, toolCalls);
      } catch (err) {
        console.warn("[builder] workflow refresh failed:", err);
      }
    }
    if (toolCalls.some((tc) => tc?.ok) && typeof onDataChanged === "function") {
      try {
        await onDataChanged(toolCalls, res.session);
      } catch (err) {
        console.warn("[builder] data refresh failed:", err);
      }
    }
    if (state.browserExpired) {
      // A Builder turn may have reopened the browser after an expired session.
      state.browserExpired = false;
      closeBrowserStream();
      if (state.browserState) {
        state.browserState = { ...state.browserState, live: true };
      }
    }
    renderAll();
  }

  function builderBrowserActive() {
    return Boolean(state.session?.browser || state.browserState);
  }

  function browserInputAllowed() {
    const meta = state.browserState;
    return Boolean(
      meta &&
        meta.status === "awaiting_user" &&
        meta.live !== false &&
        !state.browserExpired &&
        !state.browserHandoffBusy,
    );
  }

  function modifierMask(event) {
    let mask = 0;
    if (event.altKey) mask |= 1;
    if (event.ctrlKey) mask |= 2;
    if (event.metaKey) mask |= 4;
    if (event.shiftKey) mask |= 8;
    return mask;
  }

  function browserPointFromEvent(event) {
    const frame = el("builder-browser-frame");
    if (!frame) return null;
    const rect = frame.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const viewport = state.browserState?.viewport || { width: 1280, height: 800 };
    const x = Math.min(
      viewport.width,
      Math.max(0, (event.clientX - rect.left) * (viewport.width / rect.width)),
    );
    const y = Math.min(
      viewport.height,
      Math.max(0, (event.clientY - rect.top) * (viewport.height / rect.height)),
    );
    return {
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
    };
  }

  function closeBrowserStream() {
    if (browserEventSource) {
      try {
        browserEventSource.close();
      } catch {
        // ignore
      }
    }
    browserEventSource = null;
    browserStreamSessionId = null;
    state.browserStreamState = "idle";
  }

  function resetBrowserFrame() {
    const img = el("builder-browser-frame");
    if (img) img.removeAttribute("src");
    const capture = el("builder-browser-capture");
    if (capture) capture.value = "";
    state.browserHasFrame = false;
  }

  function connectBrowserStream() {
    const sessionId = state.activeSessionId;
    if (!sessionId || typeof EventSource === "undefined") return;
    if (
      browserEventSource &&
      browserStreamSessionId === sessionId &&
      browserEventSource.readyState !== 2
    ) {
      return;
    }
    closeBrowserStream();
    const teamId = typeof getTeamId === "function" ? getTeamId() : "";
    const base = teamId
      ? `/api/team/${encodeURIComponent(teamId)}/builder/sessions/${encodeURIComponent(sessionId)}/browser/stream`
      : `/api/builder/sessions/${encodeURIComponent(sessionId)}/browser/stream`;
    browserStreamSessionId = sessionId;
    const es = new EventSource(base);
    browserEventSource = es;
    state.browserStreamState = "connecting";
    renderBrowserWindow();
    es.onopen = () => {
      if (browserEventSource !== es) return;
      state.browserStreamState = "open";
      renderBrowserWindow();
    };
    es.addEventListener("state", (ev) => {
      if (browserEventSource !== es) return;
      let payload = null;
      try {
        payload = JSON.parse(ev.data);
      } catch {
        return;
      }
      const next = payload?.state || payload;
      if (next && typeof next === "object") applyBrowserStreamState(next);
    });
    es.addEventListener("frame", (ev) => {
      if (browserEventSource !== es) return;
      let payload = null;
      try {
        payload = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (!payload?.data) return;
      const img = el("builder-browser-frame");
      if (img) {
        const mime = payload.mimeType === "image/png" ? "image/png" : "image/jpeg";
        img.src = `data:${mime};base64,${payload.data}`;
      }
      if (!state.browserHasFrame) {
        state.browserHasFrame = true;
        renderBrowserWindow();
      }
    });
    es.addEventListener("closed", () => {
      if (browserEventSource !== es) return;
      closeBrowserStream();
      state.browserState = state.browserState
        ? { ...state.browserState, live: false }
        : state.browserState;
      state.browserExpired = true;
      state.browserWindowOpen = true;
      renderBrowserWindow();
      renderBrowserToolbarButton();
    });
    es.onerror = () => {
      if (browserEventSource !== es) return;
      state.browserStreamState = "reconnecting";
      renderBrowserWindow();
    };
  }

  function applyBrowserStreamState(next) {
    const previous = state.browserState;
    const viewport =
      next.viewport &&
      Number.isFinite(Number(next.viewport.width)) &&
      Number.isFinite(Number(next.viewport.height))
        ? { width: Number(next.viewport.width), height: Number(next.viewport.height) }
        : previous?.viewport || { width: 1280, height: 800 };
    const meta = {
      status: next.status === "awaiting_user" ? "awaiting_user" : "open",
      url: typeof next.url === "string" ? next.url : "",
      title: typeof next.title === "string" ? next.title : "",
      handoff: next.handoff && typeof next.handoff === "object" ? next.handoff : null,
      viewport,
      live: next.live !== false,
      canGoBack: next.canGoBack === true,
      canGoForward: next.canGoForward === true,
    };
    state.browserState = meta;
    if (next.live === false) {
      state.browserExpired = true;
      state.browserWindowOpen = true;
      closeBrowserStream();
    } else if (meta.status === "awaiting_user") {
      state.browserWindowOpen = true;
    }
    if (state.session) {
      state.session.browser = {
        status: meta.status,
        url: meta.url,
        title: meta.title,
        ...(meta.handoff ? { handoff: meta.handoff } : {}),
      };
    }
    renderBrowserWindow();
    renderBrowserToolbarButton();
  }

  function syncBuilderBrowser() {
    const sessionId = state.activeSessionId || null;
    if (sessionId !== state.browserSessionId) {
      closeBrowserStream();
      state.browserSessionId = sessionId;
      state.browserWindowOpen = false;
      state.browserState = null;
      state.browserExpired = false;
      state.browserStreamState = "idle";
      state.browserAutoOpenedKey = "";
      state.browserHandoffBusy = false;
      state.browserComposing = false;
      state.browserUrlEditing = false;
      state.browserUrlDirty = false;
      resetBrowserFrame();
    }
    const meta = state.session?.browser || null;
    if (!meta) {
      if (state.browserState || state.browserWindowOpen) {
        closeBrowserStream();
        state.browserState = null;
        state.browserWindowOpen = false;
        state.browserExpired = false;
        state.browserAutoOpenedKey = "";
        state.browserStreamState = "idle";
        state.browserUrlEditing = false;
        state.browserUrlDirty = false;
        resetBrowserFrame();
      }
      return;
    }
    const nextStatus = meta.status === "awaiting_user" ? "awaiting_user" : "open";
    const previous = state.browserState;
    const next = {
      status: nextStatus,
      url: meta.url || previous?.url || "",
      title: meta.title || previous?.title || "",
      handoff:
        meta.handoff || (nextStatus === "awaiting_user" ? previous?.handoff || null : null),
      viewport: previous?.viewport || { width: 1280, height: 800 },
      live: state.browserExpired ? false : previous ? previous.live !== false : true,
      canGoBack: previous?.canGoBack === true,
      canGoForward: previous?.canGoForward === true,
    };
    state.browserState = next;
    if (nextStatus === "awaiting_user") {
      const key = `${sessionId}:${next.handoff?.requested_at || ""}:${next.handoff?.instructions || ""}`;
      if (key !== state.browserAutoOpenedKey) {
        state.browserAutoOpenedKey = key;
        state.browserWindowOpen = true;
      }
    } else {
      state.browserAutoOpenedKey = "";
    }
    if (state.browserWindowOpen && !state.browserExpired && next.live !== false) {
      connectBrowserStream();
    }
  }

  function renderBrowserToolbarButton() {
    const btn = el("builder-browser-btn");
    if (!btn) return;
    const meta = state.browserState || state.session?.browser || null;
    const has = Boolean(meta);
    btn.classList.toggle("hidden", !has);
    if (!has) {
      btn.textContent = "Browser";
      btn.classList.remove("is-waiting", "is-active");
      btn.setAttribute("aria-pressed", "false");
      return;
    }
    const awaiting = meta.status === "awaiting_user";
    btn.textContent = awaiting ? "Browser · sign in" : "Browser";
    btn.classList.toggle("is-waiting", awaiting);
    btn.classList.toggle("is-active", Boolean(state.browserWindowOpen));
    btn.setAttribute("aria-pressed", state.browserWindowOpen ? "true" : "false");
    btn.title = awaiting
      ? "Open the Builder browser window to sign in"
      : "Reopen the live Builder browser window";
  }

  function renderBrowserWindow() {
    const root = el("builder-browser-overlay");
    if (!root) return;
    const meta = state.browserState;
    const open = Boolean(state.browserWindowOpen && meta);
    root.hidden = !open;
    root.classList.toggle("is-open", open);
    document.body.classList.toggle("builder-browser-open", open);
    if (!open) return;

    const live = meta.live !== false && !state.browserExpired;
    const awaiting = meta.status === "awaiting_user";
    const working = Boolean(state.busy || state.browserHandoffBusy);
    // The sign-in handoff belongs to the user: keep the page interactive while
    // a Builder turn is running in the background.
    const interactive = live && awaiting && !state.browserHandoffBusy;

    const statusEl = el("builder-browser-status");
    if (statusEl) {
      let statusText = "Live";
      let statusClass = "is-live";
      if (!live) {
        statusText = "Session expired";
        statusClass = "is-expired";
      } else if (state.browserHandoffBusy) {
        statusText = "Builder is working…";
        statusClass = "is-busy";
      } else if (awaiting) {
        statusText = "Waiting for you to sign in";
        statusClass = "is-awaiting";
      } else if (working) {
        statusText = "Builder is working…";
        statusClass = "is-busy";
      } else if (state.browserStreamState === "reconnecting") {
        statusText = "Reconnecting…";
        statusClass = "is-connecting";
      } else if (state.browserStreamState !== "open") {
        statusText = "Connecting…";
        statusClass = "is-connecting";
      }
      statusEl.textContent = statusText;
      statusEl.className = `builder-browser-status ${statusClass}`;
    }
    const dot = el("builder-browser-dot");
    if (dot) {
      dot.className = `builder-browser-dot ${!live ? "is-expired" : awaiting && !state.browserHandoffBusy ? "is-awaiting" : "is-live"}`;
    }
    if (!interactive) {
      state.browserUrlEditing = false;
      state.browserUrlDirty = false;
    }
    const urlInput = el("builder-browser-url-input");
    if (urlInput) {
      if (!state.browserUrlEditing && !state.browserUrlDirty) {
        const nextUrl = meta.url || "about:blank";
        if (urlInput.value !== nextUrl) urlInput.value = nextUrl;
      }
      urlInput.title = meta.title ? `${meta.title} — ${meta.url || ""}` : meta.url || "";
      urlInput.disabled = !interactive;
    }
    const goBtn = el("builder-browser-go-btn");
    if (goBtn) goBtn.disabled = !interactive;
    const stopBtn = el("builder-browser-stop-btn");
    if (stopBtn) stopBtn.disabled = !interactive;
    const backBtn = el("builder-browser-back-btn");
    if (backBtn) {
      backBtn.disabled = !interactive || !meta.canGoBack;
      backBtn.title = meta.canGoBack ? "Back" : "No previous page";
    }
    const forwardBtn = el("builder-browser-forward-btn");
    if (forwardBtn) {
      forwardBtn.disabled = !interactive || !meta.canGoForward;
      forwardBtn.title = meta.canGoForward ? "Forward" : "No next page";
    }

    const banner = el("builder-browser-banner");
    const showBanner = live && awaiting && !state.browserHandoffBusy;
    if (banner) banner.classList.toggle("hidden", !showBanner);
    const bannerCopy = el("builder-browser-banner-copy");
    if (bannerCopy) {
      bannerCopy.textContent =
        meta.handoff?.instructions ||
        "Sign in on this page, then click “I'm logged in — take over” to let Builder continue.";
    }
    const takeoverBtn = el("builder-browser-takeover-btn");
    if (takeoverBtn) {
      takeoverBtn.disabled = working;
      takeoverBtn.textContent = state.browserHandoffBusy
        ? "Taking over…"
        : "I'm logged in — take over";
    }

    const expiredEl = el("builder-browser-expired");
    if (expiredEl) expiredEl.classList.toggle("hidden", live);

    const lockEl = el("builder-browser-lock");
    const showLock = live && !awaiting;
    if (lockEl) {
      lockEl.classList.toggle("hidden", !showLock);
      lockEl.textContent = working
        ? "Builder is working — the browser is read-only while it acts."
        : "Builder is in control — the browser is read-only until it hands off to you.";
    }

    const loadingEl = el("builder-browser-loading");
    if (loadingEl) {
      const showLoading = live && !state.browserHasFrame;
      loadingEl.classList.toggle("hidden", !showLoading);
      loadingEl.textContent =
        state.browserStreamState === "reconnecting"
          ? "Reconnecting to browser…"
          : "Connecting to browser…";
    }

    const wrap = el("builder-browser-viewport-wrap");
    if (wrap) wrap.classList.toggle("is-interactive", interactive);
    const capture = el("builder-browser-capture");
    if (capture) {
      capture.disabled = !interactive;
      if (!interactive) capture.value = "";
    }
    const endBtn = el("builder-browser-end-btn");
    if (endBtn) endBtn.disabled = false;
  }

  function hideBrowserWindow() {
    state.browserWindowOpen = false;
    closeBrowserStream();
    renderBrowserWindow();
    renderBrowserToolbarButton();
  }

  function showBrowserWindow() {
    const meta = state.browserState || state.session?.browser;
    if (!meta) return;
    state.browserWindowOpen = true;
    renderBrowserWindow();
    renderBrowserToolbarButton();
    if (!state.browserExpired) connectBrowserStream();
    setTimeout(() => {
      if (browserInputAllowed()) {
        el("builder-browser-capture")?.focus({ preventScroll: true });
      }
    }, 30);
  }

  function normalizeBrowserUrlInput(raw) {
    const value = String(raw ?? "").trim();
    if (!value) return "";
    if (/^https?:\/\//i.test(value)) return value;
    // Other schemes (file:, javascript:, data:, …) are passed through so the
    // server rejects them with the shared http(s)-only validation message.
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return value;
    if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(value)) return value;
    const hostPort = value.split(/[/?#]/, 1)[0] || "";
    const host = hostPort.startsWith("[")
      ? hostPort.slice(0, hostPort.indexOf("]") + 1)
      : hostPort.split(":")[0];
    const lower = host.toLowerCase();
    const isLocal =
      lower === "localhost" ||
      lower === "[::1]" ||
      /^\d{1,3}(?:\.\d{1,3}){3}$/.test(lower) ||
      !lower.includes(".");
    return `${isLocal ? "http" : "https"}://${value}`;
  }

  async function sendBrowserInput(payload) {
    if (!browserInputAllowed()) return null;
    const sessionId = state.activeSessionId;
    if (!sessionId) return null;
    try {
      return await api(`/api/builder/sessions/${encodeURIComponent(sessionId)}/browser/input`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
    } catch (err) {
      const now = Date.now();
      if (now - state.browserInputErrorAt > 3000) {
        state.browserInputErrorAt = now;
        console.warn("[builder] browser input failed:", err?.message || err);
        toast(err?.message || "Browser input failed", true);
      }
      if (/expired|not open/i.test(String(err?.message || ""))) {
        state.browserExpired = true;
        closeBrowserStream();
        if (state.browserState) state.browserState = { ...state.browserState, live: false };
        state.browserWindowOpen = true;
        renderBrowserWindow();
      }
      return null;
    }
  }

  async function navigateBrowserUrl(raw) {
    if (!browserInputAllowed()) return;
    const targetUrl = normalizeBrowserUrlInput(raw);
    if (!targetUrl) {
      toast("Enter a URL to open.", true);
      return;
    }
    const res = await sendBrowserInput({ type: "navigate", url: targetUrl });
    if (res) {
      state.browserUrlEditing = false;
      state.browserUrlDirty = false;
      if (res.url && state.browserState) {
        state.browserState = { ...state.browserState, url: res.url };
      }
    }
    renderBrowserWindow();
  }

  async function runBrowserHistory(direction) {
    if (!browserInputAllowed()) return;
    state.browserUrlEditing = false;
    state.browserUrlDirty = false;
    const res = await sendBrowserInput({ type: direction });
    if (res?.url && state.browserState) {
      state.browserState = { ...state.browserState, url: res.url };
    }
    renderBrowserWindow();
  }

  async function stopBrowserLoading() {
    if (!browserInputAllowed()) return;
    await sendBrowserInput({ type: "stop" });
  }

  async function startBrowserTakeover() {
    if (state.busy || state.browserHandoffBusy) return;
    const sessionId = state.activeSessionId;
    const meta = state.browserState;
    if (!sessionId || !meta || meta.status !== "awaiting_user" || meta.live === false) return;
    const takeoverText =
      "I'm logged in — take over and continue the task on the current page.";
    const provider = el("builder-provider-select")?.value || undefined;
    state.browserHandoffBusy = true;
    state.busy = true;
    state.lastError = null;
    state.optimisticMessages = [
      { role: "user", content: takeoverText, at: new Date().toISOString() },
    ];
    renderChat();
    renderBrowserWindow();
    renderBrowserToolbarButton();
    try {
      const res = await api(
        `/api/builder/sessions/${encodeURIComponent(sessionId)}/browser/handoff`,
        { method: "POST", body: JSON.stringify({ provider }) },
      );
      await applyTurnResult(res);
    } catch (err) {
      const msg = err?.message || "Could not resume Builder";
      state.lastError = { message: msg, retryText: null };
      await api(`/api/builder/sessions/${encodeURIComponent(sessionId)}`)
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
      toast(msg, true);
    } finally {
      state.browserHandoffBusy = false;
      state.busy = false;
      renderChat();
      renderBrowserWindow();
      renderBrowserToolbarButton();
    }
  }

  async function endBuilderBrowser() {
    const sessionId = state.activeSessionId;
    if (!sessionId) return;
    try {
      await api(`/api/builder/sessions/${encodeURIComponent(sessionId)}/browser/close`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      closeBrowserStream();
      state.browserState = null;
      state.browserWindowOpen = false;
      state.browserExpired = false;
      state.browserAutoOpenedKey = "";
      resetBrowserFrame();
      if (state.session) state.session.browser = null;
      renderBrowserWindow();
      renderBrowserToolbarButton();
    } catch (err) {
      toast(err?.message || "Could not close the browser session", true);
    }
  }

  async function askBuilderToReopenBrowser() {
    const url = state.browserState?.url || state.session?.browser?.url || "";
    const prompt = url
      ? `The Builder browser session expired. Reopen ${url} in the browser and continue where you left off.`
      : "The Builder browser session expired. Reopen the site in the browser and continue where you left off.";
    await sendMessage(prompt);
  }

  function bindBuilderBrowserEvents() {
    const overlay = el("builder-browser-overlay");
    if (!overlay || overlay.dataset.bound === "1") return;
    overlay.dataset.bound = "1";

    el("builder-browser-btn")?.addEventListener("click", () => {
      if (state.browserWindowOpen) hideBrowserWindow();
      else showBrowserWindow();
    });
    el("builder-browser-hide-btn")?.addEventListener("click", hideBrowserWindow);
    el("builder-browser-end-btn")?.addEventListener("click", () => {
      endBuilderBrowser().catch((err) => toast(err?.message || "Could not close browser", true));
    });
    el("builder-browser-takeover-btn")?.addEventListener("click", () => {
      startBrowserTakeover().catch((err) => toast(err?.message || "Could not resume Builder", true));
    });
    el("builder-browser-reopen-btn")?.addEventListener("click", () => {
      askBuilderToReopenBrowser().catch((err) =>
        toast(err?.message || "Could not reopen browser", true),
      );
    });

    const urlForm = el("builder-browser-url-form");
    const urlInput = el("builder-browser-url-input");
    urlForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      navigateBrowserUrl(urlInput?.value || "").catch((err) =>
        toast(err?.message || "Could not open that URL", true),
      );
    });
    urlInput?.addEventListener("focus", () => {
      state.browserUrlEditing = true;
    });
    urlInput?.addEventListener("input", () => {
      state.browserUrlDirty = true;
    });
    urlInput?.addEventListener("blur", () => {
      state.browserUrlEditing = false;
      if (!state.browserUrlDirty) renderBrowserWindow();
    });
    urlInput?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        navigateBrowserUrl(urlInput.value || "").catch((err) =>
          toast(err?.message || "Could not open that URL", true),
        );
        return;
      }
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      state.browserUrlEditing = false;
      state.browserUrlDirty = false;
      urlInput.value = state.browserState?.url || "";
      urlInput.blur();
      renderBrowserWindow();
    });
    el("builder-browser-back-btn")?.addEventListener("click", () => {
      runBrowserHistory("back").catch((err) =>
        toast(err?.message || "Could not go back", true),
      );
    });
    el("builder-browser-forward-btn")?.addEventListener("click", () => {
      runBrowserHistory("forward").catch((err) =>
        toast(err?.message || "Could not go forward", true),
      );
    });
    el("builder-browser-stop-btn")?.addEventListener("click", () => {
      stopBrowserLoading().catch((err) => toast(err?.message || "Could not stop loading", true));
    });

    const wrap = el("builder-browser-viewport-wrap");
    const capture = el("builder-browser-capture");

    wrap?.addEventListener("click", (e) => {
      if (e.target instanceof Element && e.target.closest(".builder-browser-lock")) return;
      if (!browserInputAllowed()) return;
      capture?.focus({ preventScroll: true });
      const point = browserPointFromEvent(e);
      if (!point) return;
      const clickCount = Math.max(1, Math.min(3, Number(e.detail) || 1));
      sendBrowserInput({
        type: "mouse",
        action: "click",
        x: point.x,
        y: point.y,
        button: "left",
        clickCount,
        modifiers: modifierMask(e),
      });
    });
    wrap?.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      if (!browserInputAllowed()) return;
      const point = browserPointFromEvent(e);
      if (!point) return;
      sendBrowserInput({
        type: "mouse",
        action: "click",
        x: point.x,
        y: point.y,
        button: "right",
        clickCount: 1,
        modifiers: modifierMask(e),
      });
    });
    wrap?.addEventListener(
      "wheel",
      (e) => {
        if (!browserInputAllowed()) return;
        e.preventDefault();
        const point = browserPointFromEvent(e);
        if (!point) return;
        if (!browserWheelAccum) {
          browserWheelAccum = { x: point.x, y: point.y, deltaX: 0, deltaY: 0, modifiers: 0 };
        }
        browserWheelAccum.x = point.x;
        browserWheelAccum.y = point.y;
        browserWheelAccum.deltaX += Number(e.deltaX) || 0;
        browserWheelAccum.deltaY += Number(e.deltaY) || 0;
        browserWheelAccum.modifiers = modifierMask(e);
        if (browserWheelTimer) return;
        browserWheelTimer = setTimeout(() => {
          const payload = browserWheelAccum;
          browserWheelAccum = null;
          browserWheelTimer = null;
          if (payload) {
            sendBrowserInput({ type: "wheel", ...payload });
          }
        }, 50);
      },
      { passive: false },
    );

    const navigationKeys = new Set([
      "Enter",
      "Tab",
      "Escape",
      "Backspace",
      "Delete",
      "ArrowUp",
      "ArrowDown",
      "ArrowLeft",
      "ArrowRight",
      "Home",
      "End",
      "PageUp",
      "PageDown",
    ]);
    capture?.addEventListener("keydown", (e) => {
      if (!browserInputAllowed()) {
        e.preventDefault();
        return;
      }
      if (e.isComposing || state.browserComposing) return;
      const key = e.key;
      if (typeof key !== "string" || !key) return;
      if (["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(key)) return;
      const hasShortcut = e.metaKey || e.ctrlKey || e.altKey;
      if (hasShortcut) {
        if (key.toLowerCase() === "v" && (e.metaKey || e.ctrlKey)) return; // handled by paste
        e.preventDefault();
        e.stopPropagation();
        sendBrowserInput({
          type: "key",
          key: key.length === 1 ? key.toLowerCase() : key,
          code: e.code || "",
          modifiers: modifierMask(e),
          action: "press",
        });
        return;
      }
      if (navigationKeys.has(key)) {
        e.preventDefault();
        e.stopPropagation();
        if (capture) capture.value = "";
        sendBrowserInput({
          type: "key",
          key,
          code: e.code || "",
          modifiers: modifierMask(e),
          action: "press",
        });
      }
    });
    capture?.addEventListener("compositionstart", () => {
      state.browserComposing = true;
    });
    capture?.addEventListener("compositionend", () => {
      state.browserComposing = false;
      const text = capture.value;
      capture.value = "";
      if (text && browserInputAllowed()) sendBrowserInput({ type: "text", text });
    });
    capture?.addEventListener("input", () => {
      if (state.browserComposing) return;
      const text = capture.value;
      capture.value = "";
      if (text && browserInputAllowed()) sendBrowserInput({ type: "text", text });
    });
    capture?.addEventListener("paste", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const text = e.clipboardData?.getData("text/plain") || "";
      if (capture) capture.value = "";
      if (text && browserInputAllowed()) sendBrowserInput({ type: "paste", text });
    });
    capture?.addEventListener("blur", () => {
      if (capture) capture.value = "";
    });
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

  function renderContextChip() {
    const chip = el("builder-context-chip");
    if (!chip) return;
    const ctx = state.context;
    if (!ctx || (!ctx.workflow_id && !ctx.member_id)) {
      chip.classList.add("hidden");
      chip.innerHTML = "";
      return;
    }
    if (ctx.workflow_id) {
      chip.innerHTML = `<span class="builder-context-kicker">Editing workflow</span><strong>${esc(
        ctx.workflow_name || ctx.workflow_id,
      )}</strong> <code>${esc(ctx.workflow_id)}</code>`;
    } else {
      chip.innerHTML = `<span class="builder-context-kicker">Viewing member</span><strong>${esc(
        ctx.member_name || ctx.member_id,
      )}</strong> <code>${esc(ctx.member_id)}</code>`;
    }
    chip.classList.remove("hidden");
  }

  function renderTabs() {
    const tab = state.tab === "artifacts" ? "artifacts" : "chat";
    const root = el("builder-view");
    if (root) root.dataset.builderTab = tab;
    root?.querySelectorAll("[data-builder-tab]").forEach((btn) => {
      const active = btn.dataset.builderTab === tab;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    el("builder-pane-chat")?.classList.toggle("hidden", tab !== "chat");
    el("builder-pane-artifacts")?.classList.toggle("hidden", tab !== "artifacts");
    if (tab === "artifacts") renderArtifactsTab();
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

  function renderEmptyState() {
    const ctx = state.context;
    if (ctx?.workflow_id) {
      const name = ctx.workflow_name || ctx.workflow_id;
      return `
        <div class="builder-empty">
          <div class="builder-context-kicker">Workflow copilot</div>
          <h3>${esc(name)}</h3>
          <p class="meta">
            Chat to add, reorder, or change steps. Builder reads the current workflow, edits
            <code>team/${esc(getTeamId() || "1")}/workflows/${esc(ctx.workflow_id)}/workflow.yaml</code>,
            and the editor refreshes automatically after changes. Never paste API keys here.
          </p>
          <div class="builder-starters">
            <button type="button" class="ghost builder-starter-btn" data-prompt="Explain what this workflow does step by step and point out any fragile steps or missing error handling.">
              Explain this workflow
            </button>
            <button type="button" class="ghost builder-starter-btn" data-prompt="Add a new step to this workflow. Ask me what it should do if anything is unclear, keep the existing steps intact, and test the workflow afterwards.">
              Add a step
            </button>
            <button type="button" class="ghost builder-starter-btn" data-prompt="Review this workflow for bugs or missing error handling, fix any issues you find, and run it end-to-end to verify.">
              Review &amp; fix
            </button>
            <button type="button" class="ghost builder-starter-btn" data-prompt="Run this workflow end-to-end and summarize the results for me.">
              Run a test
            </button>
          </div>
        </div>
      `;
    }
    if (ctx?.member_id) {
      const name = ctx.member_name || ctx.member_id;
      return `
        <div class="builder-empty">
          <div class="builder-context-kicker">Member copilot</div>
          <h3>${esc(name)}</h3>
          <p class="meta">
            Ask Builder to refine this member's instructions, apps, skills, or linked workflows.
            Changes save to <code>team/${esc(getTeamId() || "1")}/member/${esc(ctx.member_id)}/</code> (zero secrets).
          </p>
          <div class="builder-starters">
            <button type="button" class="ghost builder-starter-btn" data-prompt="Review this member's configuration and suggest improvements to their instructions, apps, and skills.">
              Review this member
            </button>
            <button type="button" class="ghost builder-starter-btn" data-prompt="Help me build a workflow for this member. Ask me a few quick questions to scope it first.">
              Build a workflow for them
            </button>
          </div>
        </div>
      `;
    }
    return `
      <div class="builder-empty">
        <h3>Build anything in-app</h3>
        <p class="meta">
          Tell the Builder what you want automated. It asks quick questions, writes shareable
          <code>team/${esc(getTeamId() || "1")}/</code> config (zero secrets), assigns apps and skills,
          schedules runs, and tests workflows automatically. Configure app credentials in Team Settings → Apps or Member → Apps.
        </p>
        <div class="builder-starters">
          <button type="button" class="ghost builder-starter-btn" data-prompt="Help me build a new AI team member, assign the right apps and skills, and generate a workflow for it. Ask me a few quick questions first.">
            Build member + workflow
          </button>
          <button type="button" class="ghost builder-starter-btn" data-prompt="Help me design a multi-step workflow for an existing member on this team. Ask me a few questions to scope it.">
            Generate a workflow
          </button>
          <button type="button" class="ghost builder-starter-btn" data-prompt="Help me create or update a reusable skill and schedule an existing workflow to run automatically. Ask me a few quick questions first.">
            Add skill + schedule
          </button>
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
      feed.innerHTML = renderEmptyState();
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
          const isAssistant = m.role !== "user";
          const bodyHtml = isAssistant
            ? renderMarkdown(m.content)
            : esc(m.content).replace(/\n/g, "<br>");
          const bodyClass = isAssistant
            ? "builder-msg-body wf-inspector-markdown"
            : "builder-msg-body";
          return `
            <div class="builder-msg builder-msg-${esc(m.role)}">
              <div class="builder-msg-meta">
                <strong>${m.role === "user" ? "You" : "Teams Builder"}</strong>
                <span class="meta">${esc(formatTime(m.at))}</span>
              </div>
              <div class="${bodyClass}">${bodyHtml}</div>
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
    const artifacts = state.session?.artifacts || { members: [], workflows: [], skills: [], schedules: [] };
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
                  <div class="builder-artifact-actions">
                    <button type="button" class="ghost small" data-builder-edit-workflow="${esc(w.id)}" data-builder-edit-workflow-name="${esc(w.name || w.id)}">Chat</button>
                    <button type="button" class="ghost builder-nav-btn" data-route="${esc(teamHash(`/workflows/${encodeURIComponent(w.id)}`))}">Open</button>
                  </div>
                </div>
              `;
            })
            .join("");

    const enabledSkills = state.enabledSkillIds
      .map((id) => state.skills.find((skill) => skill.id === id))
      .filter(Boolean);
    const skillRows =
      enabledSkills.length === 0
        ? `<p class="meta">No skills installed on this team yet.</p>`
        : enabledSkills
            .map((s) => {
              const isSession = (artifacts.skills || []).includes(s.id);
              return `
                <div class="builder-artifact-row">
                  <div>
                    <strong>${esc(s.name)}</strong> <code>${esc(s.id)}</code>
                    ${isSession ? `<span class="builder-pill">This build</span>` : ""}
                    <div class="meta">${esc(s.description || "")}</div>
                  </div>
                </div>
              `;
            })
            .join("");

    const scheduleRows =
      state.schedules.length === 0
        ? `<p class="meta">No schedules yet.</p>`
        : state.schedules
            .map((sch) => {
              const isSession = (artifacts.schedules || []).includes(sch.id);
              const target = [sch.workflow_name || sch.workflow_id, sch.member_name || sch.member_id]
                .filter(Boolean)
                .join(" · ");
              const details = [
                sch.enabled === false ? "disabled" : "enabled",
                sch.mode === "once" ? "one-time" : sch.interval_minutes ? `every ${sch.interval_minutes}m` : "recurring",
                sch.next_run_at ? `next ${new Date(sch.next_run_at).toLocaleString()}` : "",
              ]
                .filter(Boolean)
                .join(" · ");
              return `
                <div class="builder-artifact-row">
                  <div>
                    <strong>${esc(sch.name || sch.id)}</strong>
                    ${isSession ? `<span class="builder-pill">This build</span>` : ""}
                    <div class="meta">${esc(target)}</div>
                    <div class="meta">${esc(details)}</div>
                  </div>
                  <button type="button" class="ghost builder-nav-btn" data-route="${esc(teamHash("/schedules"))}">Open</button>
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
        <h4>Skills</h4>
        <div class="stack">${skillRows}</div>
      </div>

      <div class="builder-section">
        <h4>Schedules</h4>
        <div class="stack">${scheduleRows}</div>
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
    renderContextChip();
    renderTabs();
    renderChat();
    renderArtifactsTab();
    syncBuilderBrowser();
    renderBrowserToolbarButton();
    renderBrowserWindow();
  }

  function setOpenUi(open) {
    const root = el("builder-view");
    const backdrop = el("builder-backdrop");
    if (root) root.hidden = !open;
    if (backdrop) backdrop.hidden = !open;
    document.body.classList.toggle("builder-open", open);
    root?.classList.toggle("is-open", open);
    for (const id of ["builder-fab", "builder-topbar-btn"]) {
      const btn = el(id);
      if (!btn) continue;
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      btn.classList.toggle("is-active", open);
    }
    const navBtn = el("hs-nav-builder");
    if (navBtn) {
      navBtn.classList.toggle("is-active", open);
      navBtn.setAttribute("aria-expanded", open ? "true" : "false");
    }
  }

  function setContext(raw) {
    const next = normalizeContext(raw);
    const prevKey = JSON.stringify(state.context || null);
    const nextKey = JSON.stringify(next || null);
    state.context = next;
    if (prevKey !== nextKey) {
      renderContextChip();
      renderChat();
    }
  }

  function bindEventsOnce() {
    const root = el("builder-view");
    if (!root || root.dataset.bound === "1") return;
    root.dataset.bound = "1";
    bindBuilderBrowserEvents();

    el("builder-new-session-btn")?.addEventListener("click", () => {
      startNewSession({ context: state.context }).catch((err) => toast(err.message, true));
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

    root.querySelectorAll("[data-builder-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.dataset.builderTab === "artifacts" ? "artifacts" : "chat";
        if (next === state.tab) return;
        state.tab = next;
        renderTabs();
      });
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

      const editWfBtn = target.closest("[data-builder-edit-workflow]");
      if (editWfBtn) {
        const id = editWfBtn.dataset.builderEditWorkflow || "";
        if (!id) return;
        const name = editWfBtn.dataset.builderEditWorkflowName || id;
        setContext({ workflow_id: id, workflow_name: name, page: "workflow-editor" });
        state.tab = "chat";
        renderTabs();
        await ensureSessionForContext().catch((err) => toast(err.message, true));
        renderAll();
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

    const toggleOrOpen = () => {
      if (state.open) close();
      else open().catch((err) => toast(err.message || "Could not open Builder", true));
    };
    el("builder-fab")?.addEventListener("click", toggleOrOpen);
    el("builder-topbar-btn")?.addEventListener("click", toggleOrOpen);
    el("builder-close-btn")?.addEventListener("click", () => close());
    el("builder-backdrop")?.addEventListener("click", () => close());
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && state.open) close();
    });
  }

  function close() {
    if (!state.open) return;
    state.open = false;
    setOpenUi(false);
  }

  async function open(options = {}) {
    bindEventsOnce();
    if (options.context !== undefined) setContext(options.context);
    state.open = true;
    setOpenUi(true);
    await Promise.all([
      loadSessions().catch((err) => {
        state.sessions = [];
        toast(
          err.message ||
            "Could not load builder sessions (restart UI server if recently updated)",
          true,
        );
      }),
      refreshSideData(),
    ]);
    await ensureSessionForContext().catch((err) => {
      console.warn("[builder] session bootstrap failed:", err?.message || err);
    });
    renderAll();
    setTimeout(() => el("builder-chat-input")?.focus(), 40);
  }

  async function openForWorkflow(workflow) {
    const id = typeof workflow === "string" ? workflow : workflow?.id || "";
    const name = typeof workflow === "string" ? workflow : workflow?.name || id;
    if (!id) return;
    return open({
      context: {
        workflow_id: id,
        workflow_name: name,
        page: "workflow-editor",
      },
    });
  }

  function toggle() {
    if (state.open) {
      close();
      return Promise.resolve();
    }
    return open();
  }

  function resetForTeamChange() {
    state.sessions = [];
    state.activeSessionId = null;
    state.session = null;
    state.context = null;
    state.optimisticMessages = [];
    state.lastError = null;
    state.questionAnswers = {};
    state.browserSessionId = null;
    state.browserWindowOpen = false;
    state.browserState = null;
    state.browserExpired = false;
    state.browserStreamState = "idle";
    state.browserAutoOpenedKey = "";
    state.browserHandoffBusy = false;
    state.browserComposing = false;
    closeBrowserStream();
    resetBrowserFrame();
    close();
    renderAll();
  }

  return {
    open,
    openForWorkflow,
    close,
    toggle,
    setContext,
    isOpen: () => state.open,
    refreshSideData,
    resetForTeamChange,
    refresh: () => renderAll(),
  };
}

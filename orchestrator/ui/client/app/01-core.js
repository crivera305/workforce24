// 01-core.js — Imports, DOM refs, shared state, routing/api, model selects, toast, small shared helpers. (source lines 1-787; concatenated in filename order into /app.js)
import { createBuilderStudio } from "./builder.js";
import {
  initIntegrationRegistry,
  listWorkspaceApps,
  stepIconOverride,
  teamAppNeedsCredentials,
  teamAppConfigured,
  teamAppHealthClass,
  teamAppAttentionBadge,
  renderTeamAppConfigHtml,
  afterRenderTeamApps,
  handleTeamAppConfigClick,
  loadMemberIntegrationData,
  renderMemberAppSettingsPanel,
  bindMemberAppSettings,
  mountWorkspaceApp,
  unmountWorkspaceApp,
  getActiveWorkspaceAppId,
  notifyWorkspaceAppsTeamChange,
  mountStatusWidgets,
  refreshStatusWidgets,
  renderMemberWorkspaceBadges,
  syncWorkflowWebhookSections,
} from "./core/integration-registry.js";

const membersEl = document.getElementById("members");
const executionsEl = document.getElementById("executions");
const tasksEl = document.getElementById("tasks");
const healthEl = document.getElementById("health");
const toastEl = document.getElementById("toast");
const memberEnableWizard = document.getElementById("member-enable-wizard");
const taskForm = document.getElementById("task-form");
const homeView = document.getElementById("home-view");
const builderViewEl = document.getElementById("builder-view");
const membersViewEl = document.getElementById("members-view");
const workflowsViewEl = document.getElementById("workflows-view");
const schedulesViewEl = document.getElementById("schedules-view");
const executionsViewEl = document.getElementById("executions-view");
const workspaceAppsViewEl = document.getElementById("workspace-apps-view");
const workspaceAppsRootEl = document.getElementById("workspace-apps-root");
const workspaceMarketplaceViewEl = document.getElementById("workspace-marketplace-view");
const workspaceMarketplaceRootEl = document.getElementById("workspace-marketplace-root");
const executionViewEl = document.getElementById("execution-view");
const executionDetailEl = document.getElementById("execution-detail");
const memberView = document.getElementById("member-view");
const workflowView = document.getElementById("workflow-view");
const workflowNewView = document.getElementById("workflow-new-view");
const memberNewView = document.getElementById("member-new-view");
const teamSettingsView = document.getElementById("team-settings-view");
const adminView = document.getElementById("admin-view");
const workforceView = document.getElementById("workforce-view");

const IS_WORKFORCE_HOST =
  window.location.hostname === "workforce.localhost" ||
  window.location.hostname.startsWith("workforce.");

function siblingPortalOrigin(subdomain) {
  const port = window.location.port ? `:${window.location.port}` : "";
  return `${window.location.protocol}//${subdomain}.localhost${port}`;
}

function applyPortalBranding() {
  const brandText = document.querySelector(".hs-brand-text");
  const teamPill = document.getElementById("hs-topbar-team-btn");
  const workforceLink = document.getElementById("nav-workforce-link");
  const superAdminLink = document.querySelector('.hs-super-admin-link[href="/admin"]');
  if (IS_WORKFORCE_HOST) {
    document.body.classList.add("is-workforce-portal");
    if (brandText) brandText.textContent = "Workforce";
    teamPill?.classList.add("hidden");
    workforceLink?.classList.add("hidden");
    if (superAdminLink) {
      superAdminLink.classList.add("hidden");
    }
    const sidebarTeamLink = document.getElementById("wf-sidebar-team-link");
    if (sidebarTeamLink) {
      sidebarTeamLink.href = `${siblingPortalOrigin("team")}/admin`;
    }
  } else {
    if (brandText) brandText.textContent = "Team";
    if (workforceLink) {
      workforceLink.href = siblingPortalOrigin("workforce");
      workforceLink.target = "_blank";
      workforceLink.rel = "noopener noreferrer";
      workforceLink.title = "Open Enterprise Workforce (workforce.localhost)";
    }
  }
}
applyPortalBranding();

async function focusTeamAppSettings(appId) {
  openTeamAppSettingsIds.add(appId);
  const target = teamHash("/settings");
  if (currentPath() !== target) {
    navigate(target);
  } else {
    await showTeamSettings("settings", { scrollTo: "#team-apps-panel" });
  }
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    const row = document.querySelector(`[data-team-app-id="${CSS.escape(appId)}"]`);
    const panel = document.querySelector(`[data-team-app-settings="${CSS.escape(appId)}"]`);
    const settingsBtn = row?.querySelector("[data-open-team-app-settings]");
    if (row && panel) {
      panel.classList.add("is-open");
      panel.removeAttribute("hidden");
      row.classList.add("is-config-open");
      settingsBtn?.classList.add("is-active");
      settingsBtn?.setAttribute("aria-expanded", "true");
      row.scrollIntoView({ behavior: "smooth", block: "center" });
      return true;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

let state = {
  members: [],
  workflows: [],
  executions: [],
  tasks: [],
  templates: [],
  models: [{ id: "auto", label: "Auto", provider: "cursor" }],
  providers: [],
};

let activeMemberId = null;
let workflowReturnHash = null;
let pendingWorkflowLink = null;
let activeMemberName = null;
let activeChatId = null;
let activeMemberSection = "chat";
let pendingSettingsScrollTo = null;
/** Cached member chat summaries (includes source / execution_id). */
let memberChatsCache = [];
/** "chat" = interactive chats; "executions" = workflow/webhook run chats. */
let memberChatScope = "chat";
/** "home" = centered Architect-style hero view; "thread" = active conversation. */
let memberChatViewMode = "home";
let memberSidebarSearch = "";
let memberSuggestionSetIdx = 0;
let memberCurrentAppsCache = [];
let memberActiveInstructionFile = "agents_md";
let memberInstructionDocs = {
  agents_md: "",
  instructions: "",
  paths: { agents_md: "AGENTS.md", instructions: "instructions.md" },
  policies: [],
  rules: [],
};
function memberBasePath() {
  return "/members";
}
let chatBusy = false;
let memberChatMessagesCache = [];
let memberChatLiveTools = [];
let memberChatExpandedTool = null;
let memberChatLastError = null;
let memberLogsPollTimer = null;
let memberLogsCache = [];
let memberLogsTypeFilter = "all";
let memberLogsSearch = "";
const memberLogsExpandedIds = new Set();
let memberLogsFeedSignature = "";
let memberExecutionsCache = [];
const memberExecFilters = {
  search: "",
  status: "",
  sort: "created_desc",
};
let workspaceExecutionsCache = [];
/** @type {"details" | "analytics"} */
let workspaceExecTab = "details";
const workspaceExecFilters = {
  search: "",
  status: "",
  member: "",
  /** YYYY-MM-DD local calendar day, or "" for all days. */
  day: "",
  sort: "created_desc",
};
const workspaceWorkflowFilters = {
  search: "",
  member: "",
  app: "",
  sort: "name_asc",
};
let workspaceWorkflowTab = "assigned";
const workflowTemplateFilters = {
  search: "",
  app: "",
};
let assignedSkillIds = new Set();
let assignedAppIds = new Set();
let assignedAppsById = new Map();
let assignedSkillsById = new Map();
let openAppSettingsIds = new Set();
let skillToggleBusy = false;

function toast(message, isError = false) {
  toastEl.textContent = message;
  toastEl.classList.toggle("error", isError);
  toastEl.classList.remove("hidden");
  toast._duration = isError ? 9000 : 5500;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => toastEl.classList.add("hidden"), toast._duration);
}

toastEl?.addEventListener("mouseenter", () => {
  clearTimeout(toast._t);
});
toastEl?.addEventListener("mouseleave", () => {
  if (!toastEl.classList.contains("hidden")) {
    clearTimeout(toast._t);
    toast._t = setTimeout(() => toastEl.classList.add("hidden"), 2500);
  }
});
toastEl?.addEventListener("click", () => {
  clearTimeout(toast._t);
  toastEl.classList.add("hidden");
});

let activeTeamId = null;
let loadedTeamId = null;
let defaultTeamId = null;
let teamList = [];
let catalogState = {
  defaults: { default_member_template: null, default_apps: [], default_skills: [] },
  apps: [],
  skills: [],
  workflows: [],
  member_templates: [],
};
let adminSection = "home";
let teamEnabledApps = new Set();
let teamEnabledSkills = new Set();
let openTeamAppSettingsIds = new Set();
let workflowStepTypes = [];
const testingWorkflowStepIds = new Set();
/** Workflow id currently running via "Run all steps" (blocking request). */
let workflowRunInFlightId = null;
/** True only while the /run request is in flight (guards double-submit). */
let workflowRunRequestActive = false;
const openStepInspectorIds = new Set();
const stepInspectorTabs = Object.create(null);

function isWorkflowRunInFlight(workflowId = activeWorkflowId) {
  return Boolean(workflowId && workflowRunInFlightId === workflowId);
}

function syncWorkflowRunControls() {
  const runBtn = document.getElementById("workflow-page-run");
  const saveBtn = document.getElementById("workflow-page-save");
  const running = isWorkflowRunInFlight();
  if (runBtn) {
    runBtn.disabled = running || runBtn.classList.contains("is-blocked");
    runBtn.setAttribute("aria-busy", running ? "true" : "false");
    runBtn.classList.toggle("is-running", running);
    runBtn.innerHTML = running
      ? `<span class="wf-spinner" aria-hidden="true"></span> Running…`
      : "Run all steps";
  }
  if (saveBtn) {
    saveBtn.disabled = running;
  }
  const execTitle = document.querySelector(".wf-exec-rail-title strong");
  if (execTitle) {
    execTitle.innerHTML = running
      ? `Execution <span class="wf-badge is-running"><span class="wf-spinner" aria-hidden="true"></span> Running…</span>`
      : "Execution";
  }
  const statusEl = document.getElementById("workflow-page-run-status");
  if (statusEl) {
    statusEl.classList.toggle("hidden", !running);
    statusEl.innerHTML = running
      ? `<span class="wf-spinner" aria-hidden="true"></span> Running all steps — results appear when finished.`
      : "";
  }
}

function setWorkflowRunInFlight(workflowId) {
  workflowRunInFlightId = workflowId || null;
  syncWorkflowRunControls();
  if (activeWorkflowId && (!workflowId || workflowId === activeWorkflowId)) {
    renderWorkflowExecutionPanel();
  }
}

function isStepInspectorOpen(stepId) {
  return openStepInspectorIds.has(stepId);
}

function openStepInspector(stepId, tab = null) {
  if (!stepId) return;
  openStepInspectorIds.add(stepId);
  if (tab) stepInspectorTabs[stepId] = tab;
  else if (!stepInspectorTabs[stepId]) stepInspectorTabs[stepId] = "logs";
}

function closeStepInspector(stepId) {
  if (!stepId) return;
  openStepInspectorIds.delete(stepId);
}

function toggleStepInspector(stepId) {
  if (!stepId) return;
  if (openStepInspectorIds.has(stepId)) closeStepInspector(stepId);
  else openStepInspector(stepId);
}

function getStepInspectorTab(stepId) {
  const tab = stepInspectorTabs[stepId] || "logs";
  // Legacy "output" tab → Preview.
  if (tab === "output") return "preview";
  return tab;
}
let activeWorkflowId = null;
let activeWorkflowScope = "team";
let workflowBuilderDraft = null;
/** Latest/selected result per step — kept in sync with run history for chaining. */
let workflowStepTestResults = {};
/**
 * Saved step test/run history (newest first).
 * @type {Record<string, Array<{ id: string, at: string, result: object }>>}
 */
let workflowStepRunHistory = {};
/** Which saved run is shown per step. @type {Record<string, string>} */
let workflowStepSelectedRunId = {};
const WF_STEP_RUN_HISTORY_MAX = 10;

function wfStepRunsStorageKey(workflowId = activeWorkflowId) {
  if (!workflowId) return null;
  const team = activeTeamId || "team";
  return `workforce.wfStepRuns:${team}:${workflowId}`;
}

function syncStepTestResultFromHistory(stepId) {
  const runs = workflowStepRunHistory[stepId] || [];
  if (!runs.length) {
    delete workflowStepTestResults[stepId];
    delete workflowStepSelectedRunId[stepId];
    return null;
  }
  let selectedId = workflowStepSelectedRunId[stepId];
  let run = runs.find((r) => r.id === selectedId);
  if (!run) {
    run = runs[0];
    workflowStepSelectedRunId[stepId] = run.id;
  }
  workflowStepTestResults[stepId] = run.result;
  return run.result;
}

function persistWorkflowStepRunHistory() {
  const key = wfStepRunsStorageKey();
  if (!key) return;
  try {
    const steps = {};
    for (const [stepId, runs] of Object.entries(workflowStepRunHistory)) {
      if (!Array.isArray(runs) || !runs.length) continue;
      steps[stepId] = {
        selectedId: workflowStepSelectedRunId[stepId] || runs[0]?.id || null,
        runs,
      };
    }
    localStorage.setItem(key, JSON.stringify({ steps }));
  } catch {
    /* quota / private mode */
  }
}

function loadWorkflowStepRunHistory(workflowId) {
  workflowStepRunHistory = {};
  workflowStepSelectedRunId = {};
  workflowStepTestResults = {};
  const key = wfStepRunsStorageKey(workflowId);
  if (!key) return;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    const steps = parsed?.steps && typeof parsed.steps === "object" ? parsed.steps : {};
    for (const [stepId, entry] of Object.entries(steps)) {
      const runs = Array.isArray(entry?.runs)
        ? entry.runs
            .filter((r) => r && r.id && r.result)
            .slice(0, WF_STEP_RUN_HISTORY_MAX)
        : [];
      if (!runs.length) continue;
      workflowStepRunHistory[stepId] = runs;
      workflowStepSelectedRunId[stepId] =
        (entry?.selectedId && runs.some((r) => r.id === entry.selectedId)
          ? entry.selectedId
          : runs[0].id);
      syncStepTestResultFromHistory(stepId);
    }
  } catch {
    workflowStepRunHistory = {};
    workflowStepSelectedRunId = {};
    workflowStepTestResults = {};
  }
}

function clearWorkflowStepRunHistory() {
  workflowStepRunHistory = {};
  workflowStepSelectedRunId = {};
  workflowStepTestResults = {};
  const key = wfStepRunsStorageKey();
  if (!key) return;
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

function recordWorkflowStepRun(stepId, result) {
  if (!stepId || !result) return;
  const runId = `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const entry = {
    id: runId,
    at: new Date().toISOString(),
    result,
  };
  const prev = Array.isArray(workflowStepRunHistory[stepId])
    ? workflowStepRunHistory[stepId]
    : [];
  workflowStepRunHistory[stepId] = [entry, ...prev].slice(0, WF_STEP_RUN_HISTORY_MAX);
  workflowStepSelectedRunId[stepId] = runId;
  syncStepTestResultFromHistory(stepId);
  persistWorkflowStepRunHistory();
}

function selectWorkflowStepRun(stepId, runId) {
  const runs = workflowStepRunHistory[stepId] || [];
  if (!runs.some((r) => r.id === runId)) return;
  workflowStepSelectedRunId[stepId] = runId;
  syncStepTestResultFromHistory(stepId);
  persistWorkflowStepRunHistory();
}

function formatStepRunOptionLabel(run) {
  const result = run?.result;
  const when = run?.at ? new Date(run.at) : null;
  const timeLabel =
    when && !Number.isNaN(when.getTime())
      ? when.toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        })
      : "saved";
  const status = result?.ok === false ? "Failed" : "Passed";
  const ms =
    typeof result?.duration_ms === "number" ? ` · ${result.duration_ms}ms` : "";
  return `${status}${ms} · ${timeLabel}`;
}

function renderStepRunHistorySelect(stepId) {
  const runs = workflowStepRunHistory[stepId] || [];
  if (runs.length < 1) return "";
  const selectedId = workflowStepSelectedRunId[stepId] || runs[0]?.id;
  const options = runs
    .map(
      (run) =>
        `<option value="${escapeHtml(run.id)}" ${
          run.id === selectedId ? "selected" : ""
        }>${escapeHtml(formatStepRunOptionLabel(run))}</option>`,
    )
    .join("");
  return `<label class="wf-step-run-select">
    <span class="meta">Saved run</span>
    <select data-step-run-select="${escapeHtml(stepId)}" aria-label="Choose saved step run">
      ${options}
    </select>
  </label>`;
}

/** @type {"studio" | "advanced"} */
let workflowViewMode = (() => {
  try {
    const saved = localStorage.getItem("wf-view-mode");
    if (saved === "advanced" || saved === "studio") return saved;
  } catch {
    /* ignore */
  }
  return "studio";
})();
/** Selected step id while Advanced canvas is open. */
let advancedSelectedStepId = null;
/** Advanced modal primary tab: details | output */
let advancedModalTab = "details";
let advancedModalEscHandler = null;
let teamSecretsSnapshot = {};
let teamSettingsSnapshot = {};
let teamAppToggleBusy = false;
let teamEnabledProviders = new Set();
let openTeamProviderSettingsIds = new Set();
let teamProviderToggleBusy = false;

/** `/team/<id>[/rest]` -> { teamId, rest }, or null when the hash names no team. */
function teamRouteFromHash() {
  const match = currentPath().match(/^\/team\/([a-z0-9]+(?:-[a-z0-9]+)*)(\/.*)?$/);
  if (!match) return null;
  return { teamId: match[1], rest: match[2] || "" };
}

/** Hash for a route inside the active team, e.g. teamHash("/team/1/settings"). */
// Routes are real paths (/team/1/admin). navigate() changes the URL and runs the
// route handlers; plain <a href="/..."> links are routed by the click handler below.
function currentPath() {
  return location.pathname;
}

function navigate(path) {
  if (path === currentPath()) return;
  history.pushState(null, "", path);
  window.dispatchEvent(new Event("workforce:navigate"));
}

function onRouteChange(handler) {
  window.addEventListener("popstate", handler);
  window.addEventListener("workforce:navigate", handler);
}

document.addEventListener("click", (event) => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest?.("a[href^='/']");
  if (!link || link.target || link.hasAttribute("download")) return;
  const href = link.getAttribute("href");
  if (href.startsWith("/api/")) return;
  event.preventDefault();
  navigate(href);
});

function teamHash(rest = "") {
  return `/team/${encodeURIComponent(activeTeamId)}${rest}`;
}

async function api(path, options) {
  // Team-scoped routes live under /api/team/<id>/...; platform routes stay global.
  const global =
    path === "/api/team" ||
    /^\/api\/team\/[^/]+$/.test(path) ||
    path.startsWith("/api/health") ||
    path.startsWith("/api/catalog") ||
    path.startsWith("/api/workforce");
  const scoped = path.startsWith("/api/") && !global;
  if (scoped && !activeTeamId) {
    throw new Error("No team selected. Open a team from Super Admin.");
  }
  const url = scoped
    ? `/api/team/${encodeURIComponent(activeTeamId)}${path.slice("/api".length)}`
    : path;
  const res = await fetch(url, {
    headers: { "content-type": "application/json" },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error || `Request failed (${res.status})`);
    // Keep the structured payload (e.g. `blocked` requirements) for callers.
    error.status = res.status;
    error.data = data;
    throw error;
  }
  return data;
}

function fillSelect(select, items, getValue, getLabel, includeEmpty) {
  const current = select.value;
  select.innerHTML = "";
  if (includeEmpty) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "— none —";
    select.appendChild(opt);
  }
  for (const item of items) {
    const opt = document.createElement("option");
    opt.value = getValue(item);
    opt.textContent = getLabel(item);
    select.appendChild(opt);
  }
  if ([...select.options].some((o) => o.value === current)) select.value = current;
}

function findProviderEntry(providerId) {
  return allTeamProviders.find((p) => p.id === providerId) || null;
}

function defaultModelForProvider(provider) {
  if (provider === "local") return teamSettingsSnapshot?.local?.default_model?.trim() || "";
  return findProviderEntry(provider)?.default_model || "auto";
}

function providerHint(provider) {
  const entry = findProviderEntry(provider);
  if (entry?.hint) return entry.hint;
  return entry?.secret ? `${entry.label} uses ${entry.secret}.` : "";
}

async function loadModelsForProvider(provider) {
  const data = await api(`/api/models?provider=${encodeURIComponent(provider || "cursor")}`);
  state.models = data.models || [];
  if (data.providers?.length) state.providers = data.providers;
  return state.models;
}

function isSplashModelOption(model) {
  if (model?.local_backend === "splash") return true;
  const id = String(model?.id || "");
  return /splash/i.test(id) || id.toLowerCase().startsWith("incoai/");
}

function appendModelOptions(parent, models) {
  for (const model of models) {
    const opt = document.createElement("option");
    opt.value = model.id;
    opt.textContent = model.label || model.id;
    parent.appendChild(opt);
  }
}

function fillModelSelect(select, selectedId, provider = "cursor") {
  if (!select) return;
  const models = (state.models || []).filter((m) => !m.provider || m.provider === provider);
  if (provider === "local" && !models.length) {
    select.innerHTML = `<option value="">No local models available</option>`;
    return;
  }
  const fallbackId = defaultModelForProvider(provider);
  const list = models.length ? models : fallbackId ? [{ id: fallbackId, label: fallbackId }] : [];
  const current = selectedId || select.value || fallbackId;
  select.innerHTML = "";
  if (provider === "local" && list.length) {
    const splash = list.filter((m) => isSplashModelOption(m));
    const primary = list.filter((m) => !isSplashModelOption(m));
    if (splash.length) {
      const group = document.createElement("optgroup");
      group.label = "Splash (Inco Qwen)";
      appendModelOptions(group, splash);
      select.appendChild(group);
    }
    if (primary.length) {
      const group = document.createElement("optgroup");
      group.label = "LM Studio / Ollama";
      appendModelOptions(group, primary);
      select.appendChild(group);
    }
  } else {
    appendModelOptions(select, list);
  }
  if (![...select.options].some((o) => o.value === current)) {
    const opt = document.createElement("option");
    opt.value = current;
    opt.textContent = `${current} (current)`;
    select.appendChild(opt);
  }
  const firstValue = select.options[0]?.value || list[0]?.id || "";
  select.value = [...select.options].some((o) => o.value === current) ? current : firstValue;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Workflow ids are opaque UUIDs now, so they are useless in a sentence. Show the
 * workflow's name when it is loaded, and a shortened id when it is not (a
 * deleted workflow, or an execution from another team).
 */
function workflowLabel(id) {
  const key = String(id ?? "");
  if (!key) return "";
  const wf = (state.workflows || []).find((w) => w.id === key);
  return wf?.name || `${key.slice(0, 8)}…`;
}

const memberFilters = { search: "", provider: "", app: "", delegation: "" };

function showsModelInfo() {
  return true;
}

function cardMetaHtml(e) {
  const provider = escapeHtml(e.provider || "cursor");
  const parts = [`${provider}/${escapeHtml(e.model)}`];
  if (e.delegation?.autonomous) parts.push("autonomous");
  return `<span class="meta">${parts.join(" · ")}</span>`;
}

function memberCardHtml(e) {
  const appNames = (e.apps || e.skills || [])
    .map((id) => {
      const app = (catalogState.apps || []).find((s) => s.id === id)
        || (catalogState.skills || []).find((s) => s.id === id);
      return escapeHtml(app ? skillDisplayName(app) : id);
    })
    .join(", ") || "none";
  return `
      <article class="item member-card">
        <button type="button" class="member-card-main" data-open-member="${escapeHtml(e.id)}">
          <span class="member-avatar" aria-hidden="true">${escapeHtml((e.name || "E").slice(0, 1).toUpperCase())}</span>
          <span class="member-card-body">
            <span class="item-title">
              <strong>${escapeHtml(e.name)}</strong>
            </span>
            ${cardMetaHtml(e)}
            <span class="desc">${escapeHtml(e.description)}</span>
            <span class="meta">apps: ${appNames}</span>
            <span class="meta">workflows: ${e.workflows_count ?? 0}</span>
          </span>
          <span class="open-hint">Open →</span>
        </button>
      </article>`;
}

function memberMatchesFilters(e) {
  const q = memberFilters.search.trim().toLowerCase();
  if (q) {
    const haystack = [e.name, e.id, e.description, e.model, e.provider]
      .map((v) => String(v || "").toLowerCase())
      .join(" ");
    if (!haystack.includes(q)) return false;
  }
  if (memberFilters.provider && (e.provider || "cursor") !== memberFilters.provider) return false;
  if (memberFilters.app && !(e.apps || []).includes(memberFilters.app)) return false;
  if (memberFilters.delegation) {
    const autonomous = Boolean(e.delegation?.autonomous);
    if ((memberFilters.delegation === "on") !== autonomous) return false;
  }
  return true;
}

function renderMembers() {
  const all = state.members || [];
  const list = all.filter(memberMatchesFilters);
  const countEl = document.getElementById("members-count");
  if (countEl) countEl.textContent = all.length ? `Showing ${list.length} of ${all.length} members` : "";
  if (!all.length) {
    membersEl.innerHTML = `<p class="empty">No members yet.</p>`;
    return;
  }
  if (!list.length) {
    membersEl.innerHTML = `<p class="empty">No members match these filters.</p>`;
    return;
  }
  membersEl.innerHTML = list.map(memberCardHtml).join("");
}

function fillFilterSelect(select, allLabel, options, current) {
  if (!select) return "";
  select.innerHTML =
    `<option value="">${escapeHtml(allLabel)}</option>` +
    options.map((o) => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`).join("");
  select.value = options.some((o) => o.value === current) ? current : "";
  return select.value;
}

function populateMemberFilters() {
  memberFilters.provider = fillFilterSelect(
    document.getElementById("members-filter-provider"),
    "All providers",
    (state.providers || []).map((p) => ({ value: p.id, label: p.label || p.id })),
    memberFilters.provider,
  );
  // Only offer apps that every member in the team is configured with.
  const members = state.members || [];
  const sharedApps = (catalogState.apps || []).filter(
    (app) => members.length && members.every((e) => (e.apps || []).includes(app.id)),
  );
  memberFilters.app = fillFilterSelect(
    document.getElementById("members-filter-app"),
    "All apps",
    sharedApps.map((s) => ({ value: s.id, label: skillDisplayName(s) })),
    memberFilters.app,
  );
  const delegationSel = document.getElementById("members-filter-delegation");
  if (delegationSel) delegationSel.value = memberFilters.delegation;
}


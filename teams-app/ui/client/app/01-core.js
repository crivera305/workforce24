// 01-core.js — Imports, DOM refs, shared state, routing/api, model selects, toast, small shared helpers. (source lines 1-787; concatenated in filename order into /app.js)
import { createBuilderStudio } from "./builder.js";
import { createChatSseParser } from "./client-modules/chat-sse.js";
import {
  MEMBER_SDK_LANGUAGE_OPTIONS,
  buildMemberSdkSnippet,
} from "./client-modules/member-sdk.js";

/** Placeholder shown in generated webhook/SDK samples until a token is typed. */
const WH_SECRET_PLACEHOLDER = "YOUR_BEARER_TOKEN";
import {
  initIntegrationRegistry,
  getIntegration,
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
  getMemberIntegrationData,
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
const healthEl = document.getElementById("health");
const toastEl = document.getElementById("toast");
const memberEnableWizard = document.getElementById("member-enable-wizard");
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

/** Member work categories; mirrored from bot/lib/member-categories.ts. */
const MEMBER_CATEGORIES = [
  "Operations",
  "Engineering",
  "Sales",
  "Support",
  "Marketing",
  "Finance",
  "Team",
  "Data",
];

function normalizeMemberCategory(value, fallback = "Operations") {
  const trimmed = String(value || "").trim();
  if (!trimmed) return fallback;
  const canonical = MEMBER_CATEGORIES.find(
    (category) => category.toLowerCase() === trimmed.toLowerCase(),
  );
  return canonical || trimmed;
}

function memberCategoryForMember(member) {
  return normalizeMemberCategory(member?.category, "Operations");
}

/** Avatar tone per member category; mirrors the Agents app palette so upgraded members look familiar. */
const MEMBER_CATEGORY_TONES = {
  Marketing: "clay",
  Support: "sky",
  Engineering: "violet",
  Operations: "sage",
  Sales: "sand",
  Finance: "teal",
  Team: "plum",
  Data: "slate",
};

function memberToneForCategory(category) {
  return MEMBER_CATEGORY_TONES[normalizeMemberCategory(category, "Operations")] || "stone";
}

function memberToneClass(member) {
  return `tone-${memberToneForCategory(member?.category)}`;
}

function fillMemberCategorySelect(select, selected) {
  if (!select) return;
  const current = normalizeMemberCategory(selected, "Operations");
  const categories = MEMBER_CATEGORIES.includes(current)
    ? [...MEMBER_CATEGORIES]
    : [...MEMBER_CATEGORIES, current];
  select.innerHTML = "";
  for (const category of categories) {
    const opt = document.createElement("option");
    opt.value = category;
    opt.textContent = category;
    select.appendChild(opt);
  }
  select.value = current;
}

/** Member default reply languages; mirrored from bot/lib/member-language.ts. */
const MEMBER_LANGUAGES = [
  { id: "en", label: "English" },
  { id: "es", label: "Spanish" },
  { id: "fr", label: "French" },
  { id: "de", label: "German" },
  { id: "it", label: "Italian" },
  { id: "pt", label: "Portuguese" },
  { id: "nl", label: "Dutch" },
  { id: "sv", label: "Swedish" },
  { id: "pl", label: "Polish" },
  { id: "ru", label: "Russian" },
  { id: "uk", label: "Ukrainian" },
  { id: "tr", label: "Turkish" },
  { id: "ar", label: "Arabic" },
  { id: "hi", label: "Hindi" },
  { id: "id", label: "Indonesian" },
  { id: "ja", label: "Japanese" },
  { id: "ko", label: "Korean" },
  { id: "zh", label: "Chinese" },
  // Cross-language mixes: the member writes in a natural blend of both.
  { id: "es-en", label: "Spanglish", mix: "Spanish + English" },
  { id: "hi-en", label: "Hinglish", mix: "Hindi + English" },
  { id: "es-pt", label: "Portuñol", mix: "Spanish + Portuguese" },
  { id: "fr-en", label: "Franglais", mix: "French + English" },
  { id: "de-en", label: "Denglisch", mix: "German + English" },
  { id: "tl-en", label: "Taglish", mix: "Tagalog + English" },
  { id: "zh-en", label: "Chinglish", mix: "Chinese (Mandarin) + English" },
];

function findMemberLanguage(value) {
  const raw = String(value || "").trim().toLowerCase().replace(/_/g, "-");
  if (!raw) return null;
  // Match full ids first so cross-language ids like `es-en` beat the `es` primary tag.
  const exact = MEMBER_LANGUAGES.find((entry) => entry.id === raw);
  if (exact) return exact;
  const labeled = MEMBER_LANGUAGES.find((entry) => entry.label.toLowerCase() === raw);
  if (labeled) return labeled;
  const primary = raw.split("-")[0];
  return (
    MEMBER_LANGUAGES.find((entry) => !entry.mix && entry.id === primary) || null
  );
}

function normalizeMemberLanguage(value, fallback = "en") {
  return findMemberLanguage(value)?.id || fallback;
}

function memberLanguageLabel(value) {
  return findMemberLanguage(value)?.label || "English";
}

function fillMemberLanguageSelect(select, selected) {
  if (!select) return;
  const current = normalizeMemberLanguage(selected);
  select.innerHTML = "";
  const single = document.createElement("optgroup");
  single.label = "Languages";
  const hybrid = document.createElement("optgroup");
  hybrid.label = "Cross-language mixes";
  for (const language of MEMBER_LANGUAGES) {
    const opt = document.createElement("option");
    opt.value = language.id;
    opt.textContent = language.mix
      ? `${language.label} — ${language.mix}`
      : language.label;
    (language.mix ? hybrid : single).appendChild(opt);
  }
  select.appendChild(single);
  if (hybrid.children.length) select.appendChild(hybrid);
  select.value = current;
}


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
  schedules: [],
  models: [{ id: "auto", label: "Auto", provider: "cursor" }],
  providers: [],
};

let activeMemberId = null;
let workflowReturnHash = null;
let pendingWorkflowLink = null;
let activeMemberName = null;
let activeChatId = null;
let activeMemberSection = "chat";
/** Member Settings sub-tab: "general" | "instructions" | "apps". */
let activeMemberSettingsTab = "general";
/** Super Admin compliance readiness state shared by SOC 2 and HIPAA (initialized here for early route bootstrap). */
var complianceState = { framework: "soc2", data: null, loading: false, wizardStepId: null };
var COMPLIANCE_STATUS_LABELS = {
  done: "Ready",
  in_progress: "In progress",
  todo: "Action needed",
};
/** Open UI-management panels on the active compliance page (initialized early for route bootstrap). */
var complianceOpenPanels = new Set();
/** Active modal shell controllers for compliance (var so early route bootstrap can close them). */
var compliancePolicyModalShell = null;
var complianceStepModalShell = null;

/** Member → Apps & Tools dashboard state (initialized here so early route bootstrap can call the loader). */
let memberAppsToolsState = {
  memberId: "",
  /** "" = apps list view; otherwise the single app whose dashboard is open. */
  expandedAppId: "",
  selectedToolId: "",
  search: "",
  data: null,
  loading: false,
  error: "",
  seq: 0,
  integrationPending: false,
};
const MEMBER_SIDEBAR_APPS_KEY = "teams.memberSidebarAppsExpanded";
function readMemberSidebarAppsExpanded() {
  try {
    return localStorage.getItem(MEMBER_SIDEBAR_APPS_KEY) === "true";
  } catch {
    return false;
  }
}
/** Whether the member sidebar Apps & Tools list is expanded (initialized early for route bootstrap). */
let memberSidebarAppsExpanded = readMemberSidebarAppsExpanded();
let pendingSettingsScrollTo = null;
/** Cached member chat summaries (includes source / execution_id). */
let memberChatsCache = [];
/** "chat" = interactive chats; "executions" = workflow/webhook run chats. */
let memberChatScope = "chat";
/** "home" = centered Architect-style hero view; "thread" = active conversation. */
let memberChatViewMode = "home";
let memberSidebarSearch = "";
let memberCurrentAppsCache = [];
/** Latest member detail payload (apps, skills, workflows) used by the slash action menu. */
let memberDetailCache = null;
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
let memberChatLiveText = "";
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
let pendingMemberAppFocusId = null;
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
let currentUser = null;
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
/** State for the right-hand Agent details sidebar on the member chat page. */
let mwAgentPanelState = {
  memberId: "",
  loading: false,
  loaded: false,
  token: 0,
  memories: null,
  schedules: null,
  modelsProvider: "",
  models: null,
  modelsLoading: false,
  modelsToken: 0,
};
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
  return stepInspectorTabs[stepId] || "logs";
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
  return `teams.wfStepRuns:${team}:${workflowId}`;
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
let closedTeamProviderSettingsIds = new Set();
let teamProviderToggleBusy = false;
let activeTeamSettingsTab = "profile";
let activeTeamAiSubtab = "providers";

/** `/team/<id>[/rest]` -> { teamId, rest }, or null when the hash names no team. */
function teamRouteFromHash() {
  const match = currentPath().match(/^\/team\/([a-z0-9]+(?:-[a-z0-9]+)*)(\/.*)?$/);
  if (!match) return null;
  const rest = match[2] || "";
  return { teamId: match[1], rest: rest === "/" ? "" : rest };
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
  window.dispatchEvent(new Event("teams:navigate"));
}

function onRouteChange(handler) {
  window.addEventListener("popstate", handler);
  window.addEventListener("teams:navigate", handler);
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

const nativeFetch = window.fetch.bind(window);

function redirectToLogin() {
  if (location.pathname === "/login") return;
  const next = `${location.pathname}${location.search}${location.hash}`;
  location.href = `/login?next=${encodeURIComponent(next)}`;
}

function isSameOriginRequest(input) {
  try {
    const raw =
      typeof input === "string" ? input : input instanceof URL ? input.href : input?.url;
    if (!raw) return false;
    return new URL(raw, location.origin).origin === location.origin;
  } catch {
    return false;
  }
}

// Any same-origin API call that reports an expired/missing portal session
// sends the browser back through the login page instead of surfacing raw 401s.
window.fetch = async (input, init) => {
  const response = await nativeFetch(input, init);
  if (response.status === 401 && isSameOriginRequest(input)) {
    redirectToLogin();
  }
  return response;
};

// api() accepts either a pre-serialized string/Blob body or a plain JSON
// object. Objects are serialized here so fetch never gets "[object Object]".
function apiIsJsonBody(value) {
  if (!value || typeof value !== "object") return false;
  if (typeof Blob !== "undefined" && value instanceof Blob) return false;
  if (typeof FormData !== "undefined" && value instanceof FormData) return false;
  if (typeof URLSearchParams !== "undefined" && value instanceof URLSearchParams) return false;
  if (
    typeof ArrayBuffer !== "undefined" &&
    (value instanceof ArrayBuffer || ArrayBuffer.isView(value))
  ) {
    return false;
  }
  return true;
}

function apiRequestOptions(options) {
  const opts = { ...(options || {}) };
  if (!apiIsJsonBody(opts.body)) return opts;
  opts.body = JSON.stringify(opts.body);
  if (opts.headers) {
    const headers = new Headers(opts.headers);
    if (!headers.has("content-type")) headers.set("content-type", "application/json");
    opts.headers = headers;
  }
  return opts;
}

async function api(path, options) {
  // Team-scoped routes live under /api/team/<id>/...; platform routes stay global.
  const global =
    path === "/api/team" ||
    /^\/api\/team\/[^/]+$/.test(path) ||
    path.startsWith("/api/health") ||
    path.startsWith("/api/catalog") ||
    path === "/api/soc2" ||
    path.startsWith("/api/soc2/") ||
    path === "/api/hipaa" ||
    path.startsWith("/api/hipaa/") ||
    path === "/api/auth" ||
    path.startsWith("/api/auth/") ||
    path === "/api/platform" ||
    path.startsWith("/api/platform/");
  const scoped = path.startsWith("/api/") && !global;
  if (scoped && !activeTeamId) {
    throw new Error("No team selected. Open a team from Super Admin.");
  }
  const url = scoped
    ? `/api/team/${encodeURIComponent(activeTeamId)}${path.slice("/api".length)}`
    : path;
  const res = await fetch(url, {
    headers: { "content-type": "application/json" },
    ...apiRequestOptions(options),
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
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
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
  const model = escapeHtml(e.model || "auto");
  const autonomous = Boolean(e.delegation?.autonomous);
  return `<span class="member-card-model">${provider}/${model}</span>${
    autonomous ? `<span class="member-card-tag">Autonomous</span>` : ""
  }`;
}

function memberCardHtml(e) {
  const appNames = (e.apps || e.skills || [])
    .map((id) => {
      const app = (catalogState.apps || []).find((s) => s.id === id)
        || (catalogState.skills || []).find((s) => s.id === id);
      return escapeHtml(app ? skillDisplayName(app) : id);
    })
    .join(", ") || "None";
  const category = escapeHtml(memberCategoryForMember(e) || "");
  return `
      <article class="item member-card">
        <button type="button" class="member-card-main" data-open-member="${escapeHtml(e.id)}">
          <span class="member-avatar ${memberToneClass(e)}" aria-hidden="true">${escapeHtml((e.name || "E").slice(0, 1).toUpperCase())}</span>
          <span class="member-card-body">
            <span class="member-card-top">
              <span class="item-title"><strong>${escapeHtml(e.name)}</strong></span>
              ${category ? `<span class="member-card-category">${category}</span>` : ""}
              ${cardMetaHtml(e)}
            </span>
            <span class="desc">${escapeHtml(e.description)}</span>
            <span class="member-card-facts">
              <span class="member-card-fact"><span class="member-card-fact-label">Apps</span>${appNames}</span>
              <span class="member-card-fact"><span class="member-card-fact-label">Workflows</span>${escapeHtml(e.workflows_count ?? 0)}</span>
              <span class="member-card-fact"><span class="member-card-fact-label">Last</span>${escapeHtml(memberActivityText(e))}</span>
            </span>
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

function memberDirectoryStatsHtml(members) {
  const list = Array.isArray(members) ? members : [];
  const autonomous = list.filter((m) => m?.delegation?.autonomous).length;
  const apps = new Set();
  for (const member of list) {
    for (const app of member?.apps || []) apps.add(app);
  }
  const workflows = list.reduce(
    (total, member) => total + (Number(member?.workflows_count) || 0),
    0,
  );
  return `
    <div class="mw-home-stat">
      <span class="mw-home-stat-label">Members</span>
      <span class="mw-home-stat-value">${list.length}</span>
      <span class="mw-home-stat-sub">${list.length === 1 ? "AI teammate on this team" : "AI teammates on this team"}</span>
    </div>
    <div class="mw-home-stat">
      <span class="mw-home-stat-label">Autonomous</span>
      <span class="mw-home-stat-value">${autonomous}</span>
      <span class="mw-home-stat-sub">${autonomous ? "Can act without approval" : "Every member asks first"}</span>
    </div>
    <div class="mw-home-stat">
      <span class="mw-home-stat-label">Apps in use</span>
      <span class="mw-home-stat-value">${apps.size}</span>
      <span class="mw-home-stat-sub">${apps.size ? "Connected across members" : "No apps connected yet"}</span>
    </div>
    <div class="mw-home-stat">
      <span class="mw-home-stat-label">Workflows</span>
      <span class="mw-home-stat-value">${workflows}</span>
      <span class="mw-home-stat-sub">${workflows ? "Assigned across members" : "No workflows assigned yet"}</span>
    </div>`;
}

function renderMembers() {
  const all = state.members || [];
  const list = all.filter(memberMatchesFilters);
  if (typeof syncMembersMobilePicker === "function") syncMembersMobilePicker();
  const statsEl = document.getElementById("members-stats");
  if (statsEl) statsEl.innerHTML = memberDirectoryStatsHtml(all);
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
  const page = sliceTablePage("members-directory", list);
  membersEl.innerHTML = `${page.rows.map(memberCardHtml).join("")}${renderTablePagerHtml({ id: "members-directory", ...page })}`;
}

registerTableRenderer("members-directory", () => renderMembers());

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


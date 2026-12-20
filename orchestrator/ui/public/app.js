import { createBuilderStudio } from "./builder.js";
import {
  initIntegrationRegistry,
  listWorkspaceApps,
  stepIconOverride,
  orgAppNeedsCredentials,
  orgAppConfigured,
  orgAppHealthClass,
  orgAppAttentionBadge,
  renderOrgAppConfigHtml,
  afterRenderOrgApps,
  handleOrgAppConfigClick,
  loadMemberIntegrationData,
  renderMemberAppSettingsPanel,
  bindMemberAppSettings,
  mountWorkspaceApp,
  unmountWorkspaceApp,
  getActiveWorkspaceAppId,
  notifyWorkspaceAppsOrgChange,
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
  const orgPill = document.getElementById("hs-topbar-org-btn");
  const workforceLink = document.getElementById("nav-workforce-link");
  const superAdminLink = document.querySelector('.hs-super-admin-link[href="/admin"]');
  if (IS_WORKFORCE_HOST) {
    document.body.classList.add("is-workforce-portal");
    if (brandText) brandText.textContent = "Workforce";
    orgPill?.classList.add("hidden");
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

async function focusOrgAppSettings(appId) {
  openOrgAppSettingsIds.add(appId);
  const target = orgHash("/settings");
  if (currentPath() !== target) {
    navigate(target);
  } else {
    await showTeamSettings("settings", { scrollTo: "#org-apps-panel" });
  }
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    const row = document.querySelector(`[data-org-app-id="${CSS.escape(appId)}"]`);
    const panel = document.querySelector(`[data-org-app-settings="${CSS.escape(appId)}"]`);
    const settingsBtn = row?.querySelector("[data-open-org-app-settings]");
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

let activeOrgId = null;
let loadedOrgId = null;
let defaultOrgId = null;
let orgList = [];
let catalogState = {
  defaults: { default_member_template: null, default_apps: [], default_skills: [] },
  apps: [],
  skills: [],
  workflows: [],
  member_templates: [],
};
let adminSection = "home";
let orgEnabledApps = new Set();
let orgEnabledSkills = new Set();
let openOrgAppSettingsIds = new Set();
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
let activeWorkflowScope = "org";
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
  const org = activeOrgId || "org";
  return `workforce.wfStepRuns:${org}:${workflowId}`;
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
let orgSecretsSnapshot = {};
let teamSettingsSnapshot = {};
let orgAppToggleBusy = false;
let orgEnabledProviders = new Set();
let openOrgProviderSettingsIds = new Set();
let orgProviderToggleBusy = false;

/** `/team/<id>[/rest]` -> { orgId, rest }, or null when the hash names no org. */
function orgRouteFromHash() {
  const match = currentPath().match(/^\/team\/([a-z0-9]+(?:-[a-z0-9]+)*)(\/.*)?$/);
  if (!match) return null;
  return { orgId: match[1], rest: match[2] || "" };
}

/** Hash for a route inside the active org, e.g. orgHash("/org/settings"). */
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

function orgHash(rest = "") {
  return `/team/${encodeURIComponent(activeOrgId)}${rest}`;
}

async function api(path, options) {
  // Org-scoped routes live under /api/team/<id>/...; platform routes stay global.
  const global =
    path.startsWith("/api/team") ||
    path.startsWith("/api/health") ||
    path.startsWith("/api/catalog") ||
    path.startsWith("/api/workforce");
  const scoped = path.startsWith("/api/") && !global;
  if (scoped && !activeOrgId) {
    throw new Error("No organization selected. Open a team from Super Admin.");
  }
  const url = scoped
    ? `/api/team/${encodeURIComponent(activeOrgId)}${path.slice("/api".length)}`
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
  return allOrgProviders.find((p) => p.id === providerId) || null;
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
 * deleted workflow, or an execution from another org).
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
  // Only offer apps that every member in the org is configured with.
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

function setKpi(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

/** Local calendar YYYY-MM-DD (not UTC), matching contribution-cell days. */
function toLocalDateKey(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function startOfLocalDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addLocalDays(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/**
 * Build a GitHub-style contribution calendar for the last ~52 weeks.
 * Weeks start on Sunday; intensity is based on executions that day.
 */
function buildExecutionContributionData(executions) {
  const byDay = new Map();
  for (const ex of executions || []) {
    const key = toLocalDateKey(ex.created_at);
    if (!key) continue;
    const list = byDay.get(key) || [];
    list.push(ex);
    byDay.set(key, list);
  }
  for (const list of byDay.values()) {
    list.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  }

  const today = startOfLocalDay(new Date());
  const end = addLocalDays(today, 6 - today.getDay()); // Saturday of this week
  const start = addLocalDays(end, -(52 * 7 - 1)); // 53 weeks of days, Sunday-aligned

  const days = [];
  for (let cursor = start; cursor <= end; cursor = addLocalDays(cursor, 1)) {
    const key = toLocalDateKey(cursor);
    const items = byDay.get(key) || [];
    days.push({
      date: key,
      count: items.length,
      items,
      dow: cursor.getDay(),
      month: cursor.getMonth(),
      year: cursor.getFullYear(),
      future: cursor > today,
    });
  }

  const activeCounts = days.filter((d) => d.count > 0).map((d) => d.count);
  const max = activeCounts.length ? Math.max(...activeCounts) : 0;
  const levelFor = (count) => {
    if (!count || max <= 0) return 0;
    if (count <= Math.max(1, Math.ceil(max * 0.25))) return 1;
    if (count <= Math.max(2, Math.ceil(max * 0.5))) return 2;
    if (count <= Math.max(3, Math.ceil(max * 0.75))) return 3;
    return 4;
  };

  const weeks = [];
  for (let i = 0; i < days.length; i += 7) {
    weeks.push(days.slice(i, i + 7).map((d) => ({ ...d, level: d.future ? 0 : levelFor(d.count) })));
  }

  const monthLabels = [];
  let lastMonth = -1;
  weeks.forEach((week, weekIndex) => {
    const first = week.find((d) => !d.future) || week[0];
    if (!first) return;
    if (first.month !== lastMonth) {
      monthLabels.push({
        weekIndex,
        label: new Date(first.year, first.month, 1).toLocaleString(undefined, { month: "short" }),
      });
      lastMonth = first.month;
    }
  });

  const total = days.reduce((sum, d) => sum + (d.future ? 0 : d.count), 0);
  return { weeks, monthLabels, total, start: toLocalDateKey(start), end: toLocalDateKey(today) };
}

function formatContribDayLabel(day) {
  return new Date(`${day.date}T12:00:00`).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatContribTooltip(day) {
  if (day.future) return "No executions yet";
  const when = formatContribDayLabel(day);
  if (!day.count) return `No executions on ${when}`;
  return `${day.count} execution${day.count === 1 ? "" : "s"} on ${when}`;
}

/** Count + date only for the floating day hover tip. */
function formatContribTooltipHtml(day) {
  if (day.future) {
    return `<div class="contrib-tip-title">No executions yet</div>`;
  }
  const when = formatContribDayLabel(day);
  if (!day.count) {
    return `<div class="contrib-tip-title">No executions on ${escapeHtml(when)}</div>`;
  }
  return `<div class="contrib-tip-title">${day.count} execution${day.count === 1 ? "" : "s"} on ${escapeHtml(when)}</div>`;
}

/** Day lookup for hover tips; rebuilt whenever the graph renders. */
let contribDayByDate = new Map();
let contribTipHideTimer = 0;

function getContribTooltipEl() {
  let tip = document.getElementById("dash-contrib-tooltip");
  if (tip) return tip;
  tip = document.createElement("div");
  tip.id = "dash-contrib-tooltip";
  tip.className = "contrib-tooltip";
  tip.setAttribute("role", "tooltip");
  tip.hidden = true;
  document.body.appendChild(tip);
  return tip;
}

function hideContribTooltip() {
  window.clearTimeout(contribTipHideTimer);
  const tip = document.getElementById("dash-contrib-tooltip");
  if (!tip) return;
  tip.hidden = true;
  tip.classList.remove("is-visible");
  tip.innerHTML = "";
}

function positionContribTooltip(tip, cell) {
  const rect = cell.getBoundingClientRect();
  const tipRect = tip.getBoundingClientRect();
  const pad = 8;
  let left = rect.left + rect.width / 2 - tipRect.width / 2;
  left = Math.max(pad, Math.min(left, window.innerWidth - tipRect.width - pad));
  let top = rect.top - tipRect.height - 10;
  let placement = "above";
  if (top < pad) {
    top = rect.bottom + 10;
    placement = "below";
  }
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
  tip.dataset.placement = placement;
}

function showContribTooltip(cell) {
  window.clearTimeout(contribTipHideTimer);
  const date = cell.getAttribute("data-date");
  if (!date) return;
  const day = contribDayByDate.get(date);
  if (!day) return;

  const tip = getContribTooltipEl();
  tip.innerHTML = formatContribTooltipHtml(day);
  tip.hidden = false;
  tip.classList.add("is-visible");
  // Measure then place (tip may change size when content updates).
  tip.style.left = "0px";
  tip.style.top = "0px";
  positionContribTooltip(tip, cell);
}

/**
 * The ~53-week grid can be wider than its panel. Default to the latest week
 * (right edge) so recent activity is visible, or center an active day filter.
 * Hidden panels report clientWidth 0; callers re-run this when the panel shows.
 */
function scrollContribScrollToActivity(scroll, selectedDay = workspaceExecFilters.day) {
  if (!scroll || scroll.clientWidth <= 0) return;
  const selected = selectedDay ? scroll.querySelector(".contrib-cell.is-selected") : null;
  if (selected) {
    const cellRect = selected.getBoundingClientRect();
    const scrollRect = scroll.getBoundingClientRect();
    scroll.scrollLeft += cellRect.left - scrollRect.left - (scroll.clientWidth - cellRect.width) / 2;
  } else {
    scroll.scrollLeft = scroll.scrollWidth;
  }
}

function syncVisibleContribScrolls() {
  document.querySelectorAll("[data-contrib-graph] .contrib-scroll").forEach((scroll) => {
    scrollContribScrollToActivity(scroll);
  });
}

function renderExecutionContributionGraph(executions) {
  const hosts = document.querySelectorAll("[data-contrib-graph]");
  if (!hosts.length) return;

  hideContribTooltip();
  const { weeks, monthLabels, total } = buildExecutionContributionData(executions);
  const selectedDay = workspaceExecFilters.day || "";

  contribDayByDate = new Map();
  for (const week of weeks) {
    for (const day of week) {
      contribDayByDate.set(day.date, day);
    }
  }

  const monthRow = monthLabels
    .map(
      (m) =>
        `<span class="contrib-month" style="grid-column: ${m.weekIndex + 2}">${escapeHtml(m.label)}</span>`,
    )
    .join("");

  const weekCols = weeks
    .map((week) => {
      const cells = week
        .map((day) => {
          const selected = selectedDay && day.date === selectedDay ? " is-selected" : "";
          return `
          <button
            type="button"
            class="contrib-cell level-${day.level}${day.future ? " is-future" : ""}${selected}"
            data-date="${escapeHtml(day.date)}"
            data-count="${day.count}"
            aria-label="${escapeHtml(formatContribTooltip(day))}"
            ${selected ? 'aria-pressed="true"' : ""}
          ></button>`;
        })
        .join("");
      return `<div class="contrib-week">${cells}</div>`;
    })
    .join("");

  const html = `
    <div class="contrib-scroll">
      <div class="contrib-months" style="grid-template-columns: 28px repeat(${weeks.length}, 11px);">${monthRow}</div>
      <div class="contrib-body">
        <div class="contrib-dow" aria-hidden="true">
          <span></span><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span>
        </div>
        <div class="contrib-weeks">${weekCols}</div>
      </div>
    </div>
    <div class="contrib-footer">
      <button type="button" class="contrib-link contrib-learn">How executions are counted</button>
      <div class="contrib-legend" aria-hidden="true">
        <span>Less</span>
        <span class="contrib-cell level-0"></span>
        <span class="contrib-cell level-1"></span>
        <span class="contrib-cell level-2"></span>
        <span class="contrib-cell level-3"></span>
        <span class="contrib-cell level-4"></span>
        <span>More</span>
      </div>
    </div>`;

  hosts.forEach((host) => {
    host.innerHTML = html;
    const panel = host.closest(".contrib-panel");
    panel?.querySelectorAll("[data-contrib-total]").forEach((el) => {
      el.textContent = String(total);
    });
    host.querySelectorAll(".contrib-scroll").forEach((scroll) => {
      scrollContribScrollToActivity(scroll, selectedDay);
    });
  });
}

function renderDashboard() {
  const members = state.members || [];
  const workflows = state.workflows || [];
  const executions = state.executions || [];
  const users = state.users || [];
  const providers = state.enabledProviders || [];
  const apps = state.enabledApps || [];
  const running = executions.filter((ex) => ["running", "queued", "pending"].includes(ex.status)).length;
  const autonomous = members.filter((e) => e.delegation?.autonomous).length;
  const admins = users.filter((u) => u.role === "org_admin").length;
  setKpi("kpi-members-value", members.length);
  setKpi("kpi-members-sub", `${autonomous} autonomous`);
  const assignedWorkflows = workflows.filter((w) => (w.assigned_members || []).length > 0);
  setKpi("kpi-workflows-value", workflows.length);
  setKpi("kpi-workflows-sub", `${assignedWorkflows.length} assigned to members`);
  setKpi("kpi-executions-value", executions.length);
  setKpi("kpi-executions-sub", `${running} running`);
  setKpi("kpi-providers-value", providers.length);
  setKpi("kpi-providers-sub", providers.join(", ") || "none enabled");
  setKpi("kpi-apps-value", apps.length);
  setKpi("kpi-apps-sub", "Connectable by members");
  setKpi("kpi-users-value", users.length);
  setKpi("kpi-users-sub", `${admins} admin${admins === 1 ? "" : "s"}`);

  renderExecutionContributionGraph(executions);

  const teamEl = document.getElementById("dash-members");
  if (teamEl) {
    teamEl.innerHTML = members.length
      ? members
          .slice(0, 6)
          .map(
            (e) => `
        <button type="button" class="dash-person" data-dash-open-member="${escapeHtml(e.id)}">
          <span class="member-avatar" aria-hidden="true">${escapeHtml((e.name || "E").slice(0, 1).toUpperCase())}</span>
          <span class="dash-person-text">
            <strong>${escapeHtml(e.name)}</strong>
          </span>
        </button>`,
          )
          .join("")
      : `<p class="empty">No members yet.</p>`;
  }

  renderDashExecutions(executions);
}

let dashExecTab = "latest";

function dashExecutionsByWorkflow(executions) {
  const groups = new Map();
  for (const ex of executions) {
    const id = String(ex.workflow_id || "unknown");
    const current = groups.get(id);
    if (!current) {
      groups.set(id, { workflow_id: id, latest: ex, count: 1 });
      continue;
    }
    current.count += 1;
    if (String(ex.created_at || "").localeCompare(String(current.latest.created_at || "")) > 0) {
      current.latest = ex;
    }
  }
  return [...groups.values()].sort((a, b) =>
    String(b.latest.created_at || "").localeCompare(String(a.latest.created_at || "")),
  );
}

function syncDashExecTabs() {
  document.querySelectorAll("[data-dash-exec-tab]").forEach((btn) => {
    const active = btn.getAttribute("data-dash-exec-tab") === dashExecTab;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
}

function renderDashExecutions(executions = state.executions || []) {
  const execEl = document.getElementById("dash-executions");
  if (!execEl) return;
  syncDashExecTabs();
  const recent = [...executions].sort((a, b) =>
    String(b.created_at || "").localeCompare(String(a.created_at || "")),
  );
  if (!recent.length) {
    execEl.innerHTML = `<p class="empty">No executions yet. Start a workflow to create one.</p>`;
    return;
  }
  if (dashExecTab === "workflow") {
    execEl.innerHTML = dashExecutionsByWorkflow(recent)
      .map((group) => {
        const ex = group.latest;
        const runs = `${group.count} run${group.count === 1 ? "" : "s"}`;
        return `
        <div class="dash-exec exec-clickable" role="button" tabindex="0" data-execution-id="${escapeHtml(ex.id)}" data-workflow-id="${escapeHtml(group.workflow_id)}">
          <div class="item-title">
            <strong>${escapeHtml(execWorkflowLabel(ex))}</strong>
            <span class="badge ${escapeHtml(ex.status)}">${escapeHtml(ex.status)}</span>
          </div>
          <span class="meta">${escapeHtml(runs)} · latest ${escapeHtml(ex.id)} · ${escapeHtml(ex.created_at)}</span>
        </div>`;
      })
      .join("");
    return;
  }
  execEl.innerHTML = recent
    .slice(0, 6)
    .map(
      (ex) => `
        <div class="dash-exec exec-clickable" role="button" tabindex="0" data-execution-id="${escapeHtml(ex.id)}">
          <div class="item-title">
            <strong>${escapeHtml(ex.id)}</strong>
            <span class="badge ${escapeHtml(ex.status)}">${escapeHtml(ex.status)}</span>
          </div>
          <span class="meta">workflow ${escapeHtml(workflowLabel(ex.workflow_id))} · ${escapeHtml(ex.created_at)}</span>
        </div>`,
    )
    .join("");
}

function setWorkspaceNavActive(id, activeAppId = null) {
  document.querySelectorAll("#hs-workspace-nav .hs-nav-item").forEach((a) => {
    if (a.dataset.workspaceAppNav) {
      a.classList.toggle("active", Boolean(activeAppId) && a.dataset.workspaceAppNav === activeAppId);
    } else {
      a.classList.toggle("active", a.id === id);
    }
  });
}

function showMembersPage() {
  hideAllViews();
  membersViewEl.classList.remove("hidden");
  delete membersViewEl.dataset.mode;
  stopMemberLogsPolling();
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  activeWorkflowId = null;
  const intro = document.getElementById("members-intro");
  if (intro) {
    intro.textContent =
      "AI members for this team — open a member to chat, run workflows, or refine settings, apps, and skills.";
  }
  setChromeMode("org");
  setWorkspaceNavActive("hs-nav-members");
  populateMemberFilters();
  renderMembers();
  document.title = `Members · ${document.getElementById("org-name").textContent || "Organization"} · Team`;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    if (!ok) throw new Error("copy failed");
  }
}

function workflowStepApps(workflow) {
  const apps = new Set();
  for (const step of Array.isArray(workflow?.steps) ? workflow.steps : []) {
    const type = String(step?.type || "");
    if (!type || type === "set_value" || type === "workflow.exit") continue;
    if (type === "ai.run") {
      apps.add("AI");
      continue;
    }
    apps.add((type.split(".")[0] || type).toUpperCase());
  }
  return [...apps];
}

function workspaceAssignedWorkflows() {
  return (state.workflows || []).filter((w) => (w.assigned_members || []).length > 0);
}

function workspaceAvailableWorkflows() {
  return (state.workflows || []).filter((w) => (w.assigned_members || []).length === 0);
}

function workspaceWorkflowsForTab() {
  return workspaceWorkflowTab === "available" ? workspaceAvailableWorkflows() : workspaceAssignedWorkflows();
}

function workspaceWorkflowsReturnHash() {
  return orgHash(workspaceWorkflowTab === "available" ? "/workflows/available" : "/workflows");
}

function workspaceWorkflowAppIds(workflow) {
  const apps = new Set();
  if (workflow?.app) apps.add(String(workflow.app).toLowerCase());
  for (const step of Array.isArray(workflow?.steps) ? workflow.steps : []) {
    const appId = stepAppId(step.type);
    if (!appId || appId === "ai-provider") continue;
    apps.add(appId);
  }
  return [...apps].sort();
}

function workspaceWorkflowAppLabel(appId) {
  const app = (catalogState.apps || []).find((item) => item.id === appId);
  if (app) return skillDisplayName(app);
  return appId;
}

function syncWorkspaceWorkflowTabs() {
  document.querySelectorAll("[data-ws-wf-tab]").forEach((btn) => {
    const active = btn.getAttribute("data-ws-wf-tab") === workspaceWorkflowTab;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  const lede = document.getElementById("workflows-lede");
  if (lede) {
    lede.textContent =
      workspaceWorkflowTab === "available"
        ? "Workflows on this team that are ready to assign. Search, filter by app, run, or open a row to edit."
        : "Workflows assigned to members on this team. Search, filter, or open a row to edit.";
  }
  const member = document.getElementById("ws-wf-member");
  const app = document.getElementById("ws-wf-app");
  if (member) member.hidden = workspaceWorkflowTab === "available";
  if (app) app.hidden = workspaceWorkflowTab !== "available";
}

function workspaceWorkflowMatchesFilters(w) {
  const memberFilter = workspaceWorkflowFilters.member;
  if (memberFilter) {
    const members = w.assigned_members || [];
    if (!members.some((m) => m.id === memberFilter)) return false;
  }
  if (workspaceWorkflowTab === "available" && workspaceWorkflowFilters.app) {
    if (!workspaceWorkflowAppIds(w).includes(workspaceWorkflowFilters.app)) return false;
  }
  const q = workspaceWorkflowFilters.search.trim().toLowerCase();
  if (!q) return true;
  const apps = workflowStepApps(w).join(" ");
  const members = (w.assigned_members || []).map((m) => `${m.id} ${m.name || ""}`).join(" ");
  const hay = `${w.id || ""} ${w.name || ""} ${w.description || ""} ${apps} ${members}`.toLowerCase();
  return hay.includes(q);
}

function sortWorkspaceWorkflows(list) {
  const sorted = [...list];
  const key = workspaceWorkflowFilters.sort || "name_asc";
  const byText = (a, b, getter, dir = 1) =>
    String(getter(a) || "").localeCompare(String(getter(b) || ""), undefined, { sensitivity: "base" }) * dir;
  const byNum = (a, b, getter, dir = 1) => ((Number(getter(a)) || 0) - (Number(getter(b)) || 0)) * dir;
  switch (key) {
    case "name_desc":
      return sorted.sort((a, b) => byText(a, b, (w) => w.name || w.id, -1));
    case "runs_desc":
      return sorted.sort((a, b) => byNum(a, b, (w) => w.execution_count, -1));
    case "runs_asc":
      return sorted.sort((a, b) => byNum(a, b, (w) => w.execution_count, 1));
    case "steps_desc":
      return sorted.sort((a, b) => byNum(a, b, (w) => (Array.isArray(w.steps) ? w.steps.length : 0), -1));
    case "steps_asc":
      return sorted.sort((a, b) => byNum(a, b, (w) => (Array.isArray(w.steps) ? w.steps.length : 0), 1));
    case "members_desc":
      return sorted.sort((a, b) =>
        byNum(a, b, (w) => (Array.isArray(w.assigned_members) ? w.assigned_members.length : 0), -1),
      );
    case "name_asc":
    default:
      return sorted.sort((a, b) => byText(a, b, (w) => w.name || w.id, 1));
  }
}

function syncWorkspaceWorkflowToolbar() {
  const search = document.getElementById("ws-wf-search");
  const member = document.getElementById("ws-wf-member");
  const appSelect = document.getElementById("ws-wf-app");
  const sort = document.getElementById("ws-wf-sort");
  if (search) search.value = workspaceWorkflowFilters.search;
  if (sort) sort.value = workspaceWorkflowFilters.sort;
  if (appSelect) {
    const appIds = new Set();
    for (const workflow of workspaceAvailableWorkflows()) {
      for (const id of workspaceWorkflowAppIds(workflow)) appIds.add(id);
    }
    const current = workspaceWorkflowFilters.app;
    appSelect.innerHTML =
      `<option value="">All apps</option>` +
      [...appIds]
        .sort((a, b) => workspaceWorkflowAppLabel(a).localeCompare(workspaceWorkflowAppLabel(b)))
        .map(
          (id) =>
            `<option value="${escapeHtml(id)}"${id === current ? " selected" : ""}>${escapeHtml(workspaceWorkflowAppLabel(id))}</option>`,
        )
        .join("");
    if (current && ![...appSelect.options].some((opt) => opt.value === current)) {
      workspaceWorkflowFilters.app = "";
      appSelect.value = "";
    } else {
      appSelect.value = current;
    }
  }
  if (member) {
    const members = state.members || [];
    const current = workspaceWorkflowFilters.member;
    member.innerHTML =
      `<option value="">All members</option>` +
      members
        .map(
          (m) =>
            `<option value="${escapeHtml(m.id)}"${m.id === current ? " selected" : ""}>${escapeHtml(m.name || m.id)}</option>`,
        )
        .join("");
    if (current && !members.some((m) => m.id === current)) {
      member.insertAdjacentHTML(
        "beforeend",
        `<option value="${escapeHtml(current)}" selected>${escapeHtml(current)}</option>`,
      );
    }
  }
}

function renderWorkspaceWorkflowKpis(list) {
  const host = document.getElementById("ws-wf-kpis");
  if (!host) return;
  if (!list.length) {
    host.hidden = true;
    host.innerHTML = "";
    return;
  }
  host.hidden = false;
  const totalRuns = list.reduce((sum, w) => sum + (Number(w.execution_count) || 0), 0);
  const totalSteps = list.reduce((sum, w) => sum + (Array.isArray(w.steps) ? w.steps.length : 0), 0);
  const memberIds = new Set();
  for (const w of list) {
    for (const m of w.assigned_members || []) memberIds.add(m.id);
  }
  const scopeLabel = workspaceWorkflowTab === "available" ? "available workflows" : "assigned to members";
  const runsLabel = workspaceWorkflowTab === "available" ? "across available workflows" : "across assigned workflows";
  const membersKpi =
    workspaceWorkflowTab === "available"
      ? ""
      : `<div class="emp-kpi"><span class="meta">Members</span><strong>${memberIds.size}</strong><span class="meta">with assigned workflows</span></div>`;
  host.innerHTML = `
    <div class="emp-kpi"><span class="meta">Workflows</span><strong>${list.length}</strong><span class="meta">${scopeLabel}</span></div>
    <div class="emp-kpi"><span class="meta">Runs</span><strong>${totalRuns}</strong><span class="meta">${runsLabel}</span></div>
    <div class="emp-kpi"><span class="meta">Steps</span><strong>${totalSteps}</strong><span class="meta">avg ${list.length ? (totalSteps / list.length).toFixed(1) : "0"}</span></div>
    ${membersKpi}
  `;
}

function renderWorkspaceWorkflows() {
  const listEl = document.getElementById("workspace-workflows");
  const countEl = document.getElementById("workflows-count");
  if (!listEl) return;
  syncWorkspaceWorkflowTabs();
  syncWorkspaceWorkflowToolbar();
  const all = workspaceWorkflowsForTab();
  renderWorkspaceWorkflowKpis(all);
  if (!all.length) {
    if (countEl) countEl.textContent = "";
    listEl.innerHTML =
      workspaceWorkflowTab === "available"
        ? `<p class="empty">No available workflows yet. Enable an app to copy its starters, or create a workflow.</p>`
        : `<p class="empty">No workflows are assigned to members yet. Open a member profile to assign a workflow.</p>`;
    return;
  }
  const filtered = sortWorkspaceWorkflows(all.filter(workspaceWorkflowMatchesFilters));
  if (countEl) {
    countEl.textContent =
      filtered.length === all.length
        ? `Showing ${all.length} workflow${all.length === 1 ? "" : "s"}`
        : `Showing ${filtered.length} of ${all.length} workflows`;
  }
  if (!filtered.length) {
    listEl.innerHTML = `<p class="empty">No workflows match these filters.</p>`;
    return;
  }
  const sortKey = workspaceWorkflowFilters.sort;
  const thSort = (col, label) => {
    const active =
      (col === "name" && (sortKey === "name_asc" || sortKey === "name_desc")) ||
      (col === "runs" && (sortKey === "runs_desc" || sortKey === "runs_asc")) ||
      (col === "steps" && (sortKey === "steps_desc" || sortKey === "steps_asc")) ||
      (col === "members" && sortKey === "members_desc");
    const asc =
      sortKey === "name_asc" || sortKey === "runs_asc" || sortKey === "steps_asc";
    return `<th class="sortable${active ? ` is-sorted${asc ? " is-sorted-asc" : ""}` : ""}" data-ws-wf-sort-col="${col}" scope="col">${label}</th>`;
  };
  listEl.innerHTML = `
    <div class="emp-exec-table-wrap">
      <table class="emp-exec-table">
        <thead>
          <tr>
            ${thSort("name", "Workflow")}
            ${thSort("steps", "Steps")}
            ${thSort("runs", "Runs")}
            ${thSort("members", "Members")}
            <th scope="col">Apps</th>
            <th scope="col">Description</th>
            <th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${filtered
            .map((w) => {
              const steps = Array.isArray(w.steps) ? w.steps.length : 0;
              const runs = Number(w.execution_count) || 0;
              const members = w.assigned_members || [];
              const apps = workflowStepApps(w);
              const appsHtml = apps.length
                ? apps.map((a) => `<span class="badge">${escapeHtml(a)}</span>`).join("")
                : `<span class="meta">—</span>`;
              const membersHtml = members.length
                ? members
                    .map(
                      (emp) =>
                        `<button type="button" class="ghost small" data-open-workflow-member="${escapeHtml(emp.id)}">${escapeHtml(emp.name || emp.id)}</button>`,
                    )
                    .join(" ")
                : `<span class="meta">Unassigned</span>`;
              const desc = String(w.description || "").trim();
              const descShort = desc.length > 120 ? `${desc.slice(0, 120)}…` : desc;
              return `
            <tr class="exec-clickable" role="button" tabindex="0" data-workspace-edit-workflow="${escapeHtml(w.id)}">
              <td>
                <div class="emp-exec-workflow">
                  <strong>${escapeHtml(w.name || w.id)}</strong>
                  <span class="meta">${escapeHtml(w.id || "")}${w.source === "catalog" ? " · catalog" : ""}</span>
                </div>
              </td>
              <td>${steps}</td>
              <td><strong>${runs}</strong></td>
              <td><div class="emp-exec-apps">${membersHtml}</div></td>
              <td><div class="emp-exec-apps">${appsHtml}</div></td>
              <td title="${escapeHtml(desc)}">${descShort ? escapeHtml(descShort) : `<span class="meta">—</span>`}</td>
              <td>
                <button type="button" class="ghost small" data-copy-text="${escapeHtml(w.id)}" data-copy-label="Workflow ID">Copy ID</button>
                <button type="button" class="ghost small" data-duplicate-workflow="${escapeHtml(w.id)}" data-duplicate-workflow-name="${escapeHtml(w.name || w.id)}">Duplicate</button>
                <button type="button" class="primary small" data-workspace-run-workflow="${escapeHtml(w.id)}">Run</button>
                <button type="button" class="ghost small" data-workspace-edit-workflow="${escapeHtml(w.id)}">Edit</button>
                <button type="button" class="ghost small danger" data-delete-workflow="${escapeHtml(w.id)}" data-delete-workflow-name="${escapeHtml(w.name || w.id)}">Delete</button>
              </td>
            </tr>`;
            })
            .join("")}
        </tbody>
      </table>
    </div>`;
}

async function loadWorkspaceWorkflows() {
  const listEl = document.getElementById("workspace-workflows");
  if (listEl) listEl.innerHTML = `<p class="meta">Loading workflows…</p>`;
  const payload = await api("/api/workflows");
  state.workflows = Array.isArray(payload.workflows) ? payload.workflows : [];
  if (workspaceWorkflowTab === "available") {
    try {
      await loadCatalog();
    } catch {
      /* App labels fall back to ids when the catalog is unavailable. */
    }
  }
  renderWorkspaceWorkflows();
}

function showWorkflowsPage(tab = "assigned") {
  hideAllViews();
  workflowsViewEl?.classList.remove("hidden");
  stopMemberLogsPolling();
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  activeWorkflowId = null;
  workspaceWorkflowTab = tab === "available" ? "available" : "assigned";
  if (workspaceWorkflowTab === "available") workspaceWorkflowFilters.member = "";
  else workspaceWorkflowFilters.app = "";
  setChromeMode("org");
  setWorkspaceNavActive("hs-nav-workflows");
  document.title = `Workflows · ${document.getElementById("org-name").textContent || "Organization"} · Team`;
  loadWorkspaceWorkflows().catch((err) => {
    toast(err.message, true);
    const listEl = document.getElementById("workspace-workflows");
    if (listEl) listEl.innerHTML = `<p class="empty">Could not load workflows.</p>`;
  });
}

let builderStudio = null;
function showBuilderPage() {
  hideAllViews();
  builderViewEl?.classList.remove("hidden");
  stopMemberLogsPolling();
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  activeWorkflowId = null;
  setChromeMode("org");
  setWorkspaceNavActive("hs-nav-builder");
  document.title = `Builder · ${document.getElementById("org-name").textContent || "Organization"} · Team`;
  if (!builderStudio) {
    builderStudio = createBuilderStudio({
      api,
      toast,
      navigate,
      orgHash,
      getOrgId: () => activeOrgId,
    });
  }
  builderStudio.open().catch((err) => {
    toast(err.message || "Could not load Builder Studio", true);
  });
}

function execMemberLabel(ex) {
  return ex.member_name || ex.member_id || "—";
}

function formatWorkspaceExecDayLabel(dayKey) {
  if (!dayKey) return "";
  const d = new Date(`${dayKey}T12:00:00`);
  if (Number.isNaN(d.getTime())) return dayKey;
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function workspaceExecutionMatchesFilters(ex, options = {}) {
  const dayFilter = workspaceExecFilters.day;
  if (dayFilter && toLocalDateKey(ex.created_at) !== dayFilter) return false;
  const status = String(ex.status || "").toLowerCase();
  const statusFilter = workspaceExecFilters.status;
  if (!options.ignoreStatus) {
    if (statusFilter === "queued") {
      if (!["queued", "pending"].includes(status)) return false;
    } else if (statusFilter === "active") {
      if (!["running", "queued", "pending"].includes(status)) return false;
    } else if (statusFilter && status !== statusFilter) {
      return false;
    }
  }
  const memberFilter = workspaceExecFilters.member;
  if (memberFilter && String(ex.member_id || "") !== memberFilter) return false;
  const q = workspaceExecFilters.search.trim().toLowerCase();
  if (!q) return true;
  const hay = [
    ex.id,
    ex.status,
    ex.workflow_id,
    execWorkflowLabel(ex),
    ex.member_id,
    ex.member_name,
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

function sortWorkspaceExecutions(list) {
  const sorted = [...list];
  const key = workspaceExecFilters.sort || "created_desc";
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
    case "member":
      return sorted.sort((a, b) => byStr(a, b, execMemberLabel, 1) || byStr(a, b, (x) => x.created_at, -1));
    case "created_desc":
    default:
      return sorted.sort((a, b) => byStr(a, b, (x) => x.created_at, -1));
  }
}

function syncWorkspaceExecToolbar() {
  const search = document.getElementById("ws-exec-search");
  const status = document.getElementById("ws-exec-status");
  const member = document.getElementById("ws-exec-member");
  const sort = document.getElementById("ws-exec-sort");
  const dayWrap = document.getElementById("ws-exec-day-filter");
  const dayLabel = document.getElementById("ws-exec-day-label");
  if (search) search.value = workspaceExecFilters.search;
  if (status) status.value = workspaceExecFilters.status;
  if (sort) sort.value = workspaceExecFilters.sort;
  if (dayWrap && dayLabel) {
    const day = workspaceExecFilters.day;
    if (day) {
      dayLabel.textContent = formatWorkspaceExecDayLabel(day);
      dayWrap.hidden = false;
    } else {
      dayLabel.textContent = "";
      dayWrap.hidden = true;
    }
  }
  if (member) {
    const members = (state.members || []).slice().sort((a, b) =>
      String(a.name || a.id).localeCompare(String(b.name || b.id), undefined, { sensitivity: "base" }),
    );
    const current = workspaceExecFilters.member;
    member.innerHTML =
      `<option value="">All members</option>` +
      members
        .map(
          (m) =>
            `<option value="${escapeHtml(m.id)}"${m.id === current ? " selected" : ""}>${escapeHtml(m.name || m.id)}</option>`,
        )
        .join("");
    if (current && !members.some((m) => m.id === current)) {
      member.insertAdjacentHTML(
        "beforeend",
        `<option value="${escapeHtml(current)}" selected>${escapeHtml(current)}</option>`,
      );
    }
  }
}

function renderWorkspaceExecKpis(list) {
  const host = document.getElementById("ws-exec-kpis");
  if (!host) return;
  if (!list.length) {
    host.hidden = true;
    host.innerHTML = "";
    return;
  }
  host.hidden = false;
  const completed = list.filter((ex) => String(ex.status).toLowerCase() === "completed").length;
  const failed = list.filter((ex) => String(ex.status).toLowerCase() === "failed").length;
  const running = list.filter((ex) => ["running", "queued", "pending"].includes(String(ex.status).toLowerCase())).length;
  const totalTokens = list.reduce((sum, ex) => sum + (Number(ex.tokens?.total) || 0), 0);
  const costs = list.map((ex) => ex.cost_usd).filter((c) => typeof c === "number" && Number.isFinite(c));
  const totalCost = costs.reduce((sum, c) => sum + c, 0);
  const durations = list.map((ex) => ex.duration_ms).filter((d) => typeof d === "number" && Number.isFinite(d) && d >= 0);
  const avg = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : null;
  host.innerHTML = `
    <div class="emp-kpi"><span class="meta">Total</span><strong>${list.length}</strong></div>
    <div class="emp-kpi"><span class="meta">Completed</span><strong>${completed}</strong><span class="meta">${failed} failed · ${running} active</span></div>
    <div class="emp-kpi"><span class="meta">Tokens</span><strong>${escapeHtml(formatExecTokens(totalTokens))}</strong><span class="meta">${avg != null ? `avg ${formatExecDuration(avg)}` : "duration n/a"}</span></div>
    <div class="emp-kpi"><span class="meta">Cost</span><strong>${escapeHtml(formatExecCost(totalCost))}</strong><span class="meta">${costs.length} priced run${costs.length === 1 ? "" : "s"}</span></div>
  `;
}

function buildExecutionStatusBreakdown(list) {
  let completed = 0;
  let failed = 0;
  let active = 0;
  let other = 0;
  for (const ex of list || []) {
    const status = String(ex.status || "").toLowerCase();
    if (status === "completed") completed += 1;
    else if (status === "failed") failed += 1;
    else if (["running", "queued", "pending"].includes(status)) active += 1;
    else other += 1;
  }
  return [
    { key: "completed", label: "Completed", count: completed, color: "#00a38d", filter: "completed" },
    { key: "failed", label: "Failed", count: failed, color: "#e02424", filter: "failed" },
    { key: "active", label: "Active", count: active, color: "#ff7a59", filter: "active" },
    { key: "other", label: "Other", count: other, color: "#7c98b6", filter: "" },
  ].filter((s) => s.count > 0);
}

function buildExecutionModelBreakdown(list) {
  const byKey = new Map();
  for (const ex of list || []) {
    const models = Array.isArray(ex.models) ? ex.models : [];
    if (!models.length) continue;
    for (const entry of models) {
      const model = String(entry?.model || "").trim();
      if (!model) continue;
      const provider = String(entry?.provider || "").trim() || "unknown";
      const key = `${provider}\0${model}`;
      const cur = byKey.get(key) || {
        model,
        provider,
        steps: 0,
        tokens: 0,
        executions: 0,
      };
      cur.steps += Number(entry.steps) || 0;
      cur.tokens += Number(entry.tokens) || 0;
      cur.executions += 1;
      byKey.set(key, cur);
    }
  }
  return [...byKey.values()].sort(
    (a, b) => b.tokens - a.tokens || b.steps - a.steps || b.executions - a.executions,
  );
}

function renderStatusDonutSvg(segments) {
  const total = segments.reduce((sum, s) => sum + s.count, 0);
  if (!total) return "";
  const size = 148;
  const stroke = 22;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const selectedStatus = workspaceExecFilters.status;
  let offset = 0;
  const arcs = segments
    .map((s) => {
      const len = (s.count / total) * circumference;
      const activeClass = s.filter && s.filter === selectedStatus ? " is-active" : "";
      const interactive = s.filter
        ? `class="exec-donut-arc${activeClass}" data-exec-status-filter="${escapeHtml(s.filter)}" style="cursor:pointer"`
        : `class="exec-donut-arc"`;
      const arc = `<circle
        ${interactive}
        cx="${size / 2}" cy="${size / 2}" r="${radius}"
        fill="none"
        stroke="${escapeHtml(s.color)}"
        stroke-width="${stroke}"
        stroke-dasharray="${len.toFixed(2)} ${(circumference - len).toFixed(2)}"
        stroke-dashoffset="${(-offset).toFixed(2)}"
        transform="rotate(-90 ${size / 2} ${size / 2})"
      ><title>${escapeHtml(s.label)}: ${s.count}</title></circle>`;
      offset += len;
      return arc;
    })
    .join("");
  const successRate = Math.round(((segments.find((s) => s.key === "completed")?.count || 0) / total) * 100);
  return `
    <svg class="exec-donut-svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="Execution outcomes">
      <circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none" stroke="#e8eef4" stroke-width="${stroke}"></circle>
      ${arcs}
      <text x="50%" y="48%" text-anchor="middle" class="exec-donut-center-value">${successRate}%</text>
      <text x="50%" y="62%" text-anchor="middle" class="exec-donut-center-label">success</text>
    </svg>`;
}

function renderExecutionVisualizations(list) {
  const host = document.getElementById("exec-viz-charts");
  const subtitle = document.getElementById("exec-viz-subtitle");
  if (!host) return;
  const rows = Array.isArray(list) ? list : [];
  if (subtitle) {
    subtitle.textContent = workspaceExecFilters.day
      ? `Filtered to ${formatWorkspaceExecDayLabel(workspaceExecFilters.day)}`
      : "Based on the current filters";
  }
  if (!rows.length) {
    host.innerHTML = `<p class="empty">No executions match these filters.</p>`;
    return;
  }

  const statusSegments = buildExecutionStatusBreakdown(rows);
  const selectedStatus = workspaceExecFilters.status;
  const models = buildExecutionModelBreakdown(rows).slice(0, 6);
  const maxModelTokens = Math.max(1, ...models.map((m) => m.tokens || m.steps || m.executions));
  const statusLegend = statusSegments
    .map(
      (s) => `
      <button type="button" class="exec-viz-legend-item${s.filter && s.filter === selectedStatus ? " is-active" : ""}" data-exec-status-filter="${escapeHtml(s.filter)}" ${s.filter ? "" : "disabled"}>
        <span class="exec-viz-swatch" style="background:${escapeHtml(s.color)}"></span>
        <span>${escapeHtml(s.label)}</span>
        <strong>${s.count}</strong>
      </button>`,
    )
    .join("");

  const modelRows = models.length
    ? models
        .map((m) => {
          const value = m.tokens || m.steps || m.executions;
          const width = Math.max(4, Math.round((value / maxModelTokens) * 100));
          const label = m.provider && m.provider !== "unknown" ? `${m.model} · ${m.provider}` : m.model;
          return `
          <div class="exec-model-row" title="${escapeHtml(label)}">
            <div class="exec-model-label">${escapeHtml(m.model)}</div>
            <div class="exec-model-track"><span class="exec-model-fill" style="width:${width}%"></span></div>
            <div class="exec-model-meta">
              <strong>${escapeHtml(formatExecTokens(m.tokens))}</strong>
              <span class="meta">${m.executions} run${m.executions === 1 ? "" : "s"} · ${m.steps} step${m.steps === 1 ? "" : "s"}</span>
            </div>
          </div>`;
        })
        .join("")
    : `<p class="empty">No model usage recorded on these runs.</p>`;

  host.innerHTML = `
    <article class="exec-viz-card">
      <h3>Outcomes</h3>
      <div class="exec-donut-layout">
        ${renderStatusDonutSvg(statusSegments)}
        <div class="exec-viz-legend">${statusLegend}</div>
      </div>
    </article>
    <article class="exec-viz-card">
      <h3>Models</h3>
      <div class="exec-model-bars">${modelRows}</div>
    </article>`;
}

function renderWorkspaceExecutions(executions) {
  const host = document.getElementById("workspace-executions");
  const countEl = document.getElementById("ws-exec-count");
  if (!host) return;
  syncWorkspaceExecToolbar();
  const list = Array.isArray(executions) ? executions : [];
  if (!list.length) {
    renderWorkspaceExecKpis([]);
    renderExecutionVisualizations([]);
    if (countEl) countEl.textContent = "";
    host.innerHTML = `<p class="empty">No executions yet. Start a workflow to create one.</p>`;
    return;
  }
  const filtered = sortWorkspaceExecutions(list.filter((ex) => workspaceExecutionMatchesFilters(ex)));
  const vizSource = list.filter((ex) => workspaceExecutionMatchesFilters(ex, { ignoreStatus: true }));
  renderWorkspaceExecKpis(filtered);
  renderExecutionVisualizations(vizSource);
  if (countEl) {
    const dayNote = workspaceExecFilters.day
      ? ` on ${formatWorkspaceExecDayLabel(workspaceExecFilters.day)}`
      : "";
    countEl.textContent =
      filtered.length === list.length && !workspaceExecFilters.day
        ? `Showing ${list.length} execution${list.length === 1 ? "" : "s"}`
        : `Showing ${filtered.length} of ${list.length} executions${dayNote}`;
  }
  if (!filtered.length) {
    host.innerHTML = workspaceExecFilters.day
      ? `<p class="empty">No executions on ${escapeHtml(formatWorkspaceExecDayLabel(workspaceExecFilters.day))}.</p>`
      : `<p class="empty">No executions match these filters.</p>`;
    return;
  }
  const sortKey = workspaceExecFilters.sort;
  const thSort = (col, label) => {
    const active =
      (col === "created" && (sortKey === "created_desc" || sortKey === "created_asc")) ||
      (col === "updated" && sortKey === "updated_desc") ||
      (col === "duration" && (sortKey === "duration_desc" || sortKey === "duration_asc")) ||
      (col === "cost" && (sortKey === "cost_desc" || sortKey === "cost_asc")) ||
      (col === "status" && sortKey === "status") ||
      (col === "workflow" && sortKey === "workflow") ||
      (col === "member" && sortKey === "member");
    const asc = sortKey.endsWith("_asc") || sortKey === "status" || sortKey === "workflow" || sortKey === "member";
    return `<th class="sortable${active ? ` is-sorted${asc ? " is-sorted-asc" : ""}` : ""}" data-ws-exec-sort-col="${col}" scope="col">${label}</th>`;
  };
  host.innerHTML = `
    <div class="emp-exec-table-wrap">
      <table class="emp-exec-table">
        <thead>
          <tr>
            <th scope="col">Execution</th>
            ${thSort("status", "Status")}
            ${thSort("member", "Member")}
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
              const memberHtml = ex.member_id
                ? `<button type="button" class="ghost small" data-open-exec-member="${escapeHtml(ex.member_id)}">${escapeHtml(execMemberLabel(ex))}</button>`
                : `<span class="meta">—</span>`;
              return `
            <tr class="exec-clickable" role="button" tabindex="0" data-execution-id="${escapeHtml(ex.id)}">
              <td>
                <button type="button" class="exec-chip" data-execution-id="${escapeHtml(ex.id)}" title="Open execution">
                  <span class="exec-chip-id">${escapeHtml(ex.id)}</span>
                </button>
              </td>
              <td><span class="badge ${escapeHtml(ex.status || "")}">${escapeHtml(ex.status || "unknown")}</span></td>
              <td>${memberHtml}</td>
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

async function loadWorkspaceExecutions() {
  const host = document.getElementById("workspace-executions");
  if (host) host.innerHTML = `<p class="meta">Loading executions…</p>`;
  const payload = await api("/api/executions");
  workspaceExecutionsCache = Array.isArray(payload.executions) ? payload.executions : [];
  state.executions = workspaceExecutionsCache;
  renderExecutionContributionGraph(workspaceExecutionsCache);
  renderWorkspaceExecutions(workspaceExecutionsCache);
}

function setWorkspaceExecTab(tab, { persist = true } = {}) {
  const next = tab === "analytics" ? "analytics" : "details";
  if (persist) workspaceExecTab = next;
  const meta = document.getElementById("ws-exec-panel-meta");
  if (meta) {
    meta.textContent =
      next === "analytics"
        ? "Activity heatmap and outcome charts for the current filters. Click a day to filter the Details list."
        : "All workflow runs across this team. Search, filter, or sort — open a row to inspect steps and events.";
  }
  document.querySelectorAll("[data-ws-exec-tab]").forEach((btn) => {
    const active = btn.getAttribute("data-ws-exec-tab") === next;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  document.querySelectorAll("[data-ws-exec-panel]").forEach((panel) => {
    const active = panel.getAttribute("data-ws-exec-panel") === next;
    panel.hidden = !active;
  });
  if (next === "analytics") syncVisibleContribScrolls();
}

function showExecutionsPage() {
  hideAllViews();
  executionsViewEl?.classList.remove("hidden");
  stopMemberLogsPolling();
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  activeWorkflowId = null;
  setChromeMode("org");
  setWorkspaceNavActive("hs-nav-executions");
  setWorkspaceExecTab(workspaceExecTab, { persist: false });
  document.title = `Executions · ${document.getElementById("org-name").textContent || "Organization"} · Team`;
  loadWorkspaceExecutions().catch((err) => {
    toast(err.message, true);
    const host = document.getElementById("workspace-executions");
    if (host) host.innerHTML = `<p class="empty">Could not load executions.</p>`;
  });
}

let workspaceSchedulesCache = [];
const workspaceSchFilters = {
  search: "",
  status: "",
  member: "",
  sort: "next_asc",
};

function scheduleMemberLabel(sch) {
  return sch.member_name || sch.member_id || "—";
}

function workspaceScheduleMatchesFilters(sch) {
  const statusFilter = workspaceSchFilters.status;
  if (statusFilter === "active" && !sch.enabled) return false;
  if (statusFilter === "paused" && sch.enabled) return false;
  const memberFilter = workspaceSchFilters.member;
  if (memberFilter && String(sch.member_id || "") !== memberFilter) return false;
  const q = workspaceSchFilters.search.trim().toLowerCase();
  if (!q) return true;
  const hay = [
    sch.id,
    sch.name,
    sch.workflow_id,
    sch.workflow_name,
    sch.member_id,
    sch.member_name,
    sch.mode,
    sch.next_run_at,
    sch.last_execution_id,
    sch.last_status,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

function sortWorkspaceSchedules(list) {
  const sorted = [...list];
  const key = workspaceSchFilters.sort || "next_asc";
  const byStr = (a, b, getter, dir = 1) =>
    String(getter(a) || "").localeCompare(String(getter(b) || ""), undefined, { sensitivity: "base" }) * dir;
  const nextMs = (sch) => {
    const t = Date.parse(sch.next_run_at || "");
    return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
  };
  switch (key) {
    case "next_desc":
      return sorted.sort((a, b) => nextMs(b) - nextMs(a));
    case "name_asc":
      return sorted.sort((a, b) => byStr(a, b, (x) => x.name || x.workflow_id, 1));
    case "member_asc":
      return sorted.sort((a, b) => byStr(a, b, scheduleMemberLabel, 1) || byStr(a, b, (x) => x.name || x.id, 1));
    case "next_asc":
    default:
      return sorted.sort((a, b) => nextMs(a) - nextMs(b));
  }
}

function syncWorkspaceScheduleFilters(list) {
  const memberSel = document.getElementById("ws-sch-member");
  if (memberSel) {
    const current = workspaceSchFilters.member;
    const members = [...new Map(
      list
        .filter((sch) => sch.member_id)
        .map((sch) => [sch.member_id, scheduleMemberLabel(sch)]),
    ).entries()].sort((a, b) => a[1].localeCompare(b[1], undefined, { sensitivity: "base" }));
    memberSel.innerHTML =
      `<option value="">All members</option>` +
      members
        .map(
          ([id, name]) =>
            `<option value="${escapeHtml(id)}" ${id === current ? "selected" : ""}>${escapeHtml(name)}</option>`,
        )
        .join("");
  }
  const statusSel = document.getElementById("ws-sch-status");
  if (statusSel) statusSel.value = workspaceSchFilters.status;
  const sortSel = document.getElementById("ws-sch-sort");
  if (sortSel) sortSel.value = workspaceSchFilters.sort;
  const searchEl = document.getElementById("ws-sch-search");
  if (searchEl && searchEl.value !== workspaceSchFilters.search) searchEl.value = workspaceSchFilters.search;
}

function renderWorkspaceSchedules(schedules) {
  const host = document.getElementById("workspace-schedules");
  const countEl = document.getElementById("ws-sch-count");
  const kpisEl = document.getElementById("ws-sch-kpis");
  if (!host) return;
  const list = Array.isArray(schedules) ? schedules : [];
  syncWorkspaceScheduleFilters(list);
  const filtered = sortWorkspaceSchedules(list.filter(workspaceScheduleMatchesFilters));
  const active = list.filter((sch) => sch.enabled).length;
  const paused = list.length - active;
  const recurring = list.filter((sch) => sch.mode === "recurring").length;
  if (kpisEl) {
    kpisEl.hidden = false;
    kpisEl.innerHTML = `
      <div class="emp-kpi"><span class="meta">Schedules</span><strong>${list.length}</strong></div>
      <div class="emp-kpi"><span class="meta">Active</span><strong>${active}</strong><span class="meta">${paused} paused</span></div>
      <div class="emp-kpi"><span class="meta">Recurring</span><strong>${recurring}</strong></div>
      <div class="emp-kpi"><span class="meta">One-time</span><strong>${list.length - recurring}</strong></div>`;
  }
  if (countEl) {
    countEl.textContent = `Showing ${filtered.length} of ${list.length} schedule${list.length === 1 ? "" : "s"}`;
  }
  if (!filtered.length) {
    host.innerHTML = `<p class="empty">${list.length ? "No schedules match these filters." : "No scheduled workflows yet."}</p>`;
    return;
  }
  host.innerHTML = `
    <div class="emp-exec-table-wrap">
      <table class="emp-exec-table">
        <thead>
          <tr>
            <th scope="col">Schedule</th>
            <th scope="col">Status</th>
            <th scope="col">Member</th>
            <th scope="col">Cadence</th>
            <th scope="col">Workflow</th>
            <th scope="col">Next run</th>
            <th scope="col">Last run</th>
            <th scope="col">Runs</th>
            <th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${filtered
            .map((sch) => {
              const nextLocal = toDatetimeLocalValue(sch.next_run_at || sch.run_at);
              const runCount = Number(sch.run_count) || 0;
              const lastHtml = sch.last_execution_id
                ? `<button type="button" class="exec-chip" data-execution-id="${escapeHtml(sch.last_execution_id)}" title="Open execution">
                    <span class="exec-chip-id">${escapeHtml(sch.last_execution_id)}</span>
                    ${
                      sch.last_status
                        ? `<span class="badge ${escapeHtml(sch.last_status)}">${escapeHtml(sch.last_status)}</span>`
                        : ""
                    }
                  </button>`
                : `<span class="meta">—</span>`;
              const memberHref = sch.member_id
                ? orgHash(`/members/${encodeURIComponent(sch.member_id)}/scheduler`)
                : "";
              return `
            <tr>
              <td>
                <div class="emp-exec-workflow">
                  <strong>${escapeHtml(sch.name || sch.workflow_id || sch.id)}</strong>
                  <span class="meta">${escapeHtml(sch.id || "")}</span>
                </div>
              </td>
              <td><span class="badge ${sch.enabled ? "completed" : "pending"}">${sch.enabled ? "active" : "paused"}</span></td>
              <td>
                ${
                  memberHref
                    ? `<a href="${escapeHtml(memberHref)}" data-ws-sch-member="${escapeHtml(sch.member_id)}">${escapeHtml(scheduleMemberLabel(sch))}</a>`
                    : escapeHtml(scheduleMemberLabel(sch))
                }
              </td>
              <td>
                <div class="emp-exec-workflow">
                  <strong>${escapeHtml(sch.mode || "—")}</strong>
                  <span class="meta">${escapeHtml(formatCadence(sch))}</span>
                </div>
              </td>
              <td>
                <div class="emp-exec-workflow">
                  <strong>${escapeHtml(sch.workflow_name || scheduleWorkflowLabel(sch))}</strong>
                  <span class="meta">${escapeHtml(sch.workflow_id || "")}</span>
                </div>
              </td>
              <td>
                <input
                  type="datetime-local"
                  class="emp-sch-next-run-input"
                  data-ws-sch-next-run="${escapeHtml(sch.id)}"
                  data-ws-sch-member="${escapeHtml(sch.member_id || "")}"
                  value="${escapeHtml(nextLocal)}"
                  title="${escapeHtml(sch.next_run_at || "Set next run")}"
                  aria-label="Next run for ${escapeHtml(sch.name || sch.id)}"
                />
              </td>
              <td>${lastHtml}</td>
              <td><strong title="Executions for this member + workflow">${runCount}</strong></td>
              <td>
                <button type="button" class="ghost small" data-ws-sch-open="${escapeHtml(sch.member_id || "")}" data-ws-sch-id="${escapeHtml(sch.id)}">Open</button>
                <button type="button" class="ghost small" data-ws-sch-run="${escapeHtml(sch.id)}" data-ws-sch-member="${escapeHtml(sch.member_id || "")}">Run now</button>
                <button type="button" class="ghost small" data-ws-sch-toggle="${escapeHtml(sch.id)}" data-ws-sch-member="${escapeHtml(sch.member_id || "")}" data-ws-sch-enabled="${sch.enabled ? "1" : "0"}">${sch.enabled ? "Pause" : "Resume"}</button>
              </td>
            </tr>`;
            })
            .join("")}
        </tbody>
      </table>
    </div>`;
}

async function loadWorkspaceSchedules() {
  const host = document.getElementById("workspace-schedules");
  if (host) host.innerHTML = `<p class="meta">Loading schedules…</p>`;
  const payload = await api("/api/schedules");
  workspaceSchedulesCache = Array.isArray(payload.schedules) ? payload.schedules : [];
  renderWorkspaceSchedules(workspaceSchedulesCache);
}

function showSchedulesPage() {
  hideAllViews();
  schedulesViewEl?.classList.remove("hidden");
  stopMemberLogsPolling();
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  activeWorkflowId = null;
  setChromeMode("org");
  setWorkspaceNavActive("hs-nav-schedules");
  document.title = `Schedules · ${document.getElementById("org-name").textContent || "Organization"} · Team`;
  loadWorkspaceSchedules().catch((err) => {
    toast(err.message, true);
    const host = document.getElementById("workspace-schedules");
    if (host) host.innerHTML = `<p class="empty">Could not load schedules.</p>`;
  });
}

// ---------------------------------------------------------------------------
// Workspace Apps (enabled + configured apps that provide a Workspace UI)
// ---------------------------------------------------------------------------

let workspaceAppsNavExpanded = false;

function enabledConfiguredWorkspaceApps() {
  return listWorkspaceApps().filter(
    (app) => orgEnabledApps.has(app.id) && orgAppConfigured(app.id, orgSecretsSnapshot),
  );
}

function setWorkspaceAppsNavExpanded(expanded) {
  workspaceAppsNavExpanded = Boolean(expanded);
  const parent = document.getElementById("hs-nav-apps");
  const sublist = document.getElementById("hs-workspace-apps-subnav");
  if (parent) {
    parent.setAttribute("aria-expanded", workspaceAppsNavExpanded ? "true" : "false");
    parent.classList.toggle("is-expanded", workspaceAppsNavExpanded);
  }
  if (sublist) {
    sublist.classList.toggle("hidden", !workspaceAppsNavExpanded);
  }
}

function renderWorkspaceAppsNav() {
  const sublist = document.getElementById("hs-workspace-apps-subnav");
  const countEl = document.getElementById("hs-nav-apps-count");
  const apps = enabledConfiguredWorkspaceApps();
  const activeAppId = getActiveWorkspaceAppId();

  if (countEl) {
    if (apps.length > 0) {
      countEl.textContent = String(apps.length);
      countEl.classList.remove("hidden");
    } else {
      countEl.textContent = "";
      countEl.classList.add("hidden");
    }
  }

  if (!sublist) return;
  if (!apps.length) {
    sublist.innerHTML = `<span class="hs-nav-subempty">No configured apps with a UI</span>`;
  } else {
    sublist.innerHTML = apps
      .map(
        (app) => `<a href="#" class="hs-nav-item hs-nav-subitem${activeAppId === app.id ? " active" : ""}" data-workspace-app-nav="${escapeHtml(app.id)}">
          ${app.iconSvg}
          <span>${escapeHtml(app.name)}</span>
        </a>`,
      )
      .join("");
  }
  setWorkspaceAppsNavExpanded(workspaceAppsNavExpanded);
}

let workspaceAppsOverviewTab = "installed";

function packageEnableToggleHtml({ id, kind, enabled, label, toggleAttr }) {
  const on = Boolean(enabled);
  const attr = toggleAttr === "ws-app" ? "data-toggle-ws-app" : "data-toggle-marketplace-package";
  return `<label class="skill-toggle" title="${on ? "Turn off" : "Turn on"}">
              <input
                type="checkbox"
                ${attr}="${escapeHtml(id)}"
                data-marketplace-kind="${escapeHtml(kind || "app")}"
                ${on ? "checked" : ""}
                aria-label="${escapeHtml(label || id)}"
              />
              <span class="skill-toggle-track" aria-hidden="true"></span>
            </label>`;
}

async function onPackageEnableToggle(toggle) {
  const marketplaceId = toggle.getAttribute("data-toggle-marketplace-package");
  const appId = toggle.getAttribute("data-toggle-ws-app");
  const id = marketplaceId || appId;
  if (!id) return;
  const kind = appId ? "app" : toggle.getAttribute("data-marketplace-kind") || "app";
  const enabled = toggle.checked;
  toggle.disabled = true;
  try {
    await setMarketplaceBrowsePackageState(kind, id, enabled ? "enable" : "disable");
  } catch (err) {
    toggle.checked = !enabled;
    toast(err.message, true);
  } finally {
    toggle.disabled = false;
  }
}

function installedAppTeamStatus(appId) {
  const enabled = orgEnabledApps.has(appId);
  const configured = orgAppConfigured(appId, orgSecretsSnapshot);
  const canOpen = enabledConfiguredWorkspaceApps().some((app) => app.id === appId);
  if (!enabled) return { team: "Off", status: "Installed", canOpen: false };
  if (!configured) return { team: "On", status: "Needs setup", canOpen: false };
  return { team: "On", status: canOpen ? "Connected" : "Ready", canOpen };
}

function renderInstalledAppsTable(apps) {
  const installed = apps.filter((app) => app.installed);
  if (!installed.length) {
    return `<div class="ws-apps-empty">
      <p class="empty" style="margin-bottom: 0.75rem;">No apps installed yet.</p>
      <p class="meta" style="margin-bottom: 0.9rem;">Open Apps for Install to add a marketplace package.</p>
      <button type="button" class="primary" data-ws-apps-add>Add App</button>
    </div>`;
  }
  return `<div class="emp-exec-table-wrap">
    <table class="emp-exec-table ws-installed-apps-table">
      <thead>
        <tr>
          <th>App</th>
          <th>Description</th>
          <th>Version</th>
          <th>Team</th>
          <th>Status</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        ${installed
          .map((app) => {
            const state = installedAppTeamStatus(app.id);
            const version = app.installed_version || app.available_version || "—";
            const enabled = app.enabled !== false && orgEnabledApps.has(app.id);
            return `<tr data-ws-installed-app="${escapeHtml(app.id)}">
              <td>
                <strong>${escapeHtml(app.name || app.id)}</strong>
                <div class="meta mono">${escapeHtml(app.id)}</div>
              </td>
              <td>${escapeHtml(app.description || "")}</td>
              <td class="mono">${escapeHtml(version)}</td>
              <td>${escapeHtml(enabled ? state.team : "Off")}</td>
              <td>${escapeHtml(enabled ? state.status : "Disabled")}</td>
              <td>
                <div class="row-actions">
                  ${
                    state.canOpen
                      ? `<button type="button" class="ghost small" data-ws-open-app="${escapeHtml(app.id)}">Open</button>`
                      : ""
                  }
                  <button type="button" class="ghost small" data-ws-apps-configure>Configure</button>
                  ${packageEnableToggleHtml({
                    id: app.id,
                    kind: "app",
                    enabled,
                    label: app.name || app.id,
                    toggleAttr: "ws-app",
                  })}
                  <button type="button" class="ghost small" data-ws-delete-app="${escapeHtml(app.id)}">Delete</button>
                </div>
              </td>
            </tr>`;
          })
          .join("")}
      </tbody>
    </table>
  </div>`;
}

async function renderWorkspaceAppsOverview(tab = workspaceAppsOverviewTab) {
  if (!workspaceAppsRootEl) return;
  workspaceAppsOverviewTab = tab === "install" ? "install" : "installed";
  try {
    const payload = await api("/api/marketplace/apps");
    marketplaceAppsCache = payload.apps || [];
  } catch (err) {
    toast(err.message || "Could not load apps.", true);
  }
  const installedActive = workspaceAppsOverviewTab === "installed";
  workspaceAppsRootEl.innerHTML = `
    <section class="panel" aria-labelledby="workspace-apps-title">
      <div class="panel-head">
        <div>
          <h2 id="workspace-apps-title">Apps</h2>
          <p class="meta">Installed catalog apps and marketplace packages for this team.</p>
        </div>
        <div class="panel-head-actions">
          <button type="button" class="ghost small" data-ws-apps-configure>Configure apps</button>
          <button type="button" class="primary" data-ws-apps-add>Add App</button>
        </div>
      </div>
      <div class="wh-tabs" role="tablist" aria-label="Apps">
        <button type="button" class="wh-tab${installedActive ? " is-active" : ""}" role="tab" data-ws-apps-tab="installed" aria-selected="${installedActive ? "true" : "false"}" aria-controls="ws-apps-tab-installed">Installed Apps</button>
        <button type="button" class="wh-tab${installedActive ? "" : " is-active"}" role="tab" data-ws-apps-tab="install" aria-selected="${installedActive ? "false" : "true"}" aria-controls="ws-apps-tab-install">Apps for Install</button>
      </div>
      <div id="ws-apps-tab-installed" role="tabpanel"${installedActive ? "" : " hidden"}>
        ${renderInstalledAppsTable(marketplaceAppsCache)}
      </div>
      <div id="ws-apps-tab-install" role="tabpanel"${installedActive ? " hidden" : ""}>
        <p class="meta org-apps-intro">Search app packages and install them with one click. Disable or delete an installed package from Installed Apps. Save secrets in Settings when an app needs credentials.</p>
        <div class="toolbar" style="display:flex;flex-wrap:wrap;gap:10px;margin-bottom:14px;align-items:center">
          <input class="compact-search" id="org-marketplace-search" type="search" placeholder="Search apps" aria-label="Search marketplace apps" />
          <label class="ghost" for="org-marketplace-zip" style="cursor:pointer">Upload zip</label>
          <input class="hidden" id="org-marketplace-zip" type="file" accept=".zip,application/zip" />
        </div>
        <div id="org-marketplace-list" class="stack"></div>
      </div>
    </section>
  `;
  if (!installedActive) renderMarketplaceList(marketplaceAppsCache);
}

async function showWorkspaceAppsPage(appId = null, tab = "installed") {
  hideAllViews();
  workspaceAppsViewEl?.classList.remove("hidden");
  stopMemberLogsPolling();
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  activeWorkflowId = null;
  setChromeMode("org");

  const allWorkspaceApps = listWorkspaceApps();
  const available = enabledConfiguredWorkspaceApps();
  const requested = appId ? allWorkspaceApps.find((a) => a.id === appId) : null;
  const isAvailable = requested && available.some((a) => a.id === requested.id);

  workspaceAppsNavExpanded = true;
  if (requested && isAvailable) {
    mountWorkspaceApp(requested.id, workspaceAppsRootEl);
    renderWorkspaceAppsNav();
    setWorkspaceNavActive("hs-nav-apps", requested.id);
    const orgName = document.getElementById("org-name").textContent || "Organization";
    document.title = `${requested.name} · Apps · ${orgName} · Team`;
    return;
  }

  unmountWorkspaceApp();
  renderWorkspaceAppsNav();
  setWorkspaceNavActive("hs-nav-apps", null);
  const orgName = document.getElementById("org-name").textContent || "Organization";
  document.title = `Apps · ${orgName} · Team`;

  if (requested && !isAvailable && workspaceAppsRootEl) {
    workspaceAppsRootEl.innerHTML = `
      <section class="panel">
        <div class="panel-head">
          <div>
            <h2>${escapeHtml(requested.name)}</h2>
            <p class="meta">Enable and configure this app in Settings before using its operational view.</p>
          </div>
          <button type="button" class="ghost" data-ws-apps-configure>Configure apps</button>
        </div>
      </section>
    `;
    return;
  }

  await renderWorkspaceAppsOverview(tab);
}

let marketplaceBrowseTab = "apps";
let marketplaceBrowseState = "installed";
let marketplaceBrowseCache = { apps: [], members: [], workflows: [] };

function marketplaceBrowseHash(tab = marketplaceBrowseTab, state = marketplaceBrowseState) {
  const category = tab === "members" || tab === "workflows" ? tab : "apps";
  const base = category === "apps" ? "/marketplace" : `/marketplace/${category}`;
  return workspaceHashFor(state === "install" ? `${base}/install` : base);
}

function marketplaceBrowseItems(tab = marketplaceBrowseTab) {
  const items =
    tab === "members"
      ? marketplaceBrowseCache.members || []
      : tab === "workflows"
        ? marketplaceBrowseCache.workflows || []
        : marketplaceBrowseCache.apps || [];
  const wantInstalled = marketplaceBrowseState !== "install";
  return items.filter((item) => Boolean(item.installed) === wantInstalled);
}

function marketplaceBrowseMatches(item, query) {
  if (!query) return true;
  return [item.id, item.name, item.description, item.package, ...(item.software || []), ...(item.apps || []), ...(item.skills || [])]
    .join(" ")
    .toLowerCase()
    .includes(query);
}

function renderMarketplaceBrowseList() {
  const root = document.getElementById("ws-marketplace-list");
  if (!root) return;
  const query = String(document.getElementById("ws-marketplace-search")?.value || "")
    .trim()
    .toLowerCase();
  const items = marketplaceBrowseItems().filter((item) => marketplaceBrowseMatches(item, query));
  if (!items.length) {
    const empty =
      query
        ? "No marketplace items match that search."
        : marketplaceBrowseState === "install"
          ? `No ${marketplaceBrowseTab} available to install.`
          : `No installed ${marketplaceBrowseTab} yet.`;
    root.innerHTML = `<p class="empty">${empty}</p>`;
    return;
  }
  const kind = marketplaceBrowseTab === "members" ? "member" : marketplaceBrowseTab === "workflows" ? "workflow" : "app";
  root.innerHTML = items
    .map((item) => {
      const version = item.available_version || item.version || item.installed_version || "";
      const installed = Boolean(item.installed);
      const enabled = item.enabled !== false;
      const downloadSet = kind === "workflow" ? "workflows" : "apps";
      const status = !installed ? "available" : enabled ? "installed" : "disabled";
      const download =
        kind === "member"
          ? ""
          : `<a class="ghost" href="/marketplace/v1/${downloadSet}/${encodeURIComponent(item.id)}/zip">Download zip</a>`;
      return `<article class="item" data-marketplace-item="${escapeHtml(item.id)}" data-marketplace-kind="${kind}">
        <div class="item-title">
          <strong>${escapeHtml(item.name || item.id)}</strong>
          <span class="badge ${installed && enabled ? "ok" : "pending"}">${status}</span>
          ${version ? `<span class="meta mono">${escapeHtml(version)}</span>` : ""}
        </div>
        <p class="desc">${escapeHtml(item.description || "")}</p>
        <p class="meta mono">${escapeHtml(item.package || `${item.id}.zip`)}</p>
        <div class="row-actions">
          ${
            installed
              ? `${packageEnableToggleHtml({
                  id: item.id,
                  kind,
                  enabled,
                  label: item.name || item.id,
                })}
          <button type="button" class="ghost" data-marketplace-browse-delete="${escapeHtml(item.id)}" data-marketplace-kind="${kind}">Delete</button>`
              : `<button type="button" class="primary" data-marketplace-browse-install="${escapeHtml(item.id)}" data-marketplace-kind="${kind}">Install</button>`
          }
          ${download}
        </div>
      </article>`;
    })
    .join("");
}

async function renderWorkspaceMarketplace(tab = marketplaceBrowseTab, state = marketplaceBrowseState) {
  if (!workspaceMarketplaceRootEl) return;
  marketplaceBrowseTab = tab === "members" || tab === "workflows" ? tab : "apps";
  marketplaceBrowseState = state === "install" ? "install" : "installed";
  try {
    const payload = await api("/api/marketplace");
    marketplaceBrowseCache = {
      apps: payload.apps || [],
      members: payload.members || [],
      workflows: payload.workflows || [],
    };
  } catch (err) {
    toast(err.message || "Could not load the marketplace.", true);
  }
  const installedActive = marketplaceBrowseState !== "install";
  workspaceMarketplaceRootEl.innerHTML = `
    <section class="panel" aria-labelledby="workspace-marketplace-title">
      <div class="panel-head">
        <div>
          <h2 id="workspace-marketplace-title">Marketplace</h2>
          <p class="meta">Install packages from Marketplace for this team, then disable or delete them when you no longer need them.</p>
        </div>
      </div>
      <div class="wh-tabs" role="tablist" aria-label="Marketplace sets">
        <button type="button" class="wh-tab${marketplaceBrowseTab === "apps" ? " is-active" : ""}" role="tab" data-ws-marketplace-tab="apps" aria-selected="${marketplaceBrowseTab === "apps" ? "true" : "false"}">Apps</button>
        <button type="button" class="wh-tab${marketplaceBrowseTab === "members" ? " is-active" : ""}" role="tab" data-ws-marketplace-tab="members" aria-selected="${marketplaceBrowseTab === "members" ? "true" : "false"}">Members</button>
        <button type="button" class="wh-tab${marketplaceBrowseTab === "workflows" ? " is-active" : ""}" role="tab" data-ws-marketplace-tab="workflows" aria-selected="${marketplaceBrowseTab === "workflows" ? "true" : "false"}">Workflows</button>
      </div>
      <div class="wh-tabs" role="tablist" aria-label="Marketplace install state">
        <button type="button" class="wh-tab${installedActive ? " is-active" : ""}" role="tab" data-ws-marketplace-state="installed" aria-selected="${installedActive ? "true" : "false"}">Installed</button>
        <button type="button" class="wh-tab${installedActive ? "" : " is-active"}" role="tab" data-ws-marketplace-state="install" aria-selected="${installedActive ? "false" : "true"}">Available for Install</button>
      </div>
      <div class="toolbar" style="display:flex;flex-wrap:wrap;gap:10px;margin:14px 0;align-items:center">
        <input class="compact-search" id="ws-marketplace-search" type="search" placeholder="Search ${installedActive ? "installed" : "available"} ${marketplaceBrowseTab}" aria-label="Search marketplace ${marketplaceBrowseTab}" />
      </div>
      <div id="ws-marketplace-list" class="stack"></div>
    </section>
  `;
  renderMarketplaceBrowseList();
}

async function showWorkspaceMarketplacePage(tab = "apps", state = "installed") {
  hideAllViews();
  workspaceMarketplaceViewEl?.classList.remove("hidden");
  stopMemberLogsPolling();
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  activeWorkflowId = null;
  setChromeMode("org");
  setWorkspaceNavActive("hs-nav-marketplace");
  const orgName = document.getElementById("org-name")?.textContent || "Organization";
  document.title = `Marketplace · ${orgName} · Team`;
  await renderWorkspaceMarketplace(tab, state);
}

async function installMarketplaceBrowseItem(kind, id) {
  if (kind === "member") {
    await api(`/api/marketplace/members/${encodeURIComponent(id)}/install`, { method: "POST", body: "{}" });
    toast(`Installed ${id}. It is now available as a member template.`);
  } else if (kind === "workflow") {
    await api(`/api/marketplace/workflows/${encodeURIComponent(id)}/install`, { method: "POST", body: "{}" });
    toast(`Installed ${id}. It is now available as a workflow template.`);
  } else {
    await installMarketplaceApp(id);
  }
  if (workspaceMarketplaceViewEl && !workspaceMarketplaceViewEl.classList.contains("hidden")) {
    navigate(marketplaceBrowseHash(marketplaceBrowseTab, "installed"));
  }
}

async function setMarketplaceBrowsePackageState(kind, id, action) {
  const set = kind === "workflow" ? "workflows" : kind === "member" ? "members" : "apps";
  if (action === "delete" && !confirm(`Delete ${id}? This removes the installed package.`)) return;
  const path =
    action === "disable"
      ? `/api/marketplace/${set}/${encodeURIComponent(id)}/disable`
      : action === "enable"
        ? `/api/marketplace/${set}/${encodeURIComponent(id)}/enable`
        : `/api/marketplace/${set}/${encodeURIComponent(id)}/delete`;
  await api(path, { method: "POST", body: "{}" });
  if (kind === "app") {
    if (action === "disable") orgEnabledApps.delete(id);
    if (action === "enable") orgEnabledApps.add(id);
    if (action === "delete") orgEnabledApps.delete(id);
    await loadCatalog({ force: true });
  } else if (kind === "workflow") {
    catalogWorkflowTemplates = null;
  }
  toast(`${action === "delete" ? "Deleted" : action === "disable" ? "Disabled" : "Enabled"} ${id}.`);
  if (workspaceMarketplaceViewEl && !workspaceMarketplaceViewEl.classList.contains("hidden")) {
    await renderWorkspaceMarketplace(marketplaceBrowseTab, marketplaceBrowseState);
  }
  if (workspaceAppsViewEl && !workspaceAppsViewEl.classList.contains("hidden") && !getActiveWorkspaceAppId()) {
    await renderWorkspaceAppsOverview(workspaceAppsOverviewTab);
  }
}

const CORE_WORKFLOW_ICON = {
  set_value: { label: "fx", cls: "is-set", color: "" },
  "workflow.exit": { label: "⎋", cls: "is-exit", color: "" },
  "ai.run": { label: "AI", cls: "is-set", color: "" },
};

function workflowIconForType(type) {
  if (CORE_WORKFLOW_ICON[type]) return CORE_WORKFLOW_ICON[type];
  const prefix = String(type ?? "").split(".")[0];
  if (prefix === "ai") return { label: "AI", cls: "is-set", color: "" };
  const app = (catalogState.apps || []).find((a) => a.id === prefix);
  const overrideLabel = stepIconOverride(type);
  const label = overrideLabel || app?.ui?.mark || (prefix ? prefix.slice(0, 3).toUpperCase() : "?");
  const color = app?.ui?.step_color || app?.ui?.color || "";
  return { label, cls: "is-set", color };
}

function workflowIconStyleAttr(icon) {
  return icon?.color ? ` style="background:${escapeHtml(icon.color)}"` : "";
}

const STEPS_WITHOUT_APP = new Set(["set_value", "workflow.exit"]);
const STEP_PREFIX_TO_SKILL_ID = {
  ai: "ai-provider",
};
const REQUIREMENT_LABELS = {
  "ai-provider": "AI Provider",
};

function stepAppId(type) {
  const value = String(type ?? "");
  if (!value || STEPS_WITHOUT_APP.has(value)) return null;
  const prefix = value.split(".")[0];
  if (!prefix || prefix === value) return null;
  return STEP_PREFIX_TO_SKILL_ID[prefix] || prefix;
}

/**
 * Requirements a workflow needs, in first-use order, with the step numbers using them.
 * Derived from the draft steps so the header updates as steps are added or changed.
 */
function workflowApps(steps) {
  const byApp = new Map();
  (steps || []).forEach((step, index) => {
    const appId = stepAppId(step.type);
    if (!appId) return;
    const entry = byApp.get(appId) || { id: appId, steps: [] };
    entry.steps.push(index + 1);
    byApp.set(appId, entry);
  });
  return [...byApp.values()].map((entry) => {
    const skill =
      (catalogState.apps || []).find((a) => a.id === entry.id) ||
      (catalogState.skills || []).find((s) => s.id === entry.id);
    const firstType = (steps || []).find((s) => stepAppId(s.type) === entry.id)?.type;
    const icon = firstType
      ? workflowIconForType(firstType)
      : { label: entry.id.slice(0, 8).toUpperCase(), cls: "is-set" };
    return {
      id: entry.id,
      name: REQUIREMENT_LABELS[entry.id] || (skill ? skillDisplayName(skill) : entry.id),
      steps: entry.steps,
      label: icon.label,
      cls: icon.cls,
      color: icon.color || "",
    };
  });
}

function renderWorkflowApps(steps) {
  const el = document.getElementById("workflow-detail-apps");
  if (!el) return;
  const apps = workflowApps(steps);
  el.innerHTML = apps.length
    ? `<span class="meta">Requirements</span>${apps
        .map(
          (app) => `<span class="wf-app-chip" title="Used in step${
            app.steps.length === 1 ? "" : "s"
          } ${app.steps.join(", ")}">
            <span class="wf-node-icon ${escapeHtml(app.cls)}"${workflowIconStyleAttr(app)}>${escapeHtml(app.label)}</span>
            <span class="wf-app-chip-name">${escapeHtml(app.name)}</span>
            <span class="wf-app-chip-count">${app.steps.length}</span>
          </span>`,
        )
        .join("")}`
    : `<span class="meta">No requirements yet — steps run inside the workflow.</span>`;
}

function formatInlineMarkdown(escaped) {
  return escaped
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener">$1</a>',
    );
}

function isMdTableRow(line) {
  const trimmed = String(line || "").trim();
  if (!trimmed.includes("|")) return false;
  // GFM pipe tables: "| a | b |" or "a | b"
  if (/^\|(.+)\|$/.test(trimmed)) return true;
  return /[^|\s].*\|.*[^|\s]/.test(trimmed);
}

function isMdTableSeparator(line) {
  const cells = splitMdTableCells(line);
  if (!cells.length) return false;
  return cells.every((cell) => /^:?-{1,}:?$/.test(cell.replace(/\s/g, "")));
}

function splitMdTableCells(line) {
  let inner = String(line || "").trim();
  if (inner.startsWith("|")) inner = inner.slice(1);
  if (inner.endsWith("|")) inner = inner.slice(0, -1);
  return inner.split("|").map((cell) => cell.trim());
}

function renderMdTable(rows) {
  if (!rows.length) return "";
  let header = null;
  let bodyStart = 0;
  if (rows.length >= 2 && isMdTableSeparator(rows[1])) {
    header = splitMdTableCells(rows[0]);
    bodyStart = 2;
  }
  const body = rows
    .slice(bodyStart)
    .filter((row) => !isMdTableSeparator(row))
    .map(splitMdTableCells);
  if (!header && !body.length) return "";

  const cellHtml = (cell, tag) =>
    `<${tag}>${formatInlineMarkdown(escapeHtml(cell))}</${tag}>`;

  let html = `<div class="md-table-wrap"><table class="md-table">`;
  if (header) {
    html += `<thead><tr>${header.map((c) => cellHtml(c, "th")).join("")}</tr></thead>`;
  }
  if (body.length) {
    html += "<tbody>";
    for (const row of body) {
      html += `<tr>${row.map((c) => cellHtml(c, "td")).join("")}</tr>`;
    }
    html += "</tbody>";
  }
  html += "</table></div>";
  return html;
}

function renderMarkdown(raw) {
  const text = String(raw ?? "").replace(/\r\n/g, "\n").trim();
  if (!text) return "";

  const codeBlocks = [];
  const placeholder = text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(
      `<pre class="wf-md-code"${lang ? ` data-lang="${escapeHtml(lang)}"` : ""}><code>${escapeHtml(
        code.replace(/\n$/, ""),
      )}</code></pre>`,
    );
    return `\n@@CODEBLOCK_${idx}@@\n`;
  });

  const lines = placeholder.split("\n");
  const out = [];
  let listType = null; // "ul" | "ol"
  let para = [];

  const flushPara = () => {
    if (!para.length) return;
    out.push(`<p>${formatInlineMarkdown(escapeHtml(para.join(" ")))}</p>`);
    para = [];
  };
  const closeList = () => {
    if (!listType) return;
    out.push(`</${listType}>`);
    listType = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const codeMatch = trimmed.match(/^@@CODEBLOCK_(\d+)@@$/);
    if (codeMatch) {
      flushPara();
      closeList();
      out.push(codeBlocks[Number(codeMatch[1])]);
      continue;
    }
    if (!trimmed) {
      flushPara();
      closeList();
      continue;
    }

    // GFM tables: keep pipe rows as a block instead of collapsing them into one paragraph.
    if (isMdTableRow(trimmed)) {
      const tableRows = [trimmed];
      let j = i + 1;
      while (j < lines.length && isMdTableRow(lines[j].trim())) {
        tableRows.push(lines[j].trim());
        j += 1;
      }
      const hasSep = tableRows.length >= 2 && isMdTableSeparator(tableRows[1]);
      if (hasSep || tableRows.length >= 2) {
        flushPara();
        closeList();
        out.push(renderMdTable(tableRows));
        i = j - 1;
        continue;
      }
    }

    const heading = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      flushPara();
      closeList();
      const level = Math.min(4, heading[1].length) + 1;
      out.push(`<h${level}>${formatInlineMarkdown(escapeHtml(heading[2]))}</h${level}>`);
      continue;
    }
    const ul = trimmed.match(/^[-*]\s+(.+)$/);
    if (ul) {
      flushPara();
      if (listType !== "ul") {
        closeList();
        out.push("<ul>");
        listType = "ul";
      }
      out.push(`<li>${formatInlineMarkdown(escapeHtml(ul[1]))}</li>`);
      continue;
    }
    const ol = trimmed.match(/^\d+\.\s+(.+)$/);
    if (ol) {
      flushPara();
      if (listType !== "ol") {
        closeList();
        out.push("<ol>");
        listType = "ol";
      }
      out.push(`<li>${formatInlineMarkdown(escapeHtml(ol[1]))}</li>`);
      continue;
    }
    if (/^---+$/.test(trimmed)) {
      flushPara();
      closeList();
      out.push("<hr />");
      continue;
    }
    closeList();
    para.push(trimmed);
  }
  flushPara();
  closeList();
  return out.join("\n");
}

function formatStepTokens(count) {
  const n = Number(count || 0);
  if (!Number.isFinite(n) || n <= 0) return "0 tok";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M tok`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k tok`;
  return `${Math.round(n)} tok`;
}

function formatStepCost(analytics) {
  if (!analytics || analytics.cost_usd == null || !Number.isFinite(analytics.cost_usd)) {
    return "cost n/a";
  }
  const prefix = analytics.cost_source === "estimated" ? "~" : "";
  const usd = analytics.cost_usd;
  if (usd > 0 && usd < 0.0001) return `${prefix}<$0.0001`;
  return `${prefix}$${usd.toFixed(4)}`;
}

function renderStepAnalyticsSummary(analytics) {
  if (!analytics) return "";
  const total = analytics.usage?.total_tokens ?? 0;
  return `<span class="wf-analytics-pill" title="Tokens and cost for this AI step">${escapeHtml(
    formatStepTokens(total),
  )} · ${escapeHtml(formatStepCost(analytics))}</span>`;
}

function renderStepAnalyticsTab(analytics, durationMs) {
  if (!analytics) {
    return `<p class="meta">No AI analytics recorded for this step.</p>`;
  }
  const u = analytics.usage || {};
  const rows = [
    ["Provider", analytics.provider || "—"],
    ["Model", analytics.model || "—"],
    ["Total tokens", (u.total_tokens || 0).toLocaleString("en-US")],
    ["Input tokens", (u.input_tokens || 0).toLocaleString("en-US")],
    ["Output tokens", (u.output_tokens || 0).toLocaleString("en-US")],
    ["Cache read", (u.cache_read_tokens || 0).toLocaleString("en-US")],
    ["Cache write", (u.cache_write_tokens || 0).toLocaleString("en-US")],
    ["Reasoning", (u.reasoning_tokens || 0).toLocaleString("en-US")],
    [
      "Cost",
      `${formatStepCost(analytics)}${
        analytics.cost_source && analytics.cost_source !== "unavailable"
          ? ` (${analytics.cost_source})`
          : ""
      }`,
    ],
    ["Duration", `${durationMs ?? analytics.duration_ms ?? 0}ms`],
  ];
  return `<section class="wf-inspector-section">
    <dl class="wf-analytics-grid">
      ${rows
        .map(
          ([label, value]) =>
            `<div class="wf-analytics-row"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(String(value))}</dd></div>`,
        )
        .join("")}
    </dl>
  </section>`;
}

function renderStepInspectorPanel(step) {
  if (!step?.id || !isStepInspectorOpen(step.id)) return "";
  const isRunning = isWorkflowRunInFlight() || testingWorkflowStepIds.has(step.id);
  const test = workflowStepTestResults[step.id];
  const analytics = test?.analytics || test?.output?.analytics || null;
  const isAiStep = step.type === "ai.run" || Boolean(analytics);
  const logs = Array.isArray(test?.logs) ? test.logs : [];
  const tickets = Array.isArray(test?.output?.tickets) ? test.output.tickets : [];
  const linked = tickets.filter((t) => t && t.url);
  const ticketLinks = linked.length
    ? `<ul class="wf-ticket-links">${linked
        .map(
          (t) =>
            `<li><a href="${escapeHtml(t.url)}" target="_blank" rel="noopener">#${escapeHtml(String(t.id))}</a> ${escapeHtml(t.subject || "(no subject)")} <span class="meta">${escapeHtml(t.stage || "")}</span></li>`,
        )
        .join("")}</ul>`
    : "";
  const outputText = test?.output?.reply || test?.output?.text || "";
  const statusBadge = isRunning
    ? `<span class="wf-badge is-running"><span class="wf-spinner" aria-hidden="true"></span> Running…</span>`
    : test
      ? `<span class="wf-badge ${test.ok ? "is-ok" : "is-err"}">${test.ok ? "Passed" : "Failed"} · ${test.duration_ms}ms</span>`
      : "";
  const inspectorTab = getStepInspectorTab(step.id);

  return `<aside class="wf-inspector" data-wf-inspector-for="${escapeHtml(step.id)}" aria-label="Step logs and output">
    <header class="wf-inspector-head">
      <div>
        <strong>${escapeHtml(step.name || step.id)}</strong>
        <div class="meta">${escapeHtml(step.type)}</div>
      </div>
      <div class="wf-inspector-actions">
        ${analytics ? renderStepAnalyticsSummary(analytics) : ""}
        ${statusBadge}
        <button type="button" class="wf-icon-btn" title="Close panel" data-close-wf-inspector="${escapeHtml(step.id)}">✕</button>
      </div>
    </header>
    ${
      !isRunning && (workflowStepRunHistory[step.id] || []).length
        ? `<div class="wf-inspector-run-bar">${renderStepRunHistorySelect(step.id)}</div>`
        : ""
    }
    <div class="wf-inspector-tabs" role="tablist">
      <button type="button" role="tab" class="wf-inspector-tab${inspectorTab === "logs" ? " is-active" : ""}" data-wf-inspector-tab="logs" data-wf-inspector-step="${escapeHtml(step.id)}" aria-selected="${inspectorTab === "logs" ? "true" : "false"}">Logs (${logs.length})</button>
      <button type="button" role="tab" class="wf-inspector-tab${inspectorTab === "preview" ? " is-active" : ""}" data-wf-inspector-tab="preview" data-wf-inspector-step="${escapeHtml(step.id)}" aria-selected="${inspectorTab === "preview" ? "true" : "false"}">Preview</button>
      <button type="button" role="tab" class="wf-inspector-tab${inspectorTab === "raw" ? " is-active" : ""}" data-wf-inspector-tab="raw" data-wf-inspector-step="${escapeHtml(step.id)}" aria-selected="${inspectorTab === "raw" ? "true" : "false"}">Raw</button>
      ${
        isAiStep
          ? `<button type="button" role="tab" class="wf-inspector-tab${inspectorTab === "analytics" ? " is-active" : ""}" data-wf-inspector-tab="analytics" data-wf-inspector-step="${escapeHtml(step.id)}" aria-selected="${inspectorTab === "analytics" ? "true" : "false"}">Analytics</button>`
          : ""
      }
    </div>
    <div class="wf-inspector-body">
      ${
        isRunning
          ? `<div class="wf-inspector-loading"><span class="wf-spinner" aria-hidden="true"></span> Running step… logs and output will appear here when complete.</div>`
          : test
            ? inspectorTab === "logs"
              ? `
                ${test.error ? `<div class="wf-inspector-error">${escapeHtml(test.error)}</div>` : ""}
                <section class="wf-inspector-section">
                  <pre>${escapeHtml(
                    logs.length
                      ? logs
                          .map(
                            (entry) =>
                              `[+${entry.elapsed_ms}ms] ${entry.level === "error" ? "ERROR " : ""}${entry.message}`,
                          )
                          .join("\n")
                      : "No logs recorded.",
                  )}</pre>
                </section>
              `
              : inspectorTab === "analytics"
                ? renderStepAnalyticsTab(analytics, test.duration_ms)
                : renderStepOutputTab(test, {
                    outputText,
                    ticketLinks,
                    view: inspectorTab === "raw" ? "raw" : "preview",
                  })
            : `<p class="meta">Click "Test this step" to see ${
                inspectorTab === "logs"
                  ? "logs"
                  : inspectorTab === "analytics"
                    ? "analytics"
                    : inspectorTab === "raw"
                      ? "raw JSON"
                      : "a preview"
              }.</p>`
      }
    </div>
  </aside>`;
}

function renderStepOutputTab(test, { outputText = "", ticketLinks = "", view = "preview" } = {}) {
  const rawJson = JSON.stringify(test?.output ?? null, null, 2);
  if (view === "raw") {
    return `
      ${test?.error ? `<div class="wf-inspector-error">${escapeHtml(test.error)}</div>` : ""}
      <section class="wf-inspector-section">
        <pre class="wf-inspector-raw-pre">${escapeHtml(rawJson)}</pre>
      </section>`;
  }
  return `
    ${test?.error ? `<div class="wf-inspector-error">${escapeHtml(test.error)}</div>` : ""}
    ${ticketLinks}
    ${
      outputText
        ? `<section class="wf-inspector-section">
            <div class="wf-inspector-markdown">${renderMarkdown(outputText)}</div>
          </section>`
        : `<p class="meta">No previewable text in this output. Switch to Raw to inspect the full JSON.</p>
           <section class="wf-inspector-section">
             <pre class="wf-inspector-raw-pre">${escapeHtml(rawJson)}</pre>
           </section>`
    }`;
}

function renderWorkflowResult(test) {
  if (!test) return "";
  const cls = test.ok ? "ok" : "err";
  const analytics = test.analytics || test.output?.analytics || null;
  return `<div class="wf-result ${cls}">
    <div class="wf-result-head">
      <span>${test.ok ? "Passed" : "Failed"} · ${test.duration_ms}ms ${analytics ? renderStepAnalyticsSummary(analytics) : ""}</span>
      <button type="button" class="wf-link-btn" data-open-wf-inspector="${escapeHtml(test.step_id)}" data-wf-inspector-tab="preview">View preview →</button>
    </div>
    ${test.error ? `<div>${escapeHtml(test.error)}</div>` : ""}
  </div>`;
}

function stepTypeMeta(type) {
  return workflowStepTypes.find((t) => t.type === type) || {
    type,
    label: type,
    description: "",
    fields: [],
  };
}

function newStepId(steps) {
  let n = (steps?.length || 0) + 1;
  const used = new Set((steps || []).map((s) => s.id));
  while (used.has(`step-${n}`)) n += 1;
  return `step-${n}`;
}

function syncWorkflowViewToggle() {
  const studioBtn = document.getElementById("wf-view-studio");
  const advancedBtn = document.getElementById("wf-view-advanced");
  const isAdvanced = workflowViewMode === "advanced";
  if (studioBtn) {
    studioBtn.classList.toggle("is-active", !isAdvanced);
    studioBtn.setAttribute("aria-pressed", (!isAdvanced).toString());
  }
  if (advancedBtn) {
    advancedBtn.classList.toggle("is-active", isAdvanced);
    advancedBtn.setAttribute("aria-pressed", isAdvanced.toString());
  }
  document.getElementById("workflow-view")?.classList.toggle("is-advanced-mode", isAdvanced);
}

function setWorkflowViewMode(mode, { persist = true } = {}) {
  workflowViewMode = mode === "advanced" ? "advanced" : "studio";
  if (persist) {
    try {
      localStorage.setItem("wf-view-mode", workflowViewMode);
    } catch {
      /* ignore */
    }
  }
  syncWorkflowViewToggle();
  renderWorkflowBuilder();
}

/** Keep Studio chrome inputs and Advanced trigger-card mirrors in sync. */
function syncAdvancedChromeMirrors() {
  const nameMain = document.getElementById("workflow-edit-name");
  const descMain = document.getElementById("workflow-edit-description");
  const membersMain = document.getElementById("workflow-edit-members");
  const nameAdv = document.getElementById("workflow-edit-name-adv");
  const descAdv = document.getElementById("workflow-edit-description-adv");
  const membersAdv = document.getElementById("workflow-edit-members-adv");
  if (nameAdv && nameMain && document.activeElement !== nameAdv) nameAdv.value = nameMain.value;
  if (descAdv && descMain && document.activeElement !== descAdv) descAdv.value = descMain.value;
  if (membersAdv && membersMain && document.activeElement !== membersAdv) {
    membersAdv.innerHTML = membersMain.innerHTML;
    membersAdv.value = membersMain.value;
  }
  const rowsMain = document.getElementById("wf-run-input-rows");
  const rowsAdv = document.getElementById("wf-run-input-rows-adv");
  if (rowsAdv && rowsMain && document.activeElement?.closest?.("#wf-run-input-rows-adv") !== rowsAdv) {
    rowsAdv.innerHTML = rowsMain.innerHTML;
  }
}

function syncChromeFromAdvancedMirrors() {
  const nameMain = document.getElementById("workflow-edit-name");
  const descMain = document.getElementById("workflow-edit-description");
  const membersMain = document.getElementById("workflow-edit-members");
  const nameAdv = document.getElementById("workflow-edit-name-adv");
  const descAdv = document.getElementById("workflow-edit-description-adv");
  const membersAdv = document.getElementById("workflow-edit-members-adv");
  if (nameAdv && nameMain) nameMain.value = nameAdv.value;
  if (descAdv && descMain) descMain.value = descAdv.value;
  if (membersAdv && membersMain) membersMain.value = membersAdv.value;
  const rowsMain = document.getElementById("wf-run-input-rows");
  const rowsAdv = document.getElementById("wf-run-input-rows-adv");
  if (rowsAdv && rowsMain) rowsMain.innerHTML = rowsAdv.innerHTML;
}

function syncWorkflowBuilderChrome(wf, steps) {
  const nameInput = document.getElementById("workflow-edit-name");
  const descInput = document.getElementById("workflow-edit-description");
  const membersSelect = document.getElementById("workflow-edit-members");
  const titleEl = document.getElementById("workflow-detail-name");
  const ledeEl = document.getElementById("workflow-detail-description");
  if (nameInput && document.activeElement !== nameInput) nameInput.value = wf.name || "";
  if (descInput && document.activeElement !== descInput) descInput.value = wf.description || "";
  if (membersSelect && document.activeElement !== membersSelect) {
    const selected = Array.isArray(wf.members) && wf.members[0] ? String(wf.members[0]) : "";
    const options = [
      `<option value="">Select a member…</option>`,
      ...(state.members || []).map(
        (m) =>
          `<option value="${escapeHtml(m.id)}" ${m.id === selected ? "selected" : ""}>${escapeHtml(m.name || m.id)}</option>`,
      ),
    ];
    if (selected && !(state.members || []).some((m) => m.id === selected)) {
      options.push(
        `<option value="${escapeHtml(selected)}" selected>${escapeHtml(selected)} (missing)</option>`,
      );
    }
    membersSelect.innerHTML = options.join("");
  }
  if (titleEl) titleEl.textContent = wf.name || wf.id;
  if (ledeEl) ledeEl.textContent = wf.description || "";
  const idEl = document.getElementById("workflow-detail-id");
  const idCopyBtn = document.getElementById("workflow-detail-id-copy");
  if (idEl) idEl.textContent = wf.id || "";
  if (idCopyBtn) {
    idCopyBtn.dataset.copyText = wf.id || "";
    idCopyBtn.dataset.copyLabel = "Workflow ID";
    idCopyBtn.disabled = !wf.id;
  }
  const runsEl = document.getElementById("workflow-detail-runs");
  if (runsEl) {
    const fromState = (state.workflows || []).find((w) => w.id === activeWorkflowId);
    const runs = Number(wf.execution_count ?? fromState?.execution_count) || 0;
    runsEl.textContent = `${runs} ${runs === 1 ? "run" : "runs"}`;
  }
  renderWorkflowApps(steps);
  populateRunInputRowsForWorkflow(wf);
  const whBox = document.getElementById("wf-webhook-box");
  const whUrlEl = document.getElementById("wf-webhook-url");
  if (whBox && whUrlEl) {
    const isCatalog = activeWorkflowScope === "catalog";
    const ownerEmp = (wf.members || [])[0] || activeMemberId || "";
    whBox.classList.toggle("hidden", isCatalog || !ownerEmp);
    if (!isCatalog && ownerEmp) {
      const baseWebhookUrl = `${location.origin}/api/webhooks/team/${encodeURIComponent(activeOrgId)}/members/${encodeURIComponent(ownerEmp)}/workflows/${encodeURIComponent(wf.id)}`;
      whUrlEl.textContent = baseWebhookUrl;
      syncWorkflowWebhookSections(document.getElementById("wf-webhook-integrations"), {
        workflow: wf,
        steps,
        orgId: activeOrgId,
      });
    }
  }
}

function scrollAdvancedStepIntoView(stepId) {
  if (!stepId || stepId === "__trigger__") return;
  requestAnimationFrame(() => {
    const el = document.querySelector(`[data-adv-step-id="${CSS.escape(String(stepId))}"]`);
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  });
}

function renderAdvancedTriggerModalBody(wf) {
  const membersOptions = [
    `<option value="">Select a member…</option>`,
    ...(state.members || []).map((m) => {
      const selectedMember =
        Array.isArray(wf.members) && wf.members[0] ? String(wf.members[0]) : "";
      return `<option value="${escapeHtml(m.id)}" ${
        m.id === selectedMember ? "selected" : ""
      }>${escapeHtml(m.name || m.id)}</option>`;
    }),
  ].join("");
  const ownerEmp = (wf.members || [])[0] || activeMemberId || "";
  const showWebhook = activeWorkflowScope !== "catalog" && ownerEmp;
  const webhookUrl = showWebhook
    ? `${location.origin}/api/webhooks/team/${encodeURIComponent(activeOrgId)}/members/${encodeURIComponent(ownerEmp)}/workflows/${encodeURIComponent(wf.id)}`
    : "";

  return `
    <label>Name<input id="workflow-edit-name-adv" data-wf-adv-chrome="name" value="${escapeHtml(wf.name || "")}" /></label>
    <label>Description<input id="workflow-edit-description-adv" data-wf-adv-chrome="description" value="${escapeHtml(wf.description || "")}" /></label>
    <label>Default member
      <select id="workflow-edit-members-adv" data-wf-adv-chrome="members" aria-label="Default member for AI steps">${membersOptions}</select>
    </label>
    <div class="wf-adv-run-inputs">
      <div class="wf-field-head">
        <span class="wf-field-label">Run inputs <span class="meta">{{input.*}}</span></span>
        <button type="button" class="ghost wf-add-input-btn" id="wf-add-input-row-adv">+ Add input</button>
      </div>
      <div id="wf-run-input-rows-adv" class="wf-run-input-rows">${document.getElementById("wf-run-input-rows")?.innerHTML || ""}</div>
    </div>
    ${
      showWebhook
        ? `<details class="wf-adv-webhook">
            <summary>Webhook</summary>
            <code class="wf-webhook-url">${escapeHtml(webhookUrl)}</code>
          </details>`
        : ""
    }`;
}

function renderAdvancedStepDetailsBody(step, index, steps) {
  const meta = stepTypeMeta(step.type);
  const test = workflowStepTestResults[step.id];
  const stepRunning = isWorkflowRunInFlight() || testingWorkflowStepIds.has(step.id);
  const fields =
    (meta.fields || [])
      .map((field) => renderStepField(step, field, steps.slice(0, index)))
      .join("") + renderOrphanStepFields(step, meta);

  return `
    <p class="wf-desc">${escapeHtml(meta.description || "")}</p>
    <label>Step name
      <input data-step-name="${escapeHtml(step.id)}" value="${escapeHtml(step.name || "")}" />
    </label>
    <label>Action
      <select data-step-type="${escapeHtml(step.id)}">
        ${workflowStepTypes
          .map(
            (t) =>
              `<option value="${escapeHtml(t.type)}" ${
                t.type === step.type ? "selected" : ""
              }>${escapeHtml(t.label)}</option>`,
          )
          .join("")}
      </select>
    </label>
    <div class="wf-field-grid">${fields}</div>
    <div class="wf-step-prev">
      <div class="wf-field-head">
        <span class="wf-field-label">Sample previous output <span class="meta">(optional)</span></span>
        <button type="button" class="ghost wf-add-input-btn" data-add-step-prev="${escapeHtml(step.id)}">+ Add field</button>
      </div>
      <div class="wf-run-input-rows" data-step-prev-rows="${escapeHtml(step.id)}">${renderStepPrevRowsHtml(step.id)}</div>
    </div>
    ${
      !stepRunning && (workflowStepRunHistory[step.id] || []).length
        ? `<div class="wf-step-run-bar">${renderStepRunHistorySelect(step.id)}</div>`
        : ""
    }
    ${renderWorkflowResult(test)}
    <div class="wf-node-foot">
      <button type="button" class="primary" data-test-step="${escapeHtml(step.id)}" ${
        stepRunning || isWorkflowRunInFlight() ? "disabled" : ""
      }>${
        isWorkflowRunInFlight()
          ? `<span class="wf-spinner" aria-hidden="true"></span> Running…`
          : testingWorkflowStepIds.has(step.id)
            ? `<span class="wf-spinner" aria-hidden="true"></span> Testing…`
            : "Test this step"
      }</button>
    </div>`;
}

function renderAdvancedStepOutputBody(step) {
  const isRunning = isWorkflowRunInFlight() || testingWorkflowStepIds.has(step.id);
  const test = workflowStepTestResults[step.id];
  const analytics = test?.analytics || test?.output?.analytics || null;
  const isAiStep = step.type === "ai.run" || Boolean(analytics);
  const logs = Array.isArray(test?.logs) ? test.logs : [];
  const tickets = Array.isArray(test?.output?.tickets) ? test.output.tickets : [];
  const linked = tickets.filter((t) => t && t.url);
  const ticketLinks = linked.length
    ? `<ul class="wf-ticket-links">${linked
        .map(
          (t) =>
            `<li><a href="${escapeHtml(t.url)}" target="_blank" rel="noopener">#${escapeHtml(String(t.id))}</a> ${escapeHtml(t.subject || "(no subject)")} <span class="meta">${escapeHtml(t.stage || "")}</span></li>`,
        )
        .join("")}</ul>`
    : "";
  const outputText = test?.output?.reply || test?.output?.text || "";
  const inspectorTab = getStepInspectorTab(step.id);
  const statusBadge = isRunning
    ? `<span class="wf-badge is-running"><span class="wf-spinner" aria-hidden="true"></span> Running…</span>`
    : test
      ? `<span class="wf-badge ${test.ok ? "is-ok" : "is-err"}">${test.ok ? "Passed" : "Failed"} · ${test.duration_ms}ms</span>`
      : `<span class="meta">No run yet</span>`;

  return `
    <div class="wf-adv-output" data-wf-inspector-for="${escapeHtml(step.id)}">
      <div class="wf-adv-output-status">
        ${statusBadge}
        ${analytics ? renderStepAnalyticsSummary(analytics) : ""}
        ${
          !isRunning && (workflowStepRunHistory[step.id] || []).length
            ? renderStepRunHistorySelect(step.id)
            : ""
        }
      </div>
      <div class="wf-inspector-tabs" role="tablist" aria-label="Output views">
        <button type="button" role="tab" class="wf-inspector-tab${inspectorTab === "logs" ? " is-active" : ""}" data-wf-inspector-tab="logs" data-wf-inspector-step="${escapeHtml(step.id)}" aria-selected="${inspectorTab === "logs" ? "true" : "false"}">Logs (${logs.length})</button>
        <button type="button" role="tab" class="wf-inspector-tab${inspectorTab === "preview" ? " is-active" : ""}" data-wf-inspector-tab="preview" data-wf-inspector-step="${escapeHtml(step.id)}" aria-selected="${inspectorTab === "preview" ? "true" : "false"}">Preview</button>
        <button type="button" role="tab" class="wf-inspector-tab${inspectorTab === "raw" ? " is-active" : ""}" data-wf-inspector-tab="raw" data-wf-inspector-step="${escapeHtml(step.id)}" aria-selected="${inspectorTab === "raw" ? "true" : "false"}">Raw</button>
        ${
          isAiStep
            ? `<button type="button" role="tab" class="wf-inspector-tab${inspectorTab === "analytics" ? " is-active" : ""}" data-wf-inspector-tab="analytics" data-wf-inspector-step="${escapeHtml(step.id)}" aria-selected="${inspectorTab === "analytics" ? "true" : "false"}">Analytics</button>`
            : ""
        }
      </div>
      <div class="wf-inspector-body">
        ${
          isRunning
            ? `<div class="wf-inspector-loading"><span class="wf-spinner" aria-hidden="true"></span> Running step… logs and output will appear here when complete.</div>`
            : test
              ? inspectorTab === "logs"
                ? `
                  ${test.error ? `<div class="wf-inspector-error">${escapeHtml(test.error)}</div>` : ""}
                  <section class="wf-inspector-section">
                    <pre>${escapeHtml(
                      logs.length
                        ? logs
                            .map(
                              (entry) =>
                                `[+${entry.elapsed_ms}ms] ${entry.level === "error" ? "ERROR " : ""}${entry.message}`,
                            )
                            .join("\n")
                        : "No logs recorded.",
                    )}</pre>
                  </section>
                `
                : inspectorTab === "analytics"
                  ? renderStepAnalyticsTab(analytics, test.duration_ms)
                  : renderStepOutputTab(test, {
                      outputText,
                      ticketLinks,
                      view: inspectorTab === "raw" ? "raw" : "preview",
                    })
              : `<p class="meta">Run this step from the Details tab to see output and logs here.</p>`
        }
      </div>
    </div>`;
}

function renderAdvancedSettingsModal(wf, steps) {
  if (!advancedSelectedStepId) return "";

  const tab = advancedModalTab === "output" ? "output" : "details";
  let title = "Settings";
  let subtitle = "";
  let iconHtml = "";
  let detailsBody = "";
  let outputBody = "";
  let showOutputTab = true;

  if (advancedSelectedStepId === "__trigger__") {
    title = "Trigger";
    subtitle = "Manual / Webhook · workflow settings";
    iconHtml = `<div class="wf-node-icon is-trigger">▶</div>`;
    detailsBody = renderAdvancedTriggerModalBody(wf);
    showOutputTab = false;
  } else {
    const index = steps.findIndex((s) => s.id === advancedSelectedStepId);
    const step = index >= 0 ? steps[index] : null;
    if (!step) return "";
    const meta = stepTypeMeta(step.type);
    const icon = workflowIconForType(step.type);
    title = step.name || meta.label;
    subtitle = `${meta.label} · {{steps.${index + 1}}}`;
    iconHtml = `<div class="wf-node-icon ${icon.cls}"${workflowIconStyleAttr(icon)}>${escapeHtml(icon.label)}</div>`;
    detailsBody = renderAdvancedStepDetailsBody(step, index, steps);
    outputBody = renderAdvancedStepOutputBody(step);
  }

  const activeTab = showOutputTab ? tab : "details";
  const test = advancedSelectedStepId !== "__trigger__" ? workflowStepTestResults[advancedSelectedStepId] : null;
  const logsCount = Array.isArray(test?.logs) ? test.logs.length : 0;
  const outputLabel = test ? `Output / logs (${logsCount})` : "Output / logs";

  return `
    <div class="wf-adv-modal-backdrop" id="wf-adv-modal-backdrop" data-wf-adv-modal>
      <div class="wf-adv-modal" role="dialog" aria-modal="true" aria-labelledby="wf-adv-modal-title">
        <header class="wf-adv-modal-head">
          <div class="wf-adv-modal-title-row">
            ${iconHtml}
            <div>
              <h3 id="wf-adv-modal-title">${escapeHtml(title)}</h3>
              <p class="meta">${escapeHtml(subtitle)}</p>
            </div>
          </div>
          <button type="button" class="ghost" data-wf-adv-close-inspector aria-label="Close">✕</button>
        </header>
        ${
          showOutputTab
            ? `<div class="wf-adv-modal-tabs" role="tablist" aria-label="Step modal sections">
                <button type="button" role="tab" class="wf-adv-modal-tab${activeTab === "details" ? " is-active" : ""}" data-wf-adv-modal-tab="details" aria-selected="${activeTab === "details" ? "true" : "false"}">Details</button>
                <button type="button" role="tab" class="wf-adv-modal-tab${activeTab === "output" ? " is-active" : ""}" data-wf-adv-modal-tab="output" aria-selected="${activeTab === "output" ? "true" : "false"}">${escapeHtml(outputLabel)}</button>
              </div>`
            : ""
        }
        <div class="wf-adv-modal-body" data-wf-adv-modal-panel="${escapeHtml(activeTab)}">
          ${activeTab === "output" ? outputBody : detailsBody}
        </div>
      </div>
    </div>`;
}

function renderAdvancedTriggerCard() {
  const selected = advancedSelectedStepId === "__trigger__";
  return `
    <div class="wf-adv-slot" data-adv-slot="__trigger__">
      <article class="wf-adv-node wf-adv-trigger${selected ? " is-selected" : ""}" data-adv-step-id="__trigger__" aria-label="Workflow trigger">
        <button type="button" class="wf-adv-node-hit" data-adv-select="__trigger__">
          <span class="wf-adv-trigger-label">Trigger</span>
          <strong>Manual / Webhook</strong>
          <span>Starts this workflow</span>
        </button>
        <p class="wf-adv-node-teaser">Name · member · inputs</p>
      </article>
    </div>`;
}

function renderAdvancedStepCard(step, index, steps) {
  const meta = stepTypeMeta(step.type);
  const icon = workflowIconForType(step.type);
  const test = workflowStepTestResults[step.id];
  const stepRunning = isWorkflowRunInFlight() || testingWorkflowStepIds.has(step.id);
  const stateCls = stepRunning
    ? " is-running"
    : test
      ? test.ok
        ? " is-ok"
        : " is-err"
      : "";
  const whenGate = String(step.config?.when ?? "").trim();
  const isExit = step.type === "workflow.exit";
  const conditionalCls = whenGate ? " is-conditional" : "";
  const exitCls = isExit ? " is-exit-node" : "";
  const selected = step.id === advancedSelectedStepId;
  const selectedCls = selected ? " is-selected" : "";

  return `
    <div class="wf-adv-slot" data-adv-slot="${escapeHtml(step.id)}">
      <article class="wf-adv-node${stateCls}${conditionalCls}${exitCls}${selectedCls}" data-adv-step-id="${escapeHtml(step.id)}">
        <button type="button" class="wf-adv-node-hit" data-adv-select="${escapeHtml(step.id)}"
          title="${escapeHtml(
            `${step.name || meta.label}${whenGate ? ` — only when: ${whenGate}` : ""}`,
          )}">
          <div class="wf-adv-node-top">
            <div class="wf-node-icon ${icon.cls}"${workflowIconStyleAttr(icon)}>${escapeHtml(icon.label)}</div>
            <div class="wf-adv-node-copy">
              <strong>${escapeHtml(step.name || meta.label)}</strong>
              <span>${escapeHtml(meta.label)}</span>
            </div>
          </div>
        </button>
        <div class="wf-adv-node-meta">
          <span class="wf-adv-step-index">{{steps.${index + 1}}}</span>
          ${isExit ? `<span class="wf-adv-exit-chip" title="Ends the run successfully when reached">EXIT</span>` : ""}
          ${whenGate ? `<span class="wf-adv-if-chip" title="${escapeHtml(whenGate)}">IF</span>` : ""}
        </div>
      </article>
    </div>`;
}

function renderWorkflowAdvanced(steps) {
  const box = document.getElementById("workflow-builder");
  if (!box) return;
  const wf = workflowBuilderDraft;

  if (
    advancedSelectedStepId &&
    advancedSelectedStepId !== "__trigger__" &&
    !steps.some((s) => s.id === advancedSelectedStepId)
  ) {
    advancedSelectedStepId = null;
  }
  if (advancedSelectedStepId && advancedSelectedStepId !== "__trigger__") {
    openStepInspectorIds.add(advancedSelectedStepId);
  }

  const chain = [renderAdvancedTriggerCard()];
  steps.forEach((step, index) => {
    const prevTest = index > 0 ? workflowStepTestResults[steps[index - 1].id] : null;
    const edgeCls =
      index === 0
        ? ""
        : !prevTest
          ? " is-pending"
          : prevTest.ok
            ? " is-ok"
            : " is-err";
    chain.push(`<div class="wf-adv-edge${edgeCls}" aria-hidden="true"></div>`);
    chain.push(renderAdvancedStepCard(step, index, steps));
  });

  const typeOptions = workflowStepTypes
    .map((t) => `<option value="${escapeHtml(t.type)}">${escapeHtml(t.label)}</option>`)
    .join("");

  box.innerHTML = `
    <div class="wf-advanced">
      <div class="wf-advanced-toolbar">
        <p class="wf-advanced-hint">Click a step to edit in a modal. Scroll the list to move through the workflow.</p>
      </div>
      <div class="wf-advanced-viewport" id="wf-advanced-viewport">
        <div class="wf-advanced-canvas" id="wf-advanced-canvas">
          ${chain.join("")}
          <div class="wf-adv-edge" aria-hidden="true"></div>
          <div class="wf-adv-add">
            <select id="add-step-type" aria-label="Action">${typeOptions}</select>
            <button type="button" class="primary" id="add-workflow-step">+ Add</button>
          </div>
        </div>
      </div>
      ${renderAdvancedSettingsModal(wf, steps)}
    </div>`;

  syncAdvancedChromeMirrors();
  bindAdvancedModalInteractions();
}

function closeAdvancedModal() {
  if (advancedSelectedStepId && advancedSelectedStepId !== "__trigger__") {
    closeStepInspector(advancedSelectedStepId);
  }
  advancedSelectedStepId = null;
  advancedModalTab = "details";
  if (advancedModalEscHandler) {
    window.removeEventListener("keydown", advancedModalEscHandler);
    advancedModalEscHandler = null;
  }
  renderWorkflowBuilder();
}

function bindAdvancedModalInteractions() {
  if (advancedModalEscHandler) {
    window.removeEventListener("keydown", advancedModalEscHandler);
    advancedModalEscHandler = null;
  }

  const backdrop = document.getElementById("wf-adv-modal-backdrop");
  if (!backdrop) return;
  if (backdrop.dataset.bound === "1") return;
  backdrop.dataset.bound = "1";

  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) closeAdvancedModal();
  });

  advancedModalEscHandler = (event) => {
    if (event.key !== "Escape") return;
    if (!document.getElementById("wf-adv-modal-backdrop")) return;
    closeAdvancedModal();
  };
  window.addEventListener("keydown", advancedModalEscHandler);
}

function renderWorkflowStudio(steps) {
  const box = document.getElementById("workflow-builder");
  if (!box) return;
  const typeOptions = workflowStepTypes
    .map((t) => `<option value="${escapeHtml(t.type)}">${escapeHtml(t.label)}</option>`)
    .join("");

  const nodes = steps.length
    ? steps
        .map((step, index) => {
          const meta = stepTypeMeta(step.type);
          const icon = workflowIconForType(step.type);
          const test = workflowStepTestResults[step.id];
          const stepRunning =
            isWorkflowRunInFlight() || testingWorkflowStepIds.has(step.id);
          const stateCls = stepRunning
            ? " is-running"
            : test
              ? test.ok
                ? " is-ok"
                : " is-err"
              : "";
          const fields =
            (meta.fields || [])
              .map((field) => renderStepField(step, field, steps.slice(0, index)))
              .join("") + renderOrphanStepFields(step, meta);
          const whenGate = String(step.config?.when ?? "").trim();
          const isExit = step.type === "workflow.exit";
          const exitBadge = isExit
            ? `<span class="badge wf-exit-badge" title="Ends the run successfully when reached">Exit</span>`
            : "";
          const conditionalBadge = whenGate
            ? `<span class="badge wf-conditional-badge" title="Only runs when: ${escapeHtml(whenGate)}">Conditional</span>`
            : "";
          const prevTest = index > 0 ? workflowStepTestResults[steps[index - 1].id] : null;
          const connectorCls = !prevTest
            ? " is-pending"
            : prevTest.ok
              ? " is-ok"
              : " is-err";
          const connector =
            index > 0
              ? `<div class="wf-connector${connectorCls}" aria-hidden="true"></div>`
              : "";
          const isInspectorOpen = isStepInspectorOpen(step.id);
          const inspectorPanel = isInspectorOpen
            ? `<div class="wf-h-connector" aria-hidden="true"></div>${renderStepInspectorPanel(step)}`
            : "";
          return `
          <div class="wf-step-row${isInspectorOpen ? " has-inspector" : ""}">
            <div class="wf-step-rail">
              ${connector}
              <article class="wf-node${stateCls}" data-step-id="${escapeHtml(step.id)}">
              <header class="wf-node-head">
                <div class="wf-node-icon ${icon.cls}"${workflowIconStyleAttr(icon)}>${escapeHtml(icon.label)}</div>
                <div class="wf-node-title">
                  <strong>${index + 1}. ${escapeHtml(step.name || meta.label)}</strong>
                  <span>${escapeHtml(meta.label)}</span>
                  ${exitBadge}
                  ${conditionalBadge}
                  <code class="wf-step-ref" title="Use this in later steps">{{steps.${index + 1}}}</code>
                </div>
                <div class="wf-node-actions">
                  <button type="button" class="wf-toggle-panel-btn${isInspectorOpen ? " is-open" : ""}" title="Toggle logs &amp; output panel" data-toggle-wf-inspector="${escapeHtml(step.id)}">${
                    isInspectorOpen ? "Hide logs" : "Logs"
                  }</button>
                  <button type="button" class="wf-icon-btn" title="Move up" data-move-step-up="${escapeHtml(step.id)}" ${
                    index === 0 ? "disabled" : ""
                  }>↑</button>
                  <button type="button" class="wf-icon-btn" title="Move down" data-move-step-down="${escapeHtml(step.id)}" ${
                    index === steps.length - 1 ? "disabled" : ""
                  }>↓</button>
                  <button type="button" class="wf-icon-btn" title="Remove step" data-remove-step="${escapeHtml(step.id)}">✕</button>
                </div>
              </header>
              <div class="wf-node-body">
                <p class="wf-desc">${escapeHtml(meta.description || "")}</p>
                <label>Step name
                  <input data-step-name="${escapeHtml(step.id)}" value="${escapeHtml(step.name || "")}" />
                </label>
                <label>Action
                  <select data-step-type="${escapeHtml(step.id)}">
                    ${workflowStepTypes
                      .map(
                        (t) =>
                          `<option value="${escapeHtml(t.type)}" ${t.type === step.type ? "selected" : ""}>${escapeHtml(t.label)}</option>`,
                      )
                      .join("")}
                  </select>
                </label>
                <div class="wf-field-grid">${fields}</div>
                <div class="wf-step-prev">
                  <div class="wf-field-head">
                    <span class="wf-field-label">Sample previous output <span class="meta">(optional, for Test this step)</span></span>
                    <button type="button" class="ghost wf-add-input-btn" data-add-step-prev="${escapeHtml(step.id)}">+ Add field</button>
                  </div>
                  <div class="wf-run-input-rows" data-step-prev-rows="${escapeHtml(step.id)}">${renderStepPrevRowsHtml(step.id)}</div>
                </div>
                ${
                  !stepRunning && (workflowStepRunHistory[step.id] || []).length
                    ? `<div class="wf-step-run-bar">${renderStepRunHistorySelect(step.id)}</div>`
                    : ""
                }
                ${renderWorkflowResult(test)}
                <div class="wf-node-foot">
                  <button type="button" class="primary" data-test-step="${escapeHtml(step.id)}" ${
                    stepRunning || isWorkflowRunInFlight() ? "disabled" : ""
                  }>${
                    isWorkflowRunInFlight()
                      ? `<span class="wf-spinner" aria-hidden="true"></span> Running…`
                      : testingWorkflowStepIds.has(step.id)
                        ? `<span class="wf-spinner" aria-hidden="true"></span> Testing…`
                        : "Test this step"
                  }</button>
                </div>
              </div>
            </article>
            </div>
            ${inspectorPanel}
          </div>`;
        })
        .join("")
    : `<div class="wf-empty">No steps yet. Add the first action below.</div>`;

  box.innerHTML = `
    <p class="wf-hint">Data flows down the chain. Reference earlier steps by number: <code>{{steps.1.output.text}}</code>, <code>{{steps.2.output.count}}</code>. <code>{{previous.text}}</code> is the step above. Inputs use <code>{{input.key}}</code>.</p>
    <div class="wf-canvas">
      <div class="wf-canvas-flow">
        ${nodes}
        <div class="wf-step-tail">
          ${steps.length ? `<div class="wf-connector" aria-hidden="true"></div>` : ""}
          <div class="wf-add-bar">
            <select id="add-step-type" aria-label="Action">${typeOptions}</select>
            <button type="button" class="primary" id="add-workflow-step">+ Add step</button>
          </div>
        </div>
      </div>
    </div>`;
}

function renderWorkflowBuilder() {
  const box = document.getElementById("workflow-builder");
  if (!box) return;
  syncWorkflowViewToggle();
  if (!activeWorkflowId || !workflowBuilderDraft) {
    box.innerHTML = `<div class="wf-empty">Select a workflow to edit its steps.</div>`;
    return;
  }
  const wf = workflowBuilderDraft;
  const steps = Array.isArray(wf.steps) ? wf.steps : [];
  syncWorkflowBuilderChrome(wf, steps);

  if (workflowViewMode === "advanced") {
    renderWorkflowAdvanced(steps);
    if (advancedSelectedStepId) scrollAdvancedStepIntoView(advancedSelectedStepId);
  } else {
    renderWorkflowStudio(steps);
  }
  renderWorkflowExecutionPanel();
  syncWorkflowRunControls();
}

/** Live execution bag: same shape templates resolve against while building. */
function buildWorkflowExecutionSnapshot() {
  const steps = workflowBuilderDraft?.steps || [];
  const parsed = typeof readRunInput === "function" ? readRunInput() : { input: {} };
  const input = parsed?.error ? {} : parsed?.input || {};
  const stepsBag = {};
  let previous = null;
  let completed = 0;
  let failed = 0;
  let skipped = 0;
  let running = 0;

  const allStepsRunning = isWorkflowRunInFlight();

  steps.forEach((step, index) => {
    const n = String(index + 1);
    const isRunning = allStepsRunning || testingWorkflowStepIds.has(step.id);
    const result = allStepsRunning ? null : workflowStepTestResults[step.id];
    if (isRunning) {
      running += 1;
      stepsBag[n] = {
        name: step.name || `Step ${n}`,
        type: step.type,
        status: "running",
      };
      return;
    }
    if (!result) {
      stepsBag[n] = {
        name: step.name || `Step ${n}`,
        type: step.type,
        status: "pending",
      };
      return;
    }
    const wasSkipped = Boolean(result.output?.skipped);
    if (wasSkipped) skipped += 1;
    else if (result.ok) completed += 1;
    else failed += 1;
    const entry = {
      name: step.name || `Step ${n}`,
      type: step.type,
      status: wasSkipped ? "skipped" : result.ok ? "ok" : "failed",
      ok: result.ok,
      duration_ms: result.duration_ms,
      output: result.output ?? null,
      ...(result.error ? { error: result.error } : {}),
    };
    stepsBag[n] = entry;
    previous = result.output ?? null;
  });

  const snapshot = {
    workflow_id: activeWorkflowId,
    input,
    steps: stepsBag,
    previous,
    progress: {
      total: steps.length,
      completed,
      skipped,
      failed,
      running,
      pending: steps.length - completed - skipped - failed - running,
    },
  };
  if (allStepsRunning) {
    snapshot.status = "running";
    snapshot.hint = "Run all steps in progress — waiting for the server to finish.";
  }
  return snapshot;
}

function renderWorkflowExecutionPanel() {
  const pre = document.getElementById("wf-exec-json");
  if (!pre) return;
  const code = pre.querySelector("code") || pre;
  if (!activeWorkflowId || !workflowBuilderDraft) {
    code.textContent = "Open a workflow to inspect execution JSON.";
    return;
  }
  const snapshot = buildWorkflowExecutionSnapshot();
  const hasAny =
    snapshot.progress.completed > 0 ||
    snapshot.progress.failed > 0 ||
    snapshot.progress.skipped > 0 ||
    snapshot.progress.running > 0 ||
    snapshot.status === "running";
  if (!hasAny && !(workflowBuilderDraft.steps || []).length) {
    code.textContent = "Add steps, then Test this step — results accumulate here.";
    return;
  }
  if (!hasAny) {
    code.textContent = JSON.stringify(
      {
        hint: "Test steps in order. This panel shows the full JSON bag templates can reference.",
        ...snapshot,
      },
      null,
      2,
    );
    return;
  }
  code.textContent = JSON.stringify(snapshot, null, 2);
  // Keep the latest step in view while building.
  pre.scrollTop = pre.scrollHeight;
}

async function ensureWorkflowStepTypes(force = false) {
  if (!force && workflowStepTypes.length) return workflowStepTypes;
  const payload = await api("/api/workflow-step-types");
  workflowStepTypes = payload.types || [];
  return workflowStepTypes;
}

function workflowAiProviders() {
  const usable = usableOrgProviders();
  if (usable.length) return usable;
  const enabled = new Set(state.enabledProviders || []);
  return (state.providers || []).filter((p) => !enabled.size || enabled.has(p.id));
}

async function ensureWorkflowAiModels(provider, force = false) {
  const key = provider || "cursor";
  if (!force && Array.isArray(workflowAiModelsByProvider[key])) {
    return workflowAiModelsByProvider[key];
  }
  try {
    const data = await api(`/api/models?provider=${encodeURIComponent(key)}`);
    workflowAiModelsByProvider[key] = data.models || [];
    if (data.providers?.length) state.providers = data.providers;
  } catch {
    const fallback = defaultModelForProvider(key);
    workflowAiModelsByProvider[key] = fallback ? [{ id: fallback, label: fallback, provider: key }] : [];
  }
  return workflowAiModelsByProvider[key];
}

/** ai.run default when step member_id is blank: executing member, else workflow's default member. */
function workflowDefaultMemberId() {
  if (activeMemberId) return activeMemberId;
  return (workflowBuilderDraft?.members || [])[0] || "";
}

function memberDefaultProviderForWorkflow() {
  const memberId = workflowDefaultMemberId();
  const member = (state.members || []).find((m) => m.id === memberId);
  return member?.provider || teamSettingsSnapshot?.default_provider || "cursor";
}

function memberDefaultModelForWorkflow() {
  const memberId = workflowDefaultMemberId();
  const member = (state.members || []).find((m) => m.id === memberId);
  return member?.model || "";
}

const workflowOptionSources = Object.create(null);
const workflowAiModelsByProvider = Object.create(null);

async function ensureWorkflowOptionSource(source, force = false) {
  if (!source?.endpoint) return [];
  const key = source.endpoint;
  if (workflowOptionSources[key] && !force) return workflowOptionSources[key].items;
  try {
    const payload = await api(source.endpoint);
    const items = Array.isArray(payload?.[source.itemsKey]) ? payload[source.itemsKey] : [];
    workflowOptionSources[key] = { items, error: payload?.error || null };
  } catch (err) {
    workflowOptionSources[key] = { items: [], error: err.message };
  }
  return workflowOptionSources[key].items;
}

async function ensureWorkflowOptionsForFields(fields) {
  const sources = (fields || []).filter((f) => f?.optionsSource?.endpoint).map((f) => f.optionsSource);
  const seen = new Set();
  const tasks = [];
  for (const src of sources) {
    if (seen.has(src.endpoint)) continue;
    seen.add(src.endpoint);
    tasks.push(ensureWorkflowOptionSource(src, Boolean(src.refreshable)));
  }
  if (tasks.length) await Promise.all(tasks);
}

function fieldOptionsFor(field, step = null) {
  if (Array.isArray(field.options)) {
    return field.options
      .filter((opt) => opt && typeof opt.value === "string")
      .map((opt) => ({
        value: opt.value,
        label: opt.label || opt.value,
      }));
  }
  if (field.optionsSource?.endpoint) {
    return workflowOptionSources[field.optionsSource.endpoint]?.items || [];
  }
  if (field.options === "team-members") {
    return (state.members || []).map((m) => ({
      value: m.id,
      label: m.name || m.id,
    }));
  }
  if (field.options === "ai-providers") {
    return workflowAiProviders().map((p) => ({
      value: p.id,
      label: p.label || p.id,
    }));
  }
  if (field.options === "ai-models") {
    const provider =
      String(step?.config?.provider || "").trim() || memberDefaultProviderForWorkflow();
    const models = workflowAiModelsByProvider[provider] || [];
    return models.map((m) => ({
      value: m.id,
      label: m.label || m.id,
    }));
  }
  return null;
}

function fieldEmptyOptionLabel(field) {
  if (Array.isArray(field.options)) {
    if (field.defaultValue) {
      const def = field.options.find((opt) => opt && opt.value === field.defaultValue);
      return def ? `Default (${def.label || def.value})` : "Default";
    }
    return field.required ? "Select…" : "Any / unset";
  }
  if (field.optionsSource?.emptyLabel) return field.optionsSource.emptyLabel;
  return "Select…";
}

const workflowStepPrevRows = {};

function renderStepPrevRowsHtml(stepId) {
  const rows = workflowStepPrevRows[stepId] || [];
  return rows
    .map(
      (r, idx) => `<div class="wf-run-input-row" data-prev-row-idx="${idx}">
        <input type="text" class="wf-input-key" data-prev-key="${escapeHtml(stepId)}" placeholder="Field (e.g. text)" value="${escapeHtml(r.key || "")}" />
        <input type="text" class="wf-input-val" data-prev-val="${escapeHtml(stepId)}" placeholder="Sample value" value="${escapeHtml(r.value || "")}" />
        <button type="button" class="wf-icon-btn" data-remove-step-prev="${escapeHtml(stepId)}" title="Remove field">✕</button>
      </div>`,
    )
    .join("");
}

function readStepPrevObject(stepId) {
  const box = document.querySelector(`[data-step-prev-rows="${stepId}"]`);
  if (!box) return null;
  const rows = [];
  const obj = {};
  for (const row of box.querySelectorAll(".wf-run-input-row")) {
    const key = String(row.querySelector(".wf-input-key")?.value || "").trim();
    const value = String(row.querySelector(".wf-input-val")?.value ?? "");
    rows.push({ key, value });
    if (key) obj[key] = value;
  }
  workflowStepPrevRows[stepId] = rows;
  return Object.keys(obj).length ? obj : null;
}

/** Collect {{input.key}} names from workflow inputs and steps. */
function detectWorkflowInputKeys(wf) {
  const keys = [];
  const add = (k) => {
    const clean = String(k || "").trim();
    if (clean && !keys.includes(clean)) keys.push(clean);
  };
  for (const inp of wf?.inputs || []) add(inp?.key);
  const pattern = /\{\{\s*input\.([A-Za-z0-9_]+)/g;
  for (const step of wf?.steps || []) {
    for (const val of Object.values(step?.config || {})) {
      const text = String(val ?? "");
      pattern.lastIndex = 0;
      let m;
      while ((m = pattern.exec(text)) !== null) add(m[1]);
    }
  }
  return keys;
}

function renderRunInputRow(key = "", value = "") {
  const row = document.createElement("div");
  row.className = "wf-run-input-row";
  row.innerHTML = `
    <input type="text" class="wf-input-key" placeholder="Key (e.g. ticket_id)" value="${escapeHtml(key)}" />
    <input type="text" class="wf-input-val" placeholder="Value (e.g. 27460501123)" value="${escapeHtml(value)}" />
    <button type="button" class="wf-icon-btn" data-remove-input-row title="Remove input">✕</button>
  `;
  return row;
}

function syncRunInputJsonFromRows() {
  const rowsBox = document.getElementById("wf-run-input-rows");
  const hidden = document.getElementById("workflow-test-input");
  if (!rowsBox || !hidden) return;
  const obj = {};
  for (const row of rowsBox.querySelectorAll(".wf-run-input-row")) {
    const k = String(row.querySelector(".wf-input-key")?.value || "").trim();
    const v = String(row.querySelector(".wf-input-val")?.value ?? "");
    if (k) obj[k] = v;
  }
  hidden.value = Object.keys(obj).length ? JSON.stringify(obj) : "";
}

function populateRunInputRowsForWorkflow(wf) {
  const rowsBox = document.getElementById("wf-run-input-rows");
  if (!rowsBox) return;
  const existing = {};
  for (const row of rowsBox.querySelectorAll(".wf-run-input-row")) {
    const k = String(row.querySelector(".wf-input-key")?.value || "").trim();
    const v = String(row.querySelector(".wf-input-val")?.value ?? "");
    if (k) existing[k] = v;
  }
  const keys = detectWorkflowInputKeys(wf);
  rowsBox.innerHTML = "";
  const allKeys = [...new Set([...keys, ...Object.keys(existing)])];
  if (allKeys.length) {
    for (const k of allKeys) {
      rowsBox.appendChild(renderRunInputRow(k, existing[k] ?? ""));
    }
  } else {
    rowsBox.appendChild(renderRunInputRow("", ""));
  }
  syncRunInputJsonFromRows();
}

/** Parse the run-input box; returns { input } or { error }. */
function readRunInput() {
  const inputEl = document.getElementById("workflow-test-input");
  const raw = inputEl ? String(inputEl.value || "").trim() : "";
  if (!raw) return { input: {} };
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { input: {}, error: "Run input must be a JSON object" };
    }
    return { input: parsed };
  } catch {
    return { input: {}, error: "Run input must be valid JSON" };
  }
}

function stepOutputChips(prevSteps) {
  if (!prevSteps.length) return [];
  const chips = [{ label: "{{previous.text}}", token: "{{previous.text}}" }];
  prevSteps.forEach((prev, idx) => {
    const stepNum = idx + 1;
    const meta = stepTypeMeta(prev.type);
    const presets = Array.isArray(meta.outputs) && meta.outputs.length
      ? meta.outputs
      : [{ key: "text", label: "Output" }];
    const stepName = prev.name || stepTypeMeta(prev.type).label;
    const seen = new Set();
    for (const p of presets) {
      seen.add(p.key);
      const token = `{{steps.${stepNum}.output.${p.key}}}`;
      chips.push({
        label: `${token}`,
        token,
        hint: `Step ${stepNum} · ${stepName} · ${p.label}`,
      });
    }
    const testOut = workflowStepTestResults[prev.id]?.output;
    if (testOut && typeof testOut === "object" && !Array.isArray(testOut)) {
      for (const k of Object.keys(testOut)) {
        if (seen.has(k)) continue;
        const token = `{{steps.${stepNum}.output.${k}}}`;
        chips.push({
          label: token,
          token,
          hint: `Step ${stepNum} · ${stepName} · ${k}`,
        });
      }
    }
  });
  return chips;
}

function insertTextAtCursor(el, text) {
  if (!el) return;
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  el.value = el.value.slice(0, start) + text + el.value.slice(end);
  const pos = start + text.length;
  el.focus();
  el.setSelectionRange(pos, pos);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function renderStepField(step, field, prevSteps = []) {
  const current = String(step.config?.[field.key] ?? "");
  const label = escapeHtml(field.label);
  const attrs = `data-step-config="${escapeHtml(step.id)}" data-config-key="${escapeHtml(field.key)}"`;
  const cls = `wf-field${
    field.key === "prompt" || field.key === "value" || field.key === "body" || field.key === "text"
      ? " wf-field-full"
      : ""
  }`;
  if (field.options === "team-members") {
    const options = fieldOptionsFor(field, step) || [];
    const defaultId = workflowDefaultMemberId();
    const defaultMember = (state.members || []).find((m) => m.id === defaultId);
    const emptyLabel = defaultMember
      ? `Workflow default (${defaultMember.name || defaultMember.id})`
      : "Workflow default member";
    const hasCurrent = current !== "" && options.some((opt) => opt.value === current);
    const customCurrent =
      current !== "" && !hasCurrent
        ? [`<option value="${escapeHtml(current)}" selected>${escapeHtml(current)}</option>`]
        : [];
    return `<label class="${cls}">${label}
      <select ${attrs}>
        <option value="" ${current === "" ? "selected" : ""}>${escapeHtml(emptyLabel)}</option>
        ${customCurrent.join("")}
        ${options
          .map(
            (opt) =>
              `<option value="${escapeHtml(opt.value)}" ${opt.value === current ? "selected" : ""}>${escapeHtml(opt.label)}</option>`,
          )
          .join("")}
      </select>
      <span class="meta">Override only for this step.</span>
    </label>`;
  }
  // Only show provider/model pickers when there is a real choice (or an override already set).
  if (field.options === "ai-providers") {
    const options = fieldOptionsFor(field, step) || [];
    if (options.length <= 1 && !current) return "";
    const memberDefault = memberDefaultProviderForWorkflow();
    const emptyLabel = `Member default (${memberDefault})`;
    const hasCurrent = current !== "" && options.some((opt) => opt.value === current);
    const customCurrent =
      current !== "" && !hasCurrent
        ? [`<option value="${escapeHtml(current)}" selected>${escapeHtml(current)}</option>`]
        : [];
    return `<label class="${cls}">${label}
      <select ${attrs}>
        <option value="" ${current === "" ? "selected" : ""}>${escapeHtml(emptyLabel)}</option>
        ${customCurrent.join("")}
        ${options
          .map(
            (opt) =>
              `<option value="${escapeHtml(opt.value)}" ${opt.value === current ? "selected" : ""}>${escapeHtml(opt.label)}</option>`,
          )
          .join("")}
      </select>
      <span class="meta">Override only for this step.</span>
    </label>`;
  }
  if (field.options === "ai-models") {
    const options = fieldOptionsFor(field, step) || [];
    if (options.length <= 1 && !current) return "";
    const memberDefault = memberDefaultModelForWorkflow() || "member default";
    const emptyLabel = `Member default (${memberDefault})`;
    const hasCurrent = current !== "" && options.some((opt) => opt.value === current);
    const customCurrent =
      current !== "" && !hasCurrent
        ? [`<option value="${escapeHtml(current)}" selected>${escapeHtml(current)}</option>`]
        : [];
    return `<label class="${cls}">${label}
      <select ${attrs}>
        <option value="" ${current === "" ? "selected" : ""}>${escapeHtml(emptyLabel)}</option>
        ${customCurrent.join("")}
        ${options
          .map(
            (opt) =>
              `<option value="${escapeHtml(opt.value)}" ${opt.value === current ? "selected" : ""}>${escapeHtml(opt.label)}</option>`,
          )
          .join("")}
      </select>
      <span class="meta">Override only for this step.</span>
    </label>`;
  }
  const options = fieldOptionsFor(field, step);
  if (options) {
    const isStatic = Array.isArray(field.options);
    const emptyLabel = fieldEmptyOptionLabel(field);
    const selectedValue =
      current !== "" ? current : field.defaultValue && isStatic ? String(field.defaultValue) : "";
    const hasCurrent = selectedValue !== "" && options.some((opt) => opt.value === selectedValue);
    const customCurrent =
      selectedValue !== "" && !hasCurrent
        ? [`<option value="${escapeHtml(selectedValue)}" selected>${escapeHtml(selectedValue)}</option>`]
        : [];
    const optionHtml = [
      `<option value="" ${selectedValue === "" ? "selected" : ""}>${escapeHtml(emptyLabel)}</option>`,
      ...customCurrent,
      ...options.map((opt) => {
        const selected = opt.value === selectedValue ? "selected" : "";
        const pipeline = opt.pipeline ? ` · ${opt.pipeline}` : "";
        return `<option value="${escapeHtml(opt.value)}" ${selected}>${escapeHtml(opt.label)}${escapeHtml(pipeline)}</option>`;
      }),
    ].join("");
    const loadErr = !isStatic && field.optionsSource?.endpoint
      ? workflowOptionSources[field.optionsSource.endpoint]?.error || null
      : null;
    const hint =
      !isStatic && !options.length && loadErr
        ? `<span class="meta">Could not load options: ${escapeHtml(loadErr)}</span>`
        : "";
    return `<label class="${cls}">${label}
      <select ${attrs}>${optionHtml}</select>
      ${hint}
    </label>`;
  }
  if (field.key === "prompt" || field.key === "value" || field.key === "body" || field.key === "text") {
    const rows = field.key === "prompt" ? 5 : 3;
    const chips = stepOutputChips(prevSteps);
    const presetBtn = chips.length
      ? `<button type="button" class="wf-var-toggle" data-toggle-presets aria-expanded="false">Presets</button>`
      : "";
    const presetPanel = chips.length
      ? `<div class="wf-var-panel hidden">
          <span class="wf-var-label">Insert a reference — steps are numbered top to bottom (<code>{{steps.1…}}</code>, <code>{{steps.2…}}</code>):</span>
          <div class="wf-var-bar">
            ${chips
              .map(
                (c) =>
                  `<button type="button" class="wf-var-chip" draggable="true" title="${escapeHtml(c.hint || c.token)}" data-insert-token="${escapeHtml(c.token)}" data-target-step="${escapeHtml(step.id)}" data-target-key="${escapeHtml(field.key)}"><code>${escapeHtml(c.label)}</code></button>`,
              )
              .join("")}
          </div>
        </div>`
      : "";
    return `<div class="${cls}">
      <div class="wf-field-head">
        <span class="wf-field-label">${label}</span>
        ${presetBtn}
      </div>
      ${presetPanel}
      <textarea ${attrs} rows="${rows}" placeholder="${escapeHtml(field.placeholder || "")}">${escapeHtml(current)}</textarea>
    </div>`;
  }
  const whenHint =
    field.key === "when"
      ? `<span class="meta">Skip this step unless the value is <code>true</code>, <code>yes</code>, or <code>1</code>. Leave blank to always run.</span>`
      : "";
  return `<label class="${cls}">${label}
    <input ${attrs} value="${escapeHtml(current)}" placeholder="${escapeHtml(field.placeholder || "")}" />
    ${whenHint}
  </label>`;
}

/** Config keys present on a step but missing from the step-type field catalog — still editable in UI. */
function renderOrphanStepFields(step, meta) {
  const known = new Set((meta.fields || []).map((f) => f.key));
  const config = step.config && typeof step.config === "object" ? step.config : {};
  const orphans = Object.keys(config).filter((key) => !known.has(key));
  if (!orphans.length) return "";
  return orphans
    .map((key) => {
      const current = String(config[key] ?? "");
      const attrs = `data-step-config="${escapeHtml(step.id)}" data-config-key="${escapeHtml(key)}"`;
      return `<label class="wf-field wf-field-orphan">
        <span class="wf-field-label">${escapeHtml(key)} <span class="badge">extra</span></span>
        <input ${attrs} value="${escapeHtml(current)}" />
        <span class="meta">Stored on this step but not in the standard field list — edit or clear here.</span>
      </label>`;
    })
    .join("");
}

async function showWorkflow(workflowId, scope = "org") {
  activeWorkflowScope = scope;
  if (scope !== "catalog") {
    await ensureWorkflowStepTypes(true);
  }
  const base = scope === "catalog" ? "/api/catalog/workflows" : "/api/workflows";
  const payload = await api(`${base}/${encodeURIComponent(workflowId)}`);
  // App chips in the header resolve their display names from the catalog.
  await loadCatalogSkills();
  if (scope === "org") {
    const allFields = (payload.workflow.steps || []).flatMap((s) => stepTypeMeta(s.type)?.fields || []);
    await ensureWorkflowOptionsForFields(allFields);
  }
  if (scope === "org" && (payload.workflow.steps || []).some((s) => s.type === "ai.run")) {
    const memberId = (payload.workflow.members || [])[0] || "";
    const member = (state.members || []).find((m) => m.id === memberId);
    const fallbackProvider =
      member?.provider || teamSettingsSnapshot?.default_provider || "cursor";
    const providers = new Set(
      (payload.workflow.steps || [])
        .filter((s) => s.type === "ai.run")
        .map((s) => String(s.config?.provider || "").trim() || fallbackProvider),
    );
    await Promise.all([...providers].map((provider) => ensureWorkflowAiModels(provider)));
  }
  activeWorkflowId = workflowId;
  workflowBuilderDraft = {
    ...payload.workflow,
    steps: Array.isArray(payload.workflow.steps)
      ? payload.workflow.steps.map((s) => ({
          ...s,
          config: { ...(s.config || {}) },
        }))
      : [],
  };
  loadWorkflowStepRunHistory(workflowId);
  if (payload.step_types?.length) workflowStepTypes = payload.step_types;
  hideAllViews();
  workflowView.classList.remove("hidden");
  setChromeMode(scope === "catalog" ? "admin" : "org");
  document.getElementById("workflow-page-run")?.classList.toggle("hidden", scope === "catalog");
  stopMemberLogsPolling();
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  document.title = `${payload.workflow.name || workflowId} · Workflow`;
  renderWorkflowBuilder();
}

function catalogWorkflowTemplateApps(workflow) {
  const apps = new Set();
  if (workflow?.app) apps.add(String(workflow.app).toLowerCase());
  for (const step of Array.isArray(workflow?.steps) ? workflow.steps : []) {
    const type = String(step?.type || "");
    if (!type.includes(".")) continue;
    const prefix = type.split(".")[0].toLowerCase();
    if (!prefix || prefix === "ai" || prefix === "app" || prefix === "workflow") continue;
    apps.add(prefix);
  }
  return [...apps].sort();
}

function catalogWorkflowAppLabel(appId) {
  const app = (catalogState.apps || []).find((item) => item.id === appId);
  if (app) return skillDisplayName(app);
  return appId;
}

function catalogWorkflowMatchesTemplateFilters(workflow) {
  const appFilter = workflowTemplateFilters.app;
  const apps = catalogWorkflowTemplateApps(workflow);
  if (appFilter === "__shared__") {
    if (workflow.app) return false;
  } else if (appFilter && !apps.includes(appFilter)) {
    return false;
  }
  const q = workflowTemplateFilters.search.trim().toLowerCase();
  if (!q) return true;
  const hay = [
    workflow.id,
    workflow.name,
    workflow.description,
    workflow.app,
    ...apps,
    ...apps.map((id) => catalogWorkflowAppLabel(id)),
  ]
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

function syncWorkflowTemplateToolbar(templates) {
  const search = document.getElementById("workflow-template-search");
  const appSelect = document.getElementById("workflow-template-app");
  if (search) search.value = workflowTemplateFilters.search;
  if (!appSelect) return;
  const appIds = new Set();
  let hasShared = false;
  for (const workflow of templates) {
    if (!workflow.app) hasShared = true;
    for (const id of catalogWorkflowTemplateApps(workflow)) appIds.add(id);
  }
  const current = workflowTemplateFilters.app;
  const options = [`<option value="">All apps</option>`];
  for (const id of [...appIds].sort((a, b) => catalogWorkflowAppLabel(a).localeCompare(catalogWorkflowAppLabel(b)))) {
    options.push(
      `<option value="${escapeHtml(id)}"${id === current ? " selected" : ""}>${escapeHtml(catalogWorkflowAppLabel(id))}</option>`,
    );
  }
  if (hasShared) {
    options.push(
      `<option value="__shared__"${current === "__shared__" ? " selected" : ""}>Shared workflows</option>`,
    );
  }
  appSelect.innerHTML = options.join("");
  if (current && ![...appSelect.options].some((opt) => opt.value === current)) {
    workflowTemplateFilters.app = "";
    appSelect.value = "";
  } else {
    appSelect.value = current;
  }
}

function renderWorkflowTemplatePicker(selectedId = "") {
  const picker = document.getElementById("workflow-template-picker");
  if (!picker) return;
  const templates = catalogState.workflows || [];
  syncWorkflowTemplateToolbar(templates);
  const visible = templates.filter(catalogWorkflowMatchesTemplateFilters);
  const countEl = document.getElementById("workflow-template-count");
  if (countEl) {
    countEl.textContent =
      visible.length === templates.length
        ? `Showing ${templates.length} starting point${templates.length === 1 ? "" : "s"}`
        : `Showing ${visible.length} of ${templates.length} starting points`;
  }
  const cards = visible.map((w) => {
    const selected = w.id === selectedId;
    const stepCount = Array.isArray(w.steps) ? w.steps.length : 0;
    const apps = catalogWorkflowTemplateApps(w);
    const appBadges = (w.app ? [w.app] : apps)
      .map((id) => `<span class="badge">${escapeHtml(id)}</span>`)
      .join("");
    return `<button type="button" class="template-pick-card ${selected ? "is-selected" : ""}" data-pick-workflow-template="${escapeHtml(w.id)}" role="radio" aria-checked="${selected ? "true" : "false"}">
      <div class="template-pick-head">
        <strong>${escapeHtml(w.name || w.id)}</strong>
      </div>
      <div class="template-pick-badges">
        <span class="badge">${stepCount} step${stepCount === 1 ? "" : "s"}</span>
        ${appBadges}
      </div>
      <span class="meta">${escapeHtml(w.id)}</span>
      <p class="desc">${escapeHtml(w.description || "Prebuilt workflow template.")}</p>
    </button>`;
  });
  const blankSelected = !selectedId;
  cards.push(`<button type="button" class="template-pick-card template-pick-blank ${blankSelected ? "is-selected" : ""}" data-pick-workflow-template="" role="radio" aria-checked="${blankSelected ? "true" : "false"}">
    <div class="template-pick-head"><strong>Blank workflow</strong></div>
    <span class="meta">Custom</span>
    <p class="desc">Start from scratch and add steps yourself.</p>
  </button>`);
  picker.innerHTML = `${
    visible.length ? "" : `<p class="empty template-picker-empty">No starting points match these filters.</p>`
  }${cards.join("")}`;
}

function showWorkflowNew() {
  hideAllViews();
  workflowNewView.classList.remove("hidden");
  setChromeMode("org");
  stopMemberLogsPolling();
  activeWorkflowId = null;
  workflowBuilderDraft = null;
  document.getElementById("workflow-new-form")?.reset();
  workflowTemplateFilters.search = "";
  workflowTemplateFilters.app = "";
  const tplInput = document.getElementById("workflow-new-template");
  if (tplInput) tplInput.value = "";
  renderWorkflowTemplatePicker("");
  document.title = "New workflow · Team";
  document.querySelector("#workflow-new-form [name=name]")?.focus();
}

function openWorkflowBuilder(workflowId) {
  navigate(orgHash(`/workflows/${encodeURIComponent(workflowId)}`));
}

function readBuilderDraftFromDom() {
  if (!workflowBuilderDraft) return null;
  syncChromeFromAdvancedMirrors();
  const nameInput = document.getElementById("workflow-edit-name");
  const descInput = document.getElementById("workflow-edit-description");
  const membersSelect = document.getElementById("workflow-edit-members");
  const steps = (workflowBuilderDraft.steps || []).map((step) => {
    const nameEl = document.querySelector(`[data-step-name="${step.id}"]`);
    const typeEl = document.querySelector(`[data-step-type="${step.id}"]`);
    const name = nameEl ? String(nameEl.value || step.name) : step.name;
    const type = typeEl ? String(typeEl.value || step.type) : step.type;
    const config = { ...(step.config || {}) };
    document.querySelectorAll(`[data-step-config="${step.id}"]`).forEach((input) => {
      config[input.dataset.configKey] = input.value;
    });
    // Drop blank optional gates so saves don't keep empty `when: ""` clutter.
    if (config.when !== undefined && String(config.when).trim() === "") {
      delete config.when;
    }
    return { ...step, name, type, config };
  });
  const memberId = membersSelect ? String(membersSelect.value || "").trim() : "";
  workflowBuilderDraft = {
    ...workflowBuilderDraft,
    name: nameInput ? String(nameInput.value || workflowBuilderDraft.name) : workflowBuilderDraft.name,
    description: descInput
      ? String(descInput.value || "")
      : workflowBuilderDraft.description,
    members: memberId ? [memberId] : [],
    steps,
  };
  return workflowBuilderDraft;
}

async function saveWorkflowBuilder({ quiet = false } = {}) {
  const draft = readBuilderDraftFromDom();
  if (!draft) return;
  const base = activeWorkflowScope === "catalog" ? "/api/catalog/workflows" : "/api/workflows";
  const payload = await api(`${base}/${encodeURIComponent(draft.id)}`, {
    method: "PATCH",
    body: JSON.stringify({
      name: draft.name,
      description: draft.description,
      members: draft.members || [],
      // Only send inputs when the loaded draft has them, so a save never clears them.
      ...(draft.inputs !== undefined ? { inputs: draft.inputs } : {}),
      steps: draft.steps,
    }),
  });
  workflowBuilderDraft = {
    ...payload.workflow,
    steps: (payload.workflow.steps || []).map((s) => ({
      ...s,
      config: { ...(s.config || {}) },
    })),
  };
  const idx = state.workflows.findIndex((w) => w.id === draft.id);
  if (idx >= 0) state.workflows[idx] = payload.workflow;
  else state.workflows.push(payload.workflow);
  if (!quiet) toast("Workflow steps saved");
  renderWorkflowBuilder();
  syncWorkflowRunControls();
}

async function testWorkflowStepById(stepId) {
  if (testingWorkflowStepIds.has(stepId)) return;
  readBuilderDraftFromDom();
  const steps = workflowBuilderDraft.steps || [];
  const index = steps.findIndex((s) => s.id === stepId);
  let previous = readStepPrevObject(stepId);
  /** Full upstream outputs so {{steps.N…}} gates resolve when testing mid-chain. */
  const prior = {};
  for (let i = 0; i < index; i += 1) {
    const earlier = steps[i];
    const result = workflowStepTestResults[earlier.id];
    if (!result?.ok) continue;
    prior[earlier.id] = result.output ?? null;
    prior[String(i + 1)] = result.output ?? null;
  }
  if (!previous) {
    // Fall back to the previous step's last test output, so the chain is testable step by step.
    const prevStep = index > 0 ? steps[index - 1] : null;
    if (prevStep) {
      const prevResult = workflowStepTestResults[prevStep.id];
      if (!prevResult?.ok) {
        toast(`Test "${prevStep.name}" first so this step gets its output`, true);
        return;
      }
      previous = prevResult.output ?? null;
    }
  }
  const parsed = readRunInput();
  if (parsed.error) {
    toast(parsed.error, true);
    return;
  }
  const input = parsed.input;
  openStepInspector(stepId, "logs");
  if (workflowViewMode === "advanced" && advancedSelectedStepId === stepId) {
    advancedModalTab = "output";
  }
  testingWorkflowStepIds.add(stepId);
  renderWorkflowBuilder();
  try {
    await saveWorkflowBuilder();
    const payload = await api(
      `/api/workflows/${encodeURIComponent(activeWorkflowId)}/steps/${encodeURIComponent(stepId)}/test`,
      {
        method: "POST",
        body: JSON.stringify({
          previous,
          prior,
          input,
          member_id: workflowDefaultMemberId() || undefined,
        }),
      },
    );
    recordWorkflowStepRun(stepId, payload.result);
    // After the step finishes, land on Preview by default.
    openStepInspector(stepId, "preview");
    if (workflowViewMode === "advanced" && advancedSelectedStepId === stepId) {
      advancedModalTab = "output";
    }
    toast(payload.result?.ok ? "Step test passed" : "Step test failed", !payload.result?.ok);
  } finally {
    testingWorkflowStepIds.delete(stepId);
    renderWorkflowBuilder();
  }
}

async function runWorkflowById(workflowId) {
  // Another run already active — ignore. Same id may already be marked
  // in-flight by the Run button (during quiet save) before this call.
  if (workflowRunRequestActive) return;
  if (workflowRunInFlightId && workflowRunInFlightId !== workflowId) return;
  const parsed = readRunInput();
  if (parsed.error) {
    if (workflowRunInFlightId === workflowId) setWorkflowRunInFlight(null);
    toast(parsed.error, true);
    return;
  }
  const input = parsed.input;

  setWorkflowRunInFlight(workflowId);
  // Clear live display while a full run is in flight; saved history stays.
  if (activeWorkflowId === workflowId) {
    workflowStepTestResults = {};
    renderWorkflowBuilder();
    syncWorkflowRunControls();
  }
  workflowRunRequestActive = true;
  let recordedFromRun = false;
  try {
    const payload = await api(`/api/workflows/${encodeURIComponent(workflowId)}/run`, {
      method: "POST",
      body: JSON.stringify({
        input,
        member_id: workflowDefaultMemberId() || undefined,
      }),
    });
    const ok = payload.run?.ok !== false;
    toast(
      ok
        ? `Ran ${payload.run?.results?.length || 0} step(s) · ${payload.execution?.id}`
        : `Run stopped with errors · ${payload.execution?.id}`,
      !ok,
    );
    const stayOnBuilder = activeWorkflowId === workflowId && !workflowView.classList.contains("hidden");
    await refreshOrg();
    if (stayOnBuilder) {
      // Keep the builder open and append run results into saved step history.
      for (const result of payload.run?.results || []) {
        if (result?.step_id) recordWorkflowStepRun(result.step_id, result);
      }
      recordedFromRun = true;
      renderWorkflowBuilder();
      renderWorkflowExecutionPanel();
    } else {
      await showWorkflow(workflowId);
      recordedFromRun = true;
    }
  } finally {
    workflowRunRequestActive = false;
    if (workflowRunInFlightId === workflowId) setWorkflowRunInFlight(null);
    else syncWorkflowRunControls();
    // Restore selected saved runs if the request failed before recording.
    if (!recordedFromRun && activeWorkflowId === workflowId) {
      for (const stepId of Object.keys(workflowStepRunHistory)) {
        syncStepTestResultFromHistory(stepId);
      }
      renderWorkflowBuilder();
    }
  }
}

function renderExecutions() {
  if (!executionsEl) return;
  if (!state.executions.length) {
    executionsEl.innerHTML = `<p class="empty">No executions yet. Start a workflow to create one.</p>`;
    return;
  }
  executionsEl.innerHTML = state.executions
    .map(
      (ex) => `
      <article class="item exec-clickable" role="button" tabindex="0" data-execution-id="${escapeHtml(ex.id)}">
        <div class="item-title">
          <strong>${escapeHtml(ex.id)}</strong>
          <span class="badge ${escapeHtml(ex.status)}">${escapeHtml(ex.status)}</span>
        </div>
        <div class="meta">workflow ${escapeHtml(workflowLabel(ex.workflow_id))} · ${escapeHtml(ex.created_at)}</div>
        <div class="meta">${escapeHtml(ex.config_ref || "")}</div>
      </article>`,
    )
    .join("");
}

function renderTasks() {
  if (!tasksEl) return;
  if (!state.tasks.length) {
    tasksEl.innerHTML = `<p class="empty">No tasks assigned yet.</p>`;
    return;
  }
  tasksEl.innerHTML = state.tasks
    .map(
      (t) => `
      <article class="item">
        <div class="item-title">
          <strong>${escapeHtml(t.title)}</strong>
          <span class="badge ${escapeHtml(t.status)}">${escapeHtml(t.status)}</span>
        </div>
        <div class="meta">${escapeHtml(t.id)} · execution ${escapeHtml(t.execution_id)}</div>
        <div class="meta">member ${escapeHtml(t.member_id)}${
          t.delegate_to ? ` · delegate ${escapeHtml(t.delegate_to)}` : ""
        }${t.requested_by ? ` · from ${escapeHtml(t.requested_by)}` : ""}</div>
      </article>`,
    )
    .join("");
}

function syncTaskSelects() {
  if (!taskForm) return;
  fillSelect(
    document.getElementById("task-execution"),
    state.executions,
    (e) => e.id,
    (e) => `${e.id} (${workflowLabel(e.workflow_id)})`,
    false,
  );
  fillSelect(
    document.getElementById("task-member"),
    state.members,
    (e) => e.id,
    (e) => `${e.name} (${e.id})`,
    false,
  );
  fillSelect(
    document.getElementById("task-delegate"),
    state.members,
    (e) => e.id,
    (e) => `${e.name} (${e.id})`,
    true,
  );
}

async function loadOrgMembers() {
  const payload = await api("/api/members");
  state.members = payload.members || [];
  return state.members;
}

function isExecutionChat(chat) {
  const source = String(chat?.source || "").toLowerCase();
  if (source === "workflow" || source === "webhook") return true;
  if (chat?.execution_id) return true;
  // Older workflow runs often omitted source/execution_id; step titles are a reliable signal.
  const title = String(chat?.title || "");
  return /^STEP\s+\d+\s*\/\s*\d+/i.test(title);
}

function filteredMemberChats(chats = memberChatsCache) {
  const list = Array.isArray(chats) ? chats : [];
  if (memberChatScope === "executions") return list.filter(isExecutionChat);
  return list.filter((c) => !isExecutionChat(c));
}

const MEMBER_SECTION_LABELS = {
  chat: "Home",
  workspace: "Workspace",
  apps: "Apps & Tools",
  workflows: "Workflows",
  executions: "Executions",
  instructions: "Instructions",
  skills: "Skills",
  logs: "Logs",
  analytics: "Analytics",
  scheduler: "Scheduler",
  settings: "Member settings",
  webhook: "Webhook & API",
};

const MEMBER_MORE_SECTIONS = new Set(["skills", "logs", "analytics", "scheduler"]);

function syncComposerSendReady(inputEl, btnEl) {
  if (!inputEl || !btnEl) return;
  btnEl.classList.toggle("ready", inputEl.value.trim().length > 0);
}

function syncMemberWorkspaceTopbar() {
  const crumb = document.getElementById("mw-breadcrumb");
  const newChatBtn = document.getElementById("mw-topbar-new-chat-btn");
  const homeNavBtn = document.querySelector('#mw-sidebar [data-section-link="chat"]');

  if (activeMemberSection === "chat" && memberChatViewMode === "home") {
    if (crumb) crumb.innerHTML = "";
    newChatBtn?.classList.add("hidden");
    homeNavBtn?.classList.add("active");
  } else if (activeMemberSection === "chat" && memberChatViewMode === "thread") {
    const current = (memberChatsCache || []).find((c) => c.id === activeChatId);
    const chatTitle = current?.title || "Conversation";
    if (crumb) {
      crumb.innerHTML = `<button type="button" class="mw-crumb-link" id="mw-crumb-home">Home</button><span>/</span><strong>${escapeHtml(chatTitle)}</strong>`;
    }
    newChatBtn?.classList.remove("hidden");
    homeNavBtn?.classList.remove("active");
  } else {
    const label = MEMBER_SECTION_LABELS[activeMemberSection] || activeMemberSection;
    if (crumb) {
      crumb.innerHTML = `<button type="button" class="mw-crumb-link" id="mw-crumb-home">${escapeHtml(activeMemberName || "Member")}</button><span>/</span><strong>${escapeHtml(label)}</strong>`;
    }
    newChatBtn?.classList.remove("hidden");
  }
}

function setMemberChatViewMode(mode) {
  memberChatViewMode = mode === "thread" ? "thread" : "home";
  const page = document.getElementById("member-chat-page");
  if (page) page.dataset.chatMode = memberChatViewMode;
  syncMemberWorkspaceTopbar();
  renderChatList();
}

function buildMemberSuggestionSets(apps) {
  const list = Array.isArray(apps) ? apps : [];
  const primary = [];
  const secondary = [];

  for (const app of list) {
    const cat = app?.ui ? app : (catalogState.apps || []).find((a) => a.id === app?.id);
    const sug = cat?.ui?.chat_suggestions;
    if (Array.isArray(sug?.primary)) {
      for (const p of sug.primary) {
        if (p && !primary.includes(p)) primary.push(p);
      }
    }
    if (Array.isArray(sug?.secondary)) {
      for (const s of sug.secondary) {
        if (s && !secondary.includes(s)) secondary.push(s);
      }
    }
  }

  const fallbacksPrimary = [
    "Summarize your capabilities",
    "Inspect workspace files",
    "Check assigned workflows",
    "Draft an executive update",
  ];
  const fallbacksSecondary = [
    "Review recent executions",
    "What apps can you access?",
    "Help me plan a workflow",
    "Summarize recent activity",
  ];

  while (primary.length < 4 && fallbacksPrimary.length) {
    primary.push(fallbacksPrimary.shift());
  }
  while (secondary.length < 4 && fallbacksSecondary.length) {
    secondary.push(fallbacksSecondary.shift());
  }
  return [primary.slice(0, 4), secondary.slice(0, 4)];
}

function renderMemberHomeSuggestions(apps = memberCurrentAppsCache) {
  const row = document.getElementById("mw-suggestions-row");
  if (!row) return;
  const sets = buildMemberSuggestionSets(apps);
  const items = sets[memberSuggestionSetIdx % sets.length] || [];
  row.innerHTML =
    items
      .map(
        (prompt) =>
          `<button type="button" class="mw-suggestion-pill" data-mw-suggestion="${escapeHtml(prompt)}">${escapeHtml(prompt)}</button>`,
      )
      .join("") +
    `<button type="button" class="mw-refresh-pill" id="mw-shuffle-suggestions" title="More suggestions" aria-label="More suggestions">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path>
        <path d="M3 3v5h5"></path>
        <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"></path>
        <path d="M16 16h5v5"></path>
      </svg>
    </button>`;
}

function syncMemberWorkspaceChrome(detail) {
  const e = detail?.member;
  if (!e) return;
  const apps = Array.isArray(detail.apps) ? detail.apps : [];
  const workflows = Array.isArray(detail.workflows) ? detail.workflows : [];
  memberCurrentAppsCache = apps;

  const name = e.name || "this member";
  const provider = e.provider || "cursor";
  const model = e.model || "auto";
  const appNames = apps.map((a) => skillDisplayName(a)).filter(Boolean);

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setText("mw-nav-apps-count", String(apps.length));
  setText("mw-nav-workflows-count", String(workflows.length));
  setText("mw-runtime-model", showsModelInfo() ? `${provider} / ${model}` : "Active runtime");
  setText("mw-runtime-apps-label", `${apps.length} ${apps.length === 1 ? "app" : "apps"}`);

  setText("mw-hero-title", `What can ${name} help you with?`);
  const heroInput = document.getElementById("mw-hero-input");
  if (heroInput) {
    heroInput.placeholder = appNames.length
      ? `Ask ${name} to run a task, use ${appNames.slice(0, 3).join(", ")}, or inspect workspace…`
      : `Ask ${name} to run a task, answer a question, or inspect workspace…`;
  }
  const chatInput = document.getElementById("chat-input");
  if (chatInput) chatInput.placeholder = `Reply to ${name}…`;

  setText("mw-hero-apps-label", apps.length ? `${apps.length} connected ${apps.length === 1 ? "app" : "apps"}` : "Workspace tools");
  setText("mw-hero-model-label", model);

  const noticeText = document.getElementById("mw-notice-text");
  if (noticeText) {
    const modelClause = showsModelInfo() ? `<strong>${escapeHtml(provider)}/${escapeHtml(model)}</strong> and ` : "";
    const appClause = apps.length
      ? `${apps.length} connected ${apps.length === 1 ? "app" : "apps"}`
      : "its workspace tools";
    noticeText.innerHTML = `${escapeHtml(name)} runs with ${modelClause}${appClause}. Track usage in <button type="button" class="mw-inline-link" id="mw-notice-analytics-btn">analytics</button>.`;
  }

  setText(
    "mw-callout-title",
    apps.length ? `Live app actions enabled for ${name}` : `Connect apps to supercharge ${name}`,
  );
  setText("mw-callout-badge", `${apps.length} ${apps.length === 1 ? "app" : "apps"}`);
  setText(
    "mw-callout-sub",
    appNames.length
      ? `${appNames.join(", ")} run directly in chat with live streaming and clickable tool inspection.`
      : `Add Twilio, ElevenLabs, HubSpot, Slack, or GitHub so ${name} can run real actions in chat.`,
  );

  renderMemberHomeSuggestions(apps);
  syncMemberWorkspaceTopbar();
}

function syncMemberChatScopeToggle() {
  document.querySelectorAll("[data-chat-scope]").forEach((btn) => {
    const active = btn.getAttribute("data-chat-scope") === memberChatScope;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  const title = document.getElementById("chat-title");
  if (title) title.textContent = memberChatScope === "executions" ? "Execution chats" : "Chat";
  const hint = document.getElementById("chat-hint");
  if (hint && !chatBusy) {
    if (memberChatScope === "executions") {
      hint.textContent =
        "Execution transcript · workflow & webhook runs.";
    } else {
      const member = (state.members || []).find((m) => m.id === activeMemberId);
      const name = activeMemberName || member?.name || "this member";
      const provider = member?.provider || "cursor";
      hint.textContent = showsModelInfo()
        ? `${provider}/${member?.model || "auto"} · live workspace & app tools`
        : `Live workspace & connected app tools`;
    }
  }
}

function renderChatList(chats) {
  if (Array.isArray(chats)) memberChatsCache = chats;
  syncMemberChatScopeToggle();

  const all = Array.isArray(memberChatsCache) ? memberChatsCache : [];
  const q = memberSidebarSearch.trim().toLowerCase();

  // 1) Left inner sidebar "Recent" list (all recent chats + executions, filtered by sidebar search)
  const sidebarList = document.getElementById("chat-list");
  if (sidebarList) {
    const sidebarItems = all.filter((c) => {
      if (!q) return true;
      return String(c.title || "Chat").toLowerCase().includes(q);
    });
    if (!sidebarItems.length) {
      sidebarList.innerHTML = `<p class="mw-recent-empty">${q ? "No matching chats." : "No chats yet."}</p>`;
    } else {
      sidebarList.innerHTML = sidebarItems
        .slice(0, 18)
        .map((c) => {
          const isExec = isExecutionChat(c);
          const isActive =
            activeMemberSection === "chat" &&
            memberChatViewMode === "thread" &&
            c.id === activeChatId;
          return `
        <button type="button" class="chat-list-item ${isActive ? "active" : ""}" data-open-chat="${escapeHtml(c.id)}" title="${escapeHtml(c.title || "Chat")}">
          <span class="mw-recent-dot ${isExec ? "exec" : ""}" aria-hidden="true">${isExec ? "⚡" : "✦"}</span>
          <span class="mw-recent-title">${escapeHtml(c.title || "Chat")}</span>
        </button>`;
        })
        .join("");
    }
  }

  // 2) Home canvas "Recent chats" list (scoped by Chats | Executions toggle)
  const homeList = document.getElementById("mw-home-recent-list");
  if (homeList) {
    const visible = filteredMemberChats();
    if (!visible.length) {
      homeList.innerHTML = `<p class="mw-recent-empty" style="padding:16px;">${
        memberChatScope === "executions"
          ? "No workflow or webhook execution chats yet."
          : "No chats yet — ask a question above to start your first conversation."
      }</p>`;
    } else {
      homeList.innerHTML = visible
        .slice(0, 12)
        .map((c) => {
          const count = Number(c.message_count);
          const countLabel = Number.isFinite(count) && count > 0
            ? `${count} ${count === 1 ? "message" : "messages"}`
            : "Conversation";
          const sourceBadge = c.execution_id
            ? c.execution_id
            : c.source && c.source !== "chat"
              ? c.source
              : isExecutionChat(c)
                ? "execution"
                : "";
          return `
        <button type="button" class="mw-recent-row" data-open-chat="${escapeHtml(c.id)}">
          <div class="mw-recent-row-left">
            <div class="mw-recent-row-title">${escapeHtml(c.title || "Chat")}</div>
            <div class="mw-recent-row-meta">${escapeHtml(countLabel)}</div>
          </div>
          <div class="mw-recent-row-right">
            ${sourceBadge ? `<span class="mw-row-badge">${escapeHtml(sourceBadge)}</span>` : ""}
            <span class="mw-row-time">${escapeHtml(formatDate(c.updated_at))}</span>
          </div>
        </button>`;
        })
        .join("");
    }
  }
}

async function openMemberChatThread(chatId, highlightAt = null) {
  if (!activeMemberId || !chatId) return;
  activeChatId = chatId;
  memberChatExpandedTool = null;
  memberChatLastError = null;
  memberChatLiveTools = [];

  if (activeMemberSection !== "chat") {
    setActiveMemberSection("chat");
    const targetUrl = orgHash(`${memberBasePath()}/${activeMemberId}/chat`);
    if (window.location.pathname !== targetUrl) {
      history.pushState(null, "", targetUrl);
    }
  }
  setMemberChatViewMode("thread");
  const full = await api(
    `/api/members/${encodeURIComponent(activeMemberId)}/chats/${encodeURIComponent(activeChatId)}`,
  );
  if (full?.chat) {
    memberChatScope = isExecutionChat(full.chat) ? "executions" : "chat";
  }
  renderChatList();
  syncMemberWorkspaceTopbar();
  renderChatMessages(full.chat?.messages || [], highlightAt);
}

async function startChatFromHome(rawPrompt) {
  const prompt = String(rawPrompt || "").trim();
  if (!activeMemberId || !prompt || chatBusy) return;
  try {
    memberChatScope = "chat";
    memberChatExpandedTool = null;
    memberChatLastError = null;
    memberChatLiveTools = [];

    const created = await api(`/api/members/${encodeURIComponent(activeMemberId)}/chats`, {
      method: "POST",
      body: "{}",
    });
    activeChatId = created.chat.id;
    memberChatsCache = [
      {
        id: created.chat.id,
        title: prompt.length > 48 ? `${prompt.slice(0, 48)}…` : prompt,
        updated_at: created.chat.updated_at,
        source: created.chat.source || "chat",
        execution_id: created.chat.execution_id || null,
        workflow_id: created.chat.workflow_id || null,
        message_count: 0,
      },
      ...memberChatsCache.filter((c) => c.id !== created.chat.id),
    ];
    setMemberChatViewMode("thread");
    renderChatMessages([]);
    await submitMemberChatText(prompt);
  } catch (err) {
    toast(err.message, true);
  }
}

function chatSpeakerLabel(role) {
  if (role === "assistant") {
    return activeMemberName || "Member";
  }
  if (role === "user") return "You";
  return role;
}

function stopMemberLogsPolling() {
  if (memberLogsPollTimer) {
    clearInterval(memberLogsPollTimer);
    memberLogsPollTimer = null;
  }
}

function syncMemberLogsPolling() {
  stopMemberLogsPolling();
  if (activeMemberSection !== "logs" || !activeMemberId) return;
  loadMemberLogs().catch((err) => toast(err.message, true));
}

function memberLabelById(memberId) {
  if (!memberId) return "";
  const match = (state.members || []).find((e) => e.id === memberId);
  if (match?.name) return `${match.name} (${memberId})`;
  return memberId;
}

function isInboundAssistLog(entry) {
  const details = entry?.details || {};
  if (details.requested_by) return true;
  if (entry?.source === "delegation" && /^Assisting\b/i.test(entry.message || "")) return true;
  return false;
}

function isOutboundDelegationLog(entry) {
  const details = entry?.details || {};
  if (details.delegated && details.actor_id) return true;
  if (entry?.source === "delegation" && /^Delegated\b/i.test(entry.message || "")) return true;
  return false;
}

function filteredMemberLogs(logs) {
  const filter = memberLogsTypeFilter;
  const q = memberLogsSearch.trim().toLowerCase();
  let list = logs || [];
  if (filter === "from-members") list = list.filter(isInboundAssistLog);
  else if (filter === "own") list = list.filter((entry) => !isInboundAssistLog(entry));
  else if (filter && filter !== "all") {
    list = list.filter((entry) => (entry.level || "info") === filter);
  }
  if (!q) return list;
  return list.filter((entry) => {
    const details = entry.details || {};
    const hay = [
      entry.message,
      entry.source,
      entry.level,
      entry.at,
      details.chat_id,
      details.execution_id,
      details.workflow_id,
      details.step_id,
      details.agent_id,
      details.reply,
      details.text,
      details.requested_by,
      details.actor_id,
      details.analytics?.model,
      details.analytics?.provider,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });
}

function formatLogTime(iso) {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return String(iso).replace("T", " ").slice(0, 19);
  const diff = Date.now() - ms;
  if (diff >= 0 && diff < 60_000) return "just now";
  if (diff >= 0 && diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff >= 0 && diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function truncateLogText(text, max = 90) {
  const raw = String(text || "").replace(/\s+/g, " ").trim();
  if (!raw) return "";
  return raw.length > max ? `${raw.slice(0, max - 1)}…` : raw;
}

function logPreviewText(entry) {
  const details = entry.details || {};
  if (details.reply) return truncateLogText(details.reply);
  if (details.text) return truncateLogText(details.text);
  return "";
}

function formatLogDuration(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

function renderLogTableRow(entry) {
  const details = entry.details || {};
  const analytics = details.analytics || null;
  const inbound = isInboundAssistLog(entry);
  const outbound = isOutboundDelegationLog(entry);
  const logId = entry.id || `${entry.at || ""}:${entry.source || ""}:${entry.message || ""}`;
  const expanded = memberLogsExpandedIds.has(logId);
  const level = entry.level || "info";
  const preview = logPreviewText(entry);
  const detailKeys = Object.keys(details).filter(
    (key) => !["requested_by", "actor_id", "action", "delegated"].includes(key),
  );
  const hasDetails = detailKeys.length > 0;
  const detailsPayload = Object.fromEntries(detailKeys.map((k) => [k, details[k]]));

  const badges = [];
  if (inbound) badges.push(`<span class="badge badge-assist">from</span>`);
  if (outbound) badges.push(`<span class="badge badge-delegated">out</span>`);

  const executionCell = details.execution_id
    ? `<button type="button" class="emp-analytics-chat-link" data-execution-id="${escapeHtml(details.execution_id)}">${escapeHtml(details.execution_id)}</button>${
        details.step_id ? `<div class="meta">${escapeHtml(details.step_id)}</div>` : ""
      }`
    : `<span class="meta">—</span>`;

  const chatCell = details.chat_id
    ? `<button type="button" class="emp-analytics-chat-link" data-open-log-chat="${escapeHtml(details.chat_id)}">Open</button>`
    : `<span class="meta">—</span>`;

  const modelCell = analytics?.model
    ? `<strong>${escapeHtml(analytics.model)}</strong>${
        analytics.provider ? ` <span class="meta">${escapeHtml(analytics.provider)}</span>` : ""
      }`
    : `<span class="meta">—</span>`;

  const tokensCell = analytics?.usage?.total_tokens
    ? escapeHtml(formatAnalyticsTokens(analytics.usage.total_tokens))
    : "—";
  const costCell = formatLogCostCell(analytics);

  const mainRow = `
    <tr class="log-row log-${escapeHtml(level)}${inbound ? " log-assist" : ""}${
      outbound ? " log-delegated-out" : ""
    }${expanded ? " is-expanded" : ""}" data-log-id="${escapeHtml(logId)}">
      <td class="log-col-time">
        <time datetime="${escapeHtml(entry.at || "")}" title="${escapeHtml(entry.at || "")}">${escapeHtml(formatLogTime(entry.at))}</time>
      </td>
      <td class="log-col-level"><span class="badge">${escapeHtml(level)}</span></td>
      <td class="log-col-source">
        <strong>${escapeHtml(entry.source || "system")}</strong>
        ${badges.length ? `<div class="log-row-badges">${badges.join("")}</div>` : ""}
      </td>
      <td class="log-col-message">
        <div class="log-message-main">${escapeHtml(entry.message || "")}</div>
        ${preview ? `<div class="meta log-message-preview">${escapeHtml(preview)}</div>` : ""}
      </td>
      <td class="log-col-execution">${executionCell}</td>
      <td class="log-col-chat">${chatCell}</td>
      <td class="log-col-model">${modelCell}</td>
      <td class="log-col-tokens">${tokensCell}</td>
      <td class="log-col-cost">${costCell}</td>
      <td class="log-col-duration">${escapeHtml(formatLogDuration(analytics?.duration_ms))}</td>
      <td class="log-col-actions">
        ${
          hasDetails
            ? `<button type="button" class="ghost log-toggle" data-log-toggle="${escapeHtml(logId)}" aria-expanded="${
                expanded ? "true" : "false"
              }">${expanded ? "Hide" : "Details"}</button>`
            : `<span class="meta">—</span>`
        }
      </td>
    </tr>`;

  const detailRow = hasDetails
    ? `<tr class="log-detail-row"${expanded ? "" : " hidden"} data-log-detail-for="${escapeHtml(logId)}">
        <td colspan="11">
          <pre class="log-details">${escapeHtml(JSON.stringify(detailsPayload, null, 2))}</pre>
        </td>
      </tr>`
    : "";

  return `${mainRow}${detailRow}`;
}

function renderMemberLogsKpis(logs, visible) {
  const host = document.getElementById("emp-logs-kpis");
  const countEl = document.getElementById("emp-logs-count");
  if (!host) return;
  const list = logs || [];
  const shown = visible || [];
  if (!list.length) {
    host.hidden = true;
    host.innerHTML = "";
    if (countEl) countEl.textContent = "";
    return;
  }
  const scope = shown;
  const assists = scope.filter(isInboundAssistLog).length;
  const errors = scope.filter((e) => (e.level || "") === "error").length;
  const actions = scope.filter((e) => (e.level || "") === "action").length;
  const attributed = scope.filter((e) => e.details?.execution_id).length;
  host.hidden = false;
  host.innerHTML = `
    <div class="emp-kpi"><span class="meta">Shown</span><strong>${shown.length}</strong><span class="meta">of ${list.length}</span></div>
    <div class="emp-kpi"><span class="meta">Actions</span><strong>${actions}</strong><span class="meta">${errors} error${errors === 1 ? "" : "s"}</span></div>
    <div class="emp-kpi"><span class="meta">From members</span><strong>${assists}</strong><span class="meta">assist${assists === 1 ? "" : "s"}</span></div>
    <div class="emp-kpi"><span class="meta">Executions</span><strong>${attributed}</strong><span class="meta">linked turns</span></div>
  `;
  if (countEl) {
    const bits = [];
    if (memberLogsSearch.trim()) bits.push(`search “${memberLogsSearch.trim()}”`);
    if (memberLogsTypeFilter && memberLogsTypeFilter !== "all") bits.push(memberLogsTypeFilter);
    countEl.textContent = bits.length
      ? `Filtered by ${bits.join(" · ")}`
      : "Latest activity, newest first.";
  }
}

function syncMemberLogsControls() {
  const search = document.getElementById("member-logs-search");
  const filter = document.getElementById("member-logs-type-filter");
  if (search && search.value !== memberLogsSearch) search.value = memberLogsSearch;
  if (filter && filter.value !== memberLogsTypeFilter) filter.value = memberLogsTypeFilter;
}

function renderMemberLogs(logs = memberLogsCache, opts = {}) {
  const box = document.getElementById("detail-logs");
  if (!box) return;
  syncMemberLogsControls();
  const visible = filteredMemberLogs(logs);
  renderMemberLogsKpis(logs, visible);

  const signature = JSON.stringify({
    filter: memberLogsTypeFilter,
    search: memberLogsSearch,
    expanded: [...memberLogsExpandedIds].sort(),
    ids: (logs || []).map((e) => e.id || `${e.at}:${e.source}:${e.message}`),
  });
  if (!opts.force && signature === memberLogsFeedSignature && box.childElementCount) {
    return;
  }
  const scrollParent = box.closest(".detail-page") || box;
  const prevScroll = scrollParent.scrollTop;
  memberLogsFeedSignature = signature;

  if (!logs?.length) {
    box.innerHTML = `<p class="empty">No activity yet. Slack mentions, chat turns, and assists from other members will show up here.</p>`;
    return;
  }
  if (!visible.length) {
    const label =
      memberLogsTypeFilter === "from-members"
        ? "requests from other members"
        : memberLogsTypeFilter === "own"
          ? "own activity"
          : memberLogsTypeFilter === "all"
            ? "matching"
            : memberLogsTypeFilter;
    box.innerHTML = `<p class="empty">No ${escapeHtml(label)} logs${
      memberLogsSearch.trim() ? " match your search" : " in the latest activity"
    }.</p>`;
    return;
  }

  box.innerHTML = `
    <div class="emp-exec-table-wrap emp-logs-table-wrap">
      <table class="emp-exec-table emp-logs-table">
        <thead>
          <tr>
            <th>Time</th>
            <th>Level</th>
            <th>Source</th>
            <th>Message</th>
            <th>Execution</th>
            <th>Chat</th>
            <th>Model</th>
            <th>Tokens</th>
            <th>Cost</th>
            <th>Duration</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          ${visible.map(renderLogTableRow).join("")}
        </tbody>
      </table>
    </div>`;
  scrollParent.scrollTop = prevScroll;
}

async function loadMemberLogs(opts = {}) {
  if (!activeMemberId) return;
  const payload = await api(
    `/api/members/${encodeURIComponent(activeMemberId)}/logs?limit=100`,
  );
  memberLogsCache = payload.logs || [];
  renderMemberLogs(memberLogsCache, opts);
}

function formatChatTime(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return String(iso);
  }
}

function formatChatToolValue(value) {
  if (value === undefined) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function renderChatToolCalls(toolCalls, scopeKey) {
  if (!Array.isArray(toolCalls) || toolCalls.length === 0) return "";
  const expandedIdx =
    memberChatExpandedTool && memberChatExpandedTool.scopeKey === scopeKey
      ? memberChatExpandedTool.idx
      : -1;
  const pillsHtml = toolCalls
    .map((tc, idx) => {
      const isRunning = tc.status === "running";
      const cls = isRunning ? "is-running" : tc.ok === false || tc.status === "error" ? "is-err" : "is-ok";
      const isExpanded = expandedIdx === idx;
      const hasDetails = tc.input !== undefined || tc.output !== undefined;
      const icon = isRunning
        ? `<span class="chat-tool-spinner" aria-hidden="true"></span>`
        : tc.ok === false || tc.status === "error"
          ? "✕"
          : "✓";
      const preview = tc.output !== undefined
        ? formatChatToolValue(tc.output).slice(0, 300)
        : tc.input !== undefined
          ? formatChatToolValue(tc.input).slice(0, 300)
          : "";
      return `<button
        type="button"
        class="builder-tool-pill chat-tool-pill ${cls}${isExpanded ? " is-expanded" : ""}"
        data-chat-tool-scope="${escapeHtml(scopeKey)}"
        data-chat-tool-idx="${idx}"
        aria-expanded="${isExpanded ? "true" : "false"}"
        title="${escapeHtml(preview || tc.name)}"
      >${icon} <span>${escapeHtml(tc.name || "tool")}</span>${hasDetails ? `<span class="chat-tool-caret" aria-hidden="true">${isExpanded ? "▴" : "▾"}</span>` : ""}</button>`;
    })
    .join("");

  let detailHtml = "";
  if (expandedIdx >= 0 && toolCalls[expandedIdx]) {
    const tc = toolCalls[expandedIdx];
    const inputText = tc.input !== undefined ? formatChatToolValue(tc.input) : "";
    const outputText = tc.output !== undefined ? formatChatToolValue(tc.output) : "";
    const statusLabel =
      tc.status === "running"
        ? "Running…"
        : tc.ok === false || tc.status === "error"
          ? "Failed"
          : "Completed";
    detailHtml = `<div class="chat-tool-detail">
      <div class="chat-tool-detail-head">
        <code>${escapeHtml(tc.name || "tool")}</code>
        <span class="meta">${escapeHtml(statusLabel)}</span>
      </div>
      ${inputText ? `<div class="chat-tool-detail-section"><div class="chat-tool-detail-label">Input</div><pre>${escapeHtml(inputText)}</pre></div>` : ""}
      ${outputText ? `<div class="chat-tool-detail-section"><div class="chat-tool-detail-label">Output</div><pre>${escapeHtml(outputText)}</pre></div>` : ""}
      ${!inputText && !outputText ? `<p class="meta" style="margin:0;">No input or output payload recorded for this tool call.</p>` : ""}
    </div>`;
  }

  return `<div class="chat-tools-block">
    <div class="builder-tools-row">${pillsHtml}</div>
    ${detailHtml}
  </div>`;
}

function renderChatErrorCard() {
  if (!memberChatLastError) return "";
  return `<div class="builder-msg builder-msg-error" role="alert">
    <div class="builder-msg-meta"><strong>${escapeHtml(chatSpeakerLabel("assistant"))} error</strong></div>
    <div class="builder-msg-body">${escapeHtml(memberChatLastError.message)}</div>
    <div class="form-actions" style="margin-top:8px;">
      <button type="button" class="ghost" id="chat-retry-btn">Retry</button>
    </div>
  </div>`;
}

function renderChatLiveTools() {
  const host = document.getElementById("chat-live-tools");
  if (!host) return;
  host.innerHTML = renderChatToolCalls(memberChatLiveTools, "live");
  const box = document.getElementById("chat-messages");
  if (box) box.scrollTop = box.scrollHeight;
}

function upsertLiveChatTool(toolCall) {
  if (!toolCall || !toolCall.name) return;
  const key = toolCall.id || null;
  let idx = key ? memberChatLiveTools.findIndex((t) => t.id === key) : -1;
  if (idx === -1 && !key) {
    idx = memberChatLiveTools.findIndex((t) => t.name === toolCall.name && t.status === "running");
  }
  if (idx >= 0) {
    memberChatLiveTools[idx] = { ...memberChatLiveTools[idx], ...toolCall };
  } else {
    memberChatLiveTools.push({ ...toolCall });
  }
  renderChatLiveTools();
}

function renderChatMessages(messages, highlightAt = null) {
  const box = document.getElementById("chat-messages");
  if (!box) return;
  memberChatMessagesCache = Array.isArray(messages) ? messages : [];
  if (!memberChatMessagesCache.length && !memberChatLastError) {
    box.innerHTML = `<p class="empty">Start a conversation with this member.</p>`;
    return;
  }
  const cardsHtml = memberChatMessagesCache
    .map((m, idx) => {
      const toolHtml =
        m.role === "assistant" ? renderChatToolCalls(m.tool_calls, `msg:${idx}`) : "";
      const displayTime = formatChatTime(m.at);
      return `
    <div class="bubble ${escapeHtml(m.role)} md" data-message-at="${escapeHtml(m.at || "")}">
      <div class="chat-msg-meta">
        <strong>${escapeHtml(chatSpeakerLabel(m.role))}</strong>
        <span class="meta" title="${escapeHtml(m.at || "")}">${escapeHtml(displayTime)}</span>
      </div>
      <div class="chat-msg-body">${renderMarkdown(m.content)}</div>
      ${toolHtml}
    </div>`;
    })
    .join("");
  box.innerHTML = `${cardsHtml}${renderChatErrorCard()}`;
  if (highlightAt) {
    const target = [...box.querySelectorAll(".bubble[data-message-at]")].find(
      (el) => el.dataset.messageAt === highlightAt,
    );
    if (target) {
      target.classList.add("is-highlighted");
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(() => target.classList.remove("is-highlighted"), 2600);
      return;
    }
  }
  box.scrollTop = box.scrollHeight;
}

function appendOptimisticChatTurn(message) {
  const box = document.getElementById("chat-messages");
  if (!box) return;
  memberChatLiveTools = [];
  memberChatLastError = null;
  box.querySelector(".empty")?.remove();
  box.querySelector(".builder-msg-error")?.remove();
  box.querySelector(".bubble.pending")?.remove();
  box.querySelector(".bubble.thinking")?.remove();
  const now = new Date().toISOString();
  const memberLabel = chatSpeakerLabel("assistant");
  box.insertAdjacentHTML(
    "beforeend",
    `<div class="bubble user pending md" data-optimistic="1">
      <div class="chat-msg-meta">
        <strong>${escapeHtml(chatSpeakerLabel("user"))}</strong>
        <span class="meta" title="${escapeHtml(now)}">${escapeHtml(formatChatTime(now))}</span>
      </div>
      <div class="chat-msg-body">${renderMarkdown(message)}</div>
    </div>
    <div class="bubble assistant thinking" data-thinking="1" aria-live="polite" aria-busy="true">
      <div class="chat-thinking-header">
        <span class="builder-thinking-dot" aria-hidden="true"></span>
        <span>${escapeHtml(memberLabel)} is thinking &amp; running tools<span class="builder-thinking-dots" aria-hidden="true"></span></span>
      </div>
      <div id="chat-live-tools"></div>
    </div>`,
  );
  box.scrollTop = box.scrollHeight;
}

function clearChatThinking() {
  document.getElementById("chat-messages")?.querySelector(".bubble.thinking")?.remove();
}

async function streamMemberChatMessage(memberId, chatId, message, onEvent) {
  if (!activeOrgId) {
    throw new Error("No organization selected. Open a team from Super Admin.");
  }
  const url = `/api/team/${encodeURIComponent(activeOrgId)}/members/${encodeURIComponent(memberId)}/chats/${encodeURIComponent(chatId)}/messages?stream=1`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "text/event-stream",
    },
    body: JSON.stringify({ message }),
  });
  const contentType = String(res.headers.get("content-type") || "");
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  if (!contentType.includes("text/event-stream") || !res.body) {
    return res.json();
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalResult = null;
  let streamError = null;

  const processBlock = (block) => {
    const lines = block.split(/\r?\n/);
    let eventName = "message";
    const dataLines = [];
    for (const line of lines) {
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("event:")) {
        eventName = line.slice("event:".length).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice("data:".length).trimStart());
      }
    }
    if (!dataLines.length) return;
    let payload;
    try {
      payload = JSON.parse(dataLines.join("\n"));
    } catch {
      return;
    }
    if (eventName === "tool_call" && payload?.tool_call) {
      onEvent?.({ type: "tool_call", tool_call: payload.tool_call });
    } else if (eventName === "status") {
      onEvent?.({ type: "status", status: payload?.status });
    } else if (eventName === "done") {
      finalResult = payload;
    } else if (eventName === "error") {
      streamError = new Error(payload?.error || "Member chat failed");
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sepIndex;
    while ((sepIndex = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, sepIndex);
      buffer = buffer.slice(sepIndex + 2);
      processBlock(block);
    }
  }
  if (buffer.trim()) {
    processBlock(buffer);
  }
  if (streamError) throw streamError;
  if (!finalResult) throw new Error("Member chat stream ended without a reply.");
  return finalResult;
}

function setActiveMemberSection(section) {
  const allowed = new Set([
    "chat",
    "workspace",
    "settings",
    "apps",
    "skills",
    "workflows",
    "executions",
    "instructions",
    "logs",
    "analytics",
    "webhook",
    "scheduler",
  ]);
  activeMemberSection = allowed.has(section) ? section : "chat";

  document.querySelectorAll("[data-section-page]").forEach((el) => {
    el.classList.toggle("hidden", el.dataset.sectionPage !== activeMemberSection);
  });
  syncMemberLogsPolling();
  document.querySelectorAll("[data-section-link]").forEach((el) => {
    const isChatLink = el.dataset.sectionLink === "chat";
    const isActive = isChatLink
      ? activeMemberSection === "chat" && memberChatViewMode === "home"
      : el.dataset.sectionLink === activeMemberSection;
    el.classList.toggle("active", isActive);
  });
  if (MEMBER_MORE_SECTIONS.has(activeMemberSection)) {
    const morePanel = document.getElementById("mw-more-panel");
    const moreToggle = document.getElementById("mw-more-toggle");
    morePanel?.classList.add("open");
    moreToggle?.setAttribute("aria-expanded", "true");
  }
  const sectionSelect = document.getElementById("detail-section-select");
  if (sectionSelect) sectionSelect.value = activeMemberSection;
  syncMemberWorkspaceTopbar();
  renderChatList();

  if (activeMemberSection === "workspace" && activeMemberId) {
    loadMemberWorkspace().catch((err) => toast(err.message, true));
  }
  if ((activeMemberSection === "apps" || activeMemberSection === "skills") && activeMemberId) {
    renderMemberSkillToggles().catch((err) => toast(err.message, true));
  }
  if (activeMemberSection === "executions" && activeMemberId) {
    loadMemberExecutions().catch((err) => toast(err.message, true));
  }
  if (activeMemberSection === "logs" && activeMemberId) {
    loadMemberLogs().catch((err) => toast(err.message, true));
  }
  if (activeMemberSection === "analytics" && activeMemberId) {
    loadMemberAnalytics().catch((err) => toast(err.message, true));
  }
  if (activeMemberSection === "webhook" && activeMemberId) {
    refreshWebhookSecretStatus().catch((err) => toast(err.message, true));
  }
  if (activeMemberSection === "scheduler" && activeMemberId) {
    loadMemberSchedules(activeMemberId).catch((err) => toast(err.message, true));
  }
  if (activeMemberSection === "settings" && activeMemberId) {
    const settingsProvider = document.getElementById("settings-provider");
    const settingsModel = document.getElementById("settings-model");
    const provider = settingsProvider?.value || "cursor";
    const currentModel = settingsModel?.dataset.selectedModel || settingsModel?.value || defaultModelForProvider(provider);
    loadModelsForProvider(provider)
      .then(() => fillModelSelect(settingsModel, currentModel, provider))
      .catch((err) => toast(err.message, true));
  }
}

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
      return `<tr>
        <td class="meta">${escapeHtml((t.at || "").replace("T", " ").slice(0, 19))}</td>
        <td>${executionCell}</td>
        <td><button type="button" class="emp-analytics-chat-link" data-open-analytics-turn data-chat-id="${escapeHtml(t.chat_id)}" data-message-at="${escapeHtml(t.at || "")}">${escapeHtml(t.chat_title)}</button></td>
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


function skillDisplayName(skill) {
  const software = (skill?.software || []).map(String).filter(Boolean);
  if (software.length) return software.join(", ");
  return skill?.name || skill?.id || "App";
}

function appSettingsIconSvg() {
  return `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
    <path fill="currentColor" d="M19.14 12.94c.04-.31.06-.63.06-.94s-.02-.63-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7.03 7.03 0 0 0-1.63-.94l-.36-2.54a.5.5 0 0 0-.5-.42h-3.84a.5.5 0 0 0-.5.42l-.36 2.54c-.58.23-1.12.54-1.63.94l-2.39-.96a.5.5 0 0 0-.6.22L2.77 8.84a.5.5 0 0 0 .12.64l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32c.13.23.4.32.64.22l2.39-.96c.5.4 1.05.71 1.63.94l.36 2.54c.05.24.26.42.5.42h3.84c.24 0 .45-.18.5-.42l.36-2.54c.58-.23 1.12-.54 1.63-.94l2.39.96c.24.1.51 0 .64-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58zM12 15.5A3.5 3.5 0 1 1 12 8a3.5 3.5 0 0 1 0 7.5z"/>
  </svg>`;
}

function appPermissionToggles(skill) {
  const assignment = skill.assignment || assignedSkillsById.get(skill.id)?.assignment || null;
  const enabledTools = new Set(assignment?.permissions?.tools || []);
  const enabledProcedures = new Set(assignment?.permissions?.procedures || []);
  const tools = skill.tools || [];
  const procedures = skill.procedures || [];

  const toolChecks = tools.length
    ? tools
        .map(
          (tool) => `
      <label>
        <input type="checkbox" data-skill-perm-tool="${escapeHtml(skill.id)}" value="${escapeHtml(tool)}" ${
            enabledTools.has(tool) ? "checked" : ""
          } />
        <span class="mono">${escapeHtml(tool)}</span>
      </label>`,
        )
        .join("")
    : `<p class="empty">No tools for this app.</p>`;

  const procedureChecks = procedures.length
    ? procedures
        .map(
          (proc) => `
      <label>
        <input type="checkbox" data-skill-perm-procedure="${escapeHtml(skill.id)}" value="${escapeHtml(proc)}" ${
            enabledProcedures.has(proc) ? "checked" : ""
          } />
        <span class="mono">${escapeHtml(proc)}</span>
      </label>`,
        )
        .join("")
    : `<p class="empty">No procedures for this app.</p>`;

  const open = openAppSettingsIds.has(skill.id);
  return renderMemberAppSettingsPanel(skill, { open, toolChecks, procedureChecks });
}

function skillToggleRowHtml(skill, enabled) {
  const label = skillDisplayName(skill);
  const settingsOpen = enabled && openAppSettingsIds.has(skill.id);
  const settingsBtn = enabled
    ? `<button
          type="button"
          class="app-settings-btn ${settingsOpen ? "is-active" : ""}"
          data-open-app-settings="${escapeHtml(skill.id)}"
          aria-label="Configure ${escapeHtml(label)}"
          aria-expanded="${settingsOpen ? "true" : "false"}"
          title="Configure ${escapeHtml(label)}"
        >${appSettingsIconSvg()}</button>`
    : "";
  return `
    <article class="skill-toggle-row ${enabled ? "is-on" : ""} ${settingsOpen ? "is-config-open" : ""}" data-skill-id="${escapeHtml(skill.id)}">
      <div class="skill-toggle-main">
        <div class="skill-toggle-copy">
          <div class="item-title">
            <strong>${escapeHtml(label)}</strong>
            ${enabled ? `<span class="badge">on</span>` : ""}
          </div>
        </div>
        <div class="skill-toggle-controls">
          ${settingsBtn}
          <label class="skill-toggle" title="${enabled ? "Turn off" : "Turn on"}">
            <input
              type="checkbox"
              data-toggle-skill="${escapeHtml(skill.id)}"
              ${enabled ? "checked" : ""}
              aria-label="${escapeHtml(label)}"
            />
            <span class="skill-toggle-track" aria-hidden="true"></span>
          </label>
        </div>
      </div>
      ${enabled ? appPermissionToggles(skill) : ""}
    </article>`;
}

async function scopeCatalogToTeam(catalog) {
  let memberTemplates = catalog.member_templates || [];
  if (activeOrgId) {
    try {
      const payload = await api("/api/member-templates");
      const allowed = new Set((payload.templates || []).map((template) => template.id));
      memberTemplates = memberTemplates.filter((template) => allowed.has(template.id));
    } catch {
      memberTemplates = [];
    }
  }
  return {
    defaults: catalog.defaults || { default_member_template: null, default_apps: [], default_skills: [] },
    apps: catalog.apps || [],
    skills: catalog.skills || [],
    workflows: catalog.workflows || [],
    member_templates: memberTemplates,
  };
}

async function loadCatalog({ force = false } = {}) {
  if (!force && ((catalogState.apps?.length) || (catalogState.skills?.length))) {
    return catalogState;
  }
  catalogState = await scopeCatalogToTeam(await api("/api/catalog"));
  return catalogState;
}

async function loadCatalogSkills({ force = false } = {}) {
  const catalog = await loadCatalog({ force });
  return catalog.skills || [];
}

async function loadCatalogApps({ force = false } = {}) {
  const catalog = await loadCatalog({ force });
  return catalog.apps || [];
}

async function renderMemberSkillToggles() {
  const box = document.getElementById("detail-skills");
  if (!box) return;
  await loadCatalog({ force: true });
  const catalogApps = catalogState.apps || [];
  const catalogSkills = catalogState.skills || [];

  const skillmdBox = document.getElementById("detail-skillmd-skills");
  if (skillmdBox) {
    // SkillMD skills need a team enable; catalog procedural skills are always listable.
    const visibleSkills = catalogSkills
      .filter((skill) => {
        if (skill.source) return orgEnabledSkills.has(skill.id) || assignedSkillIds.has(skill.id);
        return true;
      })
      .sort((a, b) => skillDisplayName(a).localeCompare(skillDisplayName(b)));
    if (!visibleSkills.length) {
      skillmdBox.innerHTML = `<p class="empty">No skills enabled for this team yet. Enable SkillMD skills in Team Settings, or assign catalog skills here.</p>`;
    } else {
      const onSkills = visibleSkills.filter((s) => assignedSkillIds.has(s.id));
      const offSkills = visibleSkills.filter((s) => !assignedSkillIds.has(s.id));
      skillmdBox.innerHTML = [...onSkills, ...offSkills]
        .map((skill) => {
          const on = assignedSkillIds.has(skill.id);
          const label = skillDisplayName(skill);
          const sourceMeta = skill.source
            ? `<span class="meta mono">${escapeHtml(skill.source.slug)}</span>
                  <span class="badge">${escapeHtml(skill.source.license)}</span>`
            : `<span class="meta mono">${escapeHtml(skill.id)}</span>`;
          return `
          <article class="skill-toggle-row ${on ? "is-on" : ""}" data-skill-id="${escapeHtml(skill.id)}">
            <div class="skill-toggle-main">
              <div class="skill-toggle-copy">
                <div class="item-title">
                  <strong>${escapeHtml(label)}</strong>
                  ${sourceMeta}
                  ${on ? `<span class="badge running">on</span>` : ""}
                </div>
                <p class="meta">${escapeHtml(skill.description || "")}</p>
              </div>
              <div class="skill-toggle-controls">
                <label class="skill-toggle" title="${on ? "Turn off" : "Turn on"}">
                  <input type="checkbox" data-toggle-skill="${escapeHtml(skill.id)}" ${on ? "checked" : ""} aria-label="${escapeHtml(label)}" />
                  <span class="skill-toggle-track" aria-hidden="true"></span>
                </label>
              </div>
            </div>
          </article>`;
        })
        .join("");
    }
  }

  const enriched = catalogApps.map((app) => {
    const assigned = assignedAppsById.get(app.id) || assignedSkillsById.get(app.id);
    return assigned ? { ...app, ...assigned, tools: app.tools, procedures: app.procedures } : app;
  });
  const available = enriched.filter(
    (app) => orgEnabledApps.has(app.id) || assignedAppIds.has(app.id),
  );
  if (!available.length) {
    box.innerHTML = `<p class="empty">No apps enabled for this team yet. Enable apps in Team Settings first.</p>`;
    return;
  }
  const enabled = [];
  const disabled = [];
  for (const app of available) {
    if (assignedAppIds.has(app.id)) enabled.push(app);
    else disabled.push(app);
  }
  const byName = (a, b) => skillDisplayName(a).localeCompare(skillDisplayName(b));
  enabled.sort(byName);
  disabled.sort(byName);
  await loadMemberIntegrationData(activeMemberId, assignedAppIds);
  box.innerHTML = [...enabled, ...disabled]
    .map((app) => skillToggleRowHtml(app, assignedAppIds.has(app.id)))
    .join("");
  bindMemberAppSettings(box, activeMemberId);
}

function isCatalogAppId(id) {
  return (catalogState.apps || []).some((a) => a.id === id);
}

async function persistAppPermissions(skillId) {
  if (!activeMemberId) return;
  const card = document.querySelector(`[data-skill-id="${skillId}"]`);
  if (!card) return;
  const tools = [...card.querySelectorAll(`[data-skill-perm-tool="${skillId}"]:checked`)].map((el) => el.value);
  const procedures = [...card.querySelectorAll(`[data-skill-perm-procedure="${skillId}"]:checked`)].map(
    (el) => el.value,
  );
  const asApp = isCatalogAppId(skillId);
  const path = asApp
    ? `/api/members/${encodeURIComponent(activeMemberId)}/apps/${encodeURIComponent(skillId)}`
    : `/api/members/${encodeURIComponent(activeMemberId)}/skills/${encodeURIComponent(skillId)}`;
  await api(path, {
    method: "PATCH",
    body: JSON.stringify({ permissions: { tools, procedures } }),
  });
  const label =
    assignedAppsById.get(skillId) ||
    assignedSkillsById.get(skillId) ||
    { id: skillId };
  toast(`Updated ${skillDisplayName(label)}`);
  await showMember(activeMemberId, asApp ? "apps" : "skills");
  await refresh();
}

async function setMemberSkillEnabled(skillId, enabled) {
  if (!activeMemberId) return;
  const asApp = isCatalogAppId(skillId);
  if (enabled) {
    await loadCatalog({ force: true });
    const item = asApp
      ? (catalogState.apps || []).find((s) => s.id === skillId)
      : (catalogState.skills || []).find((s) => s.id === skillId);
    if (asApp) {
      await api(`/api/members/${encodeURIComponent(activeMemberId)}/apps`, {
        method: "POST",
        body: JSON.stringify({
          app_id: skillId,
          permissions: {
            tools: item?.tools || [],
            procedures: item?.procedures || [],
          },
        }),
      });
      openAppSettingsIds.add(skillId);
    } else {
      await api(`/api/members/${encodeURIComponent(activeMemberId)}/skills`, {
        method: "POST",
        body: JSON.stringify({
          skill_id: skillId,
          permissions: {
            tools: item?.tools || [],
            procedures: item?.procedures || [],
          },
        }),
      });
    }
    toast(`Enabled ${item ? skillDisplayName(item) : skillId}`);
  } else {
    const path = asApp
      ? `/api/members/${encodeURIComponent(activeMemberId)}/apps/${encodeURIComponent(skillId)}`
      : `/api/members/${encodeURIComponent(activeMemberId)}/skills/${encodeURIComponent(skillId)}`;
    await api(path, { method: "DELETE" });
    openAppSettingsIds.delete(skillId);
    await loadCatalog({ force: true });
    const removed = asApp
      ? (catalogState.apps || []).find((s) => s.id === skillId)
      : (catalogState.skills || []).find((s) => s.id === skillId);
    toast(`Removed ${removed ? skillDisplayName(removed) : skillId}`);
  }
  await showMember(activeMemberId, asApp || activeMemberSection === "apps" ? "apps" : "skills");
  await refresh();
}

async function ensureActiveChat(memberId, chats) {
  if (Array.isArray(chats)) memberChatsCache = chats;
  if (memberChatViewMode !== "thread") {
    renderChatList();
    return;
  }
  const visible = filteredMemberChats();
  if (activeChatId && visible.some((c) => c.id === activeChatId)) {
    const full = await api(`/api/members/${encodeURIComponent(memberId)}/chats/${encodeURIComponent(activeChatId)}`);
    renderChatList();
    renderChatMessages(full.chat.messages || []);
    return;
  }
  if (visible.length) {
    activeChatId = visible[0].id;
    const full = await api(`/api/members/${encodeURIComponent(memberId)}/chats/${encodeURIComponent(activeChatId)}`);
    renderChatList();
    renderChatMessages(full.chat.messages || []);
    return;
  }
  activeChatId = null;
  setMemberChatViewMode("home");
}

async function setMemberChatScope(scope) {
  const next = scope === "executions" ? "executions" : "chat";
  if (memberChatScope === next) return;
  memberChatScope = next;
  memberChatExpandedTool = null;
  memberChatLastError = null;
  memberChatLiveTools = [];
  syncMemberChatScopeToggle();
  renderChatList();
  if (activeMemberId && memberChatViewMode === "thread") {
    await ensureActiveChat(activeMemberId, memberChatsCache);
  }
}

let catalogWorkflowTemplates = null;

/** Team workflows not yet linked to this member (for the assign dropdown). */
function assignableWorkflowsForMember(memberId, assignedWorkflows) {
  const assigned = new Set(
    (Array.isArray(assignedWorkflows) ? assignedWorkflows : [])
      .map((w) => String(w?.id || w || "").trim())
      .filter(Boolean),
  );
  const all = Array.isArray(state.workflows) ? state.workflows : [];
  return all
    .filter((w) => w?.id && !assigned.has(w.id))
    .slice()
    .sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)));
}

function selectedWorkflowAssignMode() {
  const checked = document.querySelector('input[name="workflow-assign-mode"]:checked');
  return checked?.value === "duplicate" ? "duplicate" : "existing";
}

/** Link a member to a workflow without copying it (permissions + workflow.members). */
async function assignExistingWorkflowToMember(memberId, workflowId) {
  const wfPayload = await api(`/api/workflows/${encodeURIComponent(workflowId)}`);
  const wf = wfPayload.workflow || wfPayload;
  const members = [...new Set([...(wf.members || []), memberId].map(String).filter(Boolean))];
  await api(`/api/workflows/${encodeURIComponent(workflowId)}`, {
    method: "PATCH",
    body: JSON.stringify({ members }),
  });
  await saveMemberWorkflowIds(memberId, [...currentMemberWorkflowIds(), workflowId]);
  return wf;
}

/** Duplicate a workflow into an independent copy owned by this member. */
async function assignDuplicatedWorkflowToMember(memberId, sourceWorkflowId) {
  const source =
    (state.workflows || []).find((w) => w.id === sourceWorkflowId) ||
    (await api(`/api/workflows/${encodeURIComponent(sourceWorkflowId)}`)).workflow;
  const memberLabel = activeMemberName || memberId;
  const copyName = `${source?.name || sourceWorkflowId} (${memberLabel})`;
  const created = await api(`/api/workflows/${encodeURIComponent(sourceWorkflowId)}/duplicate`, {
    method: "POST",
    body: JSON.stringify({
      name: copyName,
      members: [memberId],
    }),
  });
  const newId = created.workflow?.id;
  if (!newId) throw new Error("Duplicate did not return a workflow id.");
  await saveMemberWorkflowIds(memberId, [...currentMemberWorkflowIds(), newId]);
  return created.workflow;
}

async function ensureCatalogWorkflowTemplates() {
  if (catalogWorkflowTemplates) return catalogWorkflowTemplates;
  try {
    const payload = await api("/api/catalog/workflows");
    let disabled = new Set();
    try {
      const market = await api("/api/marketplace/workflows");
      disabled = new Set(
        (market.workflows || [])
          .filter((workflow) => workflow.installed && workflow.enabled === false)
          .map((workflow) => workflow.id),
      );
    } catch {
      disabled = new Set();
    }
    catalogWorkflowTemplates = (payload.workflows || []).filter((workflow) => !disabled.has(workflow.id));
  } catch {
    catalogWorkflowTemplates = [];
  }
  return catalogWorkflowTemplates;
}

/** Member-scoped run count from server-computed execution_count or cached member executions. */
function memberWorkflowRunCount(workflowId, workflowObj = null) {
  if (workflowObj && typeof workflowObj.execution_count === "number") {
    return workflowObj.execution_count;
  }
  const id = String(workflowId || "");
  if (!id) return 0;
  return (memberExecutionsCache || []).filter((ex) => String(ex.workflow_id || "") === id).length;
}

/** Member-scoped workflow list: table matching Executions, plus Add from Super Admin templates. */
function renderMemberWorkflows(memberId, workflows) {
  const linkSelect = document.getElementById("workflow-link-select");
  const submitBtn = document.getElementById("workflow-link-submit");
  const list = Array.isArray(workflows) ? workflows : [];
  const assignable = assignableWorkflowsForMember(memberId, list);
  if (linkSelect) {
    linkSelect.innerHTML = assignable.length
      ? `<option value="">Select a workflow…</option>${assignable
          .map(
            (w) =>
              `<option value="${escapeHtml(w.id)}">${escapeHtml(w.name || w.id)}</option>`,
          )
          .join("")}`
      : `<option value="">No other workflows available</option>`;
    linkSelect.disabled = !assignable.length;
  }
  if (submitBtn) submitBtn.disabled = !assignable.length;
  // Keep default on "use existing" whenever the assign form is re-rendered.
  const existingMode = document.querySelector('input[name="workflow-assign-mode"][value="existing"]');
  if (existingMode) existingMode.checked = true;
  const box = document.getElementById("detail-workflows");
  if (!box) return;
  if (memberId) {
    workflowReturnHash = orgHash(`/members/${encodeURIComponent(memberId)}/workflows`);
  }
  if (!list.length) {
    box.innerHTML = `<p class="empty">No workflows yet. Assign an existing one above, or create a new one.</p>`;
    return;
  }
  const totalRuns = list.reduce((sum, w) => sum + memberWorkflowRunCount(w.id, w), 0);
  const totalSteps = list.reduce((sum, w) => sum + (Array.isArray(w.steps) ? w.steps.length : 0), 0);
  box.innerHTML = `
    <div class="emp-analytics-kpis emp-exec-kpis">
      <div class="emp-kpi"><span class="meta">Workflows</span><strong>${list.length}</strong></div>
      <div class="emp-kpi"><span class="meta">Runs</span><strong>${totalRuns}</strong><span class="meta">by this member</span></div>
      <div class="emp-kpi"><span class="meta">Steps</span><strong>${totalSteps}</strong><span class="meta">avg ${list.length ? (totalSteps / list.length).toFixed(1) : "0"}</span></div>
    </div>
    <p class="meta">Showing ${list.length} workflow${list.length === 1 ? "" : "s"}</p>
    <div class="emp-exec-table-wrap">
      <table class="emp-exec-table">
        <thead>
          <tr>
            <th scope="col">Workflow</th>
            <th scope="col">Steps</th>
            <th scope="col">Runs</th>
            <th scope="col">Apps</th>
            <th scope="col">Description</th>
            <th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${list
            .map((w) => {
              const stepCount = Array.isArray(w.steps) ? w.steps.length : 0;
              const runs = memberWorkflowRunCount(w.id, w);
              const apps = workflowStepApps(w);
              const appsHtml = apps.length
                ? apps.map((a) => `<span class="badge">${escapeHtml(a)}</span>`).join("")
                : `<span class="meta">—</span>`;
              const desc = String(w.description || "").trim();
              const descShort = desc.length > 120 ? `${desc.slice(0, 120)}…` : desc;
              return `
            <tr class="exec-clickable" role="button" tabindex="0" data-edit-workflow="${escapeHtml(w.id)}">
              <td>
                <div class="emp-exec-workflow">
                  <strong>${escapeHtml(w.name || w.id)}</strong>
                  <span class="meta">${escapeHtml(w.id || "")}</span>
                </div>
              </td>
              <td>${stepCount}</td>
              <td><strong>${runs}</strong></td>
              <td><div class="emp-exec-apps">${appsHtml}</div></td>
              <td title="${escapeHtml(desc)}">${descShort ? escapeHtml(descShort) : `<span class="meta">—</span>`}</td>
              <td>
                <button type="button" class="primary small" data-edit-workflow="${escapeHtml(w.id)}">Edit</button>
                <button type="button" class="ghost small" data-unlink-workflow="${escapeHtml(w.id)}">Remove</button>
              </td>
            </tr>`;
            })
            .join("")}
        </tbody>
      </table>
    </div>`;
}

/** Save the member's linked workflow ids (permissions.workflows). */
async function saveMemberWorkflowIds(memberId, workflowIds) {
  await api(`/api/members/${encodeURIComponent(memberId)}/permissions`, {
    method: "PATCH",
    body: JSON.stringify({ workflows: [...new Set(workflowIds)] }),
  });
}

function currentMemberWorkflowIds() {
  return [
    ...new Set(
      [...document.querySelectorAll("#detail-workflows [data-edit-workflow]")].map(
        (el) => el.dataset.editWorkflow,
      ),
    ),
  ].filter(Boolean);
}



function renderMemberDetail(detail) {
  try {
    const e = detail.member;
    activeMemberId = e.id;
    activeMemberName = e.name || e.id;
    const setText = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.textContent = value;
    };
    const setHtml = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = value;
    };

    setText("detail-name", e.name);
    setText("detail-description", e.description || "");
    const empWhUrl = document.getElementById("emp-wh-url");
    if (empWhUrl) {
      empWhUrl.textContent = `${location.origin}/api/webhooks/team/${encodeURIComponent(activeOrgId)}/members/${encodeURIComponent(e.id)}`;
    }
    document.getElementById("emp-wh-response-wrap")?.classList.add("hidden");
    document.getElementById("emp-wh-new-secret-box")?.classList.add("hidden");
    document.getElementById("emp-wh-wf-response-wrap")?.classList.add("hidden");
    populateWebhookWorkflowSelect(detail.workflows || state.workflows || []);
    populateSchedulerWorkflowSelect(detail.workflows || state.workflows || []);
    memberExecutionsCache = Array.isArray(detail.executions) ? detail.executions : [];
    const appsEl = document.getElementById("detail-apps");
    if (appsEl) {
      const apps = detail.apps || [];
      appsEl.innerHTML = apps.length
        ? `<span class="meta">Apps:</span>${apps
            .map((s) => `<span class="wf-chip">${escapeHtml(skillDisplayName(s))}</span>`)
            .join("")}`
        : `<span class="meta">No apps connected.</span>`;
    }
    renderMemberWorkspaceBadges(document.getElementById("workspace-app-badges"), detail);
    setText("detail-id-model", showsModelInfo() ? `${e.id} · ${e.model}` : "");
    const avatar = document.getElementById("detail-avatar");
    if (avatar) avatar.textContent = (e.name || "E").slice(0, 1).toUpperCase();
    const provider = e.provider || "cursor";
    setText(
      "chat-hint",
      showsModelInfo()
        ? `Replies use ${e.name}'s live pages and ${provider}/${e.model}. ${providerHint(provider)}`
        : `Replies use ${e.name}'s live pages.`,
    );

    const settingsName = document.getElementById("settings-name");
    const settingsProvider = document.getElementById("settings-provider");
    const settingsModel = document.getElementById("settings-model");
    const settingsDescription = document.getElementById("settings-description");
    const settingsAutonomous = document.getElementById("settings-autonomous");
    const settingsProviderHint = document.getElementById("settings-provider-hint");
    if (settingsName) settingsName.value = e.name || "";
    if (settingsProvider) {
      fillProviderSelect(settingsProvider, state.providers, provider);
    }
    if (settingsProviderHint) settingsProviderHint.textContent = providerHint(provider);
    if (settingsModel) {
      const selectedModel = e.model || defaultModelForProvider(provider);
      settingsModel.dataset.selectedModel = selectedModel;
      fillModelSelect(settingsModel, selectedModel, provider);
    }
    if (settingsDescription) settingsDescription.value = e.description || "";
    if (settingsAutonomous) settingsAutonomous.checked = !!e.delegation?.autonomous;

    const apps = detail.apps || [];
    const skills = detail.skills || [];
    assignedAppIds = new Set(apps.map((s) => s.id));
    assignedAppsById = new Map(apps.map((s) => [s.id, s]));
    assignedSkillIds = new Set(skills.map((s) => s.id));
    assignedSkillsById = new Map(skills.map((s) => [s.id, s]));
    if (activeMemberSection === "apps" || activeMemberSection === "skills") {
      renderMemberSkillToggles().catch((err) => toast(err.message, true));
    } else {
      const box = document.getElementById("detail-skills");
      if (box) box.innerHTML = "";
    }

    const workflows = detail.workflows || [];
    renderMemberWorkflows(activeMemberId, workflows);

    memberInstructionDocs = {
      agents_md: detail.agents_md || "",
      instructions: detail.instructions || "",
      paths: {
        agents_md: detail.paths?.agents_md || "AGENTS.md",
        instructions: detail.paths?.instructions || "instructions.md",
      },
      policies: Array.isArray(detail.policies) ? detail.policies : [],
      rules: Array.isArray(detail.rules) ? detail.rules : [],
    };
    syncMemberInstructionEditor();

    const wsDisplay = document.getElementById("workspace-path-display");
    if (wsDisplay) wsDisplay.textContent = detail.paths?.workspace || "";
    showWorkspacePreviewPlaceholder();

    const chats = detail.chats || [];
    memberChatsCache = chats;
    syncMemberWorkspaceChrome(detail);
    renderChatList(chats);
    ensureActiveChat(e.id, chats).catch((err) => toast(err.message, true));

    // Some browser automation can inject "undefined" into inputs.
    // Ensure the textboxes start empty when switching profiles/chats.
    const input = document.getElementById("chat-input");
    if (input) input.value = "";
    const heroInput = document.getElementById("mw-hero-input");
    if (heroInput) heroInput.value = "";
    syncComposerSendReady(input, document.getElementById("chat-send"));
    syncComposerSendReady(heroInput, document.getElementById("mw-hero-send"));

    setActiveMemberSection(activeMemberSection);
  } catch (error) {
    console.error("renderMemberDetail failed", error);
    throw error;
  }
}

function hideAllViews() {
  adminView.classList.add("hidden");
  workforceView?.classList.add("hidden");
  homeView.classList.add("hidden");
  builderViewEl?.classList.add("hidden");
  membersViewEl?.classList.add("hidden");
  workflowsViewEl?.classList.add("hidden");
  schedulesViewEl?.classList.add("hidden");
  executionsViewEl?.classList.add("hidden");
  workspaceAppsViewEl?.classList.add("hidden");
  workspaceMarketplaceViewEl?.classList.add("hidden");
  unmountWorkspaceApp();
  executionViewEl?.classList.add("hidden");
  memberView.classList.add("hidden");
  workflowView?.classList.add("hidden");
  workflowNewView?.classList.add("hidden");
  memberNewView?.classList.add("hidden");
  teamSettingsView.classList.add("hidden");
}

function setChromeMode(mode) {
  // Unified team nav ("org"), Super Admin ("admin"), and Enterprise Workforce ("workforce").
  document.getElementById("hs-workspace-nav")?.classList.toggle("hidden", mode !== "org");
  document.getElementById("hs-super-admin-nav")?.classList.toggle("hidden", mode !== "admin");
  document.getElementById("hs-workforce-nav")?.classList.toggle("hidden", mode !== "workforce");
  const eyebrow = document.getElementById("brand-eyebrow");
  if (eyebrow) {
    eyebrow.textContent = mode === "workforce" ? "Enterprise Workforce" : "Team";
  }
}

function showAdmin() {
  hideAllViews();
  adminView.classList.remove("hidden");
  setChromeMode("admin");
  stopMemberLogsPolling();
  activeOrgId = null;
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  activeMemberSection = "chat";
  const topbarOrg = document.getElementById("topbar-org-name");
  if (topbarOrg) topbarOrg.textContent = "Organizations";
  document.title = "Organizations · Team";
}

function showHome() {
  hideAllViews();
  homeView.classList.remove("hidden");
  setChromeMode("org");
  stopMemberLogsPolling();
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  activeMemberSection = "chat";
  activeWorkflowId = null;
  workflowBuilderDraft = null;
  workflowStepTestResults = {};
  workflowStepRunHistory = {};
  workflowStepSelectedRunId = {};
  const input = document.getElementById("chat-input");
  if (input) input.value = "";
  setWorkspaceNavActive("hs-nav-home");
  renderDashboard();
  if (activeOrgId && executionsLoadedOrgId !== activeOrgId) {
    const targetOrgId = activeOrgId;
    api("/api/executions")
      .then((payload) => {
        if (activeOrgId !== targetOrgId) return;
        state.executions = Array.isArray(payload.executions) ? payload.executions : [];
        executionsLoadedOrgId = targetOrgId;
        renderExecutions();
        renderDashboard();
      })
      .catch(() => undefined);
  }
  document.title = `${document.getElementById("org-name").textContent || "Organization"} · Team`;
}

function secretBadge(el, configured) {
  if (!el) return;
  el.textContent = configured ? "configured" : "missing";
  el.classList.toggle("running", !!configured);
  el.classList.toggle("pending", !configured);
}

function fillProviderSelect(select, providers, selected) {
  if (!select) return;
  const list = providers?.length ? providers : state.providers;
  const current = selected || select.value || "cursor";
  select.innerHTML = "";
  for (const provider of list) {
    const opt = document.createElement("option");
    opt.value = provider.id;
    opt.textContent = provider.label || provider.id;
    select.appendChild(opt);
  }
  if ([...select.options].some((o) => o.value === current)) select.value = current;
  else if (select.options.length) select.selectedIndex = 0;
}

/** @deprecated Old create form removed; kept as no-op for refresh() callers. */
function fillTemplateSelect() {}

const MW_STEP_LABELS = ["Role", "Name", "Apps", "Skills", "Workflows", "Review"];
const MW_REVIEW_STEP = 5;

/** Catalog role ids grouped so the wizard Role step stays scannable. */
const MW_ROLE_GROUPS = [
  {
    id: "leadership",
    name: "Leadership",
    desc: "Executives and chiefs who set direction and priorities.",
    roleIds: ["ceo", "cto", "coo", "cfo", "chief-of-staff"],
  },
  {
    id: "engineering",
    name: "Engineering",
    desc: "Build, ship, secure, and operate the product.",
    roleIds: [
      "software-engineer",
      "software-architect",
      "qa-engineer",
      "devops-engineer",
      "security-engineer",
      "data-engineer",
      "database-administrator",
      "technical-support-engineer",
    ],
  },
  {
    id: "product",
    name: "Product & design",
    desc: "Shape the roadmap, experience, and delivery.",
    roleIds: ["product-manager", "ux-ui-designer", "business-analyst", "project-manager"],
  },
  {
    id: "gtm",
    name: "Go-to-market",
    desc: "Grow pipeline, brand, and content.",
    roleIds: [
      "marketing-manager",
      "content-strategist",
      "sales-development-representative",
      "sales-representative",
    ],
  },
  {
    id: "customer",
    name: "Customer",
    desc: "Support and retain customers.",
    roleIds: ["customer-success-manager", "customer-support-specialist"],
  },
  {
    id: "people-finance",
    name: "People & finance",
    desc: "People ops and financial planning.",
    roleIds: ["hr-manager", "finance-analyst"],
  },
  {
    id: "other",
    name: "Other",
    desc: "Catalog roles that aren’t in a department yet.",
    roleIds: [], // filled dynamically from unclaimed templates
  },
  {
    id: "custom",
    name: "Custom",
    desc: "Start blank without a catalog template.",
    roleIds: [],
  },
];

const memberWizardState = {
  open: false,
  step: 0,
  roleGroupId: null,
  roleChosen: false,
  roleId: "",
  name: "",
  description: "",
  apps: new Set(),
  skills: new Set(),
  workflows: new Set(),
  workflowAppFilter: null,
  submitting: false,
  nameFromRole: false,
  descriptionFromRole: false,
};

const mwEls = {
  root: memberEnableWizard,
  progress: document.getElementById("mw-progress"),
  roleLede: document.getElementById("mw-role-lede"),
  roleGroupBar: document.getElementById("mw-role-group-bar"),
  roleGrid: document.getElementById("mw-role-grid"),
  name: document.getElementById("mw-member-name"),
  description: document.getElementById("mw-member-description"),
  appGrid: document.getElementById("mw-app-grid"),
  appHint: document.getElementById("mw-app-hint"),
  selectedSkills: document.getElementById("mw-selected-skills"),
  skillSearch: document.getElementById("mw-skill-search"),
  skillSuggestions: document.getElementById("mw-skill-suggestions"),
  skillHint: document.getElementById("mw-skill-hint"),
  workflowFilter: document.getElementById("mw-workflow-filter"),
  workflowFilterChips: document.getElementById("mw-workflow-filter-chips"),
  workflowGrid: document.getElementById("mw-workflow-grid"),
  workflowHint: document.getElementById("mw-workflow-hint"),
  review: document.getElementById("mw-review"),
  footer: document.getElementById("mw-footer"),
  back: document.getElementById("mw-btn-back"),
  next: document.getElementById("mw-btn-next"),
};

function mwRoleById(id) {
  if (!id) return null;
  return (catalogState.member_templates || []).find((t) => t.id === id) || null;
}

function mwAppById(id) {
  return (catalogState.apps || []).find((a) => a.id === id) || null;
}

function mwSkillById(id) {
  return (catalogState.skills || []).find((s) => s.id === id) || null;
}

function mwAppMark(id) {
  const app = mwAppById(id);
  if (app?.ui?.wizard_mark) return String(app.ui.wizard_mark);
  if (app?.ui?.mark) return String(app.ui.mark);
  const name = skillDisplayName(app || { id }) || id;
  const letters = String(name)
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(0, 3);
  return letters || String(id).slice(0, 3);
}

function mwWorkflowAppIds(workflowOrSteps) {
  const steps = Array.isArray(workflowOrSteps)
    ? workflowOrSteps
    : workflowOrSteps?.steps || [];
  // Only catalog apps gate the wizard — ignore ai-provider / non-app step prefixes.
  const catalogAppIds = new Set((catalogState.apps || []).map((a) => a.id));
  return workflowApps(steps)
    .map((entry) => (typeof entry === "string" ? entry : entry?.id))
    .filter((id) => id && catalogAppIds.has(id));
}

/** Catalog + org workflows, preferring an existing org copy when names match. */
function mwUnifiedWorkflows() {
  const catalog = catalogState.workflows || [];
  const org = state.workflows || [];
  const orgByName = new Map(org.map((w) => [String(w.name || "").toLowerCase(), w]));
  const catalogNames = new Set(catalog.map((c) => String(c.name || "").toLowerCase()));
  const fromCatalog = catalog.map((c) => {
    const existing = orgByName.get(String(c.name || "").toLowerCase());
    if (existing) {
      return {
        id: existing.id,
        name: existing.name || c.name,
        description: existing.description || c.description || "",
        steps: existing.steps || c.steps || [],
        apps: mwWorkflowAppIds(existing.steps?.length ? existing : c),
        source: "org",
        templateId: c.id,
      };
    }
    return {
      id: c.id,
      name: c.name || c.id,
      description: c.description || "",
      steps: c.steps || [],
      apps: mwWorkflowAppIds(c),
      source: "catalog",
      templateId: c.id,
    };
  });
  const orgOnly = org
    .filter((w) => !catalogNames.has(String(w.name || "").toLowerCase()))
    .map((w) => ({
      id: w.id,
      name: w.name || w.id,
      description: w.description || "",
      steps: w.steps || [],
      apps: mwWorkflowAppIds(w),
      source: "org",
      templateId: null,
    }));
  const merged = [...fromCatalog, ...orgOnly];
  const seen = new Set();
  return merged.filter((w) => {
    if (!w.id || seen.has(w.id)) return false;
    seen.add(w.id);
    return true;
  });
}

function mwWorkflowById(id) {
  return mwUnifiedWorkflows().find((w) => w.id === id) || null;
}

function resetMemberWizard() {
  memberWizardState.step = 0;
  memberWizardState.roleGroupId = null;
  memberWizardState.roleChosen = false;
  memberWizardState.roleId = "";
  memberWizardState.name = "";
  memberWizardState.description = "";
  memberWizardState.apps = new Set();
  memberWizardState.skills = new Set();
  memberWizardState.workflows = new Set();
  memberWizardState.workflowAppFilter = null;
  memberWizardState.submitting = false;
  memberWizardState.nameFromRole = false;
  memberWizardState.descriptionFromRole = false;
  if (mwEls.name) {
    mwEls.name.value = "";
    delete mwEls.name.dataset.fromRole;
  }
  if (mwEls.description) {
    mwEls.description.value = "";
    delete mwEls.description.dataset.fromRole;
  }
  if (mwEls.skillSearch) mwEls.skillSearch.value = "";
  if (mwEls.skillSuggestions) {
    mwEls.skillSuggestions.hidden = true;
    mwEls.skillSuggestions.innerHTML = "";
  }
}

function mwRoleGroupById(id) {
  return MW_ROLE_GROUPS.find((g) => g.id === id) || null;
}

function mwClaimedRoleIds() {
  return new Set(
    MW_ROLE_GROUPS.filter((g) => g.id !== "other" && g.id !== "custom").flatMap((g) => g.roleIds),
  );
}

function mwOtherTemplates() {
  const claimed = mwClaimedRoleIds();
  return [...(catalogState.member_templates || [])]
    .filter((t) => !claimed.has(t.id))
    .sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)));
}

function mwTemplatesByGroup(groupId) {
  const group = mwRoleGroupById(groupId);
  const templates = catalogState.member_templates || [];
  if (!group) return [];
  if (group.id === "custom") return [];
  if (group.id === "other") return mwOtherTemplates();
  const byId = new Map(templates.map((t) => [t.id, t]));
  return group.roleIds.map((id) => byId.get(id)).filter(Boolean);
}

function memberNewReturnPath() {
  return orgHash("/members");
}

function showMemberEnablePage() {
  hideAllViews();
  memberNewView?.classList.remove("hidden");
  setChromeMode("org");
  setWorkspaceNavActive("hs-nav-members");
  stopMemberLogsPolling();
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  activeWorkflowId = null;
  document.title = `Enable a member · ${document.getElementById("org-name")?.textContent || "Organization"} · Team`;
  resetMemberWizard();
  memberWizardState.open = true;
  if (mwEls.root) {
    mwEls.root.classList.remove("hidden");
    mwEls.root.hidden = false;
  }
  void loadCatalog({ force: true }).then(() => {
    if (memberWizardState.open) renderMemberWizard();
  });
  renderMemberWizard();
}

function openMemberWizard() {
  navigate(orgHash("/members/new"));
}

function closeMemberWizard() {
  memberWizardState.open = false;
  resetMemberWizard();
  navigate(memberNewReturnPath());
}

function applyMemberWizardRoleDefaults(roleId) {
  const role = mwRoleById(roleId);
  const defaults = catalogState.defaults || {};
  const catalogAppIds = new Set((catalogState.apps || []).map((a) => a.id));
  const catalogSkillIds = new Set((catalogState.skills || []).map((s) => s.id));

  if (!role) {
    memberWizardState.apps = new Set(
      (defaults.default_apps || []).filter((id) => catalogAppIds.has(id)),
    );
    memberWizardState.skills = new Set(
      (defaults.default_skills || []).filter((id) => catalogSkillIds.has(id)),
    );
    memberWizardState.workflows = new Set();
    memberWizardState.workflowAppFilter = null;
    if (!mwEls.name?.value.trim() || memberWizardState.nameFromRole) {
      if (mwEls.name) mwEls.name.value = "";
      memberWizardState.name = "";
      memberWizardState.nameFromRole = true;
    }
    if (!mwEls.description?.value.trim() || memberWizardState.descriptionFromRole) {
      if (mwEls.description) mwEls.description.value = "";
      memberWizardState.description = "";
      memberWizardState.descriptionFromRole = true;
    }
    return;
  }

  memberWizardState.apps = new Set((role.apps || []).filter((id) => catalogAppIds.has(id)));
  memberWizardState.skills = new Set((role.skills || []).filter((id) => catalogSkillIds.has(id)));
  memberWizardState.workflowAppFilter = null;

  const suggested = mwUnifiedWorkflows()
    .filter((wf) => wf.apps.length && wf.apps.every((id) => memberWizardState.apps.has(id)))
    .slice(0, 3)
    .map((wf) => wf.id);
  memberWizardState.workflows = new Set(suggested);

  if (!mwEls.name?.value.trim() || memberWizardState.nameFromRole) {
    const name = role.name || role.id;
    if (mwEls.name) mwEls.name.value = name;
    memberWizardState.name = name;
    memberWizardState.nameFromRole = true;
  }
  if (!mwEls.description?.value.trim() || memberWizardState.descriptionFromRole) {
    const description = role.description || "";
    if (mwEls.description) mwEls.description.value = description;
    memberWizardState.description = description;
    memberWizardState.descriptionFromRole = true;
  }
}

function renderMemberWizardProgress() {
  if (!mwEls.progress) return;
  const parts = [];
  MW_STEP_LABELS.forEach((label, index) => {
    if (index > 0) parts.push(`<span class="member-wizard-progress-sep" aria-hidden="true"></span>`);
    const cls =
      index === memberWizardState.step
        ? "is-active"
        : index < memberWizardState.step
          ? "is-done"
          : "";
    parts.push(`<span class="member-wizard-progress-step ${cls}">
      <span class="member-wizard-progress-dot">${index < memberWizardState.step ? "✓" : index + 1}</span>
      <span>${escapeHtml(label)}</span>
    </span>`);
  });
  mwEls.progress.innerHTML = parts.join("");
}

function renderMemberWizardRoleGroups() {
  if (!mwEls.roleGrid) return;
  if (mwEls.roleLede) {
    mwEls.roleLede.textContent =
      "First pick a department, then choose a role. You can still adjust apps, skills, and workflows next.";
  }
  if (mwEls.roleGroupBar) {
    mwEls.roleGroupBar.hidden = true;
    mwEls.roleGroupBar.innerHTML = "";
  }
  const templates = catalogState.member_templates || [];
  const byId = new Map(templates.map((t) => [t.id, t]));
  const otherCount = mwOtherTemplates().length;
  mwEls.roleGrid.innerHTML = MW_ROLE_GROUPS.map((group) => {
    const count =
      group.id === "custom"
        ? 1
        : group.id === "other"
          ? otherCount
          : group.roleIds.filter((id) => byId.has(id)).length;
    return { group, count };
  })
    .filter(({ count }) => count > 0)
    .map(({ group, count }) => {
      const selected = memberWizardState.roleGroupId === group.id;
      return `<button type="button" class="member-wizard-choice member-wizard-group-choice ${selected ? "is-selected" : ""}" data-mw-role-group="${escapeHtml(group.id)}" role="radio" aria-checked="${selected ? "true" : "false"}">
      <p class="member-wizard-choice-title">
        <span>${escapeHtml(group.name)}</span>
        <span class="member-wizard-choice-meta">${count} role${count === 1 ? "" : "s"}</span>
      </p>
      <p class="member-wizard-choice-desc">${escapeHtml(group.desc)}</p>
    </button>`;
    })
    .join("");
}

function renderMemberWizardRolesInGroup() {
  if (!mwEls.roleGrid) return;
  const group = mwRoleGroupById(memberWizardState.roleGroupId);
  if (!group) {
    renderMemberWizardRoleGroups();
    return;
  }
  if (mwEls.roleLede) {
    mwEls.roleLede.textContent =
      group.id === "custom"
        ? "Start from a blank member, or go back and pick another department."
        : `Pick a ${group.name.toLowerCase()} role. This sets a starting point — you can still choose apps, skills, and workflows next.`;
  }
  if (mwEls.roleGroupBar) {
    mwEls.roleGroupBar.hidden = false;
    mwEls.roleGroupBar.innerHTML = `
      <button type="button" class="ghost small" data-mw-change-group>← All departments</button>
      <span class="member-wizard-group-current">${escapeHtml(group.name)}</span>`;
  }

  if (group.id === "custom") {
    const blankSelected = memberWizardState.roleChosen && !memberWizardState.roleId;
    mwEls.roleGrid.innerHTML = `<button type="button" class="member-wizard-choice is-blank ${blankSelected ? "is-selected" : ""}" data-mw-role="" role="radio" aria-checked="${blankSelected ? "true" : "false"}">
      <p class="member-wizard-choice-title"><span>Blank member</span><span class="member-wizard-choice-meta">Custom</span></p>
      <p class="member-wizard-choice-desc">Start from scratch without a catalog template.</p>
    </button>`;
    return;
  }

  const defaultId = catalogState.defaults?.default_member_template || "";
  const templates = mwTemplatesByGroup(group.id);
  if (!templates.length) {
    mwEls.roleGrid.innerHTML = `<p class="meta">No roles in this department yet. Go back and pick another.</p>`;
    return;
  }
  mwEls.roleGrid.innerHTML = templates
    .map((t) => {
      const selected = memberWizardState.roleChosen && memberWizardState.roleId === t.id;
      return `<button type="button" class="member-wizard-choice ${selected ? "is-selected" : ""}" data-mw-role="${escapeHtml(t.id)}" role="radio" aria-checked="${selected ? "true" : "false"}">
      <p class="member-wizard-choice-title">
        <span>${escapeHtml(t.name || t.id)}</span>
        ${t.id === defaultId ? `<span class="member-wizard-choice-meta">Default</span>` : `<span class="member-wizard-choice-meta">${escapeHtml(t.id)}</span>`}
      </p>
      <p class="member-wizard-choice-desc">${escapeHtml(t.description || "Shared catalog template.")}</p>
    </button>`;
    })
    .join("");
}

function renderMemberWizardRoles() {
  if (!memberWizardState.roleGroupId) renderMemberWizardRoleGroups();
  else renderMemberWizardRolesInGroup();
}

function renderMemberWizardApps() {
  if (!mwEls.appGrid) return;
  const apps = [...(catalogState.apps || [])].sort((a, b) =>
    skillDisplayName(a).localeCompare(skillDisplayName(b)),
  );
  if (!apps.length) {
    mwEls.appGrid.innerHTML = "";
    if (mwEls.appHint) {
      mwEls.appHint.hidden = false;
      mwEls.appHint.textContent = "No apps in the catalog yet. Continue and connect tools later from the member profile.";
    }
    return;
  }
  if (mwEls.appHint) mwEls.appHint.hidden = true;
  mwEls.appGrid.innerHTML = apps
    .map((app) => {
      const on = memberWizardState.apps.has(app.id);
      const name = skillDisplayName(app);
      const desc = app.description || (app.software || []).join(", ") || "Catalog app";
      return `<button type="button" class="member-wizard-toggle-row ${on ? "is-on" : ""}" data-mw-app="${escapeHtml(app.id)}" aria-pressed="${on}">
        <span class="member-wizard-app-mark" data-app="${escapeHtml(app.id)}"${app.ui?.color ? ` style="--app-color:${escapeHtml(app.ui.color)}"` : ""}>${escapeHtml(mwAppMark(app.id))}</span>
        <span class="member-wizard-toggle-copy">
          <strong>${escapeHtml(name)}</strong>
          <span>${escapeHtml(desc)}</span>
        </span>
        <span class="member-wizard-switch" aria-hidden="true"></span>
      </button>`;
    })
    .join("");
}

function mwSkillLabel(skill) {
  if (!skill) return "";
  return skill.name || skillDisplayName(skill) || skill.id;
}

function mwSkillIdFromLabel(label) {
  const slug = String(label || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return slug || "skill";
}

function renderMemberWizardSelectedSkills() {
  if (!mwEls.selectedSkills) return;
  const skills = [...memberWizardState.skills]
    .map((id) => mwSkillById(id) || { id, name: id })
    .sort((a, b) => mwSkillLabel(a).localeCompare(mwSkillLabel(b)));
  mwEls.selectedSkills.innerHTML = skills
    .map(
      (skill) => `<span class="member-wizard-skill-tag">
      ${escapeHtml(mwSkillLabel(skill))}
      <button type="button" data-mw-remove-skill="${escapeHtml(skill.id)}" aria-label="Remove ${escapeHtml(mwSkillLabel(skill))}">×</button>
    </span>`,
    )
    .join("");
}

function renderMemberWizardSkillHint() {
  if (!mwEls.skillHint) return;
  const role = mwRoleById(memberWizardState.roleId);
  if (role?.skills?.length) {
    const names = role.skills.map((id) => mwSkillLabel(mwSkillById(id))).filter(Boolean);
    mwEls.skillHint.textContent = names.length
      ? `Starter skills for ${role.name || role.id}: ${names.join(", ")}. Type to add more — missing skills are created for this team.`
      : "Search or type a skill to specialize this member. New skills are created automatically.";
    return;
  }
  mwEls.skillHint.textContent =
    "Search or type a skill to specialize this member. If it doesn’t exist yet, we’ll create it and attach it.";
}

function renderMemberWizardSkillSuggestions(query) {
  if (!mwEls.skillSuggestions || !mwEls.skillSearch) return;
  const raw = String(query || "").trim();
  const q = raw.toLowerCase();
  if (!q) {
    mwEls.skillSuggestions.hidden = true;
    mwEls.skillSuggestions.innerHTML = "";
    mwEls.skillSearch.setAttribute("aria-expanded", "false");
    return;
  }
  const matches = (catalogState.skills || [])
    .filter((skill) => {
      if (memberWizardState.skills.has(skill.id)) return false;
      const hay = [skill.id, skill.name, ...(skill.software || []), ...(skill.aliases || [])]
        .map((v) => String(v || "").toLowerCase())
        .join(" ");
      return hay.includes(q);
    })
    .slice(0, 8);

  const exact = matches.some(
    (skill) =>
      String(skill.name || "").toLowerCase() === q || String(skill.id || "").toLowerCase() === q,
  );
  const items = matches.map((skill) => {
    const family = (skill.software && skill.software[0]) || skill.source || "Skill";
    return `<li><button type="button" class="member-wizard-skill-suggestion" role="option" data-mw-add-skill="${escapeHtml(skill.id)}">
        <span class="family">${escapeHtml(typeof family === "string" ? family : "Skill")}</span>
        <strong>${escapeHtml(mwSkillLabel(skill))}</strong>
        <span>${escapeHtml(skill.description || skill.id)}</span>
      </button></li>`;
  });

  if (!exact && raw.length >= 2) {
    items.push(`<li><button type="button" class="member-wizard-skill-suggestion" role="option" data-mw-create-skill="${escapeHtml(raw)}">
      <span class="family">Create</span>
      <strong>Add “${escapeHtml(raw)}”</strong>
      <span>Create this skill and attach it to specialize the member.</span>
    </button></li>`);
  }

  if (!items.length) {
    mwEls.skillSuggestions.innerHTML = `<li><button type="button" class="member-wizard-skill-suggestion" disabled>
      <span class="family">Tip</span>
      <strong>Type at least 2 characters</strong>
      <span>Then create a skill tailored to this member.</span>
    </button></li>`;
  } else {
    mwEls.skillSuggestions.innerHTML = items.join("");
  }
  mwEls.skillSuggestions.hidden = false;
  mwEls.skillSearch.setAttribute("aria-expanded", "true");
}

async function addMemberWizardSkill(id) {
  if (!id || memberWizardState.skills.has(id)) return;
  if (!mwSkillById(id)) return;
  memberWizardState.skills.add(id);
  if (mwEls.skillSearch) mwEls.skillSearch.value = "";
  renderMemberWizardSkills();
  mwEls.skillSearch?.focus();
}

async function createAndAddMemberWizardSkill(label) {
  const name = String(label || "").trim();
  if (name.length < 2) return;
  let id = mwSkillIdFromLabel(name);
  const existing = mwSkillById(id) || (catalogState.skills || []).find(
    (s) => String(s.name || "").toLowerCase() === name.toLowerCase(),
  );
  if (existing) {
    await addMemberWizardSkill(existing.id);
    return;
  }

  // Avoid colliding with an existing id that has a different name.
  if (mwSkillById(id)) {
    let n = 2;
    while (mwSkillById(`${id}-${n}`)) n += 1;
    id = `${id}-${n}`;
  }

  try {
    const created = await api("/api/catalog/skills", {
      method: "POST",
      body: JSON.stringify({
        id,
        name,
        description: `Specializes a member for ${name}.`,
        software: [name],
      }),
    });
    const skill = created?.skill || { id, name, description: "", software: [name] };
    catalogState.skills = [...(catalogState.skills || []).filter((s) => s.id !== skill.id), skill];
    memberWizardState.skills.add(skill.id);
    if (mwEls.skillSearch) mwEls.skillSearch.value = "";
    renderMemberWizardSkills();
    mwEls.skillSearch?.focus();
    toast(`Created skill “${skill.name || skill.id}”`);
  } catch (err) {
    toast(err.message || "Could not create skill", true);
  }
}

function renderMemberWizardSkills() {
  renderMemberWizardSelectedSkills();
  renderMemberWizardSkillHint();
  renderMemberWizardSkillSuggestions(mwEls.skillSearch?.value || "");
}

function mwAvailableWorkflows() {
  return mwUnifiedWorkflows().filter((wf) => {
    if (!wf.apps.length) return true;
    return wf.apps.every((id) => memberWizardState.apps.has(id));
  });
}

function mwFilteredWorkflows() {
  const available = mwAvailableWorkflows();
  if (!memberWizardState.workflowAppFilter) return available;
  return available.filter((wf) => wf.apps.includes(memberWizardState.workflowAppFilter));
}

function pruneMemberWizardWorkflows() {
  for (const id of [...memberWizardState.workflows]) {
    const wf = mwWorkflowById(id);
    if (!wf || (wf.apps.length && wf.apps.some((a) => !memberWizardState.apps.has(a)))) {
      memberWizardState.workflows.delete(id);
    }
  }
  if (
    memberWizardState.workflowAppFilter &&
    !memberWizardState.apps.has(memberWizardState.workflowAppFilter)
  ) {
    memberWizardState.workflowAppFilter = null;
  }
}

function renderMemberWizardWorkflowFilter() {
  if (!mwEls.workflowFilter || !mwEls.workflowFilterChips) return;
  const appIds = new Set();
  for (const wf of mwAvailableWorkflows()) {
    for (const id of wf.apps) appIds.add(id);
  }
  const apps = [...appIds].map((id) => mwAppById(id)).filter(Boolean);
  if (!apps.length) {
    mwEls.workflowFilter.hidden = true;
    mwEls.workflowFilterChips.innerHTML = "";
    return;
  }
  mwEls.workflowFilter.hidden = false;
  mwEls.workflowFilterChips.innerHTML = [
    `<button type="button" class="member-wizard-filter-chip ${memberWizardState.workflowAppFilter ? "" : "is-active"}" data-mw-filter-app="">All apps</button>`,
    ...apps.map((app) => {
      const active = memberWizardState.workflowAppFilter === app.id ? "is-active" : "";
      return `<button type="button" class="member-wizard-filter-chip ${active}" data-mw-filter-app="${escapeHtml(app.id)}">${escapeHtml(skillDisplayName(app))}</button>`;
    }),
  ].join("");
}

function renderMemberWizardWorkflows() {
  if (!mwEls.workflowGrid || !mwEls.workflowHint) return;
  pruneMemberWizardWorkflows();
  renderMemberWizardWorkflowFilter();
  const available = mwAvailableWorkflows();
  const visible = mwFilteredWorkflows();

  if (!available.length) {
    mwEls.workflowGrid.innerHTML = "";
    mwEls.workflowHint.textContent =
      memberWizardState.apps.size === 0
        ? "Connect at least one app first — workflows only show when their tools are enabled."
        : "No workflows match the apps you enabled. Go back to Apps to add more, or continue without workflows.";
    return;
  }

  if (!visible.length) {
    mwEls.workflowGrid.innerHTML = "";
    const filterName = skillDisplayName(mwAppById(memberWizardState.workflowAppFilter) || {}) || "that app";
    mwEls.workflowHint.textContent = `No workflows use ${filterName} with your current app set. Try All apps, or another filter.`;
    return;
  }

  mwEls.workflowHint.textContent =
    "Only workflows that use your connected apps are listed. Turn on the ones you want — you can assign more later.";
  mwEls.workflowGrid.innerHTML = visible
    .map((wf) => {
      const on = memberWizardState.workflows.has(wf.id);
      const chips = wf.apps
        .map((id) => {
          const name = skillDisplayName(mwAppById(id) || { id }) || id;
          return `<span class="member-wizard-chip">${escapeHtml(name)}</span>`;
        })
        .join("");
      const sourceNote = wf.source === "catalog" ? "Will be copied into this team" : "Already on this team";
      return `<button type="button" class="member-wizard-toggle-row ${on ? "is-on" : ""}" data-mw-workflow="${escapeHtml(wf.id)}" aria-pressed="${on}">
        <span class="member-wizard-app-mark" data-kind="skill">WF</span>
        <span class="member-wizard-toggle-copy">
          <strong>${escapeHtml(wf.name)}</strong>
          <span>${escapeHtml(wf.description || sourceNote)}</span>
          <span class="member-wizard-toggle-meta">${chips}</span>
        </span>
        <span class="member-wizard-switch" aria-hidden="true"></span>
      </button>`;
    })
    .join("");
}

function renderMemberWizardReview() {
  if (!mwEls.review) return;
  pruneMemberWizardWorkflows();
  const role = mwRoleById(memberWizardState.roleId);
  const apps = [...memberWizardState.apps]
    .map((id) => skillDisplayName(mwAppById(id) || { id }))
    .filter(Boolean);
  const skills = [...memberWizardState.skills]
    .map((id) => mwSkillLabel(mwSkillById(id)))
    .filter(Boolean);
  const workflows = [...memberWizardState.workflows]
    .map((id) => mwWorkflowById(id)?.name)
    .filter(Boolean);

  mwEls.review.innerHTML = `
    <div class="member-wizard-review-block">
      <p class="member-wizard-review-label">Member</p>
      <p class="member-wizard-review-value">${escapeHtml(memberWizardState.name || "—")}</p>
      <p class="member-wizard-choice-desc">${escapeHtml(role ? role.name : "Blank member")}</p>
      ${memberWizardState.description ? `<p class="member-wizard-choice-desc">${escapeHtml(memberWizardState.description)}</p>` : ""}
    </div>
    <div class="member-wizard-review-block">
      <p class="member-wizard-review-label">Apps</p>
      ${
        apps.length
          ? `<ul class="member-wizard-review-list">${apps.map((a) => `<li>${escapeHtml(a)}</li>`).join("")}</ul>`
          : `<p class="member-wizard-choice-desc">None selected — they can still chat, but won’t use product tools yet.</p>`
      }
    </div>
    <div class="member-wizard-review-block">
      <p class="member-wizard-review-label">Skills</p>
      ${
        skills.length
          ? `<ul class="member-wizard-review-list">${skills.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}</ul>`
          : `<p class="member-wizard-choice-desc">None yet — they’ll stay general to the role until you add skills.</p>`
      }
    </div>
    <div class="member-wizard-review-block">
      <p class="member-wizard-review-label">Workflows</p>
      ${
        workflows.length
          ? `<ul class="member-wizard-review-list">${workflows.map((w) => `<li>${escapeHtml(w)}</li>`).join("")}</ul>`
          : `<p class="member-wizard-choice-desc">None yet — you can assign these after enabling.</p>`
      }
    </div>`;
}

function memberWizardCanContinue() {
  if (memberWizardState.step === 0) return memberWizardState.roleChosen;
  if (memberWizardState.step === 1) {
    const nameOk = memberWizardState.name.trim().length >= 2;
    const needsDescription = !memberWizardState.roleId;
    const descriptionOk = !needsDescription || memberWizardState.description.trim().length >= 2;
    return nameOk && descriptionOk;
  }
  return true;
}

function updateMemberWizardNav() {
  if (!mwEls.back || !mwEls.next) return;
  const onRoleGroups = memberWizardState.step === 0 && !memberWizardState.roleGroupId;
  mwEls.back.disabled = onRoleGroups || memberWizardState.submitting;
  mwEls.next.disabled = !memberWizardCanContinue() || memberWizardState.submitting;
  mwEls.next.textContent =
    memberWizardState.step === MW_REVIEW_STEP
      ? memberWizardState.submitting
        ? "Enabling…"
        : "Enable member"
      : "Continue";
}

function renderMemberWizard() {
  if (!mwEls.root || !memberWizardState.open) return;
  mwEls.root.querySelectorAll("[data-mw-step]").forEach((el) => {
    el.classList.toggle("is-active", Number(el.dataset.mwStep) === memberWizardState.step);
  });
  if (memberWizardState.step === 0) renderMemberWizardRoles();
  if (memberWizardState.step === 2) renderMemberWizardApps();
  if (memberWizardState.step === 3) renderMemberWizardSkills();
  if (memberWizardState.step === 4) renderMemberWizardWorkflows();
  if (memberWizardState.step === 5) renderMemberWizardReview();
  renderMemberWizardProgress();
  updateMemberWizardNav();
}

function goMemberWizard(delta) {
  if (memberWizardState.submitting) return;
  if (delta < 0 && memberWizardState.step === 0 && memberWizardState.roleGroupId) {
    memberWizardState.roleGroupId = null;
    memberWizardState.roleChosen = false;
    memberWizardState.roleId = "";
    renderMemberWizard();
    return;
  }
  if (delta > 0 && !memberWizardCanContinue()) return;
  if (delta > 0 && memberWizardState.step === MW_REVIEW_STEP) {
    void commitMemberWizard();
    return;
  }
  const next = memberWizardState.step + delta;
  if (next < 0 || next > MW_REVIEW_STEP) return;
  if (delta > 0) pruneMemberWizardWorkflows();
  memberWizardState.step = next;
  renderMemberWizard();
}

async function commitMemberWizard() {
  if (memberWizardState.submitting || !memberWizardCanContinue()) return;
  memberWizardState.submitting = true;
  updateMemberWizardNav();
  const name = memberWizardState.name.trim();
  const description = memberWizardState.description.trim() || name;
  const template = memberWizardState.roleId || undefined;
  const apps = [...memberWizardState.apps];
  const skills = [...memberWizardState.skills];
  const selectedWorkflowIds = [...memberWizardState.workflows];

  try {
    const id = (
      globalThis.crypto?.randomUUID?.() ||
      `emp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    ).toLowerCase();

    await api("/api/members", {
      method: "POST",
      body: JSON.stringify({
        id,
        name,
        description,
        template,
        apps,
        skills,
      }),
    });

    const workflowIds = [];
    for (const selectedId of selectedWorkflowIds) {
      const wf = mwWorkflowById(selectedId);
      if (!wf) continue;
      if (wf.source === "org") {
        workflowIds.push(wf.id);
        continue;
      }
      const created = await api("/api/workflows", {
        method: "POST",
        body: JSON.stringify({
          name: wf.name,
          template: wf.templateId || wf.id,
          members: [id],
        }),
      });
      if (created?.workflow?.id) workflowIds.push(created.workflow.id);
    }

    if (workflowIds.length) {
      await saveMemberWorkflowIds(id, workflowIds);
    }

    toast(`Enabled ${name}`);
    memberWizardState.open = false;
    resetMemberWizard();
    await refresh();
    navigate(orgHash(`/members/${encodeURIComponent(id)}/settings`));
  } catch (err) {
    toast(err.message || "Failed to enable member", true);
  } finally {
    memberWizardState.submitting = false;
    updateMemberWizardNav();
  }
}

let cursorLoginPollTimer = null;

function setCursorLoginUi(status) {
  const panel = document.querySelector('[data-org-provider-config="cursor"]');
  if (!panel) return;
  const statusEl = panel.querySelector("[data-cursor-login-status]");
  const urlWrap = panel.querySelector("[data-cursor-login-url-wrap]");
  const urlEl = panel.querySelector("[data-cursor-login-url]");
  const loginBtn = panel.querySelector("[data-cursor-login]");
  const importBtn = panel.querySelector("[data-cursor-import]");
  const keyInput = panel.querySelector("[data-org-cursor-key]");
  const badge = panel.querySelector("[data-cursor-secret-status]");
  if (!statusEl) return;

  if (status?.configured) {
    if (badge) {
      badge.textContent = "configured";
      badge.classList.add("running");
      badge.classList.remove("pending");
    }
    if (keyInput) keyInput.placeholder = "•••••••• (configured)";
  }

  if (status?.status === "pending") {
    statusEl.textContent = status.email
      ? `Waiting for Cursor login (${status.email})…`
      : "Waiting for Cursor login in your browser…";
    if (loginBtn) loginBtn.disabled = true;
    if (importBtn) importBtn.disabled = true;
  } else if (status?.status === "completed" || status?.configured) {
    statusEl.textContent = status.email
      ? `Connected as ${status.email}. API key saved.`
      : "Cursor API key saved.";
    if (loginBtn) loginBtn.disabled = false;
    if (importBtn) importBtn.disabled = false;
  } else if (status?.status === "failed") {
    statusEl.textContent = status.error || "Cursor login failed.";
    if (loginBtn) loginBtn.disabled = false;
    if (importBtn) importBtn.disabled = false;
  } else {
    statusEl.textContent = status?.configured
      ? "Cursor API key is configured."
      : "Sign in with Cursor to mint and store an API key.";
    if (loginBtn) loginBtn.disabled = false;
    if (importBtn) importBtn.disabled = false;
  }

  if (status?.loginUrl && urlWrap && urlEl) {
    urlWrap.classList.remove("hidden");
    urlEl.href = status.loginUrl;
  } else if (urlWrap && urlEl) {
    urlWrap.classList.add("hidden");
    urlEl.removeAttribute("href");
  }
}

function stopCursorLoginPoll() {
  if (cursorLoginPollTimer) {
    clearTimeout(cursorLoginPollTimer);
    cursorLoginPollTimer = null;
  }
}

async function pollCursorLogin() {
  stopCursorLoginPoll();
  try {
    const status = await api("/api/org/cursor-login");
    setCursorLoginUi(status);
    if (status.status === "pending") {
      cursorLoginPollTimer = setTimeout(() => {
        pollCursorLogin().catch((err) => toast(err.message, true));
      }, 1500);
      return;
    }
    if (status.status === "completed" || status.configured) {
      const org = await api("/api/org");
      renderTeamSettings(org);
      setCursorLoginUi(status);
      toast("Cursor API key saved");
    } else if (status.status === "failed") {
      toast(status.error || "Cursor login failed", true);
    }
  } catch (err) {
    toast(err.message, true);
  }
}

/** Hydrated from `/api/org` (`all_providers`, sourced from `bot/lib/providers.ts`). */
let allOrgProviders = [];

function syncProviderRegistry(payload) {
  if (Array.isArray(payload?.all_providers) && payload.all_providers.length) {
    allOrgProviders = payload.all_providers;
  }
}

function providerConfigured(providerId, secrets = orgSecretsSnapshot, settings = teamSettingsSnapshot) {
  const provider = findProviderEntry(providerId);
  if (!provider) return false;
  if (provider.requires_secret === false) {
    const baseUrl = settings?.[providerId]?.base_url || provider.default_base_url || "";
    return Boolean(String(baseUrl).trim());
  }
  return Boolean(secrets?.[provider.secret]);
}

function configuredOrgProviders(secrets = orgSecretsSnapshot, settings = teamSettingsSnapshot) {
  return allOrgProviders.filter((provider) => providerConfigured(provider.id, secrets, settings));
}

function usableOrgProviders(secrets = orgSecretsSnapshot, settings = teamSettingsSnapshot) {
  return allOrgProviders.filter(
    (provider) => orgEnabledProviders.has(provider.id) && providerConfigured(provider.id, secrets, settings),
  );
}

function orgProviderConfigHtml(provider, secrets = orgSecretsSnapshot, settings = teamSettingsSnapshot) {
  if (provider.id === "cursor") {
    const configured = Boolean(secrets.CURSOR_API_KEY);
    return `
      <div class="org-app-config" data-org-provider-config="cursor">
        <div class="item-title">
          <strong>Cursor credentials</strong>
          <span class="badge ${configured ? "running" : "pending"}" data-cursor-secret-status>
            ${configured ? "configured" : "missing"}
          </span>
        </div>
        <p class="meta" data-cursor-login-status>
          ${configured ? "Cursor API key is configured." : "Sign in with Cursor to mint and store an API key."}
        </p>
        <div class="skill-actions">
          <button type="button" class="primary" data-cursor-login>Log in with Cursor</button>
          <button type="button" class="ghost" data-cursor-import>Use signed-in account</button>
        </div>
        <p class="meta hidden" data-cursor-login-url-wrap>
          Browser should open. If not,
          <a data-cursor-login-url href="#" target="_blank" rel="noreferrer">open the Cursor login page</a>.
        </p>
        <label>Or paste CURSOR_API_KEY
          <input data-org-cursor-key type="password" placeholder="${configured ? "•••••••• (configured)" : "sk-…"}" autocomplete="off" />
        </label>
        <div class="form-actions">
          <button type="button" class="primary" data-save-org-provider-config="cursor">Save Cursor</button>
        </div>
      </div>`;
  }
  if (provider.id === "openai") {
    const configured = Boolean(secrets.OPENAI_API_KEY);
    const base = settings.openai?.base_url || "https://api.openai.com/v1";
    return `
      <div class="org-app-config" data-org-provider-config="openai">
        <div class="item-title">
          <strong>OpenAI credentials</strong>
          <span class="badge ${configured ? "running" : "pending"}">${configured ? "configured" : "missing"}</span>
        </div>
        <label>OPENAI_API_KEY
          <input data-org-openai-key type="password" placeholder="${configured ? "•••••••• (configured)" : "sk-…"}" autocomplete="off" />
        </label>
        <label>OpenAI base URL
          <input data-org-openai-base type="text" value="${escapeHtml(base)}" placeholder="https://api.openai.com/v1" />
        </label>
        <p class="meta">Leave the key blank to keep the current value. Enter <span class="mono">-</span> to clear it.</p>
        <div class="form-actions">
          <button type="button" class="primary" data-save-org-provider-config="openai">Save OpenAI</button>
        </div>
      </div>`;
  }
  if (provider.id === "anthropic") {
    const configured = Boolean(secrets.ANTHROPIC_API_KEY);
    const base = settings.anthropic?.base_url || "https://api.anthropic.com";
    return `
      <div class="org-app-config" data-org-provider-config="anthropic">
        <div class="item-title">
          <strong>Anthropic credentials</strong>
          <span class="badge ${configured ? "running" : "pending"}">${configured ? "configured" : "missing"}</span>
        </div>
        <label>ANTHROPIC_API_KEY
          <input data-org-anthropic-key type="password" placeholder="${configured ? "•••••••• (configured)" : "sk-ant-…"}" autocomplete="off" />
        </label>
        <label>Anthropic base URL
          <input data-org-anthropic-base type="text" value="${escapeHtml(base)}" placeholder="https://api.anthropic.com" />
        </label>
        <p class="meta">Leave the key blank to keep the current value. Enter <span class="mono">-</span> to clear it.</p>
        <div class="form-actions">
          <button type="button" class="primary" data-save-org-provider-config="anthropic">Save Anthropic</button>
        </div>
      </div>`;
  }
  if (provider.id === "local") {
    const base = settings.local?.base_url || "http://127.0.0.1:11434/v1";
    const defaultModel = settings.local?.default_model || "";
    const splashBase = settings.local?.splash?.base_url || "http://127.0.0.1:8000/v1";
    const splashDefaultModel =
      settings.local?.splash?.default_model || "incoai/Qwen3.6-35B-A3B-Splash";
    const keyConfigured = Boolean(secrets.LOCAL_API_KEY);
    const normalizedBase = base.trim().replace(/\/$/, "");
    const presets = [
      { id: "ollama", label: "Ollama (localhost:11434)", url: "http://127.0.0.1:11434/v1" },
      { id: "lmstudio", label: "LM Studio (localhost:1234)", url: "http://127.0.0.1:1234/v1" },
      { id: "vllm", label: "vLLM (localhost:8000)", url: "http://127.0.0.1:8000/v1" },
      { id: "llamacpp", label: "llama.cpp (localhost:8080)", url: "http://127.0.0.1:8080/v1" },
    ];
    const matchedPreset = presets.find((p) => p.url === normalizedBase)?.id || "custom";
    const presetOptions = [
      ...presets.map(
        (p) => `<option value="${p.id}" data-url="${p.url}"${matchedPreset === p.id ? " selected" : ""}>${p.label}</option>`,
      ),
      `<option value="custom"${matchedPreset === "custom" ? " selected" : ""}>Custom</option>`,
    ].join("");
  const normalizedSplash = splashBase.trim().replace(/\/$/, "");
  const splashPresets = [
      { id: "splash-cli", label: "splash serve (localhost:8000)", url: "http://127.0.0.1:8000/v1" },
      { id: "lmstudio-bionic", label: "LM Studio Bionic + Splash (1234)", url: "http://127.0.0.1:1234/v1" },
    ];
    const matchedSplash =
      splashPresets.find((p) => p.url === normalizedSplash)?.id || "splash-custom";
    const splashPresetOptions = [
      ...splashPresets.map(
        (p) =>
          `<option value="${p.id}" data-url="${p.url}"${matchedSplash === p.id ? " selected" : ""}>${p.label}</option>`,
      ),
      `<option value="splash-custom"${matchedSplash === "splash-custom" ? " selected" : ""}>Custom</option>`,
    ].join("");
    return `
      <div class="org-app-config" data-org-provider-config="local">
        <div class="item-title">
          <strong>Local model servers</strong>
          <span class="badge running">ready</span>
        </div>
        <p class="meta"><strong>Primary</strong> — GGUF / MLX models in classic LM Studio, Ollama, or vLLM.</p>
        <label>Local platform
          <select data-org-local-platform>
            ${presetOptions}
          </select>
        </label>
        <label>Base URL (OpenAI-compatible)
          <input data-org-local-base type="text" value="${escapeHtml(base)}" placeholder="http://127.0.0.1:1234/v1" />
        </label>
        <label>Default model (optional)
          <input data-org-local-default-model type="text" value="${escapeHtml(defaultModel)}" placeholder="e.g. qwen3.5-2b" />
        </label>
        <p class="meta hidden" data-org-local-test-status></p>
        <div class="form-actions">
          <button type="button" data-test-org-local data-local-backend="lmstudio">Test primary</button>
        </div>
        <hr />
        <p class="meta"><strong>Splash</strong> — Inco <span class="mono">Qwen3.6-35B-A3B-Splash</span> (LM Studio Bionic or <span class="mono">splash serve</span>).</p>
        <label>Splash platform
          <select data-org-local-splash-platform>
            ${splashPresetOptions}
          </select>
        </label>
        <label>Splash base URL
          <input data-org-local-splash-base type="text" value="${escapeHtml(splashBase)}" placeholder="http://127.0.0.1:8000/v1" />
        </label>
        <label>Splash default model (optional)
          <input data-org-local-splash-default-model type="text" value="${escapeHtml(splashDefaultModel)}" placeholder="incoai/Qwen3.6-35B-A3B-Splash" />
        </label>
        <p class="meta hidden" data-org-local-splash-test-status></p>
        <label>LOCAL_API_KEY (optional, both servers)
          <input data-org-local-key type="password" placeholder="${keyConfigured ? "•••••••• (configured)" : "Optional bearer token"}" autocomplete="off" />
        </label>
        <p class="meta">Members pick a Splash model in the Model dropdown; routing follows the model id. Leave key blank to keep current value; enter <span class="mono">-</span> to clear.</p>
        <div class="form-actions">
          <button type="button" data-test-org-local data-local-backend="splash">Test Splash</button>
          <button type="button" class="primary" data-save-org-provider-config="local">Save Local</button>
        </div>
      </div>`;
  }
  return `<div class="org-app-config"><p class="meta">No configuration for this provider.</p></div>`;
}

function renderOrgProviders(settings = {}, secrets = orgSecretsSnapshot) {
  const box = document.getElementById("org-providers-list");
  if (!box) return;
  teamSettingsSnapshot = settings || {};
  orgSecretsSnapshot = secrets || {};
  orgEnabledProviders = new Set(settings.enabled_providers || []);
  const on = [];
  const off = [];
  for (const provider of allOrgProviders) {
    if (orgEnabledProviders.has(provider.id)) on.push(provider);
    else off.push(provider);
  }
  box.innerHTML = [...on, ...off]
    .map((provider) => {
      const enabled = orgEnabledProviders.has(provider.id);
      const configured = providerConfigured(provider.id, orgSecretsSnapshot);
      const settingsOpen = enabled && openOrgProviderSettingsIds.has(provider.id);
      const settingsBtn = enabled
        ? `<button
            type="button"
            class="app-settings-btn ${settingsOpen ? "is-active" : ""}"
            data-open-org-provider-settings="${escapeHtml(provider.id)}"
            aria-label="Configure ${escapeHtml(provider.label)}"
            aria-expanded="${settingsOpen ? "true" : "false"}"
            title="Configure ${escapeHtml(provider.label)}"
          >${appSettingsIconSvg()}</button>`
        : "";
      return `
      <article class="skill-toggle-row ${enabled ? "is-on" : ""} ${settingsOpen ? "is-config-open" : ""}" data-org-provider-id="${escapeHtml(provider.id)}">
        <div class="skill-toggle-main">
          <div class="skill-toggle-copy">
            <div class="item-title">
              <strong>${escapeHtml(provider.label)}</strong>
              ${enabled ? `<span class="badge">on</span>` : ""}
              ${enabled && configured ? `<span class="badge running">configured</span>` : ""}
              ${enabled && !configured ? `<span class="badge pending">needs setup</span>` : ""}
            </div>
            <p class="desc">${escapeHtml(provider.blurb)}</p>
          </div>
          <div class="skill-toggle-controls">
            ${settingsBtn}
            <label class="skill-toggle" title="${enabled ? "Turn off" : "Turn on"}">
              <input
                type="checkbox"
                data-toggle-org-provider="${escapeHtml(provider.id)}"
                ${enabled ? "checked" : ""}
                aria-label="${escapeHtml(provider.label)}"
              />
              <span class="skill-toggle-track" aria-hidden="true"></span>
            </label>
          </div>
        </div>
        ${
          enabled
            ? `<div class="app-settings-panel ${settingsOpen ? "is-open" : ""}" data-org-provider-settings="${escapeHtml(provider.id)}" ${
                settingsOpen ? "" : "hidden"
              }>${orgProviderConfigHtml(provider, orgSecretsSnapshot, teamSettingsSnapshot)}</div>`
            : ""
        }
      </article>`;
    })
    .join("");
  syncOrgDefaultProvider(settings.default_provider);
  if (openOrgProviderSettingsIds.has("cursor")) {
    setCursorLoginUi({
      status: secrets.CURSOR_API_KEY ? "completed" : "idle",
      configured: Boolean(secrets.CURSOR_API_KEY),
    });
  }
}

async function setOrgProviderEnabled(providerId, enabled) {
  const next = new Set(orgEnabledProviders);
  if (enabled) next.add(providerId);
  else {
    next.delete(providerId);
    openOrgProviderSettingsIds.delete(providerId);
  }
  const usable = allOrgProviders.filter((p) => next.has(p.id) && providerConfigured(p.id));
  let defaultProvider = teamSettingsSnapshot.default_provider || "cursor";
  if (!usable.some((p) => p.id === defaultProvider)) {
    defaultProvider = usable[0]?.id || [...next][0] || "cursor";
  }
  const payload = await api("/api/org", {
    method: "PATCH",
    body: JSON.stringify({
      settings: {
        enabled_providers: [...next],
        default_provider: defaultProvider,
      },
    }),
  });
  if (enabled) openOrgProviderSettingsIds.add(providerId);
  orgSecretsSnapshot = payload.secrets || orgSecretsSnapshot;
  teamSettingsSnapshot = payload.organization?.settings || teamSettingsSnapshot;
  orgEnabledProviders = new Set(payload.organization?.settings?.enabled_providers || [...next]);
  renderOrgProviders(payload.organization?.settings || {}, orgSecretsSnapshot);
  const provider = allOrgProviders.find((p) => p.id === providerId) || { id: providerId, label: providerId };
  toast(`${enabled ? "Enabled" : "Disabled"} ${provider.label}`);
  await refresh();
}

function syncOrgDefaultProvider(preferred) {
  const select = document.getElementById("org-default-provider");
  const label = document.getElementById("org-default-provider-label");
  const single = document.getElementById("org-default-provider-single");
  const singleName = document.getElementById("org-default-provider-single-name");
  const hidden = document.getElementById("org-default-provider-hidden");
  if (!select || !label || !single || !singleName || !hidden) return;

  const enabled = usableOrgProviders();
  const preferredId = preferred || select.value || hidden.value || "cursor";
  const selected =
    enabled.find((provider) => provider.id === preferredId)?.id || enabled[0]?.id || "cursor";

  if (enabled.length <= 1) {
    const only = enabled[0] || allOrgProviders[0] || { id: "", label: "" };
    label.classList.add("hidden");
    select.disabled = true;
    select.removeAttribute("required");
    select.name = "";
    hidden.disabled = false;
    hidden.name = "default_provider";
    hidden.value = only.id;
    single.classList.remove("hidden");
    singleName.textContent = only.label;
    return;
  }

  fillProviderSelect(select, enabled, selected);
  label.classList.remove("hidden");
  select.disabled = false;
  select.setAttribute("required", "required");
  select.name = "default_provider";
  hidden.disabled = true;
  hidden.name = "";
  hidden.value = selected;
  single.classList.add("hidden");
}



function renderOrgEnabledApps(enabledIds, secrets = orgSecretsSnapshot, enabledSkillIds = [...orgEnabledSkills]) {
  const box = document.getElementById("org-enabled-apps");
  if (!box) return;
  const enabled = new Set(enabledIds || []);
  const enabledSkills = new Set(enabledSkillIds || []);
  orgEnabledApps = enabled;
  orgEnabledSkills = enabledSkills;
  orgSecretsSnapshot = secrets || {};
  renderWorkspaceAppsNav();
  const skills = [...(catalogState.apps || [])].sort((a, b) =>
    skillDisplayName(a).localeCompare(skillDisplayName(b)),
  );
  const skillmdSkills = [...(catalogState.skills || [])]
    .filter((s) => Boolean(s.source))
    .sort((a, b) => skillDisplayName(a).localeCompare(skillDisplayName(b)));
  const skillsBox = document.getElementById("org-enabled-skills");
  if (skillsBox) {
    if (!skillmdSkills.length) {
      skillsBox.innerHTML = `<p class="empty">No SkillMD skills imported yet. Import them from Super Admin → Skills.</p>`;
    } else {
      const onSkills = skillmdSkills.filter((s) => enabledSkills.has(s.id));
      const offSkills = skillmdSkills.filter((s) => !enabledSkills.has(s.id));
      skillsBox.innerHTML = [...onSkills, ...offSkills]
        .map((skill) => {
          const on = enabledSkills.has(skill.id);
          const label = skillDisplayName(skill);
          return `
          <article class="skill-toggle-row ${on ? "is-on" : ""}" data-org-skill-id="${escapeHtml(skill.id)}">
            <div class="skill-toggle-main">
              <div class="skill-toggle-copy">
                <div class="item-title">
                  <strong>${escapeHtml(label)}</strong>
                  <span class="meta mono">${escapeHtml(skill.source.slug)}</span>
                  ${on ? `<span class="badge running">on</span>` : ""}
                </div>
                <p class="meta">${escapeHtml(skill.description || "")}</p>
              </div>
              <div class="skill-toggle-controls">
                <label class="skill-toggle" title="${on ? "Disable for team" : "Enable for team"}">
                  <input type="checkbox" data-toggle-org-skill="${escapeHtml(skill.id)}" ${on ? "checked" : ""} aria-label="${escapeHtml(label)}" />
                  <span class="skill-toggle-track" aria-hidden="true"></span>
                </label>
              </div>
            </div>
          </article>`;
        })
        .join("");
    }
  }
  if (!skills.length) {
    box.innerHTML = `<p class="empty">No apps in the catalog yet. Add them from the shared library.</p>`;
    return;
  }
  const onApps = [];
  const offApps = [];
  for (const skill of skills) {
    if (enabled.has(skill.id)) onApps.push(skill);
    else offApps.push(skill);
  }
  box.innerHTML = [...onApps, ...offApps]
    .map((skill) => {
      const on = enabled.has(skill.id);
      const label = skillDisplayName(skill);
      const settingsOpen = on && openOrgAppSettingsIds.has(skill.id);
      const configured = orgAppConfigured(skill.id, orgSecretsSnapshot);
      const healthClass = orgAppHealthClass(skill.id, on, configured);
      const attentionBadge = orgAppAttentionBadge(skill.id, on, configured);
      const settingsBtn = on
        ? `<button
            type="button"
            class="app-settings-btn ${settingsOpen ? "is-active" : ""} ${
              healthClass === "is-health-attention" ? "is-attention" : ""
            }"
            data-open-org-app-settings="${escapeHtml(skill.id)}"
            aria-label="Configure ${escapeHtml(label)}"
            aria-expanded="${settingsOpen ? "true" : "false"}"
            title="Configure ${escapeHtml(label)}"
          >${appSettingsIconSvg()}</button>`
        : "";
      return `
      <article class="skill-toggle-row ${on ? "is-on" : ""} ${healthClass} ${
        settingsOpen ? "is-config-open" : ""
      }" data-org-app-id="${escapeHtml(skill.id)}">
        <div class="skill-toggle-main">
          <div class="skill-toggle-copy">
            <div class="item-title">
              <strong>${escapeHtml(label)}</strong>
              ${on ? `<span class="badge">on</span>` : ""}
              ${
                attentionBadge
                  ? attentionBadge
                  : on && configured
                    ? `<span class="badge running">configured</span>`
                    : ""
              }
              ${
                on && !configured && orgAppNeedsCredentials(skill.id) && !attentionBadge
                  ? `<span class="badge pending">needs setup</span>`
                  : ""
              }
            </div>
            <p class="desc">${escapeHtml(skill.description || "")}</p>
          </div>
          <div class="skill-toggle-controls">
            ${settingsBtn}
            <label class="skill-toggle" title="${on ? "Turn off" : "Turn on"}">
              <input
                type="checkbox"
                data-toggle-org-app="${escapeHtml(skill.id)}"
                ${on ? "checked" : ""}
                aria-label="${escapeHtml(label)}"
              />
              <span class="skill-toggle-track" aria-hidden="true"></span>
            </label>
          </div>
        </div>
        ${
          on
            ? `<div class="app-settings-panel ${settingsOpen ? "is-open" : ""}" data-org-app-settings="${escapeHtml(skill.id)}" ${
                settingsOpen ? "" : "hidden"
              }>${renderOrgAppConfigHtml(skill, orgSecretsSnapshot)}</div>`
            : ""
        }
      </article>`;
    })
    .join("");
  afterRenderOrgApps(box);
}

async function setOrgAppEnabled(skillId, enabled) {
  const next = new Set(orgEnabledApps);
  if (enabled) next.add(skillId);
  else {
    next.delete(skillId);
    openOrgAppSettingsIds.delete(skillId);
  }
  const payload = await api("/api/org", {
    method: "PATCH",
    body: JSON.stringify({ settings: { enabled_apps: [...next] } }),
  });
  if (enabled) openOrgAppSettingsIds.add(skillId);
  orgSecretsSnapshot = payload.secrets || orgSecretsSnapshot;
  orgEnabledApps = new Set(payload.organization?.settings?.enabled_apps || [...next]);
  orgEnabledSkills = new Set(payload.organization?.settings?.enabled_skills || [...orgEnabledSkills]);
  renderOrgEnabledApps([...orgEnabledApps], orgSecretsSnapshot, [...orgEnabledSkills]);
  const skill = (catalogState.apps || []).find((s) => s.id === skillId) || { id: skillId };
  toast(`${enabled ? "Enabled" : "Disabled"} ${skillDisplayName(skill)}`);
  await refresh();
}

let marketplaceAppsCache = [];

function marketplaceMatches(app, query) {
  if (!query) return true;
  return [app.id, app.name, app.description, app.package, ...(app.software || []), ...(app.tools || [])]
    .join(" ")
    .toLowerCase()
    .includes(query);
}

function renderMarketplaceList(apps = marketplaceAppsCache) {
  const root = document.getElementById("org-marketplace-list");
  if (!root) return;
  const query = String(document.getElementById("org-marketplace-search")?.value || "")
    .trim()
    .toLowerCase();
  const visible = apps.filter((app) => !app.installed && marketplaceMatches(app, query));
  if (!visible.length) {
    root.innerHTML = `<p class="empty">${
      query ? "No apps match that search." : "No apps available to install. Upload a zip to install one."
    }</p>`;
    return;
  }
  root.innerHTML = visible
    .map((app) => {
      const version = app.available_version || app.installed_version || "";
      return `<article class="item" data-marketplace-app="${escapeHtml(app.id)}">
        <div class="item-title">
          <strong>${escapeHtml(app.name || app.id)}</strong>
          <span class="badge pending">available</span>
          ${version ? `<span class="meta mono">${escapeHtml(version)}</span>` : ""}
        </div>
        <p class="desc">${escapeHtml(app.description || "")}</p>
        <p class="meta mono">${escapeHtml(app.package || `${app.id}.zip`)}</p>
        <div class="row-actions">
          <button type="button" class="primary" data-marketplace-install="${escapeHtml(app.id)}">Install</button>
          <a class="ghost" href="/api/team/${encodeURIComponent(activeOrgId)}/marketplace/apps/${encodeURIComponent(app.id)}/zip">Download zip</a>
        </div>
      </article>`;
    })
    .join("");
}

async function renderMarketplace() {
  const payload = await api("/api/marketplace/apps");
  marketplaceAppsCache = payload.apps || [];
  renderMarketplaceList(marketplaceAppsCache);
}

async function waitForUiRestart() {
  for (let i = 0; i < 40; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      if (res.ok) {
        window.location.reload();
        return;
      }
    } catch {
      // UI is restarting after a package update.
    }
  }
  throw new Error("The app was installed. Refresh the page to finish loading it.");
}

async function finishMarketplaceInstall(payload, label) {
  toast(`${payload.action === "updated" ? "Updated" : "Installed"} ${label}. Disable or delete it from Marketplace or Installed Apps.`);
  if (payload.restart) {
    await waitForUiRestart();
    return;
  }
  await loadCatalog({ force: true });
  if (
    workspaceAppsViewEl &&
    !workspaceAppsViewEl.classList.contains("hidden") &&
    !getActiveWorkspaceAppId()
  ) {
    await renderWorkspaceAppsOverview(workspaceAppsOverviewTab);
    return;
  }
  if (workspaceMarketplaceViewEl && !workspaceMarketplaceViewEl.classList.contains("hidden")) {
    await renderWorkspaceMarketplace(marketplaceBrowseTab, marketplaceBrowseState);
    return;
  }
  await renderMarketplace();
}

async function installMarketplaceApp(id) {
  const payload = await api(`/api/marketplace/apps/${encodeURIComponent(id)}/install`, {
    method: "POST",
    body: "{}",
  });
  await finishMarketplaceInstall(payload, id);
}

async function uploadMarketplaceZip(file) {
  if (!file) return;
  const res = await fetch(`/api/team/${encodeURIComponent(activeOrgId)}/marketplace/upload`, {
    method: "POST",
    headers: { "content-type": "application/zip" },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
  await finishMarketplaceInstall(data, `${data.id} from ${file.name}`);
}

async function setOrgSkillEnabled(skillId, enabled) {
  const next = new Set(orgEnabledSkills);
  if (enabled) next.add(skillId);
  else next.delete(skillId);
  const payload = await api("/api/org", {
    method: "PATCH",
    body: JSON.stringify({ settings: { enabled_skills: [...next] } }),
  });
  orgSecretsSnapshot = payload.secrets || orgSecretsSnapshot;
  orgEnabledSkills = new Set(payload.organization?.settings?.enabled_skills || [...next]);
  orgEnabledApps = new Set(payload.organization?.settings?.enabled_apps || [...orgEnabledApps]);
  renderOrgEnabledApps([...orgEnabledApps], orgSecretsSnapshot, [...orgEnabledSkills]);
  const skill = (catalogState.skills || []).find((s) => s.id === skillId) || { id: skillId };
  toast(`${enabled ? "Enabled" : "Disabled"} ${skillDisplayName(skill)}`);
  await refresh();
}


function renderOrgUsers(users = []) {
  const list = document.getElementById("org-users-list");
  if (!list) return;
  if (!users.length) {
    list.innerHTML = `<p class="empty">No users added yet.</p>`;
    return;
  }
  list.innerHTML = users
    .map(
      (u) => `<div class="item org-user-row" data-org-user="${escapeHtml(u.id)}">
        <div class="item-title">
          <strong>${escapeHtml(u.name || u.email)}</strong>
          <span class="meta">${escapeHtml(u.email)}</span>
        </div>
        <div class="row-actions">
          <select data-org-user-role="${escapeHtml(u.id)}" aria-label="Role for ${escapeHtml(u.name || u.email)}">
            <option value="member" ${u.role === "member" ? "selected" : ""}>Workspace Member</option>
            <option value="org_admin" ${u.role === "org_admin" ? "selected" : ""}>Admin</option>
          </select>
          <button type="button" class="ghost" data-remove-org-user="${escapeHtml(u.id)}">Remove</button>
        </div>
      </div>`,
    )
    .join("");
}

function renderTeamSettings(payload) {
  syncProviderRegistry(payload);
  const org = payload.organization || {};
  const settings = org.settings || {};
  const secrets = payload.secrets || {};
  const providers = payload.providers || state.providers;
  state.providers = providers;
  state.users = payload.users || [];
  state.enabledProviders = settings.enabled_providers || [];
  state.enabledApps = settings.enabled_apps || [];

  document.getElementById("team-settings-name").value = org.name || "";
  document.getElementById("team-settings-description").value = org.description || "";

  orgSecretsSnapshot = secrets;
  teamSettingsSnapshot = settings;
  renderOrgUsers(payload.users || []);
  renderOrgProviders(settings, secrets);

  const enabledApps = settings.enabled_apps || [];
  const enabledSkills = settings.enabled_skills || [];
  loadCatalog({ force: true })
    .then(() => renderOrgEnabledApps(enabledApps, secrets, enabledSkills))
    .catch((err) => toast(err.message, true));

  fillProviderSelect(document.getElementById("create-provider"), providers, providers[0]?.id || "cursor");
  fillProviderSelect(document.getElementById("settings-provider"), providers, providers[0]?.id || "cursor");
}

// Team settings pages: each page shows only its own panel(s) inside #team-settings-view.
// Settings holds the team profile, AI providers, and apps.
const ORG_ADMIN_PAGES = {
  users: { panels: ["org-users-panel"], title: "Users & permissions", navId: "hs-nav-users" },
  onboarding: { panels: ["org-onboarding-panel"], title: "Onboarding", navId: "hs-nav-onboarding" },
  settings: {
    panels: ["org-profile-panel", "org-providers-panel", "org-apps-panel"],
    title: "Settings",
    navId: "hs-nav-settings",
  },
  files: { panels: ["org-files-panel"], title: "File system", navId: "hs-nav-files" },
  marketplace: { panels: ["org-marketplace-panel"], title: "Marketplace", navId: "hs-nav-apps" },
};
const ORG_ADMIN_ALIASES = { profile: "settings", providers: "settings", apps: "settings" };

function updateTeamSettingsNav() {
  const hideOnboarding = isOnboardingDismissed();
  document.querySelectorAll("#hs-workspace-nav [data-team-settings-page]").forEach((link) => {
    const key = link.dataset.teamSettingsPage;
    link.href = workspaceHashFor(`/${key}`);
    if (key === "onboarding") {
      link.classList.toggle("hidden", hideOnboarding);
      link.setAttribute("aria-hidden", hideOnboarding ? "true" : "false");
      if (hideOnboarding) link.setAttribute("tabindex", "-1");
      else link.removeAttribute("tabindex");
    }
  });
}

function onboardingDismissKey(teamId = activeOrgId) {
  return teamId ? `workforce.onboarding.dismissed.${teamId}` : "";
}

function isOnboardingDismissed(teamId = activeOrgId) {
  const key = onboardingDismissKey(teamId);
  if (!key) return false;
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function setOnboardingDismissed(dismissed, teamId = activeOrgId) {
  const key = onboardingDismissKey(teamId);
  if (!key) return;
  try {
    if (dismissed) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch {
    // ignore quota / private mode
  }
}

async function loadOnboardingProgress(payload) {
  const settings = payload.organization?.settings || {};
  const secrets = payload.secrets || orgSecretsSnapshot || {};
  const [membersPayload, workflowsPayload, executionsPayload] = await Promise.all([
    api("/api/members"),
    api("/api/workflows"),
    api("/api/executions"),
  ]);
  const members = membersPayload.members || [];
  const workflows = workflowsPayload.workflows || [];
  const executions = executionsPayload.executions || [];
  const providers = settings.enabled_providers || [];
  const apps = settings.enabled_apps || [];

  const providerConfiguredOk = providers.some((id) => providerConfigured(id, secrets, settings));
  // Cursor may use host login without a team secret.
  const connectDone = providers.length > 0 && (providerConfiguredOk || providers.includes("cursor"));
  const membersExist = members.length > 0;
  const trainDone = members.some((m) => (m.skills || []).length > 0 || Boolean((m.description || "").trim()));
  const workflowAssigned = workflows.some((w) => (w.assigned_members || w.members || []).length > 0);
  const goLiveDone = executions.length > 0 || workflowAssigned;

  const steps = [
    {
      title: "Connect",
      summary: "Enable an AI provider and any apps this team needs.",
      done: connectDone,
      links: [{ href: orgHash("/settings"), label: "Open settings" }],
      checks: [
        { done: providers.length > 0, label: "Enable at least one AI provider" },
        { done: connectDone, label: "Provider ready (credentials or Cursor host login)" },
        { done: apps.length > 0, label: "Enable apps your members will use (optional)" },
      ],
    },
    {
      title: "Train",
      summary: "Create a member and give it a role, instructions, and apps.",
      done: membersExist && trainDone,
      links: [{ href: orgHash("/members"), label: "Open members" }],
      checks: [
        { done: membersExist, label: "Create at least one member" },
        { done: trainDone, label: "Add a description or connect apps on a member" },
      ],
    },
    {
      title: "Go live",
      summary: "Attach workflows and run the first execution.",
      done: goLiveDone,
      links: [{ href: orgHash("/workflows"), label: "Open workflows" }],
      checks: [
        { done: workflowAssigned, label: "Assign a workflow to a member" },
        { done: executions.length > 0, label: "Run a workflow once" },
      ],
    },
  ];

  return {
    steps,
    allDone: steps.every((s) => s.done),
    doneCount: steps.filter((s) => s.done).length,
  };
}

const orgFilesState = {
  files: [],
  total: 0,
  truncated: false,
  query: "",
  selectedPath: "",
  selectedContent: "",
  expandedDirs: new Set(),
  root: "",
  relativeRoot: "",
};

const GH_ICON_DIR =
  '<svg class="gh-tree-icon is-dir" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M1.75 1A1.75 1.75 0 000 2.75v10.5C0 14.216.784 15 1.75 15h12.5A1.75 1.75 0 0016 13.25v-8.5A1.75 1.75 0 0014.25 3H7.5a.25.25 0 01-.2-.1l-.9-1.2C6.07 1.26 5.55 1 5 1H1.75z"/></svg>';
const GH_ICON_FILE =
  '<svg class="gh-tree-icon is-file" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M2 1.75C2 .784 2.784 0 3.75 0h6.586c.464 0 .909.184 1.237.513l2.914 2.914c.329.328.513.773.513 1.237v9.586A1.75 1.75 0 0113.25 16h-9.5A1.75 1.75 0 012 14.25Zm1.75-.25a.25.25 0 00-.25.25v12.5c0 .138.112.25.25.25h9.5a.25.25 0 00.25-.25V6h-2.75A1.75 1.75 0 019 4.25V1.5Zm6.75.062V4.25c0 .138.112.25.25.25h2.688l-.011-.013-2.914-2.914-.013-.011Z"/></svg>';
const GH_ICON_CHEVRON =
  '<svg class="gh-tree-chevron-icon" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M4.427 3.427 6.896 5.896a.25.25 0 0 1 0 .354L4.427 8.719A.25.25 0 0 1 4 8.542V3.604a.25.25 0 0 1 .427-.177Z"/></svg>';

function buildOrgFileTree(files) {
  const root = { name: "", path: "", kind: "dir", children: new Map(), file: null };
  for (const file of files) {
    const parts = file.path.split("/").filter(Boolean);
    let node = root;
    parts.forEach((part, index) => {
      const childPath = parts.slice(0, index + 1).join("/");
      const isFile = index === parts.length - 1;
      if (!node.children.has(part)) {
        node.children.set(part, {
          name: part,
          path: childPath,
          kind: isFile ? "file" : "dir",
          children: new Map(),
          file: isFile ? file : null,
        });
      }
      const child = node.children.get(part);
      if (isFile) {
        child.kind = "file";
        child.file = file;
      }
      node = child;
    });
  }
  return root;
}

function sortedOrgTreeChildren(node) {
  return [...node.children.values()].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

function ensureOrgDirsExpandedFor(path) {
  if (!path) return;
  const parts = path.split("/").filter(Boolean);
  let acc = "";
  for (let i = 0; i < parts.length - 1; i += 1) {
    acc = acc ? `${acc}/${parts[i]}` : parts[i];
    orgFilesState.expandedDirs.add(acc);
  }
}

function renderOrgTreeNodes(node, depth = 0) {
  const level = depth + 1;
  return sortedOrgTreeChildren(node)
    .map((child) => {
      if (child.kind === "dir") {
        const open = orgFilesState.expandedDirs.has(child.path);
        return `
          <div class="gh-tree-group" role="group">
            <button type="button" class="gh-tree-item is-dir${open ? " is-open" : ""}" role="treeitem" aria-expanded="${open}" aria-level="${level}" data-org-toggle-dir="${escapeHtml(child.path)}" style="--level:${level}">
              <span class="gh-tree-spacer" aria-hidden="true"></span>
              <span class="gh-tree-toggle" aria-hidden="true">${GH_ICON_CHEVRON}</span>
              <span class="gh-tree-content">
                <span class="gh-tree-visual" aria-hidden="true">${GH_ICON_DIR}</span>
                <span class="gh-tree-label">${escapeHtml(child.name)}</span>
              </span>
            </button>
            ${open ? `<div class="gh-tree-children">${renderOrgTreeNodes(child, depth + 1)}</div>` : ""}
          </div>`;
      }
      const selected = child.path === orgFilesState.selectedPath;
      return `
        <button type="button" class="gh-tree-item is-file${selected ? " is-selected" : ""}" role="treeitem"${selected ? ' aria-current="true"' : ""} aria-selected="${selected}" aria-level="${level}" data-view-org-file="${escapeHtml(child.path)}" style="--level:${level}" title="${escapeHtml(child.path)}">
          <span class="gh-tree-spacer" aria-hidden="true"></span>
          <span class="gh-tree-toggle is-empty" aria-hidden="true"></span>
          <span class="gh-tree-content">
            <span class="gh-tree-visual" aria-hidden="true">${GH_ICON_FILE}</span>
            <span class="gh-tree-label">${escapeHtml(child.name)}</span>
          </span>
        </button>`;
    })
    .join("");
}

function renderOrgFilePathCrumbs(filePath) {
  const el = document.getElementById("org-file-path-crumbs");
  if (!el) return;
  const repo = orgFilesState.relativeRoot || "team";
  if (!filePath) {
    el.innerHTML = `<span class="gh-crumb-current">${escapeHtml(repo)}</span>`;
    return;
  }
  const parts = filePath.split("/").filter(Boolean);
  const bits = [`<span class="gh-crumb-root">${escapeHtml(repo)}</span>`];
  parts.forEach((part, index) => {
    bits.push(`<span class="gh-crumb-sep">/</span>`);
    if (index === parts.length - 1) {
      bits.push(`<strong class="gh-crumb-current">${escapeHtml(part)}</strong>`);
    } else {
      bits.push(`<span class="gh-crumb-seg">${escapeHtml(part)}</span>`);
    }
  });
  el.innerHTML = bits.join("");
}

function renderOrgConfigFilesList() {
  const listEl = document.getElementById("org-files-list");
  const countEl = document.getElementById("org-file-count");
  if (!listEl) return;

  const query = orgFilesState.query.trim().toLowerCase();
  const visible = query
    ? orgFilesState.files.filter((f) => f.path.toLowerCase().includes(query))
    : orgFilesState.files;

  if (countEl) countEl.textContent = String(visible.length);

  if (!visible.length) {
    listEl.innerHTML = query
      ? `<div class="gh-files-empty">No matching files</div>`
      : `<div class="gh-files-empty">No files found</div>`;
    return;
  }

  if (query) {
    for (const f of visible) ensureOrgDirsExpandedFor(f.path);
  }

  listEl.innerHTML = renderOrgTreeNodes(buildOrgFileTree(visible));
}

function showOrgPreviewPlaceholder(message) {
  const previewMeta = document.getElementById("org-file-preview-meta");
  const previewContent = document.getElementById("org-file-preview-content");
  if (previewMeta) previewMeta.textContent = "";
  renderOrgFilePathCrumbs("");
  if (previewContent) {
    previewContent.innerHTML = `<div class="gh-files-empty">${escapeHtml(message || "Select a file to view its contents.")}</div>`;
  }
}

async function loadOrgConfigFiles() {
  const listEl = document.getElementById("org-files-list");
  const pathEl = document.getElementById("org-files-path-display");
  const relativeEl = document.getElementById("org-files-relative-root");
  const searchEl = document.getElementById("org-file-search");
  if (!listEl) return;

  if (searchEl && searchEl.value !== orgFilesState.query) {
    searchEl.value = orgFilesState.query;
  }

  listEl.innerHTML = `<div class="gh-files-empty">Loading files…</div>`;
  showOrgPreviewPlaceholder("Loading…");

  try {
    const res = await api("/api/org/files");
    orgFilesState.files = res.files || [];
    orgFilesState.total = typeof res.total === "number" ? res.total : orgFilesState.files.length;
    orgFilesState.truncated = Boolean(res.truncated);
    orgFilesState.root = res.root || "";
    orgFilesState.relativeRoot = res.relative_root || "";
    if (pathEl) pathEl.textContent = orgFilesState.root;
    if (relativeEl) relativeEl.textContent = orgFilesState.relativeRoot || "team/…";

    // Expand top-level dirs by default for a PR-like first glance.
    if (orgFilesState.expandedDirs.size === 0) {
      for (const f of orgFilesState.files) {
        const slash = f.path.indexOf("/");
        if (slash > 0) orgFilesState.expandedDirs.add(f.path.slice(0, slash));
      }
    }

    renderOrgConfigFilesList();

    if (orgFilesState.selectedPath) {
      const stillThere = orgFilesState.files.some((f) => f.path === orgFilesState.selectedPath);
      if (stillThere) {
        await viewOrgConfigFile(orgFilesState.selectedPath);
      } else {
        orgFilesState.selectedPath = "";
        showOrgPreviewPlaceholder();
      }
    } else {
      showOrgPreviewPlaceholder();
    }
  } catch (err) {
    listEl.innerHTML = `<div class="gh-files-empty" style="color:#cf222e;">Could not load files: ${escapeHtml(err.message)}</div>`;
    showOrgPreviewPlaceholder("Could not load files.");
  }
}

function highlightOrgYamlValue(raw) {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (/^(true|false|null)$/i.test(trimmed)) return `<span class="pl-c1">${escapeHtml(raw)}</span>`;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return `<span class="pl-c1">${escapeHtml(raw)}</span>`;
  return `<span class="pl-s">${escapeHtml(raw)}</span>`;
}

function highlightOrgCodeLine(line, filePath) {
  const ext = (filePath.split(".").pop() || "").toLowerCase();
  if (!line.trim()) return "&nbsp;";

  if (ext === "md") {
    const escaped = escapeHtml(line);
    if (/^#{1,6}\s/.test(line)) return `<span class="pl-mh">${escaped}</span>`;
    if (/^>\s?/.test(line)) return `<span class="pl-c">${escaped}</span>`;
    return escaped.replace(/`([^`]+)`/g, '<span class="pl-s">`$1`</span>');
  }

  if (ext === "yaml" || ext === "yml") {
    if (/^\s*#/.test(line)) return `<span class="pl-c">${escapeHtml(line)}</span>`;
    const listMatch = line.match(/^(\s*-\s+)(.*)$/);
    if (listMatch) {
      const [, bullet, rest] = listMatch;
      const kv = rest.match(/^([^:#]+?)(\s*:)(\s*)(.*)$/);
      if (kv) {
        return `${escapeHtml(bullet)}<span class="pl-ent">${escapeHtml(kv[1])}</span><span class="pl-smi">${escapeHtml(kv[2])}</span>${kv[3]}${highlightOrgYamlValue(kv[4])}`;
      }
      return `${escapeHtml(bullet)}${highlightOrgYamlValue(rest)}`;
    }
    const kv = line.match(/^(\s*)([^:#\s][^:]*)(\s*:)(\s*)(.*)$/);
    if (kv) {
      return `${kv[1]}<span class="pl-ent">${escapeHtml(kv[2])}</span><span class="pl-smi">${escapeHtml(kv[3])}</span>${kv[4]}${highlightOrgYamlValue(kv[5])}`;
    }
    return escapeHtml(line);
  }

  if (ext === "json") {
    return escapeHtml(line)
      .replace(/&quot;([^&]*)&quot;(\s*:)/g, '<span class="pl-ent">&quot;$1&quot;</span><span class="pl-smi">$2</span>')
      .replace(/:\s*&quot;([^&]*)&quot;/g, ': <span class="pl-s">&quot;$1&quot;</span>')
      .replace(/\b(true|false|null|-?\d+(\.\d+)?)\b/g, '<span class="pl-c1">$1</span>');
  }

  if (/^\s*(\/\/|#|\/\*)/.test(line)) return `<span class="pl-c">${escapeHtml(line)}</span>`;
  return escapeHtml(line);
}

function renderOrgBlobContent(content, filePath = "") {
  const previewContent = document.getElementById("org-file-preview-content");
  if (!previewContent) return;
  const text = content || "";
  const lines = text.length ? text.split("\n") : [""];
  const displayLines =
    lines.length > 1 && lines[lines.length - 1] === "" ? lines.slice(0, -1) : lines;
  const rows = displayLines
    .map((line, i) => {
      const n = i + 1;
      return `<div class="gh-code-row" data-line="${n}">
        <a class="gh-line-number" href="#L${n}" id="L${n}" data-line-number="${n}">${n}</a>
        <span class="gh-code-line">${highlightOrgCodeLine(line, filePath)}</span>
      </div>`;
    })
    .join("");
  previewContent.innerHTML = `<div class="gh-code-table" role="presentation">${rows}</div>`;
}

async function viewOrgConfigFile(filePath) {
  const previewMeta = document.getElementById("org-file-preview-meta");
  const previewContent = document.getElementById("org-file-preview-content");
  if (!previewContent) return;

  orgFilesState.selectedPath = filePath;
  ensureOrgDirsExpandedFor(filePath);
  renderOrgConfigFilesList();
  renderOrgFilePathCrumbs(filePath);

  if (previewMeta) previewMeta.textContent = "Loading…";
  previewContent.innerHTML = `<div class="gh-files-empty">Loading…</div>`;

  try {
    const res = await api(`/api/org/files/content?path=${encodeURIComponent(filePath)}`);
    const rawLines = (res.content || "").split("\n");
    const lineCount =
      rawLines.length > 1 && rawLines[rawLines.length - 1] === ""
        ? rawLines.length - 1
        : Math.max(rawLines.length, 1);
    orgFilesState.selectedContent = res.content || "";
    if (previewMeta) {
      previewMeta.textContent = `${lineCount} lines (${lineCount} loc) · ${formatFileSize(res.size)}`;
    }
    renderOrgBlobContent(orgFilesState.selectedContent, filePath);
  } catch (err) {
    orgFilesState.selectedContent = "";
    if (previewMeta) previewMeta.textContent = "Error";
    previewContent.innerHTML = `<div class="gh-files-empty" style="color:#cf222e;">Could not read file: ${escapeHtml(err.message)}</div>`;
  }
}

function toggleOrgDir(dirPath) {
  if (orgFilesState.expandedDirs.has(dirPath)) orgFilesState.expandedDirs.delete(dirPath);
  else orgFilesState.expandedDirs.add(dirPath);
  renderOrgConfigFilesList();
}

function finishOnboardingAndContinue() {
  const hideAgain = Boolean(document.getElementById("onboarding-dont-show")?.checked);
  if (hideAgain) setOnboardingDismissed(true);
  updateTeamSettingsNav();
  navigate(orgHash(""));
}

async function renderOrgOnboardingPanel(payload) {
  const root = document.getElementById("org-onboarding-body");
  if (!root) return;
  root.innerHTML = `<p class="meta">Loading onboarding…</p>`;

  const { steps, allDone, doneCount } = await loadOnboardingProgress(payload);

  const stepHtml = steps
    .map((step, index) => {
      const checks = step.checks
        .map(
          (c) =>
            `<li class="${c.done ? "is-done" : ""}"><span class="badge ${c.done ? "running" : "pending"}">${c.done ? "done" : "todo"}</span> ${escapeHtml(c.label)}</li>`,
        )
        .join("");
      const links = step.links
        .map((l) => `<a class="ghost small" href="${escapeHtml(l.href)}">${escapeHtml(l.label)}</a>`)
        .join(" ");
      return `
        <article class="onboarding-step ${step.done ? "is-complete" : ""}">
          <header class="onboarding-step-head">
            <span class="badge ${step.done ? "running" : "pending"}">${step.done ? "done" : `step ${index + 1}`}</span>
            <h3>${escapeHtml(step.title)}</h3>
          </header>
          <p class="meta">${escapeHtml(step.summary)}</p>
          <ul class="stack onboarding-checks">${checks}</ul>
          <div class="row gap">${links}</div>
        </article>`;
    })
    .join("");

  root.innerHTML = `
    <p class="meta">${doneCount} of ${steps.length} steps complete</p>
    <div class="onboarding-steps">${stepHtml}</div>
    <div class="onboarding-actions">
      <label class="onboarding-dont-show">
        <input type="checkbox" id="onboarding-dont-show"${allDone ? " checked" : ""} />
        Don’t show onboarding again
      </label>
      <button type="button" class="primary" data-onboarding-continue>Continue to Home</button>
    </div>`;
}

async function showTeamSettings(page = "settings", options = {}) {
  const payload = await api("/api/org");
  let requested = ORG_ADMIN_ALIASES[page] || page || "settings";
  // After "don't show again", onboarding is removed from nav — send deep links to Home.
  if (requested === "onboarding" && isOnboardingDismissed()) {
    history.replaceState(null, "", orgHash(""));
    showHome();
    return;
  }
  const adminPage = ORG_ADMIN_PAGES[requested] ? requested : "settings";
  renderTeamSettings(payload);
  if (adminPage === "onboarding") {
    await renderOrgOnboardingPanel(payload).catch((err) => toast(err.message, true));
  }
  if (adminPage === "files") {
    await loadOrgConfigFiles().catch((err) => toast(err.message, true));
  }
  if (adminPage === "marketplace") {
    await renderMarketplace().catch((err) => toast(err.message, true));
  }
  hideAllViews();
  teamSettingsView.classList.remove("hidden");
  const visible = new Set(ORG_ADMIN_PAGES[adminPage].panels);
  for (const info of Object.values(ORG_ADMIN_PAGES)) {
    for (const id of info.panels) {
      document.getElementById(id)?.classList.toggle("hidden", !visible.has(id));
    }
  }
  setChromeMode("org");
  updateTeamSettingsNav();
  setWorkspaceNavActive(ORG_ADMIN_PAGES[adminPage].navId);
  const orgName = document.getElementById("org-name")?.textContent || "Organization";
  document.title = `${ORG_ADMIN_PAGES[adminPage].title} · ${orgName} · Team`;
  if (options?.scrollTo) {
    requestAnimationFrame(() => {
      document.querySelector(options.scrollTo)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }
}

let memberDetailLoadToken = 0;

async function showMember(id, section = "chat") {
  const sameMemberOpen =
    activeMemberId === id && !memberView.classList.contains("hidden");
  if (activeMemberId && activeMemberId !== id) {
    memberChatScope = "chat";
    memberChatViewMode = "home";
    memberSidebarSearch = "";
    memberSuggestionSetIdx = 0;
    memberChatsCache = [];
    memberChatMessagesCache = [];
    memberChatExpandedTool = null;
    memberChatLastError = null;
    memberChatLiveTools = [];
    activeChatId = null;
    const searchEl = document.getElementById("mw-sidebar-search");
    if (searchEl) searchEl.value = "";
    const noticeBar = document.getElementById("mw-notice-bar");
    if (noticeBar) noticeBar.classList.remove("hidden");
  } else if (!activeMemberId) {
    memberChatViewMode = "home";
  }
  activeMemberSection = section || "chat";
  const chatPage = document.getElementById("member-chat-page");
  if (chatPage) chatPage.dataset.chatMode = memberChatViewMode;
  if (sameMemberOpen) {
    setActiveMemberSection(activeMemberSection);
  }
  delete memberView.dataset.mode;
  const loadToken = ++memberDetailLoadToken;
  const prefetchedDetail =
    prefetchedMemberDetail &&
    prefetchedMemberDetail.orgId === activeOrgId &&
    prefetchedMemberDetail.memberId === id
      ? prefetchedMemberDetail.promise
      : null;
  prefetchedMemberDetail = null;
  const [detail, workflowList] = await Promise.all([
    prefetchedDetail || api(`/api/members/${encodeURIComponent(id)}?executions=0`),
    state.workflows?.length ? Promise.resolve({ workflows: state.workflows }) : api("/api/workflows"),
    state.members?.length ? Promise.resolve() : loadOrgMembers(),
  ]);
  if (loadToken !== memberDetailLoadToken) return;
  state.workflows = workflowList.workflows || [];
  renderMemberDetail(detail);
  hideAllViews();
  memberView.classList.remove("hidden");
  setChromeMode("org");
  setWorkspaceNavActive("hs-nav-members");
  document.title = `${detail.member.name} · Team`;
}

function adminRouteFromHash() {
  const wfMatch = currentPath().match(/^\/admin\/workflows\/([a-z0-9]+(?:-[a-z0-9]+)*)$/);
  if (wfMatch) return { section: "workflow-edit", workflowId: wfMatch[1] };
  const match = currentPath().match(/^\/admin(?:\/(members|workflows|skills|apps))?$/);
  if (!match) return null;
  const section = match[1] || "home";
  return { section };
}

function setAdminSection(section) {
  adminSection = section || "home";
  document.getElementById("admin-home-panel").classList.toggle("hidden", adminSection !== "home");
  document.getElementById("admin-members-panel").classList.toggle("hidden", adminSection !== "members");
  document.getElementById("admin-workflows-panel").classList.toggle("hidden", adminSection !== "workflows");
  document.getElementById("admin-skills-panel").classList.toggle("hidden", adminSection !== "apps");
  document.getElementById("admin-skillmd-panel")?.classList.toggle("hidden", adminSection !== "skills");
  document.querySelectorAll("#hs-super-admin-nav [data-super-admin-page]").forEach((el) => {
    el.classList.toggle("active", el.dataset.superAdminPage === adminSection);
  });

  if (adminSection === "home") {
    document.getElementById("org-name").textContent = "Organizations";
    document.getElementById("org-description").textContent =
      "Pick a team to run its team, or open the shared library.";
    document.title = "Organizations · Team";
  } else if (adminSection === "members") {
    document.getElementById("org-name").textContent = "Member templates";
    document.getElementById("org-description").textContent =
      "Shared starting points every organization can copy when hiring.";
    document.title = "Member templates · Team";
  } else if (adminSection === "workflows") {
    document.getElementById("org-name").textContent = "Workflow templates";
    document.getElementById("org-description").textContent =
      "Prebuilt workflows organizations can copy and customize.";
    document.title = "Workflow templates · Team";
  } else if (adminSection === "skills") {
    document.getElementById("org-name").textContent = "Skills";
    document.getElementById("org-description").textContent =
      "Procedural SKILL.md knowledge imported from SkillMD.";
    document.title = "Skills · Team";
  } else {
    document.getElementById("org-name").textContent = "Apps";
    document.getElementById("org-description").textContent =
      "Shared apps organizations connect to members.";
    document.title = "Apps · Team";
  }
}

function orgHue(id) {
  let hash = 0;
  for (const ch of String(id)) hash = (hash * 31 + ch.charCodeAt(0)) % 360;
  return hash;
}

function orgInitials(name) {
  const words = String(name).trim().split(/[\s-]+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : String(name).slice(0, 2)).toUpperCase();
}

function renderAdminOrgs() {
  const root = document.getElementById("admin-orgs");
  if (!orgList.length) {
    root.innerHTML = `<p class="meta">No organizations yet. Create one to get started.</p>`;
    return;
  }
  root.innerHTML = orgList
    .map(
      (org) => `
      <article class="org-card" style="--org-hue:${orgHue(org.id)}">
        <button type="button" class="org-row" data-open-org="${escapeHtml(org.id)}">
          <span class="org-avatar" aria-hidden="true">${escapeHtml(orgInitials(org.name || org.id))}</span>
          <span class="org-row-text">
            <strong>${escapeHtml(org.name || org.id)}</strong>
            <span class="org-row-desc">${escapeHtml(org.description || "No description yet")}</span>
            <code class="org-row-id">${escapeHtml(org.id)}</code>
          </span>
          <span class="org-row-cta">Open <span aria-hidden="true">→</span></span>
        </button>
        <div class="crud-actions">
          <button type="button" class="ghost" data-edit-org="${escapeHtml(org.id)}">Edit</button>
          <button type="button" class="ghost danger" data-delete-org="${escapeHtml(org.id)}">Delete</button>
        </div>
      </article>`,
    )
    .join("");
}

function renderAdminLibraryDoors() {
  const templates = catalogState.member_templates || [];
  const workflows = catalogState.workflows || [];
  const apps = catalogState.apps || [];
  const defaults = catalogState.defaults || {};
  const wfCountEl = document.getElementById("admin-library-workflows-count");
  if (wfCountEl) wfCountEl.textContent = String(workflows.length);
  const defaultTemplate = templates.find((t) => t.id === defaults.default_member_template);
  document.getElementById("admin-library-members-count").textContent = String(templates.length);
  document.getElementById("admin-library-skills-count").textContent = String(apps.length);
  document.getElementById("admin-library-members-copy").textContent = defaultTemplate
    ? `Default: ${defaultTemplate.name || defaultTemplate.id}`
    : "Starting points for new hires";
  document.getElementById("admin-library-skills-copy").textContent = "Apps members can connect";
}

function renderAdminMembers() {
  const root = document.getElementById("admin-members");
  const templates = catalogState.member_templates || [];
  if (!templates.length) {
    root.innerHTML = `<p class="meta">No member templates yet.</p>`;
    return;
  }
  root.innerHTML = templates
    .map((member) => {
      const badges = [
        `<span class="meta mono">${escapeHtml(member.id)}</span>`,
        member.is_default ? `<span class="badge running">default</span>` : "",
      ]
        .filter(Boolean)
        .join(" ");
      return `
      <article class="item admin-dense-row">
        <div class="admin-dense-main">
          <div class="item-title">
            <strong>${escapeHtml(member.name || member.id)}</strong>
            ${badges}
          </div>
          <p class="meta">${escapeHtml(member.description || "No description")}</p>
        </div>
        <div class="crud-actions">
          <button type="button" class="ghost compact-btn" data-edit-member-template="${escapeHtml(member.id)}">Edit</button>
          <button type="button" class="ghost danger compact-btn" data-delete-member-template="${escapeHtml(member.id)}">Delete</button>
        </div>
      </article>`;
    })
    .join("");
}

function renderAdminSkills() {
  const root = document.getElementById("admin-skills");
  const countEl = document.getElementById("admin-skills-count");
  const filterVal = String(document.getElementById("admin-skills-filter")?.value || "").trim().toLowerCase();
  const allApps = catalogState.apps || [];
  const apps = filterVal
    ? allApps.filter((s) =>
        [s.id, s.name, s.description, ...(s.software || []), ...(s.tools || [])]
          .join(" ")
          .toLowerCase()
          .includes(filterVal),
      )
    : allApps;
  if (countEl) {
    countEl.textContent = filterVal
      ? `${apps.length} of ${allApps.length} apps`
      : `${allApps.length} app${allApps.length === 1 ? "" : "s"}`;
  }
  if (!apps.length) {
    root.innerHTML = `<p class="meta">${filterVal ? "No apps match that filter." : "No apps yet."}</p>`;
  } else {
    root.innerHTML = apps
      .map((skill) => {
        const toolCount = (skill.tools || []).length;
        const procCount = (skill.procedures || []).length;
        const badges = [
          `<span class="meta mono">${escapeHtml(skill.id)}</span>`,
          skill.version ? `<span class="meta mono">${escapeHtml(skill.version)}</span>` : "",
          toolCount ? `<span class="badge">${toolCount} tool${toolCount === 1 ? "" : "s"}</span>` : "",
          procCount ? `<span class="badge">${procCount} proc${procCount === 1 ? "" : "s"}</span>` : "",
        ]
          .filter(Boolean)
          .join(" ");
        return `
      <article class="item admin-dense-row">
        <div class="admin-dense-main">
          <div class="item-title">
            <strong>${escapeHtml(skillDisplayName(skill))}</strong>
            ${badges}
          </div>
          <p class="meta">${escapeHtml(skill.description || "No description")}</p>
        </div>
        <div class="crud-actions">
          <button type="button" class="ghost compact-btn" data-edit-skill="${escapeHtml(skill.id)}">Edit</button>
          <button type="button" class="ghost danger compact-btn" data-delete-skill="${escapeHtml(skill.id)}">Delete</button>
        </div>
      </article>`;
      })
      .join("");
  }

  const skillmdRoot = document.getElementById("admin-skillmd-list");
  if (!skillmdRoot) return;
  const skillmdCountEl = document.getElementById("admin-skillmd-count");
  const skillmdFilter = String(document.getElementById("admin-skillmd-filter")?.value || "").trim().toLowerCase();
  const allImported = (catalogState.skills || []).filter((s) => Boolean(s.source));
  const imported = skillmdFilter
    ? allImported.filter((s) =>
        [s.id, s.name, s.description, s.source?.slug || "", s.source?.license || ""]
          .join(" ")
          .toLowerCase()
          .includes(skillmdFilter),
      )
    : allImported;
  if (skillmdCountEl) {
    skillmdCountEl.textContent = skillmdFilter
      ? `${imported.length} of ${allImported.length} skills`
      : `${allImported.length} skill${allImported.length === 1 ? "" : "s"}`;
  }
  if (!imported.length) {
    skillmdRoot.innerHTML = `<p class="meta">${
      skillmdFilter ? "No imported skills match that filter." : "No SkillMD skills imported yet. Search above to import one."
    }</p>`;
    return;
  }
  skillmdRoot.innerHTML = imported
    .map(
      (skill) => `
      <article class="item admin-dense-row">
        <div class="admin-dense-main">
          <div class="item-title">
            <strong>${escapeHtml(skillDisplayName(skill))}</strong>
            <span class="meta mono">${escapeHtml(skill.source.slug)}</span>
            <span class="badge">${escapeHtml(skill.source.license)}</span>
            <span class="meta mono">@ ${escapeHtml((skill.source.commit_sha || "unknown").slice(0, 7))}</span>
          </div>
          <p class="meta">${escapeHtml(skill.description || "No description")}</p>
        </div>
        <div class="crud-actions">
          <button type="button" class="ghost danger compact-btn" data-delete-skillmd="${escapeHtml(skill.id)}">Remove</button>
        </div>
      </article>`,
    )
    .join("");
}

function parseCsv(value) {
  return String(value || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function resetOrgForm() {
  const form = document.getElementById("new-org-form");
  form.reset();
  document.getElementById("org-editing-id").value = "";
  document.getElementById("new-org-id").disabled = false;
  document.getElementById("org-form-submit").textContent = "Create organization";
  delete document.getElementById("new-org-id").dataset.touched;
}

function openOrgEditor(org) {
  const form = document.getElementById("new-org-form");
  form.classList.remove("hidden");
  document.getElementById("org-editing-id").value = org.id;
  document.getElementById("new-org-name").value = org.name || "";
  document.getElementById("new-org-id").value = org.id;
  document.getElementById("new-org-id").disabled = true;
  document.getElementById("new-org-description").value = org.description || "";
  document.getElementById("org-form-submit").textContent = "Save organization";
  document.getElementById("new-org-name").focus();
}

function resetMemberTemplateForm() {
  const form = document.getElementById("member-template-form");
  form.reset();
  document.getElementById("member-template-editing-id").value = "";
  document.getElementById("member-template-submit").textContent = "Create template";
}

function openMemberTemplateEditor(member) {
  const form = document.getElementById("member-template-form");
  form.classList.remove("hidden");
  document.getElementById("member-template-editing-id").value = member.id;
  form.elements.name.value = member.name || "";
  form.elements.description.value = member.description || "";
  if (form.elements.instructions) form.elements.instructions.value = member.instructions || "";
  document.getElementById("member-template-submit").textContent = "Save template";
  form.elements.name.focus();
}

function renderAdminWorkflows() {
  const root = document.getElementById("admin-workflows");
  if (!root) return;
  const workflows = catalogState.workflows || [];
  if (!workflows.length) {
    root.innerHTML = `<p class="empty">No workflow templates yet.</p>`;
    return;
  }
  root.innerHTML = workflows
    .map((wf) => {
      const stepCount = Array.isArray(wf.steps) ? wf.steps.length : 0;
      const badges = [
        `<span class="meta mono">${escapeHtml(wf.id)}</span>`,
        `<span class="badge">${stepCount} step${stepCount === 1 ? "" : "s"}</span>`,
        wf.app ? `<span class="badge">${escapeHtml(wf.app)}</span>` : "",
      ].join(" ");
      return `
      <article class="item admin-dense-row">
        <div class="admin-dense-main">
          <div class="item-title">
            <strong>${escapeHtml(wf.name || wf.id)}</strong>
            ${badges}
          </div>
          <p class="meta">${escapeHtml(wf.description || "No description.")}</p>
        </div>
        <div class="crud-actions">
          <button type="button" class="ghost compact-btn" data-edit-workflow-template="${escapeHtml(wf.id)}">Edit</button>
          <button type="button" class="ghost danger compact-btn" data-delete-workflow-template="${escapeHtml(wf.id)}">Delete</button>
        </div>
      </article>`;
    })
    .join("");
}

function resetWorkflowTemplateForm() {
  const form = document.getElementById("workflow-template-form");
  if (!form) return;
  form.reset();
  document.getElementById("workflow-template-editing-id").value = "";
  document.getElementById("workflow-template-id").disabled = false;
  document.getElementById("workflow-template-submit").textContent = "Create workflow template";
}

function openWorkflowTemplateEditor(wf) {
  const form = document.getElementById("workflow-template-form");
  if (!form) return;
  form.classList.remove("hidden");
  document.getElementById("workflow-template-editing-id").value = wf.id;
  document.getElementById("workflow-template-id").value = wf.id;
  document.getElementById("workflow-template-id").disabled = true;
  form.elements.name.value = wf.name || "";
  form.elements.description.value = wf.description || "";
  form.elements.steps.value = wf.steps?.length ? JSON.stringify(wf.steps, null, 2) : "";
  document.getElementById("workflow-template-submit").textContent = "Save workflow template";
  form.elements.name.focus();
}

function resetSkillForm() {
  const form = document.getElementById("skill-form");
  form.reset();
  document.getElementById("skill-editing-id").value = "";
  document.getElementById("skill-id").disabled = false;
  document.getElementById("skill-submit").textContent = "Create app";
}

function openSkillEditor(skill) {
  const form = document.getElementById("skill-form");
  form.classList.remove("hidden");
  document.getElementById("skill-editing-id").value = skill.id;
  document.getElementById("skill-id").value = skill.id;
  document.getElementById("skill-id").disabled = true;
  form.elements.name.value = skill.name || "";
  form.elements.description.value = skill.description || "";
  form.elements.software.value = (skill.software || []).join(", ");
  form.elements.tools.value = (skill.tools || []).join(", ");
  form.elements.procedures.value = (skill.procedures || []).join(", ");
  document.getElementById("skill-submit").textContent = "Save app";
  form.elements.name.focus();
}

async function loadOrgs() {
  const payload = await api("/api/team");
  orgList = payload.teams || payload.orgs || [];
  defaultOrgId = payload.default || orgList[0]?.id || null;
  const fromHash = orgRouteFromHash()?.orgId;
  const known = (id) => orgList.some((o) => o.id === id);
  activeOrgId = known(fromHash) ? fromHash : known(activeOrgId) ? activeOrgId : null;
}

const orgPill = document.getElementById("hs-topbar-org-btn");
const orgMenu = document.getElementById("hs-org-menu");

function renderOrgMenu() {
  const list = orgList.length
    ? orgList
        .map(
          (o) =>
            `<a role="menuitem" class="hs-org-menu-item${o.id === activeOrgId ? " active" : ""}" href="/team/${encodeURIComponent(o.id)}">${escapeHtml(o.name || o.id)}</a>`,
        )
        .join("")
    : `<p class="hs-org-menu-empty">No organizations yet</p>`;
  orgMenu.innerHTML = `${list}<a role="menuitem" class="hs-org-menu-item hs-org-menu-all" href="/admin">All organizations</a>`;
}

function closeOrgMenu() {
  orgMenu.classList.add("hidden");
  orgPill.setAttribute("aria-expanded", "false");
}

function positionOrgMenu() {
  const rect = orgPill.getBoundingClientRect();
  orgMenu.style.top = `${rect.bottom + 6}px`;
  orgMenu.style.left = `${rect.left}px`;
}

orgPill?.addEventListener("click", async (event) => {
  event.preventDefault();
  if (!orgMenu.classList.contains("hidden")) {
    closeOrgMenu();
    return;
  }
  try {
    await loadOrgs();
  } catch (err) {
    toast(err.message, true);
  }
  renderOrgMenu();
  positionOrgMenu();
  orgMenu.classList.remove("hidden");
  orgPill.setAttribute("aria-expanded", "true");
});

document.addEventListener("click", (event) => {
  if (!event.target.closest("#hs-org-menu, #hs-topbar-org-btn")) closeOrgMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeOrgMenu();
});
onRouteChange(closeOrgMenu);

async function refreshAdmin(section = adminSection) {
  await loadOrgs();
  catalogState = await api("/api/catalog");
  renderAdminOrgs();
  renderAdminLibraryDoors();
  renderAdminMembers();
  renderAdminWorkflows();
  renderAdminSkills();
  showAdmin();
  setAdminSection(section);
}

async function switchOrg(orgId) {
  activeOrgId = orgId;
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  await refreshOrg();
  notifyWorkspaceAppsOrgChange(orgId);
  refreshStatusWidgets().catch(() => undefined);
}

async function routeFromHash() {
  const hash = currentPath() || (IS_WORKFORCE_HOST ? "/workforce" : "/admin");
  if (IS_WORKFORCE_HOST) {
    if (hash !== "/workforce" && !hash.startsWith("/workforce/")) {
      history.replaceState(null, "", "/workforce");
    }
    activeOrgId = null;
    loadedOrgId = null;
    const section = currentPath() === "/workforce/teams" ? "teams" : "dashboard";
    await showWorkforce(section);
    return;
  }
  if (hash === "/workforce" || hash.startsWith("/workforce/")) {
    navigate("/admin");
    return;
  }
  const adminRoute = adminRouteFromHash();
  if (adminRoute) {
    activeOrgId = null;
    loadedOrgId = null;
    if (adminRoute.section === "workflow-edit" && adminRoute.workflowId) {
      await loadOrgs();
      catalogState = await api("/api/catalog");
      workflowReturnHash = "/admin/workflows";
      await showWorkflow(adminRoute.workflowId, "catalog");
      return;
    }
    await refreshAdmin(adminRoute.section);
    return;
  }
  if (hash === "/") {
    navigate("/admin");
    return;
  }

  const route = orgRouteFromHash();
  if (!route) {
    navigate("/admin");
    return;
  }
  if (!orgList.some((o) => o.id === route.orgId)) {
    await loadOrgs();
  }
  if (!orgList.some((o) => o.id === route.orgId)) {
    toast(`Unknown organization "${route.orgId}"`, true);
    navigate("/admin");
    return;
  }
  // Compare against the org whose data is actually loaded: loadOrgs() already sets activeOrgId from the hash.
  if (route.orgId !== loadedOrgId) {
    await switchOrg(route.orgId);
    return;
  }

  const rest = route.rest;

  // Unified team settings pages: /settings, /users, /files, /onboarding
  const teamSettingsMatch = rest.match(/^\/(settings|users|files|onboarding)$/);
  if (teamSettingsMatch) {
    const scrollTo = pendingSettingsScrollTo;
    pendingSettingsScrollTo = null;
    await showTeamSettings(teamSettingsMatch[1], { scrollTo }).catch((err) => {
      toast(err.message, true);
      navigate(orgHash(""));
      showHome();
    });
    return;
  }

  // Legacy /admin/* and /org/settings redirects to unified team routes
  const legacyAdminMatch = rest.match(
    /^\/admin(?:\/(dashboard|settings|users|onboarding|files|profile|providers|apps|crm))?$|^\/org\/settings$/,
  );
  if (legacyAdminMatch) {
    const legacyPage = rest === "/org/settings" ? "settings" : legacyAdminMatch[1] || "";
    if (!legacyPage || legacyPage === "dashboard" || legacyPage === "crm") {
      history.replaceState(null, "", orgHash(""));
      showHome();
      return;
    }
    const canonicalPage = ORG_ADMIN_ALIASES[legacyPage] || legacyPage;
    const scrollTo = legacyPage === "apps" ? "#org-apps-panel" : null;
    history.replaceState(null, "", orgHash(`/${canonicalPage}`));
    await showTeamSettings(canonicalPage, { scrollTo }).catch((err) => {
      toast(err.message, true);
      navigate(orgHash(""));
      showHome();
    });
    return;
  }

  if (rest === "/members" || rest === "/admin/members") {
    if (rest === "/admin/members") history.replaceState(null, "", orgHash("/members"));
    showMembersPage();
    return;
  }

  if (rest === "/members/new" || rest === "/admin/members/new") {
    if (rest === "/admin/members/new") history.replaceState(null, "", orgHash("/members/new"));
    showMemberEnablePage();
    return;
  }

  if (rest === "/builder") {
    showBuilderPage();
    return;
  }

  if (rest === "/workflows") {
    showWorkflowsPage("assigned");
    return;
  }

  if (rest === "/workflows/available") {
    showWorkflowsPage("available");
    return;
  }

  if (rest === "/executions") {
    showExecutionsPage();
    return;
  }

  if (rest === "/schedules") {
    showSchedulesPage();
    return;
  }

  if (rest === "/marketplace" || rest === "/marketplace/apps") {
    await showWorkspaceMarketplacePage("apps", "installed");
    return;
  }

  if (rest === "/marketplace/install" || rest === "/marketplace/apps/install") {
    await showWorkspaceMarketplacePage("apps", "install");
    return;
  }

  if (rest === "/marketplace/members") {
    await showWorkspaceMarketplacePage("members", "installed");
    return;
  }

  if (rest === "/marketplace/members/install") {
    await showWorkspaceMarketplacePage("members", "install");
    return;
  }

  if (rest === "/marketplace/workflows") {
    await showWorkspaceMarketplacePage("workflows", "installed");
    return;
  }

  if (rest === "/marketplace/workflows/install") {
    await showWorkspaceMarketplacePage("workflows", "install");
    return;
  }

  if (rest === "/apps") {
    await showWorkspaceAppsPage(null, "installed");
    return;
  }

  if (rest === "/apps/install") {
    await showWorkspaceAppsPage(null, "install");
    return;
  }

  const workspaceAppMatch = rest.match(/^\/apps\/([a-z0-9-]+)$/);
  if (workspaceAppMatch) {
    await showWorkspaceAppsPage(workspaceAppMatch[1]);
    return;
  }

  const executionMatch = rest.match(/^\/executions\/(EX-[A-Za-z0-9-]+)$/i);
  if (executionMatch) {
    await showExecutionDetail(executionMatch[1]).catch((err) => {
      toast(err.message, true);
      navigate(orgHash("/executions"));
    });
    return;
  }

  const memberMatch = rest.match(
    /^\/(?:admin\/)?members\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/(chat|workspace|settings|skills|apps|workflows|executions|instructions|logs|analytics|webhook|scheduler))?$/,
  );
  if (memberMatch) {
    const memberId = memberMatch[1];
    const section = memberMatch[2] || "chat";
    if (rest.startsWith("/admin/members/")) {
      history.replaceState(
        null,
        "",
        orgHash(`/members/${encodeURIComponent(memberId)}${memberMatch[2] ? `/${memberMatch[2]}` : ""}`),
      );
    }
    await showMember(memberId, section).catch((err) => {
      console.error("showMember failed", err);
      toast(err.message, true);
      navigate(orgHash("/members"));
    });
    return;
  }

  if (rest === "/workflows/new") {
    showWorkflowNew();
    return;
  }

  const workflowMatch = rest.match(/^\/workflows\/([a-z0-9]+(?:-[a-z0-9]+)*)$/);
  if (workflowMatch) {
    await showWorkflow(workflowMatch[1]).catch((err) => {
      toast(err.message, true);
      navigate(orgHash(""));
      showHome();
    });
    return;
  }
  showHome();
}

let prefetchedMemberDetail = null;
let executionsLoadedOrgId = null;

function memberIdFromRouteRest(rest) {
  const m = String(rest || "").match(/^\/(?:admin\/)?members\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/|$)/);
  return m ? m[1] : null;
}

async function refreshOrg() {
  if (!activeOrgId) {
    await refreshAdmin();
    return;
  }
  const route = orgRouteFromHash();
  const rest = route?.rest || "";
  const isHomeRoute = !rest || rest === "/admin" || rest === "/admin/dashboard";
  const needsCatalogUpfront =
    rest === "/members/new" ||
    rest === "/admin/members/new" ||
    rest === "/apps" ||
    rest.startsWith("/apps/") ||
    rest === "/marketplace" ||
    rest.startsWith("/marketplace/") ||
    rest === "/workflows/new";
  const initialMemberId = memberIdFromRouteRest(rest);

  // Kick off only what the active route needs to paint immediately; prefetch
  // member detail in parallel when landing directly on a member URL.
  if (initialMemberId) {
    const memberPromise = api(`/api/members/${encodeURIComponent(initialMemberId)}?executions=0`);
    memberPromise.catch(() => undefined);
    prefetchedMemberDetail = { orgId: activeOrgId, memberId: initialMemberId, promise: memberPromise };
  } else {
    prefetchedMemberDetail = null;
  }

  const [org, members, workflows, executionsPayload, catalogPayload] = await Promise.all([
    api("/api/org"),
    api("/api/members"),
    api("/api/workflows"),
    isHomeRoute ? api("/api/executions") : Promise.resolve(null),
    needsCatalogUpfront ? api("/api/catalog") : Promise.resolve(null),
  ]);

  syncProviderRegistry(org);
  orgEnabledApps = new Set(org.organization?.settings?.enabled_apps || []);
  orgEnabledSkills = new Set(org.organization?.settings?.enabled_skills || []);
  orgSecretsSnapshot = org.secrets || orgSecretsSnapshot;
  renderWorkspaceAppsNav();
  // Workspace only offers providers the org admin has enabled.
  const enabledProviderIds = new Set(org.organization?.settings?.enabled_providers || []);
  const allProviders = org.providers?.length ? org.providers : state.providers;
  const providers = allProviders.filter((p) => enabledProviderIds.has(p.id));
  state.providers = providers;
  fillProviderSelect(
    document.getElementById("create-provider"),
    providers,
    document.getElementById("create-provider")?.value || org.organization?.settings?.default_provider || "cursor",
  );
  const createProvider =
    document.getElementById("create-provider")?.value ||
    org.organization?.settings?.default_provider ||
    "cursor";

  if (catalogPayload) {
    catalogState = await scopeCatalogToTeam(catalogPayload);
  }

  const orgDisplayName = org.organization?.name || "Team";
  document.getElementById("org-name").textContent = orgDisplayName;
  const topbarOrg = document.getElementById("topbar-org-name");
  if (topbarOrg) topbarOrg.textContent = orgDisplayName;
  document.getElementById("org-description").textContent =
    org.organization?.description || "Manage members, workflows, and live executions.";

  state = {
    members: members.members || [],
    workflows: workflows.workflows || [],
    executions: executionsPayload?.executions || [],
    tasks: [],
    templates: state.templates || [],
    models: state.models?.length
      ? state.models
      : [{ id: defaultModelForProvider(createProvider), label: defaultModelForProvider(createProvider), provider: createProvider }],
    providers,
  };

  state.users = org.users || [];
  state.enabledProviders = org.organization?.settings?.enabled_providers || [];
  state.enabledApps = org.organization?.settings?.enabled_apps || [];
  loadedOrgId = activeOrgId;
  executionsLoadedOrgId = executionsPayload ? activeOrgId : null;
  updateTeamSettingsNav();

  populateMemberFilters();
  renderMembers();
  renderWorkspaceWorkflows();
  if (executionsPayload) {
    renderExecutions();
    renderDashboard();
  }
  fillModelSelect(document.getElementById("create-model"), defaultModelForProvider(createProvider), createProvider);

  // Hydrate secondary org metadata in the background so initial paint is never blocked.
  const hydrateOrgId = activeOrgId;
  Promise.all([
    catalogPayload ? Promise.resolve(null) : api("/api/catalog").catch(() => null),
    api("/api/tasks").catch(() => null),
    api("/api/member-templates").catch(() => null),
    api(`/api/models?provider=${encodeURIComponent(createProvider)}`).catch(() => null),
  ]).then(async ([bgCatalog, bgTasks, bgTemplates, bgModels]) => {
    if (activeOrgId !== hydrateOrgId) return;
    if (bgCatalog) {
      catalogState = await scopeCatalogToTeam(bgCatalog);
      renderWorkspaceAppsNav();
    }
    if (bgTasks) {
      state.tasks = bgTasks.tasks || [];
      renderTasks();
      syncTaskSelects();
    }
    if (bgTemplates) {
      state.templates = bgTemplates.templates || [];
      fillTemplateSelect(state.templates);
    }
    if (bgModels) {
      state.models = bgModels.models || state.models;
      if (bgModels.providers?.length) state.providers = bgModels.providers;
      fillModelSelect(document.getElementById("create-model"), defaultModelForProvider(createProvider), createProvider);
    }
  });

  if (rest) {
    await routeFromHash();
  } else {
    showHome();
  }
}

async function refresh() {
  if (!orgRouteFromHash()) {
    await refreshAdmin();
    return;
  }
  await refreshOrg();
}

async function checkHealth() {
  if (!healthEl) return;
  try {
    await api("/api/health");
    healthEl.textContent = "online";
    healthEl.classList.add("ok");
    healthEl.classList.remove("bad");
  } catch {
    healthEl.textContent = "offline";
    healthEl.classList.add("bad");
    healthEl.classList.remove("ok");
  }
}

document.getElementById("org-user-add-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const fd = new FormData(event.target);
  try {
    const payload = await api("/api/org/users", {
      method: "POST",
      body: JSON.stringify({
        name: String(fd.get("name") || "").trim(),
        email: String(fd.get("email") || "").trim(),
        role: String(fd.get("role") || "member"),
      }),
    });
    event.target.reset();
    renderOrgUsers(payload.users || []);
    toast(`Added ${payload.user.email}`);
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("org-users-list")?.addEventListener("change", async (event) => {
  const select = event.target.closest("[data-org-user-role]");
  if (!select) return;
  const userId = select.dataset.orgUserRole;
  select.disabled = true;
  try {
    const payload = await api(`/api/org/users/${encodeURIComponent(userId)}`, {
      method: "PATCH",
      body: JSON.stringify({ role: select.value }),
    });
    renderOrgUsers(payload.users || []);
    toast("User role updated");
  } catch (err) {
    toast(err.message, true);
    await showTeamSettings("users");
  } finally {
    select.disabled = false;
  }
});

document.getElementById("org-users-list")?.addEventListener("click", async (event) => {
  const btn = event.target.closest("[data-remove-org-user]");
  if (!btn) return;
  const userId = btn.dataset.removeOrgUser;
  btn.disabled = true;
  try {
    const payload = await api(`/api/org/users/${encodeURIComponent(userId)}`, {
      method: "DELETE",
    });
    renderOrgUsers(payload.users || []);
    toast("User removed");
  } catch (err) {
    toast(err.message, true);
    btn.disabled = false;
  }
});

document.getElementById("admin-home-btn")?.addEventListener("click", () => {
  navigate("/admin");
});

document.getElementById("admin-view").addEventListener("click", (event) => {
  const link = event.target.closest("[data-admin-link]");
  if (!link) return;
  const section = link.dataset.adminLink;
  navigate(section === "home" ? "/admin" : `/admin/${section}`);
});

document.getElementById("back-home").addEventListener("click", () => {
  navigate(orgHash(memberBasePath()));
});


document.getElementById("new-org-btn").addEventListener("click", () => {
  const form = document.getElementById("new-org-form");
  const opening = form.classList.contains("hidden");
  resetOrgForm();
  form.classList.toggle("hidden", !opening);
  if (opening) document.getElementById("new-org-name").focus();
});

document.getElementById("cancel-new-org").addEventListener("click", () => {
  document.getElementById("new-org-form").classList.add("hidden");
  resetOrgForm();
});

document.getElementById("new-org-name").addEventListener("input", (event) => {
  const idEl = document.getElementById("new-org-id");
  if (idEl.disabled || idEl.dataset.touched === "1") return;
  idEl.value = event.target.value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
});

document.getElementById("new-org-id").addEventListener("input", (event) => {
  event.target.dataset.touched = "1";
});

document.getElementById("new-org-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const fd = new FormData(form);
  const editingId = String(fd.get("editing_id") || "").trim();
  const id = String(fd.get("id") || editingId || "").trim();
  const payload = {
    name: String(fd.get("name") || "").trim(),
    description: String(fd.get("description") || "").trim(),
  };
  try {
    if (editingId) {
      await api(`/api/team/${encodeURIComponent(editingId)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      toast("Organization updated");
      form.classList.add("hidden");
      resetOrgForm();
      await refreshAdmin("home");
      return;
    }
    await api("/api/team", {
      method: "POST",
      body: JSON.stringify({ id, ...payload }),
    });
    form.classList.add("hidden");
    resetOrgForm();
    toast(`Created ${id}`);
    navigate(`/team/${encodeURIComponent(id)}`);
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("admin-orgs").addEventListener("click", async (event) => {
  const openBtn = event.target.closest("[data-open-org]");
  if (openBtn) {
    navigate(`/team/${encodeURIComponent(openBtn.dataset.openOrg)}`);
    return;
  }
  const editBtn = event.target.closest("[data-edit-org]");
  if (editBtn) {
    const org = orgList.find((item) => item.id === editBtn.dataset.editOrg);
    if (org) openOrgEditor(org);
    return;
  }
  const deleteBtn = event.target.closest("[data-delete-org]");
  if (!deleteBtn) return;
  const orgId = deleteBtn.dataset.deleteOrg;
  if (!confirm(`Delete organization "${orgId}"? This removes its config, chats, and executions.`)) {
    return;
  }
  try {
    await api(`/api/team/${encodeURIComponent(orgId)}`, { method: "DELETE" });
    toast(`Deleted ${orgId}`);
    await refreshAdmin("home");
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("new-member-template-btn").addEventListener("click", () => {
  const form = document.getElementById("member-template-form");
  const opening = form.classList.contains("hidden");
  resetMemberTemplateForm();
  form.classList.toggle("hidden", !opening);
  if (opening) form.elements.name.focus();
});

document.getElementById("cancel-member-template-form").addEventListener("click", () => {
  document.getElementById("member-template-form").classList.add("hidden");
  resetMemberTemplateForm();
});

document.getElementById("member-template-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const fd = new FormData(form);
  const editingId = String(fd.get("editing_id") || "").trim();
  const name = String(fd.get("name") || "").trim();
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const id = editingId || slug || `template-${Date.now()}`;
  const payload = {
    name,
    description: String(fd.get("description") || "").trim(),
    instructions: String(fd.get("instructions") || ""),
    skills: [],
  };
  try {
    if (editingId) {
      await api(`/api/catalog/members/${encodeURIComponent(editingId)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      toast("Template updated");
    } else {
      await api("/api/catalog/members", {
        method: "POST",
        body: JSON.stringify({ id, ...payload }),
      });
      toast(`Created ${id}`);
    }
    form.classList.add("hidden");
    resetMemberTemplateForm();
    await refreshAdmin("members");
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("admin-members").addEventListener("click", async (event) => {
  const editBtn = event.target.closest("[data-edit-member-template]");
  if (editBtn) {
    const member = (catalogState.member_templates || []).find(
      (item) => item.id === editBtn.dataset.editMemberTemplate,
    );
    if (member) openMemberTemplateEditor(member);
    return;
  }
  const deleteBtn = event.target.closest("[data-delete-member-template]");
  if (!deleteBtn) return;
  const id = deleteBtn.dataset.deleteMemberTemplate;
  if (!confirm(`Delete member template "${id}"?`)) return;
  try {
    await api(`/api/catalog/members/${encodeURIComponent(id)}`, { method: "DELETE" });
    toast(`Deleted ${id}`);
    await refreshAdmin("members");
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("new-skill-btn").addEventListener("click", () => {
  const form = document.getElementById("skill-form");
  const opening = form.classList.contains("hidden");
  resetSkillForm();
  form.classList.toggle("hidden", !opening);
  if (opening) form.elements.name.focus();
});

document.getElementById("cancel-skill-form").addEventListener("click", () => {
  document.getElementById("skill-form").classList.add("hidden");
  resetSkillForm();
});

document.getElementById("skill-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const fd = new FormData(form);
  const editingId = String(fd.get("editing_id") || "").trim();
  const id = String(fd.get("id") || editingId || "").trim();
  const payload = {
    name: String(fd.get("name") || "").trim(),
    description: String(fd.get("description") || "").trim(),
    software: parseCsv(fd.get("software")),
    tools: parseCsv(fd.get("tools")),
    procedures: parseCsv(fd.get("procedures")),
  };
  try {
    if (editingId) {
      await api(`/api/catalog/apps/${encodeURIComponent(editingId)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      toast("App updated");
    } else {
      await api("/api/catalog/apps", {
        method: "POST",
        body: JSON.stringify({ id, ...payload }),
      });
      toast(`Created ${id}`);
    }
    form.classList.add("hidden");
    resetSkillForm();
    await refreshAdmin("apps");
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("admin-skills").addEventListener("click", async (event) => {
  const editBtn = event.target.closest("[data-edit-skill]");
  if (editBtn) {
    const skill = (catalogState.apps || []).find((item) => item.id === editBtn.dataset.editSkill);
    if (skill) openSkillEditor(skill);
    return;
  }
  const deleteBtn = event.target.closest("[data-delete-skill]");
  if (!deleteBtn) return;
  const id = deleteBtn.dataset.deleteSkill;
  if (!confirm(`Delete app "${id}"?`)) return;
  try {
    await api(`/api/catalog/apps/${encodeURIComponent(id)}`, { method: "DELETE" });
    toast(`Deleted ${id}`);
    await refreshAdmin("apps");
  } catch (err) {
    toast(err.message, true);
  }
});


document.getElementById("skillmd-search-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const q = String(new FormData(event.currentTarget).get("q") || "").trim();
  if (q) await runSkillMdSearch(q);
});

document.getElementById("skillmd-clear")?.addEventListener("click", () => {
  const input = document.getElementById("skillmd-query");
  if (input) input.value = "";
  const box = document.getElementById("skillmd-results");
  if (box) box.innerHTML = "";
});

document.getElementById("admin-skills-filter")?.addEventListener("input", () => {
  renderAdminSkills();
});

document.getElementById("org-apps-marketplace-link")?.addEventListener("click", (event) => {
  event.preventDefault();
  navigate(workspaceHashFor("/apps/install"));
});

document.getElementById("admin-skillmd-filter")?.addEventListener("input", () => {
  renderAdminSkills();
});

document.getElementById("admin-skillmd-list")?.addEventListener("click", async (event) => {
  const btn = event.target.closest("[data-delete-skillmd]");
  if (!btn) return;
  const id = btn.dataset.deleteSkillmd;
  if (!confirm(`Remove skill "${id}"?`)) return;
  try {
    await api(`/api/catalog/skills/${encodeURIComponent(id)}`, { method: "DELETE" });
    toast(`Removed ${id}`);
    await refreshAdmin("skills");
  } catch (err) {
    toast(err.message, true);
  }
});

async function runSkillMdSearch(q) {
  const box = document.getElementById("skillmd-results");
  box.innerHTML = `<p class="meta">Searching SkillMD…</p>`;
  try {
    const limit = Number(document.getElementById("skillmd-limit")?.value || 10);
    const verifiedOnly = Boolean(document.getElementById("skillmd-verified-only")?.checked);
    const payload = await api(`/api/catalog/skillmd/search?q=${encodeURIComponent(q)}&limit=${encodeURIComponent(limit)}`);
    const results = (payload.results || []).filter((r) => !verifiedOnly || r.verified);
    renderSkillMdResults(results);
  } catch (err) {
    box.innerHTML = `<p class="empty">${escapeHtml(err.message)}</p>`;
  }
}

function renderSkillMdResults(results) {
  const box = document.getElementById("skillmd-results");
  if (!results.length) {
    box.innerHTML = `<p class="empty">No SkillMD skills matched that search.</p>`;
    return;
  }
  box.innerHTML = results
    .map(
      (skill) => `
      <article class="item admin-dense-row">
        <div class="admin-dense-main">
          <div class="item-title">
            <strong>${escapeHtml(skill.title)}</strong>
            <span class="meta mono">${escapeHtml(skill.slug)}</span>
            ${skill.verified ? `<span class="badge running">verified</span>` : ""}
            ${skill.category ? `<span class="badge">${escapeHtml(skill.category)}</span>` : ""}
            ${skill.imported_as ? `<span class="badge">imported</span>` : ""}
          </div>
          <p class="meta">${escapeHtml(skill.description || "No description")}</p>
        </div>
        <div class="crud-actions">
          ${
            skill.imported_as
              ? `<span class="meta mono">${escapeHtml(skill.imported_as)}</span>`
              : `<button type="button" class="primary compact-btn" data-skillmd-import="${escapeHtml(skill.slug)}">Import</button>`
          }
        </div>
      </article>`,
    )
    .join("");
}

document.getElementById("skillmd-results").addEventListener("click", async (event) => {
  const btn = event.target.closest("[data-skillmd-import]");
  if (!btn) return;
  const slug = btn.dataset.skillmdImport;
  btn.disabled = true;
  btn.textContent = "Importing…";
  try {
    const result = await api("/api/catalog/skillmd/import", {
      method: "POST",
      body: JSON.stringify({ slug }),
    });
    toast(`Imported ${result.skill.name} (${result.source.license})`);
    await refreshAdmin("skills");
    await runSkillMdSearch(document.getElementById("skillmd-query").value.trim());
  } catch (err) {
    toast(err.message, true);
    btn.disabled = false;
    btn.textContent = "Import";
  }
});

document.getElementById("org-enabled-skills")?.addEventListener("change", async (event) => {
  const toggle = event.target.closest("[data-toggle-org-skill]");
  if (!toggle) return;
  const skillId = toggle.dataset.toggleOrgSkill;
  const enabled = toggle.checked;
  toggle.disabled = true;
  try {
    await setOrgSkillEnabled(skillId, enabled);
  } catch (err) {
    toggle.checked = !enabled;
    toast(err.message, true);
  } finally {
    toggle.disabled = false;
  }
});

document.getElementById("detail-skillmd-skills")?.addEventListener("change", async (event) => {
  const toggle = event.target.closest("[data-toggle-skill]");
  if (!toggle) return;
  const skillId = toggle.dataset.toggleSkill;
  const enabled = toggle.checked;
  toggle.disabled = true;
  try {
    await setMemberSkillEnabled(skillId, enabled);
  } catch (err) {
    toggle.checked = !enabled;
    toast(err.message, true);
  } finally {
    toggle.disabled = false;
  }
});

document.getElementById("org-enabled-apps").addEventListener("click", async (event) => {
  const settingsBtn = event.target.closest("[data-open-org-app-settings]");
  if (settingsBtn) {
    event.preventDefault();
    const skillId = settingsBtn.dataset.openOrgAppSettings;
    const card = settingsBtn.closest("[data-org-app-id]");
    const panel = card?.querySelector(`[data-org-app-settings="${skillId}"]`);
    if (!panel) return;
    const opening = !panel.classList.contains("is-open");
    panel.classList.toggle("is-open", opening);
    panel.toggleAttribute("hidden", !opening);
    settingsBtn.classList.toggle("is-active", opening);
    settingsBtn.setAttribute("aria-expanded", opening ? "true" : "false");
    card?.classList.toggle("is-config-open", opening);
    if (opening) openOrgAppSettingsIds.add(skillId);
    else openOrgAppSettingsIds.delete(skillId);
    return;
  }

  await handleOrgAppConfigClick(event, {
    onSaved: async (skillId, secrets, toastLabel) => {
      const org = await api("/api/org");
      orgSecretsSnapshot = secrets.configured || org.secrets || {};
      openOrgAppSettingsIds.add(skillId);
      renderOrgEnabledApps(
        org.organization?.settings?.enabled_apps || [...orgEnabledApps],
        orgSecretsSnapshot,
        org.organization?.settings?.enabled_skills || [...orgEnabledSkills],
      );
      toast(toastLabel);
      await refresh();
    },
  });
});

document.getElementById("org-enabled-apps").addEventListener("change", async (event) => {
  const toggle = event.target.closest("[data-toggle-org-app]");
  if (!toggle || orgAppToggleBusy) return;
  const skillId = toggle.dataset.toggleOrgApp;
  const enabled = toggle.checked;
  orgAppToggleBusy = true;
  toggle.disabled = true;
  try {
    await setOrgAppEnabled(skillId, enabled);
  } catch (err) {
    toggle.checked = !enabled;
    toast(err.message, true);
  } finally {
    orgAppToggleBusy = false;
    toggle.disabled = false;
  }
});

document.getElementById("org-profile-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const fd = new FormData(event.currentTarget);
  const usable = usableOrgProviders();
  if (!usable.length) {
    toast("Enable and configure at least one provider first", true);
    return;
  }
  const defaultProvider = String(fd.get("default_provider") || usable[0].id);
  if (!usable.some((p) => p.id === defaultProvider)) {
    toast("Default provider must be enabled and configured", true);
    return;
  }
  try {
    const payload = await api("/api/org", {
      method: "PATCH",
      body: JSON.stringify({
        name: String(fd.get("name") || "").trim(),
        description: String(fd.get("description") || "").trim(),
        settings: {
          default_provider: defaultProvider,
        },
      }),
    });
    renderTeamSettings(payload);
    toast("Team settings saved");
    await refresh();
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("org-providers-list").addEventListener("click", async (event) => {
  const testLocalBtn = event.target.closest("[data-test-org-local]");
  if (testLocalBtn) {
    event.preventDefault();
    const panel = testLocalBtn.closest("[data-org-provider-config='local']");
    const backend = testLocalBtn.dataset.localBackend === "splash" ? "splash" : "lmstudio";
    const baseUrl =
      backend === "splash"
        ? String(panel?.querySelector("[data-org-local-splash-base]")?.value || "").trim()
        : String(panel?.querySelector("[data-org-local-base]")?.value || "").trim();
    const apiKey = String(panel?.querySelector("[data-org-local-key]")?.value || "");
    const statusEl =
      backend === "splash"
        ? panel?.querySelector("[data-org-local-splash-test-status]")
        : panel?.querySelector("[data-org-local-test-status]");
    testLocalBtn.disabled = true;
    if (statusEl) {
      statusEl.classList.remove("hidden");
      statusEl.textContent = "Testing connection…";
    }
    try {
      const result = await api("/api/org/providers/local/test", {
        method: "POST",
        body: JSON.stringify({ base_url: baseUrl, api_key: apiKey, backend }),
      });
      if (result.ok) {
        const preview = (result.models || []).slice(0, 4).join(", ");
        const more = result.count > 4 ? ` (+${result.count - 4} more)` : "";
        const msg = result.count
          ? `Connected — ${result.count} model${result.count === 1 ? "" : "s"} available: ${preview}${more}`
          : "Connected, but no models are currently loaded on this server.";
        if (statusEl) statusEl.textContent = msg;
        toast(result.count ? `Connected (${result.count} models found)` : "Connected (0 models loaded)");
      } else {
        if (statusEl) statusEl.textContent = result.error || "Connection failed.";
        toast(result.error || "Connection failed", true);
      }
    } catch (err) {
      if (statusEl) statusEl.textContent = err.message;
      toast(err.message, true);
    } finally {
      testLocalBtn.disabled = false;
    }
    return;
  }

  const settingsBtn = event.target.closest("[data-open-org-provider-settings]");
  if (settingsBtn) {
    event.preventDefault();
    const providerId = settingsBtn.dataset.openOrgProviderSettings;
    const card = settingsBtn.closest("[data-org-provider-id]");
    const panel = card?.querySelector(`[data-org-provider-settings="${providerId}"]`);
    if (!panel) return;
    const opening = !panel.classList.contains("is-open");
    panel.classList.toggle("is-open", opening);
    panel.toggleAttribute("hidden", !opening);
    settingsBtn.classList.toggle("is-active", opening);
    settingsBtn.setAttribute("aria-expanded", opening ? "true" : "false");
    card?.classList.toggle("is-config-open", opening);
    if (opening) openOrgProviderSettingsIds.add(providerId);
    else openOrgProviderSettingsIds.delete(providerId);
    if (opening && providerId === "cursor") {
      setCursorLoginUi({
        status: orgSecretsSnapshot.CURSOR_API_KEY ? "completed" : "idle",
        configured: Boolean(orgSecretsSnapshot.CURSOR_API_KEY),
      });
    }
    return;
  }

  if (event.target.closest("[data-cursor-login]")) {
    stopCursorLoginPoll();
    setCursorLoginUi({ status: "pending", configured: false });
    toast("Opening Cursor login…");
    try {
      const status = await api("/api/org/cursor-login", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setCursorLoginUi(status);
      if (status.status === "completed" || status.configured) {
        const org = await api("/api/org");
        openOrgProviderSettingsIds.add("cursor");
        renderTeamSettings(org);
        setCursorLoginUi(status);
        toast("Cursor API key saved");
        return;
      }
      if (status.loginUrl) {
        window.open(status.loginUrl, "_blank", "noopener,noreferrer");
      }
      await pollCursorLogin();
    } catch (err) {
      setCursorLoginUi({ status: "failed", error: err.message, configured: false });
      toast(err.message, true);
    }
    return;
  }

  if (event.target.closest("[data-cursor-import]")) {
    stopCursorLoginPoll();
    try {
      const status = await api("/api/org/cursor-login", {
        method: "POST",
        body: JSON.stringify({ mode: "import" }),
      });
      if (!status.imported && !status.configured) {
        toast("No signed-in Cursor account found on this machine", true);
        setCursorLoginUi(status);
        return;
      }
      const org = await api("/api/org");
      openOrgProviderSettingsIds.add("cursor");
      renderTeamSettings(org);
      setCursorLoginUi({ ...status, status: "completed" });
      toast("Imported Cursor login into team secrets");
    } catch (err) {
      toast(err.message, true);
    }
    return;
  }

  const saveBtn = event.target.closest("[data-save-org-provider-config]");
  if (!saveBtn) return;
  const providerId = saveBtn.dataset.saveOrgProviderConfig;
  const panel = saveBtn.closest("[data-org-provider-config]");
  saveBtn.disabled = true;
  try {
    let secretsBody = {};
    let settingsBody = {};
    let toastLabel = "Provider credentials saved";
    if (providerId === "cursor") {
      secretsBody = { CURSOR_API_KEY: String(panel?.querySelector("[data-org-cursor-key]")?.value || "") };
      toastLabel = "Cursor credentials saved";
    } else if (providerId === "openai") {
      secretsBody = { OPENAI_API_KEY: String(panel?.querySelector("[data-org-openai-key]")?.value || "") };
      settingsBody = {
        openai: { base_url: String(panel?.querySelector("[data-org-openai-base]")?.value || "").trim() },
      };
      toastLabel = "OpenAI credentials saved";
    } else if (providerId === "anthropic") {
      secretsBody = { ANTHROPIC_API_KEY: String(panel?.querySelector("[data-org-anthropic-key]")?.value || "") };
      settingsBody = {
        anthropic: { base_url: String(panel?.querySelector("[data-org-anthropic-base]")?.value || "").trim() },
      };
      toastLabel = "Anthropic credentials saved";
    } else if (providerId === "local") {
      secretsBody = { LOCAL_API_KEY: String(panel?.querySelector("[data-org-local-key]")?.value || "") };
      settingsBody = {
        local: {
          base_url: String(panel?.querySelector("[data-org-local-base]")?.value || "").trim(),
          default_model: String(panel?.querySelector("[data-org-local-default-model]")?.value || "").trim(),
          splash: {
            base_url: String(panel?.querySelector("[data-org-local-splash-base]")?.value || "").trim(),
            default_model: String(
              panel?.querySelector("[data-org-local-splash-default-model]")?.value || "",
            ).trim(),
          },
        },
      };
      toastLabel = "Local provider settings saved";
    } else {
      return;
    }
    if (Object.keys(settingsBody).length) {
      await api("/api/org", {
        method: "PATCH",
        body: JSON.stringify({ settings: settingsBody }),
      });
    }
    const secrets = await api("/api/org/secrets", {
      method: "PUT",
      body: JSON.stringify(secretsBody),
    });
    const org = await api("/api/org");
    openOrgProviderSettingsIds.add(providerId);
    renderTeamSettings({ ...org, secrets: secrets.configured || org.secrets });
    toast(toastLabel);
    await refresh();
  } catch (err) {
    toast(err.message, true);
  } finally {
    saveBtn.disabled = false;
  }
});

document.getElementById("org-providers-list").addEventListener("input", (event) => {
  const baseInput = event.target.closest("[data-org-local-base]");
  if (baseInput) {
    const panel = baseInput.closest("[data-org-provider-config='local']");
    const platformSelect = panel?.querySelector("[data-org-local-platform]");
    if (platformSelect) {
      const normalized = baseInput.value.trim().replace(/\/$/, "");
      const match = [...platformSelect.options].find((opt) => opt.dataset?.url === normalized);
      platformSelect.value = match ? match.value : "custom";
    }
    return;
  }
  const splashBaseInput = event.target.closest("[data-org-local-splash-base]");
  if (splashBaseInput) {
    const panel = splashBaseInput.closest("[data-org-provider-config='local']");
    const platformSelect = panel?.querySelector("[data-org-local-splash-platform]");
    if (platformSelect) {
      const normalized = splashBaseInput.value.trim().replace(/\/$/, "");
      const match = [...platformSelect.options].find((opt) => opt.dataset?.url === normalized);
      platformSelect.value = match ? match.value : "splash-custom";
    }
  }
});

document.getElementById("org-providers-list").addEventListener("change", async (event) => {
  const platformSelect = event.target.closest("[data-org-local-platform]");
  if (platformSelect) {
    const panel = platformSelect.closest("[data-org-provider-config='local']");
    const baseInput = panel?.querySelector("[data-org-local-base]");
    const selectedOption = platformSelect.options[platformSelect.selectedIndex];
    const presetUrl = selectedOption?.dataset?.url;
    if (baseInput && presetUrl) {
      baseInput.value = presetUrl;
    }
    return;
  }

  const splashPlatformSelect = event.target.closest("[data-org-local-splash-platform]");
  if (splashPlatformSelect) {
    const panel = splashPlatformSelect.closest("[data-org-provider-config='local']");
    const baseInput = panel?.querySelector("[data-org-local-splash-base]");
    const selectedOption = splashPlatformSelect.options[splashPlatformSelect.selectedIndex];
    const presetUrl = selectedOption?.dataset?.url;
    if (baseInput && presetUrl) {
      baseInput.value = presetUrl;
    }
    return;
  }

  const toggle = event.target.closest("[data-toggle-org-provider]");
  if (!toggle || orgProviderToggleBusy) return;
  const providerId = toggle.dataset.toggleOrgProvider;
  const enabled = toggle.checked;
  orgProviderToggleBusy = true;
  toggle.disabled = true;
  try {
    await setOrgProviderEnabled(providerId, enabled);
  } catch (err) {
    toggle.checked = !enabled;
    toast(err.message, true);
  } finally {
    orgProviderToggleBusy = false;
    toggle.disabled = false;
  }
});

document.getElementById("toggle-member-form")?.addEventListener("click", () => {
  openMemberWizard();
});
document.getElementById("cancel-member-form")?.addEventListener("click", () => {
  closeMemberWizard();
});
document.getElementById("back-from-new-member")?.addEventListener("click", () => {
  closeMemberWizard();
});

document.getElementById("toggle-task-form")?.addEventListener("click", () => {
  syncTaskSelects();
  taskForm?.classList.remove("hidden");
});
document.getElementById("cancel-task-form")?.addEventListener("click", () => {
  taskForm?.classList.add("hidden");
  taskForm?.reset();
});

mwEls.roleGrid?.addEventListener("click", (event) => {
  const groupBtn = event.target.closest("[data-mw-role-group]");
  if (groupBtn) {
    memberWizardState.roleGroupId = groupBtn.dataset.mwRoleGroup || null;
    memberWizardState.roleChosen = false;
    memberWizardState.roleId = "";
    // Custom group only has blank — select it immediately.
    if (memberWizardState.roleGroupId === "custom") {
      memberWizardState.roleChosen = true;
      memberWizardState.roleId = "";
      applyMemberWizardRoleDefaults("");
    }
    renderMemberWizard();
    return;
  }
  const btn = event.target.closest("[data-mw-role]");
  if (!btn) return;
  memberWizardState.roleChosen = true;
  memberWizardState.roleId = btn.dataset.mwRole || "";
  applyMemberWizardRoleDefaults(memberWizardState.roleId);
  renderMemberWizard();
});

mwEls.roleGroupBar?.addEventListener("click", (event) => {
  if (!event.target.closest("[data-mw-change-group]")) return;
  memberWizardState.roleGroupId = null;
  memberWizardState.roleChosen = false;
  memberWizardState.roleId = "";
  renderMemberWizard();
});

mwEls.name?.addEventListener("input", () => {
  memberWizardState.name = mwEls.name.value;
  memberWizardState.nameFromRole = false;
  updateMemberWizardNav();
});

mwEls.description?.addEventListener("input", () => {
  memberWizardState.description = mwEls.description.value;
  memberWizardState.descriptionFromRole = false;
  updateMemberWizardNav();
});

mwEls.appGrid?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-mw-app]");
  if (!btn) return;
  const id = btn.dataset.mwApp;
  if (memberWizardState.apps.has(id)) memberWizardState.apps.delete(id);
  else memberWizardState.apps.add(id);
  renderMemberWizardApps();
});

mwEls.selectedSkills?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-mw-remove-skill]");
  if (!btn) return;
  memberWizardState.skills.delete(btn.dataset.mwRemoveSkill);
  renderMemberWizardSkills();
});

mwEls.skillSearch?.addEventListener("input", () => {
  renderMemberWizardSkillSuggestions(mwEls.skillSearch.value);
});

mwEls.skillSearch?.addEventListener("keydown", (event) => {
  const options = [
    ...mwEls.skillSuggestions.querySelectorAll(
      ".member-wizard-skill-suggestion[data-mw-add-skill], .member-wizard-skill-suggestion[data-mw-create-skill]",
    ),
  ];
  if (!options.length) {
    if (event.key === "Enter" && mwEls.skillSearch.value.trim().length >= 2) {
      event.preventDefault();
      void createAndAddMemberWizardSkill(mwEls.skillSearch.value);
    }
    return;
  }
  const activeIndex = options.findIndex((el) => el.classList.contains("is-active"));
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const next =
      event.key === "ArrowDown"
        ? (activeIndex + 1) % options.length
        : (activeIndex - 1 + options.length) % options.length;
    options.forEach((el, i) => el.classList.toggle("is-active", i === next));
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    const active = options[activeIndex >= 0 ? activeIndex : 0];
    if (active?.dataset.mwAddSkill) {
      void addMemberWizardSkill(active.dataset.mwAddSkill);
    } else if (active?.dataset.mwCreateSkill) {
      void createAndAddMemberWizardSkill(active.dataset.mwCreateSkill);
    }
    return;
  }
  if (event.key === "Escape") {
    renderMemberWizardSkillSuggestions("");
  }
});

mwEls.skillSuggestions?.addEventListener("click", (event) => {
  const createBtn = event.target.closest("[data-mw-create-skill]");
  if (createBtn) {
    void createAndAddMemberWizardSkill(createBtn.dataset.mwCreateSkill);
    return;
  }
  const btn = event.target.closest("[data-mw-add-skill]");
  if (!btn) return;
  void addMemberWizardSkill(btn.dataset.mwAddSkill);
});

document.addEventListener("click", (event) => {
  if (!mwEls.skillSearch || !mwEls.skillSuggestions) return;
  if (!mwEls.skillSearch.contains(event.target) && !mwEls.skillSuggestions.contains(event.target)) {
    mwEls.skillSuggestions.hidden = true;
    mwEls.skillSearch.setAttribute("aria-expanded", "false");
  }
});

mwEls.workflowFilterChips?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-mw-filter-app]");
  if (!btn) return;
  memberWizardState.workflowAppFilter = btn.dataset.mwFilterApp || null;
  renderMemberWizardWorkflows();
});

mwEls.workflowGrid?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-mw-workflow]");
  if (!btn) return;
  const id = btn.dataset.mwWorkflow;
  if (memberWizardState.workflows.has(id)) memberWizardState.workflows.delete(id);
  else memberWizardState.workflows.add(id);
  renderMemberWizardWorkflows();
});

mwEls.back?.addEventListener("click", () => goMemberWizard(-1));
mwEls.next?.addEventListener("click", () => goMemberWizard(1));

taskForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const fd = new FormData(taskForm);
  const delegate = String(fd.get("delegate_to") || "");
  try {
    await api("/api/tasks", {
      method: "POST",
      body: JSON.stringify({
        execution_id: fd.get("execution_id"),
        member_id: fd.get("member_id"),
        title: fd.get("title"),
        delegate_to: delegate || null,
        requested_by: delegate ? fd.get("member_id") : null,
      }),
    });
    taskForm.reset();
    taskForm.classList.add("hidden");
    toast("Task assigned");
    await refresh();
  } catch (err) {
    toast(err.message, true);
  }
});

async function duplicateMemberById(sourceId) {
  const created = await api(`/api/members/${encodeURIComponent(sourceId)}/duplicate`, {
    method: "POST",
    body: "{}",
  });
  toast(`Duplicated as ${created.member.name}`);
  await refresh();
  navigate(orgHash(`${memberBasePath()}/${created.member.id}/settings`));
}

membersEl.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-open-member]");
  if (!btn) return;
  navigate(orgHash(`${memberBasePath()}/${btn.dataset.openMember}/${activeMemberSection || "chat"}`));
});

document.getElementById("duplicate-member-btn").addEventListener("click", () => {
  if (!activeMemberId) return;
  duplicateMemberById(activeMemberId).catch((err) => toast(err.message, true));
});

document.getElementById("emp-exec-search")?.addEventListener("input", (event) => {
  memberExecFilters.search = String(event.target.value || "");
  renderMemberExecutions(memberExecutionsCache);
});

document.getElementById("emp-exec-status")?.addEventListener("change", (event) => {
  memberExecFilters.status = String(event.target.value || "");
  renderMemberExecutions(memberExecutionsCache);
});

document.getElementById("emp-exec-sort")?.addEventListener("change", (event) => {
  memberExecFilters.sort = String(event.target.value || "created_desc");
  renderMemberExecutions(memberExecutionsCache);
});

document.getElementById("emp-exec-clear")?.addEventListener("click", () => {
  memberExecFilters.search = "";
  memberExecFilters.status = "";
  memberExecFilters.sort = "created_desc";
  renderMemberExecutions(memberExecutionsCache);
});

document.getElementById("detail-executions")?.addEventListener("click", (event) => {
  const th = event.target.closest?.("[data-exec-sort-col]");
  if (!th) return;
  const col = th.getAttribute("data-exec-sort-col");
  const map = {
    created: memberExecFilters.sort === "created_desc" ? "created_asc" : "created_desc",
    updated: "updated_desc",
    duration: memberExecFilters.sort === "duration_desc" ? "duration_asc" : "duration_desc",
    cost: memberExecFilters.sort === "cost_desc" ? "cost_asc" : "cost_desc",
    status: "status",
    workflow: "workflow",
  };
  if (!map[col]) return;
  memberExecFilters.sort = map[col];
  renderMemberExecutions(memberExecutionsCache);
});

document.getElementById("member-logs-type-filter")?.addEventListener("change", (event) => {
  const value = String(event.target.value || "all");
  memberLogsTypeFilter = [
    "all",
    "from-members",
    "own",
    "action",
    "info",
    "error",
  ].includes(value)
    ? value
    : "all";
  renderMemberLogs(memberLogsCache, { force: true });
});

document.getElementById("member-logs-search")?.addEventListener("input", (event) => {
  memberLogsSearch = String(event.target.value || "");
  renderMemberLogs(memberLogsCache, { force: true });
});

document.getElementById("member-logs-clear")?.addEventListener("click", () => {
  memberLogsSearch = "";
  memberLogsTypeFilter = "all";
  renderMemberLogs(memberLogsCache, { force: true });
});

document.getElementById("detail-logs")?.addEventListener("click", async (event) => {
  const toggle = event.target.closest?.("[data-log-toggle]");
  if (toggle) {
    const id = toggle.getAttribute("data-log-toggle");
    if (!id) return;
    if (memberLogsExpandedIds.has(id)) memberLogsExpandedIds.delete(id);
    else memberLogsExpandedIds.add(id);
    renderMemberLogs(memberLogsCache, { force: true });
    return;
  }
  const chatBtn = event.target.closest?.("[data-open-log-chat]");
  if (chatBtn && activeMemberId) {
    const chatId = chatBtn.getAttribute("data-open-log-chat");
    if (!chatId) return;
    activeChatId = chatId;
    try {
      setActiveMemberSection("chat");
      const targetUrl = window.location.pathname.replace(/\/logs\/?$/, "/chat");
      if (window.location.pathname !== targetUrl) {
        history.pushState(null, "", targetUrl);
      }
      const [detail, full] = await Promise.all([
        api(`/api/members/${encodeURIComponent(activeMemberId)}`),
        api(`/api/members/${encodeURIComponent(activeMemberId)}/chats/${encodeURIComponent(chatId)}`),
      ]);
      renderChatList(detail.chats || []);
      renderChatMessages(full.chat.messages || []);
    } catch (err) {
      toast(err.message, true);
    }
  }
});

document.getElementById("detail-section-select").addEventListener("change", (event) => {
  if (!activeMemberId) return;
  const target = event.target.value;
  if (target === "chat") setMemberChatViewMode("home");
  navigate(orgHash(`${memberBasePath()}/${activeMemberId}/${target}`));
});

document.getElementById("mw-sidebar")?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-section-link]");
  if (!btn || !activeMemberId) return;
  const section = btn.dataset.sectionLink;
  if (section === "chat") {
    setMemberChatViewMode("home");
  }
  navigate(orgHash(`${memberBasePath()}/${activeMemberId}/${section}`));
});

document.getElementById("mw-sidebar-toggle")?.addEventListener("click", () => {
  document.getElementById("mw-sidebar")?.classList.toggle("collapsed");
});

document.getElementById("mw-more-toggle")?.addEventListener("click", () => {
  const panel = document.getElementById("mw-more-panel");
  const toggle = document.getElementById("mw-more-toggle");
  if (!panel || !toggle) return;
  const isOpen = panel.classList.toggle("open");
  toggle.setAttribute("aria-expanded", String(isOpen));
});

document.getElementById("mw-sidebar-search")?.addEventListener("input", (event) => {
  memberSidebarSearch = event.target.value || "";
  renderChatList();
});

document.addEventListener("keydown", (event) => {
  if (
    (event.metaKey || event.ctrlKey) &&
    event.key.toLowerCase() === "k" &&
    !memberView.classList.contains("hidden")
  ) {
    event.preventDefault();
    document.getElementById("mw-sidebar")?.classList.remove("collapsed");
    document.getElementById("mw-sidebar-search")?.focus();
  }
});

document.getElementById("mw-breadcrumb")?.addEventListener("click", (event) => {
  if (!event.target.closest("#mw-crumb-home") || !activeMemberId) return;
  setMemberChatViewMode("home");
  if (activeMemberSection !== "chat") {
    navigate(orgHash(`${memberBasePath()}/${activeMemberId}/chat`));
  }
});

document.getElementById("mw-topbar-new-chat-btn")?.addEventListener("click", () => {
  if (!activeMemberId) return;
  setMemberChatViewMode("home");
  if (activeMemberSection !== "chat") {
    navigate(orgHash(`${memberBasePath()}/${activeMemberId}/chat`));
  }
  setTimeout(() => document.getElementById("mw-hero-input")?.focus(), 40);
});

document.getElementById("mw-topbar-history-btn")?.addEventListener("click", () => {
  if (!activeMemberId) return;
  setMemberChatViewMode("home");
  if (activeMemberSection !== "chat") {
    navigate(orgHash(`${memberBasePath()}/${activeMemberId}/chat`));
  }
  setTimeout(() => {
    document.getElementById("mw-home-recent-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, 40);
});

document.getElementById("mw-topbar-settings-btn")?.addEventListener("click", () => {
  if (!activeMemberId) return;
  navigate(orgHash(`${memberBasePath()}/${activeMemberId}/settings`));
});

document.getElementById("mw-runtime-card")?.addEventListener("click", () => {
  if (!activeMemberId) return;
  const target = isOrgAdmin() ? "settings" : "workspace";
  navigate(orgHash(`${memberBasePath()}/${activeMemberId}/${target}`));
});

document.getElementById("mw-hero-apps-chip")?.addEventListener("click", () => {
  if (!activeMemberId) return;
  navigate(orgHash(`${memberBasePath()}/${activeMemberId}/${isOrgAdmin() ? "apps" : "workspace"}`));
});

document.getElementById("mw-hero-model-chip")?.addEventListener("click", () => {
  if (!activeMemberId) return;
  navigate(orgHash(`${memberBasePath()}/${activeMemberId}/settings`));
});

document.getElementById("mw-callout-manage-apps")?.addEventListener("click", () => {
  if (!activeMemberId) return;
  navigate(orgHash(`${memberBasePath()}/${activeMemberId}/apps`));
});

document.getElementById("mw-notice-bar")?.addEventListener("click", (event) => {
  if (event.target.closest("#mw-notice-analytics-btn") && activeMemberId) {
    navigate(orgHash(`${memberBasePath()}/${activeMemberId}/analytics`));
  }
  if (event.target.closest("#mw-notice-dismiss")) {
    document.getElementById("mw-notice-bar")?.classList.add("hidden");
  }
});

document.getElementById("mw-suggestions-row")?.addEventListener("click", (event) => {
  const shuffle = event.target.closest("#mw-shuffle-suggestions");
  if (shuffle) {
    memberSuggestionSetIdx += 1;
    renderMemberHomeSuggestions();
    return;
  }
  const pill = event.target.closest("[data-mw-suggestion]");
  if (pill) {
    startChatFromHome(pill.dataset.mwSuggestion || "").catch((err) => toast(err.message, true));
  }
});

document.getElementById("mw-hero-input")?.addEventListener("input", () => {
  syncComposerSendReady(document.getElementById("mw-hero-input"), document.getElementById("mw-hero-send"));
});

document.getElementById("mw-hero-input")?.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    document.getElementById("mw-hero-form")?.requestSubmit();
  }
});

document.getElementById("mw-hero-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!activeMemberId || chatBusy) return;
  const input = document.getElementById("mw-hero-input");
  const raw = input?.value || "";
  if (!raw.trim()) {
    input?.focus();
    return;
  }
  if (input) input.value = "";
  syncComposerSendReady(input, document.getElementById("mw-hero-send"));
  await startChatFromHome(raw);
});

document.getElementById("mw-home-recent-list")?.addEventListener("click", async (event) => {
  const btn = event.target.closest("[data-open-chat]");
  if (!btn || !activeMemberId) return;
  try {
    await openMemberChatThread(btn.dataset.openChat);
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("create-provider")?.addEventListener("change", async (event) => {
  const provider = event.target.value || "cursor";
  try {
    await loadModelsForProvider(provider);
    fillModelSelect(document.getElementById("create-model"), defaultModelForProvider(provider), provider);
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("settings-provider").addEventListener("change", async (event) => {
  const provider = event.target.value || "cursor";
  const hint = document.getElementById("settings-provider-hint");
  if (hint) hint.textContent = providerHint(provider);
  try {
    await loadModelsForProvider(provider);
    fillModelSelect(document.getElementById("settings-model"), defaultModelForProvider(provider), provider);
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("member-settings-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!activeMemberId) return;
  const saveBtn = document.getElementById("settings-save");
  const form = event.currentTarget;
  const fd = new FormData(form);
  saveBtn.disabled = true;
  saveBtn.textContent = "Saving…";
  try {
    await api(`/api/members/${encodeURIComponent(activeMemberId)}`, {
      method: "PATCH",
      body: JSON.stringify({
        name: String(fd.get("name") || "").trim(),
        provider: String(fd.get("provider") || "cursor").trim(),
        model: String(fd.get("model") || "auto").trim(),
        description: String(fd.get("description") || "").trim(),
        // Autonomous delegation is disabled for now; keep it off on every save.
        autonomous: false,
      }),
    });
    toast("Settings saved");
    await showMember(activeMemberId, "settings");
    await refresh();
  } catch (err) {
    toast(err.message, true);
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = "Save settings";
  }
});

function syncMemberInstructionEditor() {
  const isAgents = memberActiveInstructionFile === "agents_md";
  document.querySelectorAll("[data-instr-file]").forEach((btn) => {
    const active = btn.getAttribute("data-instr-file") === memberActiveInstructionFile;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  const field = document.getElementById("detail-instructions");
  if (field) {
    field.value = isAgents
      ? memberInstructionDocs.agents_md || ""
      : memberInstructionDocs.instructions || "";
  }
  const pathEl = document.getElementById("detail-instructions-path");
  if (pathEl) {
    pathEl.textContent = isAgents
      ? memberInstructionDocs.paths.agents_md
      : memberInstructionDocs.paths.instructions;
  }
  const saveBtn = document.getElementById("instructions-save");
  if (saveBtn) {
    saveBtn.textContent = isAgents ? "Save AGENTS.md" : "Save instructions.md";
  }
  const summaryEl = document.getElementById("detail-instructions-guidance-summary");
  if (summaryEl) {
    const pCount = memberInstructionDocs.policies.length;
    const rCount = memberInstructionDocs.rules.length;
    summaryEl.textContent =
      pCount || rCount
        ? `Loaded automatically: ${pCount} ${pCount === 1 ? "policy" : "policies"} · ${rCount} ${rCount === 1 ? "rule" : "rules"}`
        : "Drop *.md files in policies/ or rules/ to load them automatically";
  }
}

document.querySelectorAll("[data-instr-file]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const next = btn.getAttribute("data-instr-file") === "instructions" ? "instructions" : "agents_md";
    if (next === memberActiveInstructionFile) return;
    const field = document.getElementById("detail-instructions");
    if (field) {
      if (memberActiveInstructionFile === "agents_md") {
        memberInstructionDocs.agents_md = field.value;
      } else {
        memberInstructionDocs.instructions = field.value;
      }
    }
    memberActiveInstructionFile = next;
    syncMemberInstructionEditor();
  });
});

document.getElementById("member-instructions-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!activeMemberId) return;
  const saveBtn = document.getElementById("instructions-save");
  const field = document.getElementById("detail-instructions");
  const isAgents = memberActiveInstructionFile === "agents_md";
  const content = String(field?.value ?? "");
  saveBtn.disabled = true;
  saveBtn.textContent = "Saving…";
  try {
    await api(`/api/members/${encodeURIComponent(activeMemberId)}`, {
      method: "PATCH",
      body: JSON.stringify(isAgents ? { agents_md: content } : { instructions: content }),
    });
    toast(isAgents ? "AGENTS.md saved" : "instructions.md saved");
    await showMember(activeMemberId, "instructions");
  } catch (err) {
    toast(err.message, true);
  } finally {
    saveBtn.disabled = false;
    syncMemberInstructionEditor();
  }
});

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return d.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

const workspaceState = {
  memberId: null,
  files: [],
  total: 0,
  truncated: false,
  serverFiltered: false,
  query: "",
  searchTimer: null,
  selectedPath: "",
  selectedContent: "",
  /** "code" | "preview" — preview is for HTML files. */
  viewMode: "code",
  expandedDirs: new Set(),
  root: "",
  relativeRoot: "workspace",
};

function isWorkspaceHtmlFile(filePath) {
  return /\.html?$/i.test(String(filePath || ""));
}

function workspaceFileRawUrl(filePath) {
  return `/api/team/${encodeURIComponent(activeOrgId)}/members/${encodeURIComponent(activeMemberId)}/workspace/file?path=${encodeURIComponent(filePath)}&raw=1`;
}

function syncWorkspaceBlobTabs() {
  const codeTab = document.getElementById("workspace-blob-tab-code");
  const previewTab = document.getElementById("workspace-blob-tab-preview");
  const canPreview = Boolean(workspaceState.selectedPath) && isWorkspaceHtmlFile(workspaceState.selectedPath);
  if (!canPreview && workspaceState.viewMode === "preview") {
    workspaceState.viewMode = "code";
  }
  if (previewTab) {
    previewTab.hidden = !canPreview;
    previewTab.disabled = !canPreview;
  }
  const mode = workspaceState.viewMode === "preview" && canPreview ? "preview" : "code";
  workspaceState.viewMode = mode;
  codeTab?.classList.toggle("is-active", mode === "code");
  previewTab?.classList.toggle("is-active", mode === "preview");
  codeTab?.setAttribute("aria-selected", mode === "code" ? "true" : "false");
  previewTab?.setAttribute("aria-selected", mode === "preview" ? "true" : "false");
}

function applyWorkspaceFileView() {
  const previewContent = document.getElementById("workspace-preview-content");
  const previewMedia = document.getElementById("workspace-preview-media");
  if (!previewContent || !previewMedia) return;
  syncWorkspaceBlobTabs();
  const path = workspaceState.selectedPath;
  const showPreview = workspaceState.viewMode === "preview" && isWorkspaceHtmlFile(path);
  if (showPreview) {
    previewContent.classList.add("hidden");
    previewMedia.classList.remove("hidden");
    previewMedia.innerHTML = `<iframe
      src="${escapeHtml(workspaceFileRawUrl(path))}"
      title="Preview ${escapeHtml(path)}"
      class="workspace-preview-frame workspace-html-preview"
      sandbox="allow-scripts allow-forms allow-popups allow-modals"
    ></iframe>`;
    return;
  }
  previewMedia.innerHTML = "";
  previewMedia.classList.add("hidden");
  previewContent.classList.remove("hidden");
  if (workspaceState.selectedContent != null && path) {
    renderWorkspaceBlobContent(workspaceState.selectedContent, path);
  }
}

function setWorkspaceViewMode(mode) {
  const next = mode === "preview" ? "preview" : "code";
  if (!isWorkspaceHtmlFile(workspaceState.selectedPath) && next === "preview") return;
  workspaceState.viewMode = next;
  applyWorkspaceFileView();
}

function ensureWorkspaceDirsExpandedFor(path) {
  if (!path) return;
  const parts = path.split("/").filter(Boolean);
  let acc = "";
  for (let i = 0; i < parts.length - 1; i += 1) {
    acc = acc ? `${acc}/${parts[i]}` : parts[i];
    workspaceState.expandedDirs.add(acc);
  }
}

function renderWorkspaceTreeNodes(node, depth = 0) {
  const level = depth + 1;
  return sortedOrgTreeChildren(node)
    .map((child) => {
      if (child.kind === "dir") {
        const open = workspaceState.expandedDirs.has(child.path);
        return `
          <div class="gh-tree-group" role="group">
            <button type="button" class="gh-tree-item is-dir${open ? " is-open" : ""}" role="treeitem" aria-expanded="${open}" aria-level="${level}" data-workspace-toggle-dir="${escapeHtml(child.path)}" style="--level:${level}">
              <span class="gh-tree-spacer" aria-hidden="true"></span>
              <span class="gh-tree-toggle" aria-hidden="true">${GH_ICON_CHEVRON}</span>
              <span class="gh-tree-content">
                <span class="gh-tree-visual" aria-hidden="true">${GH_ICON_DIR}</span>
                <span class="gh-tree-label">${escapeHtml(child.name)}</span>
              </span>
            </button>
            ${open ? `<div class="gh-tree-children">${renderWorkspaceTreeNodes(child, depth + 1)}</div>` : ""}
          </div>`;
      }
      const selected = child.path === workspaceState.selectedPath;
      return `
        <button type="button" class="gh-tree-item is-file${selected ? " is-selected" : ""}" role="treeitem"${selected ? ' aria-current="true"' : ""} aria-selected="${selected}" aria-level="${level}" data-view-workspace-file="${escapeHtml(child.path)}" style="--level:${level}" title="${escapeHtml(child.path)}">
          <span class="gh-tree-spacer" aria-hidden="true"></span>
          <span class="gh-tree-toggle is-empty" aria-hidden="true"></span>
          <span class="gh-tree-content">
            <span class="gh-tree-visual" aria-hidden="true">${GH_ICON_FILE}</span>
            <span class="gh-tree-label">${escapeHtml(child.name)}</span>
          </span>
        </button>`;
    })
    .join("");
}

function renderWorkspaceFilePathCrumbs(filePath) {
  const el = document.getElementById("workspace-file-path-crumbs");
  if (!el) return;
  const repo = workspaceState.relativeRoot || "workspace";
  if (!filePath) {
    el.innerHTML = `<span class="gh-crumb-current">${escapeHtml(repo)}</span>`;
    return;
  }
  const parts = filePath.split("/").filter(Boolean);
  const bits = [`<span class="gh-crumb-root">${escapeHtml(repo)}</span>`];
  parts.forEach((part, index) => {
    bits.push(`<span class="gh-crumb-sep">/</span>`);
    if (index === parts.length - 1) {
      bits.push(`<strong class="gh-crumb-current">${escapeHtml(part)}</strong>`);
    } else {
      bits.push(`<span class="gh-crumb-seg">${escapeHtml(part)}</span>`);
    }
  });
  el.innerHTML = bits.join("");
}

function showWorkspacePreviewPlaceholder(message) {
  const previewCard = document.getElementById("workspace-file-preview-card");
  const previewMeta = document.getElementById("workspace-preview-meta");
  const previewContent = document.getElementById("workspace-preview-content");
  const previewMedia = document.getElementById("workspace-preview-media");
  const deleteBtn = document.getElementById("workspace-file-delete-btn");
  workspaceState.selectedPath = "";
  workspaceState.selectedContent = "";
  workspaceState.viewMode = "code";
  previewCard?.classList.remove("hidden");
  if (previewMeta) previewMeta.textContent = "";
  if (deleteBtn) deleteBtn.disabled = true;
  renderWorkspaceFilePathCrumbs("");
  syncWorkspaceBlobTabs();
  if (previewMedia) {
    previewMedia.innerHTML = "";
    previewMedia.classList.add("hidden");
  }
  if (previewContent) {
    previewContent.classList.remove("hidden");
    previewContent.innerHTML = `<div class="gh-files-empty">${escapeHtml(message || "Select a file to view its contents.")}</div>`;
  }
}

function renderWorkspaceBlobContent(content, filePath = "") {
  const previewContent = document.getElementById("workspace-preview-content");
  if (!previewContent) return;
  const text = content || "";
  const lines = text.length ? text.split("\n") : [""];
  const displayLines =
    lines.length > 1 && lines[lines.length - 1] === "" ? lines.slice(0, -1) : lines;
  const rows = displayLines
    .map((line, i) => {
      const n = i + 1;
      return `<div class="gh-code-row" data-line="${n}">
        <a class="gh-line-number" href="#L${n}" id="L${n}" data-line-number="${n}">${n}</a>
        <span class="gh-code-line">${highlightOrgCodeLine(line, filePath)}</span>
      </div>`;
    })
    .join("");
  previewContent.innerHTML = `<div class="gh-code-table" role="presentation">${rows}</div>`;
}

function renderWorkspaceFilesList() {
  const listEl = document.getElementById("workspace-files-list");
  const countEl = document.getElementById("workspace-file-count");
  if (!listEl) return;

  const query = workspaceState.query.trim().toLowerCase();
  const visibleFiles =
    query && !workspaceState.truncated
      ? workspaceState.files.filter((f) => f.path.toLowerCase().includes(query))
      : workspaceState.files;

  if (countEl) countEl.textContent = String(visibleFiles.length);

  if (!visibleFiles.length) {
    listEl.innerHTML = query
      ? `<div class="gh-files-empty">No matching files</div>`
      : `<div class="gh-files-empty">No files in this workspace yet.</div>`;
    return;
  }

  if (query) {
    for (const f of visibleFiles) ensureWorkspaceDirsExpandedFor(f.path);
  }

  listEl.innerHTML = renderWorkspaceTreeNodes(buildOrgFileTree(visibleFiles));
}

function toggleWorkspaceDir(dirPath) {
  if (workspaceState.expandedDirs.has(dirPath)) workspaceState.expandedDirs.delete(dirPath);
  else workspaceState.expandedDirs.add(dirPath);
  renderWorkspaceFilesList();
}

async function loadMemberWorkspace(queryOverride) {
  if (!activeMemberId) return;
  const listEl = document.getElementById("workspace-files-list");
  const pathEl = document.getElementById("workspace-path-display");
  const relativeEl = document.getElementById("workspace-relative-root");
  const searchEl = document.getElementById("workspace-file-search");
  if (!listEl) return;

  if (workspaceState.memberId !== activeMemberId) {
    workspaceState.memberId = activeMemberId;
    workspaceState.query = "";
    workspaceState.selectedPath = "";
    workspaceState.selectedContent = "";
    workspaceState.expandedDirs = new Set();
    if (searchEl) searchEl.value = "";
  }
  if (typeof queryOverride === "string") {
    workspaceState.query = queryOverride;
  }

  listEl.innerHTML = `<div class="gh-files-empty">Loading files…</div>`;
  if (!workspaceState.selectedPath) showWorkspacePreviewPlaceholder("Loading…");

  try {
    const qs = workspaceState.query.trim()
      ? `?q=${encodeURIComponent(workspaceState.query.trim())}`
      : "";
    const res = await api(`/api/members/${encodeURIComponent(activeMemberId)}/workspace${qs}`);
    workspaceState.root = res.workspace || "";
    workspaceState.relativeRoot = "workspace";
    if (pathEl) pathEl.textContent = workspaceState.root;
    if (relativeEl) relativeEl.textContent = workspaceState.relativeRoot;
    workspaceState.files = res.files || [];
    workspaceState.total = typeof res.total === "number" ? res.total : workspaceState.files.length;
    workspaceState.truncated = Boolean(res.truncated);
    workspaceState.serverFiltered = Boolean(workspaceState.query.trim());

    if (workspaceState.expandedDirs.size === 0) {
      for (const f of workspaceState.files) {
        const slash = f.path.indexOf("/");
        if (slash > 0) workspaceState.expandedDirs.add(f.path.slice(0, slash));
      }
    }

    renderWorkspaceFilesList();

    if (workspaceState.selectedPath) {
      const stillThere = workspaceState.files.some((f) => f.path === workspaceState.selectedPath);
      if (stillThere) {
        await viewWorkspaceFile(workspaceState.selectedPath);
      } else {
        showWorkspacePreviewPlaceholder();
      }
    } else {
      showWorkspacePreviewPlaceholder();
    }
  } catch (err) {
    listEl.innerHTML = `<div class="gh-files-empty" style="color:#cf222e;">Could not load workspace: ${escapeHtml(err.message)}</div>`;
    showWorkspacePreviewPlaceholder("Could not load workspace.");
  }
}

async function viewWorkspaceFile(filePath) {
  if (!activeMemberId) return;
  const previewCard = document.getElementById("workspace-file-preview-card");
  const previewMeta = document.getElementById("workspace-preview-meta");
  const previewContent = document.getElementById("workspace-preview-content");
  const previewMedia = document.getElementById("workspace-preview-media");
  const deleteBtn = document.getElementById("workspace-file-delete-btn");
  if (!previewContent) return;

  const previousPath = workspaceState.selectedPath;
  workspaceState.selectedPath = filePath;
  // HTML opens in Preview by default; switching files keeps the user's last mode when both are HTML.
  if (isWorkspaceHtmlFile(filePath)) {
    if (!isWorkspaceHtmlFile(previousPath)) workspaceState.viewMode = "preview";
  } else {
    workspaceState.viewMode = "code";
  }
  ensureWorkspaceDirsExpandedFor(filePath);
  renderWorkspaceFilesList();
  renderWorkspaceFilePathCrumbs(filePath);
  syncWorkspaceBlobTabs();
  previewCard?.classList.remove("hidden");
  if (deleteBtn) deleteBtn.disabled = false;
  if (previewMeta) previewMeta.textContent = "Loading…";
  if (previewMedia) {
    previewMedia.innerHTML = "";
    previewMedia.classList.add("hidden");
  }
  previewContent.classList.remove("hidden");
  previewContent.innerHTML = `<div class="gh-files-empty">Loading…</div>`;

  const rawUrl = workspaceFileRawUrl(filePath);
  const isPdf = /\.pdf$/i.test(filePath);
  const isImage = /\.(png|jpe?g|gif|webp|svg)$/i.test(filePath);

  if (isPdf || isImage) {
    workspaceState.selectedContent = "";
    workspaceState.viewMode = "code";
    syncWorkspaceBlobTabs();
    previewContent.classList.add("hidden");
    if (previewMedia) {
      previewMedia.classList.remove("hidden");
      if (previewMeta) previewMeta.textContent = isPdf ? "PDF document" : "Image";
      previewMedia.innerHTML = isPdf
        ? `<iframe src="${escapeHtml(rawUrl)}" title="${escapeHtml(filePath)}" class="workspace-preview-frame"></iframe>`
        : `<img src="${escapeHtml(rawUrl)}" alt="${escapeHtml(filePath)}" class="workspace-preview-image" />`;
    }
    return;
  }

  try {
    const res = await api(
      `/api/members/${encodeURIComponent(activeMemberId)}/workspace/file?path=${encodeURIComponent(filePath)}`,
    );
    const rawLines = (res.content || "").split("\n");
    const lineCount =
      rawLines.length > 1 && rawLines[rawLines.length - 1] === ""
        ? rawLines.length - 1
        : Math.max(rawLines.length, 1);
    workspaceState.selectedContent = res.content || "";
    if (previewMeta) {
      previewMeta.textContent = `${lineCount} lines (${lineCount} loc) · ${formatFileSize(res.size)}`;
    }
    applyWorkspaceFileView();
  } catch (err) {
    workspaceState.selectedContent = "";
    if (previewMeta) previewMeta.textContent = "Error";
    syncWorkspaceBlobTabs();
    previewMedia?.classList.add("hidden");
    previewContent.classList.remove("hidden");
    previewContent.innerHTML = `<div class="gh-files-empty" style="color:#cf222e;">Could not read file: ${escapeHtml(err.message)}</div>`;
  }
}

function openConfirmModal({ title, message, confirmLabel = "Confirm", danger = false }) {
  return new Promise((resolve) => {
    document.getElementById("confirm-modal-backdrop")?.remove();
    const backdrop = document.createElement("div");
    backdrop.id = "confirm-modal-backdrop";
    backdrop.className = "exec-modal-backdrop";
    backdrop.innerHTML = `
      <div class="exec-modal" role="dialog" aria-modal="true" aria-labelledby="confirm-modal-title" style="max-width:440px;">
        <div class="exec-modal-head">
          <h2 id="confirm-modal-title">${escapeHtml(title)}</h2>
          <button type="button" class="ghost" data-confirm-cancel>Close</button>
        </div>
        <p class="meta" style="margin:12px 0 20px;line-height:1.5;">${escapeHtml(message)}</p>
        <div class="form-actions" style="justify-content:flex-end;">
          <button type="button" class="ghost" data-confirm-cancel>Cancel</button>
          <button type="button" class="${danger ? "danger" : "primary"}" data-confirm-ok>${escapeHtml(confirmLabel)}</button>
        </div>
      </div>
    `;
    const finish = (accepted) => {
      window.removeEventListener("keydown", onKey);
      backdrop.remove();
      resolve(accepted);
    };
    const onKey = (e) => {
      if (e.key === "Escape") finish(false);
    };
    window.addEventListener("keydown", onKey);
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) finish(false);
    });
    backdrop.querySelectorAll("[data-confirm-cancel]").forEach((btn) => {
      btn.addEventListener("click", () => finish(false));
    });
    backdrop.querySelector("[data-confirm-ok]")?.addEventListener("click", () => finish(true));
    document.body.appendChild(backdrop);
    backdrop.querySelector("[data-confirm-ok]")?.focus();
  });
}

async function deleteWorkspaceFile(filePath) {
  if (!activeMemberId) return;
  const confirmed = await openConfirmModal({
    title: "Delete workspace file",
    message: `Are you sure you want to permanently delete "${filePath}" from this member's workspace?`,
    confirmLabel: "Delete file",
    danger: true,
  });
  if (!confirmed) return;
  try {
    await api(
      `/api/members/${encodeURIComponent(activeMemberId)}/workspace/file?path=${encodeURIComponent(filePath)}`,
      { method: "DELETE" },
    );
    toast(`Deleted ${filePath}`);
    if (workspaceState.selectedPath === filePath) {
      showWorkspacePreviewPlaceholder();
    }
    await loadMemberWorkspace();
  } catch (err) {
    toast(`Failed to delete file: ${err.message}`, true);
  }
}

async function deleteCurrentMember() {
  if (!activeMemberId) return;
  const purgeCheck = document.getElementById("member-delete-purge-check");
  const purge = Boolean(purgeCheck?.checked);
  const promptMsg = purge
    ? `Permanently delete member "${activeMemberName || activeMemberId}" AND purge its workspace, chats, and logs? This cannot be undone.`
    : `Permanently delete member "${activeMemberName || activeMemberId}"? Its workspace files and logs will be preserved.`;

  if (!confirm(promptMsg)) return;

  try {
    await api(`/api/members/${encodeURIComponent(activeMemberId)}?purge_workspace=${purge ? "true" : "false"}`, {
      method: "DELETE",
    });
    toast(`Deleted member ${activeMemberName || activeMemberId}`);
    activeMemberId = null;
    navigate(orgHash(memberBasePath()));
    await refresh();
  } catch (err) {
    toast(`Failed to delete member: ${err.message}`, true);
  }
}

document.getElementById("workspace-copy-path-btn")?.addEventListener("click", () => {
  const abs = document.getElementById("workspace-path-display")?.textContent || "";
  const selected = workspaceState.selectedPath;
  const value = selected
    ? abs
      ? `${abs}/${selected}`
      : `${workspaceState.relativeRoot}/${selected}`
    : abs || workspaceState.relativeRoot;
  if (!value) return;
  navigator.clipboard.writeText(value).then(
    () => toast("Path copied"),
    () => toast("Could not copy path", true),
  );
});

document.getElementById("workspace-file-search")?.addEventListener("input", (event) => {
  const nextQuery = event.target.value || "";
  workspaceState.query = nextQuery;
  if (workspaceState.searchTimer) {
    clearTimeout(workspaceState.searchTimer);
    workspaceState.searchTimer = null;
  }
  if (!workspaceState.truncated && !workspaceState.serverFiltered) {
    renderWorkspaceFilesList();
    return;
  }
  workspaceState.searchTimer = setTimeout(() => {
    loadMemberWorkspace(nextQuery).catch((err) => toast(err.message, true));
  }, 180);
});

document.getElementById("workspace-blob-tabs")?.addEventListener("click", (event) => {
  const tab = event.target.closest("[data-workspace-view]");
  if (!tab || tab.hidden || tab.disabled) return;
  setWorkspaceViewMode(tab.getAttribute("data-workspace-view"));
});

document.getElementById("workspace-file-copy-contents-btn")?.addEventListener("click", () => {
  if (!workspaceState.selectedPath) {
    toast("Select a file first", true);
    return;
  }
  navigator.clipboard.writeText(workspaceState.selectedContent ?? "").then(
    () => toast("File contents copied"),
    () => toast("Could not copy contents", true),
  );
});

document.getElementById("workspace-file-delete-btn")?.addEventListener("click", () => {
  if (!workspaceState.selectedPath) {
    toast("Select a file first", true);
    return;
  }
  deleteWorkspaceFile(workspaceState.selectedPath).catch((err) => toast(err.message, true));
});

document.getElementById("workspace-files-list")?.addEventListener("click", (event) => {
  const toggleBtn = event.target.closest("[data-workspace-toggle-dir]");
  if (toggleBtn) {
    toggleWorkspaceDir(toggleBtn.getAttribute("data-workspace-toggle-dir") || "");
    return;
  }
  const viewBtn = event.target.closest("[data-view-workspace-file]");
  if (viewBtn) {
    viewWorkspaceFile(viewBtn.dataset.viewWorkspaceFile).catch((err) => toast(err.message, true));
  }
});

document.getElementById("org-files-copy-path-btn")?.addEventListener("click", () => {
  const abs = document.getElementById("org-files-path-display")?.textContent || "";
  const selected = orgFilesState.selectedPath;
  const value = selected
    ? abs
      ? `${abs}/${selected}`
      : `${orgFilesState.relativeRoot}/${selected}`
    : abs || orgFilesState.relativeRoot;
  if (!value) return;
  navigator.clipboard.writeText(value).then(
    () => toast("Path copied"),
    () => toast("Could not copy path", true),
  );
});

document.getElementById("org-file-search")?.addEventListener("input", (event) => {
  orgFilesState.query = event.target.value || "";
  renderOrgConfigFilesList();
});

document.getElementById("org-file-copy-contents-btn")?.addEventListener("click", () => {
  if (!orgFilesState.selectedPath) {
    toast("Select a file first", true);
    return;
  }
  navigator.clipboard.writeText(orgFilesState.selectedContent ?? "").then(
    () => toast("File contents copied"),
    () => toast("Could not copy contents", true),
  );
});

document.getElementById("org-files-list")?.addEventListener("click", (event) => {
  const toggleBtn = event.target.closest("[data-org-toggle-dir]");
  if (toggleBtn) {
    toggleOrgDir(toggleBtn.getAttribute("data-org-toggle-dir") || "");
    return;
  }
  const viewBtn = event.target.closest("[data-view-org-file]");
  if (viewBtn) {
    viewOrgConfigFile(viewBtn.dataset.viewOrgFile).catch((err) => toast(err.message, true));
  }
});

document.getElementById("member-delete-btn")?.addEventListener("click", () => {
  deleteCurrentMember().catch((err) => toast(err.message, true));
});

document.getElementById("detail-skills").addEventListener("click", (event) => {
  const settingsBtn = event.target.closest("[data-open-app-settings]");
  if (!settingsBtn) return;
  event.preventDefault();
  const skillId = settingsBtn.dataset.openAppSettings;
  const card = settingsBtn.closest("[data-skill-id]");
  const panel = card?.querySelector(`[data-skill-settings="${skillId}"]`);
  if (!panel) return;
  const opening = !panel.classList.contains("is-open");
  panel.classList.toggle("is-open", opening);
  panel.toggleAttribute("hidden", !opening);
  settingsBtn.classList.toggle("is-active", opening);
  settingsBtn.setAttribute("aria-expanded", opening ? "true" : "false");
  card?.classList.toggle("is-config-open", opening);
  if (opening) openAppSettingsIds.add(skillId);
  else openAppSettingsIds.delete(skillId);
});

document.getElementById("detail-skills").addEventListener("change", async (event) => {
  const toggle = event.target.closest("[data-toggle-skill]");
  if (toggle) {
    if (!activeMemberId || skillToggleBusy) return;
    const skillId = toggle.dataset.toggleSkill;
    const enabled = toggle.checked;
    skillToggleBusy = true;
    toggle.disabled = true;
    try {
      await setMemberSkillEnabled(skillId, enabled);
    } catch (err) {
      toggle.checked = !enabled;
      toast(err.message, true);
    } finally {
      skillToggleBusy = false;
      toggle.disabled = false;
    }
    return;
  }

  const toolInput = event.target.closest("[data-skill-perm-tool]");
  const procedureInput = event.target.closest("[data-skill-perm-procedure]");
  const skillId = toolInput?.dataset.skillPermTool || procedureInput?.dataset.skillPermProcedure;
  if (!skillId) return;
  try {
    await persistAppPermissions(skillId);
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("toggle-workflow-form")?.addEventListener("click", () => {
  // Remember which member (and their current workflows) to link the new workflow to.
  pendingWorkflowLink = activeMemberId
    ? { memberId: activeMemberId, workflowIds: currentMemberWorkflowIds() }
    : null;
  workflowReturnHash = activeMemberId
    ? orgHash(`/members/${encodeURIComponent(activeMemberId)}/workflows`)
    : orgHash("");
  navigate(orgHash("/workflows/new"));
});

document.getElementById("back-from-new-workflow")?.addEventListener("click", () => {
  navigate(workflowReturnHash || orgHash(""));
});
document.getElementById("cancel-new-workflow")?.addEventListener("click", () => {
  navigate(workflowReturnHash || orgHash(""));
});

document.getElementById("new-workflow-template-btn")?.addEventListener("click", () => {
  const form = document.getElementById("workflow-template-form");
  const opening = form.classList.contains("hidden");
  resetWorkflowTemplateForm();
  form.classList.toggle("hidden", !opening);
  if (opening) form.elements.name.focus();
});

document.getElementById("cancel-workflow-template-form")?.addEventListener("click", () => {
  document.getElementById("workflow-template-form")?.classList.add("hidden");
  resetWorkflowTemplateForm();
});

document.getElementById("workflow-template-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const fd = new FormData(form);
  const editingId = String(fd.get("editing_id") || "").trim();
  const id = String(fd.get("id") || editingId || "").trim();
  const stepsRaw = String(fd.get("steps") || "").trim();
  let steps = [];
  if (stepsRaw) {
    try {
      steps = JSON.parse(stepsRaw);
      if (!Array.isArray(steps)) throw new Error("Steps must be a JSON array.");
    } catch (err) {
      toast(`Invalid steps JSON: ${err.message}`, true);
      return;
    }
  }
  const payload = {
    name: String(fd.get("name") || "").trim(),
    description: String(fd.get("description") || "").trim(),
    steps,
  };
  try {
    if (editingId) {
      await api(`/api/catalog/workflows/${encodeURIComponent(editingId)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      toast("Workflow template updated");
    } else {
      await api("/api/catalog/workflows", {
        method: "POST",
        body: JSON.stringify({ id, ...payload }),
      });
      toast(`Created ${id}`);
      form.classList.add("hidden");
      resetWorkflowTemplateForm();
      navigate(`/admin/workflows/${encodeURIComponent(id)}`);
      return;
    }
    form.classList.add("hidden");
    resetWorkflowTemplateForm();
    await refreshAdmin("workflows");
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("admin-workflows")?.addEventListener("click", async (event) => {
  const editBtn = event.target.closest("[data-edit-workflow-template]");
  if (editBtn) {
    navigate(`/admin/workflows/${encodeURIComponent(editBtn.dataset.editWorkflowTemplate)}`);
    return;
  }
  const deleteBtn = event.target.closest("[data-delete-workflow-template]");
  if (!deleteBtn) return;
  const id = deleteBtn.dataset.deleteWorkflowTemplate;
  if (!confirm(`Delete workflow template "${id}"?`)) return;
  try {
    await api(`/api/catalog/workflows/${encodeURIComponent(id)}`, { method: "DELETE" });
    toast(`Deleted ${id}`);
    await refreshAdmin("workflows");
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("workflow-template-search")?.addEventListener("input", (event) => {
  workflowTemplateFilters.search = String(event.target.value || "");
  renderWorkflowTemplatePicker(document.getElementById("workflow-new-template")?.value || "");
});

document.getElementById("workflow-template-search")?.addEventListener("keydown", (event) => {
  if (event.key === "Enter") event.preventDefault();
});

document.getElementById("workflow-template-app")?.addEventListener("change", (event) => {
  workflowTemplateFilters.app = String(event.target.value || "");
  renderWorkflowTemplatePicker(document.getElementById("workflow-new-template")?.value || "");
});

document.getElementById("workflow-template-clear")?.addEventListener("click", () => {
  workflowTemplateFilters.search = "";
  workflowTemplateFilters.app = "";
  renderWorkflowTemplatePicker(document.getElementById("workflow-new-template")?.value || "");
});

document.getElementById("workflow-template-picker")?.addEventListener("click", (event) => {
  const card = event.target.closest("[data-pick-workflow-template]");
  if (!card) return;
  const tplId = card.dataset.pickWorkflowTemplate || "";
  const tplInput = document.getElementById("workflow-new-template");
  if (tplInput) tplInput.value = tplId;
  renderWorkflowTemplatePicker(tplId);
  const form = document.getElementById("workflow-new-form");
  const wf = (catalogState.workflows || []).find((w) => w.id === tplId);
  if (form && wf) {
    if (!form.elements.name.value) form.elements.name.value = wf.name || "";
    if (!form.elements.description.value) form.elements.description.value = wf.description || "";
  }
});

document.getElementById("workflow-new-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const fd = new FormData(event.target);
  const submitBtn = event.target.querySelector("button[type=submit]");
  if (submitBtn) submitBtn.disabled = true;
  try {
    const template = String(fd.get("template") || "").trim();
    // The server generates the workflow id; never send one.
    const created = await api("/api/workflows", {
      method: "POST",
      body: JSON.stringify({
        name: String(fd.get("name") || "").trim(),
        description: String(fd.get("description") || "").trim(),
        template: template || undefined,
      }),
    });
    const workflowId = created.workflow.id;
    if (pendingWorkflowLink) {
      const { memberId, workflowIds } = pendingWorkflowLink;
      await saveMemberWorkflowIds(memberId, [...workflowIds, workflowId]);
      pendingWorkflowLink = null;
    }
    toast(`Created workflow ${workflowId}`);
    event.target.reset();
    await refreshOrg();
    await openWorkflowBuilder(workflowId);
  } catch (err) {
    toast(err.message, true);
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
});

document.getElementById("detail-workflows")?.addEventListener("click", async (event) => {
  const unlinkBtn = event.target.closest("[data-unlink-workflow]");
  if (unlinkBtn) {
    event.preventDefault();
    event.stopPropagation();
    if (!activeMemberId) return;
    try {
      const remaining = currentMemberWorkflowIds().filter((id) => id !== unlinkBtn.dataset.unlinkWorkflow);
      await saveMemberWorkflowIds(activeMemberId, remaining);
      toast("Removed workflow from member");
      await showMember(activeMemberId, "workflows");
    } catch (err) {
      toast(err.message, true);
    }
    return;
  }
  const editBtn = event.target.closest("[data-edit-workflow]");
  if (editBtn) {
    try {
      await openWorkflowBuilder(editBtn.dataset.editWorkflow);
    } catch (err) {
      toast(err.message, true);
    }
    return;
  }
  const runBtn = event.target.closest("[data-run-workflow]");
  if (runBtn) {
    try {
      await runWorkflowById(runBtn.dataset.runWorkflow);
    } catch (err) {
      toast(err.message, true);
    }
  }
});

document.getElementById("workflow-link-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!activeMemberId) return;
  const workflowId = String(document.getElementById("workflow-link-select")?.value || "").trim();
  if (!workflowId) {
    toast("Select a workflow to assign", true);
    return;
  }
  const mode = selectedWorkflowAssignMode();
  const submitBtn = document.getElementById("workflow-link-submit");
  if (submitBtn) submitBtn.disabled = true;
  try {
    if (mode === "duplicate") {
      const copy = await assignDuplicatedWorkflowToMember(activeMemberId, workflowId);
      toast(`Duplicated "${copy.name || copy.id}" for this member`);
    } else {
      const wf = await assignExistingWorkflowToMember(activeMemberId, workflowId);
      toast(`Assigned "${wf.name || wf.id}" (shared)`);
    }
    await refreshOrg();
    await showMember(activeMemberId, "workflows");
  } catch (err) {
    toast(err.message, true);
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
});

document.getElementById("back-workflows")?.addEventListener("click", () => {
  navigate(workflowReturnHash || workspaceWorkflowsReturnHash());
});

function setWfExecCollapsed(collapsed) {
  const shell = document.querySelector(".wf-detail-shell");
  const toggle = document.getElementById("wf-exec-toggle");
  if (!shell || !toggle) return;
  shell.classList.toggle("is-exec-collapsed", collapsed);
  toggle.setAttribute("aria-expanded", String(!collapsed));
  toggle.textContent = collapsed ? "‹" : "›";
  toggle.title = collapsed ? "Expand Execution" : "Collapse Execution";
  try {
    localStorage.setItem("workforce.wfExecCollapsed", collapsed ? "1" : "0");
  } catch {
    // ignore storage failures
  }
}

document.getElementById("wf-exec-toggle")?.addEventListener("click", (event) => {
  event.stopPropagation();
  const shell = document.querySelector(".wf-detail-shell");
  setWfExecCollapsed(!shell?.classList.contains("is-exec-collapsed"));
});

document.querySelector(".wf-exec-rail")?.addEventListener("click", (event) => {
  if (event.target.closest("#wf-exec-copy, #wf-exec-clear, #wf-exec-toggle")) return;
  const shell = document.querySelector(".wf-detail-shell");
  if (shell?.classList.contains("is-exec-collapsed")) {
    setWfExecCollapsed(false);
  }
});

document.getElementById("wf-exec-copy")?.addEventListener("click", async (event) => {
  event.stopPropagation();
  const snapshot = buildWorkflowExecutionSnapshot();
  try {
    await navigator.clipboard.writeText(JSON.stringify(snapshot, null, 2));
    toast("Execution JSON copied");
  } catch (err) {
    toast(err.message || "Could not copy", true);
  }
});

document.getElementById("wf-exec-clear")?.addEventListener("click", (event) => {
  event.stopPropagation();
  clearWorkflowStepRunHistory();
  renderWorkflowBuilder();
  toast("Execution results cleared");
});

try {
  if (localStorage.getItem("workforce.wfExecCollapsed") === "1") {
    setWfExecCollapsed(true);
  }
} catch {
  // ignore storage failures
}

document.getElementById("wf-add-input-row")?.addEventListener("click", () => {
  const rowsBox = document.getElementById("wf-run-input-rows");
  if (!rowsBox) return;
  const row = renderRunInputRow("", "");
  rowsBox.appendChild(row);
  row.querySelector(".wf-input-key")?.focus();
});

document.getElementById("wf-run-input-rows")?.addEventListener("input", () => {
  syncRunInputJsonFromRows();
});

document.getElementById("wf-run-input-rows")?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-remove-input-row]");
  if (!btn) return;
  btn.closest(".wf-run-input-row")?.remove();
  syncRunInputJsonFromRows();
});

document.getElementById("workflow-builder")?.addEventListener("input", (event) => {
  if (event.target.closest("[data-wf-adv-chrome]") || event.target.closest("#wf-run-input-rows-adv")) {
    syncChromeFromAdvancedMirrors();
    if (event.target.closest("#wf-run-input-rows-adv")) syncRunInputJsonFromRows();
    const chrome = event.target.closest("[data-wf-adv-chrome]")?.dataset?.wfAdvChrome;
    if (chrome === "name") {
      const titleEl = document.getElementById("workflow-detail-name");
      if (titleEl) titleEl.textContent = event.target.value || workflowBuilderDraft?.id || "Workflow";
    }
    if (chrome === "description") {
      const ledeEl = document.getElementById("workflow-detail-description");
      if (ledeEl) ledeEl.textContent = event.target.value || "";
    }
  }
});

document.getElementById("workflow-builder")?.addEventListener("change", (event) => {
  if (event.target.closest("[data-wf-adv-chrome]")) {
    syncChromeFromAdvancedMirrors();
  }
});

document.getElementById("workflow-builder")?.addEventListener("click", (event) => {
  const removeAdvInput = event.target.closest("#wf-run-input-rows-adv [data-remove-input-row]");
  if (removeAdvInput) {
    removeAdvInput.closest(".wf-run-input-row")?.remove();
    syncChromeFromAdvancedMirrors();
    syncRunInputJsonFromRows();
  }
});

async function copyToClipboard(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`Copied ${label}`);
  } catch {
    toast(text);
  }
}

document.getElementById("wf-webhook-copy-url")?.addEventListener("click", () => {
  const url = document.getElementById("wf-webhook-url")?.textContent?.trim();
  if (url) copyToClipboard(url, "webhook URL");
});



document.getElementById("wf-webhook-copy-curl")?.addEventListener("click", () => {
  const url = document.getElementById("wf-webhook-url")?.textContent?.trim();
  if (!url) return;
  const raw = document.getElementById("workflow-test-input")?.value?.trim() || "{}";
  const cmd = `curl -X POST "${url}" -H "Content-Type: application/json" -H "Authorization: Bearer ${document.getElementById("emp-wh-secret")?.value?.trim() || WH_SECRET_PLACEHOLDER}" -d '${raw}'`;
  copyToClipboard(cmd, "curl command");
});

async function refreshWebhookSecretStatus() {
  const statusEl = document.getElementById("emp-wh-secret-status");
  const clearBtn = document.getElementById("emp-wh-clear-btn");
  const rotateBtn = document.getElementById("emp-wh-rotate-btn");
  if (!statusEl) return;
  try {
    const data = await api("/api/org/webhook-secret");
    if (data.configured) {
      statusEl.textContent = `Active (${data.preview})`;
      clearBtn?.classList.remove("hidden");
      if (rotateBtn) rotateBtn.textContent = "Rotate";
    } else {
      statusEl.textContent = "Not set";
      clearBtn?.classList.add("hidden");
      if (rotateBtn) rotateBtn.textContent = "Generate token";
    }
  } catch {
    statusEl.textContent = "Unavailable";
  }
}

document.getElementById("emp-wh-rotate-btn")?.addEventListener("click", async () => {
  try {
    const data = await api("/api/org/webhook-secret/rotate", { method: "POST" });
    const box = document.getElementById("emp-wh-new-secret-box");
    const valEl = document.getElementById("emp-wh-new-secret-val");
    const trySecret = document.getElementById("emp-wh-secret");
    if (valEl) valEl.textContent = data.secret || "";
    if (box) box.classList.remove("hidden");
    if (trySecret && data.secret) {
      trySecret.value = data.secret;
      trySecret.dispatchEvent(new Event("input", { bubbles: true }));
    }
    toast("Bearer token generated");
    await refreshWebhookSecretStatus();
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("emp-wh-set-secret-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = document.getElementById("emp-wh-custom-secret");
  try {
    const data = await api("/api/org/webhook-secret", {
      method: "PUT",
      body: JSON.stringify({ secret: input.value.trim() }),
    });
    const valEl = document.getElementById("emp-wh-new-secret-val");
    const trySecret = document.getElementById("emp-wh-secret");
    if (valEl) valEl.textContent = data.secret || "";
    document.getElementById("emp-wh-new-secret-box")?.classList.remove("hidden");
    if (trySecret) {
      trySecret.value = data.secret || "";
      trySecret.dispatchEvent(new Event("input", { bubbles: true }));
    }
    input.value = "";
    toast("Bearer token saved");
    await refreshWebhookSecretStatus();
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("emp-wh-copy-secret-btn")?.addEventListener("click", () => {
  const val = document.getElementById("emp-wh-new-secret-val")?.textContent?.trim();
  if (val) copyToClipboard(val, "bearer token");
});

document.getElementById("emp-wh-clear-btn")?.addEventListener("click", async () => {
  try {
    await api("/api/org/webhook-secret", { method: "DELETE" });
    document.getElementById("emp-wh-new-secret-box")?.classList.add("hidden");
    const trySecret = document.getElementById("emp-wh-secret");
    if (trySecret) {
      trySecret.value = "";
      trySecret.dispatchEvent(new Event("input", { bubbles: true }));
    }
    toast("Bearer token cleared");
    await refreshWebhookSecretStatus();
  } catch (err) {
    toast(err.message, true);
  }
});

function updateWebhookWorkflowUi() {
  const sel = document.getElementById("emp-wh-wf-select");
  const urlEl = document.getElementById("emp-wh-wf-url");
  const bodyEl = document.getElementById("emp-wh-wf-body");
  if (!sel || !urlEl) return;
  const wfId = sel.value;
  if (!wfId) {
    urlEl.textContent = "No workflows available";
    return;
  }
  urlEl.textContent = `${location.origin}/api/webhooks/team/${encodeURIComponent(activeOrgId)}/members/${encodeURIComponent(activeMemberId || "")}/workflows/${encodeURIComponent(wfId)}`;
  if (bodyEl) {
    const wf = (state.workflows || []).find((w) => w.id === wfId);
    const keys = detectWorkflowInputKeys(wf);
    const sample = keys.length
      ? Object.fromEntries(keys.map((k) => [k, k === "ticket_id" ? "27460501123" : "sample"]))
      : {};
    bodyEl.value = JSON.stringify(sample, null, 2);
  }
}

function populateWebhookWorkflowSelect(workflows) {
  const sel = document.getElementById("emp-wh-wf-select");
  if (!sel) return;
  const list = workflows.length ? workflows : state.workflows || [];
  sel.innerHTML = list.length
    ? list.map((w) => `<option value="${escapeHtml(w.id)}">${escapeHtml(w.name)} (${escapeHtml(w.id)})</option>`).join("")
    : `<option value="">No workflows yet</option>`;
  sel.disabled = !list.length;
  updateWebhookWorkflowUi();
}

document.getElementById("emp-wh-wf-select")?.addEventListener("change", () => {
  updateWebhookWorkflowUi();
});

document.getElementById("emp-wh-wf-copy-url")?.addEventListener("click", () => {
  const url = document.getElementById("emp-wh-wf-url")?.textContent?.trim();
  if (url && url.startsWith("http")) copyToClipboard(url, "workflow webhook URL");
});

document.getElementById("emp-wh-wf-copy-curl")?.addEventListener("click", () => {
  const url = document.getElementById("emp-wh-wf-url")?.textContent?.trim();
  if (!url || !url.startsWith("http")) return;
  const raw = (document.getElementById("emp-wh-wf-body")?.value || "{}").replace(/\s+/g, " ").trim();
  const cmd = `curl -X POST "${url}" -H "Content-Type: application/json" -H "Authorization: Bearer ${document.getElementById("emp-wh-secret")?.value?.trim() || WH_SECRET_PLACEHOLDER}" -d '${raw}'`;
  copyToClipboard(cmd, "workflow webhook curl");
});

document.getElementById("emp-wh-wf-try-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const url = document.getElementById("emp-wh-wf-url")?.textContent?.trim();
  if (!url || !url.startsWith("http")) return;
  const rawBody = document.getElementById("emp-wh-wf-body")?.value?.trim() || "{}";
  const secret = document.getElementById("emp-wh-secret")?.value?.trim() || "";
  const sendBtn = document.getElementById("emp-wh-wf-send-btn");
  const wrap = document.getElementById("emp-wh-wf-response-wrap");
  const statusEl = document.getElementById("emp-wh-wf-status-badge");
  const latencyEl = document.getElementById("emp-wh-wf-latency");
  const bodyEl = document.getElementById("emp-wh-wf-response-body");
  if (sendBtn) {
    sendBtn.disabled = true;
    sendBtn.textContent = "Running…";
  }
  const started = performance.now();
  try {
    const headers = { "Content-Type": "application/json" };
    if (secret) headers["Authorization"] = `Bearer ${secret}`;
    const res = await fetch(url, { method: "POST", headers, body: rawBody });
    const elapsed = Math.round(performance.now() - started);
    const text = await res.text();
    let formatted = text;
    try {
      formatted = JSON.stringify(JSON.parse(text), null, 2);
    } catch {}
    if (wrap) wrap.classList.remove("hidden");
    if (statusEl) {
      statusEl.textContent = `${res.status} ${res.statusText || (res.ok ? "OK" : "Error")}`;
      statusEl.className = `badge ${res.ok ? "running" : ""}`;
    }
    if (latencyEl) latencyEl.textContent = `${elapsed} ms`;
    if (bodyEl) bodyEl.textContent = formatted;
  } catch (err) {
    if (wrap) wrap.classList.remove("hidden");
    if (statusEl) {
      statusEl.textContent = "Network error";
      statusEl.className = "badge";
    }
    if (latencyEl) latencyEl.textContent = "";
    if (bodyEl) bodyEl.textContent = err.message || String(err);
  } finally {
    if (sendBtn) {
      sendBtn.disabled = false;
      sendBtn.textContent = "Send workflow request";
    }
  }
});

document.getElementById("emp-wh-copy-url")?.addEventListener("click", () => {
  const url = document.getElementById("emp-wh-url")?.textContent?.trim();
  if (url) copyToClipboard(url, "webhook URL");
});

document.getElementById("emp-wh-copy-curl")?.addEventListener("click", () => {
  const url = document.getElementById("emp-wh-url")?.textContent?.trim();
  if (!url) return;
  const message = document.getElementById("emp-wh-message")?.value?.trim() || "Hello";
  const chatId = document.getElementById("emp-wh-chat-id")?.value?.trim();
  const payload = chatId ? { message, chat_id: chatId } : { message };
  const cmd = `curl -X POST "${url}" -H "Content-Type: application/json" -H "Authorization: Bearer ${document.getElementById("emp-wh-secret")?.value?.trim() || WH_SECRET_PLACEHOLDER}" -d '${JSON.stringify(payload)}'`;
  copyToClipboard(cmd, "curl command");
});

document.getElementById("emp-wh-try-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const url = document.getElementById("emp-wh-url")?.textContent?.trim();
  if (!url) return;
  const message = document.getElementById("emp-wh-message")?.value?.trim() || "";
  const chatId = document.getElementById("emp-wh-chat-id")?.value?.trim() || "";
  const secret = document.getElementById("emp-wh-secret")?.value?.trim() || "";
  const sendBtn = document.getElementById("emp-wh-send-btn");
  const wrap = document.getElementById("emp-wh-response-wrap");
  const statusEl = document.getElementById("emp-wh-status-badge");
  const latencyEl = document.getElementById("emp-wh-latency");
  const bodyEl = document.getElementById("emp-wh-response-body");
  if (sendBtn) {
    sendBtn.disabled = true;
    sendBtn.textContent = "Sending…";
  }
  const started = performance.now();
  try {
    const headers = { "Content-Type": "application/json" };
    if (secret) headers["Authorization"] = `Bearer ${secret}`;
    const payload = chatId ? { message, chat_id: chatId } : { message };
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
    const elapsed = Math.round(performance.now() - started);
    const text = await res.text();
    let formatted = text;
    try {
      formatted = JSON.stringify(JSON.parse(text), null, 2);
    } catch {}
    if (wrap) wrap.classList.remove("hidden");
    if (statusEl) {
      statusEl.textContent = `${res.status} ${res.statusText || (res.ok ? "OK" : "Error")}`;
      statusEl.className = `badge ${res.ok ? "running" : ""}`;
    }
    if (latencyEl) latencyEl.textContent = `${elapsed} ms`;
    if (bodyEl) bodyEl.textContent = formatted;
  } catch (err) {
    if (wrap) wrap.classList.remove("hidden");
    if (statusEl) {
      statusEl.textContent = "Network error";
      statusEl.className = "badge";
    }
    if (latencyEl) latencyEl.textContent = "";
    if (bodyEl) bodyEl.textContent = err.message || String(err);
  } finally {
    if (sendBtn) {
      sendBtn.disabled = false;
      sendBtn.textContent = "Send test request";
    }
  }
});

document.getElementById("workflow-page-save")?.addEventListener("click", async () => {
  try {
    await saveWorkflowBuilder();
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("workflow-detail-id-copy")?.addEventListener("click", (event) => {
  const btn = event.currentTarget;
  const value = btn.dataset.copyText || "";
  if (!value) return;
  copyText(value).then(
    () => toast(`${btn.dataset.copyLabel || "Workflow ID"} copied`),
    () => toast("Could not copy", true),
  );
});
document.getElementById("workflow-page-run")?.addEventListener("click", async () => {
  if (!activeWorkflowId || isWorkflowRunInFlight()) return;
  setWorkflowRunInFlight(activeWorkflowId);
  try {
    await saveWorkflowBuilder({ quiet: true });
    toast("Running all steps…");
    await runWorkflowById(activeWorkflowId);
  } catch (err) {
    setWorkflowRunInFlight(null);
    toast(err.message, true);
  }
});

document.querySelector(".wf-view-toggle")?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-wf-view]");
  if (!btn) return;
  const mode = btn.dataset.wfView === "advanced" ? "advanced" : "studio";
  if (mode === workflowViewMode) return;
  if (mode === "studio" && advancedSelectedStepId) {
    openStepInspector(advancedSelectedStepId);
  }
  setWorkflowViewMode(mode);
  if (mode === "studio" && advancedSelectedStepId) {
    requestAnimationFrame(() => {
      document
        .querySelector(`[data-step-id="${advancedSelectedStepId}"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }
});

document.getElementById("workflow-builder")?.addEventListener("click", async (event) => {
  const advSelect = event.target.closest("[data-adv-select]");
  if (advSelect) {
    const stepId = advSelect.dataset.advSelect;
    if (!stepId) return;
    if (advancedSelectedStepId === stepId) {
      closeAdvancedModal();
      return;
    }
    advancedSelectedStepId = stepId;
    advancedModalTab = "details";
    if (stepId !== "__trigger__") openStepInspector(stepId, "logs");
    renderWorkflowBuilder();
    scrollAdvancedStepIntoView(stepId);
    return;
  }

  const advModalTabBtn = event.target.closest("[data-wf-adv-modal-tab]");
  if (advModalTabBtn) {
    const next = advModalTabBtn.dataset.wfAdvModalTab === "output" ? "output" : "details";
    if (next !== advancedModalTab) {
      advancedModalTab = next;
      renderWorkflowBuilder();
    }
    return;
  }

  if (event.target.closest("[data-wf-adv-close-inspector]")) {
    closeAdvancedModal();
    return;
  }

  if (event.target.closest("#wf-add-input-row-adv")) {
    document.getElementById("wf-add-input-row")?.click();
    syncAdvancedChromeMirrors();
    return;
  }

  if (event.target.closest("#add-workflow-step")) {
    readBuilderDraftFromDom();
    const typeEl = document.getElementById("add-step-type");
    const type = typeEl?.value || workflowStepTypes[0]?.type;
    if (!type || !workflowBuilderDraft) return;
    const meta = stepTypeMeta(type);
    const id = newStepId(workflowBuilderDraft.steps);
    workflowBuilderDraft.steps = [
      ...(workflowBuilderDraft.steps || []),
      {
        id,
        name: meta.label,
        type,
        config: Object.fromEntries(
          (meta.fields || []).map((f) => [f.key, f.defaultValue ?? ""]),
        ),
      },
    ];
    await ensureWorkflowOptionsForFields(meta.fields);
    renderWorkflowBuilder();
    return;
  }

  const addStepPrevBtn = event.target.closest("[data-add-step-prev]");
  if (addStepPrevBtn) {
    const stepId = addStepPrevBtn.dataset.addStepPrev;
    const box = document.querySelector(`[data-step-prev-rows="${stepId}"]`);
    if (box) {
      const row = document.createElement("div");
      row.className = "wf-run-input-row";
      row.innerHTML = `
        <input type="text" class="wf-input-key" data-prev-key="${escapeHtml(stepId)}" placeholder="Field (e.g. text)" />
        <input type="text" class="wf-input-val" data-prev-val="${escapeHtml(stepId)}" placeholder="Sample value" />
        <button type="button" class="wf-icon-btn" data-remove-step-prev="${escapeHtml(stepId)}" title="Remove field">✕</button>
      `;
      box.appendChild(row);
      row.querySelector(".wf-input-key")?.focus();
      readStepPrevObject(stepId);
    }
    return;
  }

  const removeStepPrevBtn = event.target.closest("[data-remove-step-prev]");
  if (removeStepPrevBtn) {
    const stepId = removeStepPrevBtn.dataset.removeStepPrev;
    removeStepPrevBtn.closest(".wf-run-input-row")?.remove();
    readStepPrevObject(stepId);
    return;
  }

  const presetsBtn = event.target.closest("[data-toggle-presets]");
  if (presetsBtn) {
    event.preventDefault();
    const fieldWrap = presetsBtn.closest(".wf-field");
    const panel = fieldWrap?.querySelector(".wf-var-panel");
    if (panel) {
      const open = panel.classList.toggle("hidden") === false;
      presetsBtn.setAttribute("aria-expanded", open ? "true" : "false");
    }
    return;
  }

  const insertBtn = event.target.closest("[data-insert-token]");
  if (insertBtn) {
    event.preventDefault();
    const target = document.querySelector(
      `[data-step-config="${insertBtn.dataset.targetStep}"][data-config-key="${insertBtn.dataset.targetKey}"]`,
    );
    insertTextAtCursor(target, insertBtn.dataset.insertToken || "");
    return;
  }

  const inspectorTabBtn = event.target.closest("[data-wf-inspector-tab]");
  if (inspectorTabBtn) {
    const stepId =
      inspectorTabBtn.dataset.wfInspectorStep ||
      inspectorTabBtn.closest("[data-wf-inspector-for]")?.dataset.wfInspectorFor;
    if (stepId) {
      let tab = inspectorTabBtn.dataset.wfInspectorTab || "logs";
      if (tab === "output") tab = "preview";
      openStepInspector(stepId, tab);
      renderWorkflowBuilder();
    }
    return;
  }

  const toggleInspectorBtn = event.target.closest("[data-toggle-wf-inspector]");
  if (toggleInspectorBtn) {
    toggleStepInspector(toggleInspectorBtn.dataset.toggleWfInspector);
    renderWorkflowBuilder();
    return;
  }

  const closeInspectorBtn = event.target.closest("[data-close-wf-inspector]");
  if (closeInspectorBtn) {
    closeStepInspector(
      closeInspectorBtn.dataset.closeWfInspector ||
        closeInspectorBtn.closest("[data-wf-inspector-for]")?.dataset.wfInspectorFor,
    );
    renderWorkflowBuilder();
    return;
  }

  const openInspectorBtn = event.target.closest("[data-open-wf-inspector]");
  if (openInspectorBtn) {
    const tab = openInspectorBtn.dataset.wfInspectorTab || null;
    openStepInspector(openInspectorBtn.dataset.openWfInspector, tab);
    renderWorkflowBuilder();
    return;
  }

  const testBtn = event.target.closest("[data-test-step]");
  if (testBtn) {
    try {
      await testWorkflowStepById(testBtn.dataset.testStep);
    } catch (err) {
      toast(err.message, true);
    }
    return;
  }

  const removeBtn = event.target.closest("[data-remove-step]");
  if (removeBtn) {
    readBuilderDraftFromDom();
    const stepId = removeBtn.dataset.removeStep;
    workflowBuilderDraft.steps = (workflowBuilderDraft.steps || []).filter((s) => s.id !== stepId);
    delete workflowStepTestResults[stepId];
    delete workflowStepRunHistory[stepId];
    delete workflowStepSelectedRunId[stepId];
    persistWorkflowStepRunHistory();
    renderWorkflowBuilder();
    return;
  }

  const upBtn = event.target.closest("[data-move-step-up]");
  const downBtn = event.target.closest("[data-move-step-down]");
  if (upBtn || downBtn) {
    readBuilderDraftFromDom();
    const stepId = (upBtn || downBtn).dataset.moveStepUp || (upBtn || downBtn).dataset.moveStepDown;
    const steps = [...(workflowBuilderDraft.steps || [])];
    const index = steps.findIndex((s) => s.id === stepId);
    if (index < 0) return;
    const swapWith = upBtn ? index - 1 : index + 1;
    if (swapWith < 0 || swapWith >= steps.length) return;
    [steps[index], steps[swapWith]] = [steps[swapWith], steps[index]];
    workflowBuilderDraft.steps = steps;
    renderWorkflowBuilder();
  }
});

document.getElementById("workflow-builder")?.addEventListener("change", (event) => {
  const runSelect = event.target.closest("[data-step-run-select]");
  if (!runSelect) return;
  const stepId = runSelect.dataset.stepRunSelect;
  const runId = runSelect.value;
  if (!stepId || !runId) return;
  selectWorkflowStepRun(stepId, runId);
  openStepInspector(stepId, getStepInspectorTab(stepId) || "preview");
  if (workflowViewMode === "advanced" && advancedSelectedStepId === stepId) {
    advancedModalTab = "output";
  }
  renderWorkflowBuilder();
});

document.getElementById("workflow-builder")?.addEventListener("input", (event) => {
  const prevInput = event.target.closest("[data-prev-key], [data-prev-val]");
  if (!prevInput) return;
  const stepId = prevInput.dataset.prevKey || prevInput.dataset.prevVal;
  if (stepId) readStepPrevObject(stepId);
});

document.getElementById("workflow-builder")?.addEventListener("dragstart", (event) => {
  const chip = event.target.closest("[data-insert-token]");
  if (!chip || !event.dataTransfer) return;
  event.dataTransfer.setData("text/plain", chip.dataset.insertToken || "");
  event.dataTransfer.effectAllowed = "copy";
});

document.getElementById("workflow-builder")?.addEventListener("change", async (event) => {
  const configSelect = event.target.closest("[data-step-config][data-config-key]");
  if (configSelect && workflowBuilderDraft) {
    readBuilderDraftFromDom();
    const stepId = configSelect.dataset.stepConfig;
    const key = configSelect.dataset.configKey;
    const step = (workflowBuilderDraft.steps || []).find((s) => s.id === stepId);
    if (step && key === "provider") {
      const provider =
        String(step.config?.provider || "").trim() || memberDefaultProviderForWorkflow();
      step.config = { ...(step.config || {}), model: "" };
      await ensureWorkflowAiModels(provider, true);
      renderWorkflowBuilder();
      return;
    }
  }

  const typeSelect = event.target.closest("[data-step-type]");
  if (!typeSelect || !workflowBuilderDraft) return;
  readBuilderDraftFromDom();
  const stepId = typeSelect.dataset.stepType;
  const step = (workflowBuilderDraft.steps || []).find((s) => s.id === stepId);
  if (!step) return;
  const meta = stepTypeMeta(step.type);
  step.name = meta.label;
  const nextConfig = {};
  for (const field of meta.fields || []) {
    nextConfig[field.key] = step.config?.[field.key] ?? field.defaultValue ?? "";
  }
  step.config = nextConfig;
  await ensureWorkflowOptionsForFields(meta.fields);
  if ((meta.fields || []).some((f) => f.options === "ai-models" || f.options === "ai-providers")) {
    const provider =
      String(step.config?.provider || "").trim() || memberDefaultProviderForWorkflow();
    await ensureWorkflowAiModels(provider);
  }
  renderWorkflowBuilder();
});

document.body.addEventListener("click", async (event) => {
  if (event.target.closest("[data-onboarding-continue]")) {
    event.preventDefault();
    finishOnboardingAndContinue();
    return;
  }
  const btn = event.target.closest("[data-start-workflow]");
  if (!btn) return;
  // Member detail pages still use Start execution → full run when steps exist.
  try {
    await runWorkflowById(btn.dataset.startWorkflow);
  } catch (err) {
    toast(err.message, true);
  }
});

document.querySelectorAll("[data-chat-scope]").forEach((btn) => {
  btn.addEventListener("click", () => {
    setMemberChatScope(btn.getAttribute("data-chat-scope")).catch((err) => toast(err.message, true));
  });
});

document.getElementById("new-chat-btn").addEventListener("click", () => {
  if (!activeMemberId || chatBusy) return;
  setMemberChatViewMode("home");
  if (activeMemberSection !== "chat") {
    navigate(orgHash(`${memberBasePath()}/${activeMemberId}/chat`));
  }
  setTimeout(() => document.getElementById("mw-hero-input")?.focus(), 40);
});

document.getElementById("chat-list").addEventListener("click", async (event) => {
  const btn = event.target.closest("[data-open-chat]");
  if (!btn || !activeMemberId) return;
  try {
    await openMemberChatThread(btn.dataset.openChat);
  } catch (err) {
    toast(err.message, true);
  }
});

async function submitMemberChatText(rawMessage) {
  if (!activeMemberId || !activeChatId || chatBusy) return;
  let message = typeof rawMessage === "string" ? rawMessage : String(rawMessage ?? "");
  // Browser automation can sometimes leave a literal "undefined" prefix in the
  // textarea value. Strip it so we don't send it as user content.
  if (message.startsWith("undefined")) {
    message = message.slice("undefined".length);
  }
  message = message.trim();
  if (!message) return;

  const input = document.getElementById("chat-input");
  const sendBtn = document.getElementById("chat-send");
  const form = document.getElementById("chat-form");
  chatBusy = true;
  memberChatExpandedTool = null;
  appendOptimisticChatTurn(message);
  form?.classList.add("busy");
  if (sendBtn) {
    sendBtn.disabled = true;
  }
  if (input) input.disabled = true;
  try {
    const result = await streamMemberChatMessage(
      activeMemberId,
      activeChatId,
      message,
      (ev) => {
        if (ev.type === "tool_call" && ev.tool_call) {
          upsertLiveChatTool(ev.tool_call);
        }
      },
    );
    memberChatLiveTools = [];
    memberChatLastError = null;
    renderChatMessages(result.chat.messages || []);
    const detail = await api(`/api/members/${encodeURIComponent(activeMemberId)}`);
    renderChatList(detail.chats || []);
    syncMemberWorkspaceTopbar();
  } catch (err) {
    clearChatThinking();
    memberChatLiveTools = [];
    const msg = err?.message || "Member chat request failed";
    memberChatLastError = { message: msg, retryText: message };
    if (activeMemberId && activeChatId) {
      await api(
        `/api/members/${encodeURIComponent(activeMemberId)}/chats/${encodeURIComponent(activeChatId)}`,
      )
        .then((full) => {
          if (full?.chat?.messages) {
            memberChatMessagesCache = full.chat.messages;
          }
        })
        .catch(() => {});
    }
    renderChatMessages(memberChatMessagesCache);
    toast(msg, true);
  } finally {
    chatBusy = false;
    form?.classList.remove("busy");
    if (sendBtn) {
      sendBtn.disabled = false;
    }
    if (input) {
      input.disabled = false;
      syncComposerSendReady(input, sendBtn);
      input.focus();
    }
  }
}

document.getElementById("chat-messages")?.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  if (target.closest("#chat-retry-btn")) {
    const retryText = memberChatLastError?.retryText;
    if (retryText) {
      submitMemberChatText(retryText);
    }
    return;
  }

  const pill = target.closest(".chat-tool-pill");
  if (pill) {
    const scopeKey = pill.dataset.chatToolScope || "";
    const idx = Number(pill.dataset.chatToolIdx);
    if (!scopeKey || !Number.isInteger(idx)) return;
    if (
      memberChatExpandedTool &&
      memberChatExpandedTool.scopeKey === scopeKey &&
      memberChatExpandedTool.idx === idx
    ) {
      memberChatExpandedTool = null;
    } else {
      memberChatExpandedTool = { scopeKey, idx };
    }
    if (scopeKey === "live") {
      renderChatLiveTools();
    } else {
      renderChatMessages(memberChatMessagesCache);
    }
  }
});

document.getElementById("detail-analytics")?.addEventListener("click", async (event) => {
  const btn = event.target.closest("[data-open-analytics-turn]");
  if (!btn || !activeMemberId) return;
  const chatId = btn.dataset.chatId;
  const messageAt = btn.dataset.messageAt || null;
  if (!chatId) return;
  try {
    await openMemberChatThread(chatId, messageAt);
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("chat-input")?.addEventListener("input", () => {
  syncComposerSendReady(document.getElementById("chat-input"), document.getElementById("chat-send"));
});

document.getElementById("chat-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!activeMemberId || !activeChatId || chatBusy) return;
  const input = document.getElementById("chat-input");
  const raw = input.value;
  input.value = "";
  syncComposerSendReady(input, document.getElementById("chat-send"));
  await submitMemberChatText(raw);
});

document.getElementById("chat-input").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    document.getElementById("chat-form").requestSubmit();
  }
});


// HubSpot Sidebar navigation links
// Workspace links need a team. On Super Admin there is none selected, so open the default one.
function workspaceHashFor(rest = "") {
  const orgId = activeOrgId || defaultOrgId || orgList[0]?.id || null;
  return orgId ? `/team/${encodeURIComponent(orgId)}${rest}` : "/admin";
}

document.getElementById("hs-nav-home")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor(""));
});

document.getElementById("hs-nav-builder")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor("/builder"));
});

document.getElementById("hs-nav-members")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor("/members"));
});

document.getElementById("hs-nav-workflows")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor("/workflows"));
});

document.getElementById("hs-nav-executions")?.addEventListener("click", (e) => {
  e.preventDefault();
  workspaceExecFilters.day = "";
  navigate(workspaceHashFor("/executions"));
});

document.getElementById("hs-nav-schedules")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor("/schedules"));
});

document.getElementById("hs-nav-onboarding")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor("/onboarding"));
});

document.getElementById("hs-nav-users")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor("/users"));
});

document.getElementById("hs-nav-marketplace")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor("/marketplace"));
});

document.getElementById("hs-nav-settings")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor("/settings"));
});

document.getElementById("hs-nav-files")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor("/files"));
});

function goToWorkspaceExecutions() {
  workspaceExecFilters.day = "";
  navigate(workspaceHashFor("/executions"));
}

function applyWorkspaceExecDayFilter(dateKey) {
  const day = String(dateKey || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  const onExecutionsPage = Boolean(executionsViewEl && !executionsViewEl.classList.contains("hidden"));
  if (onExecutionsPage && workspaceExecFilters.day === day) {
    workspaceExecFilters.day = "";
  } else {
    workspaceExecFilters.day = day;
  }
  hideContribTooltip();
  setWorkspaceExecTab("details");
  if (onExecutionsPage) {
    const source = workspaceExecutionsCache.length ? workspaceExecutionsCache : state.executions || [];
    renderExecutionContributionGraph(source);
    renderWorkspaceExecutions(source);
    return;
  }
  navigate(workspaceHashFor("/executions"));
}

function goToWorkspaceExecutionsForDay(dateKey) {
  applyWorkspaceExecDayFilter(dateKey);
}

document.getElementById("home-view")?.addEventListener("click", (event) => {
  const tabBtn = event.target.closest("[data-dash-exec-tab]");
  if (!tabBtn) return;
  dashExecTab = tabBtn.getAttribute("data-dash-exec-tab") === "workflow" ? "workflow" : "latest";
  renderDashExecutions();
});
document.getElementById("dash-view-all-executions")?.addEventListener("click", goToWorkspaceExecutions);
document.getElementById("dash-view-all-executions-graph")?.addEventListener("click", goToWorkspaceExecutions);

document.addEventListener("click", (event) => {
  const graph = event.target.closest?.("[data-contrib-graph]");
  if (!graph) return;
  if (event.target.closest(".contrib-learn")) {
    toast("Each square is a day. Color intensity is how many workflow executions started that day.");
    return;
  }
  const cell = event.target.closest(".contrib-cell[data-date]");
  if (!cell || !graph.contains(cell) || cell.classList.contains("is-future")) return;
  applyWorkspaceExecDayFilter(cell.getAttribute("data-date"));
});

document.addEventListener("pointerover", (event) => {
  const graph = event.target.closest?.("[data-contrib-graph]");
  if (!graph) return;
  const cell = event.target.closest(".contrib-cell[data-date]");
  if (!cell || !graph.contains(cell)) return;
  showContribTooltip(cell);
});

document.addEventListener("pointerout", (event) => {
  const cell = event.target.closest?.(".contrib-cell[data-date]");
  if (!cell || !cell.closest("[data-contrib-graph]")) return;
  const next = event.relatedTarget;
  if (next && (cell.contains(next) || next.closest?.("#dash-contrib-tooltip"))) return;
  window.clearTimeout(contribTipHideTimer);
  contribTipHideTimer = window.setTimeout(hideContribTooltip, 120);
});

document.addEventListener("focusin", (event) => {
  const cell = event.target.closest?.(".contrib-cell[data-date]");
  if (cell?.closest("[data-contrib-graph]")) showContribTooltip(cell);
});

document.addEventListener("focusout", (event) => {
  const graph = event.target.closest?.("[data-contrib-graph]");
  if (!graph) return;
  const next = event.relatedTarget;
  if (next?.closest?.("[data-contrib-graph]") || next?.closest?.("#dash-contrib-tooltip")) return;
  window.clearTimeout(contribTipHideTimer);
  contribTipHideTimer = window.setTimeout(hideContribTooltip, 120);
});

window.addEventListener(
  "scroll",
  () => {
    if (!document.getElementById("dash-contrib-tooltip")?.classList.contains("is-visible")) return;
    hideContribTooltip();
  },
  true,
);

document.getElementById("ws-sch-search")?.addEventListener("input", (event) => {
  workspaceSchFilters.search = String(event.target.value || "");
  renderWorkspaceSchedules(workspaceSchedulesCache);
});

document.getElementById("ws-sch-status")?.addEventListener("change", (event) => {
  workspaceSchFilters.status = String(event.target.value || "");
  renderWorkspaceSchedules(workspaceSchedulesCache);
});

document.getElementById("ws-sch-member")?.addEventListener("change", (event) => {
  workspaceSchFilters.member = String(event.target.value || "");
  renderWorkspaceSchedules(workspaceSchedulesCache);
});

document.getElementById("ws-sch-sort")?.addEventListener("change", (event) => {
  workspaceSchFilters.sort = String(event.target.value || "next_asc");
  renderWorkspaceSchedules(workspaceSchedulesCache);
});

document.getElementById("ws-sch-clear")?.addEventListener("click", () => {
  workspaceSchFilters.search = "";
  workspaceSchFilters.status = "";
  workspaceSchFilters.member = "";
  workspaceSchFilters.sort = "next_asc";
  renderWorkspaceSchedules(workspaceSchedulesCache);
});

document.getElementById("workspace-schedules")?.addEventListener("change", async (e) => {
  const nextInput = e.target.closest("[data-ws-sch-next-run]");
  if (!nextInput) return;
  const id = nextInput.getAttribute("data-ws-sch-next-run");
  const memberId = nextInput.getAttribute("data-ws-sch-member");
  if (!id || !memberId) return;
  nextInput.disabled = true;
  try {
    await saveScheduleNextRun(id, nextInput.value, memberId, { reload: "workspace" });
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err));
    await loadWorkspaceSchedules();
  } finally {
    nextInput.disabled = false;
  }
});

document.getElementById("workspace-schedules")?.addEventListener("click", async (e) => {
  const openBtn = e.target.closest("[data-ws-sch-open]");
  if (openBtn) {
    e.preventDefault();
    const memberId = openBtn.getAttribute("data-ws-sch-open");
    if (memberId) navigate(orgHash(`/members/${encodeURIComponent(memberId)}/scheduler`));
    return;
  }
  const memberLink = e.target.closest("a[data-ws-sch-member]");
  if (memberLink) {
    e.preventDefault();
    const memberId = memberLink.getAttribute("data-ws-sch-member");
    if (memberId) navigate(orgHash(`/members/${encodeURIComponent(memberId)}/scheduler`));
    return;
  }
  const runBtn = e.target.closest("[data-ws-sch-run]");
  if (runBtn) {
    const id = runBtn.getAttribute("data-ws-sch-run");
    const memberId = runBtn.getAttribute("data-ws-sch-member");
    if (!id || !memberId) return;
    runBtn.disabled = true;
    runBtn.textContent = "Running…";
    try {
      await api(`/api/members/${encodeURIComponent(memberId)}/schedules/${encodeURIComponent(id)}/run`, {
        method: "POST",
      });
      toast("Scheduled workflow ran.");
      await loadWorkspaceSchedules();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err));
    } finally {
      runBtn.disabled = false;
      runBtn.textContent = "Run now";
    }
    return;
  }
  const toggleBtn = e.target.closest("[data-ws-sch-toggle]");
  if (toggleBtn) {
    const id = toggleBtn.getAttribute("data-ws-sch-toggle");
    const memberId = toggleBtn.getAttribute("data-ws-sch-member");
    const enabled = toggleBtn.getAttribute("data-ws-sch-enabled") !== "1";
    if (!id || !memberId) return;
    try {
      await api(`/api/members/${encodeURIComponent(memberId)}/schedules/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled }),
      });
      await loadWorkspaceSchedules();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err));
    }
  }
});

document.getElementById("ws-exec-search")?.addEventListener("input", (event) => {
  workspaceExecFilters.search = String(event.target.value || "");
  renderWorkspaceExecutions(workspaceExecutionsCache);
});

document.getElementById("ws-exec-status")?.addEventListener("change", (event) => {
  workspaceExecFilters.status = String(event.target.value || "");
  renderWorkspaceExecutions(workspaceExecutionsCache);
});

document.getElementById("ws-exec-member")?.addEventListener("change", (event) => {
  workspaceExecFilters.member = String(event.target.value || "");
  renderWorkspaceExecutions(workspaceExecutionsCache);
});

document.getElementById("ws-exec-sort")?.addEventListener("change", (event) => {
  workspaceExecFilters.sort = String(event.target.value || "created_desc");
  renderWorkspaceExecutions(workspaceExecutionsCache);
});

document.getElementById("ws-exec-clear")?.addEventListener("click", () => {
  workspaceExecFilters.search = "";
  workspaceExecFilters.status = "";
  workspaceExecFilters.member = "";
  workspaceExecFilters.day = "";
  workspaceExecFilters.sort = "created_desc";
  renderExecutionContributionGraph(workspaceExecutionsCache);
  renderWorkspaceExecutions(workspaceExecutionsCache);
});

document.getElementById("ws-exec-day-clear")?.addEventListener("click", () => {
  workspaceExecFilters.day = "";
  renderExecutionContributionGraph(workspaceExecutionsCache);
  renderWorkspaceExecutions(workspaceExecutionsCache);
});

document.querySelector(".ws-exec-tabs")?.addEventListener("click", (event) => {
  const btn = event.target.closest?.("[data-ws-exec-tab]");
  if (!btn) return;
  event.preventDefault();
  setWorkspaceExecTab(btn.getAttribute("data-ws-exec-tab"));
});

document.getElementById("exec-viz-charts")?.addEventListener("click", (event) => {
  const target = event.target.closest?.("[data-exec-status-filter]");
  if (!target || target.disabled) return;
  const next = String(target.getAttribute("data-exec-status-filter") || "");
  if (!next) return;
  event.preventDefault();
  workspaceExecFilters.status = workspaceExecFilters.status === next ? "" : next;
  setWorkspaceExecTab("details");
  renderWorkspaceExecutions(workspaceExecutionsCache);
});

document.getElementById("workspace-executions")?.addEventListener("click", (event) => {
  const memberBtn = event.target.closest?.("[data-open-exec-member]");
  if (memberBtn) {
    event.preventDefault();
    event.stopPropagation();
    navigate(orgHash(`/members/${encodeURIComponent(memberBtn.dataset.openExecMember)}`));
    return;
  }
  const th = event.target.closest?.("[data-ws-exec-sort-col]");
  if (!th) return;
  const col = th.getAttribute("data-ws-exec-sort-col");
  const map = {
    created: workspaceExecFilters.sort === "created_desc" ? "created_asc" : "created_desc",
    updated: "updated_desc",
    duration: workspaceExecFilters.sort === "duration_desc" ? "duration_asc" : "duration_desc",
    cost: workspaceExecFilters.sort === "cost_desc" ? "cost_asc" : "cost_desc",
    status: "status",
    workflow: "workflow",
    member: "member",
  };
  if (!map[col]) return;
  workspaceExecFilters.sort = map[col];
  renderWorkspaceExecutions(workspaceExecutionsCache);
});

document.getElementById("ws-wf-search")?.addEventListener("input", (event) => {
  workspaceWorkflowFilters.search = String(event.target.value || "");
  renderWorkspaceWorkflows();
});

document.getElementById("ws-wf-member")?.addEventListener("change", (event) => {
  workspaceWorkflowFilters.member = String(event.target.value || "");
  renderWorkspaceWorkflows();
});

document.getElementById("ws-wf-app")?.addEventListener("change", (event) => {
  workspaceWorkflowFilters.app = String(event.target.value || "");
  renderWorkspaceWorkflows();
});

document.getElementById("ws-wf-sort")?.addEventListener("change", (event) => {
  workspaceWorkflowFilters.sort = String(event.target.value || "name_asc");
  renderWorkspaceWorkflows();
});

document.getElementById("ws-wf-clear")?.addEventListener("click", () => {
  workspaceWorkflowFilters.search = "";
  workspaceWorkflowFilters.member = "";
  workspaceWorkflowFilters.app = "";
  workspaceWorkflowFilters.sort = "name_asc";
  renderWorkspaceWorkflows();
});

async function deleteTeamWorkflow(workflowId, workflowName) {
  const id = String(workflowId || "").trim();
  if (!id) return;
  const label = String(workflowName || id).trim() || id;
  if (!window.confirm(`Delete workflow "${label}" from this team's filesystem?\n\nThis removes team/<id>/workflows/${id}/ and cannot be undone.`)) {
    return;
  }
  await api(`/api/workflows/${encodeURIComponent(id)}`, { method: "DELETE" });
  toast(`Deleted ${label}`);
  if (activeWorkflowId === id) {
    activeWorkflowId = null;
    navigate(workspaceWorkflowsReturnHash());
  }
  await refreshOrg();
  await loadWorkspaceWorkflows();
}

async function duplicateTeamWorkflow(workflowId, workflowName) {
  const id = String(workflowId || "").trim();
  if (!id) return;
  const label = String(workflowName || id).trim() || id;
  const created = await api(`/api/workflows/${encodeURIComponent(id)}/duplicate`, {
    method: "POST",
    body: "{}",
  });
  const workflow = created.workflow;
  toast(`Duplicated "${label}" as ${workflow.name}`);
  await refreshOrg();
  await loadWorkspaceWorkflows();
  workflowReturnHash = workspaceWorkflowsReturnHash();
  openWorkflowBuilder(workflow.id);
}

document.getElementById("workspace-workflows")?.addEventListener("click", (event) => {
  const copyBtn = event.target.closest("[data-copy-text]");
  if (copyBtn) {
    event.preventDefault();
    event.stopPropagation();
    copyText(copyBtn.dataset.copyText).then(
      () => toast(`${copyBtn.dataset.copyLabel || "Text"} copied`),
      () => toast("Could not copy", true),
    );
    return;
  }
  const duplicateBtn = event.target.closest("[data-duplicate-workflow]");
  if (duplicateBtn) {
    event.preventDefault();
    event.stopPropagation();
    duplicateTeamWorkflow(
      duplicateBtn.dataset.duplicateWorkflow,
      duplicateBtn.dataset.duplicateWorkflowName,
    ).catch((err) => toast(err.message, true));
    return;
  }
  const deleteBtn = event.target.closest("[data-delete-workflow]");
  if (deleteBtn) {
    event.preventDefault();
    event.stopPropagation();
    deleteTeamWorkflow(deleteBtn.dataset.deleteWorkflow, deleteBtn.dataset.deleteWorkflowName).catch((err) =>
      toast(err.message, true),
    );
    return;
  }
  const empBtn = event.target.closest("[data-open-workflow-member]");
  if (empBtn) {
    event.preventDefault();
    event.stopPropagation();
    navigate(orgHash(`/members/${encodeURIComponent(empBtn.dataset.openWorkflowMember)}/workflows`));
    return;
  }
  const th = event.target.closest?.("[data-ws-wf-sort-col]");
  if (th) {
    const col = th.getAttribute("data-ws-wf-sort-col");
    const map = {
      name: workspaceWorkflowFilters.sort === "name_asc" ? "name_desc" : "name_asc",
      runs: workspaceWorkflowFilters.sort === "runs_desc" ? "runs_asc" : "runs_desc",
      steps: workspaceWorkflowFilters.sort === "steps_desc" ? "steps_asc" : "steps_desc",
      members: "members_desc",
    };
    if (!map[col]) return;
    workspaceWorkflowFilters.sort = map[col];
    renderWorkspaceWorkflows();
    return;
  }
  const editBtn = event.target.closest("[data-workspace-edit-workflow]");
  if (editBtn) {
    workflowReturnHash = workspaceWorkflowsReturnHash();
    openWorkflowBuilder(editBtn.dataset.workspaceEditWorkflow);
    return;
  }
  const runBtn = event.target.closest("[data-workspace-run-workflow]");
  if (runBtn) {
    event.preventDefault();
    event.stopPropagation();
    workflowReturnHash = workspaceWorkflowsReturnHash();
    openWorkflowBuilder(runBtn.dataset.workspaceRunWorkflow);
    return;
  }
});

document.getElementById("workflows-view")?.addEventListener("click", (event) => {
  const tabBtn = event.target.closest("[data-ws-wf-tab]");
  if (!tabBtn) return;
  const tab = tabBtn.getAttribute("data-ws-wf-tab") === "available" ? "available" : "assigned";
  navigate(workspaceHashFor(tab === "available" ? "/workflows/available" : "/workflows"));
});

document.getElementById("workspace-workflows")?.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  const row = event.target.closest?.("tr[data-workspace-edit-workflow]");
  if (!row || event.target.closest("button, a, input, select, textarea")) return;
  event.preventDefault();
  workflowReturnHash = workspaceWorkflowsReturnHash();
  openWorkflowBuilder(row.dataset.workspaceEditWorkflow);
});

document.getElementById("hs-nav-apps")?.addEventListener("click", (e) => {
  e.preventDefault();
  const onAppsView = Boolean(workspaceAppsViewEl && !workspaceAppsViewEl.classList.contains("hidden"));
  if (onAppsView && !getActiveWorkspaceAppId()) {
    setWorkspaceAppsNavExpanded(!workspaceAppsNavExpanded);
    return;
  }
  setWorkspaceAppsNavExpanded(true);
  navigate(workspaceHashFor("/apps"));
});

document.getElementById("hs-workspace-apps-subnav")?.addEventListener("click", (e) => {
  const link = e.target.closest?.("[data-workspace-app-nav]");
  if (!link) return;
  e.preventDefault();
  const appId = link.getAttribute("data-workspace-app-nav");
  if (!appId) return;
  setWorkspaceAppsNavExpanded(true);
  navigate(workspaceHashFor(`/apps/${encodeURIComponent(appId)}`));
});

workspaceMarketplaceRootEl?.addEventListener("click", async (e) => {
  const tabBtn = e.target.closest?.("[data-ws-marketplace-tab]");
  if (tabBtn) {
    const tab = tabBtn.getAttribute("data-ws-marketplace-tab") || "apps";
    navigate(marketplaceBrowseHash(tab, marketplaceBrowseState));
    return;
  }
  const stateBtn = e.target.closest?.("[data-ws-marketplace-state]");
  if (stateBtn) {
    const state = stateBtn.getAttribute("data-ws-marketplace-state") === "install" ? "install" : "installed";
    navigate(marketplaceBrowseHash(marketplaceBrowseTab, state));
    return;
  }
  const installBtn = e.target.closest?.("[data-marketplace-browse-install]");
  if (installBtn) {
    installBtn.disabled = true;
    try {
      await installMarketplaceBrowseItem(installBtn.dataset.marketplaceKind, installBtn.dataset.marketplaceBrowseInstall);
    } catch (err) {
      toast(err.message, true);
    } finally {
      installBtn.disabled = false;
    }
    return;
  }
  const deleteBtn = e.target.closest?.("[data-marketplace-browse-delete]");
  if (deleteBtn) {
    deleteBtn.disabled = true;
    try {
      await setMarketplaceBrowsePackageState(
        deleteBtn.dataset.marketplaceKind,
        deleteBtn.dataset.marketplaceBrowseDelete,
        "delete",
      );
    } catch (err) {
      toast(err.message, true);
    } finally {
      deleteBtn.disabled = false;
    }
  }
});

workspaceMarketplaceRootEl?.addEventListener("change", async (e) => {
  const toggle = e.target.closest?.("[data-toggle-marketplace-package]");
  if (!toggle) return;
  await onPackageEnableToggle(toggle);
});

workspaceMarketplaceRootEl?.addEventListener("input", (e) => {
  if (e.target?.id === "ws-marketplace-search") renderMarketplaceBrowseList();
});

workspaceAppsRootEl?.addEventListener("click", async (e) => {
  const tabBtn = e.target.closest?.("[data-ws-apps-tab]");
  if (tabBtn) {
    const tab = tabBtn.getAttribute("data-ws-apps-tab");
    navigate(workspaceHashFor(tab === "install" ? "/apps/install" : "/apps"));
    return;
  }

  const openAppBtn = e.target.closest?.("[data-ws-open-app]");
  if (openAppBtn) {
    const appId = openAppBtn.getAttribute("data-ws-open-app");
    if (appId) navigate(workspaceHashFor(`/apps/${encodeURIComponent(appId)}`));
    return;
  }

  if (e.target.closest?.("[data-ws-apps-home]")) {
    navigate(workspaceHashFor("/apps"));
    return;
  }

  if (e.target.closest?.("[data-ws-apps-add]")) {
    navigate(workspaceHashFor("/apps/install"));
    return;
  }

  const installBtn = e.target.closest?.("[data-marketplace-install]");
  if (installBtn) {
    installBtn.disabled = true;
    try {
      await installMarketplaceApp(installBtn.dataset.marketplaceInstall);
    } catch (err) {
      toast(err.message, true);
    } finally {
      installBtn.disabled = false;
    }
    return;
  }

  const deleteAppBtn = e.target.closest?.("[data-ws-delete-app]");
  if (deleteAppBtn) {
    deleteAppBtn.disabled = true;
    try {
      await setMarketplaceBrowsePackageState("app", deleteAppBtn.dataset.wsDeleteApp, "delete");
    } catch (err) {
      toast(err.message, true);
    } finally {
      deleteAppBtn.disabled = false;
    }
    return;
  }

  if (e.target.closest?.("[data-ws-apps-configure], [data-ws-apps-go-admin]")) {
    pendingSettingsScrollTo = "#org-apps-panel";
    navigate(workspaceHashFor("/settings"));
    return;
  }
});

workspaceAppsRootEl?.addEventListener("input", (e) => {
  if (e.target?.id === "org-marketplace-search") renderMarketplaceList();
});

workspaceAppsRootEl?.addEventListener("change", async (e) => {
  const toggle = e.target.closest?.("[data-toggle-ws-app]");
  if (toggle) {
    await onPackageEnableToggle(toggle);
    return;
  }
  if (e.target?.id !== "org-marketplace-zip") return;
  const input = e.target;
  const file = input.files && input.files[0];
  input.value = "";
  try {
    await uploadMarketplaceZip(file);
  } catch (err) {
    toast(err.message, true);
  }
});

// Members page: search and filters
document.getElementById("members-search")?.addEventListener("input", (e) => {
  memberFilters.search = e.target.value;
  renderMembers();
});

function bindMemberFilter(id, key) {
  document.getElementById(id)?.addEventListener("change", (e) => {
    memberFilters[key] = e.target.value;
    renderMembers();
  });
}
bindMemberFilter("members-filter-provider", "provider");
bindMemberFilter("members-filter-app", "app");
bindMemberFilter("members-filter-delegation", "delegation");

document.getElementById("members-filter-clear")?.addEventListener("click", () => {
  Object.assign(memberFilters, { search: "", provider: "", app: "", delegation: "" });
  const search = document.getElementById("members-search");
  if (search) search.value = "";
  populateMemberFilters();
  renderMembers();
});

// Dashboard actions
document.getElementById("kpi-members")?.addEventListener("click", () => {
  navigate(orgHash("/members"));
});
document.getElementById("kpi-workflows")?.addEventListener("click", () => {
  navigate(orgHash("/workflows"));
});
document.getElementById("kpi-executions")?.addEventListener("click", () => {
  navigate(orgHash("/executions"));
});
document.getElementById("kpi-providers")?.addEventListener("click", () => {
  pendingSettingsScrollTo = "#org-providers-panel";
  navigate(orgHash("/settings"));
});
document.getElementById("kpi-apps")?.addEventListener("click", () => {
  navigate(orgHash("/apps"));
});
document.getElementById("kpi-users")?.addEventListener("click", () => {
  navigate(orgHash("/users"));
});
document.getElementById("dash-view-all-members")?.addEventListener("click", () => {
  navigate(orgHash("/members"));
});
document.getElementById("dash-members")?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-dash-open-member]");
  if (btn) navigate(orgHash(`/members/${btn.dataset.dashOpenMember}`));
});

onRouteChange(() => {
  routeFromHash().catch((err) => toast(err.message, true));
});

// Keep the loading cover up until the first route has rendered, then reveal the app.
try {
  checkHealth().catch(() => undefined);
  await loadOrgs();
  // Old hash links (/#/team/1/...) become path URLs, and the root goes to Org Admin.
  if (location.hash.startsWith("#/")) history.replaceState(null, "", location.hash.slice(1));
  if (currentPath() === "/") {
    history.replaceState(null, "", IS_WORKFORCE_HOST ? "/workforce" : "/admin");
  }
  await initIntegrationRegistry({
    api,
    toast,
    copyText,
    navigate,
    orgHash,
    workspaceHashFor,
    skillDisplayName,
    focusOrgAppSettings,
    isWorkforceHost: IS_WORKFORCE_HOST,
    getOrgId: () => activeOrgId,
    getActiveMemberId: () => activeMemberId,
    isWorkspaceAppAvailable: (id) => enabledConfiguredWorkspaceApps().some((a) => a.id === id),
  });
  await routeFromHash();
  mountStatusWidgets(document.getElementById("hs-status-toolbar"));
} catch (err) {
  toast(err.message, true);
} finally {
  document.body.classList.remove("app-booting");
}

// Mobile sidebar menu: the nav collapses into a dropdown on phones.
// The toggle shows the current page name and closes after a link is chosen.
(() => {
  const aside = document.querySelector(".hs-sidebar");
  const toggle = document.getElementById("hs-mobile-nav-toggle");
  const label = document.getElementById("hs-mobile-nav-label");
  if (!aside || !toggle || !label) return;

  const setOpen = (open) => {
    aside.classList.toggle("is-menu-open", open);
    toggle.setAttribute("aria-expanded", String(open));
  };

  const refreshLabel = () => {
    const activeItem = [...aside.querySelectorAll(".hs-sidebar-nav:not(.hidden) .hs-nav-item.active")][0];
    label.textContent = activeItem ? activeItem.textContent.trim() : "Menu";
  };

  toggle.addEventListener("click", () => setOpen(!aside.classList.contains("is-menu-open")));
  aside.addEventListener("click", (event) => {
    if (event.target.closest(".hs-nav-item")) setOpen(false);
  });
  new MutationObserver(refreshLabel).observe(aside, { subtree: true, attributes: true, attributeFilter: ["class"] });
  refreshLabel();
})();

/* ==========================================================================
   Webhook code samples (language dropdown)
   ========================================================================== */
const WH_SECRET_PLACEHOLDER = "YOUR_BEARER_TOKEN";

const pyLiteral = (value, indent = 0) => {
  const pad = "    ".repeat(indent + 1);
  const end = "    ".repeat(indent);
  if (value === null) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (Array.isArray(value)) {
    return value.length ? `[\n${value.map((v) => pad + pyLiteral(v, indent + 1)).join(",\n")}\n${end}]` : "[]";
  }
  if (typeof value === "object") {
    const keys = Object.keys(value);
    return keys.length
      ? `{\n${keys.map((k) => `${pad}${JSON.stringify(k)}: ${pyLiteral(value[k], indent + 1)}`).join(",\n")}\n${end}}`
      : "{}";
  }
  return JSON.stringify(value);
};

const WH_LANGUAGES = {
  curl: {
    label: "cURL",
    build: ({ url, json, secret }) =>
      `curl -X POST "${url}" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer ${secret}" \\\n  -d '${JSON.stringify(JSON.parse(json))}'`,
  },
  javascript: {
    label: "JavaScript (fetch)",
    build: ({ url, json, secret }) => `const response = await fetch("${url}", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Authorization": "Bearer ${secret}",
  },
  body: JSON.stringify(${json}),
});

console.log(response.status, await response.json());`,
  },
  node: {
    label: "Node.js (axios)",
    build: ({ url, json, secret }) => `import axios from "axios";

const { status, data } = await axios.post(
  "${url}",
  ${json.replace(/\n/g, "\n  ")},
  { headers: { Authorization: "Bearer ${secret}" } },
);

console.log(status, data);`,
  },
  python: {
    label: "Python (requests)",
    build: ({ url, json, secret }) => `import requests

response = requests.post(
    "${url}",
    headers={"Authorization": "Bearer ${secret}"},
    json=${pyLiteral(JSON.parse(json), 1)},
    timeout=60,
)

print(response.status_code, response.json())`,
  },
  php: {
    label: "PHP (cURL)",
    build: ({ url, json, secret }) => `<?php
$payload = <<<'JSON'
${json}
JSON;

$ch = curl_init("${url}");
curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_POSTFIELDS => $payload,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => [
        "Content-Type: application/json",
        "Authorization: Bearer ${secret}",
    ],
]);

$body = curl_exec($ch);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

echo $status . " " . $body;`,
  },
  ruby: {
    label: "Ruby (Net::HTTP)",
    build: ({ url, json, secret }) => `require "net/http"
require "json"

uri = URI("${url}")
request = Net::HTTP::Post.new(uri, {
  "Content-Type" => "application/json",
  "Authorization" => "Bearer ${secret}",
})
request.body = <<~JSON
${json}
JSON

response = Net::HTTP.start(uri.hostname, uri.port, use_ssl: uri.scheme == "https") do |http|
  http.request(request)
end

puts response.code, response.body`,
  },
  go: {
    label: "Go",
    build: ({ url, json, secret }) => `package main

import (
	"fmt"
	"io"
	"net/http"
	"strings"
)

func main() {
	payload := strings.NewReader(\`${json}\`)

	req, _ := http.NewRequest("POST", "${url}", payload)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer ${secret}")

	res, err := http.DefaultClient.Do(req)
	if err != nil {
		panic(err)
	}
	defer res.Body.Close()

	body, _ := io.ReadAll(res.Body)
	fmt.Println(res.StatusCode, string(body))
}`,
  },
  java: {
    label: "Java (HttpClient)",
    build: ({ url, json, secret }) => `import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;

public class WebhookExample {
    public static void main(String[] args) throws Exception {
        String payload = """
${json.replace(/^/gm, "            ")}
            """;

        HttpRequest request = HttpRequest.newBuilder()
            .uri(URI.create("${url}"))
            .header("Content-Type", "application/json")
            .header("Authorization", "Bearer ${secret}")
            .POST(HttpRequest.BodyPublishers.ofString(payload))
            .build();

        HttpResponse<String> response = HttpClient.newHttpClient()
            .send(request, HttpResponse.BodyHandlers.ofString());

        System.out.println(response.statusCode() + " " + response.body());
    }
}`,
  },
  csharp: {
    label: "C# (HttpClient)",
    build: ({ url, json, secret }) => `using System.Net.Http;
using System.Text;

using var client = new HttpClient();
client.DefaultRequestHeaders.Add("Authorization", "Bearer ${secret}");

var payload = @"${json.replace(/"/g, '""')}";

var response = await client.PostAsync(
    "${url}",
    new StringContent(payload, Encoding.UTF8, "application/json"));

Console.WriteLine($"{(int)response.StatusCode} {await response.Content.ReadAsStringAsync()}");`,
  },
  powershell: {
    label: "PowerShell",
    build: ({ url, json, secret }) => `$body = @'
${json}
'@

Invoke-RestMethod -Method Post -Uri "${url}" \`
  -ContentType "application/json" \`
  -Headers @{ "Authorization" = "Bearer ${secret}" } \`
  -Body $body`,
  },
};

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
  if (ev.type === "step-skipped" || p.skipped) {
    return `${stepId || "step"} skipped${stepType ? ` (${stepType})` : ""}`;
  }
  if (ev.type === "step-succeeded") {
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
  if (p.summary) lines.push(String(p.summary));
  else if (p.error) lines.push(String(p.error));
  else if (Array.isArray(p.log_messages) && p.log_messages.length) {
    lines.push(p.log_messages.map((m) => String(m)).join("\n"));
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

/** Step output JSON — omit reply text when chat is the source of truth. */
function renderExecutionEventStructuredText(ev) {
  const raw = ev?.payload;
  if (!raw || typeof raw !== "object") return "";
  const p = { ...raw };
  if (p.detail_source === "chat" || (p.chat_id && p.member_id)) {
    delete p.summary;
    delete p.reply;
    delete p.text;
  }
  return JSON.stringify(p, null, 2);
}

function renderExecEventCodeBlock(text) {
  if (!text) return `<p class="empty exec-event-empty">Nothing recorded.</p>`;
  return `<pre class="exec-event-code"><code>${escapeHtml(text)}</code></pre>`;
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
          const retrying = ev.type === "step-retry";
          const showRetry =
            Boolean(retryExecutionId) && failed && at === retryEventAt && Boolean(p.step_id);
          const badge = skipped
            ? `<span class="badge">skipped</span>`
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
          ${renderExecEventCodeBlock(detailText)}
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

function renderExecutionLogsTab(logs) {
  const list = Array.isArray(logs) ? logs : [];
  if (!list.length) {
    return `<p class="empty">No member logs reference this execution yet.</p>`;
  }
  const rows = list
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
    </div>`;
}

function openExecutionDetail(executionId) {
  if (!executionId) return;
  document.getElementById("exec-detail-backdrop")?.remove();
  navigate(orgHash(`/executions/${encodeURIComponent(executionId)}`));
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
  setChromeMode("org");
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
  navigate(orgHash("/executions"));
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

function formatCadence(sch) {
  if (sch.mode === "once") {
    return `One-time · ${sch.run_at ? new Date(sch.run_at).toLocaleString() : "—"}`;
  }
  const mins = Number(sch.interval_minutes) || 60;
  if (mins === 10080) return "Recurring · Weekly";
  if (mins === 1440) return "Recurring · Daily";
  if (mins % 60 === 0) return `Recurring · Every ${mins / 60}h`;
  return `Recurring · Every ${mins}m`;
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
  if (title) title.textContent = "Add to Scheduler";
  const hint = document.getElementById("emp-sch-edit-hint");
  if (hint) {
    hint.textContent = "";
    hint.classList.add("hidden");
  }
  const btn = document.getElementById("emp-sch-create-btn");
  if (btn) btn.textContent = "Create schedule";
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
  if (title) title.textContent = "Edit in Scheduler";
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

async function loadMemberSchedules(memberId = activeMemberId) {
  const listEl = document.getElementById("emp-sch-list");
  if (!listEl || !memberId) return;
  try {
    const data = await api(`/api/members/${encodeURIComponent(memberId)}/schedules`);
    const items = Array.isArray(data.schedules) ? data.schedules : [];
    memberSchedulesState = items;
    if (!items.length) {
      listEl.innerHTML = `<p class="empty">No scheduled workflows yet.</p>`;
      return;
    }
    const active = items.filter((sch) => sch.enabled).length;
    const paused = items.length - active;
    listEl.innerHTML = `
      <div class="emp-analytics-kpis emp-exec-kpis">
        <div class="emp-kpi"><span class="meta">Schedules</span><strong>${items.length}</strong></div>
        <div class="emp-kpi"><span class="meta">Active</span><strong>${active}</strong><span class="meta">${paused} paused</span></div>
        <div class="emp-kpi"><span class="meta">Recurring</span><strong>${items.filter((s) => s.mode === "recurring").length}</strong></div>
        <div class="emp-kpi"><span class="meta">One-time</span><strong>${items.filter((s) => s.mode !== "recurring").length}</strong></div>
      </div>
      <p class="meta">Showing ${items.length} schedule${items.length === 1 ? "" : "s"}</p>
      <div class="emp-exec-table-wrap">
        <table class="emp-exec-table">
          <thead>
            <tr>
              <th scope="col">Schedule</th>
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
            ${items
              .map((sch) => {
                const nextLocal = toDatetimeLocalValue(sch.next_run_at || sch.run_at);
                const runCount = Number(sch.run_count) || 0;
                const lastHtml = sch.last_execution_id
                  ? `<button type="button" class="exec-chip" data-execution-id="${escapeHtml(sch.last_execution_id)}" title="Open execution">
                      <span class="exec-chip-id">${escapeHtml(sch.last_execution_id)}</span>
                      ${
                        sch.last_status
                          ? `<span class="badge ${escapeHtml(sch.last_status)}">${escapeHtml(sch.last_status)}</span>`
                          : ""
                      }
                    </button>`
                  : `<span class="meta">—</span>`;
                return `
              <tr>
                <td>
                  <div class="emp-exec-workflow">
                    <strong>${escapeHtml(sch.name || sch.workflow_id)}</strong>
                    <span class="meta">${escapeHtml(sch.id || "")}</span>
                  </div>
                </td>
                <td><span class="badge ${sch.enabled ? "completed" : "pending"}">${sch.enabled ? "active" : "paused"}</span></td>
                <td>
                  <div class="emp-exec-workflow">
                    <strong>${escapeHtml(sch.mode || "—")}</strong>
                    <span class="meta">${escapeHtml(formatCadence(sch))}</span>
                  </div>
                </td>
                <td>
                  <div class="emp-exec-workflow">
                    <strong>${escapeHtml(scheduleWorkflowLabel(sch))}</strong>
                    <span class="meta">${escapeHtml(sch.workflow_id || "")}</span>
                  </div>
                </td>
                <td>
                  <input
                    type="datetime-local"
                    class="emp-sch-next-run-input"
                    data-sch-next-run="${escapeHtml(sch.id)}"
                    value="${escapeHtml(nextLocal)}"
                    title="${escapeHtml(sch.next_run_at || "Set next run")}"
                    aria-label="Next run for ${escapeHtml(sch.name || sch.id)}"
                  />
                </td>
                <td>${lastHtml}</td>
                <td><strong title="Executions for this member + workflow">${runCount}</strong></td>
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
      </div>`;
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
      toast("Schedule updated.");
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
      toast("Schedule created.");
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
      toast("Schedule not found. Refresh and try again.");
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
      toast("Scheduled workflow ran.");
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
    toast("Schedule deleted.");
    await loadMemberSchedules(activeMemberId);
  }
});

// ---------------------------------------------------------------------------
// Enterprise Workforce — Connected Teams Registry
// ---------------------------------------------------------------------------
var workforceTeamsState = [];

function renderWorkforceTeams() {
  const listEl = document.getElementById("wf-teams-list");
  const dashSummaryEl = document.getElementById("wf-dash-teams-summary");
  const statsEl = document.getElementById("wf-enterprise-stats");
  if (!listEl && !dashSummaryEl) return;

  const total = workforceTeamsState.length;
  const online = workforceTeamsState.filter((t) => t.health?.ok).length;
  const totalMembers = workforceTeamsState.reduce((sum, t) => sum + (t.health?.members || 0), 0);
  const totalWorkflows = workforceTeamsState.reduce((sum, t) => sum + (t.health?.workflows || 0), 0);

  if (statsEl) {
    statsEl.innerHTML = `
      <div class="wf-enterprise-stat"><strong>${total}</strong><span>Connected Teams</span></div>
      <div class="wf-enterprise-stat"><strong>${online}/${total}</strong><span>Online</span></div>
      <div class="wf-enterprise-stat"><strong>${totalMembers}</strong><span>Members</span></div>
      <div class="wf-enterprise-stat"><strong>${totalWorkflows}</strong><span>Workflows</span></div>
    `;
  }

  const cardsHtml = !total
    ? `<div class="empty">No Teams connected yet. Open the Teams tab to connect a local organization or a remote Team server.</div>`
    : workforceTeamsState
        .map((team) => {
          const initials = (team.name || "TM").slice(0, 2).toUpperCase();
          const health = team.health;
          const statusBadge = !health
            ? `<span class="wf-team-badge">Checking…</span>`
            : health.ok
              ? `<span class="wf-team-badge is-online">● Online · ${health.latency_ms}ms</span>`
              : `<span class="wf-team-badge is-offline">● Offline${health.error ? ` (${escapeHtml(health.error)})` : ""}</span>`;
          const kindBadge = `<span class="wf-team-badge">${team.kind === "remote" ? "Remote" : "Local"}</span>`;
          const subline =
            team.kind === "local"
              ? `Team ID: ${escapeHtml(team.team_id || "")}${
                  health?.ok && typeof health.members === "number"
                    ? ` · ${health.members} member${health.members === 1 ? "" : "s"} · ${health.workflows} workflow${health.workflows === 1 ? "" : "s"}`
                    : ""
                }`
              : `${escapeHtml(team.url || "")}${team.has_token ? " · Bearer auth" : ""}`;
          const openHref =
            team.kind === "local"
              ? `${IS_WORKFORCE_HOST ? siblingPortalOrigin("team") : ""}/team/${encodeURIComponent(team.team_id || "")}`
              : escapeHtml(team.url || "#");
          const openAttrs =
            team.kind === "remote" || IS_WORKFORCE_HOST
              ? `target="_blank" rel="noopener noreferrer"`
              : "";

          return `
            <div class="wf-team-card" data-wf-team-id="${escapeHtml(team.id)}">
              <div class="wf-team-card-main">
                <div class="org-avatar">${escapeHtml(initials)}</div>
                <div class="wf-team-card-info">
                  <div class="wf-team-card-title">
                    <strong>${escapeHtml(team.name)}</strong>
                    ${kindBadge}
                    ${statusBadge}
                  </div>
                  <p class="meta" style="margin:0.2rem 0 0">${team.description ? `${escapeHtml(team.description)} · ` : ""}${subline}</p>
                </div>
              </div>
              <div class="wf-team-card-actions">
                <a class="ghost" href="${openHref}" ${openAttrs}>Open Team →</a>
                <button type="button" class="ghost" data-wf-team-check="${escapeHtml(team.id)}">Check</button>
                <button type="button" class="ghost danger" data-wf-team-delete="${escapeHtml(team.id)}">Disconnect</button>
              </div>
            </div>
          `;
        })
        .join("");

  if (listEl) listEl.innerHTML = cardsHtml;
  if (dashSummaryEl) dashSummaryEl.innerHTML = cardsHtml;
}

async function loadWorkforceTeams(check = true) {
  const res = await api(`/api/workforce/teams${check ? "?check=1" : ""}`);
  workforceTeamsState = Array.isArray(res.teams) ? res.teams : [];
  renderWorkforceTeams();
}

function populateWorkforceLocalOrgSelect() {
  const select = document.getElementById("wf-team-org-id");
  if (!select) return;
  select.innerHTML = orgList
    .map((o) => `<option value="${escapeHtml(o.id)}">${escapeHtml(o.name)} (${escapeHtml(o.id)})</option>`)
    .join("");
}

async function showWorkforce(section = "dashboard") {
  hideAllViews();
  workforceView?.classList.remove("hidden");
  setChromeMode("workforce");
  stopMemberLogsPolling();
  activeOrgId = null;
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;

  const isTeams = section === "teams";
  document.getElementById("wf-dashboard-panel")?.classList.toggle("hidden", isTeams);
  document.getElementById("wf-teams-panel")?.classList.toggle("hidden", !isTeams);
  document.querySelectorAll("#hs-workforce-nav [data-workforce-page]").forEach((el) => {
    el.classList.toggle("active", el.getAttribute("data-workforce-page") === section);
  });

  const topbarOrg = document.getElementById("topbar-org-name");
  if (topbarOrg) topbarOrg.textContent = "Workforce";
  const orgNameEl = document.getElementById("org-name");
  if (orgNameEl) orgNameEl.textContent = isTeams ? "Connected Teams" : "Enterprise Workforce";
  const orgDescEl = document.getElementById("org-description");
  if (orgDescEl) {
    orgDescEl.textContent = isTeams
      ? "Connect and manage local organizations or remote Team servers."
      : "Live overview across all connected Teams.";
  }
  document.title = `${isTeams ? "Teams" : "Dashboard"} · Enterprise Workforce`;
  await loadOrgs();
  populateWorkforceLocalOrgSelect();
  await loadWorkforceTeams(true);
}

document.getElementById("wf-dash-refresh")?.addEventListener("click", async () => {
  try {
    await loadWorkforceTeams(true);
    toast("Refreshed Team health.");
  } catch (err) {
    toast(err.message || "Health check failed.", true);
  }
});

document.getElementById("wf-team-kind")?.addEventListener("change", (event) => {
  const isRemote = event.target.value === "remote";
  document.getElementById("wf-team-local-wrap")?.classList.toggle("hidden", isRemote);
  document.getElementById("wf-team-url-wrap")?.classList.toggle("hidden", !isRemote);
  document.getElementById("wf-team-token-wrap")?.classList.toggle("hidden", !isRemote);
});

document.getElementById("wf-teams-refresh")?.addEventListener("click", async () => {
  try {
    await loadWorkforceTeams(true);
    toast("Checked health for all connected Teams.");
  } catch (err) {
    toast(err.message || "Health check failed.", true);
  }
});

function closeConnectTeamModal() {
  document.getElementById("wf-connect-team-modal")?.classList.add("hidden");
}

document.getElementById("wf-open-connect-team-modal")?.addEventListener("click", () => {
  populateWorkforceLocalOrgSelect();
  document.getElementById("wf-connect-team-modal")?.classList.remove("hidden");
});

document.getElementById("wf-close-connect-team-modal")?.addEventListener("click", closeConnectTeamModal);
document.getElementById("wf-cancel-connect-team-modal")?.addEventListener("click", closeConnectTeamModal);
document.getElementById("wf-connect-team-modal")?.addEventListener("click", (event) => {
  if (event.target.id === "wf-connect-team-modal") closeConnectTeamModal();
});

document.getElementById("wf-connect-team-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const kind = document.getElementById("wf-team-kind")?.value || "local";
  const team_id = document.getElementById("wf-team-org-id")?.value || "";
  const url = document.getElementById("wf-team-url")?.value?.trim() || "";
  const bearer_token = document.getElementById("wf-team-token")?.value?.trim() || "";
  const name = document.getElementById("wf-team-name")?.value?.trim() || "";
  const description = document.getElementById("wf-team-description")?.value?.trim() || "";
  try {
    await api("/api/workforce/teams", {
      method: "POST",
      body: JSON.stringify({ kind, team_id, url, bearer_token, name, description }),
    });
    event.target.reset();
    document.getElementById("wf-team-local-wrap")?.classList.remove("hidden");
    document.getElementById("wf-team-url-wrap")?.classList.add("hidden");
    document.getElementById("wf-team-token-wrap")?.classList.add("hidden");
    closeConnectTeamModal();
    toast("Team connected.");
    await loadWorkforceTeams(true);
  } catch (err) {
    toast(err.message || "Failed to connect Team.", true);
  }
});

document.getElementById("wf-teams-list")?.addEventListener("click", async (event) => {
  const checkBtn = event.target.closest("[data-wf-team-check]");
  if (checkBtn) {
    const id = checkBtn.getAttribute("data-wf-team-check");
    checkBtn.disabled = true;
    try {
      const res = await api(`/api/workforce/teams/${encodeURIComponent(id)}/health`, { method: "POST" });
      workforceTeamsState = workforceTeamsState.map((t) =>
        t.id === id ? { ...t, health: res.health } : t,
      );
      renderWorkforceTeams();
      toast(res.health?.ok ? "Team is online." : `Team offline: ${res.health?.error || "unreachable"}`, !res.health?.ok);
    } catch (err) {
      toast(err.message || "Health check failed.", true);
    } finally {
      checkBtn.disabled = false;
    }
    return;
  }

  const delBtn = event.target.closest("[data-wf-team-delete]");
  if (delBtn) {
    const id = delBtn.getAttribute("data-wf-team-delete");
    const team = workforceTeamsState.find((t) => t.id === id);
    const confirmed = await openConfirmModal({
      title: "Disconnect Team?",
      message: `Remove "${team?.name || id}" from Enterprise Workforce? The underlying Team organization and data will not be deleted.`,
      confirmLabel: "Disconnect",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api(`/api/workforce/teams/${encodeURIComponent(id)}`, { method: "DELETE" });
      toast("Team disconnected.");
      await loadWorkforceTeams(true);
    } catch (err) {
      toast(err.message || "Failed to disconnect Team.", true);
    }
  }
});

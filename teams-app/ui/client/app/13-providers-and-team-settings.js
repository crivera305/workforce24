// 13-providers-and-team-settings.js — Team settings tabs/shell, users list, onboarding, team files, and member page routing (showMember).
const TEAM_SETTINGS_TABS = ["profile", "ai", "apps", "governance"];
const TEAM_AI_SUBTABS = ["providers", "priority"];

function updateTeamSettingsTabUi(adminPage = "settings") {
  const isSettings = adminPage === "settings";
  document.getElementById("team-settings-tabs")?.classList.toggle("hidden", !isSettings);
  document
    .getElementById("team-ai-subtabs")
    ?.classList.toggle("hidden", !isSettings || activeTeamSettingsTab !== "ai");
  document.querySelectorAll("[data-team-settings-tab]").forEach((btn) => {
    const active = btn.dataset.teamSettingsTab === activeTeamSettingsTab;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  document.querySelectorAll("[data-team-ai-subtab]").forEach((btn) => {
    const active = btn.dataset.teamAiSubtab === activeTeamAiSubtab;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  if (!isSettings) return;
  const showProfile = activeTeamSettingsTab === "profile";
  const showProviders = activeTeamSettingsTab === "ai" && activeTeamAiSubtab === "providers";
  const showPriority = activeTeamSettingsTab === "ai" && activeTeamAiSubtab === "priority";
  const showApps = activeTeamSettingsTab === "apps";
  const showGovernance = activeTeamSettingsTab === "governance";
  document.getElementById("team-profile-panel")?.classList.toggle("hidden", !showProfile);
  document.getElementById("team-providers-panel")?.classList.toggle("hidden", !showProviders);
  document.getElementById("team-priority-panel")?.classList.toggle("hidden", !showPriority);
  document.getElementById("team-apps-panel")?.classList.toggle("hidden", !showApps);
  document.getElementById("team-governance-panel")?.classList.toggle("hidden", !showGovernance);
}

function setTeamSettingsTab(tab, options = {}) {
  if (TEAM_SETTINGS_TABS.includes(tab)) activeTeamSettingsTab = tab;
  if (options.aiSubtab && TEAM_AI_SUBTABS.includes(options.aiSubtab)) {
    activeTeamAiSubtab = options.aiSubtab;
  }
  updateTeamSettingsTabUi("settings");
  if (activeTeamSettingsTab === "governance" && typeof loadGovernancePanel === "function") {
    loadGovernancePanel().catch((err) => toast(err.message, true));
  }
}

function renderTeamUsers(users = []) {
  const list = document.getElementById("team-users-list");
  const countEl = document.getElementById("team-users-count");
  if (countEl) {
    countEl.textContent = users.length ? `${users.length} ${users.length === 1 ? "user" : "users"}` : "";
  }
  if (!list) return;
  if (!users.length) {
    list.innerHTML = `<p class="empty settings-empty">No users added yet. Add the first person above.</p>`;
    return;
  }
  list.innerHTML = users
    .map(
      (u) => `<div class="item team-user-row" data-team-user="${escapeHtml(u.id)}">
        <div class="team-user-copy">
          <strong>${escapeHtml(u.name || u.username || u.email)}${u.disabled ? " (disabled)" : ""}</strong>
          <span class="meta">${escapeHtml(u.username)}${u.email ? ` · ${escapeHtml(u.email)}` : ""}${u.mfa_enabled ? " · MFA enabled" : ""}</span>
        </div>
        <div class="row-actions">
          <select data-team-user-role="${escapeHtml(u.id)}" aria-label="Role for ${escapeHtml(u.name || u.username || u.email)}">
            <option value="member" ${u.role === "member" ? "selected" : ""}>Workspace Member</option>
            <option value="team_admin" ${u.role === "team_admin" ? "selected" : ""}>Admin</option>
          </select>
          <button type="button" class="ghost small" data-toggle-team-user-disabled="${escapeHtml(u.id)}" data-team-user-disabled="${u.disabled ? "true" : "false"}">${u.disabled ? "Enable" : "Disable"}</button>
          <button type="button" class="ghost small danger" data-remove-team-user="${escapeHtml(u.id)}">Remove</button>
        </div>
      </div>`,
    )
    .join("");
}

function renderTeamSettings(payload) {
  syncProviderRegistry(payload);
  const team = payload.team || {};
  const settings = team.settings || {};
  const secrets = payload.secrets || {};
  const providers = payload.providers || state.providers;
  state.providers = providers;
  state.users = payload.users || [];
  state.enabledProviders = settings.enabled_providers || [];
  state.enabledApps = settings.enabled_apps || [];

  document.getElementById("team-settings-name").value = team.name || "";
  document.getElementById("team-settings-description").value = team.description || "";

  teamSecretsSnapshot = secrets;
  teamSettingsSnapshot = settings;
  renderTeamUsers(payload.users || []);
  renderTeamProviders(settings, secrets);

  const enabledApps = settings.enabled_apps || [];
  const enabledSkills = settings.enabled_skills || [];
  loadCatalog({ force: true })
    .then(() => renderTeamEnabledApps(enabledApps, secrets, enabledSkills))
    .catch((err) => toast(err.message, true));

  fillProviderSelect(document.getElementById("create-provider"), providers, providers[0]?.id || "cursor");
  fillProviderSelect(document.getElementById("settings-provider"), providers, providers[0]?.id || "cursor");
}

// Team settings pages: each page shows only its own panel(s) inside #team-settings-view.
// Settings holds the team profile, AI providers, and apps.
const TEAM_ADMIN_PAGES = {
  users: { panels: ["team-users-panel"], title: "Users & permissions", navId: "hs-nav-users" },
  onboarding: { panels: ["team-onboarding-panel"], title: "Onboarding", navId: "hs-nav-onboarding" },
  settings: {
    panels: [
      "team-profile-panel",
      "team-providers-panel",
      "team-priority-panel",
      "team-apps-panel",
      "team-governance-panel",
    ],
    title: "Settings",
    navId: "hs-nav-settings",
  },
  files: { panels: ["team-files-panel", "team-export-panel"], title: "File system", navId: "hs-nav-files" },
  marketplace: { panels: ["team-marketplace-panel"], title: "Marketplace", navId: "hs-nav-apps" },
};
const TEAM_ADMIN_ALIASES = { profile: "settings", providers: "settings", apps: "settings", governance: "settings" };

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
  const dashOnboarding = document.getElementById("dash-open-onboarding");
  if (dashOnboarding) {
    dashOnboarding.classList.toggle("hidden", hideOnboarding);
    dashOnboarding.setAttribute("aria-hidden", hideOnboarding ? "true" : "false");
    if (hideOnboarding) dashOnboarding.setAttribute("tabindex", "-1");
    else dashOnboarding.removeAttribute("tabindex");
  }
}

function onboardingDismissKey(teamId = activeTeamId) {
  return teamId ? `teams.onboarding.dismissed.${teamId}` : "";
}

function isOnboardingDismissed(teamId = activeTeamId) {
  const key = onboardingDismissKey(teamId);
  if (!key) return false;
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function setOnboardingDismissed(dismissed, teamId = activeTeamId) {
  const key = onboardingDismissKey(teamId);
  if (!key) return;
  try {
    if (dismissed) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch {
    // ignore quota / private mode
  }
}

const onboardingTotals = { setupDone: 0, setupTotal: 4 };

function updateOnboardingTotalProgress() {
  const label = document.getElementById("onboarding-total-label");
  const fill = document.getElementById("onboarding-total-fill");
  const bar = document.getElementById("onboarding-total-bar");
  if (!label || !fill || !bar) return;
  const done = onboardingTotals.setupDone;
  const total = onboardingTotals.setupTotal;
  label.textContent = `${done} of ${total} steps done`;
  const pct = total ? Math.round((done / total) * 100) : 0;
  fill.style.width = `${pct}%`;
  bar.setAttribute("aria-valuemax", String(total));
  bar.setAttribute("aria-valuenow", String(done));
}

async function loadOnboardingProgress(payload) {
  const settings = payload.team?.settings || {};
  const secrets = payload.secrets || teamSecretsSnapshot || {};
  const [membersPayload, workflowsPayload, executionsPayload] = await Promise.all([
    api("/api/members"),
    api("/api/workflows"),
    api("/api/executions"),
  ]);
  const members = membersPayload.members || [];
  const workflows = workflowsPayload.workflows || [];
  const executions = executionsPayload.executions || [];
  const providers = settings.enabled_providers || [];
  const enabledApps = settings.enabled_apps || [];

  const providerConfiguredOk = providers.some((id) => providerConfigured(id, secrets, settings));
  // Cursor may use host login without a team secret.
  const connectDone = providers.length > 0 && (providerConfiguredOk || providers.includes("cursor"));
  const membersExist = members.length > 0;
  const appAdded = enabledApps.length > 0;
  const workflowAssigned = workflows.some((w) => (w.assigned_members || w.members || []).length > 0);
  const goLiveDone = executions.length > 0 || workflowAssigned;

  const steps = [
    {
      title: "Connect AI",
      summary: "Choose the AI provider your team uses.",
      done: connectDone,
      href: teamHash("/settings"),
      action: "Open settings",
    },
    {
      title: "Add a teammate",
      summary: "Create your first AI teammate and tell them what to do.",
      done: membersExist,
      href: teamHash(membersExist ? "/members" : "/members/new"),
      action: membersExist ? "Open members" : "Add member",
    },
    {
      title: "Add an app",
      summary: "Connect a tool your team uses so members can take real actions.",
      done: appAdded,
      href: teamHash("/apps/install"),
      action: "Add app",
    },
    {
      title: "Go live",
      summary: "Assign a workflow and run it once.",
      done: goLiveDone,
      href: teamHash("/workflows"),
      action: "Open workflows",
    },
  ];

  return {
    steps,
    allDone: steps.every((s) => s.done),
    doneCount: steps.filter((s) => s.done).length,
  };
}

function finishOnboardingAndContinue() {
  const hideAgain = Boolean(document.getElementById("onboarding-dont-show")?.checked);
  if (hideAgain) setOnboardingDismissed(true);
  updateTeamSettingsNav();
  navigate(teamHash("/home"));
  if (hideAgain) toast("Onboarding hidden — open it again from the sidebar anytime");
}

async function renderTeamOnboardingPanel(payload) {
  const root = document.getElementById("team-onboarding-body");
  if (!root) return;
  root.innerHTML = `<p class="meta">Loading onboarding…</p>`;

  const { steps, doneCount } = await loadOnboardingProgress(payload);

  const stepHtml = steps
    .map(
      (step, index) => `
        <article class="onboarding-step ${step.done ? "is-complete" : ""}">
          <span class="onboarding-step-num" aria-hidden="true">${index + 1}</span>
          <div class="onboarding-step-copy">
            <h3>${escapeHtml(step.title)}${step.done ? `<span class="step-done-mark" aria-label="Done">✓</span>` : ""}</h3>
            <p class="meta onboarding-step-summary">${escapeHtml(step.summary)}</p>
          </div>
          <a class="onboarding-step-link" href="${escapeHtml(step.href)}">${escapeHtml(step.action)}</a>
        </article>`,
    )
    .join("");

  root.innerHTML = `<div class="onboarding-steps">${stepHtml}</div>`;
  onboardingTotals.setupDone = doneCount;
  onboardingTotals.setupTotal = steps.length;
  updateOnboardingTotalProgress();
}

const teamFilesState = {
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

function buildTeamFileTree(files) {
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

function sortedTeamTreeChildren(node) {
  return [...node.children.values()].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

function ensureTeamDirsExpandedFor(path) {
  if (!path) return;
  const parts = path.split("/").filter(Boolean);
  let acc = "";
  for (let i = 0; i < parts.length - 1; i += 1) {
    acc = acc ? `${acc}/${parts[i]}` : parts[i];
    teamFilesState.expandedDirs.add(acc);
  }
}

function renderTeamTreeNodes(node, depth = 0) {
  return renderGhTreeNodes(node, depth, {
    expandedDirs: teamFilesState.expandedDirs,
    selectedPath: teamFilesState.selectedPath,
    dirAttr: "data-team-toggle-dir",
    fileAttr: "data-view-team-file",
  });
}

function renderTeamFilePathCrumbs(filePath) {
  renderGhFilePathCrumbs("team-file-path-crumbs", filePath, teamFilesState.relativeRoot || "team");
}

function renderTeamConfigFilesList() {
  const listEl = document.getElementById("team-files-list");
  const countEl = document.getElementById("team-file-count");
  if (!listEl) return;

  const query = teamFilesState.query.trim().toLowerCase();
  const visible = query
    ? teamFilesState.files.filter((f) => f.path.toLowerCase().includes(query))
    : teamFilesState.files;

  if (countEl) countEl.textContent = String(visible.length);

  if (!visible.length) {
    listEl.innerHTML = query
      ? `<div class="gh-files-empty">No matching files</div>`
      : `<div class="gh-files-empty">No files found</div>`;
    return;
  }

  if (query) {
    for (const f of visible) ensureTeamDirsExpandedFor(f.path);
  }

  listEl.innerHTML = renderTeamTreeNodes(buildTeamFileTree(visible));
}

function showTeamPreviewPlaceholder(message) {
  const previewMeta = document.getElementById("team-file-preview-meta");
  const previewContent = document.getElementById("team-file-preview-content");
  if (previewMeta) previewMeta.textContent = "";
  renderTeamFilePathCrumbs("");
  if (previewContent) {
    previewContent.innerHTML = `<div class="gh-files-empty">${escapeHtml(message || "Select a file to view its contents.")}</div>`;
  }
}

async function loadTeamConfigFiles() {
  const listEl = document.getElementById("team-files-list");
  const pathEl = document.getElementById("team-files-path-display");
  const relativeEl = document.getElementById("team-files-relative-root");
  const searchEl = document.getElementById("team-file-search");
  if (!listEl) return;

  if (searchEl && searchEl.value !== teamFilesState.query) {
    searchEl.value = teamFilesState.query;
  }

  listEl.innerHTML = `<div class="gh-files-empty">Loading files…</div>`;
  showTeamPreviewPlaceholder("Loading…");

  try {
    const res = await api("/api/team-settings/files");
    teamFilesState.files = res.files || [];
    teamFilesState.total = typeof res.total === "number" ? res.total : teamFilesState.files.length;
    teamFilesState.truncated = Boolean(res.truncated);
    teamFilesState.root = res.root || "";
    teamFilesState.relativeRoot = res.relative_root || "";
    if (pathEl) pathEl.textContent = teamFilesState.root;
    if (relativeEl) relativeEl.textContent = teamFilesState.relativeRoot || "team/…";

    // Expand top-level dirs by default for a PR-like first glance.
    if (teamFilesState.expandedDirs.size === 0) {
      for (const f of teamFilesState.files) {
        const slash = f.path.indexOf("/");
        if (slash > 0) teamFilesState.expandedDirs.add(f.path.slice(0, slash));
      }
    }

    renderTeamConfigFilesList();

    if (teamFilesState.selectedPath) {
      const stillThere = teamFilesState.files.some((f) => f.path === teamFilesState.selectedPath);
      if (stillThere) {
        await viewTeamConfigFile(teamFilesState.selectedPath);
      } else {
        teamFilesState.selectedPath = "";
        showTeamPreviewPlaceholder();
      }
    } else {
      showTeamPreviewPlaceholder();
    }
  } catch (err) {
    listEl.innerHTML = `<div class="gh-files-empty" style="color:#cf222e;">Could not load files: ${escapeHtml(err.message)}</div>`;
    showTeamPreviewPlaceholder("Could not load files.");
  }
}

function highlightTeamYamlValue(raw) {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (/^(true|false|null)$/i.test(trimmed)) return `<span class="pl-c1">${escapeHtml(raw)}</span>`;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return `<span class="pl-c1">${escapeHtml(raw)}</span>`;
  return `<span class="pl-s">${escapeHtml(raw)}</span>`;
}

function highlightTeamCodeLine(line, filePath) {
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
        return `${escapeHtml(bullet)}<span class="pl-ent">${escapeHtml(kv[1])}</span><span class="pl-smi">${escapeHtml(kv[2])}</span>${kv[3]}${highlightTeamYamlValue(kv[4])}`;
      }
      return `${escapeHtml(bullet)}${highlightTeamYamlValue(rest)}`;
    }
    const kv = line.match(/^(\s*)([^:#\s][^:]*)(\s*:)(\s*)(.*)$/);
    if (kv) {
      return `${kv[1]}<span class="pl-ent">${escapeHtml(kv[2])}</span><span class="pl-smi">${escapeHtml(kv[3])}</span>${kv[4]}${highlightTeamYamlValue(kv[5])}`;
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

function renderTeamBlobContent(content, filePath = "") {
  const previewContent = document.getElementById("team-file-preview-content");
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
        <span class="gh-code-line">${highlightTeamCodeLine(line, filePath)}</span>
      </div>`;
    })
    .join("");
  previewContent.innerHTML = `<div class="gh-code-table" role="presentation">${rows}</div>`;
}

async function viewTeamConfigFile(filePath) {
  const previewMeta = document.getElementById("team-file-preview-meta");
  const previewContent = document.getElementById("team-file-preview-content");
  if (!previewContent) return;

  teamFilesState.selectedPath = filePath;
  ensureTeamDirsExpandedFor(filePath);
  renderTeamConfigFilesList();
  renderTeamFilePathCrumbs(filePath);

  if (previewMeta) previewMeta.textContent = "Loading…";
  previewContent.innerHTML = `<div class="gh-files-empty">Loading…</div>`;

  try {
    const res = await api(`/api/team-settings/files/content?path=${encodeURIComponent(filePath)}`);
    const rawLines = (res.content || "").split("\n");
    const lineCount =
      rawLines.length > 1 && rawLines[rawLines.length - 1] === ""
        ? rawLines.length - 1
        : Math.max(rawLines.length, 1);
    teamFilesState.selectedContent = res.content || "";
    if (previewMeta) {
      previewMeta.textContent = `${lineCount} lines (${lineCount} loc) · ${formatFileSize(res.size)}`;
    }
    renderTeamBlobContent(teamFilesState.selectedContent, filePath);
  } catch (err) {
    teamFilesState.selectedContent = "";
    if (previewMeta) previewMeta.textContent = "Error";
    previewContent.innerHTML = `<div class="gh-files-empty" style="color:#cf222e;">Could not read file: ${escapeHtml(err.message)}</div>`;
  }
}

function toggleTeamDir(dirPath) {
  if (teamFilesState.expandedDirs.has(dirPath)) teamFilesState.expandedDirs.delete(dirPath);
  else teamFilesState.expandedDirs.add(dirPath);
  renderTeamConfigFilesList();
}

async function showTeamSettings(page = "settings", options = {}) {
  const payload = await api("/api/team-settings");
  const rawPage = String(page || "settings");
  let requested = TEAM_ADMIN_ALIASES[rawPage] || rawPage || "settings";
  const adminPage = TEAM_ADMIN_PAGES[requested] ? requested : "settings";
  if (adminPage === "settings") {
    if (rawPage === "providers" || rawPage === "ai") {
      activeTeamSettingsTab = "ai";
      activeTeamAiSubtab = "providers";
    } else if (rawPage === "profile") {
      activeTeamSettingsTab = "profile";
    } else if (rawPage === "apps") {
      activeTeamSettingsTab = "apps";
    } else if (rawPage === "governance") {
      activeTeamSettingsTab = "governance";
    }
    const scrollTo = String(options?.scrollTo || "");
    if (scrollTo.includes("team-providers-panel")) {
      activeTeamSettingsTab = "ai";
      activeTeamAiSubtab = "providers";
    } else if (scrollTo.includes("team-priority-panel")) {
      activeTeamSettingsTab = "ai";
      activeTeamAiSubtab = "priority";
    } else if (scrollTo.includes("team-apps-panel")) {
      activeTeamSettingsTab = "apps";
    } else if (scrollTo.includes("team-profile-panel")) {
      activeTeamSettingsTab = "profile";
    }
  }
  renderTeamSettings(payload);
  if (adminPage === "onboarding") {
    await renderTeamOnboardingPanel(payload).catch((err) => toast(err.message, true));
  }
  if (adminPage === "files") {
    await loadTeamConfigFiles().catch((err) => toast(err.message, true));
  }
  if (adminPage === "marketplace") {
    await renderMarketplace().catch((err) => toast(err.message, true));
  }
  if (adminPage === "settings" && activeTeamSettingsTab === "governance") {
    await loadGovernancePanel().catch((err) => toast(err.message, true));
  }
  hideAllViews();
  teamSettingsView.classList.remove("hidden");
  const visible = new Set(TEAM_ADMIN_PAGES[adminPage].panels);
  for (const info of Object.values(TEAM_ADMIN_PAGES)) {
    for (const id of info.panels) {
      document.getElementById(id)?.classList.toggle("hidden", !visible.has(id));
    }
  }
  updateTeamSettingsTabUi(adminPage);
  setChromeMode("team");
  updateTeamSettingsNav();
  setWorkspaceNavActive(TEAM_ADMIN_PAGES[adminPage].navId);
  const teamName = document.getElementById("team-name")?.textContent || "Team";
  document.title = `${TEAM_ADMIN_PAGES[adminPage].title} · ${teamName} · Team`;
  if (options?.scrollTo) {
    requestAnimationFrame(() => {
      document.querySelector(options.scrollTo)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }
}

let memberDetailLoadToken = 0;

async function showMember(id, section = "chat", chatId = null, appId = "") {
  if (typeof closeMemberSidebarDrawer === "function") closeMemberSidebarDrawer();
  if (typeof closeMemberSwitcherMenu === "function") closeMemberSwitcherMenu();
  if (
    typeof memberChatPopout !== "undefined" &&
    memberChatPopout.open &&
    memberChatPopout.memberId &&
    memberChatPopout.memberId !== id
  ) {
    closeMemberChatPopout({ restoreDom: true });
  }
  const sameMemberOpen =
    activeMemberId === id && !memberView.classList.contains("hidden");
  if (activeMemberId && activeMemberId !== id) {
    memberDetailCache = null;
    memberChatScope = "chat";
    memberChatViewMode = "home";
    memberSidebarSearch = "";
    if (typeof clearAllChatPendingAttachments === "function") clearAllChatPendingAttachments();
    resetMemberPromptPicker();
    memberChatsCache = [];
    memberChatMessagesCache = [];
    memberChatExpandedTool = null;
    memberChatLastError = null;
    memberChatLiveTools = [];
    activeChatId = null;
    const searchEl = document.getElementById("mw-sidebar-search");
    if (searchEl) searchEl.value = "";
  } else if (!activeMemberId) {
    memberChatViewMode = "home";
  }
  const rawSection = String(section || "chat");
  const isChatListRoute = rawSection === "chats";
  const settingsTabMatch = rawSection.match(/^settings\/(ai|memory|voice|apps)$/);
  activeMemberSection = rawSection.startsWith("settings")
    ? "settings"
    : isChatListRoute
      ? "chat"
      : rawSection || "chat";
  if (activeMemberSection === "apps") {
    const targetAppId = String(appId || "");
    if (memberAppsToolsState.expandedAppId !== targetAppId) {
      memberAppsToolsState.selectedToolId = "";
    }
    memberAppsToolsState.expandedAppId = targetAppId;
  }
  if (activeMemberSection === "instructions") {
    activeMemberSettingsTab = "instructions";
  } else if (activeMemberSection === "settings") {
    activeMemberSettingsTab = settingsTabMatch ? settingsTabMatch[1] : "general";
  } else {
    activeMemberSettingsTab = "general";
  }
  if (activeMemberSection === "chat") {
    if (chatId) {
      activeChatId = chatId;
      memberChatViewMode = "thread";
      if (typeof syncChatPopoutThread === "function") syncChatPopoutThread(id, chatId);
    } else if (isChatListRoute) {
      activeChatId = null;
      memberChatViewMode = "list";
    } else {
      activeChatId = null;
      memberChatViewMode = "home";
    }
  }
  const chatPage = document.getElementById("member-chat-page");
  if (chatPage) chatPage.dataset.chatMode = memberChatViewMode;
  if (sameMemberOpen) {
    setActiveMemberSection(activeMemberSection);
  }
  delete memberView.dataset.mode;
  const loadToken = ++memberDetailLoadToken;
  const prefetchedDetail =
    prefetchedMemberDetail &&
    prefetchedMemberDetail.teamId === activeTeamId &&
    prefetchedMemberDetail.memberId === id
      ? prefetchedMemberDetail.promise
      : null;
  prefetchedMemberDetail = null;
  const [detail, workflowList] = await Promise.all([
    prefetchedDetail || api(`/api/members/${encodeURIComponent(id)}?executions=0`),
    state.workflows?.length ? Promise.resolve({ workflows: state.workflows }) : api("/api/workflows"),
    state.members?.length ? Promise.resolve() : loadTeamMembers(),
  ]);
  if (loadToken !== memberDetailLoadToken) return;
  state.workflows = workflowList.workflows || [];
  renderMemberDetail(detail);
  hideAllViews();
  memberView.classList.remove("hidden");
  setChromeMode("team");
  setWorkspaceNavActive("hs-nav-members");
  document.title = `${detail.member.name} · Team`;
  if (typeof setBuilderPageContext === "function") {
    setBuilderPageContext({
      member_id: detail.member.id,
      member_name: detail.member.name,
      page: `member-${activeMemberSection}`,
    });
  }
  if (typeof membersQuickViewRunPendingPrompt === "function") membersQuickViewRunPendingPrompt(id);
  if (typeof applyPromptScheduleLinkFromLocation === "function") {
    applyPromptScheduleLinkFromLocation(id);
  }
  if (typeof applyMemberOnboardingPrompt === "function") {
    applyMemberOnboardingPrompt(id, detail);
  }
}


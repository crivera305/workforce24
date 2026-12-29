// 12-navigation-and-member-wizard.js — View visibility, admin/home entry points, provider selects, and member creation wizard. (source lines 6925-7934; concatenated in filename order into /app.js)
let dashboardSchedulesPollTimer = 0;

function stopDashboardSchedulesPolling() {
  if (!dashboardSchedulesPollTimer) return;
  clearInterval(dashboardSchedulesPollTimer);
  dashboardSchedulesPollTimer = 0;
}

function hideAllViews() {
  stopDashboardSchedulesPolling();
  adminView.classList.add("hidden");
  homeView.classList.add("hidden");
  // The global Builder drawer is intentionally not hidden with pages.
  if (typeof setBuilderPageContext === "function") setBuilderPageContext(null);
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
  document.getElementById("knowledge-base-view")?.classList.add("hidden");
  document.getElementById("memory-view")?.classList.add("hidden");
}

function setChromeMode(mode) {
  // Unified team nav ("team") and Super Admin ("admin").
  document.getElementById("hs-workspace-nav")?.classList.toggle("hidden", mode !== "team");
  document.getElementById("hs-super-admin-nav")?.classList.toggle("hidden", mode !== "admin");
  // Builder is available on every team page; hide its triggers when no team is selected.
  document.getElementById("builder-fab")?.classList.toggle("hidden", mode !== "team");
  document.getElementById("builder-topbar-btn")?.classList.toggle("hidden", mode !== "team");
  const eyebrow = document.getElementById("brand-eyebrow");
  if (eyebrow) eyebrow.textContent = "Team";
  if (mode !== "team" && typeof closeBuilder === "function") closeBuilder();
}

function showAdmin() {
  if (typeof closeMemberChatPopout === "function") closeMemberChatPopout({ restoreDom: true });
  hideAllViews();
  adminView.classList.remove("hidden");
  setChromeMode("admin");
  stopMemberLogsPolling();
  activeTeamId = null;
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  activeMemberSection = "chat";
  const topbarTeam = document.getElementById("topbar-team-name");
  if (topbarTeam) topbarTeam.textContent = "Teams";
  document.title = "Teams · Team";
}

function showHome() {
  hideAllViews();
  homeView.classList.remove("hidden");
  setChromeMode("team");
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
  if (activeTeamId) {
    const targetTeamId = activeTeamId;
    const refreshSchedules = () =>
      api("/api/schedules")
        .then((payload) => {
          if (activeTeamId !== targetTeamId) return;
          state.schedules = Array.isArray(payload.schedules) ? payload.schedules : [];
          renderDashboard();
        })
        .catch((err) => {
          console.warn("[workspace] failed to load schedules:", err);
        });
    refreshSchedules();
    dashboardSchedulesPollTimer = window.setInterval(refreshSchedules, 30_000);
  }
  if (activeTeamId && executionsLoadedTeamId !== activeTeamId) {
    const targetTeamId = activeTeamId;
    api("/api/executions")
      .then((payload) => {
        if (activeTeamId !== targetTeamId) return;
        state.executions = Array.isArray(payload.executions) ? payload.executions : [];
        executionsLoadedTeamId = targetTeamId;
        renderExecutions();
        renderDashboard();
      })
      .catch((err) => {
        console.warn("[workspace] failed to load executions:", err);
      });
  }
  document.title = `${document.getElementById("team-name").textContent || "Team"} · Team`;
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

const MW_STEP_LABELS = ["Role", "AI", "App", "Review"];
const MW_REVIEW_STEP = 3;

/** Catalog role ids grouped so the wizard Role step stays scannable. */
const MW_ROLE_GROUPS = [
  {
    id: "leadership",
    name: "Leadership",
    desc: "Executives and chiefs who set direction and priorities.",
    category: "Operations",
    roleIds: ["ceo", "cto", "coo", "cfo", "chief-of-staff"],
  },
  {
    id: "engineering",
    name: "Engineering",
    desc: "Build, ship, secure, and operate the product.",
    category: "Engineering",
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
    category: "Operations",
    roleIds: ["product-manager", "ux-ui-designer", "business-analyst", "project-manager"],
  },
  {
    id: "gtm",
    name: "Go-to-market",
    desc: "Grow pipeline, brand, and content.",
    category: "Sales",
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
    category: "Support",
    roleIds: ["customer-success-manager", "customer-support-specialist"],
  },
  {
    id: "people-finance",
    name: "People & finance",
    desc: "People ops and financial planning.",
    category: "Team",
    roleIds: ["hr-manager", "finance-analyst"],
  },
  {
    id: "other",
    name: "Other",
    desc: "Catalog roles that aren’t in a department yet.",
    category: "Operations",
    roleIds: [], // filled dynamically from unclaimed templates
  },
  {
    id: "custom",
    name: "Custom",
    desc: "Start blank without a catalog template.",
    category: "Operations",
    roleIds: [],
  },
];

/** Proactive-prompt category per role when it differs from the department default. */
const MW_ROLE_CATEGORY_OVERRIDES = {
  "product-manager": "Operations",
  "ux-ui-designer": "Marketing",
  "business-analyst": "Data",
  "project-manager": "Operations",
  "marketing-manager": "Marketing",
  "content-strategist": "Marketing",
  "sales-development-representative": "Sales",
  "sales-representative": "Sales",
  "customer-success-manager": "Support",
  "customer-support-specialist": "Support",
  "technical-support-engineer": "Support",
  "hr-manager": "Team",
  "finance-analyst": "Finance",
};

function mwRoleCategory(roleId, groupId) {
  const role = mwRoleById(roleId);
  if (role?.category) return normalizeMemberCategory(role.category);
  if (roleId && MW_ROLE_CATEGORY_OVERRIDES[roleId]) {
    return normalizeMemberCategory(MW_ROLE_CATEGORY_OVERRIDES[roleId]);
  }
  const group =
    mwRoleGroupById(groupId) ||
    MW_ROLE_GROUPS.find((entry) => (entry.roleIds || []).includes(roleId));
  return normalizeMemberCategory(group?.category, "Operations");
}

const memberWizardState = {
  open: false,
  step: 0,
  roleGroupId: null,
  roleChosen: false,
  roleId: "",
  name: "",
  description: "",
  provider: "",
  model: "",
  loadedModelsProvider: "",
  category: "Operations",
  language: "en",
  apps: new Set(),
  appPermissions: {},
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
  provider: document.getElementById("mw-member-provider"),
  providerHint: document.getElementById("mw-member-provider-hint"),
  model: document.getElementById("mw-member-model"),
  category: document.getElementById("mw-member-category"),
  language: document.getElementById("mw-member-language"),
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

function mwAppDefaultPermissions(appOrId) {
  const app = typeof appOrId === "string" ? mwAppById(appOrId) : appOrId;
  return {
    tools: Array.isArray(app?.tools) ? app.tools.map(String) : [],
    procedures: Array.isArray(app?.procedures) ? app.procedures.map(String) : [],
  };
}

function mwAppPermissionsFor(appId) {
  const current = memberWizardState.appPermissions?.[appId];
  if (current && typeof current === "object") {
    return {
      tools: Array.isArray(current.tools) ? current.tools.map(String) : [],
      procedures: Array.isArray(current.procedures) ? current.procedures.map(String) : [],
    };
  }
  return mwAppDefaultPermissions(appId);
}

function mwSetAppPermissions(appId, permissions) {
  memberWizardState.appPermissions[appId] = {
    tools: [...new Set((permissions?.tools || []).map(String))],
    procedures: [...new Set((permissions?.procedures || []).map(String))],
  };
}

function mwToggleMemberApp(appId) {
  if (memberWizardState.apps.has(appId)) {
    memberWizardState.apps.delete(appId);
    delete memberWizardState.appPermissions[appId];
    return;
  }
  memberWizardState.apps.add(appId);
  mwSetAppPermissions(appId, mwAppDefaultPermissions(appId));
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

/** Catalog + team workflows, preferring an existing team copy when names match. */
function mwUnifiedWorkflows() {
  const catalog = catalogState.workflows || [];
  const team = state.workflows || [];
  const teamByName = new Map(team.map((w) => [String(w.name || "").toLowerCase(), w]));
  const catalogNames = new Set(catalog.map((c) => String(c.name || "").toLowerCase()));
  const fromCatalog = catalog.map((c) => {
    const existing = teamByName.get(String(c.name || "").toLowerCase());
    if (existing) {
      return {
        id: existing.id,
        name: existing.name || c.name,
        description: existing.description || c.description || "",
        steps: existing.steps || c.steps || [],
        apps: mwWorkflowAppIds(existing.steps?.length ? existing : c),
        source: "team",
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
  const teamOnly = team
    .filter((w) => !catalogNames.has(String(w.name || "").toLowerCase()))
    .map((w) => ({
      id: w.id,
      name: w.name || w.id,
      description: w.description || "",
      steps: w.steps || [],
      apps: mwWorkflowAppIds(w),
      source: "team",
      templateId: null,
    }));
  const merged = [...fromCatalog, ...teamOnly];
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
  memberWizardState.provider = "";
  memberWizardState.model = "";
  memberWizardState.loadedModelsProvider = "";
  memberWizardState.category = "Operations";
  memberWizardState.language = "en";
  memberWizardState.apps = new Set();
  memberWizardState.appPermissions = {};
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
  fillMemberCategorySelect(mwEls.category, memberWizardState.category);
  fillMemberLanguageSelect(mwEls.language, memberWizardState.language);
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
  return teamHash("/members");
}

function showMemberEnablePage() {
  hideAllViews();
  memberNewView?.classList.remove("hidden");
  setChromeMode("team");
  setWorkspaceNavActive("hs-nav-members");
  stopMemberLogsPolling();
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  activeWorkflowId = null;
  document.title = `Enable a member · ${document.getElementById("team-name")?.textContent || "Team"} · Team`;
  resetMemberWizard();
  memberWizardState.open = true;
  if (mwEls.root) {
    mwEls.root.classList.remove("hidden");
    mwEls.root.hidden = false;
  }
  void loadCatalog({ force: true })
    .then(() => {
      if (memberWizardState.open) renderMemberWizard();
    })
    .catch((err) => toast(err?.message || "Could not load catalog", true));
  renderMemberWizard();
}

function openMemberWizard() {
  navigate(teamHash("/members/new"));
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
    memberWizardState.category = mwRoleCategory("", memberWizardState.roleGroupId);
    fillMemberCategorySelect(mwEls.category, memberWizardState.category);
    memberWizardState.apps = new Set(
      (defaults.default_apps || []).filter((id) => catalogAppIds.has(id)),
    );
    memberWizardState.appPermissions = {};
    memberWizardState.skills = new Set();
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

  memberWizardState.category = mwRoleCategory(role.id || memberWizardState.roleId, memberWizardState.roleGroupId);
  fillMemberCategorySelect(mwEls.category, memberWizardState.category);
  memberWizardState.apps = new Set((role.apps || []).filter((id) => catalogAppIds.has(id)));
  memberWizardState.appPermissions = {};
  memberWizardState.skills = new Set();
  memberWizardState.workflows = new Set();
  memberWizardState.workflowAppFilter = null;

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
      "First pick a department, then choose a role. Next you’ll connect an AI provider and an app.";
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
        : `Pick a ${group.name.toLowerCase()} role. This sets a starting point — next you’ll connect an AI provider and an app.`;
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

function mwProviderOptions() {
  const enabled = (state.providers || []).filter((p) => p && p.id);
  if (enabled.length) return enabled.map((p) => ({ id: p.id, label: p.label || p.id }));
  const all = typeof allTeamProviders !== "undefined" && Array.isArray(allTeamProviders) ? allTeamProviders : [];
  if (all.length) return all.map((p) => ({ id: p.id, label: p.label || p.id }));
  return [{ id: "cursor", label: "Cursor" }];
}

async function renderMemberWizardAiFields(loadModels = true) {
  const providers = mwProviderOptions();
  const ids = providers.map((p) => p.id);
  if (!memberWizardState.provider || !ids.includes(memberWizardState.provider)) {
    const preferred = teamSettingsSnapshot?.default_provider || "cursor";
    memberWizardState.provider = ids.includes(preferred) ? preferred : ids[0] || "cursor";
    memberWizardState.model = "";
  }
  fillProviderSelect(mwEls.provider, providers, memberWizardState.provider);
  const provider = memberWizardState.provider;
  if (mwEls.providerHint) {
    mwEls.providerHint.textContent =
      providerHint(provider) || "Choose an AI provider that is connected for this team.";
  }
  if (loadModels) {
    try {
      await loadModelsForProvider(provider);
    } catch {
      // Fall back to the provider default model when the catalog cannot be loaded.
    }
  }
  const wanted = memberWizardState.model || defaultModelForProvider(provider);
  fillModelSelect(mwEls.model, wanted, provider);
  memberWizardState.model = mwEls.model?.value || wanted || "";
}

function mwAppCapabilityChecks(app, permissions) {
  const selectedTools = new Set(permissions.tools || []);
  const selectedProcedures = new Set(permissions.procedures || []);
  const tools = Array.isArray(app.tools) ? app.tools.map(String) : [];
  const procedures = Array.isArray(app.procedures) ? app.procedures.map(String) : [];
  const toolChecks = tools.length
    ? tools
        .map(
          (tool) => `<label>
        <input type="checkbox" data-mw-app-tool="${escapeHtml(app.id)}" value="${escapeHtml(tool)}" ${selectedTools.has(tool) ? "checked" : ""} />
        <span class="mono">${escapeHtml(tool)}</span>
      </label>`,
        )
        .join("")
    : `<p class="empty">No tools for this app.</p>`;
  const procedureChecks = procedures.length
    ? procedures
        .map(
          (proc) => `<label>
        <input type="checkbox" data-mw-app-procedure="${escapeHtml(app.id)}" value="${escapeHtml(proc)}" ${selectedProcedures.has(proc) ? "checked" : ""} />
        <span class="mono">${escapeHtml(proc)}</span>
      </label>`,
        )
        .join("")
    : `<p class="empty">No procedures for this app.</p>`;
  return `<div class="member-wizard-app-config" data-mw-app-config="${escapeHtml(app.id)}">
    <p class="member-wizard-config-hint">Tools and procedures are enabled by default so this member can act in chat. Uncheck any you want to withhold.</p>
    <div class="skill-perm-block">
      <div class="skill-perm-title">Enabled tools</div>
      <div class="skill-perm-list">${toolChecks}</div>
    </div>
    <div class="skill-perm-block">
      <div class="skill-perm-title">Enabled procedures</div>
      <div class="skill-perm-list">${procedureChecks}</div>
    </div>
  </div>`;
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
      return `<div class="member-wizard-app-card ${on ? "is-on" : ""}" data-mw-app-card="${escapeHtml(app.id)}">
      <button type="button" class="member-wizard-toggle-row ${on ? "is-on" : ""}" data-mw-app="${escapeHtml(app.id)}" aria-pressed="${on}">
        <span class="member-wizard-app-mark" data-app="${escapeHtml(app.id)}"${app.ui?.color ? ` style="--app-color:${escapeHtml(app.ui.color)}"` : ""}>${escapeHtml(mwAppMark(app.id))}</span>
        <span class="member-wizard-toggle-copy">
          <strong>${escapeHtml(name)}</strong>
          <span>${escapeHtml(desc)}</span>
        </span>
        <span class="member-wizard-switch" aria-hidden="true"></span>
      </button>
      ${on ? mwAppCapabilityChecks(app, mwAppPermissionsFor(app.id)) : ""}
    </div>`;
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
  const appSummaries = [...memberWizardState.apps]
    .map((id) => {
      const app = mwAppById(id) || { id };
      const permissions = mwAppPermissionsFor(id);
      return {
        id,
        name: skillDisplayName(app),
        tools: permissions.tools.length,
        procedures: permissions.procedures.length,
      };
    })
    .filter((item) => item.name);
  const apps = appSummaries.map((item) => item.name);
  const appIds = new Set(memberWizardState.apps);
  const category = normalizeMemberCategory(memberWizardState.category);
  const language = normalizeMemberLanguage(memberWizardState.language);
  const providerId = memberWizardState.provider || defaultModelForProvider("cursor");
  const providerLabel =
    mwProviderOptions().find((p) => p.id === providerId)?.label || providerId;
  const modelLabel = memberWizardState.model || defaultModelForProvider(providerId) || "auto";
  const prompts = (typeof MEMBER_PROACTIVITY_PROMPTS !== "undefined" ? MEMBER_PROACTIVITY_PROMPTS : [])
    .filter((item) => {
      const required = Array.isArray(item.apps) ? item.apps : [];
      return required.every((id) => appIds.has(id));
    })
    .filter((item) => item.category === category || !apps.length)
    .slice(0, 3);

  mwEls.review.innerHTML = `
    <div class="member-wizard-review-block">
      <p class="member-wizard-review-label">Member</p>
      <p class="member-wizard-review-value">${escapeHtml(memberWizardState.name || "—")}</p>
      <p class="member-wizard-choice-desc">${escapeHtml(role ? role.name : "Blank member")}</p>
      ${memberWizardState.description ? `<p class="member-wizard-choice-desc">${escapeHtml(memberWizardState.description)}</p>` : ""}
    </div>
    <div class="member-wizard-review-block">
      <p class="member-wizard-review-label">AI</p>
      <p class="member-wizard-review-value">${escapeHtml(providerLabel)} · ${escapeHtml(modelLabel)}</p>
      <p class="member-wizard-choice-desc">Powers this member’s chat and proactive runs.</p>
    </div>
    <div class="member-wizard-review-block">
      <p class="member-wizard-review-label">Category</p>
      <p class="member-wizard-review-value">${escapeHtml(category)}</p>
      <p class="member-wizard-choice-desc">Proactive prompts in chat are matched to this category.</p>
    </div>
    <div class="member-wizard-review-block">
      <p class="member-wizard-review-label">Language</p>
      <p class="member-wizard-review-value">${escapeHtml(memberLanguageLabel(language))}</p>
      <p class="member-wizard-choice-desc">Replies default to this language unless you ask for another.</p>
    </div>
    <div class="member-wizard-review-block">
      <p class="member-wizard-review-label">App</p>
      ${
        appSummaries.length
          ? `<ul class="member-wizard-review-list">${appSummaries
              .map(
                (a) =>
                  `<li><strong>${escapeHtml(a.name)}</strong> <span class="member-wizard-review-capabilities">${a.tools} tool${a.tools === 1 ? "" : "s"} · ${a.procedures} procedure${a.procedures === 1 ? "" : "s"} enabled</span></li>`,
              )
              .join("")}</ul>`
          : `<p class="member-wizard-choice-desc">None selected — you can connect an app from the member’s profile to unlock app proactive prompts.</p>`
      }
    </div>
    <div class="member-wizard-review-block">
      <p class="member-wizard-review-label">Next: proactive prompts</p>
      ${
        prompts.length
          ? `<ul class="member-wizard-review-list">${prompts.map((p) => `<li>${escapeHtml(p.title)}</li>`).join("")}</ul>`
          : `<p class="member-wizard-choice-desc">After enabling, the member opens in chat with proactive prompts ready to run.</p>`
      }
    </div>`;
}

function memberWizardCanContinue() {
  if (memberWizardState.step === 0) return memberWizardState.roleChosen;
  if (memberWizardState.step === 1) {
    const nameOk = memberWizardState.name.trim().length >= 2;
    const needsDescription = !memberWizardState.roleId;
    const descriptionOk = !needsDescription || memberWizardState.description.trim().length >= 2;
    const modelOk = Boolean(String(memberWizardState.model || "").trim());
    return nameOk && descriptionOk && modelOk;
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
        : "Enable & open chat"
      : "Continue";
}

function renderMemberWizard() {
  if (!mwEls.root || !memberWizardState.open) return;
  fillMemberCategorySelect(mwEls.category, memberWizardState.category);
  fillMemberLanguageSelect(mwEls.language, memberWizardState.language);
  mwEls.root.querySelectorAll("[data-mw-step]").forEach((el) => {
    el.classList.toggle("is-active", Number(el.dataset.mwStep) === memberWizardState.step);
  });
  if (memberWizardState.step === 0) renderMemberWizardRoles();
  if (memberWizardState.step === 1) {
    renderMemberWizardAiFields(false);
    if (memberWizardState.loadedModelsProvider !== memberWizardState.provider) {
      memberWizardState.loadedModelsProvider = memberWizardState.provider;
      void renderMemberWizardAiFields(true);
    }
  }
  if (memberWizardState.step === 2) renderMemberWizardApps();
  if (memberWizardState.step === 3) renderMemberWizardReview();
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
  const appPermissions = {};
  for (const appId of apps) {
    const permissions = mwAppPermissionsFor(appId);
    appPermissions[appId] = { tools: permissions.tools, procedures: permissions.procedures };
  }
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
        category: normalizeMemberCategory(memberWizardState.category),
        language: normalizeMemberLanguage(memberWizardState.language),
        provider: memberWizardState.provider || defaultModelForProvider("cursor"),
        model:
          memberWizardState.model ||
          defaultModelForProvider(memberWizardState.provider || "cursor") ||
          "auto",
        template,
        apps,
        app_permissions: appPermissions,
        skills,
      }),
    });

    const workflowIds = [];
    for (const selectedId of selectedWorkflowIds) {
      const wf = mwWorkflowById(selectedId);
      if (!wf) continue;
      if (wf.source === "team") {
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

    toast(`Enabled ${name} — try a proactive prompt`);
    memberWizardState.open = false;
    resetMemberWizard();
    await refresh();
    resetMemberPromptPicker();
    navigate(teamHash(`/members/${encodeURIComponent(id)}/chat`));
  } catch (err) {
    toast(err.message || "Failed to enable member", true);
  } finally {
    memberWizardState.submitting = false;
    updateMemberWizardNav();
  }
}


// 14-admin.js — Admin sections, teams/templates/workflows management, team switching, and hash routing. (source lines 9249-10048; concatenated in filename order into /app.js)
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
    document.getElementById("team-name").textContent = "Teams";
    document.getElementById("team-description").textContent =
      "Pick a team to run its workspace, or open the shared library.";
    document.title = "Teams · Team";
  } else if (adminSection === "members") {
    document.getElementById("team-name").textContent = "Member templates";
    document.getElementById("team-description").textContent =
      "Shared starting points every team can copy when hiring.";
    document.title = "Member templates · Team";
  } else if (adminSection === "workflows") {
    document.getElementById("team-name").textContent = "Workflow templates";
    document.getElementById("team-description").textContent =
      "Prebuilt workflows teams can copy and customize.";
    document.title = "Workflow templates · Team";
  } else if (adminSection === "skills") {
    document.getElementById("team-name").textContent = "Skills";
    document.getElementById("team-description").textContent =
      "Procedural SKILL.md knowledge imported from SkillMD.";
    document.title = "Skills · Team";
  } else {
    document.getElementById("team-name").textContent = "Apps";
    document.getElementById("team-description").textContent =
      "Shared apps teams connect to members.";
    document.title = "Apps · Team";
  }
}

function teamHue(id) {
  let hash = 0;
  for (const ch of String(id)) hash = (hash * 31 + ch.charCodeAt(0)) % 360;
  return hash;
}

function teamInitials(name) {
  const words = String(name).trim().split(/[\s-]+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : String(name).slice(0, 2)).toUpperCase();
}

function renderAdminTeams() {
  const root = document.getElementById("admin-teams");
  if (!teamList.length) {
    root.innerHTML = `<p class="meta">No teams yet. Create one to get started.</p>`;
    return;
  }
  root.innerHTML = teamList
    .map(
      (team) => `
      <article class="team-card" style="--team-hue:${teamHue(team.id)}">
        <button type="button" class="team-row" data-open-team="${escapeHtml(team.id)}">
          <span class="team-avatar" aria-hidden="true">${escapeHtml(teamInitials(team.name || team.id))}</span>
          <span class="team-row-text">
            <strong>${escapeHtml(team.name || team.id)}</strong>
            <span class="team-row-desc">${escapeHtml(team.description || "No description yet")}</span>
            <code class="team-row-id">${escapeHtml(team.id)}</code>
          </span>
          <span class="team-row-cta">Open <span aria-hidden="true">→</span></span>
        </button>
        <div class="crud-actions">
          <button type="button" class="ghost" data-edit-team="${escapeHtml(team.id)}">Edit</button>
          <button type="button" class="ghost danger" data-delete-team="${escapeHtml(team.id)}">Delete</button>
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

function resetTeamForm() {
  const form = document.getElementById("new-team-form");
  form.reset();
  document.getElementById("team-editing-id").value = "";
  document.getElementById("new-team-id").disabled = false;
  document.getElementById("team-form-submit").textContent = "Create team";
  delete document.getElementById("new-team-id").dataset.touched;
}

function openTeamEditor(team) {
  const form = document.getElementById("new-team-form");
  form.classList.remove("hidden");
  document.getElementById("team-editing-id").value = team.id;
  document.getElementById("new-team-name").value = team.name || "";
  document.getElementById("new-team-id").value = team.id;
  document.getElementById("new-team-id").disabled = true;
  document.getElementById("new-team-description").value = team.description || "";
  document.getElementById("team-form-submit").textContent = "Save team";
  document.getElementById("new-team-name").focus();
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

async function loadTeams() {
  const payload = await api("/api/team");
  teamList = payload.teams || [];
  defaultTeamId = payload.default || teamList[0]?.id || null;
  const fromHash = teamRouteFromHash()?.teamId;
  const known = (id) => teamList.some((o) => o.id === id);
  activeTeamId = known(fromHash) ? fromHash : known(activeTeamId) ? activeTeamId : null;
}

const teamPill = document.getElementById("hs-topbar-team-btn");
const teamMenu = document.getElementById("hs-team-menu");

function renderTeamMenu() {
  const list = teamList.length
    ? teamList
        .map(
          (o) =>
            `<a role="menuitem" class="hs-team-menu-item${o.id === activeTeamId ? " active" : ""}" href="/team/${encodeURIComponent(o.id)}">${escapeHtml(o.name || o.id)}</a>`,
        )
        .join("")
    : `<p class="hs-team-menu-empty">No teams yet</p>`;
  teamMenu.innerHTML = `${list}<a role="menuitem" class="hs-team-menu-item hs-team-menu-all" href="/admin">All teams</a>`;
}

function closeTeamMenu() {
  teamMenu.classList.add("hidden");
  teamPill.setAttribute("aria-expanded", "false");
}

function positionTeamMenu() {
  const rect = teamPill.getBoundingClientRect();
  teamMenu.style.top = `${rect.bottom + 6}px`;
  teamMenu.style.left = `${rect.left}px`;
}

teamPill?.addEventListener("click", async (event) => {
  event.preventDefault();
  if (!teamMenu.classList.contains("hidden")) {
    closeTeamMenu();
    return;
  }
  try {
    await loadTeams();
  } catch (err) {
    toast(err.message, true);
  }
  renderTeamMenu();
  positionTeamMenu();
  teamMenu.classList.remove("hidden");
  teamPill.setAttribute("aria-expanded", "true");
});

document.addEventListener("click", (event) => {
  if (!event.target.closest("#hs-team-menu, #hs-topbar-team-btn")) closeTeamMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeTeamMenu();
});
onRouteChange(closeTeamMenu);

async function refreshAdmin(section = adminSection) {
  await loadTeams();
  catalogState = await api("/api/catalog");
  renderAdminTeams();
  renderAdminLibraryDoors();
  renderAdminMembers();
  renderAdminWorkflows();
  renderAdminSkills();
  showAdmin();
  setAdminSection(section);
}

async function switchTeam(teamId) {
  activeTeamId = teamId;
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  await refreshTeam();
  notifyWorkspaceAppsTeamChange(teamId);
  refreshStatusWidgets().catch(() => undefined);
}

async function routeFromHash() {
  const hash = currentPath() || (IS_WORKFORCE_HOST ? "/workforce" : "/admin");
  if (IS_WORKFORCE_HOST) {
    if (hash !== "/workforce" && !hash.startsWith("/workforce/")) {
      history.replaceState(null, "", "/workforce");
    }
    activeTeamId = null;
    loadedTeamId = null;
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
    activeTeamId = null;
    loadedTeamId = null;
    if (adminRoute.section === "workflow-edit" && adminRoute.workflowId) {
      await loadTeams();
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

  const route = teamRouteFromHash();
  if (!route) {
    navigate("/admin");
    return;
  }
  if (!teamList.some((o) => o.id === route.teamId)) {
    await loadTeams();
  }
  if (!teamList.some((o) => o.id === route.teamId)) {
    toast(`Unknown team "${route.teamId}"`, true);
    navigate("/admin");
    return;
  }
  // Compare against the team whose data is actually loaded: loadTeams() already sets activeTeamId from the hash.
  if (route.teamId !== loadedTeamId) {
    await switchTeam(route.teamId);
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
      navigate(teamHash(""));
      showHome();
    });
    return;
  }

  // Legacy /admin/* and /team/settings redirects to unified team routes
  const legacyAdminMatch = rest.match(
    /^\/admin(?:\/(dashboard|settings|users|onboarding|files|profile|providers|apps|crm))?$|^\/team\/settings$/,
  );
  if (legacyAdminMatch) {
    const legacyPage = rest === "/team/settings" ? "settings" : legacyAdminMatch[1] || "";
    if (!legacyPage || legacyPage === "dashboard" || legacyPage === "crm") {
      history.replaceState(null, "", teamHash(""));
      showHome();
      return;
    }
    const canonicalPage = TEAM_ADMIN_ALIASES[legacyPage] || legacyPage;
    const scrollTo = legacyPage === "apps" ? "#team-apps-panel" : null;
    history.replaceState(null, "", teamHash(`/${canonicalPage}`));
    await showTeamSettings(canonicalPage, { scrollTo }).catch((err) => {
      toast(err.message, true);
      navigate(teamHash(""));
      showHome();
    });
    return;
  }

  if (rest === "/members" || rest === "/admin/members") {
    if (rest === "/admin/members") history.replaceState(null, "", teamHash("/members"));
    showMembersPage();
    return;
  }

  if (rest === "/members/new" || rest === "/admin/members/new") {
    if (rest === "/admin/members/new") history.replaceState(null, "", teamHash("/members/new"));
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
      navigate(teamHash("/executions"));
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
        teamHash(`/members/${encodeURIComponent(memberId)}${memberMatch[2] ? `/${memberMatch[2]}` : ""}`),
      );
    }
    await showMember(memberId, section).catch((err) => {
      console.error("showMember failed", err);
      toast(err.message, true);
      navigate(teamHash("/members"));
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
      navigate(teamHash(""));
      showHome();
    });
    return;
  }
  showHome();
}

let prefetchedMemberDetail = null;
let executionsLoadedTeamId = null;

function memberIdFromRouteRest(rest) {
  const m = String(rest || "").match(/^\/(?:admin\/)?members\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/|$)/);
  return m ? m[1] : null;
}

async function refreshTeam() {
  if (!activeTeamId) {
    await refreshAdmin();
    return;
  }
  const route = teamRouteFromHash();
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
    prefetchedMemberDetail = { teamId: activeTeamId, memberId: initialMemberId, promise: memberPromise };
  } else {
    prefetchedMemberDetail = null;
  }

  const [teamPayload, members, workflows, executionsPayload, catalogPayload] = await Promise.all([
    api("/api/team-settings"),
    api("/api/members"),
    api("/api/workflows"),
    isHomeRoute ? api("/api/executions") : Promise.resolve(null),
    needsCatalogUpfront ? api("/api/catalog") : Promise.resolve(null),
  ]);

  syncProviderRegistry(teamPayload);
  teamEnabledApps = new Set(teamPayload.team?.settings?.enabled_apps || []);
  teamEnabledSkills = new Set(teamPayload.team?.settings?.enabled_skills || []);
  teamSecretsSnapshot = teamPayload.secrets || teamSecretsSnapshot;
  renderWorkspaceAppsNav();
  // Workspace only offers providers the team admin has enabled.
  const enabledProviderIds = new Set(teamPayload.team?.settings?.enabled_providers || []);
  const allProviders = teamPayload.providers?.length ? teamPayload.providers : state.providers;
  const providers = allProviders.filter((p) => enabledProviderIds.has(p.id));
  state.providers = providers;
  fillProviderSelect(
    document.getElementById("create-provider"),
    providers,
    document.getElementById("create-provider")?.value || teamPayload.team?.settings?.default_provider || "cursor",
  );
  const createProvider =
    document.getElementById("create-provider")?.value ||
    teamPayload.team?.settings?.default_provider ||
    "cursor";

  if (catalogPayload) {
    catalogState = await scopeCatalogToTeam(catalogPayload);
  }

  const teamDisplayName = teamPayload.team?.name || "Team";
  document.getElementById("team-name").textContent = teamDisplayName;
  const topbarTeam = document.getElementById("topbar-team-name");
  if (topbarTeam) topbarTeam.textContent = teamDisplayName;
  document.getElementById("team-description").textContent =
    teamPayload.team?.description || "Manage members, workflows, and live executions.";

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

  state.users = teamPayload.users || [];
  state.enabledProviders = teamPayload.team?.settings?.enabled_providers || [];
  state.enabledApps = teamPayload.team?.settings?.enabled_apps || [];
  loadedTeamId = activeTeamId;
  executionsLoadedTeamId = executionsPayload ? activeTeamId : null;
  updateTeamSettingsNav();

  populateMemberFilters();
  renderMembers();
  renderWorkspaceWorkflows();
  if (executionsPayload) {
    renderExecutions();
    renderDashboard();
  }
  fillModelSelect(document.getElementById("create-model"), defaultModelForProvider(createProvider), createProvider);

  // Hydrate secondary team metadata in the background so initial paint is never blocked.
  const hydrateTeamId = activeTeamId;
  Promise.all([
    catalogPayload ? Promise.resolve(null) : api("/api/catalog").catch(() => null),
    api("/api/tasks").catch(() => null),
    api("/api/member-templates").catch(() => null),
    api(`/api/models?provider=${encodeURIComponent(createProvider)}`).catch(() => null),
  ]).then(async ([bgCatalog, bgTasks, bgTemplates, bgModels]) => {
    if (activeTeamId !== hydrateTeamId) return;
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


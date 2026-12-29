// 14-admin.js — Admin sections, teams/templates/workflows management, team switching, and hash routing. (source lines 9249-10048; concatenated in filename order into /app.js)
function adminRouteFromHash() {
  const wfMatch = currentPath().match(/^\/admin\/workflows\/([a-z0-9]+(?:-[a-z0-9]+)*)$/);
  if (wfMatch) return { section: "workflow-edit", workflowId: wfMatch[1] };
  const complianceMatch = currentPath().match(/^\/admin\/compliance\/(soc2|hipaa)$/);
  if (complianceMatch) return { section: complianceMatch[1] };
  if (currentPath() === "/admin/compliance" || currentPath() === "/admin/soc2") {
    return { section: "soc2", canonicalPath: "/admin/compliance/soc2" };
  }
  if (currentPath() === "/admin/hipaa") {
    return { section: "hipaa", canonicalPath: "/admin/compliance/hipaa" };
  }
  const match = currentPath().match(/^\/admin(?:\/(members|workflows|skills|apps|integrations))?$/);
  if (!match) return null;
  const section = match[1] || "home";
  return { section };
}

function complianceFrameworkForSection(section = adminSection) {
  return section === "hipaa" ? "hipaa" : "soc2";
}

function complianceFrameworkLabel(framework) {
  return framework === "hipaa" ? "HIPAA" : "SOC 2";
}

function setComplianceNavExpanded(expanded) {
  const parent = document.getElementById("hs-nav-compliance");
  const sublist = document.getElementById("hs-compliance-subnav");
  if (parent) {
    parent.setAttribute("aria-expanded", expanded ? "true" : "false");
    parent.classList.toggle("is-expanded", Boolean(expanded));
  }
  if (sublist) sublist.classList.toggle("hidden", !expanded);
}

function complianceNavExpanded() {
  const parent = document.getElementById("hs-nav-compliance");
  return Boolean(parent && parent.getAttribute("aria-expanded") === "true");
}

document.getElementById("hs-nav-compliance")?.addEventListener("click", (event) => {
  event.preventDefault();
  if (adminSection === "soc2" || adminSection === "hipaa") {
    setComplianceNavExpanded(!complianceNavExpanded());
    return;
  }
  setComplianceNavExpanded(true);
  navigate("/admin/compliance/soc2");
});

function setAdminSection(section) {
  adminSection = section || "home";
  document.getElementById("admin-home-panel").classList.toggle("hidden", adminSection !== "home");
  document.getElementById("admin-members-panel").classList.toggle("hidden", adminSection !== "members");
  document.getElementById("admin-workflows-panel").classList.toggle("hidden", adminSection !== "workflows");
  document.getElementById("admin-skills-panel").classList.toggle("hidden", adminSection !== "apps");
  document.getElementById("admin-integrations-panel")?.classList.toggle("hidden", adminSection !== "integrations");
  document.getElementById("admin-skillmd-panel")?.classList.toggle("hidden", adminSection !== "skills");
  const onCompliance = adminSection === "soc2" || adminSection === "hipaa";
  document.getElementById("admin-compliance-panel")?.classList.toggle("hidden", !onCompliance);
  document.querySelectorAll("#hs-super-admin-nav [data-super-admin-page]").forEach((el) => {
    el.classList.toggle("active", el.dataset.superAdminPage === adminSection);
  });
  const complianceParent = document.getElementById("hs-nav-compliance");
  complianceParent?.classList.toggle("active", onCompliance);
  if (onCompliance) setComplianceNavExpanded(true);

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
  } else if (adminSection === "integrations") {
    document.getElementById("team-name").textContent = "Integrations";
    document.getElementById("team-description").textContent =
      "Shared platform integration credentials used across every team.";
    document.title = "Integrations · Team";
  } else if (adminSection === "soc2" || adminSection === "hipaa") {
    const framework = complianceFrameworkForSection(adminSection);
    const isHipaa = framework === "hipaa";
    const title = isHipaa ? "HIPAA readiness" : "SOC 2 readiness";
    const description = isHipaa
      ? "Track HIPAA safeguards, business associate agreements, breach procedures, and six-year retention evidence."
      : "Track implemented controls and the human actions remaining for a SOC 2 Type II audit.";
    document.getElementById("team-name").textContent = title;
    document.getElementById("team-description").textContent = description;
    const panelTitle = document.getElementById("admin-compliance-title");
    if (panelTitle) panelTitle.textContent = title;
    const panelDescription = document.getElementById("admin-compliance-description");
    if (panelDescription) panelDescription.textContent = description;
    document.title = `${title} · Team`;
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

function applyRoleUi() {
  const isSuper = Boolean(currentUser?.super_admin);
  document.getElementById("new-team-btn")?.classList.toggle("hidden", !isSuper);
  document.querySelector(".admin-library")?.classList.toggle("hidden", !isSuper);
  document
    .querySelectorAll('#hs-super-admin-nav [data-super-admin-page]:not([data-super-admin-page="home"])')
    .forEach((el) => el.classList.toggle("hidden", !isSuper));
  document
    .querySelectorAll("#hs-super-admin-nav [data-super-admin-group]")
    .forEach((el) => el.classList.toggle("hidden", !isSuper));
}

function renderAdminTeams() {
  const root = document.getElementById("admin-teams");
  const isSuper = Boolean(currentUser?.super_admin);
  if (!teamList.length) {
    root.innerHTML = isSuper
      ? `<p class="meta">No teams yet. Create one to get started.</p>`
      : `<p class="meta">You do not belong to any teams yet. Ask a platform administrator to add you.</p>`;
    return;
  }
  const filtered = teamList.filter((team) =>
    matchesTableQuery("admin-teams", [team.id, team.name, team.description]),
  );
  const page = sliceTablePage("admin-teams", filtered);
  const rowsHtml = page.rows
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
          ${isSuper ? `<button type="button" class="ghost danger" data-delete-team="${escapeHtml(team.id)}">Delete</button>` : ""}
        </div>
      </article>`,
    )
    .join("");
  root.innerHTML = filtered.length
    ? `${rowsHtml}${renderTablePagerHtml({ id: "admin-teams", ...page })}`
    : `<p class="meta">No teams match your filter.</p>`;
}

registerTableRenderer("admin-teams", () => renderAdminTeams());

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
  const filtered = templates.filter((member) =>
    matchesTableQuery("admin-members", [member.id, member.name, member.description]),
  );
  const page = sliceTablePage("admin-members", filtered);
  if (!filtered.length) {
    root.innerHTML = `<p class="meta">No member templates match your filter.</p>`;
    return;
  }
  root.innerHTML = page.rows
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
    .join("") + renderTablePagerHtml({ id: "admin-members", ...page });
}

registerTableRenderer("admin-members", () => renderAdminMembers());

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
    const appPage = sliceTablePage("admin-skills", apps);
    root.innerHTML = appPage.rows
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
      .join("") + renderTablePagerHtml({ id: "admin-skills", ...appPage });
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
  const skillmdPage = sliceTablePage("admin-skillmd", imported);
  skillmdRoot.innerHTML = skillmdPage.rows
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
    .join("") + renderTablePagerHtml({ id: "admin-skillmd", ...skillmdPage });
}

registerTableRenderer("admin-skills", () => renderAdminSkills());
registerTableRenderer("admin-skillmd", () => renderAdminSkills());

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
  const filtered = workflows.filter((wf) =>
    matchesTableQuery("admin-workflows", [wf.id, wf.name, wf.description, wf.app]),
  );
  const page = sliceTablePage("admin-workflows", filtered);
  if (!filtered.length) {
    root.innerHTML = `<p class="meta">No workflow templates match your filter.</p>`;
    return;
  }
  root.innerHTML = page.rows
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
    .join("") + renderTablePagerHtml({ id: "admin-workflows", ...page });
}

registerTableRenderer("admin-workflows", () => renderAdminWorkflows());

function resetWorkflowTemplateForm() {
  const form = document.getElementById("workflow-template-form");
  if (!form) return;
  form.reset();
  document.getElementById("workflow-template-editing-id").value = "";
  document.getElementById("workflow-template-id").disabled = false;
  document.getElementById("workflow-template-submit").textContent = "Create workflow template";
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
  if (section === "soc2" || section === "hipaa") {
    await loadComplianceReadiness(true);
  } else if (section === "integrations") {
    await loadPlatformIntegrations();
  }
}

let platformIntegrationsState = [];

function platformIntegrationSourceLabel(integration) {
  if (!integration?.configured) return "Not configured";
  if (integration.source === "environment") return "Using environment variable";
  return "Configured for all teams";
}

function renderPlatformIntegrations(statusMessage = "") {
  const root = document.getElementById("admin-integrations-list");
  if (!root) return;
  if (!platformIntegrationsState.length) {
    root.innerHTML = `<p class="meta">No platform integrations are available.</p>`;
    return;
  }
  root.innerHTML = platformIntegrationsState
    .map((integration) => {
      const configured = Boolean(integration.configured);
      const isComposio = integration.id === "composio";
      const inputId = `platform-integration-${escapeHtml(integration.id)}-key`;
      const statusId = `platform-integration-${escapeHtml(integration.id)}-status`;
      const docs = integration.docs_url
        ? `<a class="ghost" href="${escapeHtml(integration.docs_url)}" target="_blank" rel="noreferrer">Open ${escapeHtml(integration.name)} API keys</a>`
        : "";
      const hint = isComposio
        ? "Create or copy a Composio Project API key (starts with <code>ak_</code>) with <strong>Write All</strong> checked (or Auth configs write, Connected accounts write, and Tool execution (Legacy) write). Key permissions cannot be changed after creation. One key is shared by every team."
        : "Paste the integration credential shared by every team.";
      return `
        <article class="provider-card settings-app-card is-on" data-platform-integration="${escapeHtml(integration.id)}">
          <div class="provider-card-head">
            <div class="provider-copy">
              <div class="provider-title-row">
                <strong class="provider-name">${escapeHtml(integration.name)}</strong>
                <span class="provider-status ${configured ? "is-ready" : "is-setup"}">
                  <span class="provider-status-dot" aria-hidden="true"></span>${configured ? "Configured" : "Missing"}
                </span>
              </div>
              <p class="provider-blurb">${escapeHtml(integration.description || "")}</p>
            </div>
          </div>
          <div class="team-app-config">
            <p class="meta">${hint}</p>
            <label>${escapeHtml(integration.name)} API key
              <input id="${inputId}" type="password" placeholder="${configured ? "•••••••• (configured) — paste a new key to replace" : "Paste API key"}" autocomplete="off" />
            </label>
            <p class="meta" id="${statusId}" aria-live="polite">${escapeHtml(statusMessage || platformIntegrationSourceLabel(integration))}</p>
            <div class="form-actions">
              <button type="button" class="primary" data-save-platform-integration="${escapeHtml(integration.id)}">Validate &amp; save</button>
              ${configured ? `<button type="button" class="ghost danger" data-clear-platform-integration="${escapeHtml(integration.id)}">Clear key</button>` : ""}
              ${docs}
            </div>
          </div>
        </article>`;
    })
    .join("");
}

async function loadPlatformIntegrations(statusMessage = "") {
  const root = document.getElementById("admin-integrations-list");
  if (root && !platformIntegrationsState.length) {
    root.innerHTML = `<p class="meta">Loading integrations…</p>`;
  }
  try {
    const payload = await api("/api/platform/integrations");
    platformIntegrationsState = Array.isArray(payload.integrations) ? payload.integrations : [];
    renderPlatformIntegrations(statusMessage);
  } catch (err) {
    platformIntegrationsState = [];
    if (root) {
      root.innerHTML = `<p class="meta">Could not load integrations: ${escapeHtml(err.message || String(err))}</p>`;
    }
  }
}

async function submitPlatformIntegration(integrationId, apiKey, statusMessage = "") {
  const integration = platformIntegrationsState.find((item) => item.id === integrationId);
  const statusEl = document.getElementById(`platform-integration-${integrationId}-status`);
  if (statusEl && !statusMessage) statusEl.textContent = "Validating with Composio…";
  try {
    const payload = await api(`/api/platform/integrations/${encodeURIComponent(integrationId)}`, {
      method: "POST",
      body: JSON.stringify({ api_key: apiKey }),
    });
    platformIntegrationsState = Array.isArray(payload.integrations) ? payload.integrations : [];
    renderPlatformIntegrations(statusMessage);
    toast(statusMessage || `${integration?.name || integrationId} saved for all teams`);
  } catch (err) {
    if (statusEl) statusEl.textContent = err.message || "Could not save integration key";
    toast(err.message || "Could not save integration key", true);
  }
}

document.getElementById("admin-integrations-list")?.addEventListener("click", async (event) => {
  const saveBtn = event.target.closest?.("[data-save-platform-integration]");
  if (saveBtn) {
    const integrationId = saveBtn.dataset.savePlatformIntegration;
    const input = document.getElementById(`platform-integration-${integrationId}-key`);
    const apiKey = String(input?.value || "").trim();
    if (!apiKey) {
      const statusEl = document.getElementById(`platform-integration-${integrationId}-status`);
      if (statusEl) statusEl.textContent = "Paste an API key first.";
      return;
    }
    saveBtn.disabled = true;
    try {
      await submitPlatformIntegration(integrationId, apiKey, "API key validated and saved for all teams.");
      if (input) input.value = "";
    } finally {
      saveBtn.disabled = false;
    }
    return;
  }
  const clearBtn = event.target.closest?.("[data-clear-platform-integration]");
  if (clearBtn) {
    const integrationId = clearBtn.dataset.clearPlatformIntegration;
    clearBtn.disabled = true;
    try {
      await submitPlatformIntegration(integrationId, "-", "Saved API key cleared.");
    } finally {
      clearBtn.disabled = false;
    }
  }
});

async function switchTeam(teamId) {
  if (typeof closeMemberChatPopout === "function") closeMemberChatPopout({ restoreDom: true });
  if (typeof resetBuilderForTeamChange === "function") resetBuilderForTeamChange();
  activeTeamId = teamId;
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  await refreshTeam();
  notifyWorkspaceAppsTeamChange(teamId);
  refreshStatusWidgets().catch((err) => {
    console.warn("[admin] failed to refresh status widgets:", err);
  });
}

async function routeFromHash() {
  const hash = currentPath() || "/admin";
  const adminRoute = adminRouteFromHash();
  if (adminRoute) {
    if (adminRoute.section !== "home" && currentUser && !currentUser.super_admin) {
      navigate("/admin");
      return;
    }
    if (adminRoute.canonicalPath && location.pathname !== adminRoute.canonicalPath) {
      history.replaceState(null, "", adminRoute.canonicalPath);
    }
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

  // Unified team settings pages: /settings, /users, /files, /onboarding
  const rest = route.rest;
  if (!rest) {
    if (isOnboardingDismissed()) {
      history.replaceState(null, "", teamHash("/home"));
      showHome();
    } else {
      history.replaceState(null, "", teamHash("/onboarding"));
      await showTeamSettings("onboarding").catch((err) => {
        toast(err.message, true);
        history.replaceState(null, "", teamHash("/home"));
        showHome();
      });
    }
    return;
  }
  if (rest === "/home") {
    showHome();
    return;
  }
  const teamSettingsMatch = rest.match(/^\/(settings|users|files|onboarding)$/);
  if (teamSettingsMatch) {
    const scrollTo = pendingSettingsScrollTo;
    pendingSettingsScrollTo = null;
    await showTeamSettings(teamSettingsMatch[1], { scrollTo }).catch((err) => {
      toast(err.message, true);
      navigate(teamHash("/home"));
      showHome();
    });
    return;
  }

  if (rest === "/knowledge" || rest === "/knowledge-base") {
    showKnowledgeBasePage();
    return;
  }

  if (rest === "/memory") {
    showMemoryPage();
    return;
  }

  if (rest === "/members") {
    showMembersPage();
    return;
  }

  if (rest === "/members/new") {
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
    /^\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/(?:chat(?:\/([A-Za-z0-9][A-Za-z0-9_-]*))?|(chats|workspace|knowledge|settings(?:\/(?:ai|memory|voice|apps))?|memory|skills|apps(?:\/([a-z0-9]+(?:-[a-z0-9]+)*))?|app\/([a-z0-9]+(?:-[a-z0-9]+)*)|workflows|executions|instructions|logs|analytics|webhook|scheduler)))?$/,
  );
  if (memberMatch) {
    const memberId = memberMatch[1];
    const chatId = memberMatch[2] || null;
    const rawSection = memberMatch[3] || "chat";
    const appId = memberMatch[4] || memberMatch[5] || "";
    const section = rawSection.startsWith("apps/") || rawSection.startsWith("app/") ? "apps" : rawSection;
    await showMember(memberId, section, chatId, appId).catch((err) => {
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
      navigate(teamHash("/home"));
      showHome();
    });
    return;
  }
  showHome();
}

let prefetchedMemberDetail = null;
let executionsLoadedTeamId = null;

function memberIdFromRouteRest(rest) {
  const m = String(rest || "").match(/^\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/|$)/);
  return m ? m[1] : null;
}

async function refreshTeam() {
  if (!activeTeamId) {
    await refreshAdmin();
    return;
  }
  const route = teamRouteFromHash();
  const rest = route?.rest || "";
  const isHomeRoute =
    rest === "/home" ||
    rest === "/admin" ||
    rest === "/admin/dashboard" ||
    (!rest && isOnboardingDismissed());
  const needsCatalogUpfront =
    rest === "/members/new" ||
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
    memberPromise.catch((err) => {
      console.warn("[ui] member prefetch failed:", err?.message || err);
      return undefined;
    });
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

  const sameLoadedTeam = loadedTeamId === activeTeamId;
  state = {
    members: members.members || [],
    workflows: workflows.workflows || [],
    executions: executionsPayload?.executions || [],
    schedules: sameLoadedTeam ? state.schedules || [] : [],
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
    catalogPayload
      ? Promise.resolve(null)
      : api("/api/catalog").catch((err) => {
          console.warn("[admin] failed to load catalog:", err);
          return null;
        }),
    api(`/api/models?provider=${encodeURIComponent(createProvider)}`).catch((err) => {
      console.warn("[admin] failed to load models:", err);
      return null;
    }),
  ]).then(async ([bgCatalog, bgModels]) => {
    if (activeTeamId !== hydrateTeamId) return;
    if (bgCatalog) {
      catalogState = await scopeCatalogToTeam(bgCatalog);
      renderWorkspaceAppsNav();
      renderMembers();
      if (executionsLoadedTeamId === activeTeamId) renderDashboard();
    }
    if (bgModels) {
      state.models = bgModels.models || state.models;
      if (bgModels.providers?.length) state.providers = bgModels.providers;
      fillModelSelect(document.getElementById("create-model"), defaultModelForProvider(createProvider), createProvider);
    }
  });

  await routeFromHash();
}


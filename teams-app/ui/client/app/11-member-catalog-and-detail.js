// 11-member-catalog-and-detail.js — Catalog skill/app toggles, member workflow assignment, and member detail rendering. (source lines 6289-6924; concatenated in filename order into /app.js)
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
  const grantedPermissions = {
    tools: assignment?.permissions?.tools || [],
    procedures: assignment?.permissions?.procedures || [],
  };
  const tools = skill.tools || [];
  const procedures = skill.procedures || [];

  const toolChecks = tools.length
    ? tools
        .map(
          (tool) => `
      <label>
        <input type="checkbox" data-skill-perm-tool="${escapeHtml(skill.id)}" value="${escapeHtml(tool)}" ${
            memberCapabilityAllowed(grantedPermissions, tool) ? "checked" : ""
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
            memberCapabilityAllowed(grantedPermissions, proc) ? "checked" : ""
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
  if (activeTeamId) {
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
        if (skill.source) return teamEnabledSkills.has(skill.id) || assignedSkillIds.has(skill.id);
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
    (app) => teamEnabledApps.has(app.id) || assignedAppIds.has(app.id),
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
  if (pendingMemberAppFocusId) {
    const focusId = pendingMemberAppFocusId;
    pendingMemberAppFocusId = null;
    const card = box.querySelector(`[data-skill-id="${CSS.escape(focusId)}"]`);
    card?.scrollIntoView({ block: "center", behavior: "smooth" });
  }
}

function openMemberAppSettingsFromHeader(appId) {
  const id = String(appId || "").trim();
  if (!id || !activeMemberId) return;
  openAppSettingsIds.add(id);
  pendingMemberAppFocusId = id;
  activeMemberSettingsTab = "apps";
  const target = teamHash(`/members/${encodeURIComponent(activeMemberId)}/settings/apps`);
  if (currentPath() === target) {
    showMember(activeMemberId, "settings/apps").catch((err) => toast(err.message, true));
    return;
  }
  if (activeMemberSection === "settings") {
    syncMemberSettingsTab("apps");
    renderMemberSkillToggles().catch((err) => toast(err.message, true));
  }
  navigate(target);
}

document.getElementById("detail-apps")?.addEventListener("click", (event) => {
  const btn = event.target.closest?.("[data-open-member-app]");
  if (!btn) return;
  event.preventDefault();
  openMemberAppSettingsFromHeader(btn.dataset.openMemberApp);
});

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
  await showMember(activeMemberId, asApp ? "settings/apps" : "skills");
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
  await showMember(
    activeMemberId,
    asApp ? "settings/apps" : activeMemberSection === "skills" ? "skills" : "settings",
  );
  await refresh();
}

async function ensureActiveChat(memberId, chats) {
  if (Array.isArray(chats)) memberChatsCache = chats;
  if (memberChatViewMode !== "thread") {
    renderChatList();
    return;
  }
  // A deep link may target an execution chat while the scope still defaults to chats.
  const targetChat = activeChatId
    ? (memberChatsCache || []).find((c) => c.id === activeChatId)
    : null;
  if (targetChat) {
    const wantedScope = isExecutionChat(targetChat) ? "executions" : "chat";
    if (memberChatScope !== wantedScope) {
      memberChatScope = wantedScope;
      syncMemberChatScopeToggle();
    }
  }
  const visible = filteredMemberChats();
  if (activeChatId && visible.some((c) => c.id === activeChatId)) {
    const requestedChatId = activeChatId;
    const full = await api(`/api/members/${encodeURIComponent(memberId)}/chats/${encodeURIComponent(requestedChatId)}`);
    if (activeChatId !== requestedChatId) return;
    renderChatList();
    renderChatMessages(full.chat.messages || []);
    return;
  }
  if (activeChatId) {
    // The chat in the URL no longer exists for this member.
    activeChatId = null;
    setMemberChatViewMode("home");
    syncMemberChatUrl(null, { replace: true });
    renderChatList();
    return;
  }
  if (visible.length) {
    const requestedChatId = visible[0].id;
    activeChatId = requestedChatId;
    syncMemberChatUrl(requestedChatId, { replace: true });
    const full = await api(`/api/members/${encodeURIComponent(memberId)}/chats/${encodeURIComponent(requestedChatId)}`);
    if (activeChatId !== requestedChatId) return;
    renderChatList();
    renderChatMessages(full.chat.messages || []);
    return;
  }
  activeChatId = null;
  setMemberChatViewMode("home");
  syncMemberChatUrl(null, { replace: true });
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

/** Member-scoped run count from server-computed execution_count or cached member executions. */
function memberWorkflowRunCount(workflowId, workflowObj = null) {
  if (workflowObj && typeof workflowObj.execution_count === "number") {
    return workflowObj.execution_count;
  }
  const id = String(workflowId || "");
  if (!id) return 0;
  return (memberExecutionsCache || []).filter((ex) => String(ex.workflow_id || "") === id).length;
}

let memberWorkflowsRenderState = { memberId: "", workflows: [] };
registerTableRenderer("member-workflows", () =>
  renderMemberWorkflows(memberWorkflowsRenderState.memberId, memberWorkflowsRenderState.workflows),
);

/** Member-scoped workflow list: table matching Executions, plus Add from Super Admin templates. */
function renderMemberWorkflows(memberId, workflows) {
  memberWorkflowsRenderState = { memberId: memberId || "", workflows: Array.isArray(workflows) ? workflows : [] };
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
    workflowReturnHash = teamHash(`/members/${encodeURIComponent(memberId)}/workflows`);
  }
  if (!list.length) {
    box.innerHTML = `<p class="empty">No workflows yet. Assign an existing one above, or create a new one.</p>`;
    return;
  }
  const totalRuns = list.reduce((sum, w) => sum + memberWorkflowRunCount(w.id, w), 0);
  const totalSteps = list.reduce((sum, w) => sum + (Array.isArray(w.steps) ? w.steps.length : 0), 0);
  const filtered = list.filter((w) =>
    matchesTableQuery("member-workflows", [
      w.id,
      w.name,
      w.description,
      workflowStepApps(w).join(" "),
    ]),
  );
  const page = sliceTablePage("member-workflows", filtered);
  const tableHtml = filtered.length
    ? `<div class="emp-exec-table-wrap">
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
          ${page.rows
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
            </tr>          `;
            })
            .join("")}
        </tbody>
      </table>
    </div>
    ${renderTablePagerHtml({ id: "member-workflows", ...page })}`
    : `<p class="empty">No workflows match your filter.</p>`;
  box.innerHTML = `
    <div class="emp-analytics-kpis emp-exec-kpis">
      <div class="emp-kpi"><span class="meta">Workflows</span><strong>${list.length}</strong></div>
      <div class="emp-kpi"><span class="meta">Runs</span><strong>${totalRuns}</strong><span class="meta">by this member</span></div>
      <div class="emp-kpi"><span class="meta">Steps</span><strong>${totalSteps}</strong><span class="meta">avg ${list.length ? (totalSteps / list.length).toFixed(1) : "0"}</span></div>
    </div>
    <p class="meta">Showing ${filtered.length === list.length ? list.length : `${filtered.length} of ${list.length}`} workflow${list.length === 1 ? "" : "s"}</p>
    <div class="table-pagination-block">
      ${renderTableSearchHtml("member-workflows", "Search workflows…")}
      ${tableHtml}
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
    memberDetailCache = detail;
    closeMemberSlashMenu();
    const setText = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.textContent = value;
    };
    const setHtml = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = value;
    };

    setText("detail-name", e.name);
    const memberCategory = memberCategoryForMember(e);
    setText("detail-category", memberCategory);
    const descEl = document.getElementById("detail-description");
    if (descEl) {
      descEl.textContent = e.description || "";
      descEl.title = e.description || "";
    }
    const empWhUrl = document.getElementById("emp-wh-url");
    if (empWhUrl) {
      empWhUrl.textContent = `${location.origin}/api/webhooks/team/${encodeURIComponent(activeTeamId)}/members/${encodeURIComponent(e.id)}`;
    }
    syncMemberWebhookToggleUi(e.webhook_enabled === true);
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
            .map(
              (s) =>
                `<button
                  type="button"
                  class="wf-chip mw-topbar-app-chip"
                  data-open-member-app="${escapeHtml(s.id)}"
                  title="Open ${escapeHtml(skillDisplayName(s))} settings in Member Settings → Apps"
                >${escapeHtml(skillDisplayName(s))}</button>`,
            )
            .join("")}`
        : `<span class="meta">No apps connected.</span>`;
    }
    renderMemberWorkspaceBadges(document.getElementById("workspace-app-badges"), detail);
    const avatar = document.getElementById("detail-avatar");
    if (avatar) {
      avatar.textContent = (e.name || "E").slice(0, 1).toUpperCase();
      avatar.className = `mw-topbar-avatar ${memberToneClass(e)}`;
    }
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
    const settingsCategory = document.getElementById("settings-category");
    const settingsLanguage = document.getElementById("settings-language");
    const settingsAutonomous = document.getElementById("settings-autonomous");
    const settingsMemoryEnabled = document.getElementById("settings-memory-enabled");
    const settingsMemoryHint = document.getElementById("settings-memory-hint");
    const settingsProviderHint = document.getElementById("settings-provider-hint");
    if (settingsName) settingsName.value = e.name || "";
    fillMemberCategorySelect(settingsCategory, memberCategory);
    fillMemberLanguageSelect(settingsLanguage, e.language);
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
    if (settingsMemoryEnabled) settingsMemoryEnabled.checked = e.memory_enabled !== false;
    if (settingsMemoryHint) {
      settingsMemoryHint.textContent = e.memory_enabled === false
        ? "Brain is off for this member: memory tools and Brain context are withheld from every chat."
        : "Brain is on for this member: Team Brain and private Member Brain are available in chats and workflows.";
    }
    renderMemberVoiceSettings(e);

    const apps = detail.apps || [];
    const skills = detail.skills || [];
    assignedAppIds = new Set(apps.map((s) => s.id));
    assignedAppsById = new Map(apps.map((s) => [s.id, s]));
    assignedSkillIds = new Set(skills.map((s) => s.id));
    assignedSkillsById = new Map(skills.map((s) => [s.id, s]));
    if (
      activeMemberSection === "skills" ||
      (activeMemberSection === "settings" && activeMemberSettingsTab === "apps")
    ) {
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


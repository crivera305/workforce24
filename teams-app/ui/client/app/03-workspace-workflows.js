// 03-workspace-workflows.js — Workspace workflows page (tabs, filters, KPIs, cards) and builder page entry. (source lines 1247-1582; concatenated in filename order into /app.js)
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
  return teamHash(workspaceWorkflowTab === "available" ? "/workflows/available" : "/workflows");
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
  if (member) fillMemberFilterOptions(member, workspaceWorkflowFilters.member);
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
  const page = sliceTablePage("ws-wf", filtered);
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
    <div class="table-pagination-block">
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
          ${page.rows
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
            </tr>          `;
            })
            .join("")}
        </tbody>
      </table>
    </div>
    ${renderTablePagerHtml({ id: "ws-wf", ...page })}
    </div>`;
}

registerTableRenderer("ws-wf", () => renderWorkspaceWorkflows());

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
  resetTablePage("ws-wf");
  if (workspaceWorkflowTab === "available") workspaceWorkflowFilters.member = "";
  else workspaceWorkflowFilters.app = "";
  setChromeMode("team");
  setWorkspaceNavActive("hs-nav-workflows");
  document.title = `Workflows · ${document.getElementById("team-name").textContent || "Team"} · Team`;
  loadWorkspaceWorkflows().catch((err) => {
    toast(err.message, true);
    const listEl = document.getElementById("workspace-workflows");
    if (listEl) listEl.innerHTML = `<p class="empty">Could not load workflows.</p>`;
  });
}

let builderStudio = null;
let builderPageContext = null;

/** Let the global Builder drawer know what page/workflow the operator is viewing. */
function setBuilderPageContext(context) {
  builderPageContext = context || null;
  builderStudio?.setContext(builderPageContext);
}

function getBuilderStudio() {
  if (!builderStudio) {
    builderStudio = createBuilderStudio({
      api,
      toast,
      navigate,
      teamHash,
      getTeamId: () => activeTeamId,
      onWorkflowUpdated: async (workflowId) => {
        const viewingWorkflow = workflowView && !workflowView.classList.contains("hidden");
        if (viewingWorkflow && activeWorkflowId) {
          if (!workflowId || workflowId === activeWorkflowId) {
            await showWorkflow(activeWorkflowId);
          }
          return;
        }
        if (workflowsViewEl && !workflowsViewEl.classList.contains("hidden")) {
          await loadWorkspaceWorkflows();
        }
      },
      onDataChanged: async () => {
        if (workflowsViewEl && !workflowsViewEl.classList.contains("hidden")) {
          await loadWorkspaceWorkflows().catch((err) => {
            console.warn("[builder] workflows refresh failed:", err);
          });
        }
      },
    });
    if (builderPageContext) builderStudio.setContext(builderPageContext);
  }
  return builderStudio;
}

function openBuilder(options = {}) {
  return getBuilderStudio()
    .open(options)
    .catch((err) => toast(err.message || "Could not open Builder", true));
}

function openBuilderForWorkflow(workflow) {
  const id = typeof workflow === "string" ? workflow : workflow?.id || "";
  const name = typeof workflow === "string" ? workflow : workflow?.name || id;
  if (!id) return Promise.resolve();
  setBuilderPageContext({ workflow_id: id, workflow_name: name, page: "workflow-editor" });
  return getBuilderStudio()
    .openForWorkflow({ id, name })
    .catch((err) => toast(err.message || "Could not open Builder", true));
}

function toggleBuilder() {
  return getBuilderStudio()
    .toggle()
    .catch((err) => toast(err.message || "Could not open Builder", true));
}

function resetBuilderForTeamChange() {
  builderPageContext = null;
  builderStudio?.resetForTeamChange?.();
}

function closeBuilder() {
  builderStudio?.close();
}

function showBuilderPage() {
  // Builder is no longer a standalone page — it opens as a global drawer over Home.
  if (currentPath().endsWith("/builder")) {
    history.replaceState(null, "", teamHash("/home"));
  }
  showHome();
  return openBuilder();
}


// 19-workspace-event-bindings.js — Workspace page event bindings (home, nav, schedules, executions, apps, marketplace). (source lines 13250-13794; concatenated in filename order into /app.js)
document.getElementById("home-view")?.addEventListener("click", (event) => {
  const runRow = event.target.closest("[data-dash-open-schedule]");
  if (runRow) {
    const memberId = runRow.getAttribute("data-dash-schedule-member");
    navigate(memberId ? teamHash(`/members/${encodeURIComponent(memberId)}/scheduler`) : teamHash("/schedules"));
    return;
  }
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
  const isErrorGraph = graph.getAttribute("data-contrib-graph") === "errors";
  if (event.target.closest(".contrib-learn")) {
    toast(
      isErrorGraph
        ? "Each square is a day. Color intensity is how many workflow executions failed that day."
        : "Each square is a day. Color intensity is how many workflow executions started that day.",
    );
    return;
  }
  const cell = event.target.closest(".contrib-cell[data-date]");
  if (!cell || !graph.contains(cell) || cell.classList.contains("is-future")) return;
  applyWorkspaceExecDayFilter(cell.getAttribute("data-date"), isErrorGraph ? { status: "failed" } : {});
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
  resetTablePage("ws-sch");
  renderWorkspaceSchedules(workspaceSchedulesCache);
});

document.getElementById("ws-sch-status")?.addEventListener("change", (event) => {
  workspaceSchFilters.status = String(event.target.value || "");
  resetTablePage("ws-sch");
  renderWorkspaceSchedules(workspaceSchedulesCache);
});

document.getElementById("ws-sch-member")?.addEventListener("change", (event) => {
  workspaceSchFilters.member = String(event.target.value || "");
  resetTablePage("ws-sch");
  renderWorkspaceSchedules(workspaceSchedulesCache);
});

document.getElementById("ws-sch-sort")?.addEventListener("change", (event) => {
  workspaceSchFilters.sort = String(event.target.value || "next_asc");
  resetTablePage("ws-sch");
  renderWorkspaceSchedules(workspaceSchedulesCache);
});

document.getElementById("ws-sch-clear")?.addEventListener("click", () => {
  workspaceSchFilters.search = "";
  workspaceSchFilters.status = "";
  workspaceSchFilters.member = "";
  workspaceSchFilters.sort = "next_asc";
  resetTablePage("ws-sch");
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
    if (memberId) navigate(teamHash(`/members/${encodeURIComponent(memberId)}/scheduler`));
    return;
  }
  const memberLink = e.target.closest("a[data-ws-sch-member]");
  if (memberLink) {
    e.preventDefault();
    const memberId = memberLink.getAttribute("data-ws-sch-member");
    if (memberId) navigate(teamHash(`/members/${encodeURIComponent(memberId)}/scheduler`));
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
      toast("Automation ran.");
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
  resetTablePage("ws-exec");
  renderWorkspaceExecutions(workspaceExecutionsCache);
});

document.getElementById("ws-exec-status")?.addEventListener("change", (event) => {
  workspaceExecFilters.status = String(event.target.value || "");
  resetTablePage("ws-exec");
  renderWorkspaceExecutions(workspaceExecutionsCache);
});

document.getElementById("ws-exec-member")?.addEventListener("change", (event) => {
  workspaceExecFilters.member = String(event.target.value || "");
  resetTablePage("ws-exec");
  renderWorkspaceExecutions(workspaceExecutionsCache);
});

document.getElementById("ws-exec-sort")?.addEventListener("change", (event) => {
  workspaceExecFilters.sort = String(event.target.value || "created_desc");
  resetTablePage("ws-exec");
  renderWorkspaceExecutions(workspaceExecutionsCache);
});

document.getElementById("ws-exec-clear")?.addEventListener("click", () => {
  workspaceExecFilters.search = "";
  workspaceExecFilters.status = "";
  workspaceExecFilters.member = "";
  workspaceExecFilters.day = "";
  workspaceExecFilters.sort = "created_desc";
  resetTablePage("ws-exec");
  renderExecutionContributionGraph(workspaceExecutionsCache);
  renderWorkspaceExecutions(workspaceExecutionsCache);
});

document.getElementById("ws-exec-day-clear")?.addEventListener("click", () => {
  workspaceExecFilters.day = "";
  resetTablePage("ws-exec");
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
  resetTablePage("ws-exec");
  setWorkspaceExecTab("details");
  renderWorkspaceExecutions(workspaceExecutionsCache);
});

async function decideApprovalFromWorkspace(executionId, stepId, action, buttonEl) {
  if (!executionId || !stepId) return;
  const btn = buttonEl || null;
  const prevLabel = btn?.textContent || "";
  if (btn) {
    btn.disabled = true;
    btn.textContent = action === "approve" ? "Approving…" : "Rejecting…";
  }
  try {
    const result = await api(
      `/api/executions/${encodeURIComponent(executionId)}/approvals/${encodeURIComponent(stepId)}/${action}`,
      { method: "POST", body: {} },
    );
    const status = String(result?.execution?.status || "").toLowerCase();
    if (action === "reject") {
      toast(`Rejected — execution ${executionId} ended.`);
    } else if (status === "waiting_approval") {
      toast(`Approved — execution ${executionId} is paused at another approval.`);
    } else if (status === "failed") {
      toast(`Approved — a later step failed on ${executionId}.`, true);
    } else {
      toast(`Approved — execution ${executionId} completed.`);
    }
    await loadWorkspaceExecutions();
  } catch (err) {
    if (btn) {
      btn.disabled = false;
      btn.textContent = prevLabel;
    }
    throw err;
  }
}

document.getElementById("ws-approvals-panel")?.addEventListener("click", (event) => {
  const btn = event.target.closest?.("[data-approval-action]");
  if (!btn || btn.disabled) return;
  event.preventDefault();
  event.stopPropagation();
  const item = btn.closest("[data-approval-execution]");
  const executionId = item?.getAttribute("data-approval-execution") || "";
  const stepId = item?.getAttribute("data-approval-step") || "";
  const action = btn.getAttribute("data-approval-action") === "reject" ? "reject" : "approve";
  decideApprovalFromWorkspace(executionId, stepId, action, btn).catch((err) =>
    toast(err.message, true),
  );
});

document.getElementById("workspace-executions")?.addEventListener("click", (event) => {
  const memberBtn = event.target.closest?.("[data-open-exec-member]");
  if (memberBtn) {
    event.preventDefault();
    event.stopPropagation();
    navigate(teamHash(`/members/${encodeURIComponent(memberBtn.dataset.openExecMember)}`));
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
  resetTablePage("ws-exec");
  renderWorkspaceExecutions(workspaceExecutionsCache);
});

document.getElementById("ws-wf-search")?.addEventListener("input", (event) => {
  workspaceWorkflowFilters.search = String(event.target.value || "");
  resetTablePage("ws-wf");
  renderWorkspaceWorkflows();
});

document.getElementById("ws-wf-member")?.addEventListener("change", (event) => {
  workspaceWorkflowFilters.member = String(event.target.value || "");
  resetTablePage("ws-wf");
  renderWorkspaceWorkflows();
});

document.getElementById("ws-wf-app")?.addEventListener("change", (event) => {
  workspaceWorkflowFilters.app = String(event.target.value || "");
  resetTablePage("ws-wf");
  renderWorkspaceWorkflows();
});

document.getElementById("ws-wf-sort")?.addEventListener("change", (event) => {
  workspaceWorkflowFilters.sort = String(event.target.value || "name_asc");
  resetTablePage("ws-wf");
  renderWorkspaceWorkflows();
});

document.getElementById("ws-wf-clear")?.addEventListener("click", () => {
  workspaceWorkflowFilters.search = "";
  workspaceWorkflowFilters.member = "";
  workspaceWorkflowFilters.app = "";
  workspaceWorkflowFilters.sort = "name_asc";
  resetTablePage("ws-wf");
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
  await refreshTeam();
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
  await refreshTeam();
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
    navigate(teamHash(`/members/${encodeURIComponent(empBtn.dataset.openWorkflowMember)}/workflows`));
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
    resetTablePage("ws-wf");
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

  const configureAppBtn = e.target.closest?.("[data-ws-apps-configure-app]");
  if (configureAppBtn) {
    void focusTeamAppSettings(configureAppBtn.dataset.wsAppsConfigureApp);
    return;
  }

  if (e.target.closest?.("[data-ws-apps-configure], [data-ws-apps-go-admin]")) {
    pendingSettingsScrollTo = "#team-apps-panel";
    navigate(workspaceHashFor("/settings"));
    return;
  }
});

workspaceAppsRootEl?.addEventListener("input", (e) => {
  if (e.target?.id === "team-marketplace-search") renderMarketplaceList();
});

workspaceAppsRootEl?.addEventListener("change", async (e) => {
  const toggle = e.target.closest?.("[data-toggle-ws-app]");
  if (toggle) {
    await onPackageEnableToggle(toggle);
    return;
  }
  if (e.target?.id !== "team-marketplace-zip") return;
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
  resetTablePage("members-directory");
  renderMembers();
});


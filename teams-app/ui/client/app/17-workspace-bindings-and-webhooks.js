// 17-workspace-bindings-and-webhooks.js — Delete member, workspace bindings, webhook secret status/UI, and misc global listeners. (source lines 11876-12530; concatenated in filename order into /app.js)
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
    navigate(teamHash(memberBasePath()));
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
  copyText(value).then(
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
  copyText(workspaceState.selectedContent ?? "").then(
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

document.getElementById("team-export-btn")?.addEventListener("click", () => {
  void exportCurrentTeamZip();
});

document.getElementById("team-import-btn")?.addEventListener("click", () => {
  const input = document.getElementById("team-import-file");
  if (!input) return;
  input.value = "";
  input.click();
});

document.getElementById("team-import-file")?.addEventListener("change", (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  inspectTeamImportFile(file).catch((err) => toast(err.message, true));
});

document.getElementById("team-import-form")?.addEventListener("submit", (event) => {
  event.preventDefault();
  void confirmTeamImport();
});

document.getElementById("team-import-cancel-btn")?.addEventListener("click", () => {
  teamImportState.zip = null;
  teamImportState.summary = null;
  renderTeamImportPreview(null);
  const statusEl = document.getElementById("team-export-status");
  if (statusEl) statusEl.textContent = "";
});

document.getElementById("team-files-copy-path-btn")?.addEventListener("click", () => {
  const abs = document.getElementById("team-files-path-display")?.textContent || "";
  const selected = teamFilesState.selectedPath;
  const value = selected
    ? abs
      ? `${abs}/${selected}`
      : `${teamFilesState.relativeRoot}/${selected}`
    : abs || teamFilesState.relativeRoot;
  if (!value) return;
  copyText(value).then(
    () => toast("Path copied"),
    () => toast("Could not copy path", true),
  );
});

document.getElementById("team-file-search")?.addEventListener("input", (event) => {
  teamFilesState.query = event.target.value || "";
  renderTeamConfigFilesList();
});

document.getElementById("team-file-copy-contents-btn")?.addEventListener("click", () => {
  if (!teamFilesState.selectedPath) {
    toast("Select a file first", true);
    return;
  }
  copyText(teamFilesState.selectedContent ?? "").then(
    () => toast("File contents copied"),
    () => toast("Could not copy contents", true),
  );
});

document.getElementById("team-files-list")?.addEventListener("click", (event) => {
  const toggleBtn = event.target.closest("[data-team-toggle-dir]");
  if (toggleBtn) {
    toggleTeamDir(toggleBtn.getAttribute("data-team-toggle-dir") || "");
    return;
  }
  const viewBtn = event.target.closest("[data-view-team-file]");
  if (viewBtn) {
    viewTeamConfigFile(viewBtn.dataset.viewTeamFile).catch((err) => toast(err.message, true));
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
    ? teamHash(`/members/${encodeURIComponent(activeMemberId)}/workflows`)
    : teamHash("/home");
  navigate(teamHash("/workflows/new"));
});

document.getElementById("back-from-new-workflow")?.addEventListener("click", () => {
  navigate(workflowReturnHash || teamHash("/home"));
});
document.getElementById("cancel-new-workflow")?.addEventListener("click", () => {
  navigate(workflowReturnHash || teamHash("/home"));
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
    await refreshTeam();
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
    await refreshTeam();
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
    localStorage.setItem("teams.wfExecCollapsed", collapsed ? "1" : "0");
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
    await copyText(JSON.stringify(snapshot, null, 2));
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
  if (localStorage.getItem("teams.wfExecCollapsed") === "1") {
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
    await copyText(text);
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
    const data = await api("/api/team-settings/webhook-secret");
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
    const data = await api("/api/team-settings/webhook-secret/rotate", { method: "POST" });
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
    const data = await api("/api/team-settings/webhook-secret", {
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
    await api("/api/team-settings/webhook-secret", { method: "DELETE" });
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

function memberWebhookIsEnabled() {
  return memberDetailCache?.member?.webhook_enabled === true;
}

function syncMemberWebhookToggleUi(enabled) {
  const on = enabled === undefined ? memberWebhookIsEnabled() : enabled === true;
  const toggle = document.getElementById("emp-wh-enabled");
  const status = document.getElementById("emp-wh-enabled-status");
  const hint = document.getElementById("emp-wh-enabled-hint");
  const chatSend = document.getElementById("emp-wh-send-btn");
  const workflowSend = document.getElementById("emp-wh-wf-send-btn");
  if (toggle) {
    toggle.setAttribute("aria-checked", on ? "true" : "false");
    toggle.classList.toggle("is-on", on);
  }
  if (status) {
    status.textContent = on ? "Enabled" : "Disabled";
    status.classList.toggle("is-on", on);
  }
  const sdkStatus = document.getElementById("emp-wh-sdk-enabled-state");
  if (sdkStatus) {
    sdkStatus.textContent = on ? "Enabled" : "Disabled";
    sdkStatus.classList.toggle("is-on", on);
  }
  if (hint) {
    hint.textContent = on
      ? "Enabled for this member. Inbound webhook requests to the Chat and Workflow endpoints below are accepted."
      : "Disabled by default. Click the toggle to allow inbound webhook requests to this member's Chat and Workflow endpoints.";
  }
  if (chatSend) chatSend.disabled = !on;
  if (workflowSend) workflowSend.disabled = !on;
}

document.getElementById("emp-wh-enabled")?.addEventListener("click", async () => {
  if (!activeMemberId) return;
  const toggle = document.getElementById("emp-wh-enabled");
  const next = !memberWebhookIsEnabled();
  if (toggle) toggle.disabled = true;
  try {
    await api(`/api/members/${encodeURIComponent(activeMemberId)}`, {
      method: "PATCH",
      body: JSON.stringify({ webhook_enabled: next }),
    });
    if (memberDetailCache?.member) memberDetailCache.member.webhook_enabled = next;
    syncMemberWebhookToggleUi(next);
    toast(next ? "Member webhook enabled" : "Member webhook disabled");
  } catch (err) {
    toast(err.message, true);
    syncMemberWebhookToggleUi();
  } finally {
    if (toggle) toggle.disabled = false;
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
    renderMemberSdkSnippet();
    return;
  }
  urlEl.textContent = `${location.origin}/api/webhooks/team/${encodeURIComponent(activeTeamId)}/members/${encodeURIComponent(activeMemberId || "")}/workflows/${encodeURIComponent(wfId)}`;
  if (bodyEl) {
    const wf = (state.workflows || []).find((w) => w.id === wfId);
    const keys = detectWorkflowInputKeys(wf);
    const sample = keys.length
      ? Object.fromEntries(keys.map((k) => [k, k === "ticket_id" ? "27460501123" : "sample"]))
      : {};
    bodyEl.value = JSON.stringify(sample, null, 2);
  }
  renderMemberSdkSnippet();
}


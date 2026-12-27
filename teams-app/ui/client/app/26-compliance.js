// 26-compliance.js — Super Admin compliance readiness (SOC 2 + HIPAA): core helpers, wizard/readiness rendering, record form actions, and DOM bindings.
// State and label maps live in 01-core.js so early route bootstrap can call loadComplianceReadiness() before this part runs.

function complianceApiBase(framework = complianceState.framework) {
  return `/api/${framework === "hipaa" ? "hipaa" : "soc2"}`;
}

function complianceArtifactSummary(artifacts) {
  const parts = [];
  if (artifacts.policies !== null && artifacts.policies !== undefined) {
    parts.push(`${artifacts.policies} policies`);
  }
  if (artifacts.controls !== null && artifacts.controls !== undefined) {
    parts.push(`${artifacts.controls} controls`);
  }
  if (artifacts.criteria !== null && artifacts.criteria !== undefined) {
    parts.push(`${artifacts.criteria} criteria`);
  }
  if (
    artifacts.policies_approved !== null &&
    artifacts.policies_pending !== null &&
    artifacts.policies_approved !== undefined &&
    artifacts.policies_pending !== undefined
  ) {
    const total = artifacts.policies_approved + artifacts.policies_pending;
    parts.push(`${artifacts.policies_approved}/${total} policies approved`);
  }
  return parts.join(" · ");
}

function renderComplianceTask(step, records) {
  const status = COMPLIANCE_STATUS_LABELS[step.status] ? step.status : "todo";
  const label = COMPLIANCE_STATUS_LABELS[status];
  const meta = [step.control, step.owner, step.evidence].filter(Boolean).join(" · ");
  if (status === "done") {
    return `
      <div class="compliance-task compliance-task-done compliance-task-ready">
        <button type="button" class="compliance-task-ready-trigger" data-compliance-step-details="${escapeHtml(step.id)}" aria-label="View details: ${escapeHtml(step.title)}">
          <div class="compliance-task-head">
            <div class="compliance-task-title">
              <span class="compliance-task-dot" aria-hidden="true"></span>
              <strong>${escapeHtml(step.title)}</strong>
            </div>
            <span class="compliance-task-ready-side">
              <span class="compliance-badge compliance-badge-done">${escapeHtml(label)}</span>
              <span class="compliance-task-chevron" aria-hidden="true">›</span>
            </span>
          </div>
        </button>
      </div>`;
  }
  return `
    <div class="compliance-task compliance-task-${status}">
      <div class="compliance-task-head">
        <div class="compliance-task-title">
          <span class="compliance-task-dot" aria-hidden="true"></span>
          <strong>${escapeHtml(step.title)}</strong>
        </div>
        <span class="compliance-badge compliance-badge-${status}">${escapeHtml(label)}</span>
      </div>
      <p class="compliance-task-desc">${escapeHtml(step.description || "")}</p>
      <p class="compliance-task-how"><span>How to complete</span>${escapeHtml(step.how || "")}</p>
      ${renderComplianceTaskAction(step, records)}
      <div class="compliance-task-meta">${escapeHtml(meta)}</div>
    </div>`;
}

function compliancePanelOpenAttr() {
  // Wizard steps show the form for the current action immediately; users can collapse it if needed.
  return " open";
}

function renderComplianceTaskAction(step, records, data) {
  if (!step.action || !records) return "";
  if (step.action === "policies") return renderCompliancePolicyPanel(step, records);
  if (step.action === "roles") return renderComplianceRolePanel(step, records);
  if (step.action === "risk") return renderComplianceRiskPanel(step, records);
  if (step.action === "privacy-notice") return renderCompliancePrivacyPanel(step, records);
  if (step.action === "subprocessors") return renderComplianceSubprocessorPanel(step, records);
  if (step.action === "baas") return renderComplianceBaaPanel(step, records);
  if (step.action === "settings-mfa") return renderComplianceInlineSettingsForm("mfa", data && data.settings);
  if (step.action === "settings-alerts") return renderComplianceInlineSettingsForm("alerts", data && data.settings);
  if (step.action === "settings-backups") return renderComplianceInlineSettingsForm("backups", data && data.settings);
  if (step.action === "task" || step.action === "restore-drill") {
    return renderComplianceTaskRecordPanel(step);
  }
  return "";
}

function complianceSettingsSummary(settings) {
  const adminsTotal = Math.max(0, Number(settings.admins_total) || 0);
  const adminsEnrolled = Math.max(0, Number(settings.admins_with_second_factor) || 0);
  const adminsMissing = Math.max(0, adminsTotal - adminsEnrolled);
  const backupCount = Math.max(0, Number(settings.backup_count) || 0);
  const backupLastAt = settings.backup_last_archive_at
    ? new Date(settings.backup_last_archive_at)
    : null;
  const backupLastLabel =
    backupLastAt && !Number.isNaN(backupLastAt.getTime())
      ? backupLastAt.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
      : "";
  const backupDirValue =
    String(settings.backup_directory || "").trim() ||
    String(settings.backup_default_directory || "").trim();
  const severity = String(settings.security_alert_min_severity || "high");
  const severityOptions = ["info", "medium", "high", "critical"]
    .map(
      (level) =>
        `<option value="${level}"${level === severity ? " selected" : ""}>${level}</option>`,
    )
    .join("");
  const mfaReady = Boolean(settings.admin_mfa_required && adminsTotal > 0 && adminsMissing === 0);
  const alertConfigured = Boolean(String(settings.security_alert_webhook || "").trim());
  const backupReady = Boolean(settings.backup_enabled && backupCount > 0);
  const savedLabel = settings.stored
    ? `Saved ${
        settings.updated_at
          ? new Date(settings.updated_at).toLocaleString(undefined, {
              dateStyle: "medium",
              timeStyle: "short",
            })
          : ""
      } · stored encrypted at rest`
    : "Using environment defaults — save to override them for this deployment";
  return {
    adminsTotal,
    adminsEnrolled,
    adminsMissing,
    backupCount,
    backupLastLabel,
    backupDirValue,
    severityOptions,
    mfaReady,
    alertConfigured,
    backupReady,
    savedLabel,
  };
}

function renderComplianceMfaWarning(adminsMissing) {
  return `
    ${adminsMissing} active admin${adminsMissing === 1 ? "" : "s"} still ${
      adminsMissing === 1 ? "needs" : "need"
    } TOTP or a passkey.
    While enforcement is on they will be blocked from password sign-in until enrolled
    (set TEAMS_MFA_ENROLLMENT_BREAK_GLASS=1 for one enrollment login).`;
}

function renderComplianceWizardStep(entry, records, data) {
  const { section, step } = entry;
  const status = COMPLIANCE_STATUS_LABELS[step.status] ? step.status : "todo";
  const label = COMPLIANCE_STATUS_LABELS[status];
  const meta = [
    step.control ? `Control ${step.control}` : "",
    step.owner ? `Owner: ${step.owner}` : "",
    step.evidence ? `Evidence: ${step.evidence}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  if (status === "done") {
    return `<article class="compliance-wizard-card compliance-wizard-card-done" data-compliance-wizard-step="${escapeHtml(step.id)}">
      <div class="compliance-wizard-card-head">
        <div class="compliance-wizard-card-meta">
          <span class="compliance-badge compliance-badge-done">${escapeHtml(label)}</span>
          <span class="meta">${escapeHtml(section.title)}</span>
        </div>
        <h3>${escapeHtml(step.title)}</h3>
        <p class="compliance-wizard-step-desc">${escapeHtml(step.description || "")}</p>
      </div>
      <div class="compliance-wizard-ready-box">
        <span class="compliance-task-dot" aria-hidden="true"></span>
        <div>
          <strong>This step is complete.</strong>
          <p class="meta">Nothing to do here. Continue to the next step, or open the details to review or update what was recorded.</p>
        </div>
      </div>
      <div class="compliance-wizard-ready-actions">
        <button type="button" class="ghost compact-btn" data-compliance-step-details="${escapeHtml(step.id)}">View details</button>
      </div>
    </article>`;
  }
  const actionHtml = renderComplianceTaskAction(step, records, data);
  const helpBody = `
    ${step.how ? `<p class="compliance-task-how"><span>How to complete</span>${escapeHtml(step.how)}</p>` : ""}
    ${meta ? `<div class="compliance-task-meta">${escapeHtml(meta)}</div>` : ""}`;
  return `<article class="compliance-wizard-card compliance-wizard-card-${status}" data-compliance-wizard-step="${escapeHtml(step.id)}">
    <div class="compliance-wizard-card-head">
      <div class="compliance-wizard-card-meta">
        <span class="compliance-badge compliance-badge-${status}">${escapeHtml(label)}</span>
        <span class="meta">${escapeHtml(section.title)}</span>
      </div>
      <h3>${escapeHtml(step.title)}</h3>
      <p class="compliance-wizard-step-desc">${escapeHtml(step.description || "")}</p>
    </div>
    ${actionHtml ? `<div class="compliance-wizard-action">${actionHtml}</div>` : ""}
    ${
      actionHtml
        ? `<details class="compliance-wizard-help">
            <summary>Need help or technical details?</summary>
            <div class="compliance-wizard-help-body">${helpBody}</div>
          </details>`
        : `<div class="compliance-wizard-help-visible">${helpBody}</div>`
    }
  </article>`;
}

function renderComplianceReadiness(data) {
  const root = document.getElementById("compliance-content");
  if (!root) return;
  const framework = data && data.framework === "hipaa" ? "hipaa" : "soc2";
  const labelText = (data && data.label) || complianceFrameworkLabel(framework);
  if (!data || !Array.isArray(data.sections)) {
    root.innerHTML = `<p class="empty">${escapeHtml(labelText)} readiness data is unavailable.</p>`;
    return;
  }
  complianceState.framework = framework;
  closeComplianceStepModal();
  const records = data.records || null;
  const progress = data.progress || { done: 0, in_progress: 0, todo: 0, total: 0, percent: 0 };
  const percent = Math.max(0, Math.min(100, Number(progress.percent) || 0));
  const entries = complianceWizardEntries(data);
  if (entries.length === 0) {
    root.innerHTML = `<p class="empty">No ${escapeHtml(labelText)} readiness steps are available.</p>`;
    return;
  }
  let currentIndex = entries.findIndex((entry) => entry.step.id === complianceState.wizardStepId);
  if (currentIndex === -1) {
    const firstOpen = entries.findIndex((entry) => entry.step.status !== "done");
    currentIndex = firstOpen >= 0 ? firstOpen : 0;
    complianceState.wizardStepId = entries[currentIndex].step.id;
  }
  const currentEntry = entries[currentIndex];
  const { section, step } = currentEntry;
  const total = entries.length;
  const currentDone = step.status === "done";
  const allDone = entries.every((entry) => entry.step.status === "done");
  const nextEntry = entries[currentIndex + 1] || null;
  const navHint =
    currentIndex === total - 1
      ? "You're on the last step. Review all steps to confirm nothing is left."
      : currentDone
        ? `Next up: ${nextEntry.step.title}`
        : "Complete the action above and save your changes, then continue when you're ready.";
  const artifactsLine = complianceArtifactSummary(data.artifacts || {});
  const recordsLabel = complianceRecordsLabel(records);
  const doneTotal = Number(progress.total) || total;

  root.innerHTML = `
    <section class="compliance-hero compliance-wizard-hero">
      <div class="compliance-hero-copy">
        <span class="compliance-eyebrow">Guided setup · not an audit opinion</span>
        <h3>${allDone ? `All ${escapeHtml(labelText)} readiness steps are complete` : `${escapeHtml(labelText)} readiness, one step at a time`}</h3>
        <p>${escapeHtml(data.summary || "")}</p>
        ${artifactsLine ? `<p class="compliance-artifacts">${escapeHtml(artifactsLine)}</p>` : ""}
      </div>
      <div class="compliance-progress-card">
        <div class="compliance-progress-head">
          <span>Overall readiness</span>
          <strong>${percent}%</strong>
        </div>
        <div class="compliance-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}" aria-label="${escapeHtml(labelText)} readiness progress">
          <span style="width:${percent}%"></span>
        </div>
        <div class="compliance-progress-legend">
          <span><b>${Number(progress.done) || 0}</b> of ${doneTotal} steps ready</span>
          <span><b>${Number(progress.todo) || 0}</b> to do</span>
        </div>
      </div>
    </section>

    <section class="compliance-wizard" aria-labelledby="compliance-wizard-heading">
      <div class="compliance-wizard-toolbar">
        <div class="compliance-wizard-position">
          <span class="compliance-wizard-step-count">Step ${currentIndex + 1} of ${total}</span>
          <h3 id="compliance-wizard-heading">${escapeHtml(section.title)}</h3>
          <p class="meta">${escapeHtml(section.summary || "")}</p>
        </div>
        <div class="compliance-wizard-toolbar-actions">
          <button type="button" class="ghost compact-btn" data-compliance-wizard-overview>All steps</button>
          <button type="button" class="ghost compact-btn" data-compliance-wizard-checks>Environment checks</button>
          <button type="button" class="ghost compact-btn" data-compliance-wizard-settings>Settings</button>
        </div>
      </div>
      ${renderComplianceWizardStep(currentEntry, records, data)}
      <div class="compliance-wizard-nav">
        <button type="button" class="ghost" data-compliance-wizard-prev ${currentIndex === 0 ? "disabled" : ""}>Back</button>
        <p class="compliance-wizard-nav-hint meta">${escapeHtml(navHint)}</p>
        <button type="button" class="primary" data-compliance-wizard-next>${currentIndex === total - 1 ? "Review all steps" : "Next step"}</button>
      </div>
    </section>

    ${recordsLabel ? `<p class="compliance-wizard-records meta">${escapeHtml(recordsLabel)}</p>` : ""}
    <p class="compliance-disclaimer">${escapeHtml(data.disclaimer || "")}</p>`;
  root.querySelectorAll("form[data-compliance-settings-form]").forEach((form) => syncComplianceSettingsFormState(form));
}

async function loadComplianceReadiness(force = false) {
  const root = document.getElementById("compliance-content");
  if (!root) return;
  const framework = complianceFrameworkForSection();
  const labelText = complianceFrameworkLabel(framework);
  if (complianceState.framework !== framework) {
    complianceState.framework = framework;
    complianceState.data = null;
    complianceState.wizardStepId = null;
    complianceState.loading = false;
    complianceOpenPanels.clear();
    closeCompliancePolicyModal();
    closeComplianceStepModal();
  }
  if (!force && complianceState.data) {
    renderComplianceReadiness(complianceState.data);
    return;
  }
  if (complianceState.loading) return;
  complianceState.loading = true;
  if (!complianceState.data) {
    root.innerHTML = `<p class="meta">Loading ${escapeHtml(labelText)} readiness…</p>`;
  }
  try {
    const data = await api(complianceApiBase(framework));
    if (complianceState.framework !== framework) return;
    complianceState.data = data;
    renderComplianceReadiness(data);
  } catch (err) {
    if (complianceState.framework !== framework) return;
    root.innerHTML = `<p class="empty">Could not load ${escapeHtml(labelText)} readiness${err && err.message ? `: ${escapeHtml(err.message)}` : "."}</p>`;
  } finally {
    if (complianceState.framework === framework) complianceState.loading = false;
  }
}

document.getElementById("compliance-refresh-btn")?.addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (button) button.disabled = true;
  try {
    await loadComplianceReadiness(true);
    toast(`${complianceFrameworkLabel(complianceState.framework)} readiness refreshed`);
  } finally {
    if (button) button.disabled = false;
  }
});

function complianceReadRowValue(row, field) {
  const input = row.querySelector(`[data-field="${field}"]`);
  return input ? String(input.value || "").trim() : "";
}

function complianceReadRowChecked(row, field) {
  const input = row.querySelector(`[data-field="${field}"]`);
  return Boolean(input && input.checked);
}

function buildComplianceRecordPatch(kind, form) {
  const patch = {};
  if (kind === "policies") {
    const policies = {};
    form.querySelectorAll("tr[data-policy-id]").forEach((row) => {
      policies[row.dataset.policyId] = {
        approved: complianceReadRowChecked(row, "approved"),
        approved_by: complianceReadRowValue(row, "approved_by"),
        approval_date: complianceReadRowValue(row, "approval_date"),
        record_link: complianceReadRowValue(row, "record_link"),
      };
    });
    patch.policy_approvals = policies;
    return patch;
  }
  if (kind === "roles") {
    const roles = {};
    form.querySelectorAll("tr[data-role-id]").forEach((row) => {
      roles[row.dataset.roleId] = {
        assigned_to: complianceReadRowValue(row, "assigned_to"),
        alternate: complianceReadRowValue(row, "alternate"),
        approved_by: complianceReadRowValue(row, "approved_by"),
      };
    });
    patch.role_assignments = roles;
    return patch;
  }
  if (kind === "risk") {
    patch.risk_acceptance = {
      accepted: complianceReadRowChecked(form, "accepted"),
      approved_by: complianceReadRowValue(form, "approved_by"),
      approval_date: complianceReadRowValue(form, "approval_date"),
      record_link: complianceReadRowValue(form, "record_link"),
      notes: complianceReadRowValue(form, "notes"),
    };
    return patch;
  }
  if (kind === "privacy-notice") {
    const checklist = {};
    form.querySelectorAll("[data-privacy-item]").forEach((input) => {
      checklist[input.dataset.privacyItem] = Boolean(input.checked);
    });
    patch.privacy_notice = {
      checklist,
      published: complianceReadRowChecked(form, "published"),
      published_at: complianceReadRowValue(form, "published_at"),
      published_url: complianceReadRowValue(form, "published_url"),
      reviewed_by: complianceReadRowValue(form, "reviewed_by"),
    };
    return patch;
  }
  if (kind === "subprocessors") {
    const subprocessors = {};
    form.querySelectorAll("tr[data-subprocessor-id]").forEach((row) => {
      subprocessors[row.dataset.subprocessorId] = {
        reviewed: complianceReadRowChecked(row, "reviewed"),
        reviewed_by: complianceReadRowValue(row, "reviewed_by"),
        review_date: complianceReadRowValue(row, "review_date"),
        evidence_link: complianceReadRowValue(row, "evidence_link"),
        notes: complianceReadRowValue(row, "notes"),
      };
    });
    patch.subprocessors = subprocessors;
    return patch;
  }
  if (kind === "baas") {
    const baas = {};
    form.querySelectorAll("tr[data-baa-id]").forEach((row) => {
      baas[row.dataset.baaId] = {
        executed: complianceReadRowChecked(row, "executed"),
        signatory: complianceReadRowValue(row, "signatory"),
        executed_date: complianceReadRowValue(row, "executed_date"),
        evidence_link: complianceReadRowValue(row, "evidence_link"),
        notes: complianceReadRowValue(row, "notes"),
      };
    });
    patch.baas = baas;
    return patch;
  }
  if (kind === "task") {
    const taskId = form.dataset.taskId;
    patch.tasks = {
      [taskId]: {
        status: complianceReadRowValue(form, "status") || "todo",
        completed_by: complianceReadRowValue(form, "completed_by"),
        completed_at: complianceReadRowValue(form, "completed_at"),
        evidence_link: complianceReadRowValue(form, "evidence_link"),
        notes: complianceReadRowValue(form, "notes"),
      },
    };
    return patch;
  }
  throw new Error("Unknown compliance record form.");
}

async function submitComplianceRecordForm(form) {
  let patch;
  try {
    patch = buildComplianceRecordPatch(form.dataset.complianceRecord, form);
  } catch (err) {
    toast(err && err.message ? err.message : "Could not read compliance record form", true);
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  const originalLabel = button ? button.textContent : "";
  if (button) {
    button.disabled = true;
    button.textContent = "Saving…";
  }
  try {
    const res = await api(`${complianceApiBase()}/records`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    complianceState.data = res;
    renderComplianceReadiness(res);
    toast("Compliance record saved");
  } catch (err) {
    toast(err && err.message ? err.message : "Could not save compliance record", true);
    if (button && button.isConnected) {
      button.disabled = false;
      button.textContent = originalLabel;
    }
  }
}

function applyComplianceBulkValues(kind, button) {
  const form = button.closest(".compliance-record-form");
  if (!form) return;
  const bulk = form.querySelector(".compliance-record-bulk");
  if (!bulk) return;
  const values = {};
  bulk.querySelectorAll("[data-bulk-field]").forEach((input) => {
    values[input.dataset.bulkField] = String(input.value || "").trim();
  });
  const rowSelector = kind === "policies" ? "tr[data-policy-id]" : "tr[data-subprocessor-id]";
  const checkField = kind === "policies" ? "approved" : "reviewed";
  form.querySelectorAll(`tbody ${rowSelector}`).forEach((row) => {
    Object.entries(values).forEach(([field, value]) => {
      if (!value) return;
      const input = row.querySelector(`[data-field="${field}"]`);
      if (input) input.value = value;
    });
    const check = row.querySelector(`[data-field="${checkField}"]`);
    if (check) check.checked = true;
  });
}

const complianceContentEl = document.getElementById("compliance-content");

complianceContentEl?.addEventListener("change", (event) => {
  const form = event.target.closest?.("form[data-compliance-settings-form]");
  if (form) syncComplianceSettingsFormState(form);
});

complianceContentEl?.addEventListener("input", (event) => {
  const form = event.target.closest?.("form[data-compliance-settings-form]");
  if (form) syncComplianceSettingsFormState(form);
});

complianceContentEl?.addEventListener(
  "toggle",
  (event) => {
    const panel = event.target;
    if (!panel || !panel.matches?.("details[data-compliance-panel]")) return;
    const id = panel.dataset.compliancePanel;
    if (!id) return;
    if (panel.open) complianceOpenPanels.add(id);
    else complianceOpenPanels.delete(id);
  },
  true,
);

function buildComplianceSettingsPayload(form) {
  const payload = {};
  const mfaInput = form.querySelector('input[name="admin_mfa_required"]');
  if (mfaInput) payload.admin_mfa_required = Boolean(mfaInput.checked);
  const webhookInput = form.querySelector('input[name="security_alert_webhook"]');
  if (webhookInput) payload.security_alert_webhook = String(webhookInput.value || "").trim();
  const severityInput = form.querySelector('select[name="security_alert_min_severity"]');
  if (severityInput) payload.security_alert_min_severity = String(severityInput.value || "high");
  const backupEnabledInput = form.querySelector('input[name="backup_enabled"]');
  if (backupEnabledInput) payload.backup_enabled = Boolean(backupEnabledInput.checked);
  const backupDirInput = form.querySelector('input[name="backup_directory"]');
  if (backupDirInput) payload.backup_directory = String(backupDirInput.value || "").trim();
  const intervalInput = form.querySelector('input[name="backup_interval_hours"]');
  if (intervalInput) {
    const value = Number(String(intervalInput.value || "").trim());
    if (!Number.isFinite(value)) {
      toast("Enter a valid backup interval in hours.", true);
      return null;
    }
    payload.backup_interval_hours = value;
  }
  const keepInput = form.querySelector('input[name="backup_keep"]');
  if (keepInput) {
    const value = Number(String(keepInput.value || "").trim());
    if (!Number.isFinite(value)) {
      toast("Enter a valid number of backup archives to keep.", true);
      return null;
    }
    payload.backup_keep = value;
  }
  return payload;
}

complianceContentEl?.addEventListener("submit", async (event) => {
  const settingsForm = event.target.closest?.("form[data-compliance-settings-form]");
  if (settingsForm) {
    event.preventDefault();
    const current = (complianceState.data && complianceState.data.settings) || {};
    const missing = Math.max(0, Number(settingsForm.dataset.adminsMissing) || 0);
    const payload = buildComplianceSettingsPayload(settingsForm);
    if (!payload) return;
    if (payload.admin_mfa_required === true && !current.admin_mfa_required && missing > 0) {
      const proceed = window.confirm(
        `${missing} active admin${missing === 1 ? "" : "s"} do not have MFA or a passkey enrolled yet. ` +
          "If you turn on enforcement now they will be blocked from password sign-in until they enroll. " +
          "Continue?",
      );
      if (!proceed) return;
    }
    const saveBtn = settingsForm.querySelector("#compliance-settings-save-btn, [data-compliance-settings-save]");
    const saveLabel = saveBtn ? saveBtn.textContent : "Save settings";
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving…";
    }
    try {
      const res = await api(`${complianceApiBase()}/settings`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      complianceState.data = res;
      renderComplianceReadiness(res);
      toast("Compliance settings saved");
      const settings = res.settings || {};
      if (settings.backup_enabled && Number(settings.backup_count) === 0) {
        toast("Compliance settings saved — first encrypted backup will run shortly");
        setTimeout(() => {
          if (document.getElementById("admin-compliance-panel")?.classList.contains("hidden")) return;
          loadComplianceReadiness(true).catch(() => {});
        }, 3500);
      }
    } catch (err) {
      toast(err && err.message ? err.message : "Could not save compliance settings", true);
      if (saveBtn && saveBtn.isConnected) {
        saveBtn.disabled = false;
        saveBtn.textContent = saveLabel;
      }
    }
    return;
  }

  const recordForm = event.target.closest?.(".compliance-record-form");
  if (recordForm) {
    event.preventDefault();
    await submitComplianceRecordForm(recordForm);
  }
});

function complianceScrollToWizard() {
  document.getElementById("compliance-content")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function complianceWizardGoToStep(stepId) {
  if (!findComplianceStepEntry(stepId)) return;
  closeComplianceStepModal();
  complianceState.wizardStepId = stepId;
  renderComplianceReadiness(complianceState.data);
  complianceScrollToWizard();
}

function complianceWizardMove(delta) {
  const entries = complianceWizardEntries();
  const index = entries.findIndex((entry) => entry.step.id === complianceState.wizardStepId);
  const target = entries[index + delta];
  if (target) complianceWizardGoToStep(target.step.id);
}

complianceContentEl?.addEventListener("click", async (event) => {
  const checkCard = event.target.closest?.("[data-compliance-check-detail]");
  if (checkCard) {
    openComplianceCheckDetails(checkCard.dataset.complianceCheckDetail);
    return;
  }

  const wizardPrev = event.target.closest?.("[data-compliance-wizard-prev]");
  if (wizardPrev && !wizardPrev.disabled) {
    complianceWizardMove(-1);
    return;
  }

  const wizardNext = event.target.closest?.("[data-compliance-wizard-next]");
  if (wizardNext) {
    const entries = complianceWizardEntries();
    const index = entries.findIndex((entry) => entry.step.id === complianceState.wizardStepId);
    if (index >= 0 && index < entries.length - 1) {
      complianceWizardMove(1);
    } else {
      openComplianceWizardOverview();
    }
    return;
  }

  const wizardJump = event.target.closest?.("[data-compliance-wizard-jump]");
  if (wizardJump) {
    complianceWizardGoToStep(wizardJump.dataset.complianceWizardJump);
    return;
  }

  if (event.target.closest?.("[data-compliance-wizard-overview]")) {
    openComplianceWizardOverview();
    return;
  }

  if (event.target.closest?.("[data-compliance-wizard-checks]")) {
    openComplianceWizardChecks();
    return;
  }

  if (event.target.closest?.("[data-compliance-wizard-settings]")) {
    openComplianceWizardSettings();
    return;
  }

  const stepDetailsButton = event.target.closest?.("[data-compliance-step-details]");
  if (stepDetailsButton) {
    openComplianceStepDetailsModal(stepDetailsButton.dataset.complianceStepDetails);
    return;
  }

  const policyButton = event.target.closest?.("[data-compliance-policy]");
  if (policyButton) {
    await openCompliancePolicyModal(policyButton.dataset.compliancePolicy);
    return;
  }

  const bulkButton = event.target.closest?.("[data-compliance-bulk-apply]");
  if (bulkButton) {
    applyComplianceBulkValues(bulkButton.dataset.complianceBulkApply, bulkButton);
    return;
  }

  const drillButton = event.target.closest?.("[data-compliance-drill]");
  if (drillButton && !drillButton.disabled) {
    drillButton.disabled = true;
    drillButton.textContent = "Running drill…";
    try {
      const res = await api(`${complianceApiBase()}/backups/drill`, { method: "POST" });
      complianceState.data = res;
      renderComplianceReadiness(res);
      const fileCount = res.drill && typeof res.drill.file_count === "number" ? res.drill.file_count : 0;
      toast(`Restore drill passed: restored ${fileCount} file${fileCount === 1 ? "" : "s"}`);
    } catch (err) {
      toast(err && err.message ? err.message : "Restore drill failed", true);
      if (drillButton.isConnected) {
        drillButton.disabled = false;
        drillButton.textContent = "Run restore drill now";
      }
    }
    return;
  }

  const button = event.target.closest?.("#compliance-backup-now-btn, [data-compliance-backup-now]");
  if (!button || button.disabled) return;
  button.disabled = true;
  button.textContent = "Backing up…";
  try {
    const res = await api(`${complianceApiBase()}/backups/run`, { method: "POST" });
    complianceState.data = res;
    renderComplianceReadiness(res);
    const name = res.backup && res.backup.file_name ? res.backup.file_name : "encrypted backup";
    toast(`Backup created: ${name}`);
  } catch (err) {
    button.disabled = false;
    button.textContent = "Back up now";
    toast(err && err.message ? err.message : "Encrypted backup failed", true);
  }
});

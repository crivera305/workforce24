// 26-soc2.js — Super Admin SOC 2 readiness checklist (live checks + UI-managed actions).
// State and label maps live in 01-core.js so early route bootstrap can call loadSoc2Readiness() before this part runs.

function soc2ArtifactSummary(artifacts) {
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

function renderSoc2Task(step, records) {
  const status = SOC2_STATUS_LABELS[step.status] ? step.status : "todo";
  const label = SOC2_STATUS_LABELS[status];
  const meta = [step.control, step.owner, step.evidence].filter(Boolean).join(" · ");
  if (status === "done") {
    return `
      <div class="soc2-task soc2-task-done soc2-task-ready">
        <button type="button" class="soc2-task-ready-trigger" data-soc2-step-details="${escapeHtml(step.id)}" aria-label="View details: ${escapeHtml(step.title)}">
          <div class="soc2-task-head">
            <div class="soc2-task-title">
              <span class="soc2-task-dot" aria-hidden="true"></span>
              <strong>${escapeHtml(step.title)}</strong>
            </div>
            <span class="soc2-task-ready-side">
              <span class="soc2-badge soc2-badge-done">${escapeHtml(label)}</span>
              <span class="soc2-task-chevron" aria-hidden="true">›</span>
            </span>
          </div>
        </button>
      </div>`;
  }
  return `
    <div class="soc2-task soc2-task-${status}">
      <div class="soc2-task-head">
        <div class="soc2-task-title">
          <span class="soc2-task-dot" aria-hidden="true"></span>
          <strong>${escapeHtml(step.title)}</strong>
        </div>
        <span class="soc2-badge soc2-badge-${status}">${escapeHtml(label)}</span>
      </div>
      <p class="soc2-task-desc">${escapeHtml(step.description || "")}</p>
      <p class="soc2-task-how"><span>How to complete</span>${escapeHtml(step.how || "")}</p>
      ${renderSoc2TaskAction(step, records)}
      <div class="soc2-task-meta">${escapeHtml(meta)}</div>
    </div>`;
}

function soc2PanelOpenAttr() {
  // Wizard steps show the form for the current action immediately; users can collapse it if needed.
  return " open";
}

function renderSoc2TaskAction(step, records, data) {
  if (!step.action || !records) return "";
  if (step.action === "policies") return renderSoc2PolicyPanel(step, records);
  if (step.action === "roles") return renderSoc2RolePanel(step, records);
  if (step.action === "risk") return renderSoc2RiskPanel(step, records);
  if (step.action === "privacy-notice") return renderSoc2PrivacyPanel(step, records);
  if (step.action === "subprocessors") return renderSoc2SubprocessorPanel(step, records);
  if (step.action === "settings-mfa") return renderSoc2InlineSettingsForm("mfa", data && data.settings);
  if (step.action === "settings-alerts") return renderSoc2InlineSettingsForm("alerts", data && data.settings);
  if (step.action === "settings-backups") return renderSoc2InlineSettingsForm("backups", data && data.settings);
  if (step.action === "task" || step.action === "restore-drill") {
    return renderSoc2TaskRecordPanel(step);
  }
  return "";
}

function soc2SettingsSummary(settings) {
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

function renderSoc2MfaWarning(adminsMissing) {
  return `
    ${adminsMissing} active admin${adminsMissing === 1 ? "" : "s"} still ${
      adminsMissing === 1 ? "needs" : "need"
    } TOTP or a passkey.
    While enforcement is on they will be blocked from password sign-in until enrolled
    (set TEAMS_MFA_ENROLLMENT_BREAK_GLASS=1 for one enrollment login).`;
}

function renderSoc2InlineSettingsForm(kind, settings) {
  if (!settings) return "";
  const summary = soc2SettingsSummary(settings);
  if (kind === "mfa") {
    const warningHidden = !(settings.admin_mfa_required && summary.adminsMissing > 0);
    return `<form class="soc2-record-form soc2-settings-form soc2-wizard-settings-form" data-soc2-settings-form="mfa" data-admins-missing="${summary.adminsMissing}">
      <label class="check soc2-check-field">
        <input type="checkbox" name="admin_mfa_required" ${settings.admin_mfa_required ? "checked" : ""} />
        <span>Require MFA for administrators</span>
      </label>
      <p class="soc2-setting-note">Require TOTP or a passkey before administrators can sign in with a password. ${summary.adminsEnrolled} of ${summary.adminsTotal} active admin${
        summary.adminsTotal === 1 ? "" : "s"
      } ${summary.adminsTotal === 1 ? "has" : "have"} TOTP or a passkey enrolled.</p>
      <p class="soc2-warning${warningHidden ? " hidden" : ""}" data-soc2-mfa-warning>${renderSoc2MfaWarning(summary.adminsMissing)}</p>
      <div class="soc2-record-actions">
        <button type="submit" class="primary compact-btn" data-soc2-settings-save>Save MFA settings</button>
        <span class="meta">Changes apply immediately without restarting the server.</span>
      </div>
    </form>`;
  }
  if (kind === "alerts") {
    return `<form class="soc2-record-form soc2-settings-form soc2-wizard-settings-form" data-soc2-settings-form="alerts">
      <label class="soc2-field">
        <span>Alert webhook URL</span>
        <input type="url" name="security_alert_webhook" value="${escapeHtml(
          settings.security_alert_webhook || "",
        )}" placeholder="https://hooks.example.com/services/…" autocomplete="off" spellcheck="false" />
      </label>
      <label class="soc2-field">
        <span>Minimum severity</span>
        <select name="security_alert_min_severity">${summary.severityOptions}</select>
      </label>
      <p class="soc2-setting-note">High-severity security events will be POSTed to this webhook so your on-call team is notified. Ask your monitoring or chat-ops tool for an incoming webhook URL.</p>
      <div class="soc2-record-actions">
        <button type="submit" class="primary compact-btn" data-soc2-settings-save>Save alert routing</button>
        <span class="meta">Changes apply immediately without restarting the server.</span>
      </div>
    </form>`;
  }
  if (kind === "backups") {
    const backupDisabled = settings.backup_enabled && summary.backupDirValue ? "" : "disabled";
    return `<form class="soc2-record-form soc2-settings-form soc2-wizard-settings-form" data-soc2-settings-form="backups">
      <label class="check soc2-check-field">
        <input type="checkbox" name="backup_enabled" ${settings.backup_enabled ? "checked" : ""} />
        <span>Enable scheduled encrypted backups</span>
      </label>
      <label class="soc2-field">
        <span>Backup directory</span>
        <input type="text" name="backup_directory" value="${escapeHtml(
          summary.backupDirValue,
        )}" placeholder="${escapeHtml(
          settings.backup_default_directory || "/state/backups",
        )}" spellcheck="false" />
      </label>
      <div class="soc2-field-row">
        <label class="soc2-field">
          <span>Interval (hours)</span>
          <input type="number" name="backup_interval_hours" min="0.1" max="168" step="any" value="${escapeHtml(
            String(settings.backup_interval_hours ?? 24),
          )}" />
        </label>
        <label class="soc2-field">
          <span>Archives to keep</span>
          <input type="number" name="backup_keep" min="0" max="365" step="1" value="${escapeHtml(
            String(settings.backup_keep ?? 14),
          )}" />
        </label>
      </div>
      <div class="soc2-setting-status">
        <span class="meta">${summary.backupCount} encrypted backup archive${
          summary.backupCount === 1 ? "" : "s"
        }${summary.backupLastLabel ? ` · latest ${escapeHtml(summary.backupLastLabel)}` : ""}</span>
        <button type="button" class="ghost compact-btn" data-soc2-backup-now ${backupDisabled}>Back up now</button>
      </div>
      <div class="soc2-record-actions">
        <button type="submit" class="primary compact-btn" data-soc2-settings-save>Save backup settings</button>
        <span class="meta">Changes apply immediately. The first backup runs automatically once enabled.</span>
      </div>
    </form>`;
  }
  return "";
}

function renderSoc2PolicyPanel(step, records) {
  const policies = Array.isArray(records.policies) ? records.policies : [];
  if (policies.length === 0) {
    return `<details class="soc2-record-panel" data-soc2-panel="${escapeHtml(step.id)}"${soc2PanelOpenAttr(step.id)}>
      <summary>Manage policy approvals</summary>
      <p class="meta">No policies were found under <code>compliance/policies</code>.</p>
    </details>`;
  }
  const rows = policies
    .map(
      (policy) => `
      <tr data-policy-id="${escapeHtml(policy.id)}">
        <td>
          <button type="button" class="soc2-policy-link" data-soc2-policy="${escapeHtml(policy.id)}" title="View policy" aria-label="View policy: ${escapeHtml(policy.title)}">
            <strong>${escapeHtml(policy.title)}</strong>
          </button>
          <span class="soc2-cell-meta">${escapeHtml(
            [policy.version ? `v${policy.version}` : "", policy.owner].filter(Boolean).join(" · "),
          )}</span>
        </td>
        <td class="soc2-col-check">
          <label class="check" title="Approved">
            <input type="checkbox" data-field="approved" ${policy.approved ? "checked" : ""} aria-label="Approved" />
          </label>
        </td>
        <td><input type="text" data-field="approved_by" value="${escapeHtml(policy.approved_by || "")}" placeholder="Name / title" autocomplete="off" /></td>
        <td><input type="date" data-field="approval_date" value="${escapeHtml(policy.approval_date || "")}" /></td>
        <td><input type="text" data-field="record_link" value="${escapeHtml(policy.record_link || "")}" placeholder="https://… or signed record reference" autocomplete="off" /></td>
      </tr>`,
    )
    .join("");
  return `<details class="soc2-record-panel" data-soc2-panel="${escapeHtml(step.id)}"${soc2PanelOpenAttr(step.id)}>
    <summary>Manage policy approvals</summary>
    <form class="soc2-record-form" data-soc2-record="policies">
      <div class="soc2-record-bulk" data-bulk-kind="policies">
        <span class="soc2-record-bulk-label">Apply to all policies</span>
        <input type="text" data-bulk-field="approved_by" placeholder="Approved by" autocomplete="off" />
        <input type="date" data-bulk-field="approval_date" />
        <input type="text" data-bulk-field="record_link" placeholder="Record link" autocomplete="off" />
        <button type="button" class="ghost compact-btn" data-soc2-bulk-apply="policies">Fill all</button>
      </div>
      <div class="soc2-record-table-wrap">
        <table class="soc2-record-table">
          <thead>
            <tr>
              <th>Policy</th>
              <th>Approved</th>
              <th>Approved by</th>
              <th>Approval date</th>
              <th>Record link</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="soc2-record-actions">
        <button type="submit" class="primary compact-btn">Save approvals</button>
        <span class="meta">Stored encrypted at rest and used as governance evidence on this page.</span>
      </div>
    </form>
  </details>`;
}

function renderSoc2RolePanel(step, records) {
  const roles = Array.isArray(records.roles) ? records.roles : [];
  if (roles.length === 0) {
    return `<details class="soc2-record-panel" data-soc2-panel="${escapeHtml(step.id)}"${soc2PanelOpenAttr(step.id)}>
      <summary>Manage role assignments</summary>
      <p class="meta">No security role table was found in <code>compliance/roles-and-responsibilities.md</code>.</p>
    </details>`;
  }
  const rows = roles
    .map(
      (role) => `
      <tr data-role-id="${escapeHtml(role.id)}">
        <td>
          <strong>${escapeHtml(role.role)}</strong>
          <span class="soc2-cell-meta">${escapeHtml(role.accountability || "")}</span>
        </td>
        <td><input type="text" data-field="assigned_to" value="${escapeHtml(role.assigned_to || "")}" placeholder="Named owner" autocomplete="off" /></td>
        <td><input type="text" data-field="alternate" value="${escapeHtml(role.alternate || "")}" placeholder="Alternate" autocomplete="off" /></td>
        <td><input type="text" data-field="approved_by" value="${escapeHtml(role.approved_by || "")}" placeholder="Approved by" autocomplete="off" /></td>
      </tr>`,
    )
    .join("");
  return `<details class="soc2-record-panel" data-soc2-panel="${escapeHtml(step.id)}"${soc2PanelOpenAttr(step.id)}>
    <summary>Manage role assignments</summary>
    <form class="soc2-record-form" data-soc2-record="roles">
      <div class="soc2-record-table-wrap">
        <table class="soc2-record-table">
          <thead>
            <tr>
              <th>Role</th>
              <th>Assigned to</th>
              <th>Alternate</th>
              <th>Approved by</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="soc2-record-actions">
        <button type="submit" class="primary compact-btn">Save role assignments</button>
        <span class="meta">Every security role needs a named owner; changes apply immediately.</span>
      </div>
    </form>
  </details>`;
}

function renderSoc2RiskPanel(step, records) {
  const risk = records.risk_acceptance || {};
  return `<details class="soc2-record-panel" data-soc2-panel="${escapeHtml(step.id)}"${soc2PanelOpenAttr(step.id)}>
    <summary>Record management acceptance</summary>
    <form class="soc2-record-form" data-soc2-record="risk">
      <label class="check soc2-check-field">
        <input type="checkbox" data-field="accepted" ${risk.accepted ? "checked" : ""} />
        <span>Management accepts the risk register and High/Critical residual risks</span>
      </label>
      <div class="soc2-field-row">
        <label class="soc2-field">
          <span>Accepted by</span>
          <input type="text" data-field="approved_by" value="${escapeHtml(risk.approved_by || "")}" placeholder="Name / title" autocomplete="off" />
        </label>
        <label class="soc2-field">
          <span>Acceptance date</span>
          <input type="date" data-field="approval_date" value="${escapeHtml(risk.approval_date || "")}" />
        </label>
      </div>
      <label class="soc2-field">
        <span>Record link</span>
        <input type="text" data-field="record_link" value="${escapeHtml(risk.record_link || "")}" placeholder="https://… or signed record reference" autocomplete="off" />
      </label>
      <label class="soc2-field">
        <span>Notes / conditions</span>
        <textarea rows="2" data-field="notes">${escapeHtml(risk.notes || "")}</textarea>
      </label>
      <div class="soc2-record-actions">
        <button type="submit" class="primary compact-btn">Save risk acceptance</button>
        <span class="meta">Stored encrypted at rest and updates the governance checklist immediately.</span>
      </div>
    </form>
  </details>`;
}

function renderSoc2PrivacyPanel(step, records) {
  const notice = records.privacy_notice || {};
  const items = Array.isArray(notice.checklist) ? notice.checklist : [];
  const checklistHtml = items.length
    ? items
        .map(
          (item) => `<label class="check soc2-check-field">
            <input type="checkbox" data-privacy-item="${escapeHtml(item.id)}" ${item.checked ? "checked" : ""} />
            <span>${escapeHtml(item.label)}</span>
          </label>`,
        )
        .join("")
    : `<p class="meta">No checklist items were found in <code>compliance/privacy-notice.md</code>.</p>`;
  return `<details class="soc2-record-panel" data-soc2-panel="${escapeHtml(step.id)}"${soc2PanelOpenAttr(step.id)}>
    <summary>Manage privacy notice checklist</summary>
    <form class="soc2-record-form" data-soc2-record="privacy-notice">
      <div class="soc2-record-checklist">${checklistHtml}</div>
      <label class="check soc2-check-field">
        <input type="checkbox" data-field="published" ${notice.published ? "checked" : ""} />
        <span>Published on the website and linked in the portal</span>
      </label>
      <div class="soc2-field-row">
        <label class="soc2-field">
          <span>Published date</span>
          <input type="date" data-field="published_at" value="${escapeHtml(notice.published_at || "")}" />
        </label>
        <label class="soc2-field">
          <span>Published URL</span>
          <input type="text" data-field="published_url" value="${escapeHtml(notice.published_url || "")}" placeholder="https://…" autocomplete="off" />
        </label>
        <label class="soc2-field">
          <span>Reviewed by</span>
          <input type="text" data-field="reviewed_by" value="${escapeHtml(notice.reviewed_by || "")}" placeholder="Name / legal reviewer" autocomplete="off" />
        </label>
      </div>
      <div class="soc2-record-actions">
        <button type="submit" class="primary compact-btn">Save privacy notice record</button>
        <span class="meta">Tracks checklist progress and publication without editing repository files.</span>
      </div>
    </form>
  </details>`;
}

function closeSoc2PolicyModal() {
  if (soc2PolicyModalKeyHandler) {
    window.removeEventListener("keydown", soc2PolicyModalKeyHandler);
    soc2PolicyModalKeyHandler = null;
  }
  document.getElementById("soc2-policy-backdrop")?.remove();
}

function closeSoc2StepModal() {
  if (soc2StepModalKeyHandler) {
    window.removeEventListener("keydown", soc2StepModalKeyHandler);
    soc2StepModalKeyHandler = null;
  }
  document.getElementById("soc2-wizard-modal-backdrop")?.remove();
}

function soc2WizardEntries(data = soc2State.data) {
  const entries = [];
  const sections = (data && data.sections) || [];
  for (const section of sections) {
    for (const step of section.steps || []) {
      if (step) entries.push({ section, step });
    }
  }
  return entries;
}

function findSoc2StepEntry(stepId, data = soc2State.data) {
  return soc2WizardEntries(data).find((entry) => entry.step.id === stepId) || null;
}

function findSoc2Step(stepId) {
  const entry = findSoc2StepEntry(stepId);
  return entry ? entry.step : null;
}

function showSoc2WizardModal({ title, bodyHtml, extraClass = "" }) {
  if (document.getElementById("soc2-policy-backdrop")) closeSoc2PolicyModal();
  closeSoc2StepModal();
  const backdrop = document.createElement("div");
  backdrop.id = "soc2-wizard-modal-backdrop";
  backdrop.className = "exec-modal-backdrop";
  backdrop.innerHTML = `
    <div class="exec-modal soc2-wizard-modal ${extraClass}" role="dialog" aria-modal="true" aria-labelledby="soc2-wizard-modal-title">
      <div class="exec-modal-head">
        <h2 id="soc2-wizard-modal-title">${escapeHtml(title || "")}</h2>
        <button type="button" class="ghost" data-soc2-wizard-modal-close>Close</button>
      </div>
      <div class="soc2-wizard-modal-body">${bodyHtml || ""}</div>
    </div>`;
  soc2StepModalKeyHandler = (event) => {
    if (event.key === "Escape" && !document.getElementById("soc2-policy-backdrop")) {
      closeSoc2StepModal();
    }
  };
  window.addEventListener("keydown", soc2StepModalKeyHandler);
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop || event.target.closest?.("[data-soc2-wizard-modal-close]")) {
      closeSoc2StepModal();
    }
  });
  const host = document.getElementById("soc2-content") || document.body;
  host.appendChild(backdrop);
  backdrop.querySelector("[data-soc2-wizard-modal-close]")?.focus();
  return backdrop;
}

function renderSoc2StepModalContent(step, records, data) {
  const status = SOC2_STATUS_LABELS[step.status] ? step.status : "todo";
  const label = SOC2_STATUS_LABELS[status];
  const meta = [step.control, step.owner, step.evidence].filter(Boolean).join(" · ");
  const actionHtml = renderSoc2TaskAction(step, records, data);
  return `
    <div class="soc2-step-modal-body">
      <div class="soc2-step-modal-status">
        <span class="soc2-badge soc2-badge-${status}">${escapeHtml(label)}</span>
        <span class="meta">${status === "done" ? "Recorded as complete." : "Complete the action below, then save."}</span>
      </div>
      <p class="soc2-step-modal-desc">${escapeHtml(step.description || "")}</p>
      ${step.how ? `<p class="soc2-task-how"><span>How to complete</span>${escapeHtml(step.how)}</p>` : ""}
      ${actionHtml ? `<div class="soc2-step-modal-section">${actionHtml}</div>` : ""}
      ${meta ? `<div class="soc2-task-meta">${escapeHtml(meta)}</div>` : ""}
    </div>`;
}

function openSoc2StepDetailsModal(stepId) {
  const entry = findSoc2StepEntry(stepId);
  if (!entry) return;
  const data = soc2State.data || null;
  const records = (data && data.records) || null;
  showSoc2WizardModal({
    title: entry.step.title,
    bodyHtml: renderSoc2StepModalContent(entry.step, records, data),
    extraClass: "soc2-step-modal",
  });
}

function openSoc2WizardOverview() {
  const data = soc2State.data;
  if (!data) return;
  let index = 0;
  const sectionsHtml = (data.sections || [])
    .map((section) => {
      const steps = Array.isArray(section.steps) ? section.steps : [];
      const doneCount = steps.filter((step) => step.status === "done").length;
      const rows = steps
        .map((step) => {
          index += 1;
          const status = SOC2_STATUS_LABELS[step.status] ? step.status : "todo";
          const label = SOC2_STATUS_LABELS[status];
          const current = step.id === soc2State.wizardStepId;
          const stepIndex = index;
          return `<button type="button" class="soc2-overview-step${current ? " soc2-overview-step-current" : ""}" data-soc2-wizard-jump="${escapeHtml(step.id)}">
            <span class="soc2-task-dot soc2-overview-dot-${status}" aria-hidden="true"></span>
            <span class="soc2-overview-step-copy">
              <strong>${escapeHtml(step.title)}</strong>
              <span class="meta">Step ${stepIndex} · ${escapeHtml(section.title)}</span>
            </span>
            <span class="soc2-badge soc2-badge-${status}">${escapeHtml(label)}</span>
          </button>`;
        })
        .join("");
      return `
        <div class="soc2-overview-section">
          <div class="soc2-overview-section-head">
            <h4>${escapeHtml(section.title)}</h4>
            <span class="meta">${doneCount}/${steps.length} ready</span>
          </div>
          <div class="soc2-overview-steps">${rows}</div>
        </div>`;
    })
    .join("");
  showSoc2WizardModal({
    title: "All steps",
    bodyHtml: `<p class="meta soc2-overview-intro">Pick any step to jump straight to it. Completed steps are marked Ready.</p><div class="soc2-overview">${sectionsHtml}</div>`,
    extraClass: "soc2-overview-modal",
  });
}

/* Live environment checks mapped to the wizard step that explains or resolves them. */
const SOC2_CHECK_STEP_MAP = {
  "team-isolation": "access-isolation",
  "admin-mfa": "access-mfa",
  "alert-routing": "ops-alerts",
  "encryption-at-rest": "privacy-encryption",
  "encrypted-backups": "ops-backup",
};

function findSoc2LiveCheck(checkId) {
  const checks = (soc2State.data && soc2State.data.live_checks) || [];
  return checks.find((check) => check && check.id === checkId) || null;
}

function openSoc2CheckDetails(checkId) {
  const check = findSoc2LiveCheck(checkId);
  if (!check) return;
  const stepId = SOC2_CHECK_STEP_MAP[check.id];
  if (stepId && findSoc2StepEntry(stepId)) {
    openSoc2StepDetailsModal(stepId);
    return;
  }
  showSoc2WizardModal({
    title: check.label,
    bodyHtml: `
      <div class="soc2-step-modal-body">
        <div class="soc2-step-modal-status">
          <span class="soc2-badge ${check.ok ? "soc2-badge-done" : "soc2-badge-todo"}">${check.ok ? "Ready" : "Action needed"}</span>
          <span class="meta">Live environment check</span>
        </div>
        <p class="soc2-step-modal-desc">${escapeHtml(check.detail || "")}</p>
        <p class="soc2-wizard-check-note meta">${
          check.ok
            ? "This control is automated and currently reporting ready. No action is needed right now."
            : "Resolve this check from the related compliance step or settings, then refresh the page."
        }</p>
      </div>`,
    extraClass: "soc2-step-modal",
  });
}

function renderSoc2LiveCheckCard(check) {
  const mappedStepId = SOC2_CHECK_STEP_MAP[check.id];
  const hasStep = Boolean(mappedStepId && findSoc2StepEntry(mappedStepId));
  const cta = hasStep
    ? check.ok
      ? "View details"
      : "Open step to resolve"
    : "View details";
  return `
    <button type="button" class="soc2-check soc2-check-button ${check.ok ? "soc2-check-ok" : "soc2-check-action"}" data-soc2-check-detail="${escapeHtml(check.id)}">
      <div class="soc2-check-head">
        <span class="soc2-check-dot" aria-hidden="true"></span>
        <strong>${escapeHtml(check.label)}</strong>
        <span class="soc2-badge ${check.ok ? "soc2-badge-done" : "soc2-badge-todo"}">${check.ok ? "Ready" : "Action needed"}</span>
      </div>
      <p class="meta">${escapeHtml(check.detail || "")}</p>
      <span class="soc2-check-cta">${cta} <span aria-hidden="true">›</span></span>
    </button>`;
}

function openSoc2WizardChecks() {
  const data = soc2State.data;
  if (!data) return;
  const checks = Array.isArray(data.live_checks) ? data.live_checks : [];
  const generated = data.generated_at ? new Date(data.generated_at) : null;
  const generatedLabel =
    generated && !Number.isNaN(generated.getTime())
      ? generated.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
      : "";
  const artifactsLine = soc2ArtifactSummary(data.artifacts || {});
  const checksHtml = checks.length
    ? checks.map(renderSoc2LiveCheckCard).join("")
    : `<p class="meta">No live checks available.</p>`;
  showSoc2WizardModal({
    title: "Environment checks",
    bodyHtml: `
      <p class="meta soc2-checks-intro">Read from this deployment${generatedLabel ? ` on ${escapeHtml(generatedLabel)}` : ""}${artifactsLine ? ` · ${escapeHtml(artifactsLine)}` : ""}. Select a check to see details or resolve it.</p>
      <div class="soc2-check-grid">${checksHtml}</div>`,
    extraClass: "soc2-checks-modal",
  });
}

function openSoc2WizardSettings() {
  const data = soc2State.data;
  if (!data || !data.settings) return;
  showSoc2WizardModal({
    title: "Compliance settings",
    bodyHtml: renderSoc2SettingsSection(data.settings, { heading: false }),
    extraClass: "soc2-settings-modal",
  });
  syncSoc2SettingsFormState(document.querySelector("#soc2-settings-form"));
}

function soc2PolicyRecordLinkHtml(value) {
  const link = String(value || "").trim();
  if (!link) return "";
  if (/^https?:\/\//i.test(link)) {
    return `<a href="${escapeHtml(link)}" target="_blank" rel="noopener">${escapeHtml(link)}</a>`;
  }
  return escapeHtml(link);
}

function soc2PolicyPreviewMarkdown(markdown) {
  // Relative repository links cannot be opened from the browser; keep the readable label.
  return String(markdown || "")
    .replace(/\[([^\]]+)\]\((?!https?:\/\/)[^)]+\)/g, "$1")
    .replace(/^\s{0,3}>\s?/gm, "");
}

function renderSoc2PolicyModalContent(policy, document) {
  const meta = [
    document.version ? `Version ${document.version}` : "",
    document.owner ? `Owner: ${document.owner}` : "",
    document.effective_date ? `Effective: ${document.effective_date}` : "",
    document.last_reviewed ? `Last reviewed: ${document.last_reviewed}` : "",
    document.next_review ? `Next review: ${document.next_review}` : "",
    document.review_cadence ? `Review cadence: ${document.review_cadence}` : "",
  ].filter(Boolean);
  const approved = Boolean(policy && policy.approved);
  const approvalParts = [];
  if (approved) {
    approvalParts.push(
      policy.approved_by ? `Approved by ${policy.approved_by}` : "Management approval recorded",
    );
    if (policy.approval_date) approvalParts.push(`on ${policy.approval_date}`);
  } else {
    approvalParts.push("No management approval recorded yet.");
  }
  const recordLink = policy && policy.record_link ? soc2PolicyRecordLinkHtml(policy.record_link) : "";
  const bodyHtml = renderMarkdown(soc2PolicyPreviewMarkdown(document.markdown || ""));
  return `
    <div class="exec-modal-head">
      <div>
        <h2 id="soc2-policy-modal-title">${escapeHtml(document.title || policy?.title || "Policy")}</h2>
        ${meta.length ? `<p class="meta">${escapeHtml(meta.join(" · "))}</p>` : ""}
      </div>
      <button type="button" class="ghost" data-soc2-policy-close>Close</button>
    </div>
    <div class="soc2-policy-modal-body">
      <div class="soc2-policy-approval">
        <span class="soc2-badge ${approved ? "soc2-badge-done" : "soc2-badge-todo"}">${
          approved ? "Approved" : "Action needed"
        }</span>
        <span class="meta">${escapeHtml(approvalParts.join(" "))}${recordLink ? ` · ${recordLink}` : ""}</span>
      </div>
      <div class="soc2-policy-content wf-inspector-markdown">${
        bodyHtml || `<p class="meta">This policy has no content.</p>`
      }</div>
      <p class="meta soc2-policy-source">Source: ${escapeHtml(
        document.source || `compliance/policies/${document.id || policy?.id || ""}.md`,
      )}</p>
    </div>`;
}

async function openSoc2PolicyModal(policyId) {
  const id = String(policyId || "").trim();
  if (!id) return;
  closeSoc2PolicyModal();
  const policy =
    ((soc2State.data && soc2State.data.records && soc2State.data.records.policies) || []).find(
      (item) => item.id === id,
    ) || null;
  const backdrop = document.createElement("div");
  backdrop.id = "soc2-policy-backdrop";
  backdrop.className = "exec-modal-backdrop";
  backdrop.innerHTML = `
    <div class="exec-modal soc2-policy-modal" role="dialog" aria-modal="true" aria-labelledby="soc2-policy-modal-title">
      <div class="exec-modal-head">
        <h2 id="soc2-policy-modal-title">${escapeHtml(policy?.title || "Policy")}</h2>
        <button type="button" class="ghost" data-soc2-policy-close>Close</button>
      </div>
      <p class="meta">Loading policy…</p>
    </div>`;
  soc2PolicyModalKeyHandler = (event) => {
    if (event.key === "Escape") closeSoc2PolicyModal();
  };
  window.addEventListener("keydown", soc2PolicyModalKeyHandler);
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop || event.target.closest?.("[data-soc2-policy-close]")) {
      closeSoc2PolicyModal();
    }
  });
  document.body.appendChild(backdrop);
  backdrop.querySelector("[data-soc2-policy-close]")?.focus();
  try {
    const res = await api(`/api/soc2/policies/${encodeURIComponent(id)}`);
    const modal = backdrop.querySelector(".soc2-policy-modal");
    if (!modal || !backdrop.isConnected) return;
    modal.innerHTML = renderSoc2PolicyModalContent(policy, res.policy || {});
    modal.querySelector("[data-soc2-policy-close]")?.focus();
  } catch (err) {
    const modal = backdrop.querySelector(".soc2-policy-modal");
    if (!modal || !backdrop.isConnected) return;
    modal.innerHTML = `
      <div class="exec-modal-head">
        <h2 id="soc2-policy-modal-title">${escapeHtml(policy?.title || "Policy")}</h2>
        <button type="button" class="ghost" data-soc2-policy-close>Close</button>
      </div>
      <p class="meta">Could not load this policy${err && err.message ? `: ${escapeHtml(err.message)}` : "."}</p>`;
    toast(err && err.message ? err.message : "Could not load policy", true);
  }
}

function renderSoc2SubprocessorPanel(step, records) {
  const vendors = Array.isArray(records.subprocessors) ? records.subprocessors : [];
  if (vendors.length === 0) {
    return `<details class="soc2-record-panel" data-soc2-panel="${escapeHtml(step.id)}"${soc2PanelOpenAttr(step.id)}>
      <summary>Manage vendor reviews</summary>
      <p class="meta">No vendor table was found in <code>compliance/subprocessor-register.md</code>.</p>
    </details>`;
  }
  const rows = vendors
    .map(
      (vendor) => `
      <tr data-subprocessor-id="${escapeHtml(vendor.id)}">
        <td>
          <strong>${escapeHtml(vendor.vendor)}</strong>
          <span class="soc2-cell-meta">${escapeHtml(
            [vendor.purpose, vendor.owner, vendor.criticality].filter(Boolean).join(" · "),
          )}</span>
        </td>
        <td class="soc2-cell-pending">${escapeHtml(
          vendor.pending_fields && vendor.pending_fields.length
            ? vendor.pending_fields.join(", ")
            : "None",
        )}</td>
        <td class="soc2-col-check">
          <label class="check" title="Reviewed">
            <input type="checkbox" data-field="reviewed" ${vendor.reviewed ? "checked" : ""} aria-label="Reviewed" />
          </label>
        </td>
        <td><input type="text" data-field="reviewed_by" value="${escapeHtml(vendor.reviewed_by || "")}" placeholder="Reviewer" autocomplete="off" /></td>
        <td><input type="date" data-field="review_date" value="${escapeHtml(vendor.review_date || "")}" /></td>
        <td><input type="text" data-field="evidence_link" value="${escapeHtml(vendor.evidence_link || "")}" placeholder="https://… or reference" autocomplete="off" /></td>
        <td><input type="text" data-field="notes" value="${escapeHtml(vendor.notes || "")}" placeholder="Outcome / notes" autocomplete="off" /></td>
      </tr>`,
    )
    .join("");
  return `<details class="soc2-record-panel" data-soc2-panel="${escapeHtml(step.id)}"${soc2PanelOpenAttr(step.id)}>
    <summary>Manage vendor reviews</summary>
    <form class="soc2-record-form" data-soc2-record="subprocessors">
      <div class="soc2-record-bulk" data-bulk-kind="subprocessors">
        <span class="soc2-record-bulk-label">Apply to all vendors</span>
        <input type="text" data-bulk-field="reviewed_by" placeholder="Reviewer" autocomplete="off" />
        <input type="date" data-bulk-field="review_date" />
        <input type="text" data-bulk-field="evidence_link" placeholder="Evidence link" autocomplete="off" />
        <button type="button" class="ghost compact-btn" data-soc2-bulk-apply="subprocessors">Fill all &amp; mark reviewed</button>
      </div>
      <div class="soc2-record-table-wrap">
        <table class="soc2-record-table soc2-record-table-wide">
          <thead>
            <tr>
              <th>Vendor</th>
              <th>Pending items</th>
              <th>Reviewed</th>
              <th>Reviewer</th>
              <th>Review date</th>
              <th>Evidence link</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="soc2-record-actions">
        <button type="submit" class="primary compact-btn">Save vendor reviews</button>
        <span class="meta">Reviewed vendors count as complete in the readiness checklist.</span>
      </div>
    </form>
  </details>`;
}

function renderSoc2TaskRecordPanel(step) {
  const record = step.record || {};
  const status = record.status || step.status || "todo";
  const options = [
    ["todo", "Not started"],
    ["in_progress", "In progress"],
    ["done", "Done"],
  ]
    .map(
      ([value, label]) =>
        `<option value="${value}"${value === status ? " selected" : ""}>${label}</option>`,
    )
    .join("");
  const isDrill = step.action === "restore-drill";
  const recordedLine =
    record.status === "done"
      ? `<p class="soc2-setting-note">Recorded done${
          record.completed_at ? ` on ${escapeHtml(record.completed_at)}` : ""
        }${record.completed_by ? ` by ${escapeHtml(record.completed_by)}` : ""}.</p>`
      : "";
  return `<details class="soc2-record-panel" data-soc2-panel="${escapeHtml(step.id)}"${soc2PanelOpenAttr(step.id)}>
    <summary>${isDrill ? "Run or record restore drill" : "Record completion"}</summary>
    <form class="soc2-record-form" data-soc2-record="task" data-task-id="${escapeHtml(step.id)}">
      ${isDrill
        ? `<div class="soc2-drill-row">
            <button type="button" class="ghost compact-btn" data-soc2-drill="${escapeHtml(step.id)}">Run restore drill now</button>
            <span class="meta">Restores the latest encrypted backup to a temporary directory, verifies SQLite integrity, and records the result below.</span>
          </div>`
        : ""}
      ${recordedLine}
      <div class="soc2-field-row">
        <label class="soc2-field">
          <span>Status</span>
          <select data-field="status">${options}</select>
        </label>
        <label class="soc2-field">
          <span>Completed by</span>
          <input type="text" data-field="completed_by" value="${escapeHtml(record.completed_by || "")}" placeholder="Name" autocomplete="off" />
        </label>
        <label class="soc2-field">
          <span>Completion date</span>
          <input type="date" data-field="completed_at" value="${escapeHtml(record.completed_at || "")}" />
        </label>
      </div>
      <label class="soc2-field">
        <span>Evidence link</span>
        <input type="text" data-field="evidence_link" value="${escapeHtml(record.evidence_link || "")}" placeholder="https://… or evidence reference" autocomplete="off" />
      </label>
      <label class="soc2-field">
        <span>Notes</span>
        <textarea rows="2" data-field="notes">${escapeHtml(record.notes || "")}</textarea>
      </label>
      <div class="soc2-record-actions">
        <button type="submit" class="primary compact-btn">Save record</button>
        <span class="meta">Progress is stored encrypted at rest and updates this checklist immediately.</span>
      </div>
    </form>
  </details>`;
}

function renderSoc2SettingsSection(settings, options = {}) {
  if (!settings) return "";
  const summary = soc2SettingsSummary(settings);
  const headHtml =
    options.heading === false
      ? ""
      : `<div class="soc2-block-head">
          <div>
            <h3 id="soc2-settings-title">Compliance settings</h3>
            <p class="meta">${escapeHtml(summary.savedLabel)}</p>
          </div>
        </div>`;

  return `
    <section class="soc2-block" aria-labelledby="soc2-settings-title">
      ${headHtml}
      <form id="soc2-settings-form" class="soc2-settings-form" data-soc2-settings-form="full" data-admins-missing="${summary.adminsMissing}">
        <article class="soc2-setting-card">
          <div class="soc2-setting-card-head">
            <div>
              <h4>Admin MFA enforcement</h4>
              <p class="meta">Require TOTP or a passkey before administrators can sign in with a password.</p>
            </div>
            <span class="soc2-badge ${summary.mfaReady ? "soc2-badge-done" : "soc2-badge-todo"}">${
              summary.mfaReady ? "Ready" : settings.admin_mfa_required ? "Enrollment needed" : "Action needed"
            }</span>
          </div>
          <label class="check soc2-check-field">
            <input type="checkbox" name="admin_mfa_required" ${settings.admin_mfa_required ? "checked" : ""} />
            <span>Require MFA for administrators</span>
          </label>
          <p class="soc2-setting-note">${summary.adminsEnrolled} of ${summary.adminsTotal} active admin${
            summary.adminsTotal === 1 ? "" : "s"
          } ${summary.adminsTotal === 1 ? "has" : "have"} TOTP or a passkey enrolled.</p>
          <p class="soc2-warning${settings.admin_mfa_required && summary.adminsMissing > 0 ? "" : " hidden"}" data-soc2-mfa-warning>${renderSoc2MfaWarning(summary.adminsMissing)}</p>
        </article>

        <article class="soc2-setting-card">
          <div class="soc2-setting-card-head">
            <div>
              <h4>Security alert routing</h4>
              <p class="meta">POST high-severity security events to an incident webhook for on-call routing.</p>
            </div>
            <span class="soc2-badge ${summary.alertConfigured ? "soc2-badge-done" : "soc2-badge-todo"}">${
              summary.alertConfigured ? "Configured" : "Action needed"
            }</span>
          </div>
          <label class="soc2-field">
            <span>Alert webhook URL</span>
            <input type="url" name="security_alert_webhook" value="${escapeHtml(
              settings.security_alert_webhook || "",
            )}" placeholder="https://hooks.example.com/services/…" autocomplete="off" spellcheck="false" />
          </label>
          <label class="soc2-field">
            <span>Minimum severity</span>
            <select name="security_alert_min_severity">${summary.severityOptions}</select>
          </label>
        </article>

        <article class="soc2-setting-card">
          <div class="soc2-setting-card-head">
            <div>
              <h4>Encrypted backups</h4>
              <p class="meta">Schedule encrypted state backups and keep a rolling archive window.</p>
            </div>
            <span class="soc2-badge ${summary.backupReady ? "soc2-badge-done" : "soc2-badge-todo"}">${
              summary.backupReady ? "Ready" : settings.backup_enabled ? "No archive yet" : "Action needed"
            }</span>
          </div>
          <label class="check soc2-check-field">
            <input type="checkbox" name="backup_enabled" ${settings.backup_enabled ? "checked" : ""} />
            <span>Enable scheduled encrypted backups</span>
          </label>
          <label class="soc2-field">
            <span>Backup directory</span>
            <input type="text" name="backup_directory" value="${escapeHtml(summary.backupDirValue)}" placeholder="${escapeHtml(
              settings.backup_default_directory || "/state/backups",
            )}" spellcheck="false" />
          </label>
          <div class="soc2-field-row">
            <label class="soc2-field">
              <span>Interval (hours)</span>
              <input type="number" name="backup_interval_hours" min="0.1" max="168" step="any" value="${escapeHtml(
                String(settings.backup_interval_hours ?? 24),
              )}" />
            </label>
            <label class="soc2-field">
              <span>Archives to keep</span>
              <input type="number" name="backup_keep" min="0" max="365" step="1" value="${escapeHtml(
                String(settings.backup_keep ?? 14),
              )}" />
            </label>
          </div>
          <div class="soc2-setting-status">
            <span class="meta">${summary.backupCount} encrypted backup archive${
              summary.backupCount === 1 ? "" : "s"
            }${summary.backupLastLabel ? ` · latest ${escapeHtml(summary.backupLastLabel)}` : ""}</span>
            <button type="button" class="ghost compact-btn" id="soc2-backup-now-btn" ${
              settings.backup_enabled && summary.backupDirValue ? "" : "disabled"
            }>Back up now</button>
          </div>
        </article>

        <div class="soc2-settings-actions">
          <button type="submit" class="primary" id="soc2-settings-save-btn">Save settings</button>
          <span class="meta">Changes apply immediately without restarting the server.</span>
        </div>
      </form>
    </section>`;
}

function syncSoc2SettingsFormState(form) {
  if (!form) return;
  const missing = Math.max(0, Number(form.dataset.adminsMissing) || 0);
  const mfaCheckbox = form.querySelector('input[name="admin_mfa_required"]');
  const warning = form.querySelector("[data-soc2-mfa-warning]");
  if (warning) {
    warning.classList.toggle("hidden", !(mfaCheckbox && mfaCheckbox.checked) || missing === 0);
  }
  const backupEnabled = form.querySelector('input[name="backup_enabled"]');
  const backupDir = form.querySelector('input[name="backup_directory"]');
  const backupBtn = form.querySelector("#soc2-backup-now-btn, [data-soc2-backup-now]");
  if (backupBtn && backupEnabled && backupDir) {
    backupBtn.disabled = !(backupEnabled.checked && backupDir.value.trim());
  }
}

function soc2RecordsLabel(records) {
  if (!records) return "";
  if (!records.stored) {
    return "Using the repository baseline — save changes here to manage these actions from the UI.";
  }
  const when = records.updated_at
    ? new Date(records.updated_at).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "";
  return `Records${when ? ` saved ${when}` : ""} · stored encrypted at rest`;
}

function renderSoc2WizardStep(entry, records, data) {
  const { section, step } = entry;
  const status = SOC2_STATUS_LABELS[step.status] ? step.status : "todo";
  const label = SOC2_STATUS_LABELS[status];
  const meta = [
    step.control ? `Control ${step.control}` : "",
    step.owner ? `Owner: ${step.owner}` : "",
    step.evidence ? `Evidence: ${step.evidence}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  if (status === "done") {
    return `<article class="soc2-wizard-card soc2-wizard-card-done" data-soc2-wizard-step="${escapeHtml(step.id)}">
      <div class="soc2-wizard-card-head">
        <div class="soc2-wizard-card-meta">
          <span class="soc2-badge soc2-badge-done">${escapeHtml(label)}</span>
          <span class="meta">${escapeHtml(section.title)}</span>
        </div>
        <h3>${escapeHtml(step.title)}</h3>
        <p class="soc2-wizard-step-desc">${escapeHtml(step.description || "")}</p>
      </div>
      <div class="soc2-wizard-ready-box">
        <span class="soc2-task-dot" aria-hidden="true"></span>
        <div>
          <strong>This step is complete.</strong>
          <p class="meta">Nothing to do here. Continue to the next step, or open the details to review or update what was recorded.</p>
        </div>
      </div>
      <div class="soc2-wizard-ready-actions">
        <button type="button" class="ghost compact-btn" data-soc2-step-details="${escapeHtml(step.id)}">View details</button>
      </div>
    </article>`;
  }
  const actionHtml = renderSoc2TaskAction(step, records, data);
  const helpBody = `
    ${step.how ? `<p class="soc2-task-how"><span>How to complete</span>${escapeHtml(step.how)}</p>` : ""}
    ${meta ? `<div class="soc2-task-meta">${escapeHtml(meta)}</div>` : ""}`;
  return `<article class="soc2-wizard-card soc2-wizard-card-${status}" data-soc2-wizard-step="${escapeHtml(step.id)}">
    <div class="soc2-wizard-card-head">
      <div class="soc2-wizard-card-meta">
        <span class="soc2-badge soc2-badge-${status}">${escapeHtml(label)}</span>
        <span class="meta">${escapeHtml(section.title)}</span>
      </div>
      <h3>${escapeHtml(step.title)}</h3>
      <p class="soc2-wizard-step-desc">${escapeHtml(step.description || "")}</p>
    </div>
    ${actionHtml ? `<div class="soc2-wizard-action">${actionHtml}</div>` : ""}
    ${
      actionHtml
        ? `<details class="soc2-wizard-help">
            <summary>Need help or technical details?</summary>
            <div class="soc2-wizard-help-body">${helpBody}</div>
          </details>`
        : `<div class="soc2-wizard-help-visible">${helpBody}</div>`
    }
  </article>`;
}

function renderSoc2Readiness(data) {
  const root = document.getElementById("soc2-content");
  if (!root) return;
  if (!data || !Array.isArray(data.sections)) {
    root.innerHTML = `<p class="empty">SOC 2 readiness data is unavailable.</p>`;
    return;
  }
  closeSoc2StepModal();
  const records = data.records || null;
  const progress = data.progress || { done: 0, in_progress: 0, todo: 0, total: 0, percent: 0 };
  const percent = Math.max(0, Math.min(100, Number(progress.percent) || 0));
  const entries = soc2WizardEntries(data);
  if (entries.length === 0) {
    root.innerHTML = `<p class="empty">No SOC 2 readiness steps are available.</p>`;
    return;
  }
  let currentIndex = entries.findIndex((entry) => entry.step.id === soc2State.wizardStepId);
  if (currentIndex === -1) {
    const firstOpen = entries.findIndex((entry) => entry.step.status !== "done");
    currentIndex = firstOpen >= 0 ? firstOpen : 0;
    soc2State.wizardStepId = entries[currentIndex].step.id;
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
  const artifactsLine = soc2ArtifactSummary(data.artifacts || {});
  const recordsLabel = soc2RecordsLabel(records);
  const doneTotal = Number(progress.total) || total;

  root.innerHTML = `
    <section class="soc2-hero soc2-wizard-hero">
      <div class="soc2-hero-copy">
        <span class="soc2-eyebrow">Guided setup · not an audit opinion</span>
        <h3>${allDone ? "All SOC 2 readiness steps are complete" : "SOC 2 readiness, one step at a time"}</h3>
        <p>${escapeHtml(data.summary || "")}</p>
        ${artifactsLine ? `<p class="soc2-artifacts">${escapeHtml(artifactsLine)}</p>` : ""}
      </div>
      <div class="soc2-progress-card">
        <div class="soc2-progress-head">
          <span>Overall readiness</span>
          <strong>${percent}%</strong>
        </div>
        <div class="soc2-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}" aria-label="SOC 2 readiness progress">
          <span style="width:${percent}%"></span>
        </div>
        <div class="soc2-progress-legend">
          <span><b>${Number(progress.done) || 0}</b> of ${doneTotal} steps ready</span>
          <span><b>${Number(progress.todo) || 0}</b> to do</span>
        </div>
      </div>
    </section>

    <section class="soc2-wizard" aria-labelledby="soc2-wizard-heading">
      <div class="soc2-wizard-toolbar">
        <div class="soc2-wizard-position">
          <span class="soc2-wizard-step-count">Step ${currentIndex + 1} of ${total}</span>
          <h3 id="soc2-wizard-heading">${escapeHtml(section.title)}</h3>
          <p class="meta">${escapeHtml(section.summary || "")}</p>
        </div>
        <div class="soc2-wizard-toolbar-actions">
          <button type="button" class="ghost compact-btn" data-soc2-wizard-overview>All steps</button>
          <button type="button" class="ghost compact-btn" data-soc2-wizard-checks>Environment checks</button>
          <button type="button" class="ghost compact-btn" data-soc2-wizard-settings>Settings</button>
        </div>
      </div>
      ${renderSoc2WizardStep(currentEntry, records, data)}
      <div class="soc2-wizard-nav">
        <button type="button" class="ghost" data-soc2-wizard-prev ${currentIndex === 0 ? "disabled" : ""}>Back</button>
        <p class="soc2-wizard-nav-hint meta">${escapeHtml(navHint)}</p>
        <button type="button" class="primary" data-soc2-wizard-next>${currentIndex === total - 1 ? "Review all steps" : "Next step"}</button>
      </div>
    </section>

    ${recordsLabel ? `<p class="soc2-wizard-records meta">${escapeHtml(recordsLabel)}</p>` : ""}
    <p class="soc2-disclaimer">${escapeHtml(data.disclaimer || "")}</p>`;
  root.querySelectorAll("form[data-soc2-settings-form]").forEach((form) => syncSoc2SettingsFormState(form));
}

async function loadSoc2Readiness(force = false) {
  const root = document.getElementById("soc2-content");
  if (!root) return;
  if (!force && soc2State.data) {
    renderSoc2Readiness(soc2State.data);
    return;
  }
  if (soc2State.loading) return;
  soc2State.loading = true;
  if (!soc2State.data) {
    root.innerHTML = `<p class="meta">Loading SOC 2 readiness…</p>`;
  }
  try {
    const data = await api("/api/soc2");
    soc2State.data = data;
    renderSoc2Readiness(data);
  } catch (err) {
    root.innerHTML = `<p class="empty">Could not load SOC 2 readiness${err && err.message ? `: ${escapeHtml(err.message)}` : "."}</p>`;
  } finally {
    soc2State.loading = false;
  }
}

document.getElementById("soc2-refresh-btn")?.addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (button) button.disabled = true;
  try {
    await loadSoc2Readiness(true);
    toast("SOC 2 readiness refreshed");
  } finally {
    if (button) button.disabled = false;
  }
});

function soc2ReadRowValue(row, field) {
  const input = row.querySelector(`[data-field="${field}"]`);
  return input ? String(input.value || "").trim() : "";
}

function soc2ReadRowChecked(row, field) {
  const input = row.querySelector(`[data-field="${field}"]`);
  return Boolean(input && input.checked);
}

function buildSoc2RecordPatch(kind, form) {
  const patch = {};
  if (kind === "policies") {
    const policies = {};
    form.querySelectorAll("tr[data-policy-id]").forEach((row) => {
      policies[row.dataset.policyId] = {
        approved: soc2ReadRowChecked(row, "approved"),
        approved_by: soc2ReadRowValue(row, "approved_by"),
        approval_date: soc2ReadRowValue(row, "approval_date"),
        record_link: soc2ReadRowValue(row, "record_link"),
      };
    });
    patch.policy_approvals = policies;
    return patch;
  }
  if (kind === "roles") {
    const roles = {};
    form.querySelectorAll("tr[data-role-id]").forEach((row) => {
      roles[row.dataset.roleId] = {
        assigned_to: soc2ReadRowValue(row, "assigned_to"),
        alternate: soc2ReadRowValue(row, "alternate"),
        approved_by: soc2ReadRowValue(row, "approved_by"),
      };
    });
    patch.role_assignments = roles;
    return patch;
  }
  if (kind === "risk") {
    patch.risk_acceptance = {
      accepted: soc2ReadRowChecked(form, "accepted"),
      approved_by: soc2ReadRowValue(form, "approved_by"),
      approval_date: soc2ReadRowValue(form, "approval_date"),
      record_link: soc2ReadRowValue(form, "record_link"),
      notes: soc2ReadRowValue(form, "notes"),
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
      published: soc2ReadRowChecked(form, "published"),
      published_at: soc2ReadRowValue(form, "published_at"),
      published_url: soc2ReadRowValue(form, "published_url"),
      reviewed_by: soc2ReadRowValue(form, "reviewed_by"),
    };
    return patch;
  }
  if (kind === "subprocessors") {
    const subprocessors = {};
    form.querySelectorAll("tr[data-subprocessor-id]").forEach((row) => {
      subprocessors[row.dataset.subprocessorId] = {
        reviewed: soc2ReadRowChecked(row, "reviewed"),
        reviewed_by: soc2ReadRowValue(row, "reviewed_by"),
        review_date: soc2ReadRowValue(row, "review_date"),
        evidence_link: soc2ReadRowValue(row, "evidence_link"),
        notes: soc2ReadRowValue(row, "notes"),
      };
    });
    patch.subprocessors = subprocessors;
    return patch;
  }
  if (kind === "task") {
    const taskId = form.dataset.taskId;
    patch.tasks = {
      [taskId]: {
        status: soc2ReadRowValue(form, "status") || "todo",
        completed_by: soc2ReadRowValue(form, "completed_by"),
        completed_at: soc2ReadRowValue(form, "completed_at"),
        evidence_link: soc2ReadRowValue(form, "evidence_link"),
        notes: soc2ReadRowValue(form, "notes"),
      },
    };
    return patch;
  }
  throw new Error("Unknown compliance record form.");
}

async function submitSoc2RecordForm(form) {
  let patch;
  try {
    patch = buildSoc2RecordPatch(form.dataset.soc2Record, form);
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
    const res = await api("/api/soc2/records", {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    soc2State.data = res;
    renderSoc2Readiness(res);
    toast("Compliance record saved");
  } catch (err) {
    toast(err && err.message ? err.message : "Could not save compliance record", true);
    if (button && button.isConnected) {
      button.disabled = false;
      button.textContent = originalLabel;
    }
  }
}

function applySoc2BulkValues(kind, button) {
  const form = button.closest(".soc2-record-form");
  if (!form) return;
  const bulk = form.querySelector(".soc2-record-bulk");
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

const soc2ContentEl = document.getElementById("soc2-content");

soc2ContentEl?.addEventListener("change", (event) => {
  const form = event.target.closest?.("form[data-soc2-settings-form]");
  if (form) syncSoc2SettingsFormState(form);
});

soc2ContentEl?.addEventListener("input", (event) => {
  const form = event.target.closest?.("form[data-soc2-settings-form]");
  if (form) syncSoc2SettingsFormState(form);
});

soc2ContentEl?.addEventListener(
  "toggle",
  (event) => {
    const panel = event.target;
    if (!panel || !panel.matches?.("details[data-soc2-panel]")) return;
    const id = panel.dataset.soc2Panel;
    if (!id) return;
    if (panel.open) soc2OpenPanels.add(id);
    else soc2OpenPanels.delete(id);
  },
  true,
);

function buildSoc2SettingsPayload(form) {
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

soc2ContentEl?.addEventListener("submit", async (event) => {
  const settingsForm = event.target.closest?.("form[data-soc2-settings-form]");
  if (settingsForm) {
    event.preventDefault();
    const current = (soc2State.data && soc2State.data.settings) || {};
    const missing = Math.max(0, Number(settingsForm.dataset.adminsMissing) || 0);
    const payload = buildSoc2SettingsPayload(settingsForm);
    if (!payload) return;
    if (payload.admin_mfa_required === true && !current.admin_mfa_required && missing > 0) {
      const proceed = window.confirm(
        `${missing} active admin${missing === 1 ? "" : "s"} do not have MFA or a passkey enrolled yet. ` +
          "If you turn on enforcement now they will be blocked from password sign-in until they enroll. " +
          "Continue?",
      );
      if (!proceed) return;
    }
    const saveBtn = settingsForm.querySelector("#soc2-settings-save-btn, [data-soc2-settings-save]");
    const saveLabel = saveBtn ? saveBtn.textContent : "Save settings";
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving…";
    }
    try {
      const res = await api("/api/soc2/settings", {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      soc2State.data = res;
      renderSoc2Readiness(res);
      toast("Compliance settings saved");
      const settings = res.settings || {};
      if (settings.backup_enabled && Number(settings.backup_count) === 0) {
        toast("Compliance settings saved — first encrypted backup will run shortly");
        setTimeout(() => {
          if (document.getElementById("admin-soc2-panel")?.classList.contains("hidden")) return;
          loadSoc2Readiness(true).catch(() => {});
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

  const recordForm = event.target.closest?.(".soc2-record-form");
  if (recordForm) {
    event.preventDefault();
    await submitSoc2RecordForm(recordForm);
  }
});

function soc2ScrollToWizard() {
  document.getElementById("soc2-content")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function soc2WizardGoToStep(stepId) {
  if (!findSoc2StepEntry(stepId)) return;
  closeSoc2StepModal();
  soc2State.wizardStepId = stepId;
  renderSoc2Readiness(soc2State.data);
  soc2ScrollToWizard();
}

function soc2WizardMove(delta) {
  const entries = soc2WizardEntries();
  const index = entries.findIndex((entry) => entry.step.id === soc2State.wizardStepId);
  const target = entries[index + delta];
  if (target) soc2WizardGoToStep(target.step.id);
}

soc2ContentEl?.addEventListener("click", async (event) => {
  const checkCard = event.target.closest?.("[data-soc2-check-detail]");
  if (checkCard) {
    openSoc2CheckDetails(checkCard.dataset.soc2CheckDetail);
    return;
  }

  const wizardPrev = event.target.closest?.("[data-soc2-wizard-prev]");
  if (wizardPrev && !wizardPrev.disabled) {
    soc2WizardMove(-1);
    return;
  }

  const wizardNext = event.target.closest?.("[data-soc2-wizard-next]");
  if (wizardNext) {
    const entries = soc2WizardEntries();
    const index = entries.findIndex((entry) => entry.step.id === soc2State.wizardStepId);
    if (index >= 0 && index < entries.length - 1) {
      soc2WizardMove(1);
    } else {
      openSoc2WizardOverview();
    }
    return;
  }

  const wizardJump = event.target.closest?.("[data-soc2-wizard-jump]");
  if (wizardJump) {
    soc2WizardGoToStep(wizardJump.dataset.soc2WizardJump);
    return;
  }

  if (event.target.closest?.("[data-soc2-wizard-overview]")) {
    openSoc2WizardOverview();
    return;
  }

  if (event.target.closest?.("[data-soc2-wizard-checks]")) {
    openSoc2WizardChecks();
    return;
  }

  if (event.target.closest?.("[data-soc2-wizard-settings]")) {
    openSoc2WizardSettings();
    return;
  }

  const stepDetailsButton = event.target.closest?.("[data-soc2-step-details]");
  if (stepDetailsButton) {
    openSoc2StepDetailsModal(stepDetailsButton.dataset.soc2StepDetails);
    return;
  }

  const policyButton = event.target.closest?.("[data-soc2-policy]");
  if (policyButton) {
    await openSoc2PolicyModal(policyButton.dataset.soc2Policy);
    return;
  }

  const bulkButton = event.target.closest?.("[data-soc2-bulk-apply]");
  if (bulkButton) {
    applySoc2BulkValues(bulkButton.dataset.soc2BulkApply, bulkButton);
    return;
  }

  const drillButton = event.target.closest?.("[data-soc2-drill]");
  if (drillButton && !drillButton.disabled) {
    drillButton.disabled = true;
    drillButton.textContent = "Running drill…";
    try {
      const res = await api("/api/soc2/backups/drill", { method: "POST" });
      soc2State.data = res;
      renderSoc2Readiness(res);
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

  const button = event.target.closest?.("#soc2-backup-now-btn, [data-soc2-backup-now]");
  if (!button || button.disabled) return;
  button.disabled = true;
  button.textContent = "Backing up…";
  try {
    const res = await api("/api/soc2/backups/run", { method: "POST" });
    soc2State.data = res;
    renderSoc2Readiness(res);
    const name = res.backup && res.backup.file_name ? res.backup.file_name : "encrypted backup";
    toast(`Backup created: ${name}`);
  } catch (err) {
    button.disabled = false;
    button.textContent = "Back up now";
    toast(err && err.message ? err.message : "Encrypted backup failed", true);
  }
});

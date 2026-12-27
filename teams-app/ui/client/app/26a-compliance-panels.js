// 26a-compliance-panels.js — Compliance step/record panels and settings forms (inline settings, policy/role/risk/privacy, subprocessors, BAAs, settings sections).
function registerComplianceTableRenderer(id) {
  registerTableRenderer(id, () => {
    if (typeof complianceState !== "undefined" && complianceState?.data) {
      renderComplianceReadiness(complianceState.data);
    }
  });
}

function complianceRecordPanelTable(id, items, fieldsFor, placeholder) {
  const filtered = items.filter((item) => matchesTableQuery(id, fieldsFor(item)));
  const page = sliceTablePage(id, filtered);
  return {
    filtered,
    page,
    searchHtml: renderTableSearchHtml(id, placeholder),
    pagerHtml: renderTablePagerHtml({ id, ...page }),
  };
}

registerComplianceTableRenderer("compliance-policies");
registerComplianceTableRenderer("compliance-roles");
registerComplianceTableRenderer("compliance-subprocessors");
registerComplianceTableRenderer("compliance-baas");

function renderComplianceInlineSettingsForm(kind, settings) {
  if (!settings) return "";
  const summary = complianceSettingsSummary(settings);
  if (kind === "mfa") {
    const warningHidden = !(settings.admin_mfa_required && summary.adminsMissing > 0);
    return `<form class="compliance-record-form compliance-settings-form compliance-wizard-settings-form" data-compliance-settings-form="mfa" data-admins-missing="${summary.adminsMissing}">
      <label class="check compliance-check-field">
        <input type="checkbox" name="admin_mfa_required" ${settings.admin_mfa_required ? "checked" : ""} />
        <span>Require MFA for administrators</span>
      </label>
      <p class="compliance-setting-note">Require TOTP or a passkey before administrators can sign in with a password. ${summary.adminsEnrolled} of ${summary.adminsTotal} active admin${
        summary.adminsTotal === 1 ? "" : "s"
      } ${summary.adminsTotal === 1 ? "has" : "have"} TOTP or a passkey enrolled.</p>
      <p class="compliance-warning${warningHidden ? " hidden" : ""}" data-compliance-mfa-warning>${renderComplianceMfaWarning(summary.adminsMissing)}</p>
      <div class="compliance-record-actions">
        <button type="submit" class="primary compact-btn" data-compliance-settings-save>Save MFA settings</button>
        <span class="meta">Changes apply immediately without restarting the server.</span>
      </div>
    </form>`;
  }
  if (kind === "alerts") {
    return `<form class="compliance-record-form compliance-settings-form compliance-wizard-settings-form" data-compliance-settings-form="alerts">
      <label class="compliance-field">
        <span>Alert webhook URL</span>
        <input type="url" name="security_alert_webhook" value="${escapeHtml(
          settings.security_alert_webhook || "",
        )}" placeholder="https://hooks.example.com/services/…" autocomplete="off" spellcheck="false" />
      </label>
      <label class="compliance-field">
        <span>Minimum severity</span>
        <select name="security_alert_min_severity">${summary.severityOptions}</select>
      </label>
      <p class="compliance-setting-note">High-severity security events will be POSTed to this webhook so your on-call team is notified. Ask your monitoring or chat-ops tool for an incoming webhook URL.</p>
      <div class="compliance-record-actions">
        <button type="submit" class="primary compact-btn" data-compliance-settings-save>Save alert routing</button>
        <span class="meta">Changes apply immediately without restarting the server.</span>
      </div>
    </form>`;
  }
  if (kind === "backups") {
    const backupDisabled = settings.backup_enabled && summary.backupDirValue ? "" : "disabled";
    return `<form class="compliance-record-form compliance-settings-form compliance-wizard-settings-form" data-compliance-settings-form="backups">
      <label class="check compliance-check-field">
        <input type="checkbox" name="backup_enabled" ${settings.backup_enabled ? "checked" : ""} />
        <span>Enable scheduled encrypted backups</span>
      </label>
      <label class="compliance-field">
        <span>Backup directory</span>
        <input type="text" name="backup_directory" value="${escapeHtml(
          summary.backupDirValue,
        )}" placeholder="${escapeHtml(
          settings.backup_default_directory || "/state/backups",
        )}" spellcheck="false" />
      </label>
      <div class="compliance-field-row">
        <label class="compliance-field">
          <span>Interval (hours)</span>
          <input type="number" name="backup_interval_hours" min="0.1" max="168" step="any" value="${escapeHtml(
            String(settings.backup_interval_hours ?? 24),
          )}" />
        </label>
        <label class="compliance-field">
          <span>Archives to keep</span>
          <input type="number" name="backup_keep" min="0" max="365" step="1" value="${escapeHtml(
            String(settings.backup_keep ?? 14),
          )}" />
        </label>
      </div>
      <div class="compliance-setting-status">
        <span class="meta">${summary.backupCount} encrypted backup archive${
          summary.backupCount === 1 ? "" : "s"
        }${summary.backupLastLabel ? ` · latest ${escapeHtml(summary.backupLastLabel)}` : ""}</span>
        <button type="button" class="ghost compact-btn" data-compliance-backup-now ${backupDisabled}>Back up now</button>
      </div>
      <div class="compliance-record-actions">
        <button type="submit" class="primary compact-btn" data-compliance-settings-save>Save backup settings</button>
        <span class="meta">Changes apply immediately. The first backup runs automatically once enabled.</span>
      </div>
    </form>`;
  }
  return "";
}

function renderCompliancePolicyPanel(step, records) {
  const policies = Array.isArray(records.policies) ? records.policies : [];
  if (policies.length === 0) {
    return `<details class="compliance-record-panel" data-compliance-panel="${escapeHtml(step.id)}"${compliancePanelOpenAttr(step.id)}>
      <summary>Manage policy approvals</summary>
      <p class="meta">No policies were found under <code>compliance/policies</code>.</p>
    </details>`;
  }
  const table = complianceRecordPanelTable(
    "compliance-policies",
    policies,
    (policy) => [
      policy.id,
      policy.title,
      policy.version,
      policy.owner,
      policy.approved_by,
      policy.approval_date,
      policy.record_link,
    ],
    "Search policies…",
  );
  const rows = table.page.rows
    .map(
      (policy) => `
      <tr data-policy-id="${escapeHtml(policy.id)}">
        <td>
          <button type="button" class="compliance-policy-link" data-compliance-policy="${escapeHtml(policy.id)}" title="View policy" aria-label="View policy: ${escapeHtml(policy.title)}">
            <strong>${escapeHtml(policy.title)}</strong>
          </button>
          <span class="compliance-cell-meta">${escapeHtml(
            [policy.version ? `v${policy.version}` : "", policy.owner].filter(Boolean).join(" · "),
          )}</span>
        </td>
        <td class="compliance-col-check">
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
  return `<details class="compliance-record-panel" data-compliance-panel="${escapeHtml(step.id)}"${compliancePanelOpenAttr(step.id)}>
    <summary>Manage policy approvals</summary>
    <form class="compliance-record-form" data-compliance-record="policies">
      <div class="compliance-record-bulk" data-bulk-kind="policies">
        <span class="compliance-record-bulk-label">Apply to all policies</span>
        <input type="text" data-bulk-field="approved_by" placeholder="Approved by" autocomplete="off" />
        <input type="date" data-bulk-field="approval_date" />
        <input type="text" data-bulk-field="record_link" placeholder="Record link" autocomplete="off" />
        <button type="button" class="ghost compact-btn" data-compliance-bulk-apply="policies">Fill all</button>
      </div>
      ${table.searchHtml}
      ${
        table.filtered.length
          ? `<div class="compliance-record-table-wrap">
        <table class="compliance-record-table">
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
      ${table.pagerHtml}`
          : `<p class="meta">No policies match your filter.</p>`
      }
      <div class="compliance-record-actions">
        <button type="submit" class="primary compact-btn">Save approvals</button>
        <span class="meta">Stored encrypted at rest and used as governance evidence on this page.</span>
      </div>
    </form>
  </details>`;
}

function renderComplianceRolePanel(step, records) {
  const roles = Array.isArray(records.roles) ? records.roles : [];
  if (roles.length === 0) {
    return `<details class="compliance-record-panel" data-compliance-panel="${escapeHtml(step.id)}"${compliancePanelOpenAttr(step.id)}>
      <summary>Manage role assignments</summary>
      <p class="meta">No security role table was found in <code>compliance/roles-and-responsibilities.md</code>.</p>
    </details>`;
  }
  const table = complianceRecordPanelTable(
    "compliance-roles",
    roles,
    (role) => [role.id, role.role, role.accountability, role.assigned_to, role.alternate, role.approved_by],
    "Search roles…",
  );
  const rows = table.page.rows
    .map(
      (role) => `
      <tr data-role-id="${escapeHtml(role.id)}">
        <td>
          <strong>${escapeHtml(role.role)}</strong>
          <span class="compliance-cell-meta">${escapeHtml(role.accountability || "")}</span>
        </td>
        <td><input type="text" data-field="assigned_to" value="${escapeHtml(role.assigned_to || "")}" placeholder="Named owner" autocomplete="off" /></td>
        <td><input type="text" data-field="alternate" value="${escapeHtml(role.alternate || "")}" placeholder="Alternate" autocomplete="off" /></td>
        <td><input type="text" data-field="approved_by" value="${escapeHtml(role.approved_by || "")}" placeholder="Approved by" autocomplete="off" /></td>
      </tr>`,
    )
    .join("");
  return `<details class="compliance-record-panel" data-compliance-panel="${escapeHtml(step.id)}"${compliancePanelOpenAttr(step.id)}>
    <summary>Manage role assignments</summary>
    <form class="compliance-record-form" data-compliance-record="roles">
      ${table.searchHtml}
      ${
        table.filtered.length
          ? `<div class="compliance-record-table-wrap">
        <table class="compliance-record-table">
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
      ${table.pagerHtml}`
          : `<p class="meta">No roles match your filter.</p>`
      }
      <div class="compliance-record-actions">
        <button type="submit" class="primary compact-btn">Save role assignments</button>
        <span class="meta">Every security role needs a named owner; changes apply immediately.</span>
      </div>
    </form>
  </details>`;
}

function renderComplianceRiskPanel(step, records) {
  const risk = records.risk_acceptance || {};
  return `<details class="compliance-record-panel" data-compliance-panel="${escapeHtml(step.id)}"${compliancePanelOpenAttr(step.id)}>
    <summary>Record management acceptance</summary>
    <form class="compliance-record-form" data-compliance-record="risk">
      <label class="check compliance-check-field">
        <input type="checkbox" data-field="accepted" ${risk.accepted ? "checked" : ""} />
        <span>Management accepts the risk register and High/Critical residual risks</span>
      </label>
      <div class="compliance-field-row">
        <label class="compliance-field">
          <span>Accepted by</span>
          <input type="text" data-field="approved_by" value="${escapeHtml(risk.approved_by || "")}" placeholder="Name / title" autocomplete="off" />
        </label>
        <label class="compliance-field">
          <span>Acceptance date</span>
          <input type="date" data-field="approval_date" value="${escapeHtml(risk.approval_date || "")}" />
        </label>
      </div>
      <label class="compliance-field">
        <span>Record link</span>
        <input type="text" data-field="record_link" value="${escapeHtml(risk.record_link || "")}" placeholder="https://… or signed record reference" autocomplete="off" />
      </label>
      <label class="compliance-field">
        <span>Notes / conditions</span>
        <textarea rows="2" data-field="notes">${escapeHtml(risk.notes || "")}</textarea>
      </label>
      <div class="compliance-record-actions">
        <button type="submit" class="primary compact-btn">Save risk acceptance</button>
        <span class="meta">Stored encrypted at rest and updates the governance checklist immediately.</span>
      </div>
    </form>
  </details>`;
}

function renderCompliancePrivacyPanel(step, records) {
  const notice = records.privacy_notice || {};
  const items = Array.isArray(notice.checklist) ? notice.checklist : [];
  const checklistHtml = items.length
    ? items
        .map(
          (item) => `<label class="check compliance-check-field">
            <input type="checkbox" data-privacy-item="${escapeHtml(item.id)}" ${item.checked ? "checked" : ""} />
            <span>${escapeHtml(item.label)}</span>
          </label>`,
        )
        .join("")
    : `<p class="meta">No checklist items were found in <code>compliance/privacy-notice.md</code>.</p>`;
  return `<details class="compliance-record-panel" data-compliance-panel="${escapeHtml(step.id)}"${compliancePanelOpenAttr(step.id)}>
    <summary>Manage privacy notice checklist</summary>
    <form class="compliance-record-form" data-compliance-record="privacy-notice">
      <div class="compliance-record-checklist">${checklistHtml}</div>
      <label class="check compliance-check-field">
        <input type="checkbox" data-field="published" ${notice.published ? "checked" : ""} />
        <span>Published on the website and linked in the portal</span>
      </label>
      <div class="compliance-field-row">
        <label class="compliance-field">
          <span>Published date</span>
          <input type="date" data-field="published_at" value="${escapeHtml(notice.published_at || "")}" />
        </label>
        <label class="compliance-field">
          <span>Published URL</span>
          <input type="text" data-field="published_url" value="${escapeHtml(notice.published_url || "")}" placeholder="https://…" autocomplete="off" />
        </label>
        <label class="compliance-field">
          <span>Reviewed by</span>
          <input type="text" data-field="reviewed_by" value="${escapeHtml(notice.reviewed_by || "")}" placeholder="Name / legal reviewer" autocomplete="off" />
        </label>
      </div>
      <div class="compliance-record-actions">
        <button type="submit" class="primary compact-btn">Save privacy notice record</button>
        <span class="meta">Tracks checklist progress and publication without editing repository files.</span>
      </div>
    </form>
  </details>`;
}

function renderComplianceSubprocessorPanel(step, records) {
  const vendors = Array.isArray(records.subprocessors) ? records.subprocessors : [];
  if (vendors.length === 0) {
    return `<details class="compliance-record-panel" data-compliance-panel="${escapeHtml(step.id)}"${compliancePanelOpenAttr(step.id)}>
      <summary>Manage vendor reviews</summary>
      <p class="meta">No vendor table was found in <code>compliance/subprocessor-register.md</code>.</p>
    </details>`;
  }
  const table = complianceRecordPanelTable(
    "compliance-subprocessors",
    vendors,
    (vendor) => [
      vendor.id,
      vendor.vendor,
      vendor.purpose,
      vendor.owner,
      vendor.criticality,
      ...(Array.isArray(vendor.pending_fields) ? vendor.pending_fields : []),
      vendor.reviewed_by,
      vendor.review_date,
      vendor.evidence_link,
      vendor.notes,
    ],
    "Search vendors…",
  );
  const rows = table.page.rows
    .map(
      (vendor) => `
      <tr data-subprocessor-id="${escapeHtml(vendor.id)}">
        <td>
          <strong>${escapeHtml(vendor.vendor)}</strong>
          <span class="compliance-cell-meta">${escapeHtml(
            [vendor.purpose, vendor.owner, vendor.criticality].filter(Boolean).join(" · "),
          )}</span>
        </td>
        <td class="compliance-cell-pending">${escapeHtml(
          vendor.pending_fields && vendor.pending_fields.length
            ? vendor.pending_fields.join(", ")
            : "None",
        )}</td>
        <td class="compliance-col-check">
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
  return `<details class="compliance-record-panel" data-compliance-panel="${escapeHtml(step.id)}"${compliancePanelOpenAttr(step.id)}>
    <summary>Manage vendor reviews</summary>
    <form class="compliance-record-form" data-compliance-record="subprocessors">
      <div class="compliance-record-bulk" data-bulk-kind="subprocessors">
        <span class="compliance-record-bulk-label">Apply to all vendors</span>
        <input type="text" data-bulk-field="reviewed_by" placeholder="Reviewer" autocomplete="off" />
        <input type="date" data-bulk-field="review_date" />
        <input type="text" data-bulk-field="evidence_link" placeholder="Evidence link" autocomplete="off" />
        <button type="button" class="ghost compact-btn" data-compliance-bulk-apply="subprocessors">Fill all &amp; mark reviewed</button>
      </div>
      ${table.searchHtml}
      ${
        table.filtered.length
          ? `<div class="compliance-record-table-wrap">
        <table class="compliance-record-table compliance-record-table-wide">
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
      ${table.pagerHtml}`
          : `<p class="meta">No vendors match your filter.</p>`
      }
      <div class="compliance-record-actions">
        <button type="submit" class="primary compact-btn">Save vendor reviews</button>
        <span class="meta">Reviewed vendors count as complete in the readiness checklist.</span>
      </div>
    </form>
  </details>`;
}

function renderComplianceBaaPanel(step, records) {
  const baas = Array.isArray(records.baas) ? records.baas : [];
  if (baas.length === 0) {
    return `<details class="compliance-record-panel" data-compliance-panel="${escapeHtml(step.id)}"${compliancePanelOpenAttr(step.id)}>
      <summary>Manage business associate agreements</summary>
      <p class="meta">No BAA table was found in <code>compliance/hipaa/baa-register.md</code>.</p>
    </details>`;
  }
  const table = complianceRecordPanelTable(
    "compliance-baas",
    baas,
    (baa) => [
      baa.id,
      baa.counterparty,
      baa.entity_type,
      baa.purpose,
      baa.owner,
      baa.baseline_status,
      baa.signatory,
      baa.executed_date,
      baa.evidence_link,
      baa.notes,
    ],
    "Search agreements…",
  );
  const rows = table.page.rows
    .map(
      (baa) => `
      <tr data-baa-id="${escapeHtml(baa.id)}">
        <td>
          <strong>${escapeHtml(baa.counterparty)}</strong>
          <span class="compliance-cell-meta">${escapeHtml(
            [baa.entity_type, baa.purpose, baa.phi_access ? `PHI: ${baa.phi_access}` : "", baa.owner]
              .filter(Boolean)
              .join(" · "),
          )}</span>
        </td>
        <td class="compliance-cell-pending">${escapeHtml(
          baa.baseline_status || (baa.baseline_pending ? "Pending" : "Complete"),
        )}</td>
        <td class="compliance-col-check">
          <label class="check" title="BAA executed">
            <input type="checkbox" data-field="executed" ${baa.executed ? "checked" : ""} aria-label="BAA executed" />
          </label>
        </td>
        <td><input type="text" data-field="signatory" value="${escapeHtml(baa.signatory || "")}" placeholder="Signatory" autocomplete="off" /></td>
        <td><input type="date" data-field="executed_date" value="${escapeHtml(baa.executed_date || "")}" /></td>
        <td><input type="text" data-field="evidence_link" value="${escapeHtml(baa.evidence_link || "")}" placeholder="https://… or reference" autocomplete="off" /></td>
        <td><input type="text" data-field="notes" value="${escapeHtml(baa.notes || "")}" placeholder="Outcome / notes" autocomplete="off" /></td>
      </tr>`,
    )
    .join("");
  return `<details class="compliance-record-panel" data-compliance-panel="${escapeHtml(step.id)}"${compliancePanelOpenAttr(step.id)}>
    <summary>Manage business associate agreements</summary>
    <form class="compliance-record-form" data-compliance-record="baas">
      ${table.searchHtml}
      ${
        table.filtered.length
          ? `<div class="compliance-record-table-wrap">
        <table class="compliance-record-table compliance-record-table-wide">
          <thead>
            <tr>
              <th>Counterparty</th>
              <th>Baseline status</th>
              <th>Executed</th>
              <th>Signatory</th>
              <th>Executed date</th>
              <th>Evidence link</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      ${table.pagerHtml}`
          : `<p class="meta">No agreements match your filter.</p>`
      }
      <div class="compliance-record-actions">
        <button type="submit" class="primary compact-btn">Save BAA records</button>
        <span class="meta">Executed BAAs count as complete in the HIPAA readiness checklist.</span>
      </div>
    </form>
  </details>`;
}

function renderComplianceTaskRecordPanel(step) {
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
      ? `<p class="compliance-setting-note">Recorded done${
          record.completed_at ? ` on ${escapeHtml(record.completed_at)}` : ""
        }${record.completed_by ? ` by ${escapeHtml(record.completed_by)}` : ""}.</p>`
      : "";
  return `<details class="compliance-record-panel" data-compliance-panel="${escapeHtml(step.id)}"${compliancePanelOpenAttr(step.id)}>
    <summary>${isDrill ? "Run or record restore drill" : "Record completion"}</summary>
    <form class="compliance-record-form" data-compliance-record="task" data-task-id="${escapeHtml(step.id)}">
      ${isDrill
        ? `<div class="compliance-drill-row">
            <button type="button" class="ghost compact-btn" data-compliance-drill="${escapeHtml(step.id)}">Run restore drill now</button>
            <span class="meta">Restores the latest encrypted backup to a temporary directory, verifies SQLite integrity, and records the result below.</span>
          </div>`
        : ""}
      ${recordedLine}
      <div class="compliance-field-row">
        <label class="compliance-field">
          <span>Status</span>
          <select data-field="status">${options}</select>
        </label>
        <label class="compliance-field">
          <span>Completed by</span>
          <input type="text" data-field="completed_by" value="${escapeHtml(record.completed_by || "")}" placeholder="Name" autocomplete="off" />
        </label>
        <label class="compliance-field">
          <span>Completion date</span>
          <input type="date" data-field="completed_at" value="${escapeHtml(record.completed_at || "")}" />
        </label>
      </div>
      <label class="compliance-field">
        <span>Evidence link</span>
        <input type="text" data-field="evidence_link" value="${escapeHtml(record.evidence_link || "")}" placeholder="https://… or evidence reference" autocomplete="off" />
      </label>
      <label class="compliance-field">
        <span>Notes</span>
        <textarea rows="2" data-field="notes">${escapeHtml(record.notes || "")}</textarea>
      </label>
      <div class="compliance-record-actions">
        <button type="submit" class="primary compact-btn">Save record</button>
        <span class="meta">Progress is stored encrypted at rest and updates this checklist immediately.</span>
      </div>
    </form>
  </details>`;
}

function renderComplianceSettingsSection(settings, options = {}) {
  if (!settings) return "";
  const summary = complianceSettingsSummary(settings);
  const headHtml =
    options.heading === false
      ? ""
      : `<div class="compliance-block-head">
          <div>
            <h3 id="compliance-settings-title">Compliance settings</h3>
            <p class="meta">${escapeHtml(summary.savedLabel)}</p>
          </div>
        </div>`;

  return `
    <section class="compliance-block" aria-labelledby="compliance-settings-title">
      ${headHtml}
      <form id="compliance-settings-form" class="compliance-settings-form" data-compliance-settings-form="full" data-admins-missing="${summary.adminsMissing}">
        <article class="compliance-setting-card">
          <div class="compliance-setting-card-head">
            <div>
              <h4>Admin MFA enforcement</h4>
              <p class="meta">Require TOTP or a passkey before administrators can sign in with a password.</p>
            </div>
            <span class="compliance-badge ${summary.mfaReady ? "compliance-badge-done" : "compliance-badge-todo"}">${
              summary.mfaReady ? "Ready" : settings.admin_mfa_required ? "Enrollment needed" : "Action needed"
            }</span>
          </div>
          <label class="check compliance-check-field">
            <input type="checkbox" name="admin_mfa_required" ${settings.admin_mfa_required ? "checked" : ""} />
            <span>Require MFA for administrators</span>
          </label>
          <p class="compliance-setting-note">${summary.adminsEnrolled} of ${summary.adminsTotal} active admin${
            summary.adminsTotal === 1 ? "" : "s"
          } ${summary.adminsTotal === 1 ? "has" : "have"} TOTP or a passkey enrolled.</p>
          <p class="compliance-warning${settings.admin_mfa_required && summary.adminsMissing > 0 ? "" : " hidden"}" data-compliance-mfa-warning>${renderComplianceMfaWarning(summary.adminsMissing)}</p>
        </article>

        <article class="compliance-setting-card">
          <div class="compliance-setting-card-head">
            <div>
              <h4>Security alert routing</h4>
              <p class="meta">POST high-severity security events to an incident webhook for on-call routing.</p>
            </div>
            <span class="compliance-badge ${summary.alertConfigured ? "compliance-badge-done" : "compliance-badge-todo"}">${
              summary.alertConfigured ? "Configured" : "Action needed"
            }</span>
          </div>
          <label class="compliance-field">
            <span>Alert webhook URL</span>
            <input type="url" name="security_alert_webhook" value="${escapeHtml(
              settings.security_alert_webhook || "",
            )}" placeholder="https://hooks.example.com/services/…" autocomplete="off" spellcheck="false" />
          </label>
          <label class="compliance-field">
            <span>Minimum severity</span>
            <select name="security_alert_min_severity">${summary.severityOptions}</select>
          </label>
        </article>

        <article class="compliance-setting-card">
          <div class="compliance-setting-card-head">
            <div>
              <h4>Encrypted backups</h4>
              <p class="meta">Schedule encrypted state backups and keep a rolling archive window.</p>
            </div>
            <span class="compliance-badge ${summary.backupReady ? "compliance-badge-done" : "compliance-badge-todo"}">${
              summary.backupReady ? "Ready" : settings.backup_enabled ? "No archive yet" : "Action needed"
            }</span>
          </div>
          <label class="check compliance-check-field">
            <input type="checkbox" name="backup_enabled" ${settings.backup_enabled ? "checked" : ""} />
            <span>Enable scheduled encrypted backups</span>
          </label>
          <label class="compliance-field">
            <span>Backup directory</span>
            <input type="text" name="backup_directory" value="${escapeHtml(summary.backupDirValue)}" placeholder="${escapeHtml(
              settings.backup_default_directory || "/state/backups",
            )}" spellcheck="false" />
          </label>
          <div class="compliance-field-row">
            <label class="compliance-field">
              <span>Interval (hours)</span>
              <input type="number" name="backup_interval_hours" min="0.1" max="168" step="any" value="${escapeHtml(
                String(settings.backup_interval_hours ?? 24),
              )}" />
            </label>
            <label class="compliance-field">
              <span>Archives to keep</span>
              <input type="number" name="backup_keep" min="0" max="365" step="1" value="${escapeHtml(
                String(settings.backup_keep ?? 14),
              )}" />
            </label>
          </div>
          <div class="compliance-setting-status">
            <span class="meta">${summary.backupCount} encrypted backup archive${
              summary.backupCount === 1 ? "" : "s"
            }${summary.backupLastLabel ? ` · latest ${escapeHtml(summary.backupLastLabel)}` : ""}</span>
            <button type="button" class="ghost compact-btn" id="compliance-backup-now-btn" ${
              settings.backup_enabled && summary.backupDirValue ? "" : "disabled"
            }>Back up now</button>
          </div>
        </article>

        <div class="compliance-settings-actions">
          <button type="submit" class="primary" id="compliance-settings-save-btn">Save settings</button>
          <span class="meta">Changes apply immediately without restarting the server.</span>
        </div>
      </form>
    </section>`;
}

function syncComplianceSettingsFormState(form) {
  if (!form) return;
  const missing = Math.max(0, Number(form.dataset.adminsMissing) || 0);
  const mfaCheckbox = form.querySelector('input[name="admin_mfa_required"]');
  const warning = form.querySelector("[data-compliance-mfa-warning]");
  if (warning) {
    warning.classList.toggle("hidden", !(mfaCheckbox && mfaCheckbox.checked) || missing === 0);
  }
  const backupEnabled = form.querySelector('input[name="backup_enabled"]');
  const backupDir = form.querySelector('input[name="backup_directory"]');
  const backupBtn = form.querySelector("#compliance-backup-now-btn, [data-compliance-backup-now]");
  if (backupBtn && backupEnabled && backupDir) {
    backupBtn.disabled = !(backupEnabled.checked && backupDir.value.trim());
  }
}

function complianceRecordsLabel(records) {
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


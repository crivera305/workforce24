// 26b-compliance-modals.js — Compliance wizard/policy/step/check modals and live-check mapping.
function closeCompliancePolicyModal() {
  compliancePolicyModalShell?.close();
  compliancePolicyModalShell = null;
}

function closeComplianceStepModal() {
  complianceStepModalShell?.close();
  complianceStepModalShell = null;
}

function complianceWizardEntries(data = complianceState.data) {
  const entries = [];
  const sections = (data && data.sections) || [];
  for (const section of sections) {
    for (const step of section.steps || []) {
      if (step) entries.push({ section, step });
    }
  }
  return entries;
}

function findComplianceStepEntry(stepId, data = complianceState.data) {
  return complianceWizardEntries(data).find((entry) => entry.step.id === stepId) || null;
}

function findComplianceStep(stepId) {
  const entry = findComplianceStepEntry(stepId);
  return entry ? entry.step : null;
}

function showComplianceWizardModal({ title, bodyHtml, extraClass = "" }) {
  if (document.getElementById("compliance-policy-backdrop")) closeCompliancePolicyModal();
  closeComplianceStepModal();
  const host = document.getElementById("compliance-content") || document.body;
  complianceStepModalShell = openModalShell({
    id: "compliance-wizard-modal-backdrop",
    host,
    dialogClass: `compliance-wizard-modal ${extraClass}`,
    labelledBy: "compliance-wizard-modal-title",
    html: `
      <div class="exec-modal-head">
        <h2 id="compliance-wizard-modal-title">${escapeHtml(title || "")}</h2>
        <button type="button" class="ghost" data-compliance-wizard-modal-close>Close</button>
      </div>
      <div class="compliance-wizard-modal-body">${bodyHtml || ""}</div>`,
    closeSelector: "[data-compliance-wizard-modal-close]",
    focusSelector: "[data-compliance-wizard-modal-close]",
    onClose: () => {
      complianceStepModalShell = null;
    },
  });
  return complianceStepModalShell.backdrop;
}

function renderComplianceStepModalContent(step, records, data) {
  const status = COMPLIANCE_STATUS_LABELS[step.status] ? step.status : "todo";
  const label = COMPLIANCE_STATUS_LABELS[status];
  const meta = [step.control, step.owner, step.evidence].filter(Boolean).join(" · ");
  const actionHtml = renderComplianceTaskAction(step, records, data);
  return `
    <div class="compliance-step-modal-body">
      <div class="compliance-step-modal-status">
        <span class="compliance-badge compliance-badge-${status}">${escapeHtml(label)}</span>
        <span class="meta">${status === "done" ? "Recorded as complete." : "Complete the action below, then save."}</span>
      </div>
      <p class="compliance-step-modal-desc">${escapeHtml(step.description || "")}</p>
      ${step.how ? `<p class="compliance-task-how"><span>How to complete</span>${escapeHtml(step.how)}</p>` : ""}
      ${actionHtml ? `<div class="compliance-step-modal-section">${actionHtml}</div>` : ""}
      ${meta ? `<div class="compliance-task-meta">${escapeHtml(meta)}</div>` : ""}
    </div>`;
}

function openComplianceStepDetailsModal(stepId) {
  const entry = findComplianceStepEntry(stepId);
  if (!entry) return;
  const data = complianceState.data || null;
  const records = (data && data.records) || null;
  showComplianceWizardModal({
    title: entry.step.title,
    bodyHtml: renderComplianceStepModalContent(entry.step, records, data),
    extraClass: "compliance-step-modal",
  });
}

function openComplianceWizardOverview() {
  const data = complianceState.data;
  if (!data) return;
  let index = 0;
  const sectionsHtml = (data.sections || [])
    .map((section) => {
      const steps = Array.isArray(section.steps) ? section.steps : [];
      const doneCount = steps.filter((step) => step.status === "done").length;
      const rows = steps
        .map((step) => {
          index += 1;
          const status = COMPLIANCE_STATUS_LABELS[step.status] ? step.status : "todo";
          const label = COMPLIANCE_STATUS_LABELS[status];
          const current = step.id === complianceState.wizardStepId;
          const stepIndex = index;
          return `<button type="button" class="compliance-overview-step${current ? " compliance-overview-step-current" : ""}" data-compliance-wizard-jump="${escapeHtml(step.id)}">
            <span class="compliance-task-dot compliance-overview-dot-${status}" aria-hidden="true"></span>
            <span class="compliance-overview-step-copy">
              <strong>${escapeHtml(step.title)}</strong>
              <span class="meta">Step ${stepIndex} · ${escapeHtml(section.title)}</span>
            </span>
            <span class="compliance-badge compliance-badge-${status}">${escapeHtml(label)}</span>
          </button>`;
        })
        .join("");
      return `
        <div class="compliance-overview-section">
          <div class="compliance-overview-section-head">
            <h4>${escapeHtml(section.title)}</h4>
            <span class="meta">${doneCount}/${steps.length} ready</span>
          </div>
          <div class="compliance-overview-steps">${rows}</div>
        </div>`;
    })
    .join("");
  showComplianceWizardModal({
    title: "All steps",
    bodyHtml: `<p class="meta compliance-overview-intro">Pick any step to jump straight to it. Completed steps are marked Ready.</p><div class="compliance-overview">${sectionsHtml}</div>`,
    extraClass: "compliance-overview-modal",
  });
}

/* Live environment checks mapped to the wizard step that explains or resolves them, per framework. */
const COMPLIANCE_CHECK_STEP_MAP = {
  soc2: {
    "team-isolation": "access-isolation",
    "admin-mfa": "access-mfa",
    "alert-routing": "ops-alerts",
    "encryption-at-rest": "privacy-encryption",
    "encrypted-backups": "ops-backup",
  },
  hipaa: {
    "team-isolation": "hipaa-access-control",
    "admin-mfa": "hipaa-mfa",
    "alert-routing": "hipaa-monitoring",
    "encryption-at-rest": "hipaa-encryption",
    "encrypted-backups": "hipaa-backups",
    "audit-trail": "hipaa-audit-controls",
    "security-event-retention": "hipaa-retention",
  },
};

function complianceCheckStepId(checkId) {
  const framework = complianceState.framework === "hipaa" ? "hipaa" : "soc2";
  return (COMPLIANCE_CHECK_STEP_MAP[framework] || {})[checkId];
}

function findComplianceLiveCheck(checkId) {
  const checks = (complianceState.data && complianceState.data.live_checks) || [];
  return checks.find((check) => check && check.id === checkId) || null;
}

function openComplianceCheckDetails(checkId) {
  const check = findComplianceLiveCheck(checkId);
  if (!check) return;
  const stepId = complianceCheckStepId(check.id);
  if (stepId && findComplianceStepEntry(stepId)) {
    openComplianceStepDetailsModal(stepId);
    return;
  }
  showComplianceWizardModal({
    title: check.label,
    bodyHtml: `
      <div class="compliance-step-modal-body">
        <div class="compliance-step-modal-status">
          <span class="compliance-badge ${check.ok ? "compliance-badge-done" : "compliance-badge-todo"}">${check.ok ? "Ready" : "Action needed"}</span>
          <span class="meta">Live environment check</span>
        </div>
        <p class="compliance-step-modal-desc">${escapeHtml(check.detail || "")}</p>
        <p class="compliance-wizard-check-note meta">${
          check.ok
            ? "This control is automated and currently reporting ready. No action is needed right now."
            : "Resolve this check from the related compliance step or settings, then refresh the page."
        }</p>
      </div>`,
    extraClass: "compliance-step-modal",
  });
}

function renderComplianceLiveCheckCard(check) {
  const mappedStepId = complianceCheckStepId(check.id);
  const hasStep = Boolean(mappedStepId && findComplianceStepEntry(mappedStepId));
  const cta = hasStep
    ? check.ok
      ? "View details"
      : "Open step to resolve"
    : "View details";
  return `
    <button type="button" class="compliance-check compliance-check-button ${check.ok ? "compliance-check-ok" : "compliance-check-action"}" data-compliance-check-detail="${escapeHtml(check.id)}">
      <div class="compliance-check-head">
        <span class="compliance-check-dot" aria-hidden="true"></span>
        <strong>${escapeHtml(check.label)}</strong>
        <span class="compliance-badge ${check.ok ? "compliance-badge-done" : "compliance-badge-todo"}">${check.ok ? "Ready" : "Action needed"}</span>
      </div>
      <p class="meta">${escapeHtml(check.detail || "")}</p>
      <span class="compliance-check-cta">${cta} <span aria-hidden="true">›</span></span>
    </button>`;
}

function openComplianceWizardChecks() {
  const data = complianceState.data;
  if (!data) return;
  const checks = Array.isArray(data.live_checks) ? data.live_checks : [];
  const generated = data.generated_at ? new Date(data.generated_at) : null;
  const generatedLabel =
    generated && !Number.isNaN(generated.getTime())
      ? generated.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
      : "";
  const artifactsLine = complianceArtifactSummary(data.artifacts || {});
  const checksHtml = checks.length
    ? checks.map(renderComplianceLiveCheckCard).join("")
    : `<p class="meta">No live checks available.</p>`;
  showComplianceWizardModal({
    title: "Environment checks",
    bodyHtml: `
      <p class="meta compliance-checks-intro">Read from this deployment${generatedLabel ? ` on ${escapeHtml(generatedLabel)}` : ""}${artifactsLine ? ` · ${escapeHtml(artifactsLine)}` : ""}. Select a check to see details or resolve it.</p>
      <div class="compliance-check-grid">${checksHtml}</div>`,
    extraClass: "compliance-checks-modal",
  });
}

function openComplianceWizardSettings() {
  const data = complianceState.data;
  if (!data || !data.settings) return;
  showComplianceWizardModal({
    title: "Compliance settings",
    bodyHtml: renderComplianceSettingsSection(data.settings, { heading: false }),
    extraClass: "compliance-settings-modal",
  });
  syncComplianceSettingsFormState(document.querySelector("#compliance-settings-form"));
}

function compliancePolicyRecordLinkHtml(value) {
  const link = String(value || "").trim();
  if (!link) return "";
  if (/^https?:\/\//i.test(link)) {
    return `<a href="${escapeHtml(link)}" target="_blank" rel="noopener">${escapeHtml(link)}</a>`;
  }
  return escapeHtml(link);
}

function compliancePolicyPreviewMarkdown(markdown) {
  // Relative repository links cannot be opened from the browser; keep the readable label.
  return String(markdown || "")
    .replace(/\[([^\]]+)\]\((?!https?:\/\/)[^)]+\)/g, "$1")
    .replace(/^\s{0,3}>\s?/gm, "");
}

function renderCompliancePolicyModalContent(policy, document) {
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
  const recordLink = policy && policy.record_link ? compliancePolicyRecordLinkHtml(policy.record_link) : "";
  const bodyHtml = renderMarkdown(compliancePolicyPreviewMarkdown(document.markdown || ""));
  return `
    <div class="exec-modal-head">
      <div>
        <h2 id="compliance-policy-modal-title">${escapeHtml(document.title || policy?.title || "Policy")}</h2>
        ${meta.length ? `<p class="meta">${escapeHtml(meta.join(" · "))}</p>` : ""}
      </div>
      <button type="button" class="ghost" data-compliance-policy-close>Close</button>
    </div>
    <div class="compliance-policy-modal-body">
      <div class="compliance-policy-approval">
        <span class="compliance-badge ${approved ? "compliance-badge-done" : "compliance-badge-todo"}">${
          approved ? "Approved" : "Action needed"
        }</span>
        <span class="meta">${escapeHtml(approvalParts.join(" "))}${recordLink ? ` · ${recordLink}` : ""}</span>
      </div>
      <div class="compliance-policy-content wf-inspector-markdown">${
        bodyHtml || `<p class="meta">This policy has no content.</p>`
      }</div>
      <p class="meta compliance-policy-source">Source: ${escapeHtml(
        document.source || `compliance/policies/${document.id || policy?.id || ""}.md`,
      )}</p>
    </div>`;
}

async function openCompliancePolicyModal(policyId) {
  const id = String(policyId || "").trim();
  if (!id) return;
  closeCompliancePolicyModal();
  const policy =
    ((complianceState.data && complianceState.data.records && complianceState.data.records.policies) || []).find(
      (item) => item.id === id,
    ) || null;
  const shell = openModalShell({
    id: "compliance-policy-backdrop",
    dialogClass: "compliance-policy-modal",
    labelledBy: "compliance-policy-modal-title",
    html: `
      <div class="exec-modal-head">
        <h2 id="compliance-policy-modal-title">${escapeHtml(policy?.title || "Policy")}</h2>
        <button type="button" class="ghost" data-compliance-policy-close>Close</button>
      </div>
      <p class="meta">Loading policy…</p>`,
    closeSelector: "[data-compliance-policy-close]",
    focusSelector: "[data-compliance-policy-close]",
    onClose: () => {
      compliancePolicyModalShell = null;
    },
  });
  compliancePolicyModalShell = shell;
  const backdrop = shell.backdrop;
  try {
    const res = await api(`${complianceApiBase()}/policies/${encodeURIComponent(id)}`);
    const modal = backdrop.querySelector(".compliance-policy-modal");
    if (!modal || !backdrop.isConnected) return;
    modal.innerHTML = renderCompliancePolicyModalContent(policy, res.policy || {});
    modal.querySelector("[data-compliance-policy-close]")?.focus();
  } catch (err) {
    const modal = backdrop.querySelector(".compliance-policy-modal");
    if (!modal || !backdrop.isConnected) return;
    modal.innerHTML = `
      <div class="exec-modal-head">
        <h2 id="compliance-policy-modal-title">${escapeHtml(policy?.title || "Policy")}</h2>
        <button type="button" class="ghost" data-compliance-policy-close>Close</button>
      </div>
      <p class="meta">Could not load this policy${err && err.message ? `: ${escapeHtml(err.message)}` : "."}</p>`;
    toast(err && err.message ? err.message : "Could not load policy", true);
  }
}


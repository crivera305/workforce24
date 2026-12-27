import {
  DEFAULT_COMPLIANCE_DIR,
  buildComplianceReadiness,
  policyApprovalStatus,
  readFrameworkPolicyDocument,
  roleAssignmentStatus,
  type ComplianceActionKind,
  type ComplianceFrameworkContext,
  type ComplianceFrameworkDefinition,
  type ComplianceFrameworkPaths,
  type ComplianceLiveCheck,
  type CompliancePolicyDocument,
  type CompliancePolicyRecordView,
  type CompliancePrivacyChecklistItemView,
  type CompliancePrivacyNoticeRecordView,
  type ComplianceReadiness,
  type ComplianceReadinessOptions,
  type ComplianceRecordsView,
  type ComplianceRoleRecordView,
  type ComplianceSection,
  type ComplianceSettingsView,
  type ComplianceStep,
  type ComplianceStepStatus,
  type ComplianceSubprocessorRecordView,
} from "./compliance-readiness.js";

/**
 * SOC 2 Trust Services Criteria readiness framework.
 *
 * The shared engine in `compliance-readiness.ts` parses repository artifacts,
 * evaluates live environment checks, and computes progress. This module only
 * defines SOC 2's artifact paths and its checklist narrative.
 */

export const SOC2_PATHS: ComplianceFrameworkPaths = {
  policiesDir: "policies",
  controlsFile: "controls.json",
  approvalsFile: "approvals.md",
  rolesFile: "roles-and-responsibilities.md",
  subprocessorFile: "subprocessor-register.md",
  privacyNoticeFile: "privacy-notice.md",
  baaFile: null,
  breachProcedureFile: null,
};

export function buildSoc2Sections(ctx: ComplianceFrameworkContext): ComplianceSection[] {
  const { artifacts, privacyViews, records } = ctx;
  const policiesApproved = artifacts.policies_approved;
  const policiesPending = artifacts.policies_pending;
  const policiesTotal =
    policiesPending !== null && policiesApproved !== null
      ? policiesPending + policiesApproved
      : null;

  const governanceApprovalStatus = policyApprovalStatus(ctx.policyViews);
  const rolesStatus = roleAssignmentStatus(ctx.roleViews);
  const rolesUnassigned = artifacts.roles_unassigned;

  const subprocessorsPending = artifacts.subprocessors_pending;
  const someSubprocessorsReviewed = ctx.subprocessorViews.subprocessors.some(
    (row) => row.reviewed,
  );
  const subprocessorStatus: ComplianceStepStatus =
    subprocessorsPending === null
      ? "todo"
      : subprocessorsPending === 0
        ? "done"
        : someSubprocessorsReviewed
          ? "in_progress"
          : "todo";

  const privacy = privacyViews.view;
  const privacyPending = privacy.pending_count;
  const privacyAnyChecked =
    privacy.checklist.some((item) => item.checked) || privacy.published;
  const privacyNoticeStatus: ComplianceStepStatus =
    privacy.published && privacyPending === 0
      ? "done"
      : privacyAnyChecked || (ctx.privacyNoticeExists && privacyViews.totalItems === 0)
        ? "in_progress"
        : "todo";

  const riskStatus: ComplianceStepStatus = ctx.riskAccepted ? "done" : "in_progress";

  const mfaStepStatus: ComplianceStepStatus = ctx.mfaReady
    ? "done"
    : ctx.requireMfaForAdmins || ctx.adminsWithSecondFactor > 0
      ? "in_progress"
      : "todo";

  const backupStepStatus: ComplianceStepStatus = ctx.backupsReady
    ? "done"
    : ctx.backupEnabled || ctx.backupCount > 0
      ? "in_progress"
      : "todo";

  const policySummary =
    artifacts.policies !== null && artifacts.controls !== null && artifacts.criteria !== null
      ? `${artifacts.policies} policies mapped to ${artifacts.controls} controls across ${artifacts.criteria} Trust Services Criteria.`
      : "Policy set and control mapping are maintained in compliance/controls.json.";

  const approvalsSummary =
    policiesTotal && policiesTotal > 0
      ? `${policiesApproved} of ${policiesTotal} policies have recorded management approval.`
      : "Record management approval for each policy below.";

  const rolesSummary =
    rolesUnassigned === null
      ? "Name an owner for every security role."
      : rolesUnassigned === 0
        ? "Every security role has a named owner."
        : `${rolesUnassigned} role${rolesUnassigned === 1 ? "" : "s"} still need a named owner.`;

  const subprocessorSummary =
    subprocessorsPending === null
      ? "Complete due diligence, DPAs, and transfer safeguards."
      : subprocessorsPending === 0
        ? "All subprocessor entries are complete."
        : `${subprocessorsPending} subprocessor row${subprocessorsPending === 1 ? "" : "s"} still have pending DPA, transfer, or security review items.`;

  const privacySummary =
    !ctx.privacyNoticeExists && privacy.checklist.length === 0 && !privacy.published
      ? "Finalize the privacy notice after legal review."
      : privacyPending === 0 && privacy.published
        ? "Privacy notice published and checklist complete."
        : privacyPending === 0
          ? "Internal checklist complete; publish and archive the notice."
          : `${privacyPending} checklist item${privacyPending === 1 ? "" : "s"} remain before publishing the privacy notice.`;

  const mfaSummary = ctx.requireMfaForAdmins
    ? `Admin MFA enforcement is on; ${ctx.adminsWithSecondFactor} of ${ctx.activeAdmins} active admins have MFA or a passkey enrolled.`
    : `Admin MFA enforcement is off; ${ctx.adminsWithSecondFactor} of ${ctx.activeAdmins} active admins have MFA or a passkey enrolled.`;

  return [
    {
      id: "governance",
      title: "Governance & policies",
      summary: "Approve the policy set, assign accountable owners, and accept residual risk.",
      steps: [
        {
          id: "governance-baseline",
          title: "Maintain the policy set and control mapping",
          description: policySummary,
          how: "Keep compliance/controls.json and compliance/control-matrix.md in sync as policies or controls change.",
          status:
            artifacts.policies !== null && artifacts.controls !== null && artifacts.criteria !== null
              ? "done"
              : "in_progress",
          control: "GOV-01",
          owner: "Security Owner",
          evidence: "compliance/controls.json",
        },
        {
          id: "governance-approvals",
          title: "Get management sign-off on the policy set",
          description: approvalsSummary,
          how: "Record each policy's management approval below — approver, approval date, and signed-record link. Approvals are stored encrypted at rest and no repository edits are required.",
          status: governanceApprovalStatus,
          control: "GOV-01",
          owner: "Management",
          evidence: "UI approvals record · compliance/approvals.md",
          action: "policies",
        },
        {
          id: "governance-roles",
          title: "Assign a named owner to every security role",
          description: rolesSummary,
          how: "Assign a named owner to every security role below. Assignments are stored encrypted at rest and override the repository baseline without editing files.",
          status: rolesStatus,
          control: "GOV-02",
          owner: "Management",
          evidence: "UI role assignments · compliance/roles-and-responsibilities.md",
          action: "roles",
        },
        {
          id: "governance-risk",
          title: "Approve and maintain the risk register",
          description: ctx.riskAccepted
            ? "Management has accepted the risk register; keep the assessment reviewed quarterly."
            : "The initial risk assessment and treatment plan is drafted and must be reviewed quarterly with management acceptance of High/Critical residual risks.",
          how: "Review the risk register and assessment, record management acceptance of High/Critical residual risks below, and schedule the quarterly risk review.",
          status: riskStatus,
          control: "GOV-04",
          owner: "Security Owner",
          evidence: "UI risk acceptance record · compliance/risk-register.json",
          action: "risk",
        },
      ],
    },
    {
      id: "access",
      title: "Access & identity",
      summary: "Keep identities unique, enforce second factors, review access, and protect encryption keys.",
      steps: [
        {
          id: "access-isolation",
          title: "Enforce least-privilege team isolation",
          description: "Portal users have explicit per-team memberships; non-super users only see and access their own teams.",
          how: "Assign memberships from Team → Users & permissions and review roles when people change teams.",
          status: "done",
          control: "ACC-03",
          owner: "Engineering Lead",
          evidence: "teams-app/ui/rbac.ts",
        },
        {
          id: "access-mfa",
          title: "Enforce MFA for all administrators",
          description: mfaSummary,
          how: "Enroll every admin in TOTP or a passkey under Account security, then turn on Admin MFA enforcement in Compliance settings.",
          status: mfaStepStatus,
          control: "ACC-02",
          owner: "Engineering Lead",
          evidence: "login and security event logs",
          action: "settings-mfa",
        },
        {
          id: "access-reviews",
          title: "Run quarterly access reviews",
          description: "Reconcile portal users, infrastructure access, source code access, and vendors on a quarterly cadence.",
          how: "Export the current account and role list from Team → Users & permissions (or run npm run access:review), revoke stale access, then record the completed review below with reviewer, date, and sign-off link.",
          status: ctx.taskStatus("access-reviews", "todo"),
          control: "ACC-05",
          owner: "Security Owner",
          evidence: "UI access review record · compliance/evidence/access-review-log.md",
          action: "task",
        },
        {
          id: "access-key-rotation",
          title: "Rotate the master key and record custody",
          description: "The key rotation tooling and runbook exist; the first production rotation and custody record still need to be executed.",
          how: "Run npm run key:rotate -- --dry-run then apply, store the recovery copy in your secret manager, then record the rotation, key fingerprints, and custody link below.",
          status: ctx.taskStatus("access-key-rotation", "todo"),
          control: "ACC-06",
          owner: "Security Owner",
          evidence: "UI key custody record · compliance/evidence/key-custody-log.md",
          action: "task",
        },
      ],
    },
    {
      id: "operations",
      title: "Monitoring, incidents & resilience",
      summary: "Route alerts to an on-call channel, exercise incident response, test restores, and test for weaknesses.",
      steps: [
        {
          id: "ops-alerts",
          title: "Route high-severity security alerts to on-call",
          description: ctx.alertConfigured
            ? `Security alert webhook is configured for ${ctx.alertMinSeverity} severity and above.`
            : "Security events are logged and hash-chained, but no alert webhook is configured yet.",
          how: "Add a security alert webhook in Compliance settings (or set TEAMS_SECURITY_ALERT_WEBHOOK) and load teams-app/ops/alert-rules.yml into your monitoring stack with an on-call notification channel.",
          status: ctx.alertConfigured ? "done" : "todo",
          control: "OPS-02",
          owner: "Operations Lead",
          evidence: "teams-app/ops/alert-rules.yml",
          action: "settings-alerts",
        },
        {
          id: "ops-incident",
          title: "Run an incident-response tabletop",
          description: "Exercise severity classification, roles, escalation, breach notification, and evidence capture as a team.",
          how: "Schedule the annual exercise using compliance/tabletop/ and record the completed date, participants, and lessons-learned link below.",
          status: ctx.taskStatus("ops-incident", "todo"),
          control: "OPS-03",
          owner: "Security Owner",
          evidence: "UI tabletop record · compliance/tabletop/",
          action: "task",
        },
        {
          id: "ops-backup",
          title: "Enable encrypted backups and offsite copies",
          description: ctx.backupsReady
            ? `${ctx.backupCount} encrypted backup archive${ctx.backupCount === 1 ? "" : "s"} are present in ${ctx.backupDir}.`
            : ctx.backupEnabled
              ? `Scheduled backups are enabled for ${ctx.backupDir}, but no archive has been created yet.`
              : "Backup tooling is built in, but scheduled encrypted backups are not configured.",
          how: "Enable scheduled backups in Compliance settings with an offsite-mounted directory (or set TEAMS_BACKUP_DIR / schedule npm run backup from cron/systemd), enable archive shipping, and verify the latest backup.",
          status: backupStepStatus,
          control: "OPS-04",
          owner: "Operations Lead",
          evidence: "compliance/evidence/restore-test-log.md",
          action: "settings-backups",
        },
        {
          id: "ops-drill",
          title: "Test restores and disaster recovery",
          description: "Monthly verification and drills prove backups are recoverable and document the recovery time.",
          how: "Use “Run restore drill now” below to verify the latest encrypted backup against a temporary restore (or run npm run backup:verify / npm run backup:drill), then record the result and link below.",
          status: ctx.taskStatus("ops-drill", "todo"),
          control: "OPS-04",
          owner: "Operations Lead",
          evidence: "UI restore drill record · compliance/evidence/restore-test-log.md",
          action: "restore-drill",
        },
        {
          id: "ops-ci",
          title: "Require CI verification and independent review",
          description: "The repository has verify, secret-scan, and dependency-scan workflows; hosted branch protection and one independent approval before merge must be enabled.",
          how: "Enable branch protection in the hosted CI requiring the verify gate, npm run scan, and at least one reviewer approval on every pull request, then record the setting and link below.",
          status: ctx.taskStatus("ops-ci", "in_progress"),
          control: "CHG-01, CHG-02, OPS-05",
          owner: "Engineering Lead",
          evidence: "UI CI review record · .github/workflows/verify.yml",
          action: "task",
        },
        {
          id: "ops-pentest",
          title: "Book the annual external penetration test",
          description: "An independent penetration test and container image scanning are required annually; remediation must be tracked to closure.",
          how: "Engage a qualified third party, add container image scanning to the build pipeline, track findings to closure, and record the engagement, report link, and remediation status below.",
          status: ctx.taskStatus("ops-pentest", "todo"),
          control: "OPS-05",
          owner: "Engineering Lead",
          evidence: "UI pentest record · penetration test report and remediation tickets",
          action: "task",
        },
      ],
    },
    {
      id: "privacy",
      title: "Privacy & vendors",
      summary: "Protect customer data at rest, publish the privacy notice, and close subprocessor due diligence.",
      steps: [
        {
          id: "privacy-encryption",
          title: "Encrypt customer data at rest and in transit",
          description: ctx.encryptionOk
            ? ctx.encryptionDetail
            : "Encryption is not configured for the current deployment.",
          how: "Keep TEAMS_SECRETS_KEY in a secret manager or 0600 key file, terminate TLS at the reverse proxy, and review encryption status at /api/data-protection/status.",
          status: ctx.encryptionOk ? "done" : "todo",
          control: "OPS-01",
          owner: "Engineering Lead",
          evidence: "compliance/data-map.md",
        },
        {
          id: "privacy-notice",
          title: "Finalize and publish the customer privacy notice",
          description: privacySummary,
          how: "Complete the checklist and publication details below; the notice text lives in compliance/privacy-notice.md for reference and does not need to be edited to record progress.",
          status: privacyNoticeStatus,
          control: "DATA-03",
          owner: "Privacy Owner",
          evidence: "UI privacy notice record · compliance/privacy-notice.md",
          action: "privacy-notice",
        },
        {
          id: "privacy-subprocessors",
          title: "Complete subprocessor due diligence and DPAs",
          description: subprocessorSummary,
          how: "Confirm DPAs, transfer safeguards, and security reports for each vendor, then mark the review complete below with reviewer, date, and evidence link.",
          status: subprocessorStatus,
          control: "GOV-05, P6",
          owner: "Security Owner",
          evidence: "UI vendor reviews · compliance/subprocessor-register.md",
          action: "subprocessors",
        },
        {
          id: "privacy-dsar",
          title: "Operate DSAR export/erasure and retention",
          description: "DSAR export/erasure and retention-purge tooling is implemented; requests and purge runs must be logged during the audit period.",
          how: "Use the member data export/erasure endpoints and retention purge jobs, and record each request outcome and review below with a link to the audit entry or register.",
          status: ctx.taskStatus("privacy-dsar", "in_progress"),
          control: "DATA-01, DATA-02",
          owner: "Privacy Owner",
          evidence: "UI DSAR record · compliance/dsar-register.md",
          action: "task",
        },
      ],
    },
    {
      id: "audit",
      title: "People, evidence & audit",
      summary: "Collect personnel evidence, operate the evidence calendar, and engage the independent auditor.",
      steps: [
        {
          id: "audit-people",
          title: "Collect HR, training, and policy attestations",
          description: "Onboarding/offboarding checklists, background checks where applicable, annual security/privacy training, and signed policy attestations must be on file.",
          how: "Complete the templates in compliance/templates/ and record the completion, personnel count, and HR/training evidence link below.",
          status: ctx.taskStatus("audit-people", "todo"),
          control: "GOV-03, DATA-03",
          owner: "Operations Lead",
          evidence: "UI HR/training record · compliance/evidence/hr-training-log.md",
          action: "task",
        },
        {
          id: "audit-evidence",
          title: "Operate the evidence calendar for the observation period",
          description: "Recurring evidence (monthly log and backup reviews, quarterly access and risk reviews, annual reviews) must be collected across the audit period.",
          how: "Follow compliance/evidence-calendar.md, store artifacts in an access-controlled system, and record the observation-period progress and evidence location below.",
          status: ctx.taskStatus("audit-evidence", "todo"),
          control: "All controls",
          owner: "Security Owner",
          evidence: "UI evidence record · compliance/evidence-calendar.md",
          action: "task",
        },
        {
          id: "audit-type2",
          title: "Engage an independent CPA for SOC 2 Type II",
          description: "Ready or not, a SOC 2 report requires an independent CPA firm to examine the system over an observation period. Nothing in this page or the repository is an audit opinion.",
          how: "After the controls are operating and evidence is being collected, engage a qualified CPA firm and record the engagement date and letter/report link below.",
          status: ctx.taskStatus("audit-type2", "todo"),
          control: "All controls",
          owner: "Management",
          evidence: "UI audit engagement record · audit engagement letter and report",
          action: "task",
        },
      ],
    },
  ];
}

export const SOC2_FRAMEWORK: ComplianceFrameworkDefinition = {
  id: "soc2",
  label: "SOC 2",
  pagePath: "/admin/compliance/soc2",
  apiBase: "/api/soc2",
  status: "not_certified",
  status_label: "SOC 2 Type II not yet certified",
  summary:
    "Technical controls are implemented and running; finish the governance, operational, privacy, and audit steps below, then operate the evidence cycle through an audit period.",
  disclaimer:
    "This readiness view is an internal checklist, not an audit opinion or a SOC 2 certification. A SOC 2 Type II report requires an independent CPA examination over an observation period.",
  privacyNoticeRecordKey: "privacy_notice",
  drillTaskId: "ops-drill",
  paths: SOC2_PATHS,
  buildSections: buildSoc2Sections,
};

/** Backward-compatible entry point used by the API route and existing tests. */
export function buildSoc2Readiness(options: ComplianceReadinessOptions = {}): ComplianceReadiness {
  return buildComplianceReadiness(SOC2_FRAMEWORK, options);
}

/** Backward-compatible policy reader. */
export function readSoc2PolicyDocument(
  id: string,
  complianceDir: string = DEFAULT_COMPLIANCE_DIR,
): CompliancePolicyDocument | null {
  return readFrameworkPolicyDocument(SOC2_PATHS, id, complianceDir);
}

// Legacy type aliases so existing imports keep working after the refactor.
export type Soc2StepStatus = ComplianceStepStatus;
export type Soc2ActionKind = ComplianceActionKind;
export type Soc2Step = ComplianceStep;
export type Soc2Section = ComplianceSection;
export type Soc2LiveCheck = ComplianceLiveCheck;
export type Soc2SettingsView = ComplianceSettingsView;
export type Soc2PolicyRecordView = CompliancePolicyRecordView;
export type Soc2PolicyDocument = CompliancePolicyDocument;
export type Soc2RoleRecordView = ComplianceRoleRecordView;
export type Soc2SubprocessorRecordView = ComplianceSubprocessorRecordView;
export type Soc2PrivacyChecklistItemView = CompliancePrivacyChecklistItemView;
export type Soc2PrivacyNoticeRecordView = CompliancePrivacyNoticeRecordView;
export type Soc2RecordsView = ComplianceRecordsView;
export type Soc2Readiness = ComplianceReadiness;
export type Soc2ReadinessOptions = ComplianceReadinessOptions;

// Kept for callers that referenced the default path constant.
export { DEFAULT_COMPLIANCE_DIR as DEFAULT_SOC2_COMPLIANCE_DIR };

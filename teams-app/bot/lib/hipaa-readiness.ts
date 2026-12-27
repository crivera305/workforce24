import {
  DEFAULT_COMPLIANCE_DIR,
  buildComplianceReadiness,
  policyApprovalStatus,
  readFrameworkPolicyDocument,
  roleAssignmentStatus,
  type ComplianceFrameworkContext,
  type ComplianceFrameworkDefinition,
  type ComplianceFrameworkPaths,
  type ComplianceLiveCheck,
  type CompliancePolicyDocument,
  type ComplianceReadiness,
  type ComplianceReadinessOptions,
  type ComplianceSection,
  type ComplianceStepStatus,
} from "./compliance-readiness.js";

/**
 * HIPAA (45 CFR Parts 160 and 164) readiness framework.
 *
 * Reuses the shared readiness engine, encrypted UI records, platform settings,
 * and live environment checks. HIPAA adds business associate agreement
 * tracking, breach-notification procedures, six-year documentation retention,
 * and its own policy/role artifacts under `compliance/hipaa/`.
 */

const HIPAA_RETENTION_MIN_DAYS = 6 * 365;

export const HIPAA_PATHS: ComplianceFrameworkPaths = {
  policiesDir: "hipaa/policies",
  controlsFile: "hipaa/controls.json",
  approvalsFile: "hipaa/approvals.md",
  rolesFile: "hipaa/roles-and-responsibilities.md",
  subprocessorFile: null,
  privacyNoticeFile: "hipaa/privacy-notice.md",
  baaFile: "hipaa/baa-register.md",
  breachProcedureFile: "hipaa/breach-response.md",
};

export function buildHipaaExtraLiveChecks(
  ctx: ComplianceFrameworkContext,
): ComplianceLiveCheck[] {
  const days = ctx.securityEventRetentionDays;
  const ok = days >= HIPAA_RETENTION_MIN_DAYS;
  return [
    {
      id: "security-event-retention",
      label: "Six-year documentation retention",
      ok,
      detail: ok
        ? `Security event retention is configured for ${days} days (at least six years).`
        : `Security event retention is ${days} day${days === 1 ? "" : "s"} (default 180). HIPAA requires six years for compliance documentation — set TEAMS_SECURITY_EVENT_RETENTION_DAYS=${HIPAA_RETENTION_MIN_DAYS} (or greater) and ship logs to a six-year archive.`,
    },
  ];
}

export function buildHipaaSections(ctx: ComplianceFrameworkContext): ComplianceSection[] {
  const { artifacts, privacyViews } = ctx;
  const policiesApproved = artifacts.policies_approved;
  const policiesPending = artifacts.policies_pending;
  const policiesTotal =
    policiesPending !== null && policiesApproved !== null
      ? policiesPending + policiesApproved
      : null;

  const governanceApprovalStatus = policyApprovalStatus(ctx.policyViews);
  const rolesStatus = roleAssignmentStatus(ctx.roleViews);
  const rolesUnassigned = artifacts.roles_unassigned;

  const privacy = privacyViews.view;
  const privacyPending = privacy.pending_count;
  const privacyAnyChecked =
    privacy.checklist.some((item) => item.checked) || privacy.published;
  const privacyStatus: ComplianceStepStatus =
    privacy.published && privacyPending === 0
      ? "done"
      : privacyAnyChecked || (ctx.privacyNoticeExists && privacyViews.totalItems === 0)
        ? "in_progress"
        : "todo";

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

  const baaPending = ctx.baaViews.pending;
  const someBaasExecuted = ctx.baaViews.baas.some((row) => row.executed);
  const baaStatus: ComplianceStepStatus =
    baaPending === null
      ? "todo"
      : baaPending === 0
        ? "done"
        : someBaasExecuted
          ? "in_progress"
          : "todo";

  const retentionCheck = ctx.liveCheck("security-event-retention");
  const retentionOk = Boolean(retentionCheck?.ok);

  const policySummary =
    artifacts.policies !== null && artifacts.controls !== null && artifacts.criteria !== null
      ? `${artifacts.policies} HIPAA policies mapped to ${artifacts.controls} controls across ${artifacts.criteria} rule areas.`
      : "HIPAA policy set and control mapping are maintained in compliance/hipaa/controls.json.";

  const approvalsSummary =
    policiesTotal && policiesTotal > 0
      ? `${policiesApproved} of ${policiesTotal} HIPAA policies have recorded management approval.`
      : "Record management approval for each HIPAA policy below.";

  const rolesSummary =
    rolesUnassigned === null
      ? "Name an owner for every HIPAA role."
      : rolesUnassigned === 0
        ? "Every HIPAA role has a named owner."
        : `${rolesUnassigned} HIPAA role${rolesUnassigned === 1 ? "" : "s"} still need a named owner.`;

  const baaSummary =
    baaPending === null
      ? "Track executed business associate agreements for every counterparty that handles ePHI."
      : baaPending === 0
        ? "Every required business associate agreement is recorded as executed."
        : `${baaPending} counterpart${baaPending === 1 ? "y" : "ies"} still need an executed BAA on file.`;

  const privacySummary =
    !ctx.privacyNoticeExists && privacy.checklist.length === 0 && !privacy.published
      ? "Finalize the Notice of Privacy Practices after legal review."
      : privacyPending === 0 && privacy.published
        ? "Notice of Privacy Practices published and checklist complete."
        : privacyPending === 0
          ? "Internal Notice of Privacy Practices checklist complete; publish and archive the notice."
          : `${privacyPending} Notice of Privacy Practices checklist item${privacyPending === 1 ? "" : "s"} remain before publishing.`;

  const mfaSummary = ctx.requireMfaForAdmins
    ? `Admin MFA enforcement is on; ${ctx.adminsWithSecondFactor} of ${ctx.activeAdmins} active admins have MFA or a passkey enrolled.`
    : `Admin MFA enforcement is off; ${ctx.adminsWithSecondFactor} of ${ctx.activeAdmins} active admins have MFA or a passkey enrolled.`;

  const retentionSummary =
    retentionCheck?.detail ??
    "HIPAA requires six years of retention for compliance documentation and audit evidence.";

  return [
    {
      id: "hipaa-governance",
      title: "Governance, policies & risk analysis",
      summary:
        "Approve the HIPAA policy set, name accountable HIPAA roles, and perform the ePHI risk analysis.",
      steps: [
        {
          id: "hipaa-controls",
          title: "Maintain the HIPAA control mapping and SOC 2 crosswalk",
          description: policySummary,
          how: "Keep compliance/hipaa/controls.json and compliance/hipaa/control-matrix.md in sync with 45 CFR Parts 160/164 and the shared SOC 2 technical controls.",
          status:
            artifacts.policies !== null && artifacts.controls !== null && artifacts.criteria !== null
              ? "done"
              : "in_progress",
          control: "HIP-01",
          owner: "Security Owner",
          evidence: "compliance/hipaa/controls.json",
        },
        {
          id: "hipaa-approvals",
          title: "Approve the HIPAA policy set",
          description: approvalsSummary,
          how: "Record management approval for each HIPAA policy below — approver, approval date, and signed-record link. Approvals are stored encrypted at rest and no repository edits are required.",
          status: governanceApprovalStatus,
          control: "HIP-02",
          owner: "Management",
          evidence: "UI HIPAA approvals record · compliance/hipaa/approvals.md",
          action: "policies",
        },
        {
          id: "hipaa-roles",
          title: "Assign HIPAA Security and Privacy Officer roles",
          description: rolesSummary,
          how: "Name a Security Officer, Privacy Officer, and supporting HIPAA roles below. Assignments are stored encrypted at rest and override the repository baseline.",
          status: rolesStatus,
          control: "HIP-03",
          owner: "Management",
          evidence: "UI role assignments · compliance/hipaa/roles-and-responsibilities.md",
          action: "roles",
        },
        {
          id: "hipaa-risk-analysis",
          title: "Complete the HIPAA risk analysis and management plan",
          description:
            "45 CFR 164.308(a)(1)(ii)(A)-(B) requires an accurate and thorough assessment of risks to ePHI and a risk management plan. The organizational risk register exists; the HIPAA ePHI analysis must be reviewed, signed, and tracked to closure.",
          how: "Review compliance/hipaa/risk-analysis.md against the data map, record the assessment completed by, date, and evidence link below.",
          status: ctx.taskStatus("hipaa-risk-analysis", "todo"),
          control: "HIP-04",
          owner: "Security Owner",
          evidence: "UI HIPAA risk analysis record · compliance/hipaa/risk-analysis.md",
          action: "task",
        },
      ],
    },
    {
      id: "hipaa-technical",
      title: "Technical safeguards (164.312)",
      summary:
        "Unique identities, MFA, encryption, audit controls, automatic logoff, integrity, and transmission security for ePHI.",
      steps: [
        {
          id: "hipaa-access-control",
          title: "Enforce unique user identification and least privilege",
          description:
            "Portal users have unique accounts and explicit per-team memberships; non-super users only see and access their own teams.",
          how: "Assign memberships from Team → Users & permissions and review roles when people change teams or leave. Document the emergency-access procedure and break-glass admin enrollment.",
          status: "done",
          control: "HIP-10",
          owner: "Engineering Lead",
          evidence: "teams-app/ui/rbac.ts · compliance/hipaa/roles-and-responsibilities.md",
        },
        {
          id: "hipaa-mfa",
          title: "Enforce MFA for all administrators",
          description: mfaSummary,
          how: "Enroll every admin in TOTP or a passkey under Account security, then turn on Admin MFA enforcement in Compliance settings.",
          status: mfaStepStatus,
          control: "HIP-11",
          owner: "Engineering Lead",
          evidence: "login and security event logs",
          action: "settings-mfa",
        },
        {
          id: "hipaa-encryption",
          title: "Encrypt ePHI at rest and in transit",
          description: ctx.encryptionOk
            ? ctx.encryptionDetail
            : "Encryption is not configured for the current deployment.",
          how: "Keep TEAMS_SECRETS_KEY in a secret manager or 0600 key file, terminate TLS at the reverse proxy, and review encryption status at /api/data-protection/status.",
          status: ctx.encryptionOk ? "done" : "todo",
          control: "HIP-12",
          owner: "Engineering Lead",
          evidence: "compliance/data-map.md · compliance/hipaa/policies/hipaa-security-rule-policy.md",
        },
        {
          id: "hipaa-audit-controls",
          title: "Maintain tamper-evident audit controls for ePHI access",
          description:
            "Authentication, RBAC, backup, key-management, and data-protection events are written to an encrypted, hash-chained security event log.",
          how: "Keep security event logging and alerting enabled, verify the event hash chain during monthly reviews, and retain events for six years (see the retention step below).",
          status: "done",
          control: "HIP-13",
          owner: "Operations Lead",
          evidence: "teams-app/bot/lib/security-events.ts · compliance/hipaa/evidence-calendar.md",
        },
        {
          id: "hipaa-session-timeouts",
          title: "Enforce automatic logoff and session timeouts",
          description:
            "Portal sessions enforce an absolute TTL and idle timeout, and logout, password change, disable, and offboarding revoke server-side sessions.",
          how: "Keep TEAMS_UI_SESSION_TTL_HOURS and TEAMS_UI_IDLE_TIMEOUT_MINUTES within policy and review them with the annual evaluation.",
          status: "done",
          control: "HIP-14",
          owner: "Engineering Lead",
          evidence: "teams-app/ui/sessions.ts · teams-app/ui/auth.ts",
        },
        {
          id: "hipaa-integrity-transmission",
          title: "Protect ePHI integrity and transmission security",
          description:
            "Stored data uses authenticated envelope encryption, audit logs are hash-chained, API responses set strict security headers, and TLS is terminated at the reverse proxy.",
          how: "Keep envelope encryption, hash-chain verification, CSP/security headers, and TLS termination enabled when changing deployment topology.",
          status: "done",
          control: "HIP-15",
          owner: "Engineering Lead",
          evidence: "teams-app/bot/lib/secrets-store.ts · teams-app/ui/http.ts",
        },
      ],
    },
    {
      id: "hipaa-admin",
      title: "Administrative safeguards (164.308)",
      summary:
        "Business associate agreements, workforce training, contingency planning, incident procedures, and annual evaluation.",
      steps: [
        {
          id: "hipaa-baas",
          title: "Execute business associate agreements with every counterparty",
          description: baaSummary,
          how: "Obtain and execute a BAA with each subprocessor that may create, receive, maintain, or transmit ePHI, and with each covered-entity customer before processing ePHI. Record the signatory, execution date, and evidence link below.",
          status: baaStatus,
          control: "HIP-20",
          owner: "Security Owner",
          evidence: "UI BAA records · compliance/hipaa/baa-register.md",
          action: "baas",
        },
        {
          id: "hipaa-training",
          title: "Train the workforce and apply sanctions policy",
          description:
            "Personnel with access to ePHI must receive HIPAA privacy/security training, acknowledge acceptable use, and be subject to documented sanctions for violations.",
          how: "Run onboarding and annual HIPAA training, collect attestations, apply the sanctions policy when needed, and record the completion, headcount, and evidence link below.",
          status: ctx.taskStatus("hipaa-training", "todo"),
          control: "HIP-21",
          owner: "Operations Lead",
          evidence: "UI HIPAA training record · compliance/hipaa/policies/hipaa-security-rule-policy.md",
          action: "task",
        },
        {
          id: "hipaa-backups",
          title: "Maintain an encrypted ePHI backup and contingency plan",
          description: ctx.backupsReady
            ? `${ctx.backupCount} encrypted backup archive${ctx.backupCount === 1 ? "" : "s"} are present in ${ctx.backupDir}.`
            : ctx.backupEnabled
              ? `Scheduled backups are enabled for ${ctx.backupDir}, but no archive has been created yet.`
              : "Backup tooling is built in, but scheduled encrypted backups are not configured.",
          how: "Enable scheduled backups in Compliance settings with an offsite-mounted directory (or set TEAMS_BACKUP_DIR), enable archive shipping, and verify the latest backup.",
          status: backupStepStatus,
          control: "HIP-22",
          owner: "Operations Lead",
          evidence: "compliance/evidence/restore-test-log.md",
          action: "settings-backups",
        },
        {
          id: "hipaa-drill",
          title: "Test restores and contingency operations",
          description:
            "Regular restore drills prove encrypted backups are recoverable and document recovery time and data criticality.",
          how: "Use “Run restore drill now” below to verify the latest encrypted backup against a temporary restore, then record the result and link below.",
          status: ctx.taskStatus("hipaa-drill", "todo"),
          control: "HIP-23",
          owner: "Operations Lead",
          evidence: "UI restore drill record · compliance/evidence/restore-test-log.md",
          action: "restore-drill",
        },
        {
          id: "hipaa-monitoring",
          title: "Route security alerts to on-call",
          description: ctx.alertConfigured
            ? `Security alert webhook is configured for ${ctx.alertMinSeverity} severity and above.`
            : "Security events are logged and hash-chained, but no alert webhook is configured yet.",
          how: "Add a security alert webhook in Compliance settings (or set TEAMS_SECURITY_ALERT_WEBHOOK) and load teams-app/ops/alert-rules.yml into your monitoring stack with an on-call notification channel.",
          status: ctx.alertConfigured ? "done" : "todo",
          control: "HIP-24",
          owner: "Operations Lead",
          evidence: "teams-app/ops/alert-rules.yml",
          action: "settings-alerts",
        },
        {
          id: "hipaa-evaluation",
          title: "Perform the annual HIPAA evaluation",
          description:
            "45 CFR 164.308(a)(8) requires periodic technical and non-technical evaluation of safeguards after environmental or operational changes.",
          how: "Schedule and complete the annual evaluation, document findings and remediation, and record the completed by, date, and evidence link below.",
          status: ctx.taskStatus("hipaa-evaluation", "todo"),
          control: "HIP-25",
          owner: "Security Owner",
          evidence: "UI HIPAA evaluation record · compliance/hipaa/evidence-calendar.md",
          action: "task",
        },
      ],
    },
    {
      id: "hipaa-breach",
      title: "Breach notification (164.400–414)",
      summary:
        "Assess breaches using the four-factor risk assessment, notify individuals within 60 days, notify HHS, and involve media for large breaches.",
      steps: [
        {
          id: "hipaa-breach-procedure",
          title: "Maintain the breach risk assessment and notification procedure",
          description:
            "The breach response procedure covers the four-factor risk assessment, 60-day individual notice, HHS notification, media notice for 500+ residents of a state, and documentation.",
          how: "Keep compliance/hipaa/breach-response.md and compliance/hipaa/templates/breach-risk-assessment.md current and aligned with the incident response runbook.",
          status: ctx.breachProcedureExists ? "done" : "todo",
          control: "HIP-30",
          owner: "Privacy Owner",
          evidence: "compliance/hipaa/breach-response.md",
        },
        {
          id: "hipaa-breach-tabletop",
          title: "Exercise the breach notification tabletop",
          description:
            "Walk through severity classification, the four-factor risk assessment, notification deadlines, roles, and evidence capture.",
          how: "Schedule the annual exercise, complete the breach risk assessment template for the scenario, and record the date, participants, and lessons-learned link below.",
          status: ctx.taskStatus("hipaa-breach-tabletop", "todo"),
          control: "HIP-31",
          owner: "Security Owner",
          evidence: "UI tabletop record · compliance/hipaa/templates/breach-risk-assessment.md",
          action: "task",
        },
        {
          id: "hipaa-breach-register",
          title: "Operate the breach register and notification evidence",
          description:
            "Breach determinations, notifications, and supporting evidence must be logged and retained for six years.",
          how: "Record each incident or breach assessment outcome in compliance/hipaa/evidence/breach-log.md, then record the review date, reviewer, and evidence link below.",
          status: ctx.taskStatus("hipaa-breach-register", "in_progress"),
          control: "HIP-32",
          owner: "Privacy Owner",
          evidence: "UI breach register record · compliance/hipaa/evidence/breach-log.md",
          action: "task",
        },
      ],
    },
    {
      id: "hipaa-privacy",
      title: "Privacy Rule & individual rights",
      summary:
        "Publish the Notice of Privacy Practices and operate patient/individual rights workflows.",
      steps: [
        {
          id: "hipaa-npp",
          title: "Finalize and publish the Notice of Privacy Practices",
          description: privacySummary,
          how: "Complete the Notice of Privacy Practices checklist and publication details below; the notice text lives in compliance/hipaa/privacy-notice.md for reference.",
          status: privacyStatus,
          control: "HIP-40",
          owner: "Privacy Owner",
          evidence: "UI HIPAA privacy notice record · compliance/hipaa/privacy-notice.md",
          action: "privacy-notice",
        },
        {
          id: "hipaa-individual-rights",
          title: "Operate individual rights: access, amendment, and accounting of disclosures",
          description:
            "DSAR export/erasure tooling and the privacy audit trail exist; HIPAA access, amendment, and accounting-of-disclosures requests must be handled within policy timelines and logged.",
          how: "Use the member data export/erasure endpoints and privacy audit trail, record each request outcome and response deadline, and record the review with an evidence link below.",
          status: ctx.taskStatus("hipaa-individual-rights", "in_progress"),
          control: "HIP-41",
          owner: "Privacy Owner",
          evidence: "UI HIPAA rights record · compliance/dsar-register.md",
          action: "task",
        },
      ],
    },
    {
      id: "hipaa-records",
      title: "Documentation, retention & evidence",
      summary:
        "Retain HIPAA documentation for six years, operate the evidence calendar, and keep the program reviewed.",
      steps: [
        {
          id: "hipaa-retention",
          title: "Retain compliance documentation and ePHI logs for six years",
          description: retentionSummary,
          how: "Set TEAMS_SECURITY_EVENT_RETENTION_DAYS=2190 (or higher) or ship the security event log to a six-year archive, and retain policies, BAAs, breach logs, training records, and evaluations for six years from creation or last effective date.",
          status: retentionOk ? "done" : "todo",
          control: "HIP-50",
          owner: "Security Owner",
          evidence: "TEAMS_SECURITY_EVENT_RETENTION_DAYS · compliance/hipaa/policies/hipaa-records-retention-policy.md",
        },
        {
          id: "hipaa-evidence",
          title: "Operate the HIPAA evidence calendar",
          description:
            "Recurring evidence (training, risk analysis, access reviews, breach tabletop, evaluation, retention checks) must be collected and retained across the six-year retention period.",
          how: "Follow compliance/hipaa/evidence-calendar.md, store artifacts in an access-controlled system, and record the review progress and evidence location below.",
          status: ctx.taskStatus("hipaa-evidence", "todo"),
          control: "HIP-51",
          owner: "Security Owner",
          evidence: "UI HIPAA evidence record · compliance/hipaa/evidence-calendar.md",
          action: "task",
        },
      ],
    },
  ];
}

export const HIPAA_FRAMEWORK: ComplianceFrameworkDefinition = {
  id: "hipaa",
  label: "HIPAA",
  pagePath: "/admin/compliance/hipaa",
  apiBase: "/api/hipaa",
  status: "not_attested",
  status_label: "HIPAA readiness — no OCR certification exists",
  summary:
    "Shared SOC 2 technical safeguards cover most of the Security Rule; finish the HIPAA policy approvals, BAA register, risk analysis, breach procedures, and six-year retention steps below.",
  disclaimer:
    "This readiness view is an internal checklist, not a legal opinion or HIPAA attestation. HIPAA has no OCR certification; compliance depends on operating safeguards, executing BAAs, and retaining evidence.",
  privacyNoticeRecordKey: "hipaa_privacy_notice",
  drillTaskId: "hipaa-drill",
  paths: HIPAA_PATHS,
  buildSections: buildHipaaSections,
  buildExtraLiveChecks: buildHipaaExtraLiveChecks,
};

export function buildHipaaReadiness(options: ComplianceReadinessOptions = {}): ComplianceReadiness {
  return buildComplianceReadiness(HIPAA_FRAMEWORK, options);
}

export function readHipaaPolicyDocument(
  id: string,
  complianceDir: string = DEFAULT_COMPLIANCE_DIR,
): CompliancePolicyDocument | null {
  return readFrameworkPolicyDocument(HIPAA_PATHS, id, complianceDir);
}

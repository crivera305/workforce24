import {
  listDataProtectionAudit,
} from "./data-protection-audit.js";
import {
  loadRetentionPolicy,
  readLastRetentionPurge,
} from "./data-retention.js";
import {
  countConfigAudit,
  listConfigAudit,
} from "./config-audit.js";
import { loadGovernancePolicy } from "./governance-policy.js";
import { loadPiiRedactionPolicy } from "./pii-redaction.js";
import { loadPlatformSettings } from "./platform-settings.js";
import type { PortalUserSummary } from "./portal-users.js";
import { currentTeamId } from "./paths.js";
import {
  getSecurityAlertStatus,
  verifySecurityEventChain,
} from "./security-events.js";
import { getStateEncryptionStatus } from "./state-encryption.js";
import { listTeamUsers, readTeam, getSecretStatus } from "./team-settings.js";
import { listWorkflows, readWorkflow } from "./team.js";
import { normalizeWorkflowSteps } from "./workflow-steps.js";
import { listPendingApprovalsForTeam } from "./workflow-approvals.js";
import { summarizeWorkflowGovernance } from "./workflow-governance.js";

/**
 * One-click governance evidence report.
 *
 * Packages live, verifiable workspace controls into a single downloadable JSON
 * artifact for security reviews and internal audits: access control, second
 * factors, encryption, secret configuration (names only, never values), data
 * retention, PII redaction, policy-as-code, workflow approval gates, and the
 * append-only audit trails. Paired with an explicit "controls, not certified"
 * statement so evidence gathering never implies an attestation we do not hold.
 */

export const GOVERNANCE_REPORT_FORMAT = "workforce24-teams/governance-evidence";
export const GOVERNANCE_REPORT_VERSION = 1;
export const GOVERNANCE_DISCLAIMER =
  "Workforce24 Teams includes these governance controls on every install. " +
  "This report is generated from the live workspace configuration and audit logs. " +
  "Workforce24 Teams maintains a SOC 2 control program and HIPAA readiness program, " +
  "but is not SOC 2 certified or HIPAA certified; this report is not an attestation.";

export type GovernanceEvidenceReport = {
  format: typeof GOVERNANCE_REPORT_FORMAT;
  version: typeof GOVERNANCE_REPORT_VERSION;
  generated_at: string;
  team: { id: string; name: string; description: string };
  disclaimer: string;
  certifications: { soc2: "not_certified"; hipaa: "not_certified" };
  controls: {
    access_control: {
      rbac_enforced: true;
      team_users: { total: number; admins: number; members: number };
      portal_accounts: {
        total: number;
        admins: number;
        members: number;
        mfa_enabled: number;
        passkeys_registered: number;
      };
      accounts: Array<{
        username: string;
        name: string;
        role: string;
        disabled: boolean;
        mfa_enabled: boolean;
        passkey_count: number;
      }>;
      admin_mfa_required: boolean;
    };
    encryption: ReturnType<typeof getStateEncryptionStatus>;
    secrets: {
      configured_keys: string[];
      configured_count: number;
      values_included: false;
    };
    data_protection: {
      retention: ReturnType<typeof loadRetentionPolicy>;
      last_retention_purge: ReturnType<typeof readLastRetentionPurge>;
      pii_redaction: ReturnType<typeof loadPiiRedactionPolicy>;
    };
    policy_as_code: ReturnType<typeof loadGovernancePolicy>;
    workflows: {
      total: number;
      approval_gated: number;
      write_steps: number;
      gated_write_steps: number;
      items: Array<{
        id: string;
        name: string;
        approval_gate: boolean;
        write_steps: number;
        gated_write_steps: number;
      }>;
    };
    approvals: { pending: number };
    audit_trail: {
      config_audit_entries: number;
      recent_config_changes: Array<{
        at: string;
        action: string;
        entity_type: string;
        entity_id: string | null;
        actor: string | null;
        summary: string | null;
      }>;
      data_protection_entries: number;
      security_events: ReturnType<typeof verifySecurityEventChain>;
      security_alerts_configured: boolean;
      security_alert_min_severity: string;
    };
  };
};

export type BuildGovernanceReportOptions = {
  teamId?: string;
  portalUsers?: PortalUserSummary[];
  now?: Date;
};

function configuredSecretKeys(): string[] {
  const status = getSecretStatus() as Record<string, unknown>;
  return Object.keys(status)
    .filter((key) => !key.endsWith("_VALUE"))
    .filter((key) => status[key] === true)
    .sort();
}

export function buildGovernanceEvidenceReport(
  opts: BuildGovernanceReportOptions = {},
): GovernanceEvidenceReport {
  const teamId = opts.teamId ?? currentTeamId();
  const now = opts.now ?? new Date();
  const team = readTeam();
  const teamUsers = listTeamUsers();
  const workflowDefs = listWorkflows();
  const policy = loadGovernancePolicy(teamId);

  const accountRows = (opts.portalUsers ?? [])
    .filter(
      (u) =>
        u.super_admin || (Array.isArray(u.teams) && u.teams.some((t) => t.team_id === teamId)),
    )
    .map((u) => {
      const membership = Array.isArray(u.teams)
        ? u.teams.find((t) => t.team_id === teamId)
        : undefined;
      const role = membership?.role ?? (u.super_admin ? "super_admin" : u.role);
      return {
        username: u.username,
        name: u.name,
        role,
        disabled: Boolean(u.disabled),
        mfa_enabled: Boolean(u.mfa_enabled),
        passkey_count: Number(u.passkey_count) || 0,
      };
    })
    .sort((a, b) => a.username.localeCompare(b.username));

  const workflowItems = workflowDefs.map((wf) => {
    let summary = { approval_gate: false, write_steps: 0, gated_write_steps: 0 };
    try {
      const full = readWorkflow(wf.id);
      summary = summarizeWorkflowGovernance(normalizeWorkflowSteps(full), policy);
    } catch {
      // Keep the workflow listed even if its config cannot be read right now.
    }
    return {
      id: wf.id,
      name: wf.name,
      approval_gate: summary.approval_gate,
      write_steps: summary.write_steps,
      gated_write_steps: summary.gated_write_steps,
    };
  });

  const platformSettings = loadPlatformSettings().settings;
  const alertStatus = getSecurityAlertStatus();
  const configuredKeys = configuredSecretKeys();
  const dataProtectionEntries = listDataProtectionAudit(500, { teamId });
  const recentConfig = listConfigAudit(25, { teamId }).map((entry) => ({
    at: entry.at,
    action: entry.action,
    entity_type: entry.entity_type,
    entity_id: entry.entity_id,
    actor: entry.actor?.username ?? null,
    summary: entry.summary ?? null,
  }));

  return {
    format: GOVERNANCE_REPORT_FORMAT,
    version: GOVERNANCE_REPORT_VERSION,
    generated_at: now.toISOString(),
    team: {
      id: team.id,
      name: team.name,
      description: team.description ?? "",
    },
    disclaimer: GOVERNANCE_DISCLAIMER,
    certifications: { soc2: "not_certified", hipaa: "not_certified" },
    controls: {
      access_control: {
        rbac_enforced: true,
        team_users: {
          total: teamUsers.length,
          admins: teamUsers.filter((u) => u.role === "team_admin").length,
          members: teamUsers.filter((u) => u.role !== "team_admin").length,
        },
        portal_accounts: {
          total: accountRows.length,
          admins: accountRows.filter((u) => u.role === "team_admin" || u.role === "super_admin")
            .length,
          members: accountRows.filter((u) => u.role !== "team_admin" && u.role !== "super_admin")
            .length,
          mfa_enabled: accountRows.filter((u) => u.mfa_enabled).length,
          passkeys_registered: accountRows.reduce((sum, u) => sum + u.passkey_count, 0),
        },
        accounts: accountRows,
        admin_mfa_required: Boolean(platformSettings.admin_mfa_required),
      },
      encryption: getStateEncryptionStatus(),
      secrets: {
        configured_keys: configuredKeys,
        configured_count: configuredKeys.length,
        values_included: false,
      },
      data_protection: {
        retention: loadRetentionPolicy(teamId),
        last_retention_purge: readLastRetentionPurge(teamId),
        pii_redaction: loadPiiRedactionPolicy(teamId),
      },
      policy_as_code: policy,
      workflows: {
        total: workflowItems.length,
        approval_gated: workflowItems.filter((w) => w.approval_gate).length,
        write_steps: workflowItems.reduce((sum, w) => sum + w.write_steps, 0),
        gated_write_steps: workflowItems.reduce((sum, w) => sum + w.gated_write_steps, 0),
        items: workflowItems,
      },
      approvals: { pending: listPendingApprovalsForTeam().length },
      audit_trail: {
        config_audit_entries: countConfigAudit(teamId),
        recent_config_changes: recentConfig,
        data_protection_entries: dataProtectionEntries.length,
        security_events: verifySecurityEventChain(),
        security_alerts_configured: alertStatus.configured,
        security_alert_min_severity: alertStatus.min_severity,
      },
    },
  };
}

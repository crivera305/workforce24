import { appendDataProtectionAudit } from "../../bot/lib/data-protection-audit.js";
import type { PortalUserSummary } from "../../bot/lib/portal-users.js";
import { recordSecurityEvent } from "../../bot/lib/security-events.js";
import {
  buildFrameworkReadiness,
  getComplianceFramework,
  readFrameworkCompliancePolicy,
  type ComplianceFrameworkId,
} from "../../bot/lib/compliance-frameworks.js";
import { readBody, safeErrorMessage, sendJson, type Json, type RouteContext } from "../http.js";

const COMPLIANCE_API_PATH_RE = /^\/api\/(soc2|hipaa)(?:\/.*)?$/;
const POLICY_SUBPATH_RE = /^policies\/([a-z0-9][a-z0-9-]*)$/;

function changedSettingKeys(before: object, after: object): string[] {
  const beforeObj = before as Record<string, unknown>;
  const afterObj = after as Record<string, unknown>;
  return Object.keys(afterObj)
    .filter((key) => key in beforeObj && beforeObj[key] !== afterObj[key])
    .sort();
}

function settingsAuditSummary(settings: object): Record<string, unknown> {
  const values = settings as Record<string, unknown>;
  return {
    admin_mfa_required: Boolean(values.admin_mfa_required),
    security_alert_webhook_configured: Boolean(
      String(values.security_alert_webhook ?? "").trim(),
    ),
    security_alert_min_severity: values.security_alert_min_severity ?? null,
    backup_enabled: Boolean(values.backup_enabled),
    backup_directory: values.backup_directory ?? null,
    backup_interval_hours: values.backup_interval_hours ?? null,
    backup_keep: values.backup_keep ?? null,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function recordSections(patch: unknown): string[] {
  if (!isPlainObject(patch)) return [];
  return Object.keys(patch).sort();
}

/**
 * Maps the framework-neutral records payload used by the UI onto the storage
 * record key for that framework (e.g. the HIPAA Notice of Privacy Practices
 * writes to `hipaa_privacy_notice` instead of overwriting the SOC 2 notice).
 */
function mapRecordsPatchForFramework(
  frameworkId: ComplianceFrameworkId,
  patch: unknown,
): unknown {
  if (!isPlainObject(patch)) return patch;
  const framework = getComplianceFramework(frameworkId);
  const key = framework?.privacyNoticeRecordKey ?? "privacy_notice";
  if (key === "privacy_notice" || !("privacy_notice" in patch)) return patch;
  const out: Record<string, unknown> = {};
  for (const [section, value] of Object.entries(patch)) {
    if (section === "privacy_notice") out[key] = value;
    else out[section] = value;
  }
  return out;
}

export async function handleComplianceRoutes({
  req,
  res,
  pathname,
  session,
  portalUsers,
  compliance,
}: RouteContext): Promise<boolean> {
  const match = COMPLIANCE_API_PATH_RE.exec(pathname);
  if (!match) return false;
  const frameworkId = match[1] as ComplianceFrameworkId;
  const framework = getComplianceFramework(frameworkId);
  if (!framework) return false;

  const normalizedPath = pathname.replace(/\/+$/, "") || "/";
  const apiBase = `/api/${frameworkId}`;
  const subPath = normalizedPath.slice(apiBase.length).replace(/^\/+/, "");

  const isReadPath = subPath === "" || subPath === "readiness";
  const isPolicyPath = subPath === "policies" || subPath.startsWith("policies/");
  const isSettingsPath = subPath === "settings";
  const isRecordsPath = subPath === "records";
  const isBackupRunPath = subPath === "backups/run";
  const isBackupDrillPath = subPath === "backups/drill";
  const isKnownPath =
    isReadPath ||
    isPolicyPath ||
    isSettingsPath ||
    isRecordsPath ||
    isBackupRunPath ||
    isBackupDrillPath;
  if (!isKnownPath) return false;

  if (isPolicyPath) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
  } else if (isBackupRunPath || isBackupDrillPath) {
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
  } else if (
    (isSettingsPath || isRecordsPath) &&
    (req.method === "PATCH" || req.method === "PUT")
  ) {
    // Writable branch handled below.
  } else if (req.method !== "GET" && req.method !== "HEAD") {
    sendJson(res, 405, { error: "method_not_allowed" });
    return true;
  }

  if (!session?.superAdmin) {
    sendJson(res, 403, {
      error: `Only a platform administrator can view or change ${framework.label} settings.`,
      code: "forbidden",
    });
    return true;
  }

  if (isPolicyPath) {
    const policyMatch = POLICY_SUBPATH_RE.exec(subPath);
    if (!policyMatch) {
      sendJson(res, 400, {
        error: `Choose a policy from the ${framework.label} readiness page.`,
        code: "invalid_policy_id",
      });
      return true;
    }
    const policy = readFrameworkCompliancePolicy(frameworkId, policyMatch[1]);
    if (!policy) {
      sendJson(res, 404, { error: "Policy not found.", code: "policy_not_found" });
      return true;
    }
    sendJson(res, 200, { policy });
    return true;
  }

  if (!compliance) {
    sendJson(res, 503, {
      error: "Compliance settings are not available in this process.",
      code: "compliance_unavailable",
    });
    return true;
  }

  let users: PortalUserSummary[] = [];
  try {
    users = portalUsers?.list() ?? [];
  } catch {
    // Readiness still renders without live account data.
  }

  const actor = {
    id: session.userId,
    username: session.username,
    role: session.role,
  };
  const source = `ui.${frameworkId}`;

  const buildPayload = (): Json => {
    const view = compliance.getSettings();
    const recordsView = compliance.getRecords();
    return buildFrameworkReadiness(frameworkId, {
      users,
      settings: {
        admin_mfa_required: view.admin_mfa_required,
        security_alert_webhook: view.security_alert_webhook,
        security_alert_min_severity: view.security_alert_min_severity,
        backup_enabled: view.backup_enabled,
        backup_directory: view.backup_directory,
        backup_interval_hours: view.backup_interval_hours,
        backup_keep: view.backup_keep,
      },
      settingsStored: view.stored,
      settingsUpdatedAt: view.updated_at,
      defaultBackupDirectory: view.default_backup_directory,
      records: recordsView.records,
      recordsStored: recordsView.stored,
      recordsUpdatedAt: recordsView.updated_at,
    }) as unknown as Json;
  };

  if (isBackupRunPath && req.method === "POST") {
    if (!compliance.getSettings().backup_enabled) {
      sendJson(res, 400, {
        error: "Enable encrypted backups and save your settings before running a backup.",
      });
      return true;
    }
    try {
      const summary = compliance.runBackupNow();
      sendJson(res, 200, {
        ok: true,
        backup: summary as unknown as Json,
        ...(buildPayload() as Record<string, unknown>),
      });
    } catch (err) {
      const message = safeErrorMessage(err);
      if (/already running/i.test(message)) {
        sendJson(res, 409, { error: message, code: "backup_in_progress" });
      } else {
        sendJson(res, 400, { error: message, code: "backup_failed" });
      }
    }
    return true;
  }

  if (isBackupDrillPath && req.method === "POST") {
    try {
      const result = compliance.runBackupDrill({ actor, taskId: framework.drillTaskId });
      sendJson(res, 200, {
        ok: true,
        drill: result.drill as unknown as Json,
        ...(buildPayload() as Record<string, unknown>),
      });
    } catch (err) {
      const message = safeErrorMessage(err);
      if (/already running/i.test(message)) {
        sendJson(res, 409, { error: message, code: "drill_in_progress" });
      } else {
        sendJson(res, 400, { error: message, code: "drill_failed" });
      }
    }
    return true;
  }

  if (isSettingsPath && (req.method === "PATCH" || req.method === "PUT")) {
    let body: unknown;
    try {
      body = await readBody(req);
    } catch {
      sendJson(res, 400, { error: "Invalid request body." });
      return true;
    }
    try {
      const result = compliance.updateSettings(body);
      const changed = changedSettingKeys(result.previous, result.settings);
      try {
        appendDataProtectionAudit({
          action: "compliance.settings_updated",
          subject_type: "platform_settings",
          details: {
            changed,
            ...settingsAuditSummary(result.settings),
          },
          actor,
        });
      } catch {
        // Audit logging is best-effort; the settings were already saved.
      }
      try {
        recordSecurityEvent({
          event: "security.compliance_settings_updated",
          level: "info",
          severity: "medium",
          source,
          message: "Platform compliance settings updated",
          actor,
          details: {
            changed,
            ...settingsAuditSummary(result.settings),
          },
        });
      } catch {
        // Security event capture is best-effort; the settings were already saved.
      }
      sendJson(res, 200, {
        ok: true,
        changed,
        ...(buildPayload() as Record<string, unknown>),
      });
    } catch (err) {
      sendJson(res, 400, { error: safeErrorMessage(err), code: "invalid_settings" });
    }
    return true;
  }

  if (isRecordsPath && (req.method === "PATCH" || req.method === "PUT")) {
    let body: unknown;
    try {
      body = await readBody(req);
    } catch {
      sendJson(res, 400, { error: "Invalid request body." });
      return true;
    }
    try {
      const result = compliance.updateRecords(mapRecordsPatchForFramework(frameworkId, body));
      const sections = recordSections(body);
      try {
        appendDataProtectionAudit({
          action: "compliance.records_updated",
          subject_type: "compliance_records",
          details: {
            sections,
            policy_approvals: Object.keys(result.records.policy_approvals).length,
            role_assignments: Object.keys(result.records.role_assignments).length,
            baas: Object.keys(result.records.baas).length,
            tasks: Object.keys(result.records.tasks).length,
          },
          actor,
        });
      } catch {
        // Audit logging is best-effort; the records were already saved.
      }
      try {
        recordSecurityEvent({
          event: "security.compliance_records_updated",
          level: "info",
          severity: "medium",
          source,
          message: "Compliance records updated",
          actor,
          details: { sections },
        });
      } catch {
        // Security event capture is best-effort; the records were already saved.
      }
      sendJson(res, 200, {
        ok: true,
        changed_sections: sections,
        ...(buildPayload() as Record<string, unknown>),
      });
    } catch (err) {
      sendJson(res, 400, { error: safeErrorMessage(err), code: "invalid_records" });
    }
    return true;
  }

  sendJson(res, 200, buildPayload());
  return true;
}

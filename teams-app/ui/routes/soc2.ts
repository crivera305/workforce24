import { appendDataProtectionAudit } from "../../bot/lib/data-protection-audit.js";
import type { PortalUserSummary } from "../../bot/lib/portal-users.js";
import { recordSecurityEvent } from "../../bot/lib/security-events.js";
import { buildSoc2Readiness, readSoc2PolicyDocument } from "../../bot/lib/soc2-readiness.js";
import { readBody, safeErrorMessage, sendJson, type Json, type RouteContext } from "../http.js";

const SETTINGS_PATH = "/api/soc2/settings";
const RECORDS_PATH = "/api/soc2/records";
const BACKUPS_RUN_PATH = "/api/soc2/backups/run";
const BACKUPS_DRILL_PATH = "/api/soc2/backups/drill";
const POLICIES_PREFIX = "/api/soc2/policies/";
const POLICY_PATH_RE = /^\/api\/soc2\/policies\/([a-z0-9][a-z0-9-]*)$/;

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

export async function handleSoc2Routes({
  req,
  res,
  pathname,
  session,
  portalUsers,
  compliance,
}: RouteContext): Promise<boolean> {
  const isReadPath = pathname === "/api/soc2" || pathname === "/api/soc2/readiness";
  const isPolicyPath = pathname.startsWith(POLICIES_PREFIX) || pathname === "/api/soc2/policies";
  const isKnownPath =
    isReadPath ||
    isPolicyPath ||
    pathname === SETTINGS_PATH ||
    pathname === RECORDS_PATH ||
    pathname === BACKUPS_RUN_PATH ||
    pathname === BACKUPS_DRILL_PATH;
  if (!isKnownPath) return false;

  if (isPolicyPath) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
  } else if (pathname === BACKUPS_RUN_PATH || pathname === BACKUPS_DRILL_PATH) {
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
  } else if (
    (pathname === SETTINGS_PATH || pathname === RECORDS_PATH) &&
    (req.method === "PATCH" || req.method === "PUT")
  ) {
    // Writable branch handled below.
  } else if (req.method !== "GET" && req.method !== "HEAD") {
    sendJson(res, 405, { error: "method_not_allowed" });
    return true;
  }

  if (!session?.superAdmin) {
    sendJson(res, 403, {
      error: "Only a platform administrator can view or change SOC 2 settings.",
      code: "forbidden",
    });
    return true;
  }

  if (isPolicyPath) {
    const match = POLICY_PATH_RE.exec(pathname);
    if (!match) {
      sendJson(res, 400, {
        error: "Choose a policy from the SOC 2 readiness page.",
        code: "invalid_policy_id",
      });
      return true;
    }
    const policy = readSoc2PolicyDocument(match[1]);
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

  const buildPayload = (): Json => {
    const view = compliance.getSettings();
    const recordsView = compliance.getRecords();
    return buildSoc2Readiness({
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

  if (pathname === BACKUPS_RUN_PATH && req.method === "POST") {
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

  if (pathname === BACKUPS_DRILL_PATH && req.method === "POST") {
    try {
      const result = compliance.runBackupDrill({ actor });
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

  if (pathname === SETTINGS_PATH && (req.method === "PATCH" || req.method === "PUT")) {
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
          source: "ui.soc2",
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

  if (pathname === RECORDS_PATH && (req.method === "PATCH" || req.method === "PUT")) {
    let body: unknown;
    try {
      body = await readBody(req);
    } catch {
      sendJson(res, 400, { error: "Invalid request body." });
      return true;
    }
    try {
      const result = compliance.updateRecords(body);
      const sections = recordSections(body);
      try {
        appendDataProtectionAudit({
          action: "compliance.records_updated",
          subject_type: "compliance_records",
          details: {
            sections,
            policy_approvals: Object.keys(result.records.policy_approvals).length,
            role_assignments: Object.keys(result.records.role_assignments).length,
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
          source: "ui.soc2",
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

import {
  appendDataProtectionAudit,
  listDataProtectionAudit,
} from "../../bot/lib/data-protection-audit.js";
import {
  loadRetentionPolicy,
  normalizeRetentionPolicyPatch,
  readLastRetentionPurge,
  retentionPolicyDefaultsFromEnv,
  runRetentionPurge,
  saveRetentionPolicy,
} from "../../bot/lib/data-retention.js";
import { exportMemberData, eraseMemberData } from "../../bot/lib/member-dsar.js";
import { currentTeamId } from "../../bot/lib/paths.js";
import {
  builtinPiiDetectors,
  loadPiiRedactionPolicy,
  normalizePiiRedactionPolicyPatch,
  savePiiRedactionPolicy,
} from "../../bot/lib/pii-redaction.js";
import {
  getSecurityAlertStatus,
  listSecurityEvents,
  resolveSecurityEventRetentionDays,
  runSecurityEventMaintenance,
  verifySecurityEventChain,
} from "../../bot/lib/security-events.js";
import { getStateEncryptionStatus } from "../../bot/lib/state-encryption.js";
import {
  appendConfigAudit,
  configAuditActor,
  diffFieldKeys,
} from "../../bot/lib/config-audit.js";
import { readBody, safeErrorMessage, sendJson, type Json, type RouteContext } from "../http.js";

function errorStatus(err: unknown): number {
  const message = err instanceof Error ? err.message : String(err);
  if (/not found|Unknown member|does not exist/i.test(message)) return 404;
  return 400;
}

function actorFrom(session: RouteContext["session"]) {
  if (!session) return undefined;
  return { id: session.userId, username: session.username, role: session.role };
}

function requireMemberId(body: Record<string, unknown>): string {
  const value = body.member_id;
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("member_id is required.");
  }
  return value.trim();
}

function parseLimit(raw: string | null): number {
  if (!raw) return 50;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 50;
}

export async function handleDataProtectionRoutes({
  req,
  res,
  url,
  pathname,
  session,
}: RouteContext): Promise<boolean> {
  if (!pathname.startsWith("/api/data-protection")) return false;
  const method = req.method ?? "GET";

  try {
    if (method === "GET" && pathname === "/api/data-protection/status") {
      const teamId = currentTeamId();
      sendJson(res, 200, {
        team_id: teamId,
        encryption: getStateEncryptionStatus() as unknown as Json,
        retention: {
          policy: loadRetentionPolicy(teamId),
          env_defaults: retentionPolicyDefaultsFromEnv(),
          last_purge: (readLastRetentionPurge(teamId) ?? null) as unknown as Json,
        },
        pii_redaction: {
          policy: loadPiiRedactionPolicy(teamId) as unknown as Json,
          available_detectors: builtinPiiDetectors() as unknown as Json,
        },
        recent_audit: listDataProtectionAudit(20, { teamId }) as unknown as Json,
        security_events: {
          verification: verifySecurityEventChain() as unknown as Json,
          alert_routing: getSecurityAlertStatus() as unknown as Json,
          retention_days: resolveSecurityEventRetentionDays(),
        },
      });
      return true;
    }

    if (method === "GET" && pathname === "/api/data-protection/retention") {
      const teamId = currentTeamId();
      sendJson(res, 200, {
        policy: loadRetentionPolicy(teamId),
        env_defaults: retentionPolicyDefaultsFromEnv(),
        last_purge: (readLastRetentionPurge(teamId) ?? null) as unknown as Json,
      });
      return true;
    }

    if (method === "PUT" && pathname === "/api/data-protection/retention") {
      const teamId = currentTeamId();
      const body = await readBody(req);
      const before = loadRetentionPolicy(teamId);
      // Validate before writing so invalid updates leave the stored policy untouched.
      normalizeRetentionPolicyPatch(body, before);
      const policy = saveRetentionPolicy(body, teamId);
      appendDataProtectionAudit({
        action: "retention.policy_updated",
        actor: actorFrom(session),
        team_id: teamId,
        subject_type: "team",
        subject_id: teamId,
        details: { before, after: policy },
      });
      appendConfigAudit({
        action: "retention.policy_updated",
        entity_type: "data_protection_policy",
        entity_id: teamId,
        actor: configAuditActor(session),
        summary: "Updated data retention policy",
        changed_fields: diffFieldKeys(before, policy),
        before,
        after: policy,
      });
      sendJson(res, 200, { policy });
      return true;
    }

    if (method === "POST" && pathname === "/api/data-protection/retention/run") {
      const teamId = currentTeamId();
      const body = await readBody(req);
      const payload =
        body && typeof body === "object" && !Array.isArray(body)
          ? (body as Record<string, unknown>)
          : {};
      const dryRun = payload.dry_run === true;
      const result = runRetentionPurge({ teamId, dryRun, actor: actorFrom(session) });
      sendJson(res, 200, result as unknown as Json);
      return true;
    }

    if (method === "GET" && pathname === "/api/data-protection/pii-redaction") {
      sendJson(res, 200, {
        policy: loadPiiRedactionPolicy(currentTeamId()) as unknown as Json,
        available_detectors: builtinPiiDetectors() as unknown as Json,
      });
      return true;
    }

    if (method === "PUT" && pathname === "/api/data-protection/pii-redaction") {
      const teamId = currentTeamId();
      const body = await readBody(req);
      const before = loadPiiRedactionPolicy(teamId);
      // Validate before writing so invalid updates leave the stored policy untouched.
      normalizePiiRedactionPolicyPatch(body, before);
      const policy = savePiiRedactionPolicy(body, teamId);
      appendDataProtectionAudit({
        action: "pii.policy_updated",
        actor: actorFrom(session),
        team_id: teamId,
        subject_type: "team",
        subject_id: teamId,
        details: { before, after: policy },
      });
      appendConfigAudit({
        action: "pii.policy_updated",
        entity_type: "data_protection_policy",
        entity_id: teamId,
        actor: configAuditActor(session),
        summary: `Updated PII redaction policy (${policy.enabled ? "enabled" : "disabled"})`,
        changed_fields: diffFieldKeys(before, policy),
        before,
        after: policy,
      });
      sendJson(res, 200, { policy });
      return true;
    }

    if (method === "GET" && pathname === "/api/data-protection/audit") {
      const limit = parseLimit(url.searchParams.get("limit"));
      sendJson(res, 200, {
        entries: listDataProtectionAudit(limit, { teamId: currentTeamId() }) as unknown as Json,
      });
      return true;
    }

    if (method === "GET" && pathname === "/api/data-protection/security/events") {
      const teamId = currentTeamId();
      const limit = parseLimit(url.searchParams.get("limit"));
      const events = listSecurityEvents({
        limit,
        since: url.searchParams.get("since") ?? undefined,
        event: url.searchParams.get("event") ?? undefined,
        severity: url.searchParams.get("severity") ?? undefined,
        teamId,
      });
      sendJson(res, 200, {
        events: events as unknown as Json,
        verification: verifySecurityEventChain() as unknown as Json,
        alert_routing: getSecurityAlertStatus() as unknown as Json,
        retention_days: resolveSecurityEventRetentionDays(),
      });
      return true;
    }

    if (method === "GET" && pathname === "/api/data-protection/security/verify") {
      sendJson(res, 200, {
        verification: verifySecurityEventChain() as unknown as Json,
        alert_routing: getSecurityAlertStatus() as unknown as Json,
        retention_days: resolveSecurityEventRetentionDays(),
      });
      return true;
    }

    if (method === "POST" && pathname === "/api/data-protection/security/retention/run") {
      const result = runSecurityEventMaintenance();
      appendDataProtectionAudit({
        action: "security.retention_run",
        actor: actorFrom(session),
        team_id: currentTeamId(),
        subject_type: "security_events",
        details: { ...result },
      });
      sendJson(res, 200, result as unknown as Json);
      return true;
    }

    if (method === "POST" && pathname === "/api/data-protection/dsar/export") {
      const body = await readBody(req);
      const payload =
        body && typeof body === "object" && !Array.isArray(body)
          ? (body as Record<string, unknown>)
          : {};
      const memberId = requireMemberId(payload);
      const exported = exportMemberData(memberId, { teamId: currentTeamId() });
      appendDataProtectionAudit({
        action: "dsar.export",
        actor: actorFrom(session),
        team_id: currentTeamId(),
        subject_type: "member",
        subject_id: memberId,
        details: {
          chats: exported.chats.length,
          logs: exported.logs.length,
          memories: exported.memories.length,
          knowledge: exported.knowledge.length,
          executions: exported.executions.length,
          tasks: exported.tasks.length,
          ai_turns: exported.ai_turns.length,
          schedules: exported.schedules.length,
        },
      });
      res.setHeader(
        "content-disposition",
        `attachment; filename="dsar-member-${memberId}-${new Date().toISOString().slice(0, 10)}.json"`,
      );
      sendJson(res, 200, exported as unknown as Json);
      return true;
    }

    if (method === "POST" && pathname === "/api/data-protection/dsar/erase") {
      const body = await readBody(req);
      const payload =
        body && typeof body === "object" && !Array.isArray(body)
          ? (body as Record<string, unknown>)
          : {};
      const memberId = requireMemberId(payload);
      if (payload.confirm !== memberId) {
        throw new Error("Erasure requires confirm to match member_id.");
      }
      const deleteConfig = payload.delete_config !== false;
      const result = eraseMemberData(memberId, {
        teamId: currentTeamId(),
        deleteConfig,
      });
      appendDataProtectionAudit({
        action: "dsar.erase",
        actor: actorFrom(session),
        team_id: currentTeamId(),
        subject_type: "member",
        subject_id: memberId,
        details: { ...result },
      });
      sendJson(res, 200, result as unknown as Json);
      return true;
    }

    return false;
  } catch (err) {
    sendJson(res, errorStatus(err), { error: safeErrorMessage(err) });
    return true;
  }
}

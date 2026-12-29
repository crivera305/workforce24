import {
  appendConfigAudit,
  configAuditActor,
  countConfigAudit,
  diffFieldKeys,
  listConfigAudit,
} from "../../bot/lib/config-audit.js";
import { appendDataProtectionAudit } from "../../bot/lib/data-protection-audit.js";
import {
  loadGovernancePolicy,
  saveGovernancePolicy,
} from "../../bot/lib/governance-policy.js";
import { buildGovernanceEvidenceReport } from "../../bot/lib/governance-report.js";
import { currentTeamId } from "../../bot/lib/paths.js";
import { recordSecurityEvent } from "../../bot/lib/security-events.js";
import { readBody, safeErrorMessage, sendJson, type RouteContext } from "../http.js";

function parseLimit(raw: string | null): number {
  if (!raw) return 50;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 50;
}

/**
 * Team governance routes (team_admin only via RBAC `/api/governance` prefix):
 * - policy-as-code read/update
 * - config audit log read
 * - one-click evidence report export
 */
export async function handleGovernanceRoutes({
  req,
  res,
  url,
  pathname,
  session,
  portalUsers,
}: RouteContext): Promise<boolean> {
  if (!pathname.startsWith("/api/governance")) return false;
  const method = req.method ?? "GET";
  const teamId = currentTeamId();

  try {
    if (method === "GET" && pathname === "/api/governance") {
      sendJson(res, 200, {
        team_id: teamId,
        policy: loadGovernancePolicy(teamId),
        config_audit: listConfigAudit(25, { teamId }),
        config_audit_total: countConfigAudit(teamId),
      });
      return true;
    }

    if (method === "GET" && pathname === "/api/governance/policy") {
      sendJson(res, 200, { team_id: teamId, policy: loadGovernancePolicy(teamId) });
      return true;
    }

    if ((method === "PUT" || method === "PATCH") && pathname === "/api/governance/policy") {
      let body: unknown;
      try {
        body = await readBody(req);
      } catch {
        sendJson(res, 400, { error: "Invalid request body." });
        return true;
      }
      const previous = loadGovernancePolicy(teamId);
      const policy = saveGovernancePolicy(body, teamId);
      const changed = diffFieldKeys(previous, policy);
      const actor = {
        id: session?.userId,
        username: session?.username,
        role: session?.role,
      };
      appendConfigAudit({
        action: "governance.policy_updated",
        entity_type: "governance_policy",
        entity_id: teamId,
        actor: configAuditActor(session),
        changed_fields: changed,
        summary: policy.require_approval_for_app_writes
          ? `Approval required for app writes: ${
              policy.approval_apps.length ? policy.approval_apps.join(", ") : "all apps"
            }`
          : "Approval policy for app writes disabled",
        before: previous,
        after: policy,
      });
      appendDataProtectionAudit({
        action: "governance.policy_updated",
        actor,
        team_id: teamId,
        subject_type: "governance_policy",
        details: {
          changed,
          require_approval_for_app_writes: policy.require_approval_for_app_writes,
          approval_apps: policy.approval_apps,
        },
      });
      try {
        recordSecurityEvent({
          event: "security.governance_policy_updated",
          level: "info",
          severity: "medium",
          source: "ui.governance",
          message: "Team governance policy updated",
          actor,
          details: {
            changed,
            require_approval_for_app_writes: policy.require_approval_for_app_writes,
            approval_apps: policy.approval_apps,
          },
        });
      } catch {
        // Security event capture is best-effort; the policy was already saved.
      }
      sendJson(res, 200, { ok: true, team_id: teamId, policy, changed });
      return true;
    }

    if (method === "GET" && pathname === "/api/governance/config-audit") {
      const limit = parseLimit(url.searchParams.get("limit"));
      sendJson(res, 200, {
        team_id: teamId,
        entries: listConfigAudit(limit, { teamId }),
        total: countConfigAudit(teamId),
      });
      return true;
    }

    if (method === "GET" && pathname === "/api/governance/report") {
      const users = portalUsers?.list() ?? [];
      const report = buildGovernanceEvidenceReport({ teamId, portalUsers: users });
      const date = report.generated_at.slice(0, 10);
      res.setHeader(
        "content-disposition",
        `attachment; filename="governance-evidence-${teamId}-${date}.json"`,
      );
      sendJson(res, 200, report as unknown as Record<string, unknown>);
      return true;
    }

    return false;
  } catch (err) {
    sendJson(res, 400, { error: safeErrorMessage(err) });
    return true;
  }
}

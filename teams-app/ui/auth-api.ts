import type { IncomingMessage, ServerResponse } from "node:http";
import { currentTeamId, teamExists } from "../bot/lib/paths.js";
import {
  MAX_PASSKEYS_PER_USER,
  normalizePortalTeamId,
  type PortalUserSummary,
} from "../bot/lib/portal-users.js";
import { logger } from "../bot/lib/observability/index.js";
import {
  clearSessionCookieHeader,
  issueSession,
  signAuthToken,
  verifyAuthToken,
  type AuthRuntime,
  type SignedTokenPayload,
} from "./auth.js";
import { readBody, safeErrorMessage, sendJson, type RouteSession } from "./http.js";
import { appendConfigAudit, configAuditActor } from "../bot/lib/config-audit.js";
import {
  beginPasskeyRegistration,
  isRegistrationResponseJSON,
  resolveWebAuthnContext,
  verifyPasskeyRegistration,
  WEBAUTHN_CHALLENGE_TTL_MS,
} from "./webauthn.js";

/**
 * Authenticated account API:
 * - Self-service: /api/auth/me, password change, session listing/revocation,
 *   logout-all, TOTP MFA enrollment/confirmation/disable, and WebAuthn
 *   passkey registration/listing/removal.
 * - Admin: /api/auth/users* (and the legacy /api/team-settings/users* alias)
 *   for creating, updating, disabling, deleting, and resetting accounts.
 */

type JsonObject = Record<string, unknown>;

function logAuthApi(
  level: "info" | "warn",
  event: string,
  session: RouteSession,
  fields: JsonObject = {},
): void {
  logger[level](event, {
    component: "ui.auth_api",
    event,
    actor_user_id: session.userId,
    actor_username: session.username,
    actor_role: session.role,
    ...fields,
  });
}

function userErrorStatus(message: string): number {
  if (/already exists|already in use/i.test(message)) return 409;
  if (/Unknown user|not found/i.test(message)) return 404;
  return 400;
}

async function readJsonObject(req: IncomingMessage): Promise<JsonObject | null> {
  try {
    const body = await readBody(req);
    return body && typeof body === "object" && !Array.isArray(body) ? (body as JsonObject) : {};
  } catch {
    return null;
  }
}

function parseRole(value: unknown): "team_admin" | "member" | null {
  if (value === undefined || value === null || value === "") return null;
  return value === "team_admin" || value === "member" ? value : null;
}

function summarizeSessionForUser(
  session: RouteSession,
  record: {
    id: string;
    created_at: number;
    last_seen_at: number;
    expires_at: number;
    ip?: string;
    user_agent?: string;
  },
) {
  return {
    id: record.id,
    created_at: record.created_at,
    last_seen_at: record.last_seen_at,
    expires_at: record.expires_at,
    ip: record.ip ?? null,
    user_agent: record.user_agent ?? null,
    current: record.id === session.sessionId,
  };
}

export async function handleAuthApiRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  session: RouteSession | undefined,
  runtime: AuthRuntime,
  opts: { teamId?: string | null } = {},
): Promise<boolean> {
  const { pathname } = url;
  const isAuthPath = pathname === "/api/auth" || pathname.startsWith("/api/auth/");
  const isLegacyUsersPath =
    pathname === "/api/team-settings/users" || pathname.startsWith("/api/team-settings/users/");
  if (!isAuthPath && !isLegacyUsersPath) return false;
  if (!session) {
    sendJson(res, 401, { error: "Authentication required.", code: "unauthenticated" });
    return true;
  }
  const method = String(req.method ?? "GET").toUpperCase();
  const { users, sessions } = runtime;

  const adminUsersMatch = parseAdminUsersMatch(pathname);
  if (adminUsersMatch) {
    // /api/auth/users* is the platform-wide account directory (super admin only).
    // /api/team-settings/users* is always scoped to one team.
    const teamId = isLegacyUsersPath ? opts.teamId ?? currentTeamId() : null;
    return handleAdminUsers(req, res, method, pathname, adminUsersMatch, session, runtime, {
      teamId,
    });
  }

  // --- Self-service account endpoints -------------------------------------
  if (pathname === "/api/auth/me") {
    if (method !== "GET") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
    const summary = users.getSummary(session.userId);
    if (!summary) {
      sendJson(res, 401, { error: "Authentication required.", code: "unauthenticated" });
      return true;
    }
    sendJson(res, 200, {
      user: summary,
      session: {
        issued_at: session.issuedAt,
        last_seen_at: session.lastSeenAt,
        expires_at: session.expiresAt,
      },
    });
    return true;
  }

  if (pathname === "/api/auth/password") {
    if (method !== "POST") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
    const body = await readJsonObject(req);
    if (!body) {
      sendJson(res, 400, { error: "Invalid request body." });
      return true;
    }
    const currentPassword = String(body.current_password ?? "");
    const newPassword = String(body.new_password ?? "");
    if (!users.verifyPasswordById(session.userId, currentPassword)) {
      logAuthApi("warn", "auth.password_change_failed", session, { reason: "bad_current_password" });
      sendJson(res, 400, { error: "Current password is incorrect." });
      return true;
    }
    try {
      const updated = users.setPassword(session.userId, newPassword);
      const revoked = sessions.revokeUser(session.userId);
      const { cookie } = issueSession(runtime, updated, req);
      logAuthApi("info", "auth.password_changed", session, {
        target_user_id: session.userId,
        sessions_revoked: revoked,
      });
      res.setHeader("Set-Cookie", cookie);
      sendJson(res, 200, { ok: true, user: updated, sessions_revoked: revoked });
    } catch (err) {
      sendJson(res, userErrorStatus(safeErrorMessage(err)), { error: safeErrorMessage(err) });
    }
    return true;
  }

  if (pathname === "/api/auth/sessions") {
    if (method !== "GET") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
    const list = sessions.listForUser(session.userId).map((record) =>
      summarizeSessionForUser(session, record),
    );
    sendJson(res, 200, { sessions: list });
    return true;
  }

  if (pathname === "/api/auth/sessions/revoke-others") {
    if (method !== "POST") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
    const revoked = sessions.revokeUser(session.userId, { exceptSessionId: session.sessionId });
    logAuthApi("info", "auth.sessions_revoked", session, {
      target_user_id: session.userId,
      revoked_count: revoked,
      except_current: true,
    });
    sendJson(res, 200, { ok: true, revoked_count: revoked });
    return true;
  }

  const sessionItemMatch = pathname.match(/^\/api\/auth\/sessions\/([A-Za-z0-9_-]+)$/);
  if (sessionItemMatch) {
    if (method !== "DELETE") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
    const targetId = sessionItemMatch[1];
    const owned = sessions.listForUser(session.userId).find((record) => record.id === targetId);
    if (!owned) {
      sendJson(res, 404, { error: "Session not found." });
      return true;
    }
    sessions.revoke(targetId);
    const isCurrent = targetId === session.sessionId;
    if (isCurrent) res.setHeader("Set-Cookie", clearSessionCookieHeader(runtime.config, req));
    logAuthApi("info", "auth.session_revoked", session, {
      target_session_id: targetId,
      own_session: true,
    });
    sendJson(res, 200, { ok: true, revoked: targetId, current: isCurrent });
    return true;
  }

  if (pathname === "/api/auth/logout-all") {
    if (method !== "POST") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
    const revoked = sessions.revokeUser(session.userId);
    logAuthApi("info", "auth.logout_all", session, { revoked_count: revoked });
    res.setHeader("Set-Cookie", clearSessionCookieHeader(runtime.config, req));
    sendJson(res, 200, { ok: true, revoked_count: revoked });
    return true;
  }

  if (pathname === "/api/auth/mfa/enroll") {
    if (method !== "POST") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
    try {
      const enrollment = users.beginMfaEnrollment(session.userId);
      logAuthApi("info", "auth.mfa_enrollment_started", session);
      sendJson(res, 200, enrollment);
    } catch (err) {
      sendJson(res, 400, { error: safeErrorMessage(err) });
    }
    return true;
  }

  if (pathname === "/api/auth/mfa/confirm") {
    if (method !== "POST") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
    const body = await readJsonObject(req);
    if (!body) {
      sendJson(res, 400, { error: "Invalid request body." });
      return true;
    }
    try {
      const result = users.confirmMfaEnrollment(session.userId, String(body.code ?? ""));
      logAuthApi("info", "auth.mfa_enabled", session);
      sendJson(res, 200, {
        recovery_codes: result.recovery_codes,
        user: users.getSummary(session.userId),
      });
    } catch (err) {
      sendJson(res, 400, { error: safeErrorMessage(err) });
    }
    return true;
  }

  if (pathname === "/api/auth/mfa/disable") {
    if (method !== "POST") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
    const body = await readJsonObject(req);
    if (!body) {
      sendJson(res, 400, { error: "Invalid request body." });
      return true;
    }
    if (!users.verifyPasswordById(session.userId, String(body.password ?? ""))) {
      sendJson(res, 400, { error: "Current password is incorrect." });
      return true;
    }
    const summary = users.getSummary(session.userId);
    if (!summary?.mfa_enabled) {
      sendJson(res, 400, { error: "MFA is not enabled for this account." });
      return true;
    }
    const updated = users.resetMfa(session.userId);
    logAuthApi("info", "auth.mfa_disabled", session);
    sendJson(res, 200, { user: updated });
    return true;
  }

  // --- Passkeys (WebAuthn) self-service -----------------------------------
  if (pathname === "/api/auth/passkeys") {
    if (method !== "GET") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
    sendJson(res, 200, {
      passkeys: users.listPasskeys(session.userId),
      max_passkeys: MAX_PASSKEYS_PER_USER,
      user: users.getSummary(session.userId),
    });
    return true;
  }

  if (pathname === "/api/auth/passkeys/options") {
    if (method !== "POST") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
    const body = await readJsonObject(req);
    if (!body) {
      sendJson(res, 400, { error: "Invalid request body." });
      return true;
    }
    if (!users.verifyPasswordById(session.userId, String(body.password ?? ""))) {
      logAuthApi("warn", "auth.passkey_enrollment_failed", session, {
        reason: "bad_current_password",
      });
      sendJson(res, 400, { error: "Current password is incorrect." });
      return true;
    }
    const summary = users.getSummary(session.userId);
    if (!summary) {
      sendJson(res, 401, { error: "Authentication required.", code: "unauthenticated" });
      return true;
    }
    const existing = users.getPasskeys(session.userId);
    if (existing.length >= MAX_PASSKEYS_PER_USER) {
      sendJson(res, 400, {
        error: `At most ${MAX_PASSKEYS_PER_USER} passkeys can be registered per account.`,
      });
      return true;
    }
    try {
      const ctx = resolveWebAuthnContext(req);
      const options = await beginPasskeyRegistration({
        ctx,
        user: summary,
        existing,
      });
      const challengeToken = signAuthToken(runtime.config, {
        typ: "passkey_register",
        uid: session.userId,
        challenge: options.challenge,
        exp: Date.now() + WEBAUTHN_CHALLENGE_TTL_MS,
      });
      logAuthApi("info", "auth.passkey_enrollment_started", session);
      sendJson(res, 200, { options, challengeToken });
    } catch (err) {
      logAuthApi("warn", "auth.passkey_enrollment_failed", session, {
        reason: "options_failed",
      });
      sendJson(res, 400, { error: "Could not start passkey enrollment." });
    }
    return true;
  }

  if (pathname === "/api/auth/passkeys/verify") {
    if (method !== "POST") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
    const body = await readJsonObject(req);
    if (!body) {
      sendJson(res, 400, { error: "Invalid request body." });
      return true;
    }
    const payload = verifyAuthToken<
      SignedTokenPayload & { uid: string; challenge: string }
    >(runtime.config, String(body.challengeToken ?? ""), "passkey_register", Date.now());
    if (
      !payload ||
      payload.uid !== session.userId ||
      typeof payload.challenge !== "string" ||
      !payload.challenge
    ) {
      logAuthApi("warn", "auth.passkey_enrollment_failed", session, {
        reason: "invalid_challenge",
      });
      sendJson(res, 401, { error: "Passkey enrollment expired. Please try again." });
      return true;
    }
    if (!isRegistrationResponseJSON(body.response)) {
      logAuthApi("warn", "auth.passkey_enrollment_failed", session, {
        reason: "invalid_response",
      });
      sendJson(res, 400, { error: "Invalid passkey response." });
      return true;
    }
    try {
      const ctx = resolveWebAuthnContext(req);
      const verified = await verifyPasskeyRegistration({
        ctx,
        response: body.response,
        expectedChallenge: payload.challenge,
      });
      const name = String(body.name ?? "").trim().slice(0, 80) || "Passkey";
      const passkey = users.addPasskey(session.userId, { ...verified, name });
      logAuthApi("info", "auth.passkey_registered", session, {
        passkey_id: passkey.id,
        passkey_name: passkey.name,
        device_type: passkey.device_type,
        backed_up: passkey.backed_up,
      });
      sendJson(res, 200, {
        passkey,
        passkeys: users.listPasskeys(session.userId),
        user: users.getSummary(session.userId),
      });
    } catch (err) {
      const message = safeErrorMessage(err);
      const duplicate = /already registered/i.test(message);
      logAuthApi("warn", "auth.passkey_enrollment_failed", session, {
        reason: duplicate ? "duplicate_credential" : "verification_failed",
      });
      sendJson(res, duplicate ? 409 : 400, {
        error: duplicate
          ? "This passkey is already registered."
          : "Passkey registration could not be verified. Try again.",
      });
    }
    return true;
  }

  const passkeyItemMatch = pathname.match(/^\/api\/auth\/passkeys\/([A-Za-z0-9_-]+)$/);
  if (passkeyItemMatch) {
    if (method !== "DELETE") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
    const credentialId = passkeyItemMatch[1];
    const body = await readJsonObject(req);
    if (!body) {
      sendJson(res, 400, { error: "Invalid request body." });
      return true;
    }
    if (!users.verifyPasswordById(session.userId, String(body.password ?? ""))) {
      logAuthApi("warn", "auth.passkey_removal_failed", session, {
        reason: "bad_current_password",
      });
      sendJson(res, 400, { error: "Current password is incorrect." });
      return true;
    }
    const summary = users.getSummary(session.userId);
    if (!summary) {
      sendJson(res, 401, { error: "Authentication required.", code: "unauthenticated" });
      return true;
    }
    const passkeys = users.getPasskeys(session.userId);
    if (!passkeys.some((passkey) => passkey.id === credentialId)) {
      sendJson(res, 404, { error: "Passkey not found." });
      return true;
    }
    if (
      runtime.config.requireMfaForAdmins &&
      summary.role === "team_admin" &&
      !summary.mfa_enabled &&
      passkeys.length === 1
    ) {
      sendJson(res, 400, {
        error:
          "Enroll TOTP before removing your last passkey while admin MFA enforcement is enabled.",
      });
      return true;
    }
    try {
      const removed = users.removePasskey(session.userId, credentialId);
      logAuthApi("info", "auth.passkey_removed", session, {
        passkey_id: removed.id,
        passkey_name: removed.name,
      });
      sendJson(res, 200, {
        ok: true,
        removed,
        passkeys: users.listPasskeys(session.userId),
        user: users.getSummary(session.userId),
      });
    } catch (err) {
      const message = safeErrorMessage(err);
      sendJson(res, userErrorStatus(message), { error: message });
    }
    return true;
  }

  // The legacy /api/team-settings/users* alias exists for older clients; both
  // spellings share the admin handler below. Other unknown /api/auth/* paths:
  sendJson(res, 404, { error: "not_found" });
  return true;
}

// ---------------------------------------------------------------------------
// Admin user administration
// ---------------------------------------------------------------------------

type AdminUsersMatch =
  | { kind: "collection" }
  | { kind: "item"; userId: string; action?: string };

function parseAdminUsersMatch(pathname: string): AdminUsersMatch | null {
  if (pathname === "/api/auth/users" || pathname === "/api/team-settings/users") {
    return { kind: "collection" };
  }
  const item = pathname.match(
    /^\/api\/(?:auth|team-settings)\/users\/([^/]+)(?:\/(password|mfa\/reset|revoke-sessions))?$/,
  );
  if (!item) return null;
  return {
    kind: "item",
    userId: decodeURIComponent(item[1]),
    ...(item[2] ? { action: item[2] } : {}),
  };
}

async function handleAdminUsers(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  match: AdminUsersMatch,
  session: RouteSession,
  runtime: AuthRuntime,
  scope: { teamId: string | null },
): Promise<boolean> {
  const { users, sessions } = runtime;
  const teamId = scope.teamId;

  if (teamId) {
    const isTeamAdmin =
      session.superAdmin ||
      session.teams.some(
        (membership) => membership.team_id === teamId && membership.role === "team_admin",
      );
    if (!isTeamAdmin) {
      logAuthApi("warn", "auth.forbidden", session, { method, route: pathname, team_id: teamId });
      sendJson(res, 403, { error: "Insufficient permissions for this action.", code: "forbidden" });
      return true;
    }
  } else if (!session.superAdmin) {
    // Platform-wide account directory is restricted to the super admin.
    logAuthApi("warn", "auth.forbidden", session, { method, route: pathname });
    sendJson(res, 403, { error: "Insufficient permissions for this action.", code: "forbidden" });
    return true;
  }

  const listUsers = (): PortalUserSummary[] =>
    teamId ? users.listTeamMembers(teamId) : users.list();
  const scopedSummary = (summary: PortalUserSummary): PortalUserSummary =>
    teamId ? users.getTeamMemberSummary(summary.id, teamId) ?? summary : summary;
  const getTarget = (userId: string): PortalUserSummary | null =>
    teamId ? users.getTeamMemberSummary(userId, teamId) : users.getSummary(userId);
  const targetIsShared = (userId: string): boolean => {
    const raw = users.getById(userId);
    if (!raw) return false;
    return Boolean(raw.super_admin) || (raw.teams ?? []).length > 1;
  };

  if (match.kind === "collection") {
    if (method === "GET") {
      sendJson(res, 200, {
        users: listUsers(),
        ...(teamId ? { team_id: teamId } : {}),
      });
      return true;
    }
    if (method === "POST") {
      const body = await readJsonObject(req);
      if (!body) {
        sendJson(res, 400, { error: "Invalid request body." });
        return true;
      }
      const email = String(body.email ?? "").trim();
      let username = String(body.username ?? "").trim();
      if (!username && email.includes("@")) username = email.split("@")[0];
      const roleInput = parseRole(body.role);
      if (body.role !== undefined && body.role !== "" && !roleInput) {
        sendJson(res, 400, { error: "Role must be team_admin or member." });
        return true;
      }
      try {
        let createTeamId: string | undefined = teamId ?? undefined;
        if (!teamId && (body.team_id !== undefined || body.teamId !== undefined)) {
          const rawTeamId = body.team_id ?? body.teamId;
          if (rawTeamId !== undefined && rawTeamId !== null && String(rawTeamId).trim() !== "") {
            createTeamId = normalizePortalTeamId(rawTeamId);
          }
        }
        if (createTeamId && !teamExists(createTeamId)) {
          throw new Error(`Team "${createTeamId}" not found.`);
        }
        const created = users.create({
          username,
          password: String(body.password ?? ""),
          name: body.name !== undefined ? String(body.name) : undefined,
          email: email || undefined,
          role: roleInput ?? "member",
          ...(createTeamId ? { teamId: createTeamId } : {}),
        });
        const user = scopedSummary(created);
        logAuthApi("info", "auth.user_created", session, {
          target_user_id: user.id,
          target_username: user.username,
          target_role: user.role,
          ...(createTeamId ? { target_team_id: createTeamId } : {}),
        });
        if (createTeamId) {
          appendConfigAudit({
            action: "team_user.created",
            entity_type: "team_user",
            entity_id: user.id,
            team_id: createTeamId,
            actor: configAuditActor(session),
            summary: `Created user "${user.username}" (${user.role})`,
            after: { username: user.username, role: user.role, disabled: user.disabled },
          });
        }
        sendJson(res, 201, { user, users: listUsers() });
      } catch (err) {
        const message = safeErrorMessage(err);
        sendJson(res, userErrorStatus(message), { error: message });
      }
      return true;
    }
    sendJson(res, 405, { error: "method_not_allowed" });
    return true;
  }

  const userId = match.userId;
  const action = match.action;
  if (action) {
    if (method !== "POST") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
    const target = getTarget(userId);
    if (!target) {
      sendJson(res, 404, { error: `Unknown user "${userId}".` });
      return true;
    }
    // Team admins may only manage credentials/sessions of accounts that belong
    // exclusively to their team; shared accounts are platform-admin territory.
    if (teamId && !session.superAdmin && targetIsShared(userId)) {
      logAuthApi("warn", "auth.forbidden", session, {
        method,
        route: pathname,
        team_id: teamId,
        reason: "shared_account",
      });
      sendJson(res, 403, {
        error: "This account also has access to other teams. Only a platform administrator can manage its credentials.",
        code: "forbidden",
      });
      return true;
    }
    if (action === "password") {
      if (userId === session.userId) {
        sendJson(res, 400, { error: "Use the account password form to change your own password." });
        return true;
      }
      const body = await readJsonObject(req);
      if (!body) {
        sendJson(res, 400, { error: "Invalid request body." });
        return true;
      }
      try {
        const user = scopedSummary(users.setPassword(userId, String(body.password ?? "")));
        const revoked = sessions.revokeUser(userId);
        logAuthApi("info", "auth.user_password_reset", session, {
          target_user_id: userId,
          target_username: target.username,
          sessions_revoked: revoked,
          ...(teamId ? { target_team_id: teamId } : {}),
        });
        sendJson(res, 200, { user, sessions_revoked: revoked });
      } catch (err) {
        const message = safeErrorMessage(err);
        sendJson(res, userErrorStatus(message), { error: message });
      }
      return true;
    }
    if (action === "mfa/reset") {
      if (userId === session.userId) {
        sendJson(res, 400, { error: "Use the account security form to disable your own MFA." });
        return true;
      }
      try {
        const passkeysRemoved = users.getPasskeys(userId).length;
        const user = scopedSummary(users.resetMfa(userId));
        const revoked = sessions.revokeUser(userId);
        logAuthApi("info", "auth.user_mfa_reset", session, {
          target_user_id: userId,
          target_username: target.username,
          sessions_revoked: revoked,
          passkeys_removed: passkeysRemoved,
          ...(teamId ? { target_team_id: teamId } : {}),
        });
        sendJson(res, 200, { user, sessions_revoked: revoked });
      } catch (err) {
        const message = safeErrorMessage(err);
        sendJson(res, userErrorStatus(message), { error: message });
      }
      return true;
    }
    // revoke-sessions
    const revoked = sessions.revokeUser(userId);
    logAuthApi("info", "auth.user_sessions_revoked", session, {
      target_user_id: userId,
      target_username: target.username,
      revoked_count: revoked,
      ...(teamId ? { target_team_id: teamId } : {}),
    });
    sendJson(res, 200, { ok: true, revoked_count: revoked });
    return true;
  }

  if (method === "PATCH") {
    const body = await readJsonObject(req);
    if (!body) {
      sendJson(res, 400, { error: "Invalid request body." });
      return true;
    }
    const roleInput = parseRole(body.role);
    if (body.role !== undefined && !roleInput) {
      sendJson(res, 400, { error: "Role must be team_admin or member." });
      return true;
    }
    if (body.disabled !== undefined && typeof body.disabled !== "boolean") {
      sendJson(res, 400, { error: "disabled must be a boolean." });
      return true;
    }
    const target = getTarget(userId);
    if (!target) {
      sendJson(res, 404, { error: `Unknown user "${userId}".` });
      return true;
    }
    if (
      teamId &&
      !session.superAdmin &&
      targetIsShared(userId) &&
      (body.name !== undefined || body.email !== undefined || body.disabled !== undefined)
    ) {
      // Role changes in this team are membership-scoped and safe; account-wide
      // attributes and disabling are not.
      logAuthApi("warn", "auth.forbidden", session, {
        method,
        route: pathname,
        team_id: teamId,
        reason: "shared_account",
      });
      sendJson(res, 403, {
        error: "This account also has access to other teams. Only a platform administrator can change its account-wide settings.",
        code: "forbidden",
      });
      return true;
    }
    try {
      let user: PortalUserSummary;
      if (teamId) {
        user = users.updateTeamUser(userId, teamId, {
          ...(body.name !== undefined ? { name: String(body.name) } : {}),
          ...(body.email !== undefined ? { email: String(body.email) } : {}),
          ...(roleInput ? { role: roleInput } : {}),
          ...(body.disabled !== undefined ? { disabled: Boolean(body.disabled) } : {}),
        });
      } else {
        const updated = users.update(userId, {
          ...(body.name !== undefined ? { name: String(body.name) } : {}),
          ...(body.email !== undefined ? { email: String(body.email) } : {}),
          ...(roleInput ? { role: roleInput } : {}),
          ...(body.disabled !== undefined ? { disabled: Boolean(body.disabled) } : {}),
        });
        user = scopedSummary(updated);
      }
      let revoked = 0;
      if (user.disabled) revoked = sessions.revokeUser(userId);
      logAuthApi("info", "auth.user_updated", session, {
        target_user_id: user.id,
        target_username: user.username,
        target_role: user.role,
        target_disabled: user.disabled,
        sessions_revoked: revoked,
        ...(teamId ? { target_team_id: teamId } : {}),
      });
      if (teamId) {
        appendConfigAudit({
          action: "team_user.updated",
          entity_type: "team_user",
          entity_id: user.id,
          team_id: teamId,
          actor: configAuditActor(session),
          summary: `Updated user "${user.username}"`,
          changed_fields: Object.keys(body)
            .filter((key) => body[key] !== undefined)
            .sort(),
          before: { role: target.role, disabled: target.disabled },
          after: { role: user.role, disabled: user.disabled },
        });
      }
      sendJson(res, 200, teamId ? { user, users: listUsers() } : { user });
    } catch (err) {
      const message = safeErrorMessage(err);
      sendJson(res, userErrorStatus(message), { error: message });
    }
    return true;
  }

  if (method === "DELETE") {
    if (userId === session.userId) {
      sendJson(res, 400, { error: "You cannot delete your own account." });
      return true;
    }
    const target = getTarget(userId);
    if (!target) {
      sendJson(res, 404, { error: `Unknown user "${userId}".` });
      return true;
    }
    try {
      if (teamId) {
        const result = users.removeTeamMembership(userId, teamId);
        let revoked = 0;
        if (result.deleted) revoked = sessions.revokeUser(userId);
        logAuthApi("info", "auth.user_removed_from_team", session, {
          target_user_id: userId,
          target_username: target.username,
          target_team_id: teamId,
          account_deleted: result.deleted,
          sessions_revoked: revoked,
        });
        appendConfigAudit({
          action: "team_user.removed",
          entity_type: "team_user",
          entity_id: userId,
          team_id: teamId,
          actor: configAuditActor(session),
          summary: `Removed user "${target.username}" from team`,
          before: { username: target.username, role: target.role },
        });
        sendJson(res, 200, {
          users: listUsers(),
          user: result.user,
          deleted_account: result.deleted,
        });
      } else {
        const removed = users.remove(userId);
        const revoked = sessions.revokeUser(userId);
        logAuthApi("info", "auth.user_deleted", session, {
          target_user_id: removed.id,
          target_username: removed.username,
          sessions_revoked: revoked,
        });
        sendJson(res, 200, { users: users.list(), user: removed });
      }
    } catch (err) {
      const message = safeErrorMessage(err);
      sendJson(res, userErrorStatus(message), { error: message });
    }
    return true;
  }

  sendJson(res, 405, { error: "method_not_allowed" });
  return true;
}

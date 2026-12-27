import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import {
  defaultPortalSessionsPath,
  defaultPortalUsersPath,
  PortalUserStore,
  type PortalUserSummary,
} from "../../teams-app/bot/lib/portal-users.js";
import { PortalSessionStore } from "../../teams-app/ui/sessions.js";
import { SESSION_COOKIE } from "./config.js";
import { parseCookies } from "./http.js";

const SESSION_TTL_MS = Number(process.env.AGENTS_SESSION_TTL_HOURS || 24 * 7) * 3_600_000;
const IDLE_TIMEOUT_MS = Number(process.env.AGENTS_IDLE_TIMEOUT_MINUTES || 24 * 60) * 60_000;

export const portalUsers = new PortalUserStore({ usersPath: defaultPortalUsersPath() });
export const portalSessions = new PortalSessionStore({
  filePath: defaultPortalSessionsPath(),
  ttlMs: SESSION_TTL_MS,
  idleTimeoutMs: IDLE_TIMEOUT_MS,
});

const SESSION_SECRET =
  process.env.AGENTS_SESSION_SECRET?.trim() ||
  process.env.TEAMS_UI_SESSION_SECRET?.trim() ||
  "wf24-agents-session-fallback";

function signSessionId(sessionId: string): string {
  const sig = createHmac("sha256", SESSION_SECRET).update(sessionId).digest("base64url");
  return `${sessionId}.${sig}`;
}

function verifySessionCookie(value: string | undefined): string | null {
  const raw = String(value || "");
  const idx = raw.lastIndexOf(".");
  if (idx <= 0) return null;
  const sessionId = raw.slice(0, idx);
  const sig = raw.slice(idx + 1);
  const expected = createHmac("sha256", SESSION_SECRET).update(sessionId).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return sessionId;
}

export type AgentsSession = {
  sessionId: string;
  user: PortalUserSummary;
};

/** Resolve the signed-in user from the Agents session cookie. */
export function getSessionFromRequest(req: IncomingMessage): AgentsSession | null {
  const cookies = parseCookies(req);
  const sessionId = verifySessionCookie(cookies.get(SESSION_COOKIE));
  if (!sessionId) return null;
  const session = portalSessions.get(sessionId);
  if (!session) return null;
  const stored = portalUsers.getSessionUser(session.user_id);
  if (!stored || stored.disabled) return null;
  return { sessionId, user: toSummary(stored) };
}

function toSummary(stored: NonNullable<ReturnType<PortalUserStore["getSessionUser"]>>): PortalUserSummary {
  const summary = portalUsers.getSummary(stored.id);
  if (summary) return summary;
  return {
    id: stored.id,
    username: stored.username,
    name: stored.name,
    email: stored.email,
    role: stored.role,
    super_admin: Boolean(stored.super_admin),
    teams: stored.teams ?? [],
    disabled: stored.disabled,
    mfa_enabled: Boolean(stored.mfa_enabled_at),
    mfa_pending: false,
    passkey_count: 0,
    created_at: stored.created_at,
    updated_at: stored.updated_at,
    last_login_at: stored.last_login_at ?? null,
  };
}

export function startSession(
  user: PortalUserSummary,
  meta: { ip?: string; userAgent?: string } = {},
): { sessionId: string; cookieValue: string } {
  const session = portalSessions.create(user.id, user.username, meta);
  return { sessionId: session.id, cookieValue: signSessionId(session.id) };
}

export function revokeRequestSession(req: IncomingMessage): void {
  const cookies = parseCookies(req);
  const sessionId = verifySessionCookie(cookies.get(SESSION_COOKIE));
  if (sessionId) portalSessions.revoke(sessionId);
}

export function publicUser(user: PortalUserSummary): {
  id: string;
  username: string;
  name: string;
  email: string;
  role: string;
  created_at: string;
} {
  return {
    id: user.id,
    username: user.username,
    name: user.name,
    email: user.email,
    role: user.role,
    created_at: user.created_at,
  };
}

export { PortalUserStore };

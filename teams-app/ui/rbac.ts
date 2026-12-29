import type { PortalRole } from "../bot/lib/portal-users.js";
import { DEFAULT_TEAM_ID } from "../bot/lib/paths.js";

/**
 * Portal authorization policy (least privilege + team isolation).
 *
 * Accounts are global identities, but access is granted per team through
 * explicit memberships. Callers resolve the user's role for the target team
 * before calling `authorizePortalRequest`; requests for a team the user does
 * not belong to are rejected with `team_forbidden` before policy evaluation.
 *
 * - Platform super admin: full access across every team, team creation/delete,
 *   platform account management, and the shared catalog library.
 * - team_admin: full access to their own team's configuration, users, secrets,
 *   apps, catalog, marketplace, imports/exports, and runtime actions.
 * - member: read access to their team's state, plus the runtime actions needed
 *   to do work (chat with members, run/assist/test workflows, run schedules,
 *   use TTS, and curate memory). Every other mutation is denied by default.
 */

export type AuthzDecision =
  | { allowed: true }
  | { allowed: false; status: 403; code: "forbidden"; error: string };

export type AuthorizeOptions = {
  /** Platform super admin: full access globally and across every team. */
  superAdmin?: boolean;
  /**
   * True when the request targets a team scope (explicit `/api/team/:id/...`
   * or the legacy `/api/team-settings/users` alias). Defaults to detecting the
   * team prefix in the path.
   */
  teamScoped?: boolean;
};

export type RequestTeamScope = {
  teamId: string | null;
  teamScoped: boolean;
};

const ALLOWED: AuthzDecision = { allowed: true };
const FORBIDDEN: AuthzDecision = {
  allowed: false,
  status: 403,
  code: "forbidden",
  error: "Insufficient permissions for this action.",
};

/** Admin-only route prefixes (both reads and mutations), after team-prefix stripping. */
const ADMIN_ONLY_PREFIXES = [
  "/api/auth/users",
  "/api/team-settings/users",
  "/api/team-settings/files",
  "/api/team-settings/export",
  "/api/team-settings/import",
  "/api/team-settings/secrets",
  "/api/team-settings/webhook-secret",
  "/api/team-settings/cursor-login",
  "/api/team-settings/providers",
  "/api/data-protection",
  "/api/governance",
];

type MutationRule = { method: string; re: RegExp };

const MEMBER_ID = "[a-z0-9]+(?:-[a-z0-9]+)*";
const SLUG_ID = "[a-z0-9]+(?:-[a-z0-9]+)*";

/** Mutations a workspace member may perform (matched against the stripped path). */
const MEMBER_MUTATIONS: MutationRule[] = [
  { method: "POST", re: /^\/api\/tts$/ },
  { method: "POST", re: new RegExp(`^/api/members/${MEMBER_ID}/chats$`) },
  { method: "POST", re: new RegExp(`^/api/members/${MEMBER_ID}/chats/attachments$`) },
  { method: "POST", re: new RegExp(`^/api/members/${MEMBER_ID}/chats/[^/]+/messages$`) },
  { method: "POST", re: new RegExp(`^/api/members/${MEMBER_ID}/schedules/sch_[a-z0-9]+/run$`) },
  { method: "POST", re: new RegExp(`^/api/workflows/${SLUG_ID}/(?:run|assist)$`) },
  { method: "POST", re: new RegExp(`^/api/workflows/${SLUG_ID}/steps/${SLUG_ID}/test$`) },
  { method: "POST", re: new RegExp(`^/api/catalog/workflows/${SLUG_ID}/assist$`) },
  { method: "POST", re: /^\/api\/memory$/ },
  { method: "DELETE", re: /^\/api\/memory\/entry$/ },
  { method: "POST", re: /^\/api\/memory\/(?:move|retrieve)$/ },
  { method: "POST", re: /^\/api\/knowledge-base\/retrieve$/ },
];

/** Collapse `/api/team/<id>/...` to `/api/...` so policies are written once. */
export function stripTeamPrefix(pathname: string): string {
  const stripped = pathname.replace(/^\/api\/team\/[^/]+(?=\/|$)/, "/api");
  return stripped || "/";
}

/** Extract the team id from `/api/team/:teamId[/...]` routes. */
export function teamIdFromApiPath(pathname: string): string | null {
  const match = /^\/api\/team\/([^/]+)(?=\/|$)/.exec(pathname || "");
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

/**
 * Determine whether an API path targets a team. The legacy unprefixed
 * `/api/team-settings/users` alias is scoped to the default team.
 */
export function requestTeamScope(pathname: string): RequestTeamScope {
  const teamId = teamIdFromApiPath(pathname);
  if (teamId) return { teamId, teamScoped: true };
  if (
    pathname === "/api/team-settings/users" ||
    pathname.startsWith("/api/team-settings/users/")
  ) {
    return { teamId: DEFAULT_TEAM_ID, teamScoped: true };
  }
  return { teamId: null, teamScoped: false };
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function isReadMethod(method: string): boolean {
  return method === "GET" || method === "HEAD" || method === "OPTIONS";
}

export function authorizePortalRequest(
  role: PortalRole,
  method: string,
  pathname: string,
  opts: AuthorizeOptions = {},
): AuthzDecision {
  const rawPath = pathname || "/";
  const upperMethod = String(method || "GET").toUpperCase();
  const path = stripTeamPrefix(rawPath);

  if (opts.superAdmin) return ALLOWED;
  // Webhooks authenticate with their own bearer/provider credentials, never portal cookies.
  if (matchesPrefix(path, "/api/webhooks")) return ALLOWED;
  // Platform account management is super-admin only, in every scope.
  if (matchesPrefix(path, "/api/auth/users")) return FORBIDDEN;

  const teamScoped = opts.teamScoped ?? teamIdFromApiPath(rawPath) !== null;

  if (teamScoped) {
    // Deleting a team is a platform-level action.
    if (/^\/api\/team\/[^/]+$/.test(rawPath) && upperMethod === "DELETE") return FORBIDDEN;
    // Platform integration credentials are never team-scoped.
    if (matchesPrefix(path, "/api/platform")) return FORBIDDEN;
    if (role === "team_admin") return ALLOWED;
    if (ADMIN_ONLY_PREFIXES.some((prefix) => matchesPrefix(path, prefix))) return FORBIDDEN;
    // Self-service account endpoints are available to every signed-in user.
    if (matchesPrefix(path, "/api/auth")) return ALLOWED;
    if (isReadMethod(upperMethod)) return ALLOWED;
    for (const rule of MEMBER_MUTATIONS) {
      if (rule.method === upperMethod && rule.re.test(path)) return ALLOWED;
    }
    return FORBIDDEN;
  }

  // Global (non-team-scoped) requests for non-super users: self-service
  // account endpoints plus read-only team listing and shared catalog.
  if (matchesPrefix(path, "/api/auth")) return ALLOWED;
  if (isReadMethod(upperMethod)) {
    if (
      path === "/api/team" ||
      matchesPrefix(path, "/api/catalog") ||
      matchesPrefix(path, "/api/health")
    ) {
      return ALLOWED;
    }
  }
  return FORBIDDEN;
}

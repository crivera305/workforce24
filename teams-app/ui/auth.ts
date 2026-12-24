import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type {
  PortalRole,
  PortalUserStore,
  PortalUserSummary,
  StoredPasskey,
} from "../bot/lib/portal-users.js";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/server";
import { logger } from "../bot/lib/observability/index.js";
import {
  clientAddress,
  readRawBuffer,
  requestIsHttps,
  sendJson,
  trustProxyEnabled,
  type RouteSession,
} from "./http.js";
import {
  beginPasskeyAuthentication,
  isAuthenticationResponseJSON,
  resolveWebAuthnContext,
  verifyPasskeyAuthentication,
  WEBAUTHN_CHALLENGE_TTL_MS,
} from "./webauthn.js";
import type { PortalSessionStore } from "./sessions.js";
import {
  buildOidcAuthorizationUrl,
  exchangeOidcCode,
  fetchOidcDiscovery,
  fetchOidcJwks,
  OidcError,
  verifyIdToken,
  type OidcConfig,
} from "./oidc.js";

export const SESSION_COOKIE_NAME = "teams_ui_session";
export const LOGIN_PATH = "/login";
export const LOGIN_MFA_PATH = "/login/mfa";
export const LOGOUT_PATH = "/logout";
export const OIDC_LOGIN_PATH = "/auth/oidc/login";
export const OIDC_CALLBACK_PATH = "/auth/oidc/callback";
export const PASSKEY_OPTIONS_PATH = "/auth/passkey/login/options";
export const PASSKEY_VERIFY_PATH = "/auth/passkey/login/verify";
const OIDC_STATE_COOKIE_NAME = "teams_oidc_state";

const DEFAULT_SESSION_TTL_HOURS = 12;
const DEFAULT_IDLE_TIMEOUT_MINUTES = 30;
const LOGIN_RATE_LIMIT_MAX_ATTEMPTS = 10;
const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_BODY_BYTES = 16 * 1024;
const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const OIDC_STATE_TTL_MS = 10 * 60 * 1000;

export type UiAuthConfig = {
  /** Initial admin credentials used only to seed an empty portal account store. */
  bootstrapUsername: string;
  bootstrapPassword: string;
  resetBootstrapAdmin: boolean;
  sessionSecret: Buffer;
  sessionTtlMs: number;
  idleTimeoutMs: number;
  cookieSecure: boolean;
  requireHttps: boolean;
  /** Require TOTP MFA enrollment before team_admin password sign-in succeeds. */
  requireMfaForAdmins: boolean;
  /** Temporary break-glass to enroll MFA while requireMfaForAdmins is enabled. */
  mfaEnrollmentBreakGlass: boolean;
};

export type UiSession = RouteSession;

export type AuthRuntime = {
  config: UiAuthConfig;
  users: PortalUserStore;
  sessions: PortalSessionStore;
  limiter: LoginRateLimiter;
  oidc: OidcConfig | null;
};

function truthy(value: string | undefined): boolean {
  const raw = String(value ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

export function loadUiAuthConfig(env: NodeJS.ProcessEnv = process.env): UiAuthConfig {
  const username = (env.TEAMS_UI_USERNAME ?? "").trim();
  const password = env.TEAMS_UI_PASSWORD ?? "";
  if (!username || !password.trim()) {
    throw new Error(
      "UI login is not configured. Set TEAMS_UI_USERNAME and TEAMS_UI_PASSWORD (see .env.example) before starting the server.",
    );
  }

  const ttlRaw = (env.TEAMS_UI_SESSION_TTL_HOURS ?? "").trim();
  let ttlHours = DEFAULT_SESSION_TTL_HOURS;
  if (ttlRaw) {
    const parsed = Number(ttlRaw);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new Error("TEAMS_UI_SESSION_TTL_HOURS must be a positive number of hours.");
    }
    ttlHours = parsed;
  }

  const idleRaw = (env.TEAMS_UI_IDLE_TIMEOUT_MINUTES ?? "").trim();
  let idleMinutes = DEFAULT_IDLE_TIMEOUT_MINUTES;
  if (idleRaw) {
    const parsed = Number(idleRaw);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new Error("TEAMS_UI_IDLE_TIMEOUT_MINUTES must be a positive number of minutes.");
    }
    idleMinutes = parsed;
  }

  const rawSessionSecret = (env.TEAMS_UI_SESSION_SECRET ?? "").trim();
  // Without an explicit session secret, derive a signing key from the bootstrap
  // credentials. Server-side sessions are unaffected by a key rotation.
  const sessionSecret = rawSessionSecret
    ? createHmac("sha256", "teams-ui-session-secret").update(rawSessionSecret).digest()
    : scryptSync(password, `teams-ui-session:${username}`, 32);

  return {
    bootstrapUsername: username,
    bootstrapPassword: password,
    resetBootstrapAdmin: truthy(env.TEAMS_UI_BOOTSTRAP_RESET),
    sessionSecret,
    sessionTtlMs: Math.round(ttlHours * 60 * 60 * 1000),
    idleTimeoutMs: Math.round(idleMinutes * 60 * 1000),
    cookieSecure: truthy(env.TEAMS_UI_COOKIE_SECURE),
    requireHttps: truthy(env.TEAMS_UI_REQUIRE_HTTPS),
    requireMfaForAdmins: truthy(env.TEAMS_REQUIRE_MFA_FOR_ADMINS),
    mfaEnrollmentBreakGlass: truthy(env.TEAMS_MFA_ENROLLMENT_BREAK_GLASS),
  };
}

// ---------------------------------------------------------------------------
// Signed short-lived tokens (MFA challenges, OIDC state)
// ---------------------------------------------------------------------------

export type SignedTokenPayload = { typ: string; exp: number; [key: string]: unknown };

export function signAuthToken(config: Pick<UiAuthConfig, "sessionSecret">, payload: SignedTokenPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = createHmac("sha256", config.sessionSecret).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

export function verifyAuthToken<T extends SignedTokenPayload = SignedTokenPayload>(
  config: Pick<UiAuthConfig, "sessionSecret">,
  token: string,
  expectedType: string,
  now = Date.now(),
): T | null {
  const dot = token.indexOf(".");
  if (dot <= 0 || dot === token.length - 1 || token.indexOf(".", dot + 1) !== -1) return null;
  const payload = token.slice(0, dot);
  const supplied = token.slice(dot + 1);
  const expected = createHmac("sha256", config.sessionSecret).update(payload).digest("base64url");
  const suppliedBuf = Buffer.from(supplied, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (suppliedBuf.length !== expectedBuf.length || !timingSafeEqual(suppliedBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (record.typ !== expectedType) return null;
    if (typeof record.exp !== "number" || !Number.isFinite(record.exp) || record.exp <= now) return null;
    return record as T;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Session cookies (server-side session id, HMAC-signed in the cookie)
// ---------------------------------------------------------------------------

function signSessionId(config: Pick<UiAuthConfig, "sessionSecret">, sessionId: string): string {
  const signature = createHmac("sha256", config.sessionSecret)
    .update(`session:${sessionId}`)
    .digest("base64url");
  return `${sessionId}.${signature}`;
}

function verifySessionCookieValue(
  config: Pick<UiAuthConfig, "sessionSecret">,
  token: string,
): string | null {
  const dot = token.indexOf(".");
  if (dot <= 0 || dot === token.length - 1 || token.indexOf(".", dot + 1) !== -1) return null;
  const sessionId = token.slice(0, dot);
  const supplied = token.slice(dot + 1);
  const expected = createHmac("sha256", config.sessionSecret)
    .update(`session:${sessionId}`)
    .digest("base64url");
  const suppliedBuf = Buffer.from(supplied, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (suppliedBuf.length !== expectedBuf.length || !timingSafeEqual(suppliedBuf, expectedBuf)) {
    return null;
  }
  return sessionId;
}

function parseCookieHeader(header: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!header) return cookies;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    if (!name) continue;
    const rawValue = part.slice(index + 1).trim();
    let value = rawValue;
    try {
      value = decodeURIComponent(rawValue);
    } catch {
      // Keep the raw value; verification will reject malformed tokens.
    }
    cookies.set(name, value);
  }
  return cookies;
}

function cookieAttributes(config: UiAuthConfig, req?: IncomingMessage): string[] {
  const attributes = ["Path=/", "HttpOnly", "SameSite=Lax"];
  if (config.cookieSecure || config.requireHttps || (req && requestIsHttps(req))) {
    attributes.push("Secure");
  }
  return attributes;
}

export function sessionCookieHeader(
  config: UiAuthConfig,
  token: string,
  req?: IncomingMessage,
): string {
  const maxAge = Math.max(1, Math.floor(config.sessionTtlMs / 1000));
  return [
    `${SESSION_COOKIE_NAME}=${token}`,
    ...cookieAttributes(config, req),
    `Max-Age=${maxAge}`,
  ].join("; ");
}

export function clearSessionCookieHeader(config: UiAuthConfig, req?: IncomingMessage): string {
  return [
    `${SESSION_COOKIE_NAME}=`,
    ...cookieAttributes(config, req),
    "Max-Age=0",
  ].join("; ");
}

function oidcStateCookieHeader(config: UiAuthConfig, value: string, req?: IncomingMessage): string {
  return [
    `${OIDC_STATE_COOKIE_NAME}=${value}`,
    "Path=/auth/oidc",
    "HttpOnly",
    "SameSite=Lax",
    ...(config.cookieSecure || config.requireHttps || (req && requestIsHttps(req)) ? ["Secure"] : []),
    `Max-Age=${Math.floor(OIDC_STATE_TTL_MS / 1000)}`,
  ].join("; ");
}

function clearOidcStateCookieHeader(config: UiAuthConfig, req?: IncomingMessage): string {
  return [
    `${OIDC_STATE_COOKIE_NAME}=`,
    "Path=/auth/oidc",
    "HttpOnly",
    "SameSite=Lax",
    ...(config.cookieSecure || config.requireHttps || (req && requestIsHttps(req)) ? ["Secure"] : []),
    "Max-Age=0",
  ].join("; ");
}

function sessionIdFromRequest(req: IncomingMessage, config: UiAuthConfig): string | null {
  const token = parseCookieHeader(req.headers.cookie).get(SESSION_COOKIE_NAME);
  if (!token) return null;
  return verifySessionCookieValue(config, token);
}

export function readUiSession(
  req: IncomingMessage,
  runtime: Pick<AuthRuntime, "config" | "users" | "sessions">,
  now = Date.now(),
): UiSession | null {
  const sessionId = sessionIdFromRequest(req, runtime.config);
  if (!sessionId) return null;
  const record = runtime.sessions.get(sessionId, now);
  if (!record) return null;
  const user = runtime.users.getSessionUser(record.user_id);
  if (!user || user.disabled) {
    runtime.sessions.revoke(sessionId, now);
    return null;
  }
  return {
    sessionId: record.id,
    userId: user.id,
    username: user.username,
    name: user.name,
    email: user.email,
    role: user.role as PortalRole,
    superAdmin: Boolean(user.super_admin),
    teams: (user.teams ?? []).map((membership) => ({
      team_id: membership.team_id,
      role: membership.role,
    })),
    issuedAt: record.created_at,
    lastSeenAt: record.last_seen_at,
    expiresAt: record.expires_at,
  };
}

export function issueSession(
  runtime: Pick<AuthRuntime, "config" | "sessions">,
  user: Pick<PortalUserSummary, "id" | "username">,
  req: IncomingMessage,
  now = Date.now(),
): { sessionId: string; cookie: string } {
  const userAgent = String(req.headers["user-agent"] ?? "").slice(0, 512);
  const session = runtime.sessions.create(
    user.id,
    user.username,
    { ip: clientAddress(req), userAgent },
    now,
  );
  const cookie = sessionCookieHeader(runtime.config, signSessionId(runtime.config, session.id), req);
  return { sessionId: session.id, cookie };
}

export function safeNextPath(raw: string | null | undefined): string {
  const value = (raw ?? "").trim();
  if (!value) return "/";
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/";
  if (/[\u0000-\u001f\u007f]/.test(value)) return "/";
  if (value === LOGIN_PATH || value.startsWith(`${LOGIN_PATH}?`) || value === LOGOUT_PATH) {
    return "/";
  }
  return value;
}

export function isPublicPortalPath(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/landing" ||
    pathname === "/landing/" ||
    pathname === "/landing.html" ||
    pathname.startsWith("/landing/") ||
    pathname === "/install.sh" ||
    pathname === "/install/source.tar.gz" ||
    pathname === "/api/health" ||
    pathname === "/api/webhooks" ||
    pathname.startsWith("/api/webhooks/") ||
    pathname === LOGIN_PATH ||
    pathname === LOGIN_MFA_PATH ||
    pathname === LOGOUT_PATH ||
    pathname === OIDC_LOGIN_PATH ||
    pathname === OIDC_CALLBACK_PATH ||
    pathname === PASSKEY_OPTIONS_PATH ||
    pathname === PASSKEY_VERIFY_PATH
  );
}

export function isWebhookPath(pathname: string): boolean {
  return pathname === "/api/webhooks" || pathname.startsWith("/api/webhooks/");
}

function normalizeHost(raw: string): string {
  const host = raw.trim().toLowerCase();
  if (!host) return "";
  try {
    const url = new URL(`http://${host}`);
    return `${url.hostname.toLowerCase()}${url.port ? `:${url.port}` : ""}`;
  } catch {
    return host;
  }
}

/**
 * Defense-in-depth CSRF guard for state-changing requests. The session cookie
 * is already SameSite=Lax, but rejecting a mismatched Origin/Referer (or an
 * explicit cross-site fetch metadata hint) blocks same-site subdomain abuse
 * and future cookie-policy regressions. Non-browser clients that omit both
 * headers (curl, tests, webhook providers) are still allowed.
 */
export function isSameOriginMutation(req: IncomingMessage): boolean {
  const method = String(req.method || "GET").toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return true;
  const fetchSite = String(req.headers["sec-fetch-site"] || "").toLowerCase();
  if (fetchSite === "cross-site") return false;
  const origin = String(req.headers.origin || "").trim();
  // Some embedded/sandboxed browsing contexts send an opaque `Origin: null`.
  // Only trust it when the browser explicitly labels the request same-origin
  // (a sandboxed iframe on another origin reports same-site/cross-site).
  if (origin.toLowerCase() === "null") return fetchSite === "same-origin";
  const source = origin || String(req.headers.referer || "").trim();
  if (!source) return true;
  let parsed: URL;
  try {
    parsed = new URL(source);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  const hostHeader = trustProxyEnabled()
    ? String(req.headers["x-forwarded-host"] || req.headers.host || "")
    : String(req.headers.host || "");
  const expectedHost = normalizeHost(hostHeader.split(",")[0] || "");
  if (!expectedHost) return false;
  return normalizeHost(parsed.host) === expectedHost;
}

export function denyUnauthenticatedRequest(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): void {
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/marketplace/")) {
    sendJson(res, 401, { error: "Authentication required.", code: "unauthenticated" });
    return;
  }
  if (req.method === "GET" || req.method === "HEAD") {
    const next = encodeURIComponent(`${url.pathname}${url.search}`);
    res.writeHead(302, {
      location: `${LOGIN_PATH}?next=${next}`,
      "cache-control": "no-store",
    });
    res.end();
    return;
  }
  sendJson(res, 401, { error: "Authentication required.", code: "unauthenticated" });
}

export class LoginRateLimiter {
  private readonly attempts = new Map<string, number[]>();

  constructor(
    private readonly maxAttempts = LOGIN_RATE_LIMIT_MAX_ATTEMPTS,
    private readonly windowMs = LOGIN_RATE_LIMIT_WINDOW_MS,
  ) {}

  private recent(key: string, now: number): number[] {
    const cutoff = now - this.windowMs;
    const recent = (this.attempts.get(key) ?? []).filter((timestamp) => timestamp > cutoff);
    if (recent.length) this.attempts.set(key, recent);
    else this.attempts.delete(key);
    return recent;
  }

  isBlocked(key: string, now = Date.now()): boolean {
    return this.recent(key, now).length >= this.maxAttempts;
  }

  recordFailure(key: string, now = Date.now()): void {
    const recent = this.recent(key, now);
    recent.push(now);
    this.attempts.set(key, recent);
  }

  reset(key: string): void {
    this.attempts.delete(key);
  }
}

// ---------------------------------------------------------------------------
// Login / MFA pages
// ---------------------------------------------------------------------------

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const AUTH_BRAND_MARK = `<svg viewBox="0 0 28 28" focusable="false" aria-hidden="true">
  <rect x="1" y="1" width="26" height="26" rx="8" class="brand-mark-bg" />
  <path d="M9.2 19.6 14 8.2l4.8 11.4M11 16.1h6" class="brand-mark-stroke" />
  <circle cx="21.4" cy="7.2" r="2" class="brand-mark-dot" />
</svg>`;

const AUTH_THEME_TOGGLE = `<button
  class="icon-button theme-toggle"
  id="theme-toggle"
  type="button"
  aria-label="Theme preference: system. Switch to light theme."
  title="Theme preference"
  aria-live="polite"
>
  <svg class="theme-icon theme-icon--system" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
    <rect x="2.5" y="4" width="15" height="10" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.4" />
    <path d="M7.5 17h5M10 14v3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
  </svg>
  <svg class="theme-icon theme-icon--light" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
    <circle cx="10" cy="10" r="3.4" fill="none" stroke="currentColor" stroke-width="1.4" />
    <path
      d="M10 2.2v1.6M10 16.2v1.6M2.2 10h1.6M16.2 10h1.6M4.5 4.5l1.1 1.1M14.4 14.4l1.1 1.1M15.5 4.5l-1.1 1.1M5.6 14.4l-1.1 1.1"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
    />
  </svg>
  <svg class="theme-icon theme-icon--dark" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
    <path
      d="M16.4 12.3A7 7 0 1 1 7.7 3.6a5.6 5.6 0 0 0 8.7 8.7Z"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linejoin="round"
    />
  </svg>
</button>`;

function authThemeScript(nonce: string): string {
  return `<script nonce="${escapeHtml(nonce)}">
(function () {
  var PREF_LABELS = {
    system: { next: "light", label: "Theme preference: system. Switch to light theme." },
    light: { next: "dark", label: "Theme preference: light. Switch to dark theme." },
    dark: { next: "system", label: "Theme preference: dark. Switch to system theme." },
  };
  var api = window.Agent24Theme;
  var button = document.getElementById("theme-toggle");
  var meta = document.querySelector('meta[name="theme-color"]');
  if (!api || !button) return;
  function sync() {
    var pref = api.read();
    var resolved = api.apply(pref);
    var labels = PREF_LABELS[pref] || PREF_LABELS.system;
    button.setAttribute("aria-label", labels.label);
    button.setAttribute("title", labels.label);
    button.dataset.themePref = pref;
    if (meta) meta.setAttribute("content", resolved === "dark" ? "#141714" : "#fcfcfc");
  }
  button.addEventListener("click", function () {
    var current = api.read();
    var next = (PREF_LABELS[current] || PREF_LABELS.system).next;
    try {
      window.localStorage.setItem(api.STORAGE_KEY, next);
    } catch {}
    api.apply(next);
    sync();
  });
  sync();
})();
</script>`;
}

function renderAuthShell(
  title: string,
  subtitle: string,
  body: string,
  nonce?: string,
): string {
  return `<!doctype html>
<html lang="en" data-theme-pref="system" data-color-scheme="light">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="robots" content="noindex, nofollow" />
  <meta name="theme-color" content="#fcfcfc" />
  <title>${escapeHtml(title)} · Agent24 Teams</title>
  <link rel="icon" href="/landing/favicon.svg" type="image/svg+xml" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link
    href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap"
    rel="stylesheet"
  />
  <script src="/landing/theme.js"></script>
  <link rel="stylesheet" href="/landing/theme.css?v=2" />
  <link rel="stylesheet" href="/landing/auth.css?v=1" />
</head>
<body class="auth-page">
  <header class="auth-top">
    <div class="auth-top-inner">
      <a class="brand" href="/" aria-label="Agent24 home">
        <span class="brand-mark" aria-hidden="true">${AUTH_BRAND_MARK}</span>
        <span class="brand-name">Agent24</span>
        <span class="brand-badge">Teams</span>
      </a>
      <div class="auth-top-actions">
        <a class="auth-nav-link" href="/">← Back to Agent24</a>
        ${AUTH_THEME_TOGGLE}
      </div>
    </div>
  </header>

  <main class="auth-main" id="auth-main">
    <div class="auth-grid">
      <section class="auth-aside">
        <p class="auth-eyebrow">Agent24 Teams · Local-first workspace</p>
        <p class="auth-aside-title">
          Members your team can actually <em class="accent">delegate</em> to.
        </p>
        <p class="auth-aside-copy">
          Sign in to shape members, run AI or app-only workflows, and review every step — all
          from a workspace you host yourself.
        </p>
        <ul class="auth-points">
          <li>
            <span class="auth-point-mark" aria-hidden="true"></span>
            <span><strong>One local stack.</strong> SQLite, YAML, and encrypted state on your machine.</span>
          </li>
          <li>
            <span class="auth-point-mark" aria-hidden="true"></span>
            <span><strong>AI optional.</strong> Mix model steps with app-only tools, or skip models entirely.</span>
          </li>
          <li>
            <span class="auth-point-mark" aria-hidden="true"></span>
            <span><strong>Every run recorded.</strong> Triggers, steps, outputs, and failures stay auditable.</span>
          </li>
        </ul>
      </section>

      <section class="auth-card">
        <h1 id="auth-title">${escapeHtml(title)}</h1>
        <p class="auth-subtitle">${escapeHtml(subtitle)}</p>
        ${body}
      </section>
    </div>
  </main>

  <footer class="auth-foot">Self-hosted · Git-native · AI optional</footer>
  ${nonce ? authThemeScript(nonce) : ""}
</body>
</html>
`;
}

function newScriptNonce(): string {
  return randomBytes(16).toString("base64");
}

function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

function authPageCsp(nonce?: string): string {
  const scriptSrc = nonce ? `script-src 'nonce-${nonce}' 'self'` : "script-src 'self'";
  return [
    "default-src 'none'",
    "style-src 'self' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "img-src 'self' data:",
    scriptSrc,
    "connect-src 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join("; ");
}

/**
 * Browser-side WebAuthn helper for the sign-in pages. Supports:
 * - `discoverable`: click fetches `/auth/passkey/login/options` and prompts
 *   for any resident passkey for this site.
 * - `bound`: options and a server-signed challenge token are embedded (used
 *   for the password+passkey second factor or as an alternative to TOTP).
 */
function passkeyClientScript(opts: {
  nonce: string;
  mode: "discoverable" | "bound";
  next: string;
  options?: PublicKeyCredentialRequestOptionsJSON;
  challengeToken?: string;
  buttonId: string;
  errorId: string;
}): string {
  const config = safeJsonForScript({
    mode: opts.mode,
    next: opts.next,
    options: opts.options ?? null,
    challengeToken: opts.challengeToken ?? null,
    buttonId: opts.buttonId,
    errorId: opts.errorId,
  });
  return `<script nonce="${escapeHtml(opts.nonce)}">
(function () {
  const config = ${config};
  const btn = document.getElementById(config.buttonId);
  const errEl = document.getElementById(config.errorId);
  function showError(message) {
    if (!errEl) return;
    errEl.textContent = message;
    errEl.hidden = false;
  }
  function clearError() {
    if (!errEl) return;
    errEl.textContent = "";
    errEl.hidden = true;
  }
  function b64urlToBuf(value) {
    const pad = value.length % 4 === 0 ? "" : "=".repeat(4 - (value.length % 4));
    const b64 = String(value).replace(/-/g, "+").replace(/_/g, "/") + pad;
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  function bufToB64url(buf) {
    const bytes = new Uint8Array(buf);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
  }
  function requestOptions(options) {
    return {
      ...options,
      challenge: b64urlToBuf(options.challenge),
      ...(options.allowCredentials
        ? {
            allowCredentials: options.allowCredentials.map((c) => ({
              ...c,
              id: b64urlToBuf(c.id),
            })),
          }
        : {}),
    };
  }
  function serializeAssertion(credential) {
    const r = credential.response;
    return {
      id: credential.id,
      rawId: bufToB64url(credential.rawId),
      type: credential.type,
      ...(credential.authenticatorAttachment
        ? { authenticatorAttachment: credential.authenticatorAttachment }
        : {}),
      clientExtensionResults:
        typeof credential.getClientExtensionResults === "function"
          ? credential.getClientExtensionResults()
          : {},
      response: {
        clientDataJSON: bufToB64url(r.clientDataJSON),
        authenticatorData: bufToB64url(r.authenticatorData),
        signature: bufToB64url(r.signature),
        ...(r.userHandle ? { userHandle: bufToB64url(r.userHandle) } : {}),
      },
    };
  }
  if (!btn) return;
  btn.addEventListener("click", async () => {
    clearError();
    if (!window.PublicKeyCredential || !navigator.credentials) {
      showError("This browser does not support passkeys. Use your password instead.");
      return;
    }
    btn.disabled = true;
    try {
      let options = config.options;
      let challengeToken = config.challengeToken;
      if (config.mode === "discoverable") {
        const optRes = await fetch(${safeJsonForScript(PASSKEY_OPTIONS_PATH)}, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ next: config.next }),
        });
        const optData = await optRes.json().catch(() => ({}));
        if (!optRes.ok) throw new Error(optData.error || "Could not start passkey sign-in.");
        options = optData.options;
        challengeToken = optData.challengeToken;
      }
      const assertion = await navigator.credentials.get({
        publicKey: requestOptions(options),
      });
      if (!assertion) throw new Error("Passkey sign-in was cancelled.");
      const res = await fetch(${safeJsonForScript(PASSKEY_VERIFY_PATH)}, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          challengeToken,
          response: serializeAssertion(assertion),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Passkey sign-in failed.");
      window.location.assign(data.redirect || config.next || "/");
    } catch (err) {
      showError(err && err.message ? err.message : "Passkey sign-in failed.");
      btn.disabled = false;
    }
  });
})();
</script>`;
}

function passkeyButtonBlock(nonce: string, next: string, mode: "discoverable"): string {
  return `<div class="auth-divider">or</div>
    <button type="button" class="auth-passkey" id="auth-passkey-btn">Sign in with a passkey</button>
    <div class="auth-error" id="auth-passkey-error" role="alert" hidden></div>
    ${passkeyClientScript({
      nonce,
      mode,
      next,
      buttonId: "auth-passkey-btn",
      errorId: "auth-passkey-error",
    })}`;
}

export function renderLoginPage(opts: {
  next: string;
  error?: string;
  username?: string;
  oidc?: { label: string } | null;
  scriptNonce?: string;
}): string {
  const nextPath = safeNextPath(opts.next);
  const next = escapeHtml(nextPath);
  const username = escapeHtml(opts.username ?? "");
  const error = opts.error
    ? `<div class="auth-error" role="alert">${escapeHtml(opts.error)}</div>`
    : "";
  const sso = opts.oidc
    ? `<div class="auth-divider">or</div>
    <a class="auth-sso" href="${OIDC_LOGIN_PATH}?next=${encodeURIComponent(nextPath)}">Sign in with ${escapeHtml(opts.oidc.label)}</a>`
    : "";
  const passkey = opts.scriptNonce ? passkeyButtonBlock(opts.scriptNonce, nextPath, "discoverable") : "";
  return renderAuthShell(
    "Sign in",
    "Sign in with your Agent24 account.",
    `${error}
    <form method="post" action="${LOGIN_PATH}">
      <input type="hidden" name="next" value="${next}" />
      <label for="auth-username">Username</label>
      <input id="auth-username" name="username" type="text" value="${username}" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus />
      <label for="auth-password">Password</label>
      <input id="auth-password" name="password" type="password" autocomplete="current-password" required />
      <button type="submit">Sign in</button>
    </form>${passkey}${sso}`,
    opts.scriptNonce,
  );
}

export function renderMfaPage(opts: {
  next: string;
  challenge: string;
  error?: string;
  username?: string;
  passkey?: {
    options: PublicKeyCredentialRequestOptionsJSON;
    challengeToken: string;
  } | null;
  scriptNonce?: string;
}): string {
  const nextPath = safeNextPath(opts.next);
  const next = escapeHtml(nextPath);
  const challenge = escapeHtml(opts.challenge);
  const error = opts.error
    ? `<div class="auth-error" role="alert">${escapeHtml(opts.error)}</div>`
    : "";
  const passkeyBlock =
    opts.passkey && opts.scriptNonce
      ? `<div class="auth-divider">or</div>
    <button type="button" class="auth-passkey" id="auth-passkey-btn">Use a passkey instead</button>
    <div class="auth-error" id="auth-passkey-error" role="alert" hidden></div>
    ${passkeyClientScript({
      nonce: opts.scriptNonce,
      mode: "bound",
      next: nextPath,
      options: opts.passkey.options,
      challengeToken: opts.passkey.challengeToken,
      buttonId: "auth-passkey-btn",
      errorId: "auth-passkey-error",
    })}`
      : "";
  return renderAuthShell(
    "Two-factor authentication",
    "Enter the 6-digit code from your authenticator app, or a one-time recovery code.",
    `${error}
    <form method="post" action="${LOGIN_MFA_PATH}">
      <input type="hidden" name="next" value="${next}" />
      <input type="hidden" name="challenge" value="${challenge}" />
      <label for="auth-code">Authentication code</label>
      <input id="auth-code" name="code" type="text" inputmode="text" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" required autofocus />
      <button type="submit">Verify code</button>
    </form>${passkeyBlock}`,
    opts.scriptNonce,
  );
}

export function renderPasskeyPage(opts: {
  next: string;
  options: PublicKeyCredentialRequestOptionsJSON;
  challengeToken: string;
  error?: string;
  scriptNonce: string;
}): string {
  const nextPath = safeNextPath(opts.next);
  const error = opts.error
    ? `<div class="auth-error" role="alert">${escapeHtml(opts.error)}</div>`
    : "";
  return renderAuthShell(
    "Use your passkey",
    "Confirm it's you with Face ID, Touch ID, Windows Hello, or your security key to finish signing in.",
    `${error}
    <button type="button" class="auth-passkey" id="auth-passkey-btn">Continue with a passkey</button>
    <div class="auth-error" id="auth-passkey-error" role="alert" hidden></div>
    <p class="auth-hint"><a class="auth-back" href="${LOGIN_PATH}?next=${encodeURIComponent(nextPath)}">Use your password instead</a></p>
    ${passkeyClientScript({
      nonce: opts.scriptNonce,
      mode: "bound",
      next: nextPath,
      options: opts.options,
      challengeToken: opts.challengeToken,
      buttonId: "auth-passkey-btn",
      errorId: "auth-passkey-error",
    })}`,
    opts.scriptNonce,
  );
}

function sendAuthPage(
  res: ServerResponse,
  status: number,
  html: string,
  extraHeaders: Record<string, string> = {},
  includeBody = true,
  scriptNonce?: string,
): void {
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy": authPageCsp(scriptNonce),
    "x-frame-options": "DENY",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    ...extraHeaders,
  });
  res.end(includeBody ? html : undefined);
}

function sendLoginPage(
  res: ServerResponse,
  status: number,
  opts: { next: string; error?: string; username?: string; oidc?: { label: string } | null },
  extraHeaders: Record<string, string> = {},
  includeBody = true,
): void {
  const nonce = newScriptNonce();
  sendAuthPage(
    res,
    status,
    renderLoginPage({ ...opts, scriptNonce: nonce }),
    extraHeaders,
    includeBody,
    nonce,
  );
}

function sendMfaPage(
  res: ServerResponse,
  status: number,
  opts: {
    next: string;
    challenge: string;
    error?: string;
    username?: string;
    passkey?: {
      options: PublicKeyCredentialRequestOptionsJSON;
      challengeToken: string;
    } | null;
  },
  extraHeaders: Record<string, string> = {},
): void {
  const nonce = newScriptNonce();
  sendAuthPage(
    res,
    status,
    renderMfaPage({ ...opts, scriptNonce: nonce }),
    extraHeaders,
    true,
    nonce,
  );
}

function sendPasskeyPage(
  res: ServerResponse,
  status: number,
  opts: {
    next: string;
    options: PublicKeyCredentialRequestOptionsJSON;
    challengeToken: string;
    error?: string;
  },
): void {
  const nonce = newScriptNonce();
  sendAuthPage(
    res,
    status,
    renderPasskeyPage({ ...opts, scriptNonce: nonce }),
    {},
    true,
    nonce,
  );
}

async function readFormBody(req: IncomingMessage): Promise<Record<string, string>> {
  const raw = (await readRawBuffer(req, MAX_LOGIN_BODY_BYTES)).toString("utf8");
  const contentType = String(req.headers["content-type"] || "").toLowerCase();
  if (contentType.includes("application/json")) {
    if (!raw.trim()) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Invalid request body.");
    }
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (value !== undefined && value !== null) out[key] = String(value);
    }
    return out;
  }
  const params = new URLSearchParams(raw);
  const out: Record<string, string> = {};
  for (const [key, value] of params.entries()) out[key] = value;
  return out;
}

// ---------------------------------------------------------------------------
// OIDC sign-in
// ---------------------------------------------------------------------------

function safeStringEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a, "utf8").digest();
  const hb = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(ha, hb);
}

function oidcProvisionUsername(users: PortalUserStore, claims: {
  sub: string;
  email?: string;
  preferred_username?: string;
}): string {
  const rawCandidate =
    claims.preferred_username || claims.email?.split("@")[0] || `oidc-${claims.sub}`;
  let base = String(rawCandidate)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._@-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .slice(0, 56);
  if (base.length < 2) base = `user-${base}`.replace(/-+$/, "") || "oidc-user";
  if (!/^[a-z0-9]/.test(base)) base = `u-${base}`;
  let candidate = base.slice(0, 64);
  let n = 2;
  while (users.getByUsername(candidate)) {
    const suffix = `-${n++}`;
    candidate = `${base.slice(0, 64 - suffix.length)}${suffix}`;
  }
  return candidate;
}

function oidcLog(level: "info" | "warn", event: string, fields: Record<string, unknown>): void {
  logger[level](event, { component: "ui.auth", event, ...fields });
}

function oidcFailureRedirect(
  req: IncomingMessage,
  res: ServerResponse,
  runtime: AuthRuntime,
  opts: { status: number; error: string; next: string },
): void {
  sendLoginPage(
    res,
    opts.status,
    { next: opts.next, error: opts.error, oidc: runtime.oidc ? { label: runtime.oidc.label } : null },
    { "set-cookie": clearOidcStateCookieHeader(runtime.config, req) },
  );
}

async function handleOidcLogin(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  runtime: AuthRuntime,
): Promise<void> {
  const oidc = runtime.oidc!;
  const next = safeNextPath(url.searchParams.get("next"));
  let discovery;
  try {
    discovery = await fetchOidcDiscovery(oidc);
  } catch (err) {
    oidcLog("warn", "auth.oidc_discovery_failed", {
      error_code: err instanceof OidcError ? err.code : "unknown",
      ip: clientAddress(req),
    });
    sendLoginPage(
      res,
      502,
      { next, error: "Single sign-on is temporarily unavailable.", oidc: { label: oidc.label } },
    );
    return;
  }
  const now = Date.now();
  const state = randomBytes(24).toString("base64url");
  const nonce = randomBytes(24).toString("base64url");
  const signedState = signAuthToken(runtime.config, {
    typ: "oidc_state",
    state,
    nonce,
    next,
    exp: now + OIDC_STATE_TTL_MS,
  });
  res.setHeader("set-cookie", oidcStateCookieHeader(runtime.config, signedState, req));
  res.writeHead(302, {
    location: buildOidcAuthorizationUrl(discovery, oidc, { state, nonce }),
    "cache-control": "no-store",
  });
  res.end();
}

async function handleOidcCallback(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  runtime: AuthRuntime,
): Promise<void> {
  const oidc = runtime.oidc!;
  const { config, users, sessions } = runtime;
  const ip = clientAddress(req);
  const queryState = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  const oidcError = url.searchParams.get("error") ?? "";

  const rawStateCookie = parseCookieHeader(req.headers.cookie).get(OIDC_STATE_COOKIE_NAME) ?? "";
  const storedState = rawStateCookie
    ? verifyAuthToken<SignedTokenPayload & { state: string; nonce: string; next: string }>(
        config,
        rawStateCookie,
        "oidc_state",
      )
    : null;
  const next = safeNextPath(storedState?.next);

  const deny = (status: number, error: string) => {
    oidcFailureRedirect(req, res, runtime, { status, error, next });
  };

  if (oidcError) {
    oidcLog("warn", "auth.oidc_denied_by_provider", { error_code: "provider_error", ip });
    deny(401, "Single sign-on was cancelled.");
    return;
  }
  if (!storedState || !queryState || !safeStringEqual(queryState, storedState.state)) {
    oidcLog("warn", "auth.oidc_state_mismatch", { error_code: "state_mismatch", ip });
    deny(400, "Sign-in session expired. Please try again.");
    return;
  }
  if (!code) {
    oidcLog("warn", "auth.oidc_missing_code", { error_code: "missing_code", ip });
    deny(400, "Single sign-on failed. Please try again.");
    return;
  }

  try {
    const discovery = await fetchOidcDiscovery(oidc);
    const { id_token } = await exchangeOidcCode({ discovery, config: oidc, code });
    let jwks = await fetchOidcJwks(discovery.jwks_uri);
    let claims;
    try {
      claims = verifyIdToken({
        idToken: id_token,
        jwks,
        issuer: discovery.issuer,
        clientId: oidc.clientId,
        nonce: storedState.nonce,
      });
    } catch (err) {
      if (err instanceof OidcError && err.code === "invalid_signature") {
        // Signing keys may have rotated since the last fetch; retry once.
        jwks = await fetchOidcJwks(discovery.jwks_uri, { force: true });
        claims = verifyIdToken({
          idToken: id_token,
          jwks,
          issuer: discovery.issuer,
          clientId: oidc.clientId,
          nonce: storedState.nonce,
        });
      } else {
        throw err;
      }
    }

    if (claims.email_verified === false) {
      oidcLog("warn", "auth.oidc_email_unverified", { ip });
      deny(403, "Single sign-on requires a verified email address.");
      return;
    }

    let user: PortalUserSummary | null = null;
    const candidates = [claims.email, claims.preferred_username]
      .map((value) => String(value ?? "").trim().toLowerCase())
      .filter(Boolean);
    for (const candidate of new Set(candidates)) {
      const match = users.getByEmail(candidate) ?? users.getByUsername(candidate);
      if (match) {
        user = users.getSummary(match.id);
        break;
      }
    }

    if (!user) {
      if (!oidc.jitMembers) {
        oidcLog("warn", "auth.oidc_login_denied", { reason: "no_linked_account", ip });
        deny(403, "No portal account is linked to that identity.");
        return;
      }
      const username = oidcProvisionUsername(users, claims);
      const validEmail = claims.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(claims.email.trim())
        ? claims.email.trim().toLowerCase()
        : undefined;
      user = users.create({
        username,
        password: randomBytes(32).toString("base64url"),
        name: claims.name || username,
        email: validEmail,
        role: "member",
      });
      oidcLog("info", "auth.oidc_user_provisioned", {
        user_id: user.id,
        username: user.username,
        role: user.role,
        ip,
      });
    }

    if (user.disabled) {
      oidcLog("warn", "auth.oidc_login_denied", {
        reason: "account_disabled",
        user_id: user.id,
        username: user.username,
        ip,
      });
      deny(403, "This account is disabled.");
      return;
    }

    if (user.mfa_enabled) {
      const challenge = signAuthToken(config, {
        typ: "mfa",
        uid: user.id,
        exp: Date.now() + MFA_CHALLENGE_TTL_MS,
      });
      const passkey =
        user.passkey_count > 0
          ? await buildBoundPasskeyChallenge(runtime, req, user, next, Date.now())
          : null;
      oidcLog("info", "auth.mfa_challenge_issued", {
        user_id: user.id,
        username: user.username,
        method: "oidc",
        ip,
      });
      res.setHeader("set-cookie", clearOidcStateCookieHeader(config, req));
      sendMfaPage(res, 200, { next, challenge, username: user.username, passkey });
      return;
    }

    if (user.passkey_count > 0) {
      const { options, challengeToken } = await buildBoundPasskeyChallenge(
        runtime,
        req,
        user,
        next,
        Date.now(),
      );
      oidcLog("info", "auth.passkey_challenge_issued", {
        user_id: user.id,
        username: user.username,
        method: "oidc",
        ip,
      });
      res.setHeader("set-cookie", clearOidcStateCookieHeader(config, req));
      sendPasskeyPage(res, 200, { next, options, challengeToken });
      return;
    }

    const { cookie } = issueSession(runtime, user, req);
    users.recordLogin(user.id);
    oidcLog("info", "auth.login_succeeded", {
      user_id: user.id,
      username: user.username,
      role: user.role,
      method: "oidc",
      ip,
    });
    res.setHeader("set-cookie", [cookie, clearOidcStateCookieHeader(config, req)]);
    res.writeHead(303, { location: next, "cache-control": "no-store" });
    res.end();
  } catch (err) {
    oidcLog("warn", "auth.oidc_failed", {
      error_code: err instanceof OidcError ? err.code : "unknown",
      ip,
    });
    deny(401, "Single sign-on failed. Please try again.");
  }
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

function logAuth(
  level: "info" | "warn",
  event: string,
  fields: Record<string, unknown>,
): void {
  logger[level](event, { component: "ui.auth", event, ...fields });
}

const MAX_PASSKEY_BODY_BYTES = 64 * 1024;

async function readAuthJsonBody(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  try {
    const raw = (await readRawBuffer(req, MAX_PASSKEY_BODY_BYTES)).toString("utf8");
    if (!raw.trim()) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function buildBoundPasskeyChallenge(
  runtime: Pick<AuthRuntime, "config" | "users">,
  req: IncomingMessage,
  user: Pick<PortalUserSummary, "id">,
  next: string,
  now: number,
): Promise<{ options: PublicKeyCredentialRequestOptionsJSON; challengeToken: string }> {
  const ctx = resolveWebAuthnContext(req);
  const options = await beginPasskeyAuthentication({
    ctx,
    allowCredentials: runtime.users.getPasskeys(user.id),
  });
  const challengeToken = signAuthToken(runtime.config, {
    typ: "passkey_login",
    uid: user.id,
    challenge: options.challenge,
    next: safeNextPath(next),
    exp: now + WEBAUTHN_CHALLENGE_TTL_MS,
  });
  return { options, challengeToken };
}

// One-time challenge replay guard (in-memory, single control-plane process).
const consumedPasskeyChallenges = new Map<string, number>();

function consumePasskeyChallenge(challenge: string, expMs: number): boolean {
  const now = Date.now();
  for (const [key, exp] of consumedPasskeyChallenges) {
    if (exp <= now) consumedPasskeyChallenges.delete(key);
  }
  if (consumedPasskeyChallenges.has(challenge)) return false;
  consumedPasskeyChallenges.set(challenge, Math.max(expMs, now + WEBAUTHN_CHALLENGE_TTL_MS));
  return true;
}

export async function handleAuthRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  runtime: AuthRuntime,
): Promise<boolean> {
  const { config, users, sessions, limiter, oidc } = runtime;

  if (url.pathname === PASSKEY_OPTIONS_PATH) {
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
    const clientKey = clientAddress(req);
    const now = Date.now();
    if (limiter.isBlocked(clientKey, now)) {
      sendJson(res, 429, { error: "Too many failed sign-in attempts. Try again later." });
      return true;
    }
    const body = await readAuthJsonBody(req);
    const nextRaw = typeof body?.next === "string" ? body.next : url.searchParams.get("next");
    const next = safeNextPath(nextRaw);
    try {
      const ctx = resolveWebAuthnContext(req);
      const options = await beginPasskeyAuthentication({ ctx });
      const challengeToken = signAuthToken(config, {
        typ: "passkey_auth",
        challenge: options.challenge,
        next,
        exp: now + WEBAUTHN_CHALLENGE_TTL_MS,
      });
      sendJson(res, 200, { options, challengeToken });
    } catch (err) {
      logAuth("warn", "auth.passkey_options_failed", {
        ip: clientKey,
        error_code: "options_failed",
      });
      sendJson(res, 500, { error: "Passkey sign-in is unavailable. Use your password instead." });
    }
    return true;
  }

  if (url.pathname === PASSKEY_VERIFY_PATH) {
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
    const clientKey = clientAddress(req);
    const now = Date.now();
    if (limiter.isBlocked(clientKey, now)) {
      sendJson(res, 429, { error: "Too many failed sign-in attempts. Try again later." });
      return true;
    }
    const body = await readAuthJsonBody(req);
    if (!body) {
      sendJson(res, 400, { error: "Invalid passkey request." });
      return true;
    }
    const challengeToken = String(body.challengeToken ?? "");
    const assertion = body.response;
    if (!isAuthenticationResponseJSON(assertion)) {
      sendJson(res, 400, { error: "Invalid passkey response." });
      return true;
    }
    const bound = verifyAuthToken<
      SignedTokenPayload & { uid: string; challenge: string; next?: string }
    >(config, challengeToken, "passkey_login", now);
    const discoverable = bound
      ? null
      : verifyAuthToken<SignedTokenPayload & { challenge: string; next?: string }>(
          config,
          challengeToken,
          "passkey_auth",
          now,
        );
    const payload = bound ?? discoverable;
    if (!payload || typeof payload.challenge !== "string") {
      logAuth("warn", "auth.passkey_challenge_invalid", { ip: clientKey });
      sendJson(res, 401, { error: "Sign-in session expired. Please sign in again." });
      return true;
    }
    let user: PortalUserSummary | null = null;
    let passkey: StoredPasskey | null = null;
    if (bound) {
      if (typeof bound.uid !== "string" || !bound.uid) {
        logAuth("warn", "auth.passkey_challenge_invalid", { ip: clientKey });
        sendJson(res, 401, { error: "Sign-in session expired. Please sign in again." });
        return true;
      }
      user = users.getSummary(bound.uid);
      passkey = user ? users.getPasskey(user.id, assertion.id) : null;
    } else {
      const found = users.findPasskeyByCredentialId(assertion.id);
      if (found) {
        user = users.getSummary(found.user.id);
        passkey = found.passkey;
      }
    }
    if (!user || user.disabled || !passkey) {
      limiter.recordFailure(clientKey, now);
      logAuth("warn", "auth.passkey_login_failed", {
        ...(user ? { user_id: user.id, username: user.username } : {}),
        ip: clientKey,
        reason: "unknown_credential",
      });
      sendJson(res, 401, {
        error: "Passkey sign-in failed. Try again or sign in with your password.",
      });
      return true;
    }
    if (consumedPasskeyChallenges.has(payload.challenge)) {
      limiter.recordFailure(clientKey, now);
      logAuth("warn", "auth.passkey_login_failed", {
        user_id: user.id,
        username: user.username,
        ip: clientKey,
        reason: "challenge_replayed",
      });
      sendJson(res, 401, { error: "Sign-in session expired. Please sign in again." });
      return true;
    }
    try {
      const ctx = resolveWebAuthnContext(req);
      const verified = await verifyPasskeyAuthentication({
        ctx,
        response: assertion as AuthenticationResponseJSON,
        expectedChallenge: payload.challenge,
        credential: passkey,
      });
      consumePasskeyChallenge(payload.challenge, payload.exp);
      limiter.reset(clientKey);
      users.recordPasskeyUse(user.id, passkey.id, {
        counter: verified.newCounter,
        device_type: verified.device_type,
        backed_up: verified.backed_up,
      });
      const { cookie } = issueSession(runtime, user, req, now);
      users.recordLogin(user.id);
      logAuth("info", "auth.login_succeeded", {
        user_id: user.id,
        username: user.username,
        role: user.role,
        method: "passkey",
        ip: clientKey,
      });
      res.setHeader("Set-Cookie", cookie);
      sendJson(res, 200, {
        ok: true,
        redirect: safeNextPath(typeof payload.next === "string" ? payload.next : null),
      });
    } catch {
      limiter.recordFailure(clientKey, now);
      logAuth("warn", "auth.passkey_login_failed", {
        user_id: user.id,
        username: user.username,
        ip: clientKey,
        reason: "verification_failed",
      });
      sendJson(res, 401, {
        error: "Passkey verification failed. Try again or sign in with your password.",
      });
    }
    return true;
  }

  if (url.pathname === LOGIN_PATH) {
    if (req.method === "GET" || req.method === "HEAD") {
      const next = safeNextPath(url.searchParams.get("next"));
      if (readUiSession(req, runtime)) {
        res.writeHead(302, { location: next, "cache-control": "no-store" });
        res.end();
        return true;
      }
      sendLoginPage(
        res,
        200,
        { next, oidc: oidc ? { label: oidc.label } : null },
        {},
        req.method !== "HEAD",
      );
      return true;
    }
    if (req.method === "POST") {
      const clientKey = clientAddress(req);
      const now = Date.now();
      if (limiter.isBlocked(clientKey, now)) {
        sendLoginPage(
          res,
          429,
          {
            next: safeNextPath(url.searchParams.get("next")),
            error: "Too many failed sign-in attempts. Try again later.",
            oidc: oidc ? { label: oidc.label } : null,
          },
          { "retry-after": String(Math.ceil(LOGIN_RATE_LIMIT_WINDOW_MS / 1000)) },
        );
        return true;
      }
      let body: Record<string, string>;
      try {
        body = await readFormBody(req);
      } catch {
        sendLoginPage(res, 400, {
          next: "/",
          error: "Invalid sign-in request.",
          oidc: oidc ? { label: oidc.label } : null,
        });
        return true;
      }
      const username = (body.username ?? "").trim();
      const password = body.password ?? "";
      const next = safeNextPath(body.next || url.searchParams.get("next"));
      const user = users.verifyCredentials(username, password);
      if (!user) {
        limiter.recordFailure(clientKey, now);
        logAuth("warn", "auth.login_failed", { username, ip: clientKey, method: "password" });
        sendLoginPage(res, 401, {
          next,
          error: "Incorrect username or password.",
          username,
          oidc: oidc ? { label: oidc.label } : null,
        });
        return true;
      }
      limiter.reset(clientKey);

      const hasSecondFactor = user.mfa_enabled || user.passkey_count > 0;
      if (config.requireMfaForAdmins && user.role === "team_admin" && !hasSecondFactor) {
        if (!config.mfaEnrollmentBreakGlass) {
          logAuth("warn", "auth.mfa_required", {
            user_id: user.id,
            username: user.username,
            role: user.role,
            method: "password",
            ip: clientKey,
          });
          sendLoginPage(res, 403, {
            next,
            error:
              "Multi-factor authentication is required for administrator accounts. Enroll TOTP or a passkey before enabling enforcement, or sign in through SSO.",
            username,
            oidc: oidc ? { label: oidc.label } : null,
          });
          return true;
        }
        logAuth("warn", "auth.mfa_enrollment_break_glass_used", {
          user_id: user.id,
          username: user.username,
          role: user.role,
          method: "password",
          ip: clientKey,
        });
      }

      if (user.mfa_enabled) {
        const challenge = signAuthToken(config, {
          typ: "mfa",
          uid: user.id,
          exp: now + MFA_CHALLENGE_TTL_MS,
        });
        const passkey =
          user.passkey_count > 0
            ? await buildBoundPasskeyChallenge(runtime, req, user, next, now)
            : null;
        logAuth("info", "auth.mfa_challenge_issued", {
          user_id: user.id,
          username: user.username,
          method: "password",
          ip: clientKey,
        });
        sendMfaPage(res, 200, { next, challenge, username: user.username, passkey });
        return true;
      }

      if (user.passkey_count > 0) {
        const { options, challengeToken } = await buildBoundPasskeyChallenge(
          runtime,
          req,
          user,
          next,
          now,
        );
        logAuth("info", "auth.passkey_challenge_issued", {
          user_id: user.id,
          username: user.username,
          method: "password",
          ip: clientKey,
        });
        sendPasskeyPage(res, 200, { next, options, challengeToken });
        return true;
      }

      const { cookie } = issueSession(runtime, user, req, now);
      users.recordLogin(user.id);
      logAuth("info", "auth.login_succeeded", {
        user_id: user.id,
        username: user.username,
        role: user.role,
        method: "password",
        ip: clientKey,
      });
      res.setHeader("Set-Cookie", cookie);
      res.writeHead(303, { location: next, "cache-control": "no-store" });
      res.end();
      return true;
    }
    sendJson(res, 405, { error: "method_not_allowed" });
    return true;
  }

  if (url.pathname === LOGIN_MFA_PATH) {
    if (req.method === "GET" || req.method === "HEAD") {
      res.writeHead(302, { location: LOGIN_PATH, "cache-control": "no-store" });
      res.end();
      return true;
    }
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
    const clientKey = clientAddress(req);
    const now = Date.now();
    if (limiter.isBlocked(clientKey, now)) {
      sendLoginPage(
        res,
        429,
        {
          next: LOGIN_PATH,
          error: "Too many failed sign-in attempts. Try again later.",
          oidc: oidc ? { label: oidc.label } : null,
        },
        { "retry-after": String(Math.ceil(LOGIN_RATE_LIMIT_WINDOW_MS / 1000)) },
      );
      return true;
    }
    let body: Record<string, string>;
    try {
      body = await readFormBody(req);
    } catch {
      sendLoginPage(res, 400, {
        next: "/",
        error: "Invalid sign-in request.",
        oidc: oidc ? { label: oidc.label } : null,
      });
      return true;
    }
    const next = safeNextPath(body.next || url.searchParams.get("next"));
    const challenge = body.challenge ?? "";
    const code = (body.code ?? "").trim();
    const payload = verifyAuthToken<SignedTokenPayload & { uid: string }>(
      config,
      challenge,
      "mfa",
      now,
    );
    if (!payload || typeof payload.uid !== "string") {
      logAuth("warn", "auth.mfa_challenge_invalid", { ip: clientKey });
      sendLoginPage(res, 401, {
        next: LOGIN_PATH,
        error: "Sign-in session expired. Please sign in again.",
        oidc: oidc ? { label: oidc.label } : null,
      });
      return true;
    }
    const user = users.getSummary(payload.uid);
    if (!user || user.disabled || !user.mfa_enabled) {
      logAuth("warn", "auth.mfa_user_unavailable", { ip: clientKey });
      sendLoginPage(res, 401, {
        next: LOGIN_PATH,
        error: "Sign-in session expired. Please sign in again.",
        oidc: oidc ? { label: oidc.label } : null,
      });
      return true;
    }
    const verification = users.verifyMfa(user.id, code);
    if (!verification.ok) {
      limiter.recordFailure(clientKey, now);
      logAuth("warn", "auth.mfa_failed", {
        user_id: user.id,
        username: user.username,
        ip: clientKey,
      });
      const freshChallenge = signAuthToken(config, {
        typ: "mfa",
        uid: user.id,
        exp: now + MFA_CHALLENGE_TTL_MS,
      });
      sendMfaPage(res, 401, {
        next,
        challenge: freshChallenge,
        username: user.username,
        error: "Invalid authentication code.",
      });
      return true;
    }
    limiter.reset(clientKey);
    const { cookie } = issueSession(runtime, user, req, now);
    users.recordLogin(user.id);
    logAuth("info", "auth.login_succeeded", {
      user_id: user.id,
      username: user.username,
      role: user.role,
      method: verification.used_recovery ? "recovery_code" : "totp",
      ip: clientKey,
    });
    res.setHeader("Set-Cookie", cookie);
    res.writeHead(303, { location: next, "cache-control": "no-store" });
    res.end();
    return true;
  }

  if (url.pathname === LOGOUT_PATH) {
    if (req.method === "POST") {
      const sessionId = sessionIdFromRequest(req, config);
      if (sessionId) {
        const record = sessions.get(sessionId);
        if (record) {
          sessions.revoke(sessionId);
          logAuth("info", "auth.logout", {
            user_id: record.user_id,
            username: record.username,
            ip: clientAddress(req),
          });
        }
      }
      res.setHeader("Set-Cookie", clearSessionCookieHeader(config, req));
      res.writeHead(303, { location: LOGIN_PATH, "cache-control": "no-store" });
      res.end();
      return true;
    }
    sendJson(res, 405, { error: "method_not_allowed" });
    return true;
  }

  if (url.pathname === OIDC_LOGIN_PATH || url.pathname === OIDC_CALLBACK_PATH) {
    if (!oidc) {
      sendJson(res, 404, { error: "Single sign-on is not configured." });
      return true;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return true;
    }
    if (url.pathname === OIDC_LOGIN_PATH) {
      await handleOidcLogin(req, res, url, runtime);
    } else {
      await handleOidcCallback(req, res, url, runtime);
    }
    return true;
  }

  return false;
}

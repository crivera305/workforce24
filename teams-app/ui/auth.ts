import { createHash, createHmac, scryptSync, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  clientAddress,
  readRawBuffer,
  requestIsHttps,
  sendJson,
  trustProxyEnabled,
} from "./http.js";

export const SESSION_COOKIE_NAME = "teams_ui_session";
export const LOGIN_PATH = "/login";
export const LOGOUT_PATH = "/logout";

const DEFAULT_SESSION_TTL_HOURS = 168;
const LOGIN_RATE_LIMIT_MAX_ATTEMPTS = 10;
const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_BODY_BYTES = 16 * 1024;

export type UiAuthConfig = {
  username: string;
  password: string;
  sessionSecret: Buffer;
  sessionTtlMs: number;
  cookieSecure: boolean;
  requireHttps: boolean;
};

export type UiSession = {
  username: string;
  issuedAt: number;
  expiresAt: number;
};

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

  const rawSessionSecret = (env.TEAMS_UI_SESSION_SECRET ?? "").trim();
  // Without an explicit session secret, derive the signing key from the login
  // credentials so changing the password invalidates every existing session.
  const sessionSecret = rawSessionSecret
    ? createHmac("sha256", "teams-ui-session-secret").update(rawSessionSecret).digest()
    : scryptSync(password, `teams-ui-session:${username}`, 32);

  const secureRaw = (env.TEAMS_UI_COOKIE_SECURE ?? "").trim().toLowerCase();
  const cookieSecure = secureRaw === "1" || secureRaw === "true" || secureRaw === "yes";
  const requireHttpsRaw = (env.TEAMS_UI_REQUIRE_HTTPS ?? "").trim().toLowerCase();
  const requireHttps =
    requireHttpsRaw === "1" || requireHttpsRaw === "true" || requireHttpsRaw === "yes";

  return {
    username,
    password,
    sessionSecret,
    sessionTtlMs: Math.round(ttlHours * 60 * 60 * 1000),
    cookieSecure,
    requireHttps,
  };
}

function credentialDigest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** Constant-time credential comparison (both fields are always compared). */
export function verifyCredentials(
  config: Pick<UiAuthConfig, "username" | "password">,
  username: string,
  password: string,
): boolean {
  const usernameMatches = timingSafeEqual(
    credentialDigest(username),
    credentialDigest(config.username),
  );
  const passwordMatches = timingSafeEqual(
    credentialDigest(password),
    credentialDigest(config.password),
  );
  return usernameMatches && passwordMatches;
}

export function createSessionToken(config: UiAuthConfig, now = Date.now()): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: config.username,
      iat: now,
      exp: now + config.sessionTtlMs,
    }),
    "utf8",
  ).toString("base64url");
  const signature = createHmac("sha256", config.sessionSecret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function verifySessionToken(
  config: UiAuthConfig,
  token: string,
  now = Date.now(),
): UiSession | null {
  const dot = token.indexOf(".");
  if (dot <= 0 || dot === token.length - 1 || token.indexOf(".", dot + 1) !== -1) return null;
  const payload = token.slice(0, dot);
  const suppliedSignature = token.slice(dot + 1);
  const expectedSignature = createHmac("sha256", config.sessionSecret)
    .update(payload)
    .digest("base64url");
  const suppliedBuf = Buffer.from(suppliedSignature, "utf8");
  const expectedBuf = Buffer.from(expectedSignature, "utf8");
  if (
    suppliedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(suppliedBuf, expectedBuf)
  ) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (record.sub !== config.username) return null;
    if (typeof record.iat !== "number" || typeof record.exp !== "number") return null;
    if (!Number.isFinite(record.exp) || record.exp <= now) return null;
    return { username: config.username, issuedAt: record.iat, expiresAt: record.exp };
  } catch {
    return null;
  }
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

export function readUiSession(
  req: IncomingMessage,
  config: UiAuthConfig,
  now = Date.now(),
): UiSession | null {
  const token = parseCookieHeader(req.headers.cookie).get(SESSION_COOKIE_NAME);
  if (!token) return null;
  return verifySessionToken(config, token, now);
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
    pathname === "/api/health" ||
    pathname === "/api/webhooks" ||
    pathname.startsWith("/api/webhooks/") ||
    pathname === LOGIN_PATH ||
    pathname === LOGOUT_PATH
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

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function renderLoginPage(opts: {
  next: string;
  error?: string;
  username?: string;
}): string {
  const next = escapeHtml(safeNextPath(opts.next));
  const username = escapeHtml(opts.username ?? "");
  const error = opts.error
    ? `<div class="auth-error" role="alert">${escapeHtml(opts.error)}</div>`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Sign in · Teams</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      background: radial-gradient(circle at top, #1d3049 0%, #0f1a29 55%, #0a121d 100%);
      color: #e8f0f9;
    }
    .auth-card {
      width: 100%;
      max-width: 380px;
      padding: 32px;
      border-radius: 16px;
      border: 1px solid rgba(255, 255, 255, 0.1);
      background: rgba(16, 26, 40, 0.92);
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
    }
    .auth-brand {
      display: flex;
      align-items: center;
      gap: 10px;
      margin-bottom: 22px;
      font-size: 0.85rem;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #9fb3c8;
    }
    .auth-brand-dot {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: #ff5c35;
      box-shadow: 0 0 0 4px rgba(255, 92, 53, 0.18);
    }
    h1 {
      margin: 0 0 6px;
      font-size: 1.45rem;
      letter-spacing: -0.02em;
    }
    p.auth-subtitle {
      margin: 0 0 24px;
      font-size: 0.9rem;
      color: #9fb3c8;
    }
    label {
      display: block;
      margin-bottom: 6px;
      font-size: 0.8rem;
      font-weight: 600;
      color: #c5d3e2;
    }
    input[type="text"],
    input[type="password"] {
      width: 100%;
      height: 42px;
      margin-bottom: 16px;
      padding: 0 12px;
      border-radius: 9px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(8, 14, 23, 0.75);
      color: #f4f8fc;
      font: inherit;
      font-size: 0.95rem;
      outline: none;
    }
    input[type="text"]:focus,
    input[type="password"]:focus {
      border-color: #ff5c35;
      box-shadow: 0 0 0 3px rgba(255, 92, 53, 0.22);
    }
    .auth-error {
      margin-bottom: 16px;
      padding: 10px 12px;
      border-radius: 9px;
      border: 1px solid rgba(255, 92, 53, 0.4);
      background: rgba(255, 92, 53, 0.14);
      color: #ffc2b3;
      font-size: 0.85rem;
    }
    button[type="submit"] {
      width: 100%;
      height: 42px;
      border: 0;
      border-radius: 9px;
      background: #ff5c35;
      color: #16100c;
      font: inherit;
      font-size: 0.95rem;
      font-weight: 700;
      cursor: pointer;
    }
    button[type="submit"]:hover { background: #ff744f; }
    button[type="submit"]:focus-visible {
      outline: 2px solid #ffd0c4;
      outline-offset: 2px;
    }
  </style>
</head>
<body>
  <main class="auth-card">
    <div class="auth-brand"><span class="auth-brand-dot" aria-hidden="true"></span>Teams control plane</div>
    <h1>Sign in</h1>
    <p class="auth-subtitle">Enter the portal credentials configured on this server.</p>
    ${error}
    <form method="post" action="${LOGIN_PATH}">
      <input type="hidden" name="next" value="${next}" />
      <label for="auth-username">Username</label>
      <input id="auth-username" name="username" type="text" value="${username}" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus />
      <label for="auth-password">Password</label>
      <input id="auth-password" name="password" type="password" autocomplete="current-password" required />
      <button type="submit">Sign in</button>
    </form>
  </main>
</body>
</html>
`;
}

function sendLoginPage(
  res: ServerResponse,
  status: number,
  opts: { next: string; error?: string; username?: string },
  extraHeaders: Record<string, string> = {},
  includeBody = true,
): void {
  const html = renderLoginPage(opts);
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy":
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    "x-frame-options": "DENY",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    ...extraHeaders,
  });
  res.end(includeBody ? html : undefined);
}

async function readLoginBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = (await readRawBuffer(req, MAX_LOGIN_BODY_BYTES)).toString("utf8");
  const contentType = String(req.headers["content-type"] || "").toLowerCase();
  if (contentType.includes("application/json")) {
    if (!raw.trim()) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Invalid login body.");
    }
    return parsed as Record<string, unknown>;
  }
  const params = new URLSearchParams(raw);
  return {
    username: params.get("username") ?? "",
    password: params.get("password") ?? "",
    next: params.get("next") ?? "",
  };
}

export async function handleAuthRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  config: UiAuthConfig,
  limiter: LoginRateLimiter,
): Promise<boolean> {
  if (url.pathname === LOGIN_PATH) {
    if (req.method === "GET" || req.method === "HEAD") {
      const next = safeNextPath(url.searchParams.get("next"));
      if (readUiSession(req, config)) {
        res.writeHead(302, { location: next, "cache-control": "no-store" });
        res.end();
        return true;
      }
      sendLoginPage(res, 200, { next }, {}, req.method !== "HEAD");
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
          },
          { "retry-after": String(Math.ceil(LOGIN_RATE_LIMIT_WINDOW_MS / 1000)) },
        );
        return true;
      }
      let body: Record<string, unknown>;
      try {
        body = await readLoginBody(req);
      } catch {
        sendLoginPage(res, 400, { next: "/", error: "Invalid sign-in request." });
        return true;
      }
      const username = String(body.username ?? "").trim();
      const password = String(body.password ?? "");
      const next = safeNextPath(
        typeof body.next === "string" && body.next
          ? body.next
          : url.searchParams.get("next"),
      );
      if (!verifyCredentials(config, username, password)) {
        limiter.recordFailure(clientKey, now);
        sendLoginPage(res, 401, {
          next,
          error: "Incorrect username or password.",
          username,
        });
        return true;
      }
      limiter.reset(clientKey);
      res.setHeader("Set-Cookie", sessionCookieHeader(config, createSessionToken(config, now), req));
      res.writeHead(303, { location: next, "cache-control": "no-store" });
      res.end();
      return true;
    }
    sendJson(res, 405, { error: "method_not_allowed" });
    return true;
  }

  if (url.pathname === LOGOUT_PATH) {
    if (req.method === "POST") {
      res.setHeader("Set-Cookie", clearSessionCookieHeader(config, req));
      res.writeHead(303, { location: LOGIN_PATH, "cache-control": "no-store" });
      res.end();
      return true;
    }
    sendJson(res, 405, { error: "method_not_allowed" });
    return true;
  }

  return false;
}

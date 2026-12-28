import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { redactSecrets } from "../bot/lib/app-credentials.js";
import type { PortalUserStore } from "../bot/lib/portal-users.js";
import type { KvStore } from "../bot/lib/runtime.js";
import type { ComplianceRuntime } from "./compliance-runtime.js";
import { applySiteLinks, resolveSiteLinksForRequest } from "./site-links.js";

export type Json = Record<string, unknown> | unknown[] | string | number | boolean | null;

export type RouteRole = "team_admin" | "member";

/** A user's role inside one team (mirrors PortalTeamMembership). */
export type RouteTeamMembership = {
  team_id: string;
  role: RouteRole;
};

/** Authenticated portal session attached to route contexts by the server. */
export type RouteSession = {
  sessionId: string;
  userId: string;
  username: string;
  name: string;
  email: string;
  /** Effective role for the current request/team scope. */
  role: RouteRole;
  /** Platform super admin: manages teams and the shared library across teams. */
  superAdmin: boolean;
  /** Explicit team memberships; team routes require a matching entry. */
  teams: RouteTeamMembership[];
  issuedAt: number;
  lastSeenAt: number;
  expiresAt: number;
};

export type RouteContext = {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  pathname: string;
  kv: KvStore;
  port: number;
  publicDir: string;
  session?: RouteSession;
  /** Portal account store for live admin-compliance checks (optional). */
  portalUsers?: PortalUserStore;
  /** Platform compliance settings runtime (admin MFA, alert routing, backups). */
  compliance?: ComplianceRuntime;
};

export type RouteHandler = (ctx: RouteContext) => Promise<boolean>;

/** CSP for JSON/API and non-document responses: nothing may be loaded or framed. */
export const API_CSP =
  "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/**
 * CSP for the portal app shell and docs pages. Scripts are same-origin only
 * (no inline scripts or eval); inline styles are required by the existing
 * markup and app UIs; fonts/images/media match what the client actually uses.
 */
export const HTML_SHELL_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: data:",
  "connect-src 'self'",
  "frame-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const TRUST_PROXY_ENV_NAMES = ["TEAMS_TRUST_PROXY"];

export function trustProxyEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return TRUST_PROXY_ENV_NAMES.some((name) => {
    const raw = (env[name] ?? "").trim().toLowerCase();
    return raw === "1" || raw === "true" || raw === "yes";
  });
}

export function requestIsHttps(req: IncomingMessage): boolean {
  const socket = req.socket as { encrypted?: boolean } | undefined;
  if (socket?.encrypted === true) return true;
  if (!trustProxyEnabled()) return false;
  return (
    String(req.headers["x-forwarded-proto"] || "")
      .split(",")[0]
      .trim()
      .toLowerCase() === "https"
  );
}

/** Client IP for rate limiting; trusts X-Forwarded-For only when TEAMS_TRUST_PROXY=1. */
export function clientAddress(req: IncomingMessage): string {
  if (trustProxyEnabled()) {
    const forwarded = String(req.headers["x-forwarded-for"] || "")
      .split(",")[0]
      .trim();
    if (forwarded) return forwarded;
  }
  return req.socket.remoteAddress || "unknown";
}

/** Baseline headers applied to every response before routing. */
export function applySecurityHeaders(req: IncomingMessage, res: ServerResponse): void {
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("x-frame-options", "DENY");
  res.setHeader("referrer-policy", "no-referrer");
  // Microphone is allowed for the portal itself so browser speech-to-text
  // dictation works in the member chat composer (Web Speech API).
  res.setHeader("permissions-policy", "camera=(), geolocation=(), microphone=(self)");
  res.setHeader("content-security-policy", API_CSP);
  if (requestIsHttps(req)) {
    res.setHeader("strict-transport-security", "max-age=31536000; includeSubDomains");
  }
}

const FS_ERROR_CODES = new Set([
  "ENOENT",
  "ENOTDIR",
  "EACCES",
  "EPERM",
  "EROFS",
  "EISDIR",
  "ELOOP",
  "EMFILE",
  "ENFILE",
  "ENOSPC",
  "EBADF",
  "EEXIST",
]);
const FS_ERROR_PREFIX_RE =
  /^(ENOENT|ENOTDIR|EACCES|EPERM|EROFS|EISDIR|ELOOP|EMFILE|ENFILE|ENOSPC|EBADF|EEXIST)\b/;
const POSIX_ABSOLUTE_PATH_RE =
  /(^|[\s'"(=,:\[])(\/(?:Users|home|root|app|state|tmp|var|etc|opt|srv|mnt|private|workspace|usr|bin|proc|run|Library|Volumes)(?:\/[^\s'"`)\],;]*)+)/g;
const WINDOWS_ABSOLUTE_PATH_RE = /\b[A-Za-z]:\\[^\s'"`)\],;]*/g;

function classifyFilesystemError(code: string): string | null {
  if (code === "ENOENT" || code === "ENOTDIR") return "File not found.";
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") return "Permission denied.";
  if (FS_ERROR_CODES.has(code)) return "File operation failed.";
  return null;
}

function scrubAbsolutePaths(message: string): string {
  return message
    .replace(POSIX_ABSOLUTE_PATH_RE, "$1[path]")
    .replace(WINDOWS_ABSOLUTE_PATH_RE, "[path]");
}

/**
 * Error text safe to return to an HTTP client: scrubs stored runtime secret
 * values, replaces OS/filesystem errors and absolute paths with generic text,
 * and falls back to a generic message if secret collection itself fails.
 */
export function safeErrorMessage(err: unknown): string {
  let message: string;
  try {
    message = err instanceof Error ? err.message : String(err ?? "");
    message = redactSecrets(message);
  } catch {
    return "Internal server error";
  }
  const code =
    err && typeof err === "object"
      ? (err as NodeJS.ErrnoException).code
      : undefined;
  if (typeof code === "string") {
    const classified = classifyFilesystemError(code);
    if (classified) return classified;
  }
  const prefix = FS_ERROR_PREFIX_RE.exec(message)?.[1];
  if (prefix) {
    const classified = classifyFilesystemError(prefix);
    if (classified) return classified;
  }
  message = scrubAbsolutePaths(message);
  return message || "Request failed.";
}

/** Redacted error text for server logs (never log raw stacks or secret values). */
export function safeLogError(err: unknown): string {
  const raw = err instanceof Error ? err.stack || err.message : String(err ?? "");
  try {
    return redactSecrets(raw);
  } catch {
    return err instanceof Error ? err.message : "Unknown error";
  }
}

const responseAcceptsGzip = new WeakMap<ServerResponse, boolean>();

export function markResponseGzipSupport(req: IncomingMessage, res: ServerResponse): void {
  responseAcceptsGzip.set(res, /\bgzip\b/i.test(String(req.headers["accept-encoding"] || "")));
}

export async function readRawBuffer(req: IncomingMessage, maxBytes = 80 * 1024 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) throw new Error("Upload is too large.");
    chunks.push(buf);
  }
  return chunks.length === 0 ? Buffer.alloc(0) : Buffer.concat(chunks);
}

export async function readRawBody(req: IncomingMessage): Promise<string> {
  const buf = await readRawBuffer(req);
  return buf.length === 0 ? "" : buf.toString("utf8");
}

export async function readBody(req: IncomingMessage): Promise<unknown> {
  const raw = await readRawBody(req);
  if (!raw.trim()) return {};
  return JSON.parse(raw) as unknown;
}

export function sendJson(res: ServerResponse, status: number, body: Json): void {
  const payload = JSON.stringify(body);
  if (payload.length > 1024 && responseAcceptsGzip.get(res)) {
    const compressed = gzipSync(payload);
    res.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "content-encoding": "gzip",
      "content-length": String(compressed.length),
      vary: "accept-encoding",
      "cache-control": "no-store",
    });
    res.end(compressed);
    return;
  }
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(payload);
}

export function sendText(res: ServerResponse, status: number, body: string, type: string): void {
  res.writeHead(status, {
    "content-type": type,
    // Keep UI assets uncached locally so button/handler updates apply immediately.
    "cache-control": "no-store",
  });
  res.end(body);
}

/** Serve an in-memory text asset (gzip + conditional GET) with the same headers as static files. */
export function serveTextAsset(
  req: IncomingMessage,
  res: ServerResponse,
  contentType: string,
  text: string,
  version = "",
): void {
  const raw = Buffer.from(text, "utf8");
  if (contentType.toLowerCase().includes("text/html")) {
    res.setHeader("content-security-policy", HTML_SHELL_CSP);
  }
  const etag = `W/"${raw.length.toString(36)}-${version}"`;
  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, { etag, "cache-control": "no-cache" });
    res.end();
    return;
  }
  if (raw.length > 1024 && responseAcceptsGzip.get(res)) {
    const compressed = gzipSync(raw);
    res.writeHead(200, {
      "content-type": contentType,
      "content-encoding": "gzip",
      "content-length": String(compressed.length),
      etag,
      vary: "accept-encoding",
      "cache-control": "no-cache",
    });
    res.end(compressed);
    return;
  }
  res.writeHead(200, {
    "content-type": contentType,
    "content-length": String(raw.length),
    etag,
    "cache-control": "no-cache",
  });
  res.end(raw);
}

export function parsePaginationParams(url: URL): { limit?: number; offset?: number } {
  const rawLimit = url.searchParams.get("limit");
  const rawOffset = url.searchParams.get("offset");
  const limit =
    rawLimit !== null && /^\d+$/.test(rawLimit) && Number(rawLimit) > 0
      ? Math.min(Number(rawLimit), 1000)
      : undefined;
  const offset =
    rawOffset !== null && /^\d+$/.test(rawOffset) && Number(rawOffset) >= 0
      ? Number(rawOffset)
      : undefined;
  return { limit, offset };
}

function mime(path: string): string {
  switch (extname(path).toLowerCase()) {
    case ".html":
      return "text/html; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".js":
    case ".mjs":
      return "text/javascript; charset=utf-8";
    case ".svg":
      return "image/svg+xml";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".gif":
      return "image/gif";
    case ".webp":
      return "image/webp";
    case ".mp4":
      return "video/mp4";
    case ".webm":
      return "video/webm";
    case ".woff2":
      return "font/woff2";
    case ".woff":
      return "font/woff";
    case ".json":
      return "application/json; charset=utf-8";
    default:
      return "application/octet-stream";
  }
}

function isTextAsset(path: string): boolean {
  switch (extname(path).toLowerCase()) {
    case ".html":
    case ".css":
    case ".js":
    case ".mjs":
    case ".svg":
    case ".json":
    case ".txt":
    case ".md":
    case ".map":
      return true;
    default:
      return false;
  }
}

function serveStaticFile(req: IncomingMessage, res: ServerResponse, filePath: string): void {
  const st = statSync(filePath);
  const fileExt = extname(filePath).toLowerCase();
  const isHtml = fileExt === ".html";
  if (isHtml) {
    res.setHeader("content-security-policy", HTML_SHELL_CSP);
  }
  const cacheControl = fileExt === ".woff2" || fileExt === ".woff"
    ? "public, max-age=31536000, immutable"
    : "no-cache";
  const contentType = mime(filePath);
  let body = readFileSync(filePath);
  if (isHtml) {
    const html = applySiteLinks(body.toString("utf8"), resolveSiteLinksForRequest(req));
    body = Buffer.from(html, "utf8");
  }
  const etag = isHtml
    ? `W/"${createHash("sha1").update(body).digest("base64url").slice(0, 22)}"`
    : `W/"${Math.floor(st.mtimeMs).toString(36)}-${st.size.toString(36)}"`;
  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, {
      etag,
      "cache-control": cacheControl,
    });
    res.end();
    return;
  }

  if (isTextAsset(filePath)) {
    if (body.length > 1024 && responseAcceptsGzip.get(res)) {
      const compressed = gzipSync(body);
      res.writeHead(200, {
        "content-type": contentType,
        "content-encoding": "gzip",
        "content-length": String(compressed.length),
        etag,
        vary: "accept-encoding",
        "cache-control": cacheControl,
      });
      res.end(compressed);
      return;
    }
    res.writeHead(200, {
      "content-type": contentType,
      "content-length": String(body.length),
      etag,
      "cache-control": cacheControl,
    });
    res.end(body);
    return;
  }

  res.writeHead(200, {
    "content-type": contentType,
    "content-length": String(body.length),
    etag,
    "cache-control": cacheControl,
    "accept-ranges": "bytes",
  });
  res.end(body);
}

export function serveStatic(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  publicDir: string,
): void {
  const relative =
    pathname === "/"
      ? "/index.html"
      : pathname === "/docs/webhooks"
        ? "/webhook-docs.html"
        : pathname;
  const filePath = join(publicDir, relative);
  if (!filePath.startsWith(publicDir)) {
    sendText(res, 404, "Not found", "text/plain; charset=utf-8");
    return;
  }
  if (existsSync(filePath)) {
    serveStaticFile(req, res, filePath);
    return;
  }
  // Page URLs such as /team/1/admin load the app shell; the client router takes over.
  // The public landing asset namespace never falls back to the portal shell.
  if (!extname(pathname) && !pathname.startsWith("/api/") && !pathname.startsWith("/landing/")) {
    serveStaticFile(req, res, join(publicDir, "index.html"));
    return;
  }
  sendText(res, 404, "Not found", "text/plain; charset=utf-8");
}

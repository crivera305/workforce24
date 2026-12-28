import { createReadStream, existsSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export const badRequest = (message: string, code?: string) => new ApiError(400, message, code);
export const unauthorized = (message = "Sign in required.", code = "unauthorized") =>
  new ApiError(401, message, code);
export const forbidden = (message = "Not allowed.", code = "forbidden") =>
  new ApiError(403, message, code);
export const notFound = (message = "Not found.", code = "not_found") =>
  new ApiError(404, message, code);
export const conflict = (message: string, code = "conflict") => new ApiError(409, message, code);
export const paymentRequired = (message: string, code = "insufficient_credits") =>
  new ApiError(402, message, code);

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(data),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(data);
}

export function sendNoContent(res: ServerResponse, status = 204): void {
  res.writeHead(status, { "Cache-Control": "no-store" });
  res.end();
}

export async function readRawBody(
  req: IncomingMessage,
  maxBytes = 1024 * 1024,
): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new ApiError(413, "Request body is too large.");
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function readJsonBody<T = Record<string, unknown>>(
  req: IncomingMessage,
  maxBytes = 1024 * 1024,
): Promise<T> {
  const text = (await readRawBody(req, maxBytes)).trim();
  if (!text) return {} as T;
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Expected a JSON object.");
    }
    return parsed as T;
  } catch {
    throw badRequest("Invalid JSON body.");
  }
}

export function parseCookies(req: IncomingMessage): Map<string, string> {
  const cookies = new Map<string, string>();
  const header = req.headers.cookie;
  if (!header) return cookies;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!name) continue;
    try {
      cookies.set(name, decodeURIComponent(value));
    } catch {
      cookies.set(name, value);
    }
  }
  return cookies;
}

export function sessionCookieHeader(sessionId: string, maxAgeSeconds: number, secure: boolean): string {
  const parts = [
    `wf24_agents_session=${encodeURIComponent(sessionId)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function clearCookieHeader(secure: boolean): string {
  const parts = ["wf24_agents_session=", "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
};

/** Serve a file from `rootDir`, guarding against path traversal. Returns false when missing. */
export function serveStaticFile(
  res: ServerResponse,
  rootDir: string,
  relPath: string,
  opts: { cache?: boolean } = {},
): boolean {
  const cleanRel = normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, "");
  const full = resolve(join(rootDir, cleanRel));
  const rootResolved = resolve(rootDir);
  if (full !== rootResolved && !full.startsWith(rootResolved + sep)) return false;
  if (!existsSync(full)) return false;
  const stat = statSync(full);
  if (!stat.isFile()) return false;
  const ext = extname(full).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "Content-Length": stat.size,
    "Cache-Control": opts.cache ? "public, max-age=60" : "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  createReadStream(full).pipe(res);
  return true;
}

/** Reject cross-origin state-changing requests (defense-in-depth with SameSite cookies). */
export function assertSameOrigin(req: IncomingMessage): void {
  const origin = req.headers.origin;
  if (!origin) return;
  const host = req.headers.host;
  if (!host) return;
  try {
    const originHost = new URL(origin).host;
    if (originHost !== host) {
      throw forbidden("Cross-origin request blocked.", "csrf");
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw forbidden("Invalid origin header.", "csrf");
  }
}

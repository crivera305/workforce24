import { existsSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { redactSecrets } from "../bot/lib/app-credentials.js";
import type { KvStore } from "../bot/lib/runtime.js";

export type Json = Record<string, unknown> | unknown[] | string | number | boolean | null;

export type RouteContext = {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  pathname: string;
  kv: KvStore;
  port: number;
  publicDir: string;
};

export type RouteHandler = (ctx: RouteContext) => Promise<boolean>;

/**
 * Error text safe to return to an HTTP client: scrubs any stored runtime
 * secret values from the message. Falls back to a generic message if secret
 * collection itself fails (e.g. unreadable secret store).
 */
export function safeErrorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  try {
    return redactSecrets(message);
  } catch {
    return "Internal server error";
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
  const etag = `W/"${Math.floor(st.mtimeMs).toString(36)}-${st.size.toString(36)}"`;
  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, {
      etag,
      "cache-control": "no-cache",
    });
    res.end();
    return;
  }

  const contentType = mime(filePath);
  if (isTextAsset(filePath)) {
    const raw = readFileSync(filePath);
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
    return;
  }

  const bytes = readFileSync(filePath);
  res.writeHead(200, {
    "content-type": contentType,
    "content-length": String(bytes.length),
    etag,
    "cache-control": "no-cache",
    "accept-ranges": "bytes",
  });
  res.end(bytes);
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
  if (!extname(pathname) && !pathname.startsWith("/api/")) {
    serveStaticFile(req, res, join(publicDir, "index.html"));
    return;
  }
  sendText(res, 404, "Not found", "text/plain; charset=utf-8");
}

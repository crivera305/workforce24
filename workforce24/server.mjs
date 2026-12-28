/**
 * Tiny zero-dependency static server for the Workforce24 main site.
 *
 * Local:  node server.mjs  -> http://workforce.localhost:4100
 *         (port 80 via the local Apache vhost -> http://workforce.localhost)
 * Docker: HOST=0.0.0.0 PORT=4100 node server.mjs (published as workforce.localhost:4100)
 *
 * Cross-product links resolve from the request host: local *.localhost hosts
 * link to the local containers, deployed hosts link to *.workforce24.dev.
 *
 * Also serves the public Teams one-line installer so the command shown on the
 * site (`curl -fsSL <origin>/install.sh | sh`) works from the same origin:
 *   GET /install.sh            installer with WORKFORCE24_SOURCE_URL filled in
 *   GET /install/source.tar.gz repository snapshot the installer can unpack
 */

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  applySiteLinks,
  hostnameFromHostHeader,
  resolveSiteLinksForHostname,
} from "./site-links.mjs";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)));
const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 4100);
// Loopback hostname browsers resolve to the local server (RFC 6761). Matches
// the sibling apps: teams.localhost and agents.localhost.
const LOCAL_HOSTNAME = "workforce.localhost";

const SOURCE_URL_PLACEHOLDER = "__WORKFORCE24_SOURCE_URL__";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'",
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    "Cache-Control": "no-cache",
    ...SECURITY_HEADERS,
    ...headers,
  });
  res.end(body);
}

/**
 * Decode the request target into a pathname, or return null when it is
 * malformed, contains encoded slashes, or attempts to traverse the filesystem.
 * Validated per segment before any normalization can hide "..".
 */
function requestPathname(rawUrl) {
  const rawTarget = String(rawUrl || "/");
  if (!rawTarget.startsWith("/")) return null;
  const rawPath = rawTarget.split(/[?#]/, 1)[0];
  const decoded = [];
  for (const segment of rawPath.split("/")) {
    let value;
    try {
      value = decodeURIComponent(segment);
    } catch {
      return null;
    }
    if (value.includes("/") || value.includes("\\") || value.includes("\0")) return null;
    if (value === "." || value === "..") return null;
    decoded.push(value);
  }
  const pathname = decoded.join("/");
  return pathname.startsWith("/") ? pathname : null;
}

function resolveRequestPath(pathname) {
  if (pathname === "/") return join(ROOT, "index.html");
  if (pathname === "/choose" || pathname === "/choose/") return join(ROOT, "choose.html");
  const withIndex = pathname.endsWith("/") ? `${pathname}index.html` : pathname;
  const candidate = resolve(ROOT, "." + normalize(withIndex));
  const rel = relative(ROOT, candidate);
  if (!rel || rel.startsWith("..") || rel.includes(`..${sep}`)) return null;
  return candidate;
}

/** Repo checkout containing teams-app/, or null when only the site is present. */
function resolveSourceRoot() {
  const candidates = [process.env.WORKFORCE24_SOURCE_ROOT, resolve(ROOT, ".."), ROOT];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const root = resolve(candidate);
    if (existsSync(join(root, "teams-app", "docker-compose.yml"))) return root;
  }
  return null;
}

function findInstallScript(sourceRoot) {
  const candidates = [
    sourceRoot ? join(sourceRoot, "install.sh") : null,
    join(ROOT, "install.sh"),
    resolve(ROOT, "..", "install.sh"),
  ];
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return null;
}

function firstHeaderValue(value) {
  const raw = Array.isArray(value) ? value[0] : value;
  return String(raw ?? "").split(",")[0].trim();
}

function requestOrigin(req) {
  const forwarded = firstHeaderValue(req.headers["x-forwarded-proto"]).toLowerCase();
  const encrypted = Boolean(req.socket && req.socket.encrypted);
  const proto = forwarded === "https" || forwarded === "http" ? forwarded : encrypted ? "https" : "http";
  const rawHost =
    firstHeaderValue(req.headers["x-forwarded-host"]) || firstHeaderValue(req.headers.host);
  const host = /^[A-Za-z0-9.\-:[\]]+$/.test(rawHost) ? rawHost : `${LOCAL_HOSTNAME}:${PORT}`;
  return `${proto}://${host}`;
}

function requestSiteLinks(req) {
  const hostname =
    hostnameFromHostHeader(req.headers["x-forwarded-host"]) ||
    hostnameFromHostHeader(req.headers.host);
  return resolveSiteLinksForHostname(hostname, process.env);
}

async function serveInstallScript(req, res) {
  const sourceRoot = resolveSourceRoot();
  const scriptPath = findInstallScript(sourceRoot);
  if (!scriptPath) {
    send(res, 404, "Not found", { "Content-Type": "text/plain; charset=utf-8" });
    return;
  }

  let template;
  try {
    template = await readFile(scriptPath, "utf8");
  } catch {
    send(res, 500, "Internal Server Error", { "Content-Type": "text/plain; charset=utf-8" });
    return;
  }

  // Replace only the default value (the first occurrence); the later case
  // pattern keeps the literal placeholder so a configured URL never matches
  // the "no source configured" branch. Without a source tree, leave the
  // placeholder so the installer explains how to set WORKFORCE24_REPO_URL.
  const script = sourceRoot
    ? template.replace(SOURCE_URL_PLACEHOLDER, () => `${requestOrigin(req)}/install/source.tar.gz`)
    : template;
  const body = Buffer.from(script, "utf8");

  send(res, 200, req.method === "HEAD" ? undefined : body, {
    "Content-Type": "text/x-shellscript; charset=utf-8",
    "Content-Length": String(body.length),
    "Cache-Control": "no-store",
    "Content-Disposition": 'inline; filename="install.sh"',
  });
}

function stageSourceTree(root) {
  const stage = mkdtempSync(join(tmpdir(), "workforce24-source-"));
  symlinkSync(join(root, "teams-app"), join(stage, "teams-app"), "dir");
  for (const name of ["marketplace", "compliance"]) {
    const target = join(root, name);
    if (existsSync(target)) symlinkSync(target, join(stage, name), "dir");
  }
  const installScript = join(root, "install.sh");
  if (existsSync(installScript)) symlinkSync(installScript, join(stage, "install.sh"), "file");
  return stage;
}

function serveSourceArchive(req, res) {
  const root = resolveSourceRoot();
  if (!root) {
    send(res, 503, "Source archive is not available on this server.", {
      "Content-Type": "text/plain; charset=utf-8",
    });
    return;
  }

  let stage;
  try {
    stage = stageSourceTree(root);
  } catch {
    send(res, 500, "Failed to package source archive.", { "Content-Type": "text/plain; charset=utf-8" });
    return;
  }

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      rmSync(stage, { recursive: true, force: true });
    } catch {
      // Best-effort temp cleanup.
    }
  };

  res.writeHead(200, {
    "Cache-Control": "no-store",
    ...SECURITY_HEADERS,
    "Content-Type": "application/gzip",
    "Content-Disposition": 'attachment; filename="workforce24-source.tar.gz"',
  });
  if (req.method === "HEAD") {
    res.end();
    cleanup();
    return;
  }

  const child = spawn(
    "tar",
    [
      "-c",
      "-z",
      "-h",
      "-f",
      "-",
      "-C",
      stage,
      "--exclude=*/node_modules",
      "--exclude=*/.env.local",
      "--exclude=*/.DS_Store",
      "--exclude=./teams-app/runtime",
      "--exclude=./teams-app/logs",
      ".",
    ],
    { stdio: ["ignore", "pipe", "ignore"] },
  );

  child.stdout.pipe(res);
  child.on("close", cleanup);
  child.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    }
    res.end("Failed to package source archive.");
    cleanup();
  });
  res.on("close", () => {
    child.kill("SIGTERM");
    cleanup();
  });
}

async function handle(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    send(res, 405, "Method Not Allowed", { Allow: "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" });
    return;
  }

  const pathname = requestPathname(req.url || "/");
  if (pathname === null) {
    send(res, 400, "Bad Request", { "Content-Type": "text/plain; charset=utf-8" });
    return;
  }

  if (pathname === "/install.sh") {
    await serveInstallScript(req, res);
    return;
  }
  if (pathname === "/install/source.tar.gz") {
    serveSourceArchive(req, res);
    return;
  }

  const filePath = resolveRequestPath(pathname);
  if (!filePath) {
    send(res, 400, "Bad Request", { "Content-Type": "text/plain; charset=utf-8" });
    return;
  }

  let info;
  try {
    info = await stat(filePath);
  } catch {
    send(res, 404, "<!doctype html><meta charset=\"utf-8\"><title>Not found</title><h1>404 — Not found</h1>", {
      "Content-Type": "text/html; charset=utf-8",
    });
    return;
  }

  if (!info.isFile()) {
    send(res, 404, "Not found", { "Content-Type": "text/plain; charset=utf-8" });
    return;
  }

  try {
    let body = await readFile(filePath);
    const type = MIME[extname(filePath).toLowerCase()] || "application/octet-stream";
    if (extname(filePath).toLowerCase() === ".html") {
      body = Buffer.from(
        applySiteLinks(body.toString("utf8"), requestSiteLinks(req), {
          siteOrigin: requestOrigin(req),
        }),
        "utf8",
      );
    }
    const immutable = pathname.startsWith("/fonts/");
    send(res, 200, req.method === "HEAD" ? undefined : body, {
      "Content-Type": type,
      "Content-Length": String(body.length),
      ...(immutable ? { "Cache-Control": "public, max-age=31536000, immutable" } : {}),
    });
  } catch {
    send(res, 500, "Internal Server Error", { "Content-Type": "text/plain; charset=utf-8" });
  }
}

export function createStaticServer() {
  return createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) {
        send(res, 500, "Internal Server Error", { "Content-Type": "text/plain; charset=utf-8" });
      } else {
        res.end();
      }
    });
  });
}

function listen(server, port, host) {
  return new Promise((resolveListening, reject) => {
    const onError = (error) => reject(error);
    server.once("error", onError);
    server.listen(port, host, () => {
      server.removeListener("error", onError);
      resolveListening();
    });
  });
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const primary = createStaticServer();
  await listen(primary, PORT, HOST);
  const servers = [primary];
  const addresses = [HOST];

  // macOS resolves *.localhost to both ::1 and 127.0.0.1. Also listen on the
  // IPv6 loopback so http://workforce.localhost works whichever address
  // the browser picks first, while staying loopback-only.
  if (HOST === "127.0.0.1") {
    const ipv6 = createStaticServer();
    try {
      await listen(ipv6, PORT, "::1");
      servers.push(ipv6);
      addresses.push("::1");
    } catch {
      // IPv6 loopback unavailable; keep serving on 127.0.0.1 only.
    }
  }

  const wildcard = HOST === "0.0.0.0" || HOST === "::";
  const loopback = HOST === "127.0.0.1" || HOST === "::1" || HOST === "localhost";
  const publicHost = process.env.WORKFORCE24_PUBLIC_HOST || (wildcard || loopback ? LOCAL_HOSTNAME : HOST);
  console.log(
    `Workforce24 main site running at http://${publicHost}:${PORT} (bound to ${addresses.join(" and ")})`,
  );

  const shutdown = () => {
    let pending = servers.length;
    for (const server of servers) {
      server.close(() => {
        pending -= 1;
        if (pending === 0) process.exit(0);
      });
    }
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

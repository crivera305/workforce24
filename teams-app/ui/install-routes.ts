import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { requestIsHttps, type RouteContext } from "./http.js";

const SOURCE_URL_PLACEHOLDER = "__WORKFORCE24_SOURCE_URL__";
const installRoutes = new Set(["/install.sh", "/install/source.tar.gz"]);

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(appRoot, "..");

function findInstallScript(): string | null {
  for (const candidate of [join(repoRoot, "install.sh"), join(appRoot, "install.sh")]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function findSourceDir(candidates: Array<string | undefined>): string | null {
  for (const candidate of candidates) {
    if (!candidate) continue;
    const resolved = resolve(candidate);
    if (existsSync(resolved)) return resolved;
  }
  return null;
}

function requestOrigin(ctx: RouteContext): string {
  const proto = requestIsHttps(ctx.req) ? "https" : "http";
  const rawHost = String(ctx.req.headers.host ?? "").trim();
  const host = /^[A-Za-z0-9.\-:[\]]+$/.test(rawHost) ? rawHost : `127.0.0.1:${ctx.port}`;
  return `${proto}://${host}`;
}

function serveInstallScript(ctx: RouteContext): boolean {
  const scriptPath = findInstallScript();
  if (!scriptPath) return false;
  const template = readFileSync(scriptPath, "utf8");
  const sourceUrl = `${requestOrigin(ctx)}/install/source.tar.gz`;
  // Replace only the default value (the first occurrence); the later case
  // pattern in install.sh intentionally keeps the literal placeholder so a
  // served URL never matches the "no source configured" branch.
  const script = template.replace(SOURCE_URL_PLACEHOLDER, () => sourceUrl);
  const body = Buffer.from(script, "utf8");
  ctx.res.writeHead(200, {
    "content-type": "text/x-shellscript; charset=utf-8",
    "content-length": String(body.length),
    "cache-control": "no-store",
    "content-disposition": 'inline; filename="install.sh"',
  });
  if (ctx.req.method === "HEAD") {
    ctx.res.end();
    return true;
  }
  ctx.res.end(body);
  return true;
}

function stageSourceTree(): string {
  const stage = mkdtempSync(join(tmpdir(), "workforce24-source-"));
  symlinkSync(appRoot, join(stage, "teams-app"), "dir");
  const marketplace = findSourceDir([
    process.env.TEAMS_MARKETPLACE_ROOT,
    join(repoRoot, "marketplace"),
    "/marketplace",
  ]);
  if (marketplace) symlinkSync(marketplace, join(stage, "marketplace"), "dir");
  const compliance = findSourceDir([
    process.env.TEAMS_COMPLIANCE_ROOT,
    join(repoRoot, "compliance"),
    "/compliance",
  ]);
  if (compliance) symlinkSync(compliance, join(stage, "compliance"), "dir");
  const installScript = findInstallScript();
  if (installScript) symlinkSync(installScript, join(stage, "install.sh"), "file");
  return stage;
}

function serveSourceArchive(ctx: RouteContext): boolean {
  const stage = stageSourceTree();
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

  ctx.res.writeHead(200, {
    "content-type": "application/gzip",
    "content-disposition": 'attachment; filename="workforce24-source.tar.gz"',
    "cache-control": "no-store",
  });
  if (ctx.req.method === "HEAD") {
    ctx.res.end();
    cleanup();
    return true;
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

  child.stdout.pipe(ctx.res);
  const onClose = () => {
    cleanup();
  };
  ctx.res.on("close", () => {
    child.kill("SIGTERM");
    cleanup();
  });
  child.on("error", () => {
    if (!ctx.res.headersSent) {
      ctx.res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    }
    ctx.res.end("Failed to package source archive.");
    cleanup();
  });
  child.on("close", onClose);
  return true;
}

/**
 * Public one-line install endpoints:
 * - GET /install.sh serves the root install.sh with the source archive URL for
 *   this site filled in.
 * - GET /install/source.tar.gz streams the current checkout so the installer
 *   can run without a public git remote.
 */
export async function handleInstallRoutes(ctx: RouteContext): Promise<boolean> {
  const method = ctx.req.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") return false;
  if (!installRoutes.has(ctx.pathname)) return false;
  if (ctx.pathname === "/install.sh") return serveInstallScript(ctx);
  return serveSourceArchive(ctx);
}

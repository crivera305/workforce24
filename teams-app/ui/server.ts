import { existsSync, readdirSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createFileKv } from "../bot/lib/file-kv.js";
import { assertTeamPresent, catalogAppsRoot, teamExists, withTeam } from "../bot/lib/paths.js";
import {
  assertSecretsEncryptionConfigured,
  hardenStateRootPermissions,
} from "../bot/lib/secrets-store.js";
import {
  markResponseGzipSupport,
  safeErrorMessage,
  sendJson,
  serveStatic,
  serveTextAsset,
  type RouteContext,
  type RouteHandler,
} from "./http.js";
import { readClientAsset } from "./client-source.js";
import { handleBuilderRoutes } from "./routes/builder.js";
import { handleCatalogAndTeamRoutes } from "./routes/catalog.js";
import { handleMarketplaceRoutes, handleMarketplaceServiceRoutes } from "./routes/marketplace.js";
import { handleExecutionRoutes } from "./routes/executions.js";
import { loadCatalogAppPlugins } from "../bot/lib/app-registry.js";
import {
  dispatchIntegrationTeamRoutes,
  loadIntegrationRoutePlugins,
  runIntegrationBootHooks,
} from "./routes/integrations/registry.js";
import { handleMemberRoutes } from "./routes/members.js";
import { handleTeamRoutes } from "./routes/team.js";
import { handleTtsRoutes } from "./routes/tts.js";
import { handleWebhookRoutes } from "./routes/webhooks.js";
import { handleWorkflowRoutes } from "./routes/workflows.js";
import { startSchedulerLoop } from "./scheduler.js";

const PORT = Number(process.env.TEAMS_UI_PORT ?? 3924);
const HOST = process.env.TEAMS_UI_HOST ?? "127.0.0.1";
const publicDir = join(fileURLToPath(new URL(".", import.meta.url)), "public");
const kv = createFileKv();

const globalRoutes: RouteHandler[] = [
  handleWebhookRoutes,
  handleCatalogAndTeamRoutes,
];

const teamRoutes: RouteHandler[] = [
  handleMarketplaceRoutes,
  handleTeamRoutes,
  dispatchIntegrationTeamRoutes,
  handleMemberRoutes,
  handleTtsRoutes,
  handleWorkflowRoutes,
  handleBuilderRoutes,
  handleExecutionRoutes,
];

function makeContext(req: IncomingMessage, res: ServerResponse, url: URL): RouteContext {
  return { req, res, url, pathname: url.pathname, kv, port: PORT, publicDir };
}

function catalogAppUiDir(appId: string): string | null {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(appId)) return null;
  const dir = join(catalogAppsRoot, appId, "ui");
  return existsSync(dir) ? dir : null;
}

function sendIntegrationsManifest(res: ServerResponse): void {
  const integrations: Array<{ id: string; module: string; styles?: string }> = [];
  if (existsSync(catalogAppsRoot)) {
    for (const entry of readdirSync(catalogAppsRoot, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      if (!entry.isDirectory()) continue;
      const id = entry.name;
      const uiDir = catalogAppUiDir(id);
      if (!uiDir) continue;
      const modulePath = join(uiDir, "index.js");
      if (!existsSync(modulePath)) continue;
      const modVer = Math.floor(statSync(modulePath).mtimeMs).toString(36);
      const stylesPath = join(uiDir, "styles.css");
      const item: { id: string; module: string; styles?: string } = {
        id,
        module: `/integrations/${encodeURIComponent(id)}/index.js?v=${modVer}`,
      };
      if (existsSync(stylesPath)) {
        const cssVer = Math.floor(statSync(stylesPath).mtimeMs).toString(36);
        item.styles = `/integrations/${encodeURIComponent(id)}/styles.css?v=${cssVer}`;
      }
      integrations.push(item);
    }
  }
  sendJson(res, 200, { integrations });
}

function serveCatalogIntegrationAsset(pathname: string): string | null {
  const match = pathname.match(/^\/integrations\/([a-z0-9]+(?:-[a-z0-9]+)*)\/([^/]+)$/);
  if (!match) return null;
  const uiDir = catalogAppUiDir(match[1]);
  if (!uiDir) return null;
  const filePath = join(uiDir, match[2]);
  if (!filePath.startsWith(uiDir) || !existsSync(filePath)) return null;
  return filePath;
}

async function handleTeamApi(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  const ctx = makeContext(req, res, url);
  try {
    assertTeamPresent();
    for (const handler of teamRoutes) {
      if (await handler(ctx)) return true;
    }
    sendJson(res, 404, { error: "not_found" });
    return true;
  } catch (err) {
    console.error(`[ui] team API error ${req.method} ${url.pathname}:`, err);
    sendJson(res, 500, { error: safeErrorMessage(err) });
    return true;
  }
}

async function handleApi(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  const { pathname } = url;
  if (!pathname.startsWith("/api/")) return false;

  try {
    if (req.method === "GET" && pathname === "/api/health") {
      sendJson(res, 200, { ok: true, port: PORT });
      return true;
    }

    if (req.method === "GET" && pathname === "/api/integrations/manifest") {
      sendIntegrationsManifest(res);
      return true;
    }

    const ctx = makeContext(req, res, url);
    for (const handler of globalRoutes) {
      if (await handler(ctx)) return true;
    }

    // Team-scoped routes: /api/team/:teamId/<route> runs /api/<route> inside that team.
    const teamRoute = pathname.match(/^\/api\/team\/([^/]+)(\/.+)$/);
    if (teamRoute) {
      const teamId = decodeURIComponent(teamRoute[1]);
      if (!teamExists(teamId)) {
        sendJson(res, 404, { error: `Team "${teamId}" not found.` });
        return true;
      }
      const scopedUrl = new URL(`/api${teamRoute[2]}${url.search}`, url);
      return withTeam(teamId, () => handleTeamApi(req, res, scopedUrl));
    }

    sendJson(res, 404, { error: "not_found" });
    return true;
  } catch (err) {
    console.error(`[ui] API error ${req.method} ${url.pathname}:`, err);
    sendJson(res, 500, { error: safeErrorMessage(err) });
    return true;
  }
}

await loadCatalogAppPlugins();
await loadIntegrationRoutePlugins();

const server = createServer(async (req, res) => {
  markResponseGzipSupport(req, res);
  const host = req.headers.host ?? `${HOST}:${PORT}`;
  if (host === "team.localhost" || host.startsWith("team.localhost:")) {
    const targetHost = host.replace(/^team\.localhost/, "teams.localhost");
    res.writeHead(308, { location: `http://${targetHost}${req.url ?? "/"}` });
    res.end();
    return;
  }
  const url = new URL(req.url ?? "/", `http://${host}`);
  if (await handleApi(req, res, url)) return;
  if (url.pathname === "/marketplace/v1" || url.pathname.startsWith("/marketplace/v1/")) {
    const ctx = makeContext(req, res, url);
    if (await handleMarketplaceServiceRoutes(ctx)) return;
    sendJson(res, 404, { error: "not_found" });
    return;
  }
  if (req.method === "GET" || req.method === "HEAD") {
    if (url.pathname === "/app.js" || url.pathname === "/styles.css") {
      const asset = readClientAsset(url.pathname === "/app.js" ? "app.js" : "styles.css");
      serveTextAsset(
        req,
        res,
        url.pathname === "/app.js"
          ? "text/javascript; charset=utf-8"
          : "text/css; charset=utf-8",
        asset.text,
        asset.version,
      );
      return;
    }
    const catalogAsset = serveCatalogIntegrationAsset(url.pathname);
    if (catalogAsset) {
      const fileName = catalogAsset.slice(catalogAsset.lastIndexOf("/") + 1);
      const uiDir = catalogAsset.slice(0, catalogAsset.lastIndexOf("/"));
      serveStatic(req, res, `/${fileName}`, uiDir);
      return;
    }
    serveStatic(req, res, url.pathname, publicDir);
    return;
  }
  sendJson(res, 405, { error: "method_not_allowed" });
});

try {
  assertSecretsEncryptionConfigured();
} catch (err) {
  console.error(`[ui] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}

hardenStateRootPermissions();

server.listen(PORT, HOST, () => {
  console.log(`Teams UI http://${HOST}:${PORT} (local: http://teams.localhost:${PORT})`);
  void runIntegrationBootHooks();
  startSchedulerLoop(kv);
});

const shutdown = () => {
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 1500).unref();
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

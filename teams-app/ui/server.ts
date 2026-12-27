import { existsSync, readdirSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { appendDataProtectionAudit } from "../bot/lib/data-protection-audit.js";
import { runRetentionPurge } from "../bot/lib/data-retention.js";
import { createBackupScheduler } from "./backup-scheduler.js";
import { createComplianceRuntime } from "./compliance-runtime.js";
import { createFileKv } from "../bot/lib/file-kv.js";
import { encryptLegacyStateAtRest } from "../bot/lib/state-encryption.js";
import {
  installSecurityEventLogObserver,
  runSecurityEventMaintenance,
} from "../bot/lib/security-events.js";
import { assertTeamPresent, catalogAppsRoot, teamExists, withTeam } from "../bot/lib/paths.js";
import {
  assertSecretsEncryptionConfigured,
  hardenStateRootPermissions,
} from "../bot/lib/secrets-store.js";
import {
  captureError,
  flushErrorTracking,
  flushSpans,
  installProcessErrorHandlers,
  logger,
  normalizeMetricRoute,
  setResponseObservabilityMeta,
  withObservabilityContext,
  withRequestObservability,
} from "../bot/lib/observability/index.js";
import {
  applySecurityHeaders,
  clientAddress,
  markResponseGzipSupport,
  requestIsHttps,
  sendJson,
  serveStatic,
  serveTextAsset,
  trustProxyEnabled,
  type RouteContext,
  type RouteHandler,
} from "./http.js";
import { readClientAsset } from "./client-source.js";
import { handleInstallRoutes } from "./install-routes.js";
import {
  denyUnauthenticatedRequest,
  handleAuthRoutes,
  isPublicPortalPath,
  isSameOriginMutation,
  isWebhookPath,
  loadUiAuthConfig,
  LoginRateLimiter,
  readUiSession,
  type AuthRuntime,
  type UiAuthConfig,
  type UiSession,
} from "./auth.js";
import { handleAuthApiRoutes } from "./auth-api.js";
import { loadOidcConfig } from "./oidc.js";
import { authorizePortalRequest, requestTeamScope } from "./rbac.js";
import { PortalSessionStore } from "./sessions.js";
import {
  defaultPortalSessionsPath,
  defaultPortalUsersPath,
  PortalUserStore,
} from "../bot/lib/portal-users.js";
import {
  apiRateLimitRules,
  checkRequestRateLimit,
  FixedWindowRateLimiter,
} from "./rate-limit.js";
import { handleBuilderRoutes } from "./routes/builder.js";
import { handleCatalogAndTeamRoutes } from "./routes/catalog.js";
import { handleDataProtectionRoutes } from "./routes/data-protection.js";
import { handleMarketplaceRoutes, handleMarketplaceServiceRoutes } from "./routes/marketplace.js";
import { handleComplianceRoutes } from "./routes/compliance.js";
import { handleExecutionRoutes } from "./routes/executions.js";
import { handleKnowledgeRoutes } from "./routes/knowledge.js";
import { handleMemoryRoutes } from "./routes/memory.js";
import {
  dispatchIntegrationTeamRoutes,
  loadCatalogAppPlugins,
  runIntegrationBootHooks,
} from "../bot/lib/app-registry.js";
import { handleMemberRoutes } from "./routes/members.js";
import { handleTeamRoutes } from "./routes/team.js";
import { handleTtsRoutes } from "./routes/tts.js";
import {
  handleWebhookRoutes,
  warnAboutUnauthenticatedWebhooks,
} from "./routes/webhooks.js";
import { handleWorkflowRoutes } from "./routes/workflows.js";
import { startSchedulerLoop } from "./scheduler.js";
import { metricsBearerTokenAuthorized, sendMetricsResponse } from "./metrics.js";

const PORT = Number(process.env.TEAMS_UI_PORT ?? 3924);
const HOST = process.env.TEAMS_UI_HOST ?? "127.0.0.1";
const publicDir = join(fileURLToPath(new URL(".", import.meta.url)), "public");
const kv = createFileKv();

installProcessErrorHandlers();

const globalRoutes: RouteHandler[] = [
  handleWebhookRoutes,
  handleCatalogAndTeamRoutes,
  handleComplianceRoutes,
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
  handleKnowledgeRoutes,
  handleMemoryRoutes,
  handleDataProtectionRoutes,
];

function makeContext(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  session?: UiSession | null,
): RouteContext {
  return {
    req,
    res,
    url,
    pathname: url.pathname,
    kv,
    port: PORT,
    publicDir,
    portalUsers,
    compliance: complianceRuntime,
    ...(session ? { session } : {}),
  };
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

async function handleTeamApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  session: UiSession | null | undefined,
  teamId: string,
): Promise<boolean> {
  const ctx = makeContext(req, res, url, session);
  try {
    // Self-service account endpoints are global, and legacy clients call the
    // team user directory through the team-scoped API prefix. Bind team user
    // management to the team in context so it can only affect this team.
    if (
      session &&
      (await handleAuthApiRoutes(req, res, url, session ?? undefined, authRuntime, {
        teamId,
      }))
    ) {
      return true;
    }
    assertTeamPresent();
    for (const handler of teamRoutes) {
      if (await handler(ctx)) return true;
    }
    sendJson(res, 404, { error: "not_found" });
    return true;
  } catch (err) {
    captureError(err, {
      component: "ui.team_api",
      message: "Team API error",
      method: req.method,
      route: normalizeMetricRoute(url.pathname),
    });
    sendJson(res, 500, { error: "Internal server error." });
    return true;
  }
}

async function handleApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  session?: UiSession | null,
): Promise<boolean> {
  const { pathname } = url;
  if (!pathname.startsWith("/api/")) return false;

  try {
    if (req.method === "GET" && pathname === "/api/health") {
      sendJson(res, 200, { ok: true, port: PORT });
      return true;
    }

    if (req.method === "GET" && pathname === "/api/metrics") {
      sendMetricsResponse(res);
      return true;
    }

    if (req.method === "GET" && pathname === "/api/integrations/manifest") {
      sendIntegrationsManifest(res);
      return true;
    }

    if (
      session &&
      (await handleAuthApiRoutes(req, res, url, session ?? undefined, authRuntime, {
        teamId: requestTeamScope(pathname).teamId,
      }))
    ) {
      return true;
    }

    const ctx = makeContext(req, res, url, session);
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
      setResponseObservabilityMeta(res, { teamId });
      return withObservabilityContext({ teamId }, () =>
        withTeam(teamId, () => handleTeamApi(req, res, scopedUrl, session ?? undefined, teamId)),
      );
    }

    sendJson(res, 404, { error: "not_found" });
    return true;
  } catch (err) {
    captureError(err, {
      component: "ui.api",
      message: "API error",
      method: req.method,
      route: normalizeMetricRoute(url.pathname),
    });
    sendJson(res, 500, { error: "Internal server error." });
    return true;
  }
}

let uiAuth: UiAuthConfig;
let oidcConfig;
try {
  assertSecretsEncryptionConfigured();
  uiAuth = loadUiAuthConfig();
  oidcConfig = loadOidcConfig();
} catch (err) {
  logger.error(err instanceof Error ? err.message : String(err), {
    component: "ui.startup",
  });
  process.exit(1);
}
const portalUsers = new PortalUserStore({ usersPath: defaultPortalUsersPath() });
const portalSessions = new PortalSessionStore({
  filePath: defaultPortalSessionsPath(),
  ttlMs: uiAuth.sessionTtlMs,
  idleTimeoutMs: uiAuth.idleTimeoutMs,
});
try {
  const bootstrap = portalUsers.ensureBootstrapAdmin(
    uiAuth.bootstrapUsername,
    uiAuth.bootstrapPassword,
    { reset: uiAuth.resetBootstrapAdmin },
  );
  if (bootstrap) {
    logger.info("Portal admin account bootstrapped", {
      component: "ui.startup",
      user_id: bootstrap.id,
      username: bootstrap.username,
      reset: uiAuth.resetBootstrapAdmin,
    });
    if (uiAuth.resetBootstrapAdmin) {
      portalSessions.revokeAll();
      logger.info("All portal sessions revoked after bootstrap reset", {
        component: "ui.startup",
      });
    }
  } else if (portalUsers.list().length === 0) {
    throw new Error("Portal account store is empty and no bootstrap admin could be created.");
  }
} catch (err) {
  logger.error(err instanceof Error ? err.message : String(err), {
    component: "ui.startup",
  });
  process.exit(1);
}
const loginRateLimiter = new LoginRateLimiter();
const authRuntime: AuthRuntime = {
  config: uiAuth,
  users: portalUsers,
  sessions: portalSessions,
  limiter: loginRateLimiter,
  oidc: oidcConfig,
};
const requestRateLimiter = new FixedWindowRateLimiter();
const rateLimitRules = apiRateLimitRules();
const backupScheduler = createBackupScheduler();
const complianceRuntime = createComplianceRuntime({
  env: process.env,
  authConfig: uiAuth,
  backupScheduler,
});
complianceRuntime.applyToRuntime();

await loadCatalogAppPlugins();

async function handleUiRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  markResponseGzipSupport(req, res);
  applySecurityHeaders(req, res);
  const host = req.headers.host ?? `${HOST}:${PORT}`;
  const url = new URL(req.url ?? "/", `http://${host}`);
  if (uiAuth.requireHttps && url.pathname !== "/api/health" && !requestIsHttps(req)) {
    if (req.method === "GET" || req.method === "HEAD") {
      const forwardedHost = trustProxyEnabled()
        ? String(req.headers["x-forwarded-host"] || "").split(",")[0].trim()
        : "";
      const targetHost = forwardedHost || host;
      res.writeHead(308, {
        location: `https://${targetHost}${req.url ?? "/"}`,
        "cache-control": "no-store",
      });
      res.end();
      return;
    }
    sendJson(res, 403, { error: "HTTPS is required.", code: "https_required" });
    return;
  }
  if (!isWebhookPath(url.pathname) && !isSameOriginMutation(req)) {
    sendJson(res, 403, { error: "Cross-origin request blocked.", code: "cross_origin_blocked" });
    return;
  }
  if (await handleAuthRoutes(req, res, url, authRuntime)) return;
  const session = readUiSession(req, authRuntime);
  const metricsAuthorized =
    url.pathname === "/api/metrics" && metricsBearerTokenAuthorized(req);
  if (!session && !isPublicPortalPath(url.pathname) && !metricsAuthorized) {
    denyUnauthenticatedRequest(req, res, url);
    return;
  }
  // Team isolation: resolve the caller's live membership role for the team
  // targeted by the request. Every team-scoped API route requires membership.
  const teamScope = requestTeamScope(url.pathname);
  let requestSession = session;
  if (session && teamScope.teamId) {
    const teamRole = session.superAdmin
      ? ("team_admin" as const)
      : session.teams.find((membership) => membership.team_id === teamScope.teamId)?.role ?? null;
    if (!teamRole) {
      logger.warn("Portal request forbidden by team isolation", {
        component: "ui.rbac",
        event: "auth.forbidden",
        reason: "team_access",
        user_id: session.userId,
        username: session.username,
        method: req.method,
        route: normalizeMetricRoute(url.pathname),
      });
      sendJson(res, 403, {
        error: "You do not have access to this team.",
        code: "team_forbidden",
      });
      return;
    }
    requestSession = { ...session, role: teamRole };
  }
  if (requestSession && url.pathname.startsWith("/api/") && !isWebhookPath(url.pathname)) {
    const decision = authorizePortalRequest(
      requestSession.role,
      req.method ?? "GET",
      url.pathname,
      { superAdmin: requestSession.superAdmin, teamScoped: teamScope.teamScoped },
    );
    if (!decision.allowed) {
      logger.warn("Portal request forbidden by role policy", {
        component: "ui.rbac",
        event: "auth.forbidden",
        user_id: requestSession.userId,
        username: requestSession.username,
        role: requestSession.role,
        method: req.method,
        route: normalizeMetricRoute(url.pathname),
      });
      sendJson(res, decision.status, { error: decision.error, code: decision.code });
      return;
    }
  }
  const rateLimitKey = requestSession
    ? `user:${requestSession.username}`
    : `ip:${clientAddress(req)}`;
  const limited = checkRequestRateLimit(
    requestRateLimiter,
    rateLimitRules,
    req.method ?? "GET",
    url.pathname,
    rateLimitKey,
  );
  if (limited) {
    res.setHeader("retry-after", String(limited.retryAfterSec));
    sendJson(res, 429, {
      error: "Too many requests. Please try again later.",
      code: "rate_limited",
    });
    return;
  }
  if (requestSession?.username) {
    setResponseObservabilityMeta(res, { userId: requestSession.username });
  }
  await withObservabilityContext(
    requestSession?.username ? { userId: requestSession.username } : {},
    async () => {
      if (await handleApi(req, res, url, requestSession)) return;
      if (url.pathname === "/marketplace/v1" || url.pathname.startsWith("/marketplace/v1/")) {
        const ctx = makeContext(req, res, url, requestSession);
        if (await handleMarketplaceServiceRoutes(ctx)) return;
        sendJson(res, 404, { error: "not_found" });
        return;
      }
      if (req.method === "GET" || req.method === "HEAD") {
        if (await handleInstallRoutes(makeContext(req, res, url, requestSession))) return;
        // Public comparison landing page: Workforce24 vs Sintra AI.
        if (
          url.pathname === "/vs/sintra" ||
          url.pathname === "/vs/sintra/" ||
          url.pathname === "/vs/sintra.html"
        ) {
          serveStatic(req, res, "/landing/vs-sintra.html", publicDir);
          return;
        }
        // Signed-out visitors see the marketing landing page at `/`. Signed-in
        // operators keep the workspace shell; `/landing` is always available.
        if (
          url.pathname === "/landing" ||
          url.pathname === "/landing/" ||
          url.pathname === "/landing.html" ||
          (url.pathname === "/" && !requestSession)
        ) {
          serveStatic(req, res, "/landing.html", publicDir);
          return;
        }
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
    },
  );
}

const server = createServer((req, res) => {
  void withRequestObservability(req, res, () => handleUiRequest(req, res)).catch(() => {
    // withRequestObservability already captured/logged the error; ensure a response.
    try {
      if (!res.headersSent) {
        sendJson(res, 500, { error: "Internal server error." });
      } else if (!res.writableEnded) {
        res.end();
      }
    } catch {
      // Response may already be closed.
    }
  });
});

hardenStateRootPermissions();
installSecurityEventLogObserver();

let retentionLoopBusy = false;
let securityMaintenanceBusy = false;
function startSecurityEventMaintenance(): void {
  const configured = Number(process.env.TEAMS_SECURITY_EVENT_MAINTENANCE_INTERVAL_MS ?? 24 * 60 * 60 * 1000);
  const intervalMs =
    Number.isFinite(configured) && configured >= 60_000 ? configured : 24 * 60 * 60 * 1000;
  const runOnce = (trigger: "startup" | "interval"): void => {
    if (securityMaintenanceBusy) return;
    securityMaintenanceBusy = true;
    try {
      const result = runSecurityEventMaintenance();
      if (result.removed > 0) {
        logger.info("Security event retention pruned", {
          component: "ui.security_events",
          trigger,
          removed: result.removed,
          remaining: result.remaining,
          retention_days: result.retention_days,
        });
      }
    } catch (err) {
      captureError(err, {
        component: "ui.security_events",
        message: "Security event maintenance failed",
      });
    } finally {
      securityMaintenanceBusy = false;
    }
  };
  runOnce("startup");
  const timer = setInterval(() => runOnce("interval"), intervalMs);
  timer.unref();
}
function startRetentionLoop(): void {
  const configured = Number(process.env.TEAMS_RETENTION_INTERVAL_MS ?? 60 * 60 * 1000);
  const intervalMs = Number.isFinite(configured) && configured >= 60_000 ? configured : 60 * 60 * 1000;
  const timer = setInterval(() => {
    if (retentionLoopBusy) return;
    retentionLoopBusy = true;
    try {
      const result = runRetentionPurge();
      logger.info("Retention purge completed", {
        component: "ui.retention",
        totals: result.totals,
        error_count: result.teams.reduce((sum, team) => sum + team.errors.length, 0),
      });
    } catch (err) {
      captureError(err, { component: "ui.retention", message: "Retention purge failed" });
    } finally {
      retentionLoopBusy = false;
    }
  }, intervalMs);
  timer.unref();
}

function runStartupDataProtection(): void {
  try {
    const migrated = encryptLegacyStateAtRest();
    if (migrated.files_encrypted || migrated.log_lines_encrypted || migrated.db_rows_encrypted) {
      logger.info("Encrypted legacy customer data at rest", {
        component: "ui.startup",
        ...migrated,
      });
      try {
        appendDataProtectionAudit({
          action: "encryption.migrated",
          details: { ...migrated },
        });
      } catch {
        // Audit logging is best-effort here; migration already completed.
      }
    }
    if (migrated.errors.length > 0) {
      logger.warn("Some legacy customer data could not be encrypted", {
        component: "ui.startup",
        error_count: migrated.errors.length,
      });
    }
  } catch (err) {
    captureError(err, {
      component: "ui.startup",
      message: "Legacy state encryption migration failed",
    });
  }
  startRetentionLoop();
  complianceRuntime.configureBackups();
  startSecurityEventMaintenance();
}

server.listen(PORT, HOST, () => {
  logger.info("Teams UI listening", {
    component: "ui.server",
    host: HOST,
    port: PORT,
    url: `http://${HOST}:${PORT}`,
  });
  runStartupDataProtection();
  void runIntegrationBootHooks();
  warnAboutUnauthenticatedWebhooks();
  startSchedulerLoop(kv);
});

const shutdown = () => {
  server.close(() => {
    void Promise.allSettled([flushSpans(), flushErrorTracking()]).finally(() =>
      process.exit(0),
    );
  });
  setTimeout(() => process.exit(0), 1500).unref();
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

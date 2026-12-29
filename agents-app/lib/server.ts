import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  CREDIT_COSTS,
  HOST,
  PORT,
  SCHEDULER_INTERVAL_MS,
  teamsCoreDir,
} from "./config.js";
import { applySiteLinks, resolveSiteLinksForRequest } from "../../teams-app/ui/site-links.js";
import {
  ApiError,
  assertSameOrigin,
  badRequest,
  clearCookieHeader,
  conflict,
  notFound,
  readJsonBody,
  readRawBody,
  sendJson,
  serveStaticFile,
  sessionCookieHeader,
  unauthorized,
} from "./http.js";
import {
  billingProviderMode,
  billingSummary,
  confirmCheckoutSession,
  createBillingPortal,
  createCheckout,
  handleStripeWebhook,
  type CheckoutInput,
} from "./billing.js";
import {
  PRICING_TIERS,
  TOPUP_PACKS,
  TRIAL_CREDITS,
  TRIAL_MAX_AGENTS,
} from "./pricing.js";
import { renderPricingCardsHtml, renderPricingTopupsHtml } from "./pricing-page.js";
import {
  getSessionFromRequest,
  portalSessions,
  portalUsers,
  publicUser,
  revokeRequestSession,
  startSession,
  type AgentsSession,
} from "./auth.js";
import {
  clearCatalogCaches,
  listApps,
  listRoster,
  resolveScheduleSpec,
  scheduleSummaryForLabel,
} from "./catalog.js";
import {
  createInitialMeta,
  findWorkspaceForUser,
  listWorkspaces,
  newId,
  newWorkspaceId,
  pushActivity,
  readWorkspace,
  writeWorkspace,
  type WorkspaceMeta,
} from "./store.js";
import {
  agentNameFor,
  completeOnboarding,
  createCustomAgentInWorkspace,
  createWorkspaceForUser,
  ensureWorkspaceAgentProvisioned,
  ensureWorkspaceAgentsProvisioned,
  ensureWorkspaceTeam,
  hireAgentInWorkspace,
  pruneAgentsOverLimit,
  repairOverLimitWorkspaces,
  resetCreditsIfDue,
  seedWorkspaceBrain,
  setWorkspaceAgentApp,
  syncTeamApps,
  syncWorkspacePlatformProvider,
  toggleWorkspaceApp,
  updateAgentInWorkspace,
  type CustomAgentInput,
} from "./workspace.js";
import {
  agentChatCost,
  automationRunCost,
  chatView,
  ensureChatForSlot,
  resetChatForSlot,
  sendTurn,
} from "./conversations.js";
import {
  createAutomation,
  deleteAutomation,
  runAutomation,
  triggerEventAutomations,
  runDueAutomations,
  updateAutomation,
} from "./automations.js";
import { serializeBrain, serializeWorkspace } from "./view.js";
import { publicDir } from "./config.js";
import { hardenStateRootPermissions } from "../../teams-app/bot/lib/secrets-store.js";
import {
  dispatchIntegrationTeamRoutes,
  loadCatalogAppPlugins,
} from "../../teams-app/bot/lib/app-registry.js";
import {
  catalogAppUiDir,
  listIntegrationManifest,
} from "../../teams-app/bot/lib/integration-assets.js";
import { withTeam } from "../../teams-app/bot/lib/paths.js";
import { ensureSeedTeams } from "../../teams-app/bot/lib/seed-teams.js";
import {
  deleteMember,
  listMemberSummaries,
} from "../../teams-app/bot/lib/team.js";
import { getSecretStatus, updateTeam, updateTeamSecrets } from "../../teams-app/bot/lib/team-settings.js";
import { saveMemory, deleteMemory } from "../../teams-app/bot/lib/memory.js";

/** Minimal KV stub for catalog app routes; Agents has no runtime DB context. */
const integrationKv = {
  async get(): Promise<unknown> {
    return undefined;
  },
  async put(): Promise<void> {
    // no-op
  },
};

// ---------------------------------------------------------------------------
// Rate limiting for credential endpoints (in-memory, per IP + username)
// ---------------------------------------------------------------------------

const LOGIN_WINDOW_MS = 10 * 60_000;
const LOGIN_MAX_FAILURES = 12;
const loginFailures = new Map<string, { count: number; firstAt: number }>();

function clientIp(req: IncomingMessage): string {
  const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0]?.trim();
  return fwd || req.socket.remoteAddress || "local";
}

function assertNotRateLimited(key: string): void {
  const entry = loginFailures.get(key);
  if (!entry) return;
  if (Date.now() - entry.firstAt > LOGIN_WINDOW_MS) {
    loginFailures.delete(key);
    return;
  }
  if (entry.count >= LOGIN_MAX_FAILURES) {
    throw new ApiError(429, "Too many attempts. Try again in a few minutes.", "rate_limited");
  }
}

function recordLoginFailure(key: string): void {
  const entry = loginFailures.get(key);
  if (!entry || Date.now() - entry.firstAt > LOGIN_WINDOW_MS) {
    loginFailures.set(key, { count: 1, firstAt: Date.now() });
  } else {
    entry.count += 1;
  }
}

function clearLoginFailures(key: string): void {
  loginFailures.delete(key);
}

// ---------------------------------------------------------------------------
// Session + workspace helpers
// ---------------------------------------------------------------------------

function cookieSecure(req: IncomingMessage): boolean {
  if (process.env.AGENTS_COOKIE_SECURE === "true" || process.env.NODE_ENV === "production") return true;
  return String(req.headers["x-forwarded-proto"] || "").toLowerCase() === "https";
}

/** Public base URL for Stripe redirects; env override wins, then request headers. */
function publicBaseUrl(req: IncomingMessage): string {
  const explicit = process.env.AGENTS_PUBLIC_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0]?.trim();
  const proto = forwardedProto || (cookieSecure(req) ? "https" : "http");
  const forwardedHost = String(req.headers["x-forwarded-host"] || req.headers.host || "localhost")
    .split(",")[0]
    ?.trim();
  return `${proto}://${forwardedHost || "localhost"}`;
}

function attachSessionCookie(
  res: ServerResponse,
  req: IncomingMessage,
  session: { sessionId: string; cookieValue: string },
): void {
  const maxAgeSeconds = 7 * 24 * 60 * 60;
  res.setHeader("Set-Cookie", sessionCookieHeader(session.cookieValue, maxAgeSeconds, cookieSecure(req)));
}

function requireSession(req: IncomingMessage): AgentsSession {
  const session = getSessionFromRequest(req);
  if (!session) throw unauthorized();
  return session;
}

function workspaceNameFor(user: { name?: string; username: string }, requested?: string): string {
  const explicit = String(requested ?? "").trim();
  if (explicit) return explicit.slice(0, 80);
  const base = String(user.name || user.username || "My").trim();
  return `${base}'s workspace`;
}

function loadOrCreateWorkspace(session: AgentsSession): WorkspaceMeta {
  let meta = findWorkspaceForUser(session.user.id);
  if (!meta) {
    meta = createWorkspaceMetaOnly(newWorkspaceId(), session);
  }
  const reset = resetCreditsIfDue(meta);
  const pruned = pruneAgentsOverLimit(reset ?? meta);
  // Every request keeps the workspace wired to the platform-managed provider
  // (DeepSeek by default) so owners never configure provider keys in Agents.
  ensureWorkspaceTeam(pruned);
  syncWorkspacePlatformProvider(pruned);
  return pruned;
}

function createWorkspaceMetaOnly(wsId: string, session: AgentsSession): WorkspaceMeta {
  // Synchronous fallback when an authenticated user has no workspace yet
  // (for example after a manual state cleanup).
  ensureWorkspaceTeam({ id: wsId, name: workspaceNameFor(session.user) });
  const meta = createInitialMeta({
    id: wsId,
    ownerUserId: session.user.id,
    ownerUsername: session.user.username,
    name: workspaceNameFor(session.user),
  });
  writeWorkspace(meta);
  seedWorkspaceBrain(meta, session.user.name || "Workforce24");
  syncTeamApps(meta);
  return meta;
}

function viewFor(meta: WorkspaceMeta) {
  return serializeWorkspace(readWorkspace(meta.id) ?? meta);
}

async function bootstrapPayload(req: IncomingMessage, session: AgentsSession) {
  const meta = loadOrCreateWorkspace(session);
  await ensureWorkspaceAgentsProvisioned(meta);
  const links = resolveSiteLinksForRequest(req);
  return {
    user: publicUser(session.user),
    workspace: viewFor(meta),
    teamsUrl: links.teams,
    workforceUrl: links.workforce,
  };
}

// ---------------------------------------------------------------------------
// SSE helper
// ---------------------------------------------------------------------------

type SseWriter = {
  writeEvent: (eventName: string, payload: unknown) => void;
  close: () => void;
};

function beginSse(res: ServerResponse): SseWriter {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
    "X-Content-Type-Options": "nosniff",
  });
  const keepalive = setInterval(() => {
    if (!res.writableEnded && !res.destroyed) res.write(": keepalive\n\n");
  }, 15_000);
  return {
    writeEvent(eventName, payload) {
      if (res.writableEnded || res.destroyed) return;
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    },
    close() {
      clearInterval(keepalive);
      if (!res.writableEnded) res.end();
    },
  };
}

function wantsStream(req: IncomingMessage, url: URL): boolean {
  return (
    url.searchParams.get("stream") === "1" ||
    String(req.headers.accept || "").includes("text/event-stream")
  );
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

async function handleAuth(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
): Promise<boolean> {
  if (req.method === "POST" && pathname === "/api/auth/register") {
    const body = await readJsonBody<{
      username?: string;
      password?: string;
      name?: string;
      workspaceName?: string;
    }>(req);
    const username = String(body.username ?? "").trim().toLowerCase();
    const password = String(body.password ?? "");
    const key = `${clientIp(req)}:${username}`;
    assertNotRateLimited(key);
    if (!username || !password) throw badRequest("Username and password are required.", "missing_credentials");
    if (portalUsers.getByUsername(username)) {
      throw conflict("That username is already taken.", "username_taken");
    }
    let user;
    try {
      user = portalUsers.create({
        username,
        password,
        name: String(body.name ?? "").trim() || undefined,
        role: "member",
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/already exists|already in use/i.test(message)) throw conflict(message, "username_taken");
      throw badRequest(message, "invalid_registration");
    }
    try {
      const wsId = newWorkspaceId();
      const meta = await createWorkspaceForUser({
        id: wsId,
        name: workspaceNameFor(user, body.workspaceName),
        ownerUserId: user.id,
        ownerUsername: user.username,
        ownerName: user.name,
      });
      portalUsers.recordLogin(user.id);
      const session = startSession(user, {
        ip: clientIp(req),
        userAgent: String(req.headers["user-agent"] || ""),
      });
      attachSessionCookie(res, req, session);
      const links = resolveSiteLinksForRequest(req);
      sendJson(res, 201, {
        user: publicUser(user),
        workspace: viewFor(meta),
        teamsUrl: links.teams,
        workforceUrl: links.workforce,
      });
    } catch (err) {
      try {
        portalUsers.remove(user.id);
      } catch {
        // best-effort rollback
      }
      throw err;
    }
    return true;
  }

  if (req.method === "POST" && pathname === "/api/auth/login") {
    const body = await readJsonBody<{ username?: string; password?: string }>(req);
    const username = String(body.username ?? "").trim().toLowerCase();
    const password = String(body.password ?? "");
    const key = `${clientIp(req)}:${username}`;
    assertNotRateLimited(key);
    const user = username ? portalUsers.verifyCredentials(username, password) : null;
    if (!user) {
      recordLoginFailure(key);
      throw unauthorized("Invalid username or password.", "invalid_credentials");
    }
    clearLoginFailures(key);
    portalUsers.recordLogin(user.id);
    const session = startSession(user, {
      ip: clientIp(req),
      userAgent: String(req.headers["user-agent"] || ""),
    });
    attachSessionCookie(res, req, session);
    sendJson(res, 200, await bootstrapPayload(req, { sessionId: session.sessionId, user }));
    return true;
  }

  if (req.method === "POST" && pathname === "/api/auth/logout") {
    revokeRequestSession(req);
    res.setHeader("Set-Cookie", clearCookieHeader(cookieSecure(req)));
    sendJson(res, 200, { ok: true });
    return true;
  }

  return false;
}

async function handleApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  pathname: string,
): Promise<boolean> {
  if (pathname === "/api/health" && req.method === "GET") {
    sendJson(res, 200, { ok: true, service: "workforce24-agents" });
    return true;
  }

  // Public config so signed-out screens can still link to the Teams app and Workforce24.
  if (pathname === "/api/config" && req.method === "GET") {
    const links = resolveSiteLinksForRequest(req);
    sendJson(res, 200, {
      teamsUrl: links.teams,
      workforceUrl: links.workforce,
      billingProvider: billingProviderMode(),
    });
    return true;
  }

  // Public pricing catalog (used by the landing page and client UIs).
  if (pathname === "/api/billing/pricing" && req.method === "GET") {
    sendJson(res, 200, {
      pricing: PRICING_TIERS,
      topups: TOPUP_PACKS,
      trial: { credits_per_month: TRIAL_CREDITS, max_agents: TRIAL_MAX_AGENTS },
      provider: billingProviderMode(),
    });
    return true;
  }

  // Stripe webhook: unauthenticated, verified by Stripe-Signature.
  if (pathname === "/api/billing/webhook" && req.method === "POST") {
    const raw = await readRawBody(req);
    const signature = req.headers["stripe-signature"];
    await handleStripeWebhook(raw, typeof signature === "string" ? signature : undefined);
    sendJson(res, 200, { received: true });
    return true;
  }

  // Catalog app browser UI manifest (shared credential/config forms with Teams).
  if (pathname === "/api/integrations/manifest" && req.method === "GET") {
    sendJson(res, 200, { integrations: listIntegrationManifest() });
    return true;
  }

  if (pathname.startsWith("/api/auth/")) {
    const handled = await handleAuth(req, res, pathname);
    if (handled) return true;
    throw notFound("Unknown auth endpoint.", "route_missing");
  }

  // Everything below requires a session.
  const session = requireSession(req);
  if (req.method !== "GET" && req.method !== "HEAD") {
    assertSameOrigin(req);
  }

  // ----- Bootstrap ---------------------------------------------------------
  if (req.method === "GET" && pathname === "/api/bootstrap") {
    const meta = loadOrCreateWorkspace(session);
    await ensureWorkspaceAgentsProvisioned(meta);
    sendJson(res, 200, {
      user: publicUser(session.user),
      workspace: viewFor(meta),
      teamsUrl: resolveSiteLinksForRequest(req).teams,
    });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/workspace") {
    const meta = loadOrCreateWorkspace(session);
    sendJson(res, 200, { workspace: viewFor(meta) });
    return true;
  }

  // ----- Workspace profile -------------------------------------------------
  if (req.method === "PATCH" && pathname === "/api/workspace") {
    const meta = loadOrCreateWorkspace(session);
    const body = await readJsonBody<{ name?: string }>(req);
    const name = String(body.name ?? "").trim();
    if (!name) throw badRequest("Workspace name is required.", "name_required");
    meta.name = name.slice(0, 80);
    ensureWorkspaceTeam(meta);
    withTeam(meta.id, () => updateTeam({ name: meta.name }));
    pushActivity(meta, `Renamed workspace to "${meta.name}"`);
    writeWorkspace(meta);
    sendJson(res, 200, { workspace: viewFor(meta) });
    return true;
  }

  // ----- Onboarding --------------------------------------------------------
  if (req.method === "POST" && pathname === "/api/workspace/onboarding") {
    const meta = loadOrCreateWorkspace(session);
    const body = await readJsonBody<{
      agents?: string[];
      apps?: Record<string, boolean>;
      customAgents?: CustomAgentInput[];
    }>(req);
    const agentIds = Array.isArray(body.agents) ? body.agents.map(String) : [];
    const customAgents = Array.isArray(body.customAgents) ? body.customAgents : [];
    const updated = await completeOnboarding(meta, { agentIds, apps: body.apps, customAgents });
    sendJson(res, 200, { workspace: viewFor(updated) });
    return true;
  }

  // ----- Create a custom (Sintra-style) standalone agent -------------------
  if (req.method === "POST" && pathname === "/api/workspace/agents/custom") {
    const meta = loadOrCreateWorkspace(session);
    const body = await readJsonBody<CustomAgentInput>(req);
    const result = await createCustomAgentInWorkspace(meta, body);
    sendJson(res, 201, {
      workspace: viewFor(result.meta),
      agent: result.role,
    });
    return true;
  }

  // ----- Hire / fire agents ------------------------------------------------
  if (req.method === "POST" && pathname === "/api/workspace/agents") {
    const meta = loadOrCreateWorkspace(session);
    const body = await readJsonBody<{ roleId?: string }>(req);
    const roleId = String(body.roleId ?? "").trim();
    const result = await hireAgentInWorkspace(meta, roleId);
    sendJson(res, result.hired ? 201 : 200, { workspace: viewFor(result.meta), hired: result.hired, agent: result.role });
    return true;
  }

  // ----- Edit an agent (custom agent or catalog template override) ---------
  const agentEditMatch = pathname.match(/^\/api\/workspace\/agents\/([a-z0-9-]+)$/);
  if (req.method === "PATCH" && agentEditMatch) {
    const meta = loadOrCreateWorkspace(session);
    const roleId = agentEditMatch[1]!;
    const body = await readJsonBody<CustomAgentInput>(req);
    const result = await updateAgentInWorkspace(meta, roleId, body);
    sendJson(res, 200, {
      workspace: viewFor(result.meta),
      agent: result.role,
    });
    return true;
  }

  const agentDeleteMatch = pathname.match(/^\/api\/workspace\/agents\/([a-z0-9-]+)$/);
  if (req.method === "DELETE" && agentDeleteMatch) {
    const meta = loadOrCreateWorkspace(session);
    const roleId = agentDeleteMatch[1]!;
    if (!meta.agents.includes(roleId)) throw notFound("Agent is not hired.", "not_hired");
    const name = agentNameFor(meta, roleId);
    meta.agents = meta.agents.filter((id) => id !== roleId);
    delete meta.agent_apps[roleId];
    delete meta.chats[roleId];
    delete meta.custom_agents?.[roleId];
    delete meta.agent_overrides?.[roleId];
    meta.automations = meta.automations.filter((a) => a.agent !== roleId);
    withTeam(meta.id, () => {
      deleteMember(roleId, { purgeWorkspace: true });
    });
    pushActivity(meta, `Let go of ${name}`);
    writeWorkspace(meta);
    sendJson(res, 200, { workspace: viewFor(meta) });
    return true;
  }

  const agentAppsMatch = pathname.match(/^\/api\/workspace\/agents\/([a-z0-9-]+)\/apps$/);
  if (req.method === "PATCH" && agentAppsMatch) {
    const meta = loadOrCreateWorkspace(session);
    const roleId = agentAppsMatch[1]!;
    const body = await readJsonBody<{ appId?: string; allowed?: boolean }>(req);
    const appId = String(body.appId ?? "").trim();
    if (!appId) throw badRequest("appId is required.", "app_required");
    const updated = setWorkspaceAgentApp(meta, roleId, appId, body.allowed !== false);
    sendJson(res, 200, { workspace: viewFor(updated) });
    return true;
  }

  // ----- Connected apps ----------------------------------------------------
  const appToggleMatch = pathname.match(/^\/api\/workspace\/apps\/([a-z0-9-]+)$/);
  if (req.method === "PATCH" && appToggleMatch) {
    const meta = loadOrCreateWorkspace(session);
    const appId = appToggleMatch[1]!;
    const body = await readJsonBody<{ connected?: boolean }>(req);
    const updated = toggleWorkspaceApp(meta, appId, body.connected !== false);
    sendJson(res, 200, { workspace: viewFor(updated) });
    return true;
  }

  // ----- App configuration (shared team secrets + plugin metadata) ---------
  if (req.method === "GET" && pathname === "/api/workspace/app-secrets") {
    const meta = loadOrCreateWorkspace(session);
    ensureWorkspaceTeam(meta);
    await loadCatalogAppPlugins();
    const secrets = withTeam(meta.id, () => getSecretStatus());
    sendJson(res, 200, { secrets });
    return true;
  }

  if (req.method === "PUT" && pathname === "/api/team-settings/secrets") {
    const meta = loadOrCreateWorkspace(session);
    ensureWorkspaceTeam(meta);
    await loadCatalogAppPlugins();
    const body = await readJsonBody<Record<string, string | undefined>>(req);
    const result = withTeam(meta.id, () => updateTeamSecrets(body));
    sendJson(res, 200, result);
    return true;
  }

  // ----- Billing -----------------------------------------------------------
  if (req.method === "GET" && pathname === "/api/billing") {
    const meta = loadOrCreateWorkspace(session);
    sendJson(res, 200, {
      billing: billingSummary(meta),
      workspace: viewFor(meta),
    });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/billing/checkout") {
    const meta = loadOrCreateWorkspace(session);
    const body = await readJsonBody<CheckoutInput>(req);
    const result = await createCheckout(meta, body, {
      baseUrl: publicBaseUrl(req),
      email: session.user.email?.trim() || null,
    });
    const fresh = readWorkspace(meta.id) ?? result.meta;
    sendJson(res, 200, {
      url: result.url,
      demo: result.demo,
      provider: billingProviderMode(),
      workspace: viewFor(fresh),
      billing: billingSummary(fresh),
    });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/billing/confirm") {
    const meta = loadOrCreateWorkspace(session);
    const body = await readJsonBody<{ session_id?: string; sessionId?: string }>(req);
    const sessionId = String(body.session_id ?? body.sessionId ?? "").trim();
    const updated = await confirmCheckoutSession(meta, sessionId);
    sendJson(res, 200, {
      workspace: viewFor(updated),
      billing: billingSummary(updated),
    });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/billing/portal") {
    const meta = loadOrCreateWorkspace(session);
    const result = await createBillingPortal(meta, publicBaseUrl(req));
    sendJson(res, 200, result);
    return true;
  }

  // ----- Brain -------------------------------------------------------------
  if (req.method === "GET" && pathname === "/api/brain") {
    const meta = loadOrCreateWorkspace(session);
    const query = url.searchParams.get("q") ?? "";
    sendJson(res, 200, { items: serializeBrain(meta, { query }) });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/brain") {
    const meta = loadOrCreateWorkspace(session);
    const body = await readJsonBody<{
      scope?: string;
      memberId?: string;
      title?: string;
      tags?: string[] | string;
      content?: string;
    }>(req);
    const scope = body.scope === "member" ? "member" : "team";
    const memberId = scope === "member" ? String(body.memberId ?? "").trim() : null;
    if (scope === "member" && (!memberId || !meta.agents.includes(memberId))) {
      throw badRequest("Choose a hired agent to scope this memory.", "member_required");
    }
    const content = String(body.content ?? "").trim();
    if (!content) throw badRequest("Memory content is required.", "content_required");
    const title = String(body.title ?? "").trim() || content.split(/\r?\n/)[0]!.slice(0, 80);
    const tags = Array.isArray(body.tags)
      ? body.tags.map(String)
      : String(body.tags ?? "")
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean);
    const saved = withTeam(meta.id, () =>
      saveMemory({
        scope,
        memberId,
        title,
        content,
        tags,
        authorName: session.user.name || session.user.username,
      }),
    );
    pushActivity(meta, `Added to Brain: "${saved.title}"`);
    writeWorkspace(meta);
    sendJson(res, 201, { item: saved, brain: serializeBrain(meta), workspace: viewFor(meta) });
    return true;
  }

  const brainDeleteMatch = pathname.match(/^\/api\/brain\/(team|member)\/([A-Za-z0-9_-]+)$/);
  if (req.method === "DELETE" && brainDeleteMatch) {
    const meta = loadOrCreateWorkspace(session);
    const scope = brainDeleteMatch[1] as "team" | "member";
    const id = brainDeleteMatch[2]!;
    const memberId = scope === "member" ? (url.searchParams.get("memberId") ?? "").trim() : null;
    if (scope === "member" && !memberId) throw badRequest("memberId is required for member memories.");
    withTeam(meta.id, () => deleteMemory({ scope, memberId, id }));
    pushActivity(meta, "Removed a Brain memory");
    writeWorkspace(meta);
    sendJson(res, 200, { brain: serializeBrain(meta), workspace: viewFor(meta) });
    return true;
  }

  // ----- Agent chat --------------------------------------------------------
  const agentChatMatch = pathname.match(/^\/api\/agents\/([a-z0-9-]+)\/chat$/);
  if (req.method === "GET" && agentChatMatch) {
    const meta = loadOrCreateWorkspace(session);
    const roleId = agentChatMatch[1]!;
    await ensureWorkspaceAgentProvisioned(meta, roleId);
    const chat = ensureChatForSlot(meta, { kind: "agent", memberId: roleId });
    sendJson(res, 200, { chat: chatView(chat) });
    return true;
  }

  const agentResetMatch = pathname.match(/^\/api\/agents\/([a-z0-9-]+)\/chat\/reset$/);
  if (req.method === "POST" && agentResetMatch) {
    const meta = loadOrCreateWorkspace(session);
    const roleId = agentResetMatch[1]!;
    await ensureWorkspaceAgentProvisioned(meta, roleId);
    const chat = resetChatForSlot(meta, { kind: "agent", memberId: roleId });
    sendJson(res, 200, { chat: chatView(chat) });
    return true;
  }

  const agentMessagesMatch = pathname.match(/^\/api\/agents\/([a-z0-9-]+)\/chat\/messages$/);
  if (req.method === "POST" && agentMessagesMatch) {
    const meta = loadOrCreateWorkspace(session);
    const roleId = agentMessagesMatch[1]!;
    if (!meta.agents.includes(roleId)) throw notFound("Agent is not hired.", "not_hired");
    const body = await readJsonBody<{ message?: string }>(req);
    const message = String(body.message ?? "").trim();
    if (!message) throw badRequest("Write a message first.", "empty_message");
    if (meta.credits < CREDIT_COSTS.agent_chat) {
      throw new ApiError(
        402,
        `Not enough credits for this message (needs ${CREDIT_COSTS.agent_chat}). Top up in Settings to keep going.`,
        "insufficient_credits",
      );
    }
    await ensureWorkspaceAgentProvisioned(meta, roleId);
    const chat = ensureChatForSlot(meta, { kind: "agent", memberId: roleId });
    const agentName = agentNameFor(meta, roleId);
    await runChatTurn({
      req,
      res,
      url,
      meta,
      memberId: roleId,
      chatId: chat.id,
      message,
      cost: CREDIT_COSTS.agent_chat,
      activityLabel: `Chat with ${agentName}`,
    });
    return true;
  }

  // ----- Automations -------------------------------------------------------
  if (req.method === "GET" && pathname === "/api/automations") {
    const meta = loadOrCreateWorkspace(session);
    sendJson(res, 200, { automations: viewFor(meta).automations });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/automations") {
    const meta = loadOrCreateWorkspace(session);
    const body = await readJsonBody<Record<string, unknown>>(req);
    const aut = createAutomation(meta, {
      name: typeof body.name === "string" ? body.name : undefined,
      agent: typeof body.agent === "string" ? body.agent : undefined,
      schedule: typeof body.schedule === "string" ? body.schedule : undefined,
      prompt: typeof body.prompt === "string" ? body.prompt : undefined,
      enabled: body.enabled !== false,
    });
    sendJson(res, 201, { automation: aut, workspace: viewFor(meta) });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/automations/events") {
    const meta = loadOrCreateWorkspace(session);
    const body = await readJsonBody<{ event?: string; context?: Record<string, unknown> }>(req);
    const runs = await triggerEventAutomations(meta, String(body.event ?? ""), body.context ?? {});
    sendJson(res, 200, {
      matched: runs.length,
      runs: runs.map((r) => ({
        automationId: r.automation.id,
        name: r.automation.name,
        reply: r.reply,
        credits: r.credits,
        charged: r.charged,
      })),
      workspace: viewFor(readWorkspace(meta.id) ?? meta),
    });
    return true;
  }

  const autMatch = pathname.match(/^\/api\/automations\/([A-Za-z0-9_-]+)$/);
  if (req.method === "PATCH" && autMatch) {
    const meta = loadOrCreateWorkspace(session);
    const body = await readJsonBody<Record<string, unknown>>(req);
    const aut = updateAutomation(meta, autMatch[1]!, {
      name: typeof body.name === "string" ? body.name : undefined,
      agent: typeof body.agent === "string" ? body.agent : undefined,
      schedule: typeof body.schedule === "string" ? body.schedule : undefined,
      prompt: typeof body.prompt === "string" ? body.prompt : undefined,
      enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
    });
    sendJson(res, 200, { automation: aut, workspace: viewFor(meta) });
    return true;
  }
  if (req.method === "DELETE" && autMatch) {
    const meta = loadOrCreateWorkspace(session);
    deleteAutomation(meta, autMatch[1]!);
    sendJson(res, 200, { workspace: viewFor(meta) });
    return true;
  }

  const autRunMatch = pathname.match(/^\/api\/automations\/([A-Za-z0-9_-]+)\/run$/);
  if (req.method === "POST" && autRunMatch) {
    const meta = loadOrCreateWorkspace(session);
    const autId = autRunMatch[1]!;
    const body: { context?: Record<string, unknown> } = await readJsonBody<{
      context?: Record<string, unknown>;
    }>(req).catch(() => ({}));
    if (meta.credits < CREDIT_COSTS.automation_run) {
      throw new ApiError(
        402,
        `Not enough credits to run this automation (needs ${CREDIT_COSTS.automation_run}). Top up in Settings to keep going.`,
        "insufficient_credits",
      );
    }
    if (wantsStream(req, url)) {
      const sse = beginSse(res);
      try {
        const result = await runAutomation({
          meta,
          id: autId,
          trigger: "manual",
          eventContext: body.context,
          onEvent: (ev) => sse.writeEvent(ev.type, ev),
        });
        sse.writeEvent("done", {
          automation: result.automation,
          reply: result.reply,
          credits: result.credits,
          charged: result.charged,
          durationMs: result.durationMs,
          workspace: viewFor(meta),
        });
      } catch (err) {
        sse.writeEvent("error", { error: errorMessage(err), code: err instanceof ApiError ? err.code : undefined });
      } finally {
        sse.close();
      }
      return true;
    }
    const result = await runAutomation({ meta, id: autId, trigger: "manual", eventContext: body.context });
    sendJson(res, 200, {
      automation: result.automation,
      reply: result.reply,
      credits: result.credits,
      charged: result.charged,
      durationMs: result.durationMs,
      workspace: viewFor(meta),
    });
    return true;
  }

  // ----- Members (live member roster for the workspace) --------------------
  if (req.method === "GET" && pathname === "/api/members") {
    const meta = loadOrCreateWorkspace(session);
    try {
      const members = withTeam(meta.id, () => listMemberSummaries());
      sendJson(res, 200, {
        members: members.map((m) => ({
          id: m.id,
          name: m.name,
          category: m.category,
          provider: m.provider,
          model: m.model,
          apps: m.apps ?? [],
          skills: m.skills ?? [],
          description: m.description ?? "",
          workflows_count: m.workflows_count,
          last_activity: m.last_activity,
        })),
      });
    } catch (err) {
      console.warn("[agents] members listing failed:", errorMessage(err));
      sendJson(res, 200, { members: [] });
    }
    return true;
  }

  // ----- Catalog refresh (marketplace/catalog after sync) ------------------
  if (req.method === "POST" && pathname === "/api/catalog/refresh") {
    clearCatalogCaches();
    sendJson(res, 200, { roster: listRoster(), apps: listApps() });
    return true;
  }

  // ----- Catalog app routes (credential validation, status probes) ---------
  {
    const meta = loadOrCreateWorkspace(session);
    ensureWorkspaceTeam(meta);
    const handled = await withTeam(meta.id, () =>
      dispatchIntegrationTeamRoutes({
        req,
        res,
        url,
        pathname,
        kv: integrationKv,
        port: PORT,
        publicDir,
      }),
    );
    if (handled) return true;
  }

  throw notFound("Endpoint not found.", "route_missing");
}

async function runChatTurn(args: {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  meta: WorkspaceMeta;
  memberId: string;
  chatId: string;
  message: string;
  cost: number;
  activityLabel: string;
}): Promise<void> {
  const { req, res, url, meta } = args;
  if (wantsStream(req, url)) {
    const sse = beginSse(res);
    try {
      const result = await sendTurn({
        meta,
        memberId: args.memberId,
        chatId: args.chatId,
        message: args.message,
        cost: args.cost,
        activityLabel: args.activityLabel,
        onEvent: (ev) => sse.writeEvent(ev.type, ev),
      });
      const fresh = readWorkspace(meta.id) ?? meta;
      sse.writeEvent("done", {
        chat: chatView(result.chat),
        credits: result.credits,
        charged: result.charged,
        workspace: viewFor(fresh),
      });
    } catch (err) {
      sse.writeEvent("error", {
        error: errorMessage(err),
        code: err instanceof ApiError ? err.code : undefined,
      });
    } finally {
      sse.close();
    }
    return;
  }
  const result = await sendTurn({
    meta,
    memberId: args.memberId,
    chatId: args.chatId,
    message: args.message,
    cost: args.cost,
    activityLabel: args.activityLabel,
  });
  const fresh = readWorkspace(meta.id) ?? meta;
  sendJson(res, 200, {
    chat: chatView(result.chat),
    credits: result.credits,
    charged: result.charged,
    workspace: viewFor(fresh),
  });
}

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return String(err);
}

// ---------------------------------------------------------------------------
// Request dispatch
// ---------------------------------------------------------------------------

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Serve the public product landing page with server-side placeholders filled in. */
function serveLandingPage(req: IncomingMessage, res: ServerResponse): boolean {
  const file = join(publicDir, "landing.html");
  if (!existsSync(file)) return false;
  const html = applySiteLinks(readFileSync(file, "utf8"), resolveSiteLinksForRequest(req))
    .replaceAll("{{PRICING_CARDS}}", renderPricingCardsHtml())
    .replaceAll("{{PRICING_TOPUPS}}", renderPricingTopupsHtml());
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": Buffer.byteLength(html),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(html);
  return true;
}

export async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;
  try {
    if (pathname.startsWith("/api/")) {
      const handled = await handleApi(req, res, url, pathname);
      if (!handled) throw notFound("Endpoint not found.", "route_missing");
      return;
    }
    if (req.method === "GET" || req.method === "HEAD") {
      // The product landing page is the homepage for every visitor, signed in
      // or not. The workspace app lives at `/app` (and the auth entry points).
      if (pathname === "/") {
        if (serveLandingPage(req, res)) return;
        if (serveStaticFile(res, publicDir, "index.html")) return;
      }
      if (pathname === "/landing" || pathname === "/landing/" || pathname === "/landing.html") {
        res.writeHead(308, { Location: `/${url.search}`, "Cache-Control": "no-store" });
        res.end();
        return;
      }
      if (pathname === "/pricing" || pathname === "/pricing/") {
        if (serveLandingPage(req, res)) return;
      }
      if (pathname === "/index.html") {
        if (serveStaticFile(res, publicDir, "index.html")) return;
      }
      // Auth entry points and the workspace app share the SPA shell.
      if (
        pathname === "/app" ||
        pathname === "/app/" ||
        pathname === "/login" ||
        pathname === "/login/" ||
        pathname === "/signup" ||
        pathname === "/signup/"
      ) {
        if (serveStaticFile(res, publicDir, "index.html")) return;
      }
      // Catalog app browser integration modules/styles (shared with Teams).
      const integrationAsset = pathname.match(
        /^\/integrations\/([a-z0-9]+(?:-[a-z0-9]+)*)\/([^/]+)$/,
      );
      if (integrationAsset) {
        const dir = catalogAppUiDir(integrationAsset[1]!);
        if (dir && serveStaticFile(res, dir, integrationAsset[2]!, { cache: true })) return;
      }
      // Shared Teams browser core modules (integration registry + helpers).
      if (pathname.startsWith("/core/")) {
        const coreRel = pathname.slice("/core/".length);
        if (coreRel && serveStaticFile(res, teamsCoreDir, coreRel, { cache: true })) return;
      }
      const rel = pathname.replace(/^\/+/, "");
      if (rel && serveStaticFile(res, publicDir, rel)) return;
      // SPA fallback: serve the shell for unknown non-file routes.
      if (!rel.includes(".") && serveStaticFile(res, publicDir, "index.html")) return;
    }
    sendJson(res, 404, { error: "Not found." });
  } catch (err) {
    if (res.headersSent) {
      if (!res.writableEnded) res.end();
      return;
    }
    if (err instanceof ApiError) {
      sendJson(res, err.status, { error: err.message, ...(err.code ? { code: err.code } : {}) });
      return;
    }
    const message = errorMessage(err);
    console.error("[agents] request failed:", message);
    sendJson(res, 500, { error: message || "Internal error." });
  }
}

export function createAgentsServer(): Server {
  return createServer((req, res) => {
    void handleRequest(req, res);
  });
}

// ---------------------------------------------------------------------------
// Background automation scheduler
// ---------------------------------------------------------------------------

let schedulerTimer: NodeJS.Timeout | null = null;
let schedulerBusy = false;

export function startScheduler(): void {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(() => {
    if (schedulerBusy) return;
    schedulerBusy = true;
    runDueAutomations()
      .then((count) => {
        if (count > 0) console.log(`[agents] scheduler ran ${count} automation(s)`);
      })
      .catch((err) => console.warn("[agents] scheduler tick failed:", errorMessage(err)))
      .finally(() => {
        schedulerBusy = false;
      });
  }, SCHEDULER_INTERVAL_MS);
  schedulerTimer.unref?.();
}

export function stopScheduler(): void {
  if (schedulerTimer) clearInterval(schedulerTimer);
  schedulerTimer = null;
}

export async function startServer(port: number = PORT, host: string = HOST): Promise<Server> {
  hardenStateRootPermissions();
  try {
    const seededTeams = ensureSeedTeams();
    if (seededTeams.length) {
      console.log(`[agents] seeded default team configuration: ${seededTeams.join(", ")}`);
    }
  } catch (err) {
    console.warn("[agents] default team seeding failed:", errorMessage(err));
  }
  try {
    const repaired = repairOverLimitWorkspaces();
    if (repaired.length) {
      console.log(
        `[agents] repaired ${repaired.length} workspace(s) over their plan's agent limit: ${repaired.join(", ")}`,
      );
    }
  } catch (err) {
    console.warn("[agents] workspace limit repair failed:", errorMessage(err));
  }
  const server = createAgentsServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve());
  });
  startScheduler();
  return server;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  startServer()
    .then(() => {
      console.log(`[agents] Workforce24 Agents listening on http://${HOST}:${PORT}`);
    })
    .catch((err) => {
      console.error("[agents] failed to start:", err);
      process.exit(1);
    });
}

export {
  // Re-exported for tests and tooling.
  readWorkspace,
  writeWorkspace,
  listWorkspaces,
  newId,
  resolveScheduleSpec,
  scheduleSummaryForLabel,
  agentChatCost,
  automationRunCost,
};

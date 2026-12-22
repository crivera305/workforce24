import { randomBytes } from "node:crypto";
import {
  getCursorLoginStatus,
  importExistingCursorCredential,
  startCursorLogin,
} from "../../bot/lib/cursor-login.js";
import { clearModelsCache, normalizeProvider } from "../../bot/lib/models.js";
import { isModelProvider, normalizeHarnessSelection } from "../../bot/lib/providers.js";
import { listAvailableHarnessIds } from "../../bot/lib/harness/registry.js";
import type { ProviderRuntimeOverrides, ProviderRuntimeSettings } from "../../bot/lib/types.js";
import { currentTeamId, projectRoot } from "../../bot/lib/paths.js";
import {
  addTeamUser,
  allProvidersCatalog,
  getSecretStatus,
  listTeamConfigFiles,
  listTeamUsers,
  providerCatalog,
  readTeamConfigFile,
  readTeam,
  removeTeamUser,
  resolveSecret,
  updateTeamSecrets,
  updateTeamUserRole,
  updateTeam,
} from "../../bot/lib/team-settings.js";
import { ensureEnabledAppWorkflows } from "../../bot/lib/app-workflow-starters.js";
import { readJsonSafe } from "../../bot/lib/safe-json.js";
import { exportTeamZip, importTeamZip, inspectTeamZip } from "../../bot/lib/team-export.js";
import { readBody, readRawBuffer, safeErrorMessage, sendJson, type RouteContext } from "../http.js";
import { notifyIntegrationTeamSecretsUpdated } from "../../bot/lib/app-registry.js";

function sanitizeProviderRuntimePatch(raw: unknown): ProviderRuntimeOverrides | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: ProviderRuntimeOverrides = {};
  for (const [providerId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isModelProvider(providerId) || !value || typeof value !== "object") continue;
    const patch = value as Record<string, unknown>;
    const entry: Partial<ProviderRuntimeSettings> = {};
    if (typeof patch.api_enabled === "boolean") entry.api_enabled = patch.api_enabled;
    if (typeof patch.harness_enabled === "boolean") entry.harness_enabled = patch.harness_enabled;
    if (typeof patch.harness === "string") {
      entry.harness = normalizeHarnessSelection(patch.harness, providerId);
    }
    out[providerId] = entry;
  }
  return out;
}

export async function handleTeamRoutes({ req, res, url, pathname, port }: RouteContext): Promise<boolean> {
  if (req.method === "GET" && pathname === "/api/health") {
    sendJson(res, 200, { ok: true, port });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/team-settings") {
    const team = readTeam();
    sendJson(res, 200, {
      team,
      root: projectRoot,
      secrets: getSecretStatus(),
      providers: providerCatalog(),
      all_providers: allProvidersCatalog(),
      available_harnesses: listAvailableHarnessIds(),
      users: listTeamUsers(),
    });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/team-settings/users") {
    sendJson(res, 200, { users: listTeamUsers() });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/team-settings/files") {
    const limit = Number(url.searchParams.get("limit") || "2000");
    const query = url.searchParams.get("q") || "";
    sendJson(res, 200, {
      team_id: currentTeamId(),
      ...listTeamConfigFiles(Number.isFinite(limit) ? limit : 2000, query),
    });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/team-settings/files/content") {
    const filePath = url.searchParams.get("path") || "";
    try {
      sendJson(res, 200, readTeamConfigFile(filePath));
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return true;
  }

  if (req.method === "GET" && pathname === "/api/team-settings/export") {
    try {
      const zip = exportTeamZip(currentTeamId());
      const filename = `team-${currentTeamId()}.zip`;
      res.writeHead(200, {
        "content-type": "application/zip",
        "content-length": String(zip.length),
        "content-disposition": `attachment; filename="${filename}"`,
        "cache-control": "no-store",
      });
      res.end(zip);
    } catch (err) {
      sendJson(res, 400, { error: safeErrorMessage(err) });
    }
    return true;
  }

  if (req.method === "POST" && pathname === "/api/team-settings/import/inspect") {
    try {
      const zip = await readRawBuffer(req);
      if (!zip.length) throw new Error("Upload a team zip to inspect.");
      sendJson(res, 200, inspectTeamZip(zip));
    } catch (err) {
      sendJson(res, 400, { error: safeErrorMessage(err) });
    }
    return true;
  }

  if (req.method === "POST" && pathname === "/api/team-settings/import") {
    try {
      const zip = await readRawBuffer(req);
      if (!zip.length) throw new Error("Upload a team zip to import.");
      const overwriteParam = url.searchParams.get("overwrite") || "";
      const overwrite = overwriteParam === "1" || overwriteParam.toLowerCase() === "true";
      const teamId = url.searchParams.get("team_id")?.trim() || undefined;
      const result = importTeamZip(zip, { teamId, overwrite });
      sendJson(res, result.action === "created" ? 201 : 200, { result });
    } catch (err) {
      const message = safeErrorMessage(err);
      const status = /already exists/i.test(message) ? 409 : 400;
      sendJson(res, status, { error: message });
    }
    return true;
  }

  if (req.method === "POST" && pathname === "/api/team-settings/users") {
    const body = (await readBody(req)) as {
      name?: string;
      email?: string;
      role?: string;
    };
    const user = addTeamUser(body);
    sendJson(res, 201, { user, users: listTeamUsers() });
    return true;
  }

  const teamUserMatch = pathname.match(/^\/api\/team-settings\/users\/([a-z0-9]+(?:-[a-z0-9]+)*)$/);
  if (teamUserMatch) {
    const userId = teamUserMatch[1];
    if (req.method === "PATCH") {
      const body = (await readBody(req)) as { role?: string };
      const user = updateTeamUserRole(userId, body.role ?? "member");
      sendJson(res, 200, { user, users: listTeamUsers() });
      return true;
    }
    if (req.method === "DELETE") {
      const users = removeTeamUser(userId);
      sendJson(res, 200, { users });
      return true;
    }
  }

  if (req.method === "PATCH" && pathname === "/api/team-settings") {
    const body = (await readBody(req)) as {
      name?: string;
      description?: string;
      settings?: {
        default_provider?: string;
        enabled_providers?: string[];
        provider_priority?: string[];
        enabled_apps?: string[];
        enabled_skills?: string[];
        openai?: { base_url?: string };
        anthropic?: { base_url?: string };
        deepseek?: { base_url?: string };
        local?: {
          base_url?: string;
          default_model?: string;
          splash?: { base_url?: string; default_model?: string };
        };
        providers?: Record<
          string,
          { api_enabled?: boolean; harness_enabled?: boolean; harness?: string }
        >;
      };
    };
    const team = updateTeam({
      name: body.name,
      description: body.description,
      settings: body.settings
        ? {
            default_provider: body.settings.default_provider
              ? normalizeProvider(body.settings.default_provider)
              : undefined,
            enabled_providers: body.settings.enabled_providers?.map((v) => normalizeProvider(v)),
            provider_priority: Array.isArray(body.settings.provider_priority)
              ? body.settings.provider_priority.filter(isModelProvider)
              : undefined,
            ...(Array.isArray(body.settings.enabled_apps)
              ? { enabled_apps: body.settings.enabled_apps }
              : {}),
            ...(Array.isArray(body.settings.enabled_skills)
              ? { enabled_skills: body.settings.enabled_skills }
              : {}),
            openai: body.settings.openai,
            anthropic: body.settings.anthropic,
            deepseek: body.settings.deepseek,
            local: body.settings.local,
            providers: sanitizeProviderRuntimePatch(body.settings.providers),
          }
        : undefined,
    });
    if (Array.isArray(body.settings?.enabled_apps)) ensureEnabledAppWorkflows();
    sendJson(res, 200, {
      team,
      secrets: getSecretStatus(),
      providers: providerCatalog(),
      all_providers: allProvidersCatalog(),
      available_harnesses: listAvailableHarnessIds(),
    });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/team-settings/webhook-secret") {
    const secret = resolveSecret("WEBHOOK_SECRET");
    const preview = secret ? `${secret.slice(0, 6)}…${secret.slice(-4)}` : null;
    sendJson(res, 200, { configured: Boolean(secret), preview });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/team-settings/webhook-secret/rotate") {
    const secret = `whsec_${randomBytes(24).toString("hex")}`;
    updateTeamSecrets({ WEBHOOK_SECRET: secret });
    const preview = `${secret.slice(0, 6)}…${secret.slice(-4)}`;
    sendJson(res, 200, { configured: true, secret, preview });
    return true;
  }

  if (req.method === "PUT" && pathname === "/api/team-settings/webhook-secret") {
    const body = (await readBody(req)) as { secret?: string };
    const secret = String(body.secret ?? "").trim();
    if (secret.length < 16 || /\s/.test(secret)) {
      sendJson(res, 400, { error: "Bearer token must be at least 16 characters with no spaces." });
      return true;
    }
    updateTeamSecrets({ WEBHOOK_SECRET: secret });
    const preview = `${secret.slice(0, 6)}…${secret.slice(-4)}`;
    sendJson(res, 200, { configured: true, secret, preview });
    return true;
  }

  if (req.method === "DELETE" && pathname === "/api/team-settings/webhook-secret") {
    updateTeamSecrets({ WEBHOOK_SECRET: "-" });
    sendJson(res, 200, { configured: false, preview: null });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/team-settings/providers/local/test") {
    const body = (await readBody(req)) as {
      base_url?: string;
      api_key?: string;
      backend?: string;
    };
    const backend = body.backend === "splash" ? "splash" : ("lmstudio" as const);
    const { getLocalBaseUrlForBackend, rewriteLoopbackForDocker } = await import(
      "../../bot/lib/local-backends.js"
    );
    const baseUrl = rewriteLoopbackForDocker(
      (body.base_url?.trim() || getLocalBaseUrlForBackend(backend)).replace(/\/$/, ""),
    );
    const rawKey = typeof body.api_key === "string" ? body.api_key.trim() : "";
    const apiKey = rawKey === "-" ? null : rawKey || resolveSecret("LOCAL_API_KEY");
    if (!baseUrl) {
      sendJson(res, 400, { ok: false, error: "Base URL is required." });
      return true;
    }
    const headers: Record<string, string> = {};
    if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    try {
      const probe = await fetch(`${baseUrl}/models`, {
        headers,
        signal: AbortSignal.timeout(4000),
      });
      if (!probe.ok) {
        sendJson(res, 200, {
          ok: false,
          base_url: baseUrl,
          error: `Server responded with HTTP ${probe.status} at ${baseUrl}/models`,
        });
        return true;
      }
      const data = await readJsonSafe<{
        data?: Array<{ id?: string; name?: string }>;
        models?: Array<{ id?: string; name?: string }>;
      }>(probe, "local model probe");
      const raw = Array.isArray(data.data)
        ? data.data
        : Array.isArray(data.models)
          ? data.models
          : [];
      const models = raw.map((m) => String(m.id || m.name || "").trim()).filter(Boolean);
      sendJson(res, 200, {
        ok: true,
        backend,
        base_url: baseUrl,
        count: models.length,
        models,
      });
    } catch (err) {
      sendJson(res, 200, {
        ok: false,
        base_url: baseUrl,
        error: `Could not connect to ${baseUrl}/models (${err instanceof Error ? err.message : String(err)})`,
      });
    }
    return true;
  }

  if (req.method === "POST" && pathname === "/api/team-settings/providers/deepseek/test") {
    const body = (await readBody(req)) as {
      base_url?: string;
      api_key?: string;
    };
    const { verifyDeepSeekCredentials } = await import("../../bot/lib/provider-verify.js");
    const rawKey = typeof body.api_key === "string" ? body.api_key.trim() : "";
    const result = await verifyDeepSeekCredentials({
      apiKey: rawKey === "-" ? "" : rawKey,
      baseUrl: body.base_url,
    });
    sendJson(res, 200, result);
    return true;
  }

  if (req.method === "PUT" && pathname === "/api/team-settings/secrets") {
    const body = (await readBody(req)) as Record<string, string | undefined>;
    const secrets = updateTeamSecrets(body);
    clearModelsCache(currentTeamId());
    await notifyIntegrationTeamSecretsUpdated(currentTeamId());
    sendJson(res, 200, secrets);
    return true;
  }

  if (req.method === "GET" && pathname === "/api/team-settings/cursor-login") {
    sendJson(res, 200, getCursorLoginStatus());
    return true;
  }

  if (req.method === "POST" && pathname === "/api/team-settings/cursor-login") {
    const body = (await readBody(req)) as { mode?: string };
    if (body.mode === "import") {
      const result = importExistingCursorCredential();
      sendJson(res, 200, { ...result, ...getCursorLoginStatus() });
      return true;
    }
    const status = await startCursorLogin();
    sendJson(res, status.status === "failed" ? 400 : 200, status);
    return true;
  }

  return false;
}

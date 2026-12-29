import { errorMessage, readJsonSafe } from "./safe-json.js";

/**
 * Shared Composio REST adapter (v3.1 by default).
 *
 * Composio owns OAuth connect/refresh for external toolkits. This module only
 * speaks the vendor REST API; product apps stay responsible for their curated
 * tools, procedures, permissions, workflow steps, and UI.
 *
 * `COMPOSIO_API_URL` overrides the API base (self-hosted/BYOC or tests).
 */
export const COMPOSIO_DEFAULT_API_URL = "https://backend.composio.dev/api/v3.1";
const COMPOSIO_TIMEOUT_MS = 20_000;

export class ComposioApiError extends Error {
  status: number;
  code?: string;
  requestId?: string;

  constructor(
    message: string,
    status = 0,
    meta: { code?: string; requestId?: string } = {},
  ) {
    super(message);
    this.name = "ComposioApiError";
    this.status = status;
    this.code = meta.code;
    this.requestId = meta.requestId;
  }
}

export function composioApiBaseUrl(): string {
  const configured = process.env.COMPOSIO_API_URL?.trim();
  return (configured || COMPOSIO_DEFAULT_API_URL).replace(/\/+$/, "");
}

/** Stable per-team Composio user id so connected accounts cannot cross teams. */
export function composioTeamUserId(teamId: string): string {
  return `teams:${String(teamId || "").trim()}`;
}

export type ComposioAuthConfig = {
  id: string;
  toolkitSlug: string;
  authScheme: string | null;
  isComposioManaged: boolean;
  status: string | null;
};

export type ComposioConnectedAccount = {
  id: string;
  toolkitSlug: string | null;
  userId: string | null;
  status: string;
  alias: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type ComposioConnectLink = {
  redirectUrl: string;
  connectedAccountId: string | null;
  expiresAt: string | null;
};

export type ComposioToolResult = {
  data: unknown;
  logId: string | null;
};

export type ComposioPermissionProbe = {
  ok: boolean;
  missing: string[];
};

type ComposioRequestOptions = {
  apiKey: string;
  method?: "GET" | "POST" | "DELETE";
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  timeoutMs?: number;
};

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function asString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function assertHttpUrl(value: string, label: string): string {
  try {
    const parsed = new URL(value);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    // fall through
  }
  throw new ComposioApiError(`${label} was not a valid URL.`);
}

async function composioRequest<T>(
  path: string,
  options: ComposioRequestOptions,
): Promise<T> {
  const apiKey = options.apiKey.trim();
  if (!apiKey) {
    throw new ComposioApiError("Composio API key is not configured.", 401);
  }
  const url = new URL(`${composioApiBaseUrl()}${path.startsWith("/") ? path : `/${path}`}`);
  for (const [key, raw] of Object.entries(options.query || {})) {
    if (raw === undefined || raw === "") continue;
    url.searchParams.set(key, String(raw));
  }
  const headers: Record<string, string> = {
    accept: "application/json",
    "x-api-key": apiKey,
  };
  let body: string | undefined;
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  let res: Response;
  try {
    res = await fetch(url.toString(), {
      method: options.method ?? (body === undefined ? "GET" : "POST"),
      headers,
      body,
      signal: AbortSignal.timeout(options.timeoutMs ?? COMPOSIO_TIMEOUT_MS),
    });
  } catch (err) {
    throw new ComposioApiError(`Could not reach Composio: ${errorMessage(err)}`, 0);
  }
  const payload = await readJsonSafe<JsonRecord>(res, "Composio");
  if (!res.ok) {
    const errorObj = asRecord(payload.error);
    const message =
      asString(errorObj?.message) ??
      asString(payload.message) ??
      asString(payload.error) ??
      `HTTP ${res.status}`;
    throw new ComposioApiError(`Composio: ${message}`, res.status, {
      code: asString(errorObj?.slug) ?? asString(payload.code) ?? undefined,
      requestId: asString(errorObj?.request_id) ?? asString(payload.request_id) ?? undefined,
    });
  }
  return payload as T;
}

/**
 * Probe the write permissions Teams needs from a scoped Composio Project API
 * key. Uses intentionally nonexistent IDs/tool slugs so a key with write
 * access gets a harmless 404/400 instead of mutating anything, while a
 * read-only key gets a 403 naming the missing permission area.
 */
export async function probeComposioPermissions(input: {
  apiKey: string;
}): Promise<ComposioPermissionProbe> {
  const probes: Array<{
    label: string;
    method: "POST" | "DELETE";
    path: string;
    body?: unknown;
  }> = [
    {
      label: "Connected accounts write",
      method: "DELETE",
      path: "/connected_accounts/ca_teams_permission_probe_0000",
    },
    {
      label: "Auth configs write",
      method: "DELETE",
      path: "/auth_configs/ac_teams_permission_probe_0000",
    },
    {
      label: "Tool execution (Legacy) write",
      method: "POST",
      path: "/tools/execute/TEAMS_PERMISSION_PROBE_NONEXISTENT",
      body: { arguments: {} },
    },
  ];
  const results = await Promise.all(
    probes.map(async (probe) => {
      try {
        await composioRequest<JsonRecord>(probe.path, {
          apiKey: input.apiKey,
          method: probe.method,
          body: probe.body,
        });
        return null;
      } catch (err) {
        if (err instanceof ComposioApiError && err.status === 403) {
          return probe.label;
        }
        // A 404/400 (or any non-permission response) proves the permission
        // check passed; surface unexpected auth/server failures instead.
        if (err instanceof ComposioApiError && err.status >= 500) {
          throw err;
        }
        return null;
      }
    }),
  );
  const missing = results.filter((label): label is string => Boolean(label));
  return { ok: missing.length === 0, missing };
}

export async function listComposioAuthConfigs(input: {
  apiKey: string;
  toolkitSlug?: string;
  limit?: number;
}): Promise<ComposioAuthConfig[]> {
  const response = await composioRequest<{ items?: unknown[] }>("/auth_configs", {
    apiKey: input.apiKey,
    query: {
      toolkit_slug: input.toolkitSlug,
      limit: input.limit ?? 50,
    },
  });
  const items = Array.isArray(response.items) ? response.items : [];
  const configs: ComposioAuthConfig[] = [];
  for (const raw of items) {
    const item = asRecord(raw) ?? {};
    const toolkit = asRecord(item.toolkit) ?? {};
    const id = asString(item.id);
    if (!id) continue;
    configs.push({
      id,
      toolkitSlug: asString(toolkit.slug) ?? asString(item.toolkit_slug) ?? "",
      authScheme: asString(item.auth_scheme) ?? asString(item.authScheme),
      isComposioManaged: item.is_composio_managed === true,
      status: asString(item.status),
    });
  }
  return configs;
}

export async function createComposioManagedAuthConfig(input: {
  apiKey: string;
  toolkitSlug: string;
}): Promise<ComposioAuthConfig> {
  const response = await composioRequest<JsonRecord>("/auth_configs", {
    method: "POST",
    apiKey: input.apiKey,
    body: {
      toolkit: { slug: input.toolkitSlug },
      auth_config: { type: "use_composio_managed_auth" },
    },
  });
  const config = asRecord(response.auth_config) ?? asRecord(response) ?? {};
  const id = asString(config.id);
  if (!id) {
    throw new ComposioApiError("Composio did not return an auth config id.");
  }
  return {
    id,
    toolkitSlug: input.toolkitSlug,
    authScheme: asString(config.auth_scheme) ?? asString(config.authScheme),
    isComposioManaged: config.is_composio_managed !== false,
    status: asString(config.status),
  };
}

/** Pick a usable auth config for the toolkit, creating a managed one on first use. */
export async function ensureComposioAuthConfig(input: {
  apiKey: string;
  toolkitSlug: string;
}): Promise<ComposioAuthConfig> {
  const configs = await listComposioAuthConfigs({
    apiKey: input.apiKey,
    toolkitSlug: input.toolkitSlug,
  });
  const enabled = configs.filter(
    (config) => !config.status || config.status.toUpperCase() !== "DISABLED",
  );
  const existing =
    enabled.find((config) => config.isComposioManaged) ?? enabled[0] ?? null;
  if (existing) return existing;
  return createComposioManagedAuthConfig(input);
}

export async function listComposioConnectedAccounts(input: {
  apiKey: string;
  toolkitSlug: string;
  userId: string;
  limit?: number;
}): Promise<ComposioConnectedAccount[]> {
  const response = await composioRequest<{ items?: unknown[] }>("/connected_accounts", {
    apiKey: input.apiKey,
    query: {
      toolkit_slugs: input.toolkitSlug,
      user_ids: input.userId,
      limit: input.limit ?? 100,
    },
  });
  const items = Array.isArray(response.items) ? response.items : [];
  const accounts: ComposioConnectedAccount[] = [];
  for (const raw of items) {
    const item = asRecord(raw) ?? {};
    const toolkit = asRecord(item.toolkit) ?? {};
    const id = asString(item.id);
    if (!id) continue;
    accounts.push({
      id,
      toolkitSlug: asString(toolkit.slug) ?? asString(item.toolkit_slug),
      userId: asString(item.user_id) ?? asString(item.userId),
      status: (asString(item.status) ?? "UNKNOWN").toUpperCase(),
      alias: asString(item.alias),
      createdAt: asString(item.created_at) ?? asString(item.createdAt),
      updatedAt: asString(item.updated_at) ?? asString(item.updatedAt),
    });
  }
  return accounts;
}

export async function createComposioConnectLink(input: {
  apiKey: string;
  authConfigId: string;
  userId: string;
  callbackUrl?: string;
}): Promise<ComposioConnectLink> {
  const body: Record<string, unknown> = {
    auth_config_id: input.authConfigId,
    user_id: input.userId,
  };
  if (input.callbackUrl) body.callback_url = input.callbackUrl;
  const response = await composioRequest<JsonRecord>("/connected_accounts/link", {
    method: "POST",
    apiKey: input.apiKey,
    body,
  });
  const rawUrl = asString(response.redirect_url) ?? asString(response.redirectUrl);
  if (!rawUrl) {
    throw new ComposioApiError("Composio did not return a connect URL.");
  }
  return {
    redirectUrl: assertHttpUrl(rawUrl, "Composio connect URL"),
    connectedAccountId:
      asString(response.connected_account_id) ?? asString(response.connectedAccountId),
    expiresAt: asString(response.expires_at) ?? asString(response.expiresAt),
  };
}

/** Delete a connected account (and, by default, revoke its upstream credentials). */
export async function deleteComposioConnectedAccount(input: {
  apiKey: string;
  connectedAccountId: string;
  revoke?: boolean;
}): Promise<boolean> {
  try {
    await composioRequest<JsonRecord>(
      `/connected_accounts/${encodeURIComponent(input.connectedAccountId)}`,
      {
        method: "DELETE",
        apiKey: input.apiKey,
        query: { revoke_on_delete: input.revoke !== false ? true : undefined },
      },
    );
    return true;
  } catch (err) {
    if (err instanceof ComposioApiError && err.status === 404) return false;
    throw err;
  }
}

export async function executeComposioTool(input: {
  apiKey: string;
  toolSlug: string;
  connectedAccountId: string;
  arguments?: Record<string, unknown>;
}): Promise<ComposioToolResult> {
  const payload = await composioRequest<JsonRecord>(
    `/tools/execute/${encodeURIComponent(input.toolSlug)}`,
    {
      method: "POST",
      apiKey: input.apiKey,
      body: {
        connected_account_id: input.connectedAccountId,
        arguments: input.arguments ?? {},
      },
    },
  );
  if (payload.successful === false) {
    throw new ComposioApiError(
      asString(payload.error) ?? `Composio tool ${input.toolSlug} failed.`,
      422,
      { requestId: asString(payload.log_id) ?? asString(payload.logId) ?? undefined },
    );
  }
  const nested = asRecord(payload.data);
  if (nested && nested.successful === false) {
    throw new ComposioApiError(
      asString(nested.error) ?? `Composio tool ${input.toolSlug} failed.`,
      422,
    );
  }
  return {
    data: payload.data ?? null,
    logId: asString(payload.log_id) ?? asString(payload.logId),
  };
}

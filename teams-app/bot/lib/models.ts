import { Cursor } from "@cursor/sdk";
import { resolveApiKeySync } from "@grok/agent-sdk";
import {
  getLocalBaseUrlForBackend,
  isSplashModelId,
  KNOWN_SPLASH_MODEL_IDS,
  type LocalBackend,
} from "./local-backends.js";
import { currentTeamId } from "./paths.js";
import { readJsonSafe } from "./safe-json.js";
import { getProviderBaseUrl, readTeam, resolveSecret } from "./team-settings.js";
import {
  getProviderDefinition,
  normalizeProvider,
  type ModelProvider,
} from "./providers.js";

export type { ModelProvider };
export { normalizeProvider };

export type ModelOption = {
  id: string;
  label: string;
  description?: string;
  provider: ModelProvider;
  local_backend?: LocalBackend;
};

/** Fallback when Cursor auth/catalog is unavailable. */
export const CURSOR_FALLBACK_MODELS: ModelOption[] = [
  { id: "auto", label: "Auto", provider: "cursor" },
  { id: "composer-2.5", label: "Composer 2.5", provider: "cursor" },
  { id: "composer-2", label: "Composer 2", provider: "cursor" },
  { id: "grok-4.7", label: "Grok 4.7", provider: "cursor" },
  { id: "grok-4.6", label: "Grok 4.6", provider: "cursor" },
  { id: "claude-opus-4-6", label: "Claude Opus 4.6", provider: "cursor" },
  { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6", provider: "cursor" },
  { id: "claude-haiku-4-5", label: "Claude Haiku 4.5", provider: "cursor" },
  { id: "gpt-5.4", label: "GPT-5.4", provider: "cursor" },
  { id: "gpt-5.2", label: "GPT-5.2", provider: "cursor" },
  { id: "gemini-3-flash", label: "Gemini 3 Flash", provider: "cursor" },
];

export const OPENAI_MODELS: ModelOption[] = [
  { id: "gpt-4.1", label: "GPT-4.1", provider: "openai" },
  { id: "gpt-4.1-mini", label: "GPT-4.1 Mini", provider: "openai" },
  { id: "gpt-4.1-nano", label: "GPT-4.1 Nano", provider: "openai" },
  { id: "gpt-4o", label: "GPT-4o", provider: "openai" },
  { id: "gpt-4o-mini", label: "GPT-4o Mini", provider: "openai" },
  { id: "o3", label: "o3", provider: "openai" },
  { id: "o3-mini", label: "o3 Mini", provider: "openai" },
  { id: "o4-mini", label: "o4 Mini", provider: "openai" },
];

export const ANTHROPIC_MODELS: ModelOption[] = [
  { id: "claude-opus-4-5", label: "Claude Opus 4.5", provider: "anthropic" },
  { id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5", provider: "anthropic" },
  { id: "claude-haiku-4-5", label: "Claude Haiku 4.5", provider: "anthropic" },
  { id: "claude-opus-4-1", label: "Claude Opus 4.1", provider: "anthropic" },
  { id: "claude-sonnet-4-0", label: "Claude Sonnet 4", provider: "anthropic" },
  { id: "claude-3-5-haiku-latest", label: "Claude 3.5 Haiku", provider: "anthropic" },
];

export const DEEPSEEK_MODELS: ModelOption[] = [
  { id: "deepseek-flash", label: "DeepSeek Flash", provider: "deepseek" },
  { id: "deepseek-v4-pro", label: "DeepSeek V4 Pro", provider: "deepseek" },
];

const SPLASH_MODEL_LABELS: Record<string, string> = {
  "incoai/Qwen3.6-35B-A3B-Splash": "incoai/Qwen3.6-35B-A3B-Splash",
  "incoai/Qwen3.8-27B-Splash": "incoai/Qwen3.8-27B-Splash",
};

export const LOCAL_SPLASH_STATIC_MODELS: ModelOption[] = KNOWN_SPLASH_MODEL_IDS.map((id) => ({
  id,
  label: SPLASH_MODEL_LABELS[id] || id,
  provider: "local" as const,
  local_backend: "splash" as const,
}));

function isSplashModelOption(model: ModelOption): boolean {
  return model.local_backend === "splash" || isSplashModelId(model.id);
}

function sortLocalModelOptions(a: ModelOption, b: ModelOption): number {
  const aSplash = isSplashModelOption(a);
  const bSplash = isSplashModelOption(b);
  if (aSplash !== bSplash) return aSplash ? -1 : 1;
  return a.label.localeCompare(b.label);
}

function requireCursorApiKey(): string | null {
  const fromTeam = resolveSecret("CURSOR_API_KEY");
  if (fromTeam) return fromTeam;
  const resolved = resolveApiKeySync({});
  if (resolved?.apiKey) return resolved.apiKey;
  return null;
}

function normalizeCursorModel(item: {
  id: string;
  displayName: string;
  description?: string;
  aliases?: string[];
}): ModelOption {
  const aliases = item.aliases ?? [];
  const id = aliases.includes("auto") || item.id === "default" ? "auto" : item.id;
  return {
    id,
    label: item.displayName || id,
    description: item.description,
    provider: "cursor",
  };
}

async function listCursorModels(): Promise<{ models: ModelOption[]; source: "cursor" | "fallback" }> {
  const apiKey = requireCursorApiKey();
  if (!apiKey) {
    return { models: CURSOR_FALLBACK_MODELS, source: "fallback" };
  }

  try {
    const listed = await Cursor.models.list({ apiKey });
    const models = listed.map(normalizeCursorModel);
    if (!models.some((m) => m.id === "auto")) {
      models.unshift({ id: "auto", label: "Auto", provider: "cursor" });
    }
    return { models, source: "cursor" };
  } catch (err) {
    console.warn(
      `[models] cursor model list failed; using fallback models: ${err instanceof Error ? err.message : String(err)}`,
    );
    return { models: CURSOR_FALLBACK_MODELS, source: "fallback" };
  }
}

async function fetchModelsAtBaseUrl(
  baseUrl: string,
  backend: LocalBackend,
): Promise<ModelOption[]> {
  const apiKey = resolveSecret("LOCAL_API_KEY");
  const headers: Record<string, string> = {};
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;

  const res = await fetch(`${baseUrl}/models`, {
    headers,
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) return [];

  const data = await readJsonSafe<{
    data?: Array<{ id?: string; name?: string }>;
    models?: Array<{ id?: string; name?: string }>;
  }>(res, "local backend /models");
  const raw = Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [];
  return raw
    .map((m) => String(m.id || m.name || "").trim())
    .filter(Boolean)
    .map((id) => ({
      id,
      label: id,
      provider: "local" as const,
      local_backend: backend,
    }));
}

async function listLocalModels(): Promise<{ models: ModelOption[]; source: "local" | "fallback" | "unavailable" }> {
  const backends: LocalBackend[] = ["lmstudio", "splash"];
  const merged: ModelOption[] = [];
  let anyLive = false;

  for (const backend of backends) {
    const baseUrl = getLocalBaseUrlForBackend(backend);
    try {
      const models = await fetchModelsAtBaseUrl(baseUrl, backend);
      if (models.length) anyLive = true;
      merged.push(...models);
    } catch {
      // Server not running for this backend.
    }
  }

  const byId = new Map<string, ModelOption>();
  for (const m of LOCAL_SPLASH_STATIC_MODELS) {
    byId.set(m.id, m);
  }
  for (const m of merged) {
    const existing = byId.get(m.id);
    if (!existing) {
      byId.set(m.id, m);
      continue;
    }
    if (isSplashModelOption(m) && m.local_backend === "splash") {
      byId.set(m.id, { ...existing, ...m, local_backend: "splash" });
    }
  }

  const models = [...byId.values()].sort(sortLocalModelOptions);
  if (anyLive) return { models, source: "local" };
  if (models.length) return { models, source: "fallback" };
  return { models: [], source: "unavailable" };
}

type CachedModelsResult = {
  models: ModelOption[];
  source: string;
  provider: ModelProvider;
  expiresAt: number;
};

const MODELS_CACHE_TTL_MS = 5 * 60 * 1000;
const MODELS_FALLBACK_TTL_MS = 30 * 1000;
const modelsCache = new Map<string, CachedModelsResult>();
const modelsInFlight = new Map<
  string,
  Promise<{ models: ModelOption[]; source: string; provider: ModelProvider }>
>();

export function clearModelsCache(teamId?: string): void {
  if (!teamId) {
    modelsCache.clear();
    return;
  }
  const prefix = `${teamId}:`;
  for (const key of modelsCache.keys()) {
    if (key.startsWith(prefix)) modelsCache.delete(key);
  }
}

export async function listSupportedModels(
  provider: ModelProvider = "cursor",
  opts?: { forceRefresh?: boolean },
): Promise<{
  models: ModelOption[];
  source: string;
  provider: ModelProvider;
}> {
  if (provider === "openai") {
    return { models: OPENAI_MODELS, source: "static", provider };
  }
  if (provider === "anthropic") {
    return { models: ANTHROPIC_MODELS, source: "static", provider };
  }
  if (provider === "deepseek") {
    return { models: DEEPSEEK_MODELS, source: "static", provider };
  }

  const cacheKey = `${currentTeamId()}:${provider}`;
  const now = Date.now();
  if (!opts?.forceRefresh) {
    const cached = modelsCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return { models: cached.models, source: cached.source, provider: cached.provider };
    }
    const pending = modelsInFlight.get(cacheKey);
    if (pending) return pending;
  }

  const promise = (async () => {
    const listed =
      provider === "local" ? await listLocalModels() : await listCursorModels();
    const result = { ...listed, provider };
    const ttl =
      listed.source === "fallback" || listed.source === "unavailable"
        ? MODELS_FALLBACK_TTL_MS
        : MODELS_CACHE_TTL_MS;
    modelsCache.set(cacheKey, { ...result, expiresAt: Date.now() + ttl });
    return result;
  })();

  modelsInFlight.set(cacheKey, promise);
  try {
    return await promise;
  } finally {
    if (modelsInFlight.get(cacheKey) === promise) {
      modelsInFlight.delete(cacheKey);
    }
  }
}

export async function assertSupportedModel(
  modelId: string,
  provider: ModelProvider = "cursor",
): Promise<string> {
  const id = modelId.trim();
  if (!id) throw new Error("model cannot be empty");
  const { models, source } = await listSupportedModels(provider);
  if (provider === "local" && source === "unavailable" && !models.length) {
    if (LOCAL_SPLASH_STATIC_MODELS.some((m) => m.id === id)) return id;
    throw new Error(
      `No local models available at ${getProviderBaseUrl("local")} or ${getLocalBaseUrlForBackend("splash")}. Start a local model server and ensure at least one model is installed.`,
    );
  }
  if (!models.some((m) => m.id === id)) {
    throw new Error(
      `Unsupported ${provider} model "${id}". Choose a model from the supported list.`,
    );
  }
  return id;
}

export function defaultModelForProvider(provider: ModelProvider): string {
  if (provider === "local") {
    return (
      readTeam().settings?.local?.default_model?.trim() ||
      readTeam().settings?.local?.splash?.default_model?.trim() ||
      KNOWN_SPLASH_MODEL_IDS[0]
    );
  }
  return getProviderDefinition(provider)?.defaultModel || "auto";
}

export type CursorModelSelection = {
  id: string;
  params?: Array<{ id: string; value: string }>;
};

/**
 * Build a Cursor SDK model selection.
 *
 * Bare `composer-2.5` / `composer-2` resolve to the Fast (higher-priced) variant
 * unless `fast=false` is set. Accept `composer-2.5-fast` as an explicit Fast pin.
 * See: https://forum.cursor.com/t/sdk-reports-composer-2-5-but-usage-dashboard-bills-composer-2-5-fast/163046
 */
export function cursorModelSelection(modelId: string): CursorModelSelection {
  const raw = String(modelId || "auto").trim() || "auto";
  if (raw === "composer-2.5-fast" || raw === "composer-2-fast") {
    return {
      id: raw.replace(/-fast$/, ""),
      params: [{ id: "fast", value: "true" }],
    };
  }
  if (raw === "composer-2.5" || raw === "composer-2") {
    return {
      id: raw,
      params: [{ id: "fast", value: "false" }],
    };
  }
  return { id: raw };
}
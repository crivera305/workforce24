/**
 * Single source of truth for all supported AI model providers.
 *
 * Add a new provider entry to `PROVIDER_REGISTRY` here and every backend type,
 * schema, team setting, API payload, and UI dropdown picks it up automatically.
 */

export const PROVIDER_REGISTRY = [
  {
    id: "cursor",
    label: "Cursor",
    secret: "CURSOR_API_KEY",
    defaultModel: "auto",
    blurb: "Cursor chat and agent models.",
    hint: "Cursor chat uses CURSOR_API_KEY / agent-sdk login.",
    defaultEnabled: true,
    requiresSecret: true,
  },
  {
    id: "openai",
    label: "OpenAI",
    secret: "OPENAI_API_KEY",
    baseUrlEnv: "OPENAI_BASE_URL",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4.1-mini",
    blurb: "OpenAI chat models.",
    hint: "OpenAI chat uses OPENAI_API_KEY (optional OPENAI_BASE_URL).",
    defaultEnabled: true,
    requiresSecret: true,
  },
  {
    id: "anthropic",
    label: "Anthropic",
    secret: "ANTHROPIC_API_KEY",
    baseUrlEnv: "ANTHROPIC_BASE_URL",
    defaultBaseUrl: "https://api.anthropic.com",
    defaultModel: "claude-sonnet-4-5",
    blurb: "Anthropic Claude models.",
    hint: "Anthropic chat uses ANTHROPIC_API_KEY (optional ANTHROPIC_BASE_URL).",
    defaultEnabled: true,
    requiresSecret: true,
  },
  {
    id: "local",
    label: "Local",
    secret: "LOCAL_API_KEY",
    baseUrlEnv: "LOCAL_BASE_URL",
    defaultBaseUrl: "http://127.0.0.1:11434/v1",
    defaultModel: "",
    blurb: "LM Studio / Ollama plus optional Inco Splash (Qwen3.6 Splash).",
    hint: "Pick a model from the list. Splash models (Inco Qwen) route to the Splash server; other models use LM Studio / Ollama.",
    defaultEnabled: false,
    requiresSecret: false,
  },
] as const;

export type ProviderRegistryEntry = (typeof PROVIDER_REGISTRY)[number];
export type ModelProvider = ProviderRegistryEntry["id"];

export type ProviderCatalogItem = {
  id: ModelProvider;
  label: string;
  secret: string;
  blurb: string;
  hint: string;
  default_model: string;
  default_base_url: string | null;
  requires_secret: boolean;
};

export const PROVIDER_IDS = PROVIDER_REGISTRY.map((p) => p.id) as [
  ModelProvider,
  ...ModelProvider[],
];

export const DEFAULT_PROVIDER_ID: ModelProvider = PROVIDER_REGISTRY[0].id;

export const DEFAULT_ENABLED_PROVIDER_IDS: ModelProvider[] = PROVIDER_REGISTRY.filter(
  (p) => p.defaultEnabled,
).map((p) => p.id);

const PROVIDER_BY_ID = new Map<string, ProviderRegistryEntry>(
  PROVIDER_REGISTRY.map((entry) => [entry.id, entry]),
);

export function isModelProvider(value: unknown): value is ModelProvider {
  return typeof value === "string" && PROVIDER_BY_ID.has(value);
}

export function normalizeProvider(
  value: unknown,
  fallback: ModelProvider = DEFAULT_PROVIDER_ID,
): ModelProvider {
  return isModelProvider(value) ? value : fallback;
}

export function getProviderDefinition(id: unknown): ProviderRegistryEntry | undefined {
  return typeof id === "string" ? PROVIDER_BY_ID.get(id) : undefined;
}

export function getProviderLabel(id: unknown): string {
  return getProviderDefinition(id)?.label ?? String(id || "");
}

export function listProviderRegistry(): ProviderCatalogItem[] {
  return PROVIDER_REGISTRY.map((entry) => ({
    id: entry.id,
    label: entry.label,
    secret: entry.secret,
    blurb: entry.blurb,
    hint: entry.hint,
    default_model: entry.defaultModel,
    default_base_url: "defaultBaseUrl" in entry ? entry.defaultBaseUrl : null,
    requires_secret: entry.requiresSecret,
  }));
}

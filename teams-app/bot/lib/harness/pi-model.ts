import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelRuntime as PiModelRuntime } from "@earendil-works/pi-coding-agent";
import type { ModelProvider } from "../providers.js";
import { getProviderBaseUrl, requireSecret, resolveSecret } from "../team-settings.js";

const PROVIDER_LABELS: Record<ModelProvider, string> = {
  cursor: "Cursor",
  openai: "OpenAI",
  anthropic: "Anthropic",
  deepseek: "DeepSeek",
  opencode: "OpenCode",
  local: "Local",
};

export type PiModelApi = "openai-completions" | "openai-responses" | "anthropic-messages";

export type PiProviderConfig = {
  /** Pi's native provider id (deepseek, openai, anthropic) or "local" for custom endpoints. */
  providerId: ModelProvider;
  modelId: string;
  baseUrl: string;
  /** API used if the model has to be added to models.json (not in Pi's built-in catalog). */
  api: PiModelApi;
  apiKey: string;
  /** True when the provider/model is not a built-in Pi provider+model pair. */
  custom: boolean;
};

function resolveExternalKey(
  provided: string | null | undefined,
  secretName: "OPENAI_API_KEY" | "ANTHROPIC_API_KEY" | "DEEPSEEK_API_KEY",
): string {
  const fromInput = typeof provided === "string" ? provided.trim() : "";
  if (fromInput) return fromInput;
  return requireSecret(secretName);
}

/**
 * Resolve the Pi provider/model target and credential for a team provider.
 *
 * Pi ships native providers (including DeepSeek, OpenAI, and Anthropic) with
 * their model catalogs, so we target those provider ids directly and pass the
 * team's API key via `ModelRuntime.setRuntimeApiKey()`. Only endpoints Pi does
 * not ship (the team's local server) or models missing from its catalog need a
 * `models.json` entry.
 */
export function buildPiProviderConfig(input: {
  provider: ModelProvider;
  model: string;
  baseUrl?: string;
  apiKey?: string | null;
}): PiProviderConfig {
  const { provider } = input;
  if (provider === "cursor") {
    throw new Error("Cursor runs on its native Cursor Agent harness and cannot use the Pi harness.");
  }
  let modelId = String(input.model || "").trim();
  if (!modelId) {
    throw new Error(`A model id is required to run the Pi harness on provider "${provider}".`);
  }

  const rawBaseUrl = (input.baseUrl || getProviderBaseUrl(provider)).trim().replace(/\/+$/, "");
  if (!rawBaseUrl) {
    throw new Error(`Base URL is not configured for provider "${provider}".`);
  }

  let api: PiModelApi = "openai-completions";
  let baseUrl = rawBaseUrl;
  let apiKey: string;

  if (provider === "anthropic") {
    api = "anthropic-messages";
    // Pi's Anthropic client appends `/v1/messages`; accept team configs that include `/v1`.
    baseUrl = rawBaseUrl.replace(/\/v1$/, "");
    apiKey = resolveExternalKey(input.apiKey, "ANTHROPIC_API_KEY");
  } else if (provider === "openai") {
    // Pi's built-in OpenAI catalog uses the Responses API.
    api = "openai-responses";
    apiKey = resolveExternalKey(input.apiKey, "OPENAI_API_KEY");
  } else if (provider === "deepseek") {
    apiKey = resolveExternalKey(input.apiKey, "DEEPSEEK_API_KEY");
  } else if (provider === "opencode") {
    // OpenCode's gateway is OpenAI-compatible; model ids carry an `opencode/`
    // prefix for the CLI but the inference API expects the bare model name.
    api = "openai-completions";
    modelId = modelId.replace(/^opencode\//, "");
    const provided = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
    apiKey = provided || resolveSecret("OPENCODE_API_KEY") || "public";
  } else {
    const provided = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
    apiKey = provided || resolveSecret("LOCAL_API_KEY") || "ollama";
  }

  return {
    // Built-in Pi providers keep their catalog/model metadata; local and
    // OpenCode are custom OpenAI-compatible endpoints.
    providerId: provider,
    modelId,
    baseUrl,
    api,
    apiKey,
    custom: provider === "local" || provider === "opencode",
  };
}

function fallbackModelEntry(config: PiProviderConfig): Record<string, unknown> {
  return {
    type: "chat",
    id: config.modelId,
    name: config.modelId,
    api: config.api,
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128_000,
    maxTokens: 8192,
  };
}

/** Build the `models.json` content Pi reads for endpoint overrides and custom models. */
export function buildPiModelsConfig(
  config: PiProviderConfig,
  options?: { addModel?: boolean },
): { providers: Record<string, unknown> } {
  if (config.providerId === "local" || config.providerId === "opencode") {
    return {
      providers: {
        [config.providerId]: {
          name: PROVIDER_LABELS[config.providerId],
          baseUrl: config.baseUrl,
          api: config.api,
          models: [fallbackModelEntry(config)],
        },
      },
    };
  }
  const entry: Record<string, unknown> = { baseUrl: config.baseUrl };
  if (options?.addModel) {
    entry.models = [fallbackModelEntry(config)];
  }
  return { providers: { [config.providerId]: entry } };
}

function writePiModelsConfig(
  modelsPath: string,
  config: PiProviderConfig,
  options?: { addModel?: boolean },
): void {
  writeFileSync(
    modelsPath,
    `${JSON.stringify(buildPiModelsConfig(config, options), null, 2)}\n`,
    "utf8",
  );
}

export type ResolvedPiModel = {
  sdk: typeof import("@earendil-works/pi-coding-agent");
  config: PiProviderConfig;
  agentDir: string;
  modelRuntime: PiModelRuntime;
  model: NonNullable<ReturnType<PiModelRuntime["getModel"]>>;
  cleanup: () => void;
};

type PiModelSdk = ResolvedPiModel["sdk"];

async function loadPiModelRuntime(
  sdk: PiModelSdk,
  authPath: string,
  modelsPath: string,
  config: PiProviderConfig,
): Promise<{
  modelRuntime: PiModelRuntime;
  model: ReturnType<PiModelRuntime["getModel"]>;
}> {
  const modelRuntime = await sdk.ModelRuntime.create({
    authPath,
    modelsPath,
    refreshOnCreate: false,
    allowModelNetwork: false,
  });
  await modelRuntime.setRuntimeApiKey(config.providerId, config.apiKey);
  return { modelRuntime, model: modelRuntime.getModel(config.providerId, config.modelId) };
}

/**
 * Create the per-run Pi agent directory, model runtime, and resolved model.
 * Call `cleanup()` when the run finishes.
 */
export async function resolvePiModel(input: {
  provider: ModelProvider;
  model: string;
  baseUrl?: string;
  apiKey?: string | null;
}): Promise<ResolvedPiModel> {
  const config = buildPiProviderConfig(input);
  const sdk = await import("@earendil-works/pi-coding-agent");
  const agentDir = mkdtempSync(join(tmpdir(), "teams-pi-agent-"));
  const cleanup = () => {
    try {
      rmSync(agentDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  };

  try {
    const authPath = join(agentDir, "auth.json");
    const modelsPath = join(agentDir, "models.json");
    writePiModelsConfig(modelsPath, config);
    let loaded = await loadPiModelRuntime(sdk, authPath, modelsPath, config);
    if (!loaded.model) {
      // Model is not in Pi's built-in catalog (e.g. deepseek-chat): add it via models.json.
      writePiModelsConfig(modelsPath, config, { addModel: true });
      loaded = await loadPiModelRuntime(sdk, authPath, modelsPath, config);
    }
    if (!loaded.model) {
      throw new Error(
        `Pi harness could not resolve model "${config.modelId}" for provider "${config.providerId}".`,
      );
    }
    return {
      sdk,
      config,
      agentDir,
      modelRuntime: loaded.modelRuntime,
      model: loaded.model,
      cleanup,
    };
  } catch (err) {
    cleanup();
    throw err;
  }
}

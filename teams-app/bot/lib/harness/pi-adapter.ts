import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type {
  createAgentSession as CreateAgentSession,
  ModelRuntime as PiModelRuntime,
} from "@earendil-works/pi-coding-agent";
import { buildAiAnalytics } from "../ai-analytics.js";
import { getProviderBaseUrl, requireSecret, resolveSecret } from "../team-settings.js";
import type { ModelProvider } from "../providers.js";
import { checkBashCommand, checkToolPathAccess } from "./sandbox.js";
import type {
  HarnessAdapter,
  HarnessRunArgs,
  HarnessRunResult,
  HarnessToolCall,
} from "./types.js";

type CreateAgentSessionOptions = NonNullable<Parameters<typeof CreateAgentSession>[0]>;
type PiCustomTool = NonNullable<CreateAgentSessionOptions["customTools"]>[number];

const PI_BUILTIN_TOOLS = ["read", "write", "edit", "bash", "grep", "find", "ls"] as const;

const PROVIDER_LABELS: Record<ModelProvider, string> = {
  cursor: "Cursor",
  openai: "OpenAI",
  anthropic: "Anthropic",
  deepseek: "DeepSeek",
  local: "Local",
};

type PiModelApi = "openai-completions" | "openai-responses" | "anthropic-messages";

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
  const modelId = String(input.model || "").trim();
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
  } else {
    const provided = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
    apiKey = provided || resolveSecret("LOCAL_API_KEY") || "ollama";
  }

  return {
    // Built-in Pi providers keep their catalog/model metadata; local is a custom endpoint.
    providerId: provider,
    modelId,
    baseUrl,
    api,
    apiKey,
    custom: provider === "local",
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
  if (config.providerId === "local") {
    return {
      providers: {
        local: {
          name: PROVIDER_LABELS.local,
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

async function createPiModelRuntime(
  sdk: { ModelRuntime: typeof PiModelRuntime },
  args: { authPath: string; modelsPath: string },
): Promise<PiModelRuntime> {
  return sdk.ModelRuntime.create({
    authPath: args.authPath,
    modelsPath: args.modelsPath,
    refreshOnCreate: false,
    allowModelNetwork: false,
  });
}

function truncateValue(value: unknown, max = 4000): unknown {
  if (value === undefined || value === null) return value;
  if (typeof value === "string") {
    return value.length > max ? `${value.slice(0, max)}…` : value;
  }
  try {
    const json = JSON.stringify(value);
    if (typeof json !== "string") return value;
    return json.length > max ? `${json.slice(0, max)}…` : value;
  } catch {
    return String(value);
  }
}

function extractToolResultText(result: unknown): string {
  if (!result || typeof result !== "object") return "";
  const content = (result as { content?: unknown }).content;
  if (Array.isArray(content)) {
    const parts = content
      .map((block) => {
        if (!block || typeof block !== "object") return "";
        const text = (block as { text?: unknown }).text;
        return typeof text === "string" ? text : "";
      })
      .filter(Boolean);
    if (parts.length) return parts.join("\n");
  }
  if (typeof (result as { text?: unknown }).text === "string") {
    return (result as { text: string }).text;
  }
  return "";
}

function buildPiPrompt(args: HarnessRunArgs): string {
  const history = args.history
    .filter((message) => String(message.content || "").trim())
    .slice(-20);
  if (!history.length) return args.userMessage;
  const transcript = history
    .map((message) => `${message.role === "user" ? "User" : args.memberName}: ${message.content.trim()}`)
    .join("\n\n");
  return `## Recent conversation\n${transcript}\n\n## Current user message\n${args.userMessage}`;
}

function buildPiCustomTools(tools: HarnessRunArgs["tools"]): PiCustomTool[] {
  const reserved = new Set<string>(PI_BUILTIN_TOOLS);
  return tools
    .filter((tool) => tool?.name && !reserved.has(tool.name))
    .map((tool) => ({
      name: tool.name,
      label: tool.name,
      description: tool.description,
      parameters: (
        tool.parameters && typeof tool.parameters === "object"
          ? tool.parameters
          : { type: "object", properties: {} }
      ) as PiCustomTool["parameters"],
      execute: async (_toolCallId: string, params: unknown) => {
        const input =
          params && typeof params === "object" && !Array.isArray(params)
            ? (params as Record<string, unknown>)
            : {};
        try {
          const output = await tool.execute(input);
          const text =
            typeof output === "string" ? output : JSON.stringify(output ?? null);
          return {
            content: [{ type: "text" as const, text: String(text).slice(0, 20_000) || "{}" }],
            details: {},
          };
        } catch (err) {
          return {
            isError: true,
            content: [
              {
                type: "text" as const,
                text: JSON.stringify({
                  ok: false,
                  error: err instanceof Error ? err.message : String(err),
                }),
              },
            ],
            details: {},
          };
        }
      },
    }));
}

function buildPiExtension(workspaceDir: string) {
  return (pi: {
    on: (
      event: "tool_call",
      handler: (event: { toolName?: string; input?: Record<string, unknown> }) =>
        | { block: boolean; reason: string }
        | undefined,
    ) => () => void;
  }) => {
    pi.on("tool_call", (event) => {
      const toolName = String(event?.toolName || "");
      const input = event?.input;
      const pathDecision = checkToolPathAccess(workspaceDir, toolName, input);
      if (pathDecision?.block) return pathDecision;
      if (toolName === "bash") {
        const bashDecision = checkBashCommand(workspaceDir, input?.command);
        if (bashDecision?.block) return bashDecision;
      }
      return undefined;
    });
  };
}

async function run(args: HarnessRunArgs): Promise<HarnessRunResult> {
  const started = Date.now();
  const workspaceDir = resolve(args.workspaceDir);
  const config = buildPiProviderConfig({
    provider: args.provider,
    model: args.model,
    baseUrl: args.connection?.baseUrl,
    apiKey: args.connection?.apiKey,
  });

  const sdk = await import("@earendil-works/pi-coding-agent");
  const agentDir = mkdtempSync(join(tmpdir(), "teams-pi-agent-"));
  let session: {
    dispose: () => void;
    subscribe: (listener: (event: unknown) => void) => () => void;
    prompt: (text: string, options?: { expandPromptTemplates?: boolean }) => Promise<unknown>;
    abort?: () => Promise<void>;
  } | null = null;
  let unsubscribe: (() => void) | null = null;
  let timeoutHandle: NodeJS.Timeout | undefined;

  try {
    const authPath = join(agentDir, "auth.json");
    const modelsPath = join(agentDir, "models.json");
    writePiModelsConfig(modelsPath, config);

    let modelRuntime = await createPiModelRuntime(sdk, { authPath, modelsPath });
    await modelRuntime.setRuntimeApiKey(config.providerId, config.apiKey);
    let model = modelRuntime.getModel(config.providerId, config.modelId);
    if (!model) {
      // Model is not in Pi's built-in catalog (e.g. deepseek-chat): add it via models.json.
      writePiModelsConfig(modelsPath, config, { addModel: true });
      modelRuntime = await createPiModelRuntime(sdk, { authPath, modelsPath });
      await modelRuntime.setRuntimeApiKey(config.providerId, config.apiKey);
      model = modelRuntime.getModel(config.providerId, config.modelId);
    }
    if (!model) {
      throw new Error(
        `Pi harness could not resolve model "${config.modelId}" for provider "${args.provider}".`,
      );
    }

    const customTools = buildPiCustomTools(args.tools || []);
    const loaderOptions = {
      cwd: workspaceDir,
      agentDir,
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
      appendSystemPrompt: [args.systemPrompt],
      extensionFactories: [buildPiExtension(workspaceDir)],
    } as unknown as ConstructorParameters<typeof sdk.DefaultResourceLoader>[0];
    const resourceLoader = new sdk.DefaultResourceLoader(loaderOptions);
    await resourceLoader.reload();

    const created = await sdk.createAgentSession({
      cwd: workspaceDir,
      agentDir,
      model,
      thinkingLevel: "off",
      modelRuntime,
      resourceLoader,
      sessionManager: sdk.SessionManager.inMemory(workspaceDir),
      settingsManager: sdk.SettingsManager.inMemory({
        compaction: { enabled: false },
        retry: { enabled: true, maxRetries: 1 },
      }),
      tools: [...PI_BUILTIN_TOOLS, ...customTools.map((tool) => tool.name)],
      customTools,
    });
    session = created.session;

    const toolCalls: HarnessToolCall[] = [];
    const byId = new Map<string, HarnessToolCall>();

    unsubscribe = session.subscribe((rawEvent: unknown) => {
      const event = rawEvent as {
        type?: string;
        toolCallId?: string;
        toolName?: string;
        args?: unknown;
        result?: unknown;
        isError?: boolean;
      };
      if (event.type === "tool_execution_start") {
        const id = String(event.toolCallId || "");
        const call: HarnessToolCall = {
          id,
          name: String(event.toolName || "tool"),
          ok: true,
          status: "running",
          input: truncateValue(event.args),
        };
        if (id) byId.set(id, call);
        toolCalls.push(call);
        args.onEvent?.({ type: "tool_call", tool_call: { ...call } });
        return;
      }
      if (event.type === "tool_execution_end") {
        const id = String(event.toolCallId || "");
        const existing = id ? byId.get(id) : undefined;
        const call: HarnessToolCall = {
          id,
          name: String(event.toolName || existing?.name || "tool"),
          ok: !event.isError,
          status: event.isError ? "error" : "completed",
          input: existing?.input ?? truncateValue(event.args),
          output: truncateValue(extractToolResultText(event.result) || event.result),
        };
        if (existing) Object.assign(existing, call);
        else {
          if (id) byId.set(id, call);
          toolCalls.push(call);
        }
        args.onEvent?.({ type: "tool_call", tool_call: { ...call } });
      }
    });

    const timeoutMs = Math.max(5_000, Number(args.timeoutMs) || 120_000);
    let timedOut = false;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => {
        timedOut = true;
        void session?.abort?.().catch(() => {});
        reject(new Error(`Pi harness timed out after ${Math.round(timeoutMs / 1000)}s.`));
      }, timeoutMs);
    });

    try {
      await Promise.race([
        session.prompt(buildPiPrompt(args), { expandPromptTemplates: false }),
        timeoutPromise,
      ]);
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
    if (timedOut) {
      throw new Error(`Pi harness timed out after ${Math.round(timeoutMs / 1000)}s.`);
    }

    const rawSession = session as unknown as {
      messages?: Array<Record<string, unknown>>;
      getLastAssistantText?: () => string | undefined;
      getSessionStats?: () => {
        tokens?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; total?: number };
        cost?: number;
      };
    };
    const messages = Array.isArray(rawSession.messages) ? rawSession.messages : [];
    const lastAssistant = [...messages].reverse().find((message) => message.role === "assistant");
    const stopReason = lastAssistant ? String(lastAssistant.stopReason || "") : "";
    if (stopReason === "error" || stopReason === "aborted") {
      const errorMessage =
        typeof lastAssistant?.errorMessage === "string" && lastAssistant.errorMessage.trim()
          ? lastAssistant.errorMessage.trim()
          : `Pi harness turn ended with status "${stopReason}".`;
      throw new Error(errorMessage);
    }

    const reply = String(rawSession.getLastAssistantText?.() || "").trim() || "I could not produce a reply.";
    const stats = rawSession.getSessionStats?.();
    const tokens = stats?.tokens || {};
    const providerCostUsd =
      args.provider === "local"
        ? 0
        : typeof stats?.cost === "number" && stats.cost > 0
          ? stats.cost
          : null;

    const analytics = buildAiAnalytics({
      provider: args.provider,
      model: config.modelId,
      usage: {
        input_tokens: tokens.input || 0,
        output_tokens: tokens.output || 0,
        cache_read_tokens: tokens.cacheRead || 0,
        cache_write_tokens: tokens.cacheWrite || 0,
        total_tokens: tokens.total || 0,
      },
      providerCostUsd,
      duration_ms: Date.now() - started,
    });

    const finalToolCalls = toolCalls.map((call) =>
      call.status === "running"
        ? { ...call, ok: false, status: "error" as const, output: call.output ?? "Tool did not finish." }
        : call,
    );

    return {
      reply,
      agentId: `${args.provider}:${config.modelId}`,
      toolCalls: finalToolCalls,
      analytics,
      harness: "pi",
    };
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    try {
      unsubscribe?.();
    } catch {
      // ignore
    }
    try {
      session?.dispose();
    } catch {
      // ignore
    }
    try {
      rmSync(agentDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

export const piHarnessAdapter: HarnessAdapter = {
  id: "pi",
  supports(provider: ModelProvider) {
    return provider !== "cursor";
  },
  capabilities: {
    tools: true,
    streaming: true,
    resume: false,
    usage: true,
  },
  run,
};

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type {
  createAgentSession as CreateAgentSession,
  ModelRuntime as PiModelRuntime,
  SessionManager as PiSessionManager,
} from "@earendil-works/pi-coding-agent";
import type { ModelProvider } from "../providers.js";
import { getProviderBaseUrl, requireSecret, resolveSecret } from "../team-settings.js";
import { createConfinedWorkspaceTools } from "./confined-tools.js";
import type { HarnessHistoryMessage } from "./types.js";

export const PI_BUILTIN_TOOLS = ["read", "write", "edit", "bash", "grep", "find", "ls"] as const;

const PROVIDER_LABELS: Record<ModelProvider, string> = {
  cursor: "Cursor",
  openai: "OpenAI",
  anthropic: "Anthropic",
  deepseek: "DeepSeek",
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

export type ResolvedPiModel = {
  sdk: typeof import("@earendil-works/pi-coding-agent");
  config: PiProviderConfig;
  agentDir: string;
  modelRuntime: PiModelRuntime;
  model: NonNullable<ReturnType<PiModelRuntime["getModel"]>>;
  cleanup: () => void;
};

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

    let modelRuntime = await sdk.ModelRuntime.create({
      authPath,
      modelsPath,
      refreshOnCreate: false,
      allowModelNetwork: false,
    });
    await modelRuntime.setRuntimeApiKey(config.providerId, config.apiKey);
    let model = modelRuntime.getModel(config.providerId, config.modelId);
    if (!model) {
      // Model is not in Pi's built-in catalog (e.g. deepseek-chat): add it via models.json.
      writePiModelsConfig(modelsPath, config, { addModel: true });
      modelRuntime = await sdk.ModelRuntime.create({
        authPath,
        modelsPath,
        refreshOnCreate: false,
        allowModelNetwork: false,
      });
      await modelRuntime.setRuntimeApiKey(config.providerId, config.apiKey);
      model = modelRuntime.getModel(config.providerId, config.modelId);
    }
    if (!model) {
      throw new Error(
        `Pi harness could not resolve model "${config.modelId}" for provider "${config.providerId}".`,
      );
    }
    return { sdk, config, agentDir, modelRuntime, model, cleanup };
  } catch (err) {
    cleanup();
    throw err;
  }
}

/** Result a custom Pi tool returns to the session. */
export type PiToolOutcome = {
  /** Model-facing text content (serialized if non-string). */
  text: string;
  terminate?: boolean;
  isError?: boolean;
  details?: unknown;
};

export type PiToolSpec = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (input: Record<string, unknown>) => Promise<PiToolOutcome>;
};

export type PiCompactionOptions = {
  enabled?: boolean;
  reserveTokens?: number;
  keepRecentTokens?: number;
};

export type PiSessionOptions = {
  workspaceDir: string;
  systemPrompt: string;
  /** Include Pi's built-in file/shell tools. Defaults to true. */
  includeWorkspaceTools?: boolean;
  /**
   * Extra read-only directories (assigned skills) the confined file tools may
   * read outside the workspace. Relative to the control plane, not the model.
   */
  readOnlyPaths?: string[];
  tools?: PiToolSpec[];
  /** Extra extension factories (e.g. the workspace sandbox). */
  extensionFactories?: unknown[];
  /** Additional extension files loaded through Pi's extension loader. */
  extensionPaths?: string[];
  /** Additional skill roots / `SKILL.md` paths loaded through Pi's skill loader. */
  skillPaths?: string[];
  /** Persist the Pi session to this JSONL file. Omit for an in-memory session. */
  sessionFile?: string;
  /** Directory for persisted sessions when no explicit `sessionFile` is set. */
  sessionDir?: string;
  /** Compaction settings. Enabled by default; pass `false` to disable. */
  compaction?: PiCompactionOptions | false;
  /**
   * Conversation history used to seed a brand-new session. Ignored when the
   * session already has messages (for example when resuming from disk).
   */
  seedHistory?: HarnessHistoryMessage[];
};

export type PiSessionHandle = {
  session: InstanceType<typeof import("@earendil-works/pi-coding-agent").AgentSession>;
  dispose: () => void;
};

function createPiSessionManager(
  sdk: ResolvedPiModel["sdk"],
  workspaceDir: string,
  options: PiSessionOptions,
): PiSessionManager {
  if (options.sessionFile) {
    const sessionDir = options.sessionDir || dirname(options.sessionFile);
    return sdk.SessionManager.open(options.sessionFile, sessionDir, workspaceDir);
  }
  if (options.sessionDir) {
    return sdk.SessionManager.create(workspaceDir, options.sessionDir);
  }
  return sdk.SessionManager.inMemory(workspaceDir);
}

function seedPiSessionHistory(
  sessionManager: PiSessionManager,
  history: HarnessHistoryMessage[] | undefined,
  model: ResolvedPiModel["model"],
): void {
  if (!history?.length) return;
  // Only seed a transcript that has no conversation entries yet. Resumed
  // sessions already carry their own full message history on disk.
  const existing = sessionManager.buildSessionContext().messages;
  if (existing.length > 0) return;
  for (const message of history) {
    const content = String(message.content || "").trim();
    if (!content) continue;
    if (message.role === "user") {
      sessionManager.appendMessage({
        role: "user",
        content,
        timestamp: Date.now(),
      } as never);
    } else {
      sessionManager.appendMessage({
        role: "assistant",
        content: [{ type: "text", text: content }],
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "stop",
        timestamp: Date.now(),
      } as never);
    }
  }
}

function toPiCustomTool(tool: PiToolSpec) {
  return {
    name: tool.name,
    label: tool.name,
    description: tool.description,
    parameters: (
      tool.parameters && typeof tool.parameters === "object"
        ? tool.parameters
        : { type: "object", properties: {} }
    ) as never,
    execute: async (_toolCallId: string, params: unknown) => {
      const input =
        params && typeof params === "object" && !Array.isArray(params)
          ? (params as Record<string, unknown>)
          : {};
      try {
        const outcome = await tool.execute(input);
        return {
          content: [
            {
              type: "text" as const,
              text: String(outcome?.text ?? "").slice(0, 20_000) || "{}",
            },
          ],
          details: (outcome?.details ?? {}) as never,
          ...(outcome?.terminate ? { terminate: true } : {}),
          ...(outcome?.isError ? { isError: true } : {}),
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
          details: {} as never,
        };
      }
    },
  };
}

/** Create a Pi agent session bound to the resolved model. */
export async function createPiSession(
  resolved: ResolvedPiModel,
  options: PiSessionOptions,
): Promise<PiSessionHandle> {
  const { sdk, agentDir, model, modelRuntime } = resolved;
  const workspaceDir = options.workspaceDir;
  const includeWorkspaceTools = options.includeWorkspaceTools !== false;
  const tools = options.tools || [];
  const customTools = tools.map(toPiCustomTool);
  // Replace Pi's built-in workspace tools with confined equivalents: symlink-
  // aware path guards for file tools and an OS sandbox for the shell.
  const confinedTools = includeWorkspaceTools
    ? createConfinedWorkspaceTools(workspaceDir, {
        readOnlyPaths: options.readOnlyPaths ?? options.skillPaths ?? [],
      })
    : [];

  const loaderOptions = {
    cwd: workspaceDir,
    agentDir,
    // Keep automatic discovery off so workspace files cannot inject code or
    // prompts implicitly. Explicit extension factories, extension paths, and
    // skill paths supplied below still load through Pi's own resource loader.
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    appendSystemPrompt: [options.systemPrompt],
    extensionFactories: options.extensionFactories ?? [],
    additionalExtensionPaths: options.extensionPaths ?? [],
    additionalSkillPaths: options.skillPaths ?? [],
  } as unknown as ConstructorParameters<typeof sdk.DefaultResourceLoader>[0];
  const resourceLoader = new sdk.DefaultResourceLoader(loaderOptions);
  await resourceLoader.reload();

  const sessionManager = createPiSessionManager(sdk, workspaceDir, options);
  seedPiSessionHistory(sessionManager, options.seedHistory, model);

  const compaction =
    options.compaction === false
      ? { enabled: false }
      : { enabled: true, ...(options.compaction ?? {}) };

  const created = await sdk.createAgentSession({
    cwd: workspaceDir,
    agentDir,
    model,
    thinkingLevel: "off",
    modelRuntime,
    resourceLoader,
    sessionManager,
    settingsManager: sdk.SettingsManager.inMemory({
      compaction,
      retry: { enabled: true, maxRetries: 1 },
      // Select built-in tools through settings rather than Pi's `tools`
      // allowlist: the allowlist also filters extension tools, while
      // `defaultTools` lets app-shipped extensions activate their own tools.
      defaultTools: includeWorkspaceTools ? [...PI_BUILTIN_TOOLS] : [],
    }),
    customTools: [...customTools, ...confinedTools] as unknown as NonNullable<
      Parameters<typeof CreateAgentSession>[0]
    >["customTools"],
  });

  return {
    session: created.session,
    dispose: () => {
      try {
        created.session.dispose();
      } catch {
        // ignore
      }
    },
  };
}

/** Flatten recent conversation turns and the current message into one Pi prompt. */
export function buildPiPrompt(args: {
  history?: HarnessHistoryMessage[];
  userMessage: string;
  memberName: string;
}): string {
  const history = (args.history || [])
    .filter((message) => String(message.content || "").trim())
    .slice(-20);
  if (!history.length) return args.userMessage;
  const transcript = history
    .map(
      (message) =>
        `${message.role === "user" ? "User" : args.memberName}: ${message.content.trim()}`,
    )
    .join("\n\n");
  return `## Recent conversation\n${transcript}\n\n## Current user message\n${args.userMessage}`;
}

export type PiPromptOptions = {
  timeoutMs: number;
  /** Label used in timeout errors. */
  label?: string;
};

/** Send one prompt to a Pi session with a hard timeout and abort on expiry. */
export async function promptPiSession(
  session: PiSessionHandle["session"],
  prompt: string,
  options: PiPromptOptions,
): Promise<void> {
  const label = options.label || "Pi harness";
  const timeoutMs = Math.max(5_000, Number(options.timeoutMs) || 120_000);
  let timedOut = false;
  let timeoutHandle: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => {
      timedOut = true;
      void session.abort?.().catch(() => {});
      reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);
  });
  try {
    await Promise.race([
      session.prompt(prompt, { expandPromptTemplates: false }),
      timeoutPromise,
    ]);
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }
  if (timedOut) {
    throw new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s.`);
  }
}

export type PiSessionStats = {
  tokens?: {
    input?: number;
    output?: number;
    cacheRead?: number;
    cacheWrite?: number;
    total?: number;
  };
  cost?: number;
};

/** Difference between two session stat snapshots (for one turn on a resumed session). */
export function diffPiSessionStats(
  after: PiSessionStats | undefined,
  before: PiSessionStats | undefined,
): PiSessionStats | undefined {
  if (!after) return undefined;
  if (!before) return after;
  const delta = (a?: number, b?: number) => Math.max(0, Number(a || 0) - Number(b || 0));
  return {
    ...after,
    cost: delta(after.cost, before.cost),
    tokens: {
      input: delta(after.tokens?.input, before.tokens?.input),
      output: delta(after.tokens?.output, before.tokens?.output),
      cacheRead: delta(after.tokens?.cacheRead, before.tokens?.cacheRead),
      cacheWrite: delta(after.tokens?.cacheWrite, before.tokens?.cacheWrite),
      total: delta(after.tokens?.total, before.tokens?.total),
    },
  };
}

export type PiSessionReadable = {
  messages?: Array<Record<string, unknown>>;
  getLastAssistantText?: () => string | undefined;
  getSessionStats?: () => PiSessionStats;
};

/** Extract the last assistant reply, throwing on error/aborted turns. */
export function readPiSessionReply(session: PiSessionHandle["session"]): {
  reply: string;
  stats: PiSessionStats | undefined;
} {
  const rawSession = session as unknown as PiSessionReadable;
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
  const reply =
    String(rawSession.getLastAssistantText?.() || "").trim() || "I could not produce a reply.";
  return { reply, stats: rawSession.getSessionStats?.() };
}

function textFromAssistantMessage(message: {
  content?: Array<{ type?: string; text?: string }>;
}): string {
  return (message.content || [])
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text as string)
    .join("\n")
    .trim();
}

/**
 * Tool-free one-shot completion through Pi's model runtime. Used for host-side
 * tasks (workflow assist, memory reflection, provider routing).
 */
export async function runPiCompletion(args: {
  provider: ModelProvider;
  model: string;
  baseUrl?: string;
  apiKey?: string | null;
  systemPrompt: string;
  history?: HarnessHistoryMessage[];
  userMessage: string;
  memberName?: string;
}): Promise<{ reply: string }> {
  const resolved = await resolvePiModel({
    provider: args.provider,
    model: args.model,
    baseUrl: args.baseUrl,
    apiKey: args.apiKey,
  });
  try {
    const prompt = buildPiPrompt({
      history: args.history,
      userMessage: args.userMessage,
      memberName: args.memberName || "Assistant",
    });
    const message = await resolved.modelRuntime.completeSimple(resolved.model, {
      systemPrompt: args.systemPrompt,
      messages: [{ role: "user", content: prompt, timestamp: Date.now() }],
    });
    if (message.stopReason === "error" || message.stopReason === "aborted") {
      const errorText =
        typeof message.errorMessage === "string" && message.errorMessage.trim()
          ? message.errorMessage.trim()
          : `Pi completion ended with status "${message.stopReason}".`;
      throw new Error(errorText);
    }
    return { reply: textFromAssistantMessage(message) };
  } finally {
    resolved.cleanup();
  }
}

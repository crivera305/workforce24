import { resolve } from "node:path";
import { buildAiAnalytics } from "../ai-analytics.js";
import type { ModelProvider } from "../providers.js";
import { checkBashCommand, checkToolPathAccess, expandReadOnlyRoots } from "./sandbox.js";
import {
  createPiSession,
  diffPiSessionStats,
  promptPiSession,
  readPiSessionReply,
  resolvePiModel,
  type PiSessionStats,
  type PiToolSpec,
} from "./pi-runtime.js";
import type {
  HarnessAdapter,
  HarnessRunArgs,
  HarnessRunResult,
  HarnessToolCall,
} from "./types.js";

export {
  buildPiModelsConfig,
  buildPiProviderConfig,
  type PiProviderConfig,
} from "./pi-runtime.js";

function truncateValue(value: unknown, max = 4000): unknown {
  if (value === undefined || value === null) return value;
  if (typeof value === "string") {
    return value.length > max ? `${value.slice(0, max)}…` : value;
  }
  try {
    const json = JSON.stringify(value);
    if (typeof json !== "string") return value;
    return json.length > max ? `${json.slice(0, max)}…` : json;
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

function buildPiCustomTools(tools: HarnessRunArgs["tools"]): PiToolSpec[] {
  return (tools || [])
    .filter((tool) => tool?.name)
    .map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters:
        tool.parameters && typeof tool.parameters === "object"
          ? tool.parameters
          : { type: "object", properties: {} },
      execute: async (input: Record<string, unknown>) => {
        const output = await tool.execute(input);
        const text = typeof output === "string" ? output : JSON.stringify(output ?? null);
        return { text: String(text).slice(0, 20_000) || "{}" };
      },
    }));
}

function buildPiExtension(workspaceDir: string, readOnlyPaths: string[] = []) {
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
      const pathDecision = checkToolPathAccess(workspaceDir, toolName, input, {
        // Assigned skill directories live in the catalog (or a temp wrapper)
        // outside the member workspace, so allow read-only access to them.
        readOnlyPaths,
      });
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
  const resolved = await resolvePiModel({
    provider: args.provider,
    model: args.model,
    baseUrl: args.connection?.baseUrl,
    apiKey: args.connection?.apiKey,
  });
  let sessionHandle: Awaited<ReturnType<typeof createPiSession>> | null = null;
  let unsubscribe: (() => void) | null = null;
  const readOnlyPaths = expandReadOnlyRoots(args.readOnlyPaths ?? args.skillPaths ?? []);

  try {
    sessionHandle = await createPiSession(resolved, {
      workspaceDir,
      systemPrompt: args.systemPrompt,
      includeWorkspaceTools: args.includeWorkspaceTools,
      readOnlyPaths,
      tools: buildPiCustomTools(args.tools || []),
      extensionFactories: [
        buildPiExtension(workspaceDir, readOnlyPaths),
        ...(args.extensionFactories ?? []),
      ],
      extensionPaths: args.extensionPaths,
      skillPaths: args.skillPaths,
      sessionFile: args.sessionFile,
      seedHistory: args.history,
    });
    const { session } = sessionHandle;

    const toolCalls: HarnessToolCall[] = [];
    const byId = new Map<string, HarnessToolCall>();

    unsubscribe = session.subscribe((rawEvent: unknown) => {
      const event = rawEvent as {
        type?: string;
        assistantMessageEvent?: { type?: string; delta?: string };
        toolCallId?: string;
        toolName?: string;
        args?: unknown;
        result?: unknown;
        isError?: boolean;
      };
      if (event.type === "message_update") {
        const update = event.assistantMessageEvent;
        if (update?.type === "text_delta" && typeof update.delta === "string" && update.delta) {
          args.onEvent?.({ type: "text_delta", delta: update.delta });
        }
        return;
      }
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

    const sessionStatsReader = session as unknown as {
      getSessionStats?: () => PiSessionStats | undefined;
    };
    const beforeStats = sessionStatsReader.getSessionStats?.();
    await promptPiSession(session, args.userMessage, { timeoutMs: args.timeoutMs });

    const { reply, stats } = readPiSessionReply(session);
    const turnStats = diffPiSessionStats(stats, beforeStats) ?? stats;
    const tokens = turnStats?.tokens || {};
    const providerCostUsd =
      args.provider === "local"
        ? 0
        : typeof turnStats?.cost === "number" && turnStats.cost > 0
          ? turnStats.cost
          : null;

    const analytics = buildAiAnalytics({
      provider: args.provider,
      model: resolved.config.modelId,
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
      agentId: `${args.provider}:${resolved.config.modelId}`,
      toolCalls: finalToolCalls,
      analytics,
      harness: "pi",
    };
  } finally {
    try {
      unsubscribe?.();
    } catch {
      // ignore
    }
    try {
      sessionHandle?.dispose();
    } catch {
      // ignore
    }
    resolved.cleanup();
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
    resume: true,
    usage: true,
  },
  run,
};

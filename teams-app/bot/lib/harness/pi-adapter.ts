import { resolve } from "node:path";
import { buildAiAnalytics } from "../ai-analytics.js";
import type { MemberAppTool } from "../app-plugin.js";
import type { ModelProvider } from "../providers.js";
import { resolvePiModel } from "./pi-model.js";
import {
  createPiSession,
  diffPiSessionStats,
  promptPiSession,
  readPiSessionReply,
  type PiSessionStats,
  type PiToolSpec,
} from "./pi-session.js";
import { expandReadOnlyRoots } from "./sandbox.js";
import { truncateToolValue } from "./tool-output.js";
import type {
  HarnessAdapter,
  HarnessRunArgs,
  HarnessRunResult,
  HarnessToolCall,
} from "./types.js";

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

/** Expose member app tools to Pi as custom tools with serialized JSON results. */
function toPiTools(tools: MemberAppTool[] | undefined): PiToolSpec[] {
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
        return { text: String(text) || "{}" };
      },
    }));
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
      tools: toPiTools(args.tools),
      extensionFactories: args.extensionFactories ?? [],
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
          input: truncateToolValue(event.args, 4_000),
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
          input: existing?.input ?? truncateToolValue(event.args, 4_000),
          output: truncateToolValue(
            extractToolResultText(event.result) || event.result,
            4_000,
          ),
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
    const modelInput = (resolved.model as { input?: unknown }).input;
    const modelAcceptsImages =
      Array.isArray(modelInput) && modelInput.some((modality) => modality === "image");
    await promptPiSession(session, args.userMessage, {
      timeoutMs: args.timeoutMs,
      images: modelAcceptsImages ? args.userImages ?? [] : undefined,
    });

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
    skills: true,
    extensions: true,
    sessionFile: true,
  },
  defaultTimeoutMs: 120_000,
  run,
};

import { resolve } from "node:path";
import { Agent, type SDKCustomTool, type SDKJsonValue } from "@cursor/sdk";
import { resolveApiKeySync } from "@grok/agent-sdk";
import { buildAiAnalytics, resolveProviderCostUsd } from "../ai-analytics.js";
import type { MemberAppTool } from "../app-plugin.js";
import { buildMemberAppTools } from "../member-app-tools.js";
import { cursorModelSelection } from "../models.js";
import { PROVIDER_IDS } from "../providers.js";
import { resolveSecret } from "../team-settings.js";
import { truncateToolValue } from "./tool-output.js";
import type {
  HarnessAdapter,
  HarnessEvent,
  HarnessHistoryMessage,
  HarnessImage,
  HarnessRunArgs,
  HarnessRunResult,
  HarnessToolCall,
} from "./types.js";

export type CursorRunUsageLike = {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
};

export type CursorRunStreamMessage =
  | { type: "tool_call"; call_id?: string; name?: string; status?: "running" | "completed" | "error"; args?: unknown; result?: unknown }
  | {
      type: "assistant";
      message?: {
        content?: Array<{ type?: string; id?: string; name?: string; input?: unknown }>;
      };
    }
  | { type?: string };

export type CursorAgentRunLike = {
  id?: string;
  supports: (capability: string) => boolean;
  stream: () => AsyncIterable<CursorRunStreamMessage>;
  wait: () => Promise<{
    status: string;
    result?: unknown;
    error?: { message?: string };
    usage?: CursorRunUsageLike | null;
  }>;
  usage?: CursorRunUsageLike | null;
};

export type CursorAgentLike = {
  agentId: string;
  send: (
    prompt: string | { text: string; images?: Array<{ data: string; mimeType: string }> },
    options?: unknown,
  ) => Promise<CursorAgentRunLike>;
  getUsage: () => Promise<{
    cost?: { chargedCents?: number; rawCostCents?: number } | null;
    runs: Array<{
      runId?: string;
      cost?: { chargedCents?: number; rawCostCents?: number } | null;
    }>;
  }>;
  close: () => void;
};

/** Injection seam so harness parity evals can drive the Cursor path deterministically. */
export type CursorRuntimeDeps = {
  apiKey?: string;
  createAgent?: (options: unknown) => Promise<CursorAgentLike>;
  resumeAgent?: (agentId: string, options: unknown) => Promise<CursorAgentLike>;
  buildAppTools?: (memberId: string) => Promise<MemberAppTool[]>;
};

const DEFAULT_CHAT_RUN_TIMEOUT_MS = 180_000;

function defaultRunTimeoutMs(): number {
  return Number(process.env.AGENT_CHAT_RUN_TIMEOUT_MS) || DEFAULT_CHAT_RUN_TIMEOUT_MS;
}

function requireApiKey(): string {
  const fromTeam = resolveSecret("CURSOR_API_KEY");
  if (fromTeam) return fromTeam;
  const resolved = resolveApiKeySync({});
  if (resolved?.apiKey) return resolved.apiKey;
  throw new Error(
    "Cursor auth required to chat with members. Add CURSOR_API_KEY in Team Settings, run `npx @grok/agent-sdk login`, or set CURSOR_API_KEY.",
  );
}

function modelSelection(modelId: string) {
  return cursorModelSelection(modelId);
}

const NON_CURSOR_AGENT_PREFIXES = [
  "host:",
  ...PROVIDER_IDS.filter((id) => id !== "cursor").map((id) => `${id}:`),
];

/** Cursor Agent.resume only accepts real Cursor agent ids, not host/provider markers. */
export function isResumableCursorAgentId(agentId: string | null | undefined): agentId is string {
  if (!agentId) return false;
  return !NON_CURSOR_AGENT_PREFIXES.some((prefix) => agentId.startsWith(prefix));
}

function chatTimeoutError(timeoutMs: number): Error {
  return new Error(
    `Member chat timed out after ${Math.round(timeoutMs / 1000)}s. Send the message again.`,
  );
}

function cancelRunBestEffort(runId: string | undefined): void {
  if (!runId) return;
  Agent.cancelRun(runId).catch((err) => {
    console.warn(
      `[member-chat] cancelRun(${runId}) after timeout failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  });
}

/**
 * Wait for a Cursor run, but never forever. A run that stops responding is
 * cancelled so the member is not blocked for later messages.
 */
async function waitForCursorRun<R>(
  run: { id?: string; wait(): Promise<R> },
  timeoutMs: number,
): Promise<R> {
  const clamped = Math.max(1_000, timeoutMs);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      cancelRunBestEffort(run.id);
      reject(chatTimeoutError(timeoutMs));
    }, clamped);
  });
  try {
    return await Promise.race([run.wait(), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export type CursorReplyArgs = {
  memberId: string;
  userMessage: string;
  userImages?: HarnessImage[];
  contextText: string;
  history: HarnessHistoryMessage[];
  workspaceDir: string;
  model: string;
  memberName: string;
  resumableAgentId?: string | null;
  previousAgentCostUsd?: number | null;
  onAgentCostUsd?: (usd: number | null) => void;
  timeoutMs?: number;
  /** Prebuilt app tools; when omitted they are built for the member. */
  tools?: MemberAppTool[];
  onEvent?: (event: HarnessEvent) => void;
  deps?: CursorRuntimeDeps;
};

export async function runCursorReply(args: CursorReplyArgs): Promise<HarnessRunResult> {
  const cwd = resolve(args.workspaceDir);
  const started = Date.now();
  const timeoutMs = Math.max(1_000, args.timeoutMs ?? defaultRunTimeoutMs());

  const apiKey = args.deps?.apiKey ?? requireApiKey();
  const appTools =
    args.tools ??
    (args.deps?.buildAppTools
      ? await args.deps.buildAppTools(args.memberId)
      : await buildMemberAppTools(args.memberId));
  const createAgent =
    args.deps?.createAgent ??
    ((options: unknown) => Agent.create(options as never) as unknown as Promise<CursorAgentLike>);
  const resumeAgent =
    args.deps?.resumeAgent ??
    ((agentId: string, options: unknown) =>
      Agent.resume(agentId, options as never) as unknown as Promise<CursorAgentLike>);
  const toolMap = new Map<string, HarnessToolCall>();
  const customToolIds = new Set<string>();
  let customCallSeq = 0;

  const customTools: Record<string, SDKCustomTool> = {};
  for (const tool of appTools) {
    customTools[tool.name] = {
      description: tool.description,
      inputSchema: tool.parameters as Record<string, SDKJsonValue>,
      execute: async (toolArgs, ctx) => {
        const callId = ctx?.toolCallId || `custom:${tool.name}:${++customCallSeq}`;
        customToolIds.add(callId);
        const inputObj =
          toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs)
            ? (toolArgs as Record<string, unknown>)
            : {};
        const runningTc: HarnessToolCall = {
          id: callId,
          name: tool.name,
          ok: true,
          status: "running",
          input: truncateToolValue(inputObj),
        };
        toolMap.set(callId, runningTc);
        args.onEvent?.({ type: "tool_call", tool_call: runningTc });
        try {
          const output = await tool.execute(inputObj);
          const doneTc: HarnessToolCall = {
            id: callId,
            name: tool.name,
            ok: true,
            status: "completed",
            input: truncateToolValue(inputObj),
            output: truncateToolValue(output),
          };
          toolMap.set(callId, doneTc);
          args.onEvent?.({ type: "tool_call", tool_call: doneTc });
          return {
            content: [{ type: "text", text: JSON.stringify(output) }],
          };
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          const errPayload = { ok: false, error: errMsg };
          const errTc: HarnessToolCall = {
            id: callId,
            name: tool.name,
            ok: false,
            status: "error",
            input: truncateToolValue(inputObj),
            output: errPayload,
          };
          toolMap.set(callId, errTc);
          args.onEvent?.({ type: "tool_call", tool_call: errTc });
          return {
            isError: true,
            content: [{ type: "text", text: JSON.stringify(errPayload) }],
          };
        }
      },
    };
  }

  const options = {
    apiKey,
    model: modelSelection(args.model),
    name: `${args.memberName} chat`,
    local: {
      cwd,
      ...(Object.keys(customTools).length > 0 ? { customTools } : {}),
    },
  };

  let agent: CursorAgentLike;
  if (isResumableCursorAgentId(args.resumableAgentId)) {
    try {
      agent = await resumeAgent(args.resumableAgentId, options);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/not found/i.test(msg)) {
        agent = await createAgent(options);
      } else {
        throw err;
      }
    }
  } else {
    agent = await createAgent(options);
  }

  try {
    // Cursor may reject custom system prompts unless the account has access.
    // Embed persona + live page context in the user prompt instead.
    // Include recent conversation turns when starting a fresh Cursor session so
    // multi-turn follow-ups have full context.
    const priorHistory = (args.history || [])
      .filter((m) => m.role === "user" || m.role === "assistant")
      .slice(-8);
    const historyBlock = priorHistory.length
      ? `\n\n## Recent conversation\n${priorHistory
          .map((m) => `${m.role === "user" ? "User" : args.memberName}: ${m.content}`)
          .join("\n\n")}`
      : "";
    const prompt = `${args.contextText}${historyBlock}\n\n## User message\n${args.userMessage}`;
    // force: preempt a stale run left active by an earlier message or window, so the
    // new message is not rejected with "already has active run".
    const message = args.userImages?.length
      ? { text: prompt, images: args.userImages }
      : prompt;
    const run = await agent.send(message, {
      local: {
        force: true,
        ...(Object.keys(customTools).length > 0 ? { customTools } : {}),
      },
    });
    const deadline = started + timeoutMs;

    if (run.supports("stream")) {
      let streamTimer: ReturnType<typeof setTimeout> | undefined;
      let timedOut = false;
      const streamTask = (async () => {
        for await (const msg of run.stream()) {
          if (timedOut) break;
          if (msg.type === "tool_call") {
            const toolMsg = msg as Extract<CursorRunStreamMessage, { type: "tool_call" }>;
            const callId = toolMsg.call_id || `${toolMsg.name}:${toolMap.size}`;
            // Custom tools already stream clean names & structured results directly from execute().
            if (customToolIds.has(callId)) continue;
            const prev = toolMap.get(callId);
            const rawName = String(toolMsg.name || prev?.name || "tool");
            const cleanName = rawName.replace(/^custom-user-tools[/:._-]+/i, "");
            if (cleanName in customTools) {
              // Wait for our customTools callback (or update if it already fired under another id).
              continue;
            }
            const tc: HarnessToolCall = {
              id: callId,
              name: cleanName,
              ok: toolMsg.status !== "error",
              status: toolMsg.status,
              input: toolMsg.args !== undefined ? truncateToolValue(toolMsg.args) : prev?.input,
              output: toolMsg.result !== undefined ? truncateToolValue(toolMsg.result) : prev?.output,
            };
            toolMap.set(callId, tc);
            args.onEvent?.({ type: "tool_call", tool_call: tc });
          } else if (msg.type === "assistant") {
            const assistantContent = (msg as Extract<CursorRunStreamMessage, { type: "assistant" }>)
              .message?.content;
            if (!Array.isArray(assistantContent)) continue;
            for (const block of assistantContent) {
              if (block.type === "tool_use" && block.id && !toolMap.has(block.id) && !customToolIds.has(block.id)) {
                const cleanName = String(block.name || "tool").replace(/^custom-user-tools[/:._-]+/i, "");
                if (cleanName in customTools) continue;
                const tc: HarnessToolCall = {
                  id: block.id,
                  name: cleanName,
                  ok: true,
                  status: "running",
                  input: block.input !== undefined ? truncateToolValue(block.input) : undefined,
                };
                toolMap.set(block.id, tc);
                args.onEvent?.({ type: "tool_call", tool_call: tc });
              }
            }
          }
        }
      })();
      const streamTimeout = new Promise<never>((_, reject) => {
        streamTimer = setTimeout(() => {
          timedOut = true;
          cancelRunBestEffort(run.id);
          reject(chatTimeoutError(timeoutMs));
        }, Math.max(1_000, deadline - Date.now()));
      });
      try {
        await Promise.race([streamTask, streamTimeout]);
      } catch (streamErr) {
        if (timedOut) throw streamErr;
        // Non-timeout stream hiccup: fall through to run.wait() so we still resolve the run result.
      } finally {
        if (streamTimer) clearTimeout(streamTimer);
      }
    }

    const result = await waitForCursorRun(run, Math.max(1_000, deadline - Date.now()));
    if (result.status !== "finished") {
      const errText = result.error?.message
        || "Check Cursor login (`agent-sdk login`) or set CURSOR_API_KEY.";
      throw new Error(`Member chat failed (${result.status}). ${errText}`);
    }

    const toolCalls: HarnessToolCall[] = [...toolMap.values()].map((tc) =>
      tc.status === "running" ? { ...tc, status: "completed", ok: true } : tc,
    );

    const rawUsage = result.usage ?? run.usage;
    let providerCostUsd: number | null = null;
    try {
      const agentUsage = await agent.getUsage();
      const matchingRun = run.id
        ? agentUsage.runs.find((r) => r.runId === run.id)
        : agentUsage.runs[agentUsage.runs.length - 1];
      // Prefer per-run cost. Agent-level cost is cumulative for the whole agent —
      // subtract the chat watermark so each turn stores only its own delta.
      const resolved = resolveProviderCostUsd({
        runCost: matchingRun?.cost,
        agentCost: agentUsage.cost,
        previousAgentCostUsd: args.previousAgentCostUsd ?? null,
      });
      providerCostUsd = resolved.costUsd;
      if (resolved.agentCostUsd !== null) {
        args.onAgentCostUsd?.(resolved.agentCostUsd);
      }
    } catch {
      // Cost lookup is best-effort; token usage and estimated cost still apply.
    }

    const analytics = buildAiAnalytics({
      provider: "cursor",
      model: args.model || "auto",
      usage: rawUsage
        ? {
            input_tokens: rawUsage.inputTokens,
            output_tokens: rawUsage.outputTokens,
            cache_read_tokens: rawUsage.cacheReadTokens,
            cache_write_tokens: rawUsage.cacheWriteTokens,
            reasoning_tokens: rawUsage.reasoningTokens ?? 0,
            total_tokens: rawUsage.totalTokens,
          }
        : null,
      providerCostUsd,
      duration_ms: Date.now() - started,
    });

    return {
      reply: String(result.result || "I could not produce a reply."),
      agentId: agent.agentId,
      analytics,
      toolCalls,
      harness: "cursor",
    };
  } finally {
    agent.close();
  }
}

async function run(args: HarnessRunArgs): Promise<HarnessRunResult> {
  return runCursorReply({
    memberId: args.memberId,
    memberName: args.memberName,
    model: args.model,
    userMessage: args.userMessage,
    userImages: args.userImages,
    contextText: args.systemPrompt,
    history: args.history,
    workspaceDir: args.workspaceDir,
    resumableAgentId: args.conversation?.resumableAgentId,
    previousAgentCostUsd: args.conversation?.previousAgentCostUsd,
    onAgentCostUsd: args.conversation?.onAgentCostUsd,
    timeoutMs: args.timeoutMs,
    tools: args.tools,
    onEvent: args.onEvent,
  });
}

export const cursorHarnessAdapter: HarnessAdapter = {
  id: "cursor",
  supports(provider) {
    return provider === "cursor";
  },
  capabilities: {
    tools: true,
    streaming: true,
    resume: true,
    usage: true,
    skills: false,
    extensions: false,
    sessionFile: false,
  },
  get defaultTimeoutMs() {
    return defaultRunTimeoutMs();
  },
  run,
};

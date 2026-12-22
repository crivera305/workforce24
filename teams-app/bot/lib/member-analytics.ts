import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expandCumulativeCostsToDeltas } from "./ai-analytics.js";
import { listChats } from "./member-chat-store.js";
import type { ChatMessage, ChatSession } from "./member-chat-types.js";
import { listExecutionDirs, readExecution } from "./runtime.js";
import { getMemberDetail } from "./team.js";
import { teamPaths } from "./paths.js";
import { readYamlFile } from "./yaml.js";

function resolveTurnExecutionAttribution(args: {
  chat: ChatSession;
  message: ChatMessage;
  chatExecutionIndex: Map<
    string,
    { execution_id: string; workflow_id: string | null; step_id: string | null }
  >;
  nearbyExecutions: Array<{ id: string; workflow_id: string; created_at: string }>;
}): {
  execution_id: string | null;
  workflow_id: string | null;
  step_id: string | null;
  attribution: "stored" | "event" | "inferred" | "none";
} {
  const fromMessage = args.message.execution_id || null;
  const fromChat = args.chat.execution_id || null;
  const fromIndex = args.chatExecutionIndex.get(args.chat.id) || null;
  if (fromMessage || fromChat) {
    return {
      execution_id: fromMessage || fromChat,
      workflow_id: args.message.workflow_id || args.chat.workflow_id || fromIndex?.workflow_id || null,
      step_id: args.message.step_id || fromIndex?.step_id || null,
      attribution: "stored",
    };
  }
  if (fromIndex) {
    return {
      execution_id: fromIndex.execution_id,
      workflow_id: fromIndex.workflow_id,
      step_id: fromIndex.step_id,
      attribution: "event",
    };
  }
  const chatMs = Date.parse(args.chat.created_at);
  if (Number.isFinite(chatMs)) {
    const candidates = args.nearbyExecutions.filter((ex) => {
      const exMs = Date.parse(ex.created_at);
      if (!Number.isFinite(exMs)) return false;
      const delta = chatMs - exMs;
      return delta >= -1000 && delta <= 15_000;
    });
    if (candidates.length === 1) {
      return {
        execution_id: candidates[0].id,
        workflow_id: candidates[0].workflow_id,
        step_id: null,
        attribution: "inferred",
      };
    }
  }
  return {
    execution_id: null,
    workflow_id: args.chat.workflow_id || null,
    step_id: null,
    attribution: "none",
  };
}

export function getMemberAnalytics(memberId: string, opts?: { since?: string }) {
  const sinceRaw = typeof opts?.since === "string" ? opts.since.trim() : "";
  const sinceMs = sinceRaw ? Date.parse(sinceRaw) : Number.NaN;
  const hasSince = Number.isFinite(sinceMs);
  const withinWindow = (at: string | undefined): boolean => {
    if (!hasSince) return true;
    const parsed = Date.parse(String(at ?? ""));
    return !Number.isFinite(parsed) || parsed >= sinceMs;
  };
  const chats = listChats(memberId);
  const turns: Array<{
    at: string;
    chat_id: string;
    chat_title: string;
    execution_id: string | null;
    workflow_id: string | null;
    step_id: string | null;
    attribution: "stored" | "event" | "inferred" | "none";
    provider: string;
    model: string;
    duration_ms: number | null;
    cost_usd: number | null;
    cost_source: string;
    usage: {
      input_tokens: number;
      output_tokens: number;
      cache_read_tokens: number;
      cache_write_tokens: number;
      reasoning_tokens: number;
      total_tokens: number;
    };
  }> = [];

  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let reasoningTokens = 0;
  let totalTokens = 0;
  let totalCostUsd = 0;
  let pricedTurns = 0;
  let totalDurationMs = 0;
  let timedTurns = 0;

  const byModel = new Map<
    string,
    {
      provider: string;
      model: string;
      turns: number;
      input_tokens: number;
      output_tokens: number;
      cache_read_tokens: number;
      cache_write_tokens: number;
      reasoning_tokens: number;
      total_tokens: number;
      cost_usd: number;
      priced_turns: number;
    }
  >();

  const byExecution = new Map<
    string,
    {
      execution_id: string;
      workflow_id: string | null;
      turns: number;
      total_tokens: number;
      cost_usd: number;
      priced_turns: number;
    }
  >();

  // Index execution event payloads that already stored chat_id, plus nearby executions for inference.
  const chatExecutionIndex = new Map<
    string,
    { execution_id: string; workflow_id: string | null; step_id: string | null }
  >();
  const nearbyExecutions: Array<{ id: string; workflow_id: string; created_at: string }> = [];
  try {
    const detail = getMemberDetail(memberId);
    const memberWorkflowIds = new Set((detail.workflows || []).map((w) => w.id));
    const executionsRoot = teamPaths().executionsRoot;
    for (const dirName of listExecutionDirs()) {
      let execution: { id: string; workflow_id: string; created_at: string };
      try {
        execution = readExecution(dirName);
      } catch {
        continue;
      }
      if (!memberWorkflowIds.has(execution.workflow_id)) continue;
      nearbyExecutions.push({
        id: execution.id,
        workflow_id: execution.workflow_id,
        created_at: execution.created_at,
      });
      const eventsDir = join(executionsRoot, dirName, "events");
      if (!existsSync(eventsDir)) continue;
      for (const file of readdirSync(eventsDir)) {
        if (!file.endsWith(".yaml")) continue;
        try {
          const ev = readYamlFile<{ payload?: Record<string, unknown> }>(join(eventsDir, file));
          const payload = (ev.payload || {}) as Record<string, unknown>;
          const chatId = typeof payload.chat_id === "string" ? payload.chat_id : null;
          if (!chatId || chatExecutionIndex.has(chatId)) continue;
          chatExecutionIndex.set(chatId, {
            execution_id: execution.id,
            workflow_id: execution.workflow_id,
            step_id: typeof payload.step_id === "string" ? payload.step_id : null,
          });
        } catch {
          // skip unreadable event
        }
      }
    }
  } catch {
    // Attribution enrichment is best-effort.
  }

  for (const chat of chats) {
    const assistantMsgs = (chat.messages || []).filter(
      (msg) => msg.role === "assistant" && msg.analytics,
    );
    // Older Cursor runs stored agent-level cumulative cost on every turn.
    // Expand those series to per-turn deltas so tables and execution rollups
    // don't triangular-sum the same spend.
    const adjustedCosts = expandCumulativeCostsToDeltas(
      assistantMsgs.map((msg) => {
        const a = msg.analytics!;
        return a.cost_source === "provider" ? a.cost_usd : null;
      }),
    );

    assistantMsgs.forEach((msg, idx) => {
      if (!withinWindow(msg.at)) return;
      const a = msg.analytics!;
      const u = a.usage;
      const costUsd =
        a.cost_source === "provider" && adjustedCosts[idx] !== null
          ? adjustedCosts[idx]
          : typeof a.cost_usd === "number" && Number.isFinite(a.cost_usd)
            ? a.cost_usd
            : null;
      inputTokens += u.input_tokens;
      outputTokens += u.output_tokens;
      cacheReadTokens += u.cache_read_tokens;
      cacheWriteTokens += u.cache_write_tokens;
      reasoningTokens += u.reasoning_tokens;
      totalTokens += u.total_tokens;
      if (typeof costUsd === "number" && Number.isFinite(costUsd)) {
        totalCostUsd += costUsd;
        pricedTurns += 1;
      }
      if (typeof a.duration_ms === "number" && Number.isFinite(a.duration_ms)) {
        totalDurationMs += a.duration_ms;
        timedTurns += 1;
      }

      const key = `${a.provider}::${a.model}`;
      const bucket = byModel.get(key) ?? {
        provider: a.provider,
        model: a.model,
        turns: 0,
        input_tokens: 0,
        output_tokens: 0,
        cache_read_tokens: 0,
        cache_write_tokens: 0,
        reasoning_tokens: 0,
        total_tokens: 0,
        cost_usd: 0,
        priced_turns: 0,
      };
      bucket.turns += 1;
      bucket.input_tokens += u.input_tokens;
      bucket.output_tokens += u.output_tokens;
      bucket.cache_read_tokens += u.cache_read_tokens;
      bucket.cache_write_tokens += u.cache_write_tokens;
      bucket.reasoning_tokens += u.reasoning_tokens;
      bucket.total_tokens += u.total_tokens;
      if (typeof costUsd === "number" && Number.isFinite(costUsd)) {
        bucket.cost_usd = Number((bucket.cost_usd + costUsd).toFixed(6));
        bucket.priced_turns += 1;
      }
      byModel.set(key, bucket);

      const linked = resolveTurnExecutionAttribution({
        chat,
        message: msg,
        chatExecutionIndex,
        nearbyExecutions,
      });
      if (linked.execution_id) {
        const exBucket = byExecution.get(linked.execution_id) ?? {
          execution_id: linked.execution_id,
          workflow_id: linked.workflow_id,
          turns: 0,
          total_tokens: 0,
          cost_usd: 0,
          priced_turns: 0,
        };
        exBucket.turns += 1;
        exBucket.total_tokens += u.total_tokens;
        if (!exBucket.workflow_id && linked.workflow_id) {
          exBucket.workflow_id = linked.workflow_id;
        }
        if (typeof costUsd === "number" && Number.isFinite(costUsd)) {
          exBucket.cost_usd = Number((exBucket.cost_usd + costUsd).toFixed(6));
          exBucket.priced_turns += 1;
        }
        byExecution.set(linked.execution_id, exBucket);
      }

      turns.push({
        at: msg.at,
        chat_id: chat.id,
        chat_title: chat.title || chat.id,
        execution_id: linked.execution_id,
        workflow_id: linked.workflow_id,
        step_id: linked.step_id,
        attribution: linked.attribution,
        provider: a.provider,
        model: a.model,
        duration_ms: typeof a.duration_ms === "number" ? a.duration_ms : null,
        cost_usd: costUsd,
        cost_source: a.cost_source,
        usage: u,
      });
    });
  }

  turns.sort((a, b) => (b.at || "").localeCompare(a.at || ""));
  const attributedTurns = turns.filter((t) => t.execution_id).length;

  return {
    member_id: memberId,
    summary: {
      turns: turns.length,
      chats_with_ai: new Set(turns.map((t) => t.chat_id)).size,
      attributed_turns: attributedTurns,
      executions_with_ai: byExecution.size,
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      cache_read_tokens: cacheReadTokens,
      cache_write_tokens: cacheWriteTokens,
      reasoning_tokens: reasoningTokens,
      total_tokens: totalTokens,
      total_cost_usd: pricedTurns > 0 ? Number(totalCostUsd.toFixed(6)) : null,
      priced_turns: pricedTurns,
      avg_duration_ms: timedTurns > 0 ? Math.round(totalDurationMs / timedTurns) : null,
    },
    by_model: [...byModel.values()].sort((a, b) => b.total_tokens - a.total_tokens),
    by_execution: [...byExecution.values()].sort((a, b) => b.total_tokens - a.total_tokens),
    recent_turns: turns.slice(0, 50),
  };
}

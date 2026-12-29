import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { listChats } from "./member-chat-store.js";
import { listAiTurnsFromDb, syncChatTurnsToDb, type StoredAiTurn } from "./runtime-db.js";
import { listExecutionDirs, readExecution } from "./runtime.js";
import { getMemberDetail } from "./team.js";
import { teamPaths } from "./paths.js";
import { readStateYamlFile } from "./yaml.js";

function resolveStoredTurnAttribution(
  row: StoredAiTurn,
  chatExecutionIndex: Map<
    string,
    { execution_id: string; workflow_id: string | null; step_id: string | null }
  >,
  nearbyExecutions: Array<{ id: string; workflow_id: string; created_at: string }>,
): {
  execution_id: string | null;
  workflow_id: string | null;
  step_id: string | null;
  attribution: "stored" | "event" | "inferred" | "none";
} {
  const fromIndex = chatExecutionIndex.get(row.chat_id) || null;
  if (row.execution_id) {
    return {
      execution_id: row.execution_id,
      workflow_id: row.workflow_id || fromIndex?.workflow_id || null,
      step_id: row.step_id || fromIndex?.step_id || null,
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
  const chatMs = Date.parse(row.chat_created_at || "");
  if (Number.isFinite(chatMs)) {
    const candidates = nearbyExecutions.filter((ex) => {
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
    workflow_id: row.workflow_id || null,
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

  // Keep the durable ledger in sync with live transcripts (covers chats
  // created before the ledger existed or written directly). Turns from
  // deleted chats stay in the ledger and remain included below.
  for (const chat of listChats(memberId)) {
    try {
      syncChatTurnsToDb(memberId, chat);
    } catch {
      // Best-effort sync; previously persisted turns are still returned.
    }
  }
  const storedTurns = listAiTurnsFromDb(memberId);
  const turns: Array<{
    at: string;
    chat_id: string;
    chat_title: string;
    chat_deleted: boolean;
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

  const emptySourceBucket = () => ({
    turns: 0,
    chats: new Set<string>(),
    executions: new Set<string>(),
    input_tokens: 0,
    output_tokens: 0,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    reasoning_tokens: 0,
    total_tokens: 0,
    cost_usd: 0,
    priced_turns: 0,
  });
  const bySource = {
    chat: emptySourceBucket(),
    execution: emptySourceBucket(),
  };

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
          const ev = readStateYamlFile<{ payload?: Record<string, unknown> }>(join(eventsDir, file));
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

  for (const row of storedTurns) {
    if (!withinWindow(row.at)) continue;
    const u = row.usage;
    const costUsd = row.cost_usd;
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
    if (typeof row.duration_ms === "number" && Number.isFinite(row.duration_ms)) {
      totalDurationMs += row.duration_ms;
      timedTurns += 1;
    }

    const key = `${row.provider}::${row.model}`;
    const bucket = byModel.get(key) ?? {
      provider: row.provider,
      model: row.model,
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

    const linked = resolveStoredTurnAttribution(
      row,
      chatExecutionIndex,
      nearbyExecutions,
    );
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

    const sourceBucket = linked.execution_id ? bySource.execution : bySource.chat;
    sourceBucket.turns += 1;
    sourceBucket.chats.add(row.chat_id);
    if (linked.execution_id) sourceBucket.executions.add(linked.execution_id);
    sourceBucket.input_tokens += u.input_tokens;
    sourceBucket.output_tokens += u.output_tokens;
    sourceBucket.cache_read_tokens += u.cache_read_tokens;
    sourceBucket.cache_write_tokens += u.cache_write_tokens;
    sourceBucket.reasoning_tokens += u.reasoning_tokens;
    sourceBucket.total_tokens += u.total_tokens;
    if (typeof costUsd === "number" && Number.isFinite(costUsd)) {
      sourceBucket.cost_usd = Number((sourceBucket.cost_usd + costUsd).toFixed(6));
      sourceBucket.priced_turns += 1;
    }

    turns.push({
      at: row.at,
      chat_id: row.chat_id,
      chat_title: row.chat_title || row.chat_id,
      chat_deleted: row.chat_deleted,
      execution_id: linked.execution_id,
      workflow_id: linked.workflow_id,
      step_id: linked.step_id,
      attribution: linked.attribution,
      provider: row.provider,
      model: row.model,
      duration_ms: row.duration_ms,
      cost_usd: costUsd,
      cost_source: row.cost_source,
      usage: u,
    });
  }

  turns.sort((a, b) => (b.at || "").localeCompare(a.at || ""));
  const attributedTurns = turns.filter((t) => t.execution_id).length;

  const serializeSource = (source: "chat" | "execution") => {
    const bucket = bySource[source];
    return {
      source,
      turns: bucket.turns,
      chats: bucket.chats.size,
      executions: source === "execution" ? bucket.executions.size : 0,
      input_tokens: bucket.input_tokens,
      output_tokens: bucket.output_tokens,
      cache_read_tokens: bucket.cache_read_tokens,
      cache_write_tokens: bucket.cache_write_tokens,
      reasoning_tokens: bucket.reasoning_tokens,
      total_tokens: bucket.total_tokens,
      cost_usd: Number(bucket.cost_usd.toFixed(6)),
      priced_turns: bucket.priced_turns,
      cost_available: bucket.priced_turns > 0,
    };
  };
  const sourceRows = [serializeSource("chat"), serializeSource("execution")];
  const chatSource = sourceRows[0];
  const executionSource = sourceRows[1];

  return {
    member_id: memberId,
    summary: {
      turns: turns.length,
      chats_with_ai: new Set(turns.map((t) => t.chat_id)).size,
      attributed_turns: attributedTurns,
      executions_with_ai: byExecution.size,
      chat_turns: chatSource.turns,
      execution_turns: executionSource.turns,
      chat_tokens: chatSource.total_tokens,
      execution_tokens: executionSource.total_tokens,
      chat_cost_usd: chatSource.cost_available ? chatSource.cost_usd : null,
      execution_cost_usd: executionSource.cost_available ? executionSource.cost_usd : null,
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
    by_source: sourceRows,
    by_model: [...byModel.values()].sort((a, b) => b.total_tokens - a.total_tokens),
    by_execution: [...byExecution.values()].sort((a, b) => b.total_tokens - a.total_tokens),
    recent_turns: turns.slice(0, 50),
  };
}

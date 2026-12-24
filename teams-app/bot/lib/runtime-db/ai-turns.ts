import {
  expandCumulativeCostsToDeltas,
  normalizeTokenUsage,
  type TokenUsageCounts,
} from "../ai-analytics.js";
import { encryptField, readField } from "../data-crypto.js";
import { currentTeamId } from "../paths.js";
import { getDbEntry } from "./store.js";
import type { ChatSession } from "../member-chat-types.js";

// ---------------------------------------------------------------------------
// Durable AI turn ledger
//
// AI analytics (turns, tokens, cost) used to be derived exclusively from chat
// transcripts on disk. Deleting a chat removed the transcript and therefore
// erased its historical turns and spend. This table keeps one row per
// assistant turn with analytics so that deleting a chat only removes the
// transcript, not the auditable usage/cost history.
// ---------------------------------------------------------------------------

export type StoredAiTurn = {
  turn_id: string;
  member_id: string;
  chat_id: string;
  chat_title: string;
  chat_created_at: string | null;
  at: string;
  provider: string;
  model: string;
  usage: TokenUsageCounts;
  cost_usd: number | null;
  cost_source: string;
  duration_ms: number | null;
  execution_id: string | null;
  workflow_id: string | null;
  step_id: string | null;
  chat_deleted: boolean;
};

type ChatTurnAnalytics = {
  provider?: string;
  model?: string;
  usage?: Partial<TokenUsageCounts>;
  cost_usd?: number | null;
  cost_source?: string;
  duration_ms?: number;
};

type ChatTurnMessageLike = {
  role?: string;
  at?: string;
  execution_id?: string | null;
  workflow_id?: string | null;
  step_id?: string | null;
  analytics?: ChatTurnAnalytics | null;
};

type ChatTurnSessionLike = {
  id: string;
  title?: string;
  created_at?: string;
  execution_id?: string | null;
  workflow_id?: string | null;
  messages?: ChatTurnMessageLike[];
};

function finiteCost(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Persist every assistant turn with analytics from a chat transcript into the
 * durable `ai_turns` table. Idempotent; re-syncing an existing chat refreshes
 * its rows and clears the deleted marker.
 */
export function syncChatTurnsToDb(
  memberId: string,
  chat: ChatTurnSessionLike | ChatSession,
  teamId: string = currentTeamId(),
): void {
  const messages = Array.isArray(chat.messages) ? (chat.messages as ChatTurnMessageLike[]) : [];
  const assistantTurns: Array<{ index: number; message: ChatTurnMessageLike; analytics: ChatTurnAnalytics }> = [];
  messages.forEach((message, index) => {
    if (message?.role === "assistant" && message.analytics) {
      assistantTurns.push({ index, message, analytics: message.analytics });
    }
  });
  if (!assistantTurns.length) return;

  // Older Cursor runs stored agent-level cumulative cost on every turn.
  // Expand those series to per-turn deltas once, before persisting, so tables
  // and execution rollups don't triangular-sum the same spend.
  const adjustedCosts = expandCumulativeCostsToDeltas(
    assistantTurns.map(({ analytics }) =>
      analytics.cost_source === "provider" ? finiteCost(analytics.cost_usd) : null,
    ),
  );

  const entry = getDbEntry(teamId);
  const upsert = entry.db.prepare(
    `INSERT INTO ai_turns (
       member_id, turn_id, chat_id, chat_title, chat_created_at, at,
       provider, model, input_tokens, output_tokens, cache_read_tokens,
       cache_write_tokens, reasoning_tokens, total_tokens,
       cost_usd, cost_source, duration_ms,
       execution_id, workflow_id, step_id, chat_deleted
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
     ON CONFLICT(member_id, turn_id) DO UPDATE SET
       chat_id = excluded.chat_id,
       chat_title = excluded.chat_title,
       chat_created_at = excluded.chat_created_at,
       at = excluded.at,
       provider = excluded.provider,
       model = excluded.model,
       input_tokens = excluded.input_tokens,
       output_tokens = excluded.output_tokens,
       cache_read_tokens = excluded.cache_read_tokens,
       cache_write_tokens = excluded.cache_write_tokens,
       reasoning_tokens = excluded.reasoning_tokens,
       total_tokens = excluded.total_tokens,
       cost_usd = excluded.cost_usd,
       cost_source = excluded.cost_source,
       duration_ms = excluded.duration_ms,
       execution_id = excluded.execution_id,
       workflow_id = excluded.workflow_id,
       step_id = excluded.step_id,
       chat_deleted = 0`,
  );

  const chatTitle = chat.title || chat.id;
  const chatCreatedAt = chat.created_at || null;
  const chatExecutionId = chat.execution_id || null;
  const chatWorkflowId = chat.workflow_id || null;

  entry.db.exec("BEGIN");
  try {
    assistantTurns.forEach(({ index, message, analytics }, turnIndex) => {
      const usage = normalizeTokenUsage(analytics.usage);
      const providerCost =
        analytics.cost_source === "provider" && adjustedCosts[turnIndex] !== null
          ? adjustedCosts[turnIndex]
          : finiteCost(analytics.cost_usd);
      const executionId = message.execution_id || chatExecutionId || null;
      const workflowId = message.workflow_id || chatWorkflowId || null;
      upsert.run(
        memberId,
        `${chat.id}:${index}`,
        chat.id,
        encryptField(chatTitle),
        chatCreatedAt,
        message.at || chatCreatedAt || "",
        analytics.provider || "unknown",
        analytics.model || "unknown",
        usage.input_tokens,
        usage.output_tokens,
        usage.cache_read_tokens,
        usage.cache_write_tokens,
        usage.reasoning_tokens,
        usage.total_tokens,
        providerCost,
        analytics.cost_source || "unavailable",
        typeof analytics.duration_ms === "number" && Number.isFinite(analytics.duration_ms)
          ? Math.round(analytics.duration_ms)
          : null,
        executionId,
        workflowId,
        message.step_id || null,
      );
    });
    entry.db.exec("COMMIT");
  } catch (err) {
    entry.db.exec("ROLLBACK");
    throw err;
  }
}

/** Mark a chat's ledger rows as detached from a deleted transcript. */
export function markChatTurnsDeletedInDb(
  memberId: string,
  chatId: string,
  teamId: string = currentTeamId(),
): void {
  const entry = getDbEntry(teamId);
  entry.db
    .prepare("UPDATE ai_turns SET chat_deleted = 1 WHERE member_id = ? AND chat_id = ?")
    .run(memberId, chatId);
}

/** List every persisted AI turn for a member, including turns from deleted chats. */
export function listAiTurnsFromDb(
  memberId: string,
  teamId: string = currentTeamId(),
): StoredAiTurn[] {
  const entry = getDbEntry(teamId);
  const rows = entry.db
    .prepare(
      `SELECT turn_id, member_id, chat_id, chat_title, chat_created_at, at,
              provider, model, input_tokens, output_tokens, cache_read_tokens,
              cache_write_tokens, reasoning_tokens, total_tokens,
              cost_usd, cost_source, duration_ms,
              execution_id, workflow_id, step_id, chat_deleted
       FROM ai_turns
       WHERE member_id = ?`,
    )
    .all(memberId) as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    turn_id: String(row.turn_id),
    member_id: String(row.member_id),
    chat_id: String(row.chat_id),
    chat_title: readField(row.chat_title) || String(row.chat_id),
    chat_created_at:
      typeof row.chat_created_at === "string" && row.chat_created_at
        ? row.chat_created_at
        : null,
    at: String(row.at || ""),
    provider: String(row.provider || "unknown"),
    model: String(row.model || "unknown"),
    usage: {
      input_tokens: Number(row.input_tokens) || 0,
      output_tokens: Number(row.output_tokens) || 0,
      cache_read_tokens: Number(row.cache_read_tokens) || 0,
      cache_write_tokens: Number(row.cache_write_tokens) || 0,
      reasoning_tokens: Number(row.reasoning_tokens) || 0,
      total_tokens: Number(row.total_tokens) || 0,
    },
    cost_usd: typeof row.cost_usd === "number" ? row.cost_usd : null,
    cost_source: String(row.cost_source || "unavailable"),
    duration_ms: typeof row.duration_ms === "number" ? row.duration_ms : null,
    execution_id:
      typeof row.execution_id === "string" && row.execution_id ? row.execution_id : null,
    workflow_id:
      typeof row.workflow_id === "string" && row.workflow_id ? row.workflow_id : null,
    step_id: typeof row.step_id === "string" && row.step_id ? row.step_id : null,
    chat_deleted: Number(row.chat_deleted) === 1,
  }));
}

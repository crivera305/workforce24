import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { encryptField, readEncryptedJsonFile, readField } from "../data-crypto.js";
import { currentTeamId, memberChatsDir } from "../paths.js";
import { getDbEntry } from "./store.js";
import type { ChatSummaryRow } from "../types.js";

// ---------------------------------------------------------------------------
// Chat summaries index (avoids parsing full chat transcripts on list)
// ---------------------------------------------------------------------------

type ChatSessionLike = {
  id: string;
  member_id: string;
  title: string;
  created_at: string;
  updated_at: string;
  source?: string;
  execution_id?: string | null;
  workflow_id?: string | null;
  messages?: Array<{ execution_id?: string | null; workflow_id?: string | null }>;
};

function extractChatSummary(chat: ChatSessionLike): ChatSummaryRow {
  const messages = Array.isArray(chat.messages) ? chat.messages : [];
  const msgExecId =
    messages.find((m) => typeof m.execution_id === "string" && m.execution_id.trim())
      ?.execution_id || null;
  const executionId = chat.execution_id || msgExecId || null;
  const msgWfId =
    messages.find((m) => typeof m.workflow_id === "string" && m.workflow_id.trim())
      ?.workflow_id || null;
  const workflowId = chat.workflow_id || msgWfId || null;
  return {
    id: chat.id,
    title: chat.title || "New chat",
    created_at: chat.created_at,
    updated_at: chat.updated_at,
    message_count: messages.length,
    source: chat.source || (executionId ? "workflow" : "chat"),
    execution_id: executionId,
    workflow_id: workflowId,
  };
}

export function upsertChatSummaryInDb(
  memberId: string,
  chat: ChatSessionLike,
  mtimeMs = Date.now(),
  teamId: string = currentTeamId(),
): void {
  const entry = getDbEntry(teamId);
  const summary = extractChatSummary(chat);
  entry.db
    .prepare(
      `INSERT INTO chat_summaries (
         member_id, chat_id, title, created_at, updated_at,
         message_count, source, execution_id, workflow_id, mtime_ms
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(member_id, chat_id) DO UPDATE SET
         title = excluded.title,
         created_at = excluded.created_at,
         updated_at = excluded.updated_at,
         message_count = excluded.message_count,
         source = excluded.source,
         execution_id = excluded.execution_id,
         workflow_id = excluded.workflow_id,
         mtime_ms = excluded.mtime_ms`,
    )
    .run(
      memberId,
      summary.id,
      encryptField(summary.title),
      summary.created_at,
      summary.updated_at,
      summary.message_count,
      summary.source,
      summary.execution_id,
      summary.workflow_id,
      mtimeMs,
    );
  // Keep cached directory mtime fresh after our own write.
  const root = memberChatsDir(memberId, teamId);
  if (existsSync(root)) {
    try {
      entry.chatDirMtime.set(memberId, statSync(root).mtimeMs);
    } catch {
      // ignore
    }
  }
}

export function deleteChatSummaryFromDb(
  memberId: string,
  chatId: string,
  teamId: string = currentTeamId(),
): void {
  const entry = getDbEntry(teamId);
  entry.db
    .prepare("DELETE FROM chat_summaries WHERE member_id = ? AND chat_id = ?")
    .run(memberId, chatId);
}

/**
 * Return lightweight chat metadata for a member without reading/parsing full
 * chat transcripts. Syncs incrementally from disk only when the member's
 * `chats/` directory mtime changes (or on first read in this process).
 */
export function listChatSummariesFromDb(
  memberId: string,
  teamId: string = currentTeamId(),
): ChatSummaryRow[] {
  const entry = getDbEntry(teamId);
  const root = memberChatsDir(memberId, teamId);

  if (existsSync(root)) {
    let dirMtime = 0;
    try {
      dirMtime = statSync(root).mtimeMs;
    } catch {
      dirMtime = 0;
    }
    const lastSeen = entry.chatDirMtime.get(memberId);
    if (lastSeen === undefined || lastSeen !== dirMtime) {
      const existingRows = entry.db
        .prepare("SELECT chat_id, mtime_ms FROM chat_summaries WHERE member_id = ?")
        .all(memberId) as Array<{ chat_id: string; mtime_ms: number }>;
      const knownMtime = new Map(existingRows.map((r) => [r.chat_id, Number(r.mtime_ms) || 0]));

      const files = readdirSync(root).filter((f) => f.endsWith(".json"));
      const diskIds = new Set<string>();

      entry.db.exec("BEGIN");
      try {
        for (const f of files) {
          const full = join(root, f);
          let stMtime = 0;
          try {
            stMtime = statSync(full).mtimeMs;
          } catch {
            continue;
          }
          const chatId = f.slice(0, -".json".length);
          diskIds.add(chatId);
          if (knownMtime.get(chatId) === stMtime) continue;
          try {
            const parsed = readEncryptedJsonFile<ChatSessionLike>(full);
            if (!parsed?.id) continue;
            const summary = extractChatSummary(parsed);
            entry.db
              .prepare(
                `INSERT INTO chat_summaries (
                   member_id, chat_id, title, created_at, updated_at,
                   message_count, source, execution_id, workflow_id, mtime_ms
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(member_id, chat_id) DO UPDATE SET
                   title = excluded.title,
                   created_at = excluded.created_at,
                   updated_at = excluded.updated_at,
                   message_count = excluded.message_count,
                   source = excluded.source,
                   execution_id = excluded.execution_id,
                   workflow_id = excluded.workflow_id,
                   mtime_ms = excluded.mtime_ms`,
              )
              .run(
                memberId,
                summary.id,
                encryptField(summary.title),
                summary.created_at,
                summary.updated_at,
                summary.message_count,
                summary.source,
                summary.execution_id,
                summary.workflow_id,
                stMtime,
              );
          } catch {
            // Skip malformed chat file.
          }
        }
        // Prune rows whose files were removed from disk.
        for (const id of knownMtime.keys()) {
          if (!diskIds.has(id)) {
            entry.db
              .prepare("DELETE FROM chat_summaries WHERE member_id = ? AND chat_id = ?")
              .run(memberId, id);
          }
        }
        entry.db.exec("COMMIT");
      } catch (err) {
        entry.db.exec("ROLLBACK");
        throw err;
      }
      entry.chatDirMtime.set(memberId, dirMtime);
    }
  } else {
    entry.db.prepare("DELETE FROM chat_summaries WHERE member_id = ?").run(memberId);
  }

  const rows = entry.db
    .prepare(
      `SELECT chat_id, title, created_at, updated_at, message_count, source, execution_id, workflow_id
       FROM chat_summaries
       WHERE member_id = ?
       ORDER BY updated_at DESC`,
    )
    .all(memberId) as Array<{
    chat_id: string;
    title: string;
    created_at: string;
    updated_at: string;
    message_count: number;
    source: string;
    execution_id: string | null;
    workflow_id: string | null;
  }>;

  return rows.map((r) => ({
    id: r.chat_id,
    title: readField(r.title),
    created_at: r.created_at,
    updated_at: r.updated_at,
    message_count: Number(r.message_count) || 0,
    source: r.source || "chat",
    execution_id: r.execution_id ?? null,
    workflow_id: r.workflow_id ?? null,
  }));
}

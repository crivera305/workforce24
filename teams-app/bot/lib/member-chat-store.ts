import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildReplyTldr } from "./reply-tldr.js";
import { ensureMemberWorkspace, memberChatsDir } from "./paths.js";
import { getMemberDetail } from "./team.js";
import {
  deleteChatSummaryFromDb,
  listChatSummariesFromDb,
  markChatTurnsDeletedInDb,
  syncChatTurnsToDb,
  upsertChatSummaryInDb,
  type ChatSummaryRow,
} from "./runtime-db.js";
import type { ChatAttribution, ChatSession } from "./member-chat-types.js";

function chatsRoot(memberId: string): string {
  return memberChatsDir(memberId);
}

function chatPath(memberId: string, chatId: string): string {
  return join(chatsRoot(memberId), `${chatId}.json`);
}

export function piSessionPath(memberId: string, chatId: string): string {
  return join(chatsRoot(memberId), `${chatId}.pi.jsonl`);
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), "utf8");
  renameSync(tmp, path);
}

function newChatId(): string {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
  const rand = Math.random().toString(36).slice(2, 6);
  return `chat-${stamp}-${rand}`;
}

export function listChats(memberId: string): ChatSession[] {
  const root = chatsRoot(memberId);
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(root, f), "utf8")) as ChatSession)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export function listChatSummaries(memberId: string): ChatSummaryRow[] {
  return listChatSummariesFromDb(memberId);
}

export function getChat(memberId: string, chatId: string): ChatSession {
  const path = chatPath(memberId, chatId);
  if (!existsSync(path)) {
    throw new Error(`Unknown chat "${chatId}" for member "${memberId}".`);
  }
  const chat = JSON.parse(readFileSync(path, "utf8")) as ChatSession;
  // Backfill TL;DRs for older long assistant replies saved before voice TL;DRs.
  for (const message of chat.messages || []) {
    if (message.role !== "assistant" || typeof message.tldr === "string") continue;
    const tldr = buildReplyTldr(message.content);
    if (tldr) message.tldr = tldr;
  }
  return chat;
}

/** Validate a chat id so deletes/reads cannot escape the member chats directory. */
function isValidChatId(chatId: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(chatId);
}

/**
 * Delete a chat transcript file and remove its search index entry. AI turn
 * analytics (tokens/cost) are preserved in the durable ledger so deleting a
 * chat never erases historical usage reports, logs, or cost.
 */
export function deleteChat(memberId: string, chatId: string): { deleted: true; id: string } {
  const id = String(chatId || "").trim();
  if (!isValidChatId(id)) {
    throw new Error(`Invalid chat id "${chatId}".`);
  }
  const path = chatPath(memberId, id);
  if (!existsSync(path)) {
    throw new Error(`Unknown chat "${id}" for member "${memberId}".`);
  }
  // Capture any turns saved before the ledger existed (or by older code)
  // before removing the transcript.
  try {
    const chat = JSON.parse(readFileSync(path, "utf8")) as ChatSession;
    syncChatTurnsToDb(memberId, chat);
  } catch {
    // Best-effort: an unreadable transcript has no recoverable analytics.
  }
  rmSync(path, { force: true });
  rmSync(piSessionPath(memberId, id), { force: true });
  deleteChatSummaryFromDb(memberId, id);
  markChatTurnsDeletedInDb(memberId, id);
  return { deleted: true, id };
}

export function saveChat(memberId: string, chat: ChatSession): void {
  writeJson(chatPath(memberId, chat.id), chat);
  upsertChatSummaryInDb(memberId, chat);
  syncChatTurnsToDb(memberId, chat);
}

export function createChat(memberId: string, attribution?: ChatAttribution): ChatSession {
  getMemberDetail(memberId);
  ensureMemberWorkspace(memberId);
  const now = new Date().toISOString();
  const chat: ChatSession = {
    id: newChatId(),
    member_id: memberId,
    agent_id: null,
    title: "New chat",
    created_at: now,
    updated_at: now,
    messages: [],
    ...(attribution?.execution_id ? { execution_id: attribution.execution_id } : {}),
    ...(attribution?.workflow_id ? { workflow_id: attribution.workflow_id } : {}),
    source: attribution?.source || (attribution?.execution_id ? "workflow" : "chat"),
  };
  saveChat(memberId, chat);
  return chat;
}

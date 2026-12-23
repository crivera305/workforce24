import { getMemberDetail } from "./team.js";
import { listChats } from "./member-chat-store.js";
import { listMemberLogs } from "./member-logs.js";

const MAX_CALL_VALUE_CHARS = 4000;
const MAX_CALLS = 400;
const MAX_EVENTS = 200;
const WORKSPACE_BUILTINS = new Set(["read", "write", "edit", "bash", "grep", "find", "ls"]);

export type MemberToolCallRecord = {
  id: string;
  at: string;
  name: string;
  ok: boolean;
  app_id: string;
  tool_id: string | null;
  chat_id: string | null;
  chat_title: string | null;
  source: string;
  input?: unknown;
  output?: unknown;
};

export type MemberToolEventRecord = {
  id: string;
  at: string;
  level: string;
  source: string;
  message: string;
  app_id: string;
  chat_id?: string | null;
  details?: Record<string, unknown>;
};

export type MemberToolActivity = {
  member_id: string;
  generated_at: string;
  summary: {
    total_calls: number;
    ok_calls: number;
    failed_calls: number;
    unique_tools: number;
    chat_count: number;
  };
  calls: MemberToolCallRecord[];
  events: MemberToolEventRecord[];
};

function compactValue(value: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  try {
    const serialized = typeof value === "string" ? value : JSON.stringify(value);
    if (!serialized) return undefined;
    if (serialized.length <= MAX_CALL_VALUE_CHARS) return value;
    return `${serialized.slice(0, MAX_CALL_VALUE_CHARS)}… (truncated)`;
  } catch {
    return undefined;
  }
}

function candidateStrings(value: string | null | undefined): string[] {
  return [String(value || "").trim().toLowerCase()].filter(Boolean);
}

function matchAppId(
  appIds: string[],
  candidates: string[],
  details?: Record<string, unknown>,
): string | null {
  const explicit = String(details?.app_id || details?.app || "").trim().toLowerCase();
  if (explicit && appIds.includes(explicit)) return explicit;
  for (const candidate of candidates) {
    for (const appId of appIds) {
      if (
        candidate === appId ||
        candidate.startsWith(`${appId}.`) ||
        candidate.startsWith(`${appId}_`) ||
        candidate.startsWith(`${appId}:`) ||
        candidate.startsWith(`${appId}/`)
      ) {
        return appId;
      }
    }
  }
  return null;
}

function inferLogAppId(
  log: { source: string; details?: Record<string, unknown> },
  appIds: string[],
): string | null {
  const details = log.details || {};
  const candidates = [
    ...candidateStrings(log.source),
    ...candidateStrings(typeof details.tool === "string" ? details.tool : ""),
    ...candidateStrings(typeof details.tool_name === "string" ? details.tool_name : ""),
    ...candidateStrings(typeof details.tool_id === "string" ? details.tool_id : ""),
    ...candidateStrings(typeof details.source === "string" ? details.source : ""),
  ];
  const matched = matchAppId(appIds, candidates, details);
  if (matched) return matched;

  const source = String(log.source || "").toLowerCase();
  if (
    source.startsWith("workspace") ||
    source.includes("sandbox") ||
    source.startsWith("harness") ||
    WORKSPACE_BUILTINS.has(source)
  ) {
    return "workspace";
  }
  if (Array.isArray(details.tool_calls)) {
    for (const item of details.tool_calls) {
      const name = String((item as { name?: unknown })?.name || "").toLowerCase();
      if (WORKSPACE_BUILTINS.has(name)) return "workspace";
    }
  }
  return null;
}

/**
 * Build the member Apps & Tools dashboard activity feed from durable chat
 * transcripts and member logs. The frontend maps tool call names to individual
 * app tools and combines this with the member detail + integration status.
 */
export function getMemberToolActivity(memberId: string): MemberToolActivity {
  const detail = getMemberDetail(memberId);
  const appIds = (detail.apps || []).map((app) => String(app.id)).filter(Boolean);
  const calls: MemberToolCallRecord[] = [];
  let chatCount = 0;

  for (const chat of listChats(memberId)) {
    chatCount += 1;
    const messages = Array.isArray(chat.messages) ? chat.messages : [];
    for (let messageIndex = 0; messageIndex < messages.length; messageIndex += 1) {
      const message = messages[messageIndex];
      const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
      for (let callIndex = 0; callIndex < toolCalls.length; callIndex += 1) {
        const call = toolCalls[callIndex];
        const name = String(call?.name || "").trim();
        if (!name) continue;
        const normalized = name.toLowerCase();
        const appId = matchAppId(appIds, [normalized]) || "workspace";
        calls.push({
          id: call.id || `${chat.id}:${messageIndex}:${callIndex}`,
          at: String(message.at || chat.updated_at || chat.created_at || ""),
          name,
          ok: call.ok !== false && call.status !== "error",
          app_id: appId,
          tool_id: null,
          chat_id: chat.id || null,
          chat_title: chat.title || null,
          source: String(chat.source || "chat"),
          input: compactValue(call.input),
          output: compactValue(call.output),
        });
      }
    }
  }

  calls.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const okCalls = calls.filter((call) => call.ok).length;
  const uniqueTools = new Set(calls.map((call) => call.name)).size;

  const events: MemberToolEventRecord[] = [];
  for (const entry of listMemberLogs(memberId, 400)) {
    const appId = inferLogAppId(entry, appIds);
    if (!appId) continue;
    const details = entry.details || {};
    events.push({
      id: entry.id,
      at: entry.at,
      level: entry.level,
      source: entry.source,
      message: entry.message,
      app_id: appId,
      chat_id: typeof details.chat_id === "string" ? details.chat_id : null,
      details,
    });
    if (events.length >= MAX_EVENTS) break;
  }

  return {
    member_id: memberId,
    generated_at: new Date().toISOString(),
    summary: {
      total_calls: calls.length,
      ok_calls: okCalls,
      failed_calls: calls.length - okCalls,
      unique_tools: uniqueTools,
      chat_count: chatCount,
    },
    calls: calls.slice(0, MAX_CALLS),
    events,
  };
}

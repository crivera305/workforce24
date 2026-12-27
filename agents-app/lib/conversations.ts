import { CREDIT_COSTS } from "./config.js";
import { getRosterRole } from "./catalog.js";
import { agentNameFor } from "./workspace.js";
import {
  pushActivity,
  readWorkspace,
  writeWorkspace,
  type WorkspaceMeta,
} from "./store.js";
import {
  chargeCredits,
  ensureWorkspaceTeam,
  requireCredits,
  syncWorkspacePlatformProvider,
} from "./workspace.js";
import { withTeam } from "../../teams-app/bot/lib/paths.js";
import {
  createChat,
  getChat,
  listChats,
  sendChatMessage,
  type ChatMessage,
  type ChatSession,
  type ChatStreamEvent,
} from "../../teams-app/bot/lib/member-chat.js";
import { memberExists } from "../../teams-app/bot/lib/team/members.js";
import { ApiError, badRequest, notFound } from "./http.js";

export type ChatSlot =
  | { kind: "agent"; memberId: string }
  | { kind: "automation"; automationId: string };

function chatExistsInStore(memberId: string, chatId: string | null | undefined): boolean {
  if (!chatId) return false;
  try {
    return listChats(memberId).some((chat) => chat.id === chatId);
  } catch {
    return false;
  }
}

function findMemberChat(meta: WorkspaceMeta, memberId: string, stored: string | null): ChatSession | null {
  return withTeam(meta.id, () => {
    if (chatExistsInStore(memberId, stored)) {
      return getChat(memberId, stored!);
    }
    // Recovery: pick the newest existing chat when our pointer is stale.
    const chats = listChats(memberId);
    return chats[0] ?? null;
  });
}

function createMemberChat(meta: WorkspaceMeta, memberId: string): ChatSession {
  return withTeam(meta.id, () => createChat(memberId, { source: "chat" }));
}

/**
 * Resolve (or create) the persistent chat for an agent, the team room, or an
 * automation, keeping the WorkspaceMeta pointer in sync.
 */
export function ensureChatForSlot(meta: WorkspaceMeta, slot: ChatSlot): ChatSession {
  ensureWorkspaceTeam(meta);
  let memberId: string;
  let stored: string | null;
  let setPointer: (chatId: string) => void;
  if (slot.kind === "agent") {
    memberId = slot.memberId;
    if (!meta.agents.includes(memberId)) {
      throw notFound(`Agent "${memberId}" is not hired in this workspace.`, "not_hired");
    }
    stored = meta.chats[memberId] ?? null;
    setPointer = (chatId) => {
      meta.chats[memberId] = chatId;
    };
  } else {
    const aut = meta.automations.find((a) => a.id === slot.automationId);
    if (!aut) throw notFound("Automation not found.", "automation_missing");
    memberId = aut.agent;
    stored = aut.chat_id;
    setPointer = (chatId) => {
      aut.chat_id = chatId;
    };
  }

  const memberReady = withTeam(meta.id, () => memberExists(memberId));
  if (!memberReady) {
    throw notFound(`Member "${memberId}" is not provisioned. Hire the agent again.`, "member_missing");
  }

  const existing = findMemberChat(meta, memberId, stored);
  if (existing) {
    if (existing.id !== stored) {
      setPointer(existing.id);
      writeWorkspace(meta);
    }
    return existing;
  }
  const chat = createMemberChat(meta, memberId);
  setPointer(chat.id);
  writeWorkspace(meta);
  return chat;
}

export function chatView(chat: ChatSession): {
  id: string;
  memberId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: Array<{
    role: "user" | "assistant";
    content: string;
    at: string;
    tldr?: string;
    toolCalls?: Array<{ name: string; status?: string }>;
    analytics?: { provider?: string; model?: string; duration_ms?: number; cost_usd?: number | null };
  }>;
} {
  return {
    id: chat.id,
    memberId: chat.member_id,
    title: chat.title,
    createdAt: chat.created_at,
    updatedAt: chat.updated_at,
    messages: chat.messages.map((m: ChatMessage) => ({
      role: m.role,
      content: m.content,
      at: m.at,
      ...(m.tldr ? { tldr: m.tldr } : {}),
      ...(m.tool_calls?.length
        ? {
            toolCalls: m.tool_calls.map((tc) => ({
              name: String((tc as { name?: unknown }).name ?? "tool"),
              status: "done",
            })),
          }
        : {}),
      ...(m.analytics
        ? {
            analytics: {
              provider: m.analytics.provider,
              model: m.analytics.model,
              duration_ms: m.analytics.duration_ms,
              cost_usd: m.analytics.cost_usd,
            },
          }
        : {}),
    })),
  };
}

export function resetChatForSlot(meta: WorkspaceMeta, slot: ChatSlot): ChatSession {
  ensureWorkspaceTeam(meta);
  let memberId: string;
  if (slot.kind === "agent") {
    if (!meta.agents.includes(slot.memberId)) {
      throw notFound(`Agent "${slot.memberId}" is not hired in this workspace.`, "not_hired");
    }
    memberId = slot.memberId;
  } else {
    const aut = meta.automations.find((a) => a.id === slot.automationId);
    if (!aut) throw notFound("Automation not found.", "automation_missing");
    memberId = aut.agent;
  }
  if (!withTeam(meta.id, () => memberExists(memberId))) {
    throw notFound(`Member "${memberId}" is not provisioned.`, "member_missing");
  }
  const chat = createMemberChat(meta, memberId);
  if (slot.kind === "agent") meta.chats[memberId] = chat.id;
  else {
    const aut = meta.automations.find((a) => a.id === slot.automationId)!;
    aut.chat_id = chat.id;
  }
  writeWorkspace(meta);
  return chat;
}

export type SendTurnResult = {
  chat: ChatSession;
  credits: number;
  charged: number;
};

/**
 * Run a real member chat turn through the Teams runtime: SSE events stream to
 * `onEvent`; credits are charged on success and logged to the activity feed.
 */
export async function sendTurn(args: {
  meta: WorkspaceMeta;
  memberId: string;
  chatId: string;
  message: string;
  cost: number;
  onEvent?: (event: ChatStreamEvent) => void;
  activityLabel: string;
}): Promise<SendTurnResult> {
  const { meta, memberId, chatId, message } = args;
  const text = String(message ?? "").trim();
  if (!text) throw badRequest("Write a message first.", "empty_message");
  if (text.length > 20_000) throw badRequest("Message is too long.", "message_too_long");
  requireCredits(meta, args.cost, args.activityLabel);
  syncWorkspacePlatformProvider(meta);

  let chat: ChatSession;
  try {
    chat = await withTeam(meta.id, () =>
      sendChatMessage(memberId, chatId, text, { onEvent: args.onEvent }),
    );
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const lower = raw.toLowerCase();
    const providerMissing =
      /not available \(not configured|disabled in team settings|ai provider .*not configured|no ai provider/.test(
        lower,
      ) ||
      /local model .* is not loaded|splash is not running|model cannot be empty/.test(lower);
    if (providerMissing) {
      throw new ApiError(
        503,
        "The platform AI provider is unavailable right now. Please try again shortly or contact Workforce24 support.",
        "provider_not_configured",
      );
    }
    throw err;
  }
  // sendChatMessage persists; charge against the freshest meta snapshot.
  const fresh = readWorkspace(meta.id) ?? meta;
  chargeCredits(fresh, args.cost);
  pushActivity(fresh, `${args.activityLabel} · ${args.cost} credits`);
  writeWorkspace(fresh);
  return { chat, credits: fresh.credits, charged: args.cost };
}

export function agentChatCost(): number {
  return CREDIT_COSTS.agent_chat;
}

export function automationRunCost(): number {
  return CREDIT_COSTS.automation_run;
}

export function displayNameForMember(memberId: string, meta?: WorkspaceMeta): string {
  if (meta) return agentNameFor(meta, memberId);
  return getRosterRole(memberId)?.name ?? memberId;
}

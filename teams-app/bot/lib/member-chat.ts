import type { AiStepAnalytics } from "./ai-analytics.js";
import { appendMemberLog } from "./member-logs.js";
import { buildReplyTldr } from "./reply-tldr.js";
import { ensureMemberWorkspace } from "./paths.js";
import { runPluginAfterMemberTurn, tryPluginHostChat } from "./app-registry.js";
import { isResumableCursorAgentId } from "./harness/cursor-adapter.js";
import { buildHostToolCall, runMemberReply } from "./member-chat-runtime.js";
import { getChat, saveChat } from "./member-chat-store.js";
import { withSpan } from "./observability/tracing.js";
import {
  formatChatAttachmentPromptContext,
  normalizeChatAttachments,
  type RawChatAttachment,
} from "./chat-attachments.js";
import type {
  ChatAttribution,
  ChatStreamEvent,
  ChatToolCall,
} from "./member-chat-types.js";

export type {
  ChatAttachment,
  ChatAttribution,
  ChatMessage,
  ChatSession,
  ChatStreamEvent,
  ChatToolCall,
} from "./member-chat-types.js";
export {
  createAutomationChat,
  createChat,
  deleteChat,
  getChat,
  listChats,
  listChatSummaries,
} from "./member-chat-store.js";
export { getMemberAnalytics } from "./member-analytics.js";
export { buildMemberContext } from "./member-prompt.js";

type SendChatMessageOptions = {
  skipHostShortcuts?: boolean;
  provider?: string | null;
  model?: string | null;
  workingDirectory?: string | null;
  /** Browser-facing Teams UI origin, when the turn came from the web chat. */
  origin?: string | null;
  attachments?: RawChatAttachment[];
  onEvent?: (event: ChatStreamEvent) => void;
} & ChatAttribution;

// Turns are serialized per chat: the Pi transcript and the chat JSON file are
// shared mutable state, and concurrent turns (rapid Slack follow-ups, double
// submits) used to race and corrupt the session file.
const chatTurnQueues = new Map<string, Promise<unknown>>();

export function sendChatMessage(
  memberId: string,
  chatId: string,
  message: string,
  options?: SendChatMessageOptions,
): Promise<import("./member-chat-types.js").ChatSession> {
  const key = `${memberId}:${chatId}`;
  const previous = chatTurnQueues.get(key) ?? Promise.resolve();
  const next = previous
    .catch(() => undefined)
    .then(() => sendChatMessageNow(memberId, chatId, message, options));
  chatTurnQueues.set(key, next);
  const cleanup = () => {
    if (chatTurnQueues.get(key) === next) chatTurnQueues.delete(key);
  };
  void next.then(cleanup, cleanup);
  return next;
}

async function sendChatMessageNow(
  memberId: string,
  chatId: string,
  message: string,
  options?: SendChatMessageOptions,
): Promise<import("./member-chat-types.js").ChatSession> {
  const text = message.trim();
  const attachments = normalizeChatAttachments(memberId, options?.attachments);
  if (!text && !attachments.length) throw new Error("message is required");

  ensureMemberWorkspace(memberId);
  const chat = getChat(memberId, chatId);
  const now = new Date().toISOString();
  const executionId = options?.execution_id || chat.execution_id || null;
  const workflowId = options?.workflow_id || chat.workflow_id || null;
  const stepId = options?.step_id || null;
  if (executionId && !chat.execution_id) chat.execution_id = executionId;
  if (workflowId && !chat.workflow_id) chat.workflow_id = workflowId;
  if (options?.source && !chat.source) chat.source = options.source;
  else if (executionId && !chat.source) chat.source = "workflow";
  chat.messages.push({
    role: "user",
    content: text,
    at: now,
    ...(attachments.length ? { attachments } : {}),
    ...(executionId ? { execution_id: executionId } : {}),
    ...(workflowId ? { workflow_id: workflowId } : {}),
    ...(stepId ? { step_id: stepId } : {}),
  });
  if (chat.title === "New chat") {
    chat.title = (text || attachments[0]?.name || "Image chat").slice(0, 72);
  }

  appendMemberLog(memberId, {
    level: "info",
    source: "chat",
    message: "Received user message",
    details: {
      chat_id: chatId,
      text: text.slice(0, 500),
      ...(attachments.length ? { attachments: attachments.map((att) => att.path) } : {}),
      ...(executionId ? { execution_id: executionId } : {}),
      ...(workflowId ? { workflow_id: workflowId } : {}),
      ...(stepId ? { step_id: stepId } : {}),
    },
  });

  options?.onEvent?.({ type: "status", status: "thinking" });

  const attachmentContext = formatChatAttachmentPromptContext(attachments);
  const modelMessage = attachmentContext
    ? text
      ? `${text}\n\n${attachmentContext}`
      : `The user attached ${attachments.length === 1 ? "an image" : "images"} without an additional message.\n\n${attachmentContext}`
    : text;

  let reply: string;
  let agentId: string;
  let analytics: AiStepAnalytics | undefined;
  let fallbackFrom: { provider: string; model: string } | undefined;
  let toolCalls: ChatToolCall[] = [];
  try {
    const hosted = options?.skipHostShortcuts || attachments.length > 0
      ? null
      : await tryPluginHostChat({
          memberId,
          message: text,
          history: chat.messages,
        });
    if (hosted) {
      reply = hosted.reply;
      agentId = hosted.agentId;
      const hostToolCall = buildHostToolCall(hosted.agentId, text, hosted.reply);
      toolCalls = [hostToolCall];
      options?.onEvent?.({ type: "tool_call", tool_call: hostToolCall });
    } else {
      const result = await withSpan(
        "member.chat.turn",
        () =>
          runMemberReply({
            memberId,
            chat,
            userMessage: modelMessage,
            attachments,
            provider: options?.provider || null,
            model: options?.model || null,
            workingDirectory: options?.workingDirectory || null,
            origin: options?.origin || null,
            onEvent: options?.onEvent,
          }),
        {
          "member.id": memberId,
          "chat.id": chatId,
          ...(executionId ? { "execution.id": executionId } : {}),
          ...(workflowId ? { "workflow.id": workflowId } : {}),
        },
      );
      reply = result.reply;
      agentId = result.agentId;
      if ("analytics" in result) {
        analytics = result.analytics as AiStepAnalytics | undefined;
      }
      fallbackFrom = result.fallback_from;
      if (Array.isArray(result.toolCalls) && result.toolCalls.length > 0) {
        toolCalls = result.toolCalls;
      }
    }
  } catch (err) {
    appendMemberLog(memberId, {
      level: "error",
      source: "chat",
      message: err instanceof Error ? err.message : String(err),
      details: { chat_id: chatId },
    });
    throw err;
  }

  appendMemberLog(memberId, {
    level: "action",
    source: agentId.startsWith("host:") ? agentId : "chat.reply",
    message: "Produced reply",
    details: {
      chat_id: chatId,
      agent_id: agentId,
      reply: reply.slice(0, 500),
      ...(toolCalls.length ? { tool_calls: toolCalls.map((t) => ({ name: t.name, ok: t.ok })) } : {}),
      ...(executionId ? { execution_id: executionId } : {}),
      ...(workflowId ? { workflow_id: workflowId } : {}),
      ...(stepId ? { step_id: stepId } : {}),
      ...(analytics ? { analytics } : {}),
      ...(fallbackFrom ? { fallback_from: fallbackFrom } : {}),
    },
  });

  // Host actuations are not Cursor agent ids — keep the prior resumable id.
  if (agentId.startsWith("host:")) {
    if (!isResumableCursorAgentId(chat.agent_id)) chat.agent_id = null;
  } else if (isResumableCursorAgentId(agentId)) {
    chat.agent_id = agentId;
  } else {
    chat.agent_id = agentId;
  }
  const replyTldr = buildReplyTldr(reply);
  chat.messages.push({
    role: "assistant",
    content: reply,
    at: new Date().toISOString(),
    ...(replyTldr ? { tldr: replyTldr } : {}),
    ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
    ...(analytics ? { analytics } : {}),
    ...(fallbackFrom ? { fallback_from: fallbackFrom } : {}),
    ...(executionId ? { execution_id: executionId } : {}),
    ...(workflowId ? { workflow_id: workflowId } : {}),
    ...(stepId ? { step_id: stepId } : {}),
  });
  chat.updated_at = new Date().toISOString();
  saveChat(memberId, chat);

  // Give app plugins a chance to run post-turn hooks on the completed turn.
  try {
    await runPluginAfterMemberTurn({
      memberId,
      chatId,
      userMessage: text,
      reply,
      at: chat.messages[chat.messages.length - 1]?.at ?? new Date().toISOString(),
      toolCalls: toolCalls.map((t) => ({
        name: t.name,
        ok: t.ok,
        ...(t.input !== undefined ? { input: t.input } : {}),
        ...(t.output !== undefined ? { output: t.output } : {}),
      })),
      executionId,
      workflowId,
      stepId,
      source: chat.source ?? null,
    });
  } catch (err) {
    appendMemberLog(memberId, {
      level: "error",
      source: "chat.memory",
      message: err instanceof Error ? err.message : String(err),
      details: { chat_id: chatId },
    });
  }
  return chat;
}

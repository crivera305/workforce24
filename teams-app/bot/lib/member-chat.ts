import type { AiStepAnalytics } from "./ai-analytics.js";
import { appendMemberLog } from "./member-logs.js";
import { buildReplyTldr } from "./reply-tldr.js";
import { ensureMemberWorkspace } from "./paths.js";
import { runPluginAfterMemberTurn, tryPluginHostChat } from "./app-registry.js";
import { isResumableCursorAgentId } from "./harness/cursor-adapter.js";
import { buildHostToolCall, runMemberReply } from "./member-chat-runtime.js";
import { getChat, saveChat } from "./member-chat-store.js";
import type {
  ChatAttribution,
  ChatStreamEvent,
  ChatToolCall,
} from "./member-chat-types.js";

export type {
  ChatAttribution,
  ChatMessage,
  ChatSession,
  ChatStreamEvent,
  ChatToolCall,
} from "./member-chat-types.js";
export {
  createChat,
  deleteChat,
  getChat,
  listChats,
  listChatSummaries,
} from "./member-chat-store.js";
export { getMemberAnalytics } from "./member-analytics.js";
export { buildMemberContext } from "./member-prompt.js";

export async function sendChatMessage(
  memberId: string,
  chatId: string,
  message: string,
  options?: {
    skipHostShortcuts?: boolean;
    provider?: string | null;
    model?: string | null;
    workingDirectory?: string | null;
    onEvent?: (event: ChatStreamEvent) => void;
  } & ChatAttribution,
): Promise<import("./member-chat-types.js").ChatSession> {
  const text = message.trim();
  if (!text) throw new Error("message is required");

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
    ...(executionId ? { execution_id: executionId } : {}),
    ...(workflowId ? { workflow_id: workflowId } : {}),
    ...(stepId ? { step_id: stepId } : {}),
  });
  if (chat.title === "New chat") {
    chat.title = text.slice(0, 72);
  }

  appendMemberLog(memberId, {
    level: "info",
    source: "chat",
    message: "Received user message",
    details: {
      chat_id: chatId,
      text: text.slice(0, 500),
      ...(executionId ? { execution_id: executionId } : {}),
      ...(workflowId ? { workflow_id: workflowId } : {}),
      ...(stepId ? { step_id: stepId } : {}),
    },
  });

  options?.onEvent?.({ type: "status", status: "thinking" });

  let reply: string;
  let agentId: string;
  let analytics: AiStepAnalytics | undefined;
  let toolCalls: ChatToolCall[] = [];
  try {
    const hosted = options?.skipHostShortcuts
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
      const result = await runMemberReply({
        memberId,
        chat,
        userMessage: text,
        provider: options?.provider || null,
        model: options?.model || null,
        workingDirectory: options?.workingDirectory || null,
        onEvent: options?.onEvent,
      });
      reply = result.reply;
      agentId = result.agentId;
      if ("analytics" in result) {
        analytics = result.analytics as AiStepAnalytics | undefined;
      }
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
    ...(executionId ? { execution_id: executionId } : {}),
    ...(workflowId ? { workflow_id: workflowId } : {}),
    ...(stepId ? { step_id: stepId } : {}),
  });
  chat.updated_at = new Date().toISOString();
  saveChat(memberId, chat);

  // Give app plugins a chance to learn from the completed turn (e.g. Notion memory).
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

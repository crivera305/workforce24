import type { AiStepAnalytics } from "./ai-analytics.js";
import type { HarnessEvent, HarnessToolCall } from "./harness/types.js";

export type ChatToolCall = HarnessToolCall;
export type ChatStreamEvent = HarnessEvent;

export type ChatAttachment = {
  id: string;
  /** Original display filename. */
  name: string;
  /** Workspace-relative path inside the member workspace. */
  path: string;
  mime: string;
  size: number;
};

export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  at: string;
  /** Uploaded images/files attached to this user message. */
  attachments?: ChatAttachment[];
  /** Concise TL;DR spoken by chat voice (and shown at the top of long replies). */
  tldr?: string;
  tool_calls?: ChatToolCall[];
  analytics?: AiStepAnalytics;
  /** Configured provider/model when provider fallback produced this reply. */
  fallback_from?: { provider: string; model: string };
  /** Workflow / webhook execution that produced this turn, when known. */
  execution_id?: string | null;
  workflow_id?: string | null;
  step_id?: string | null;
};

export type ChatSession = {
  id: string;
  member_id: string;
  agent_id: string | null;
  title: string;
  created_at: string;
  updated_at: string;
  messages: ChatMessage[];
  /** Originating execution for workflow / webhook chats. */
  execution_id?: string | null;
  workflow_id?: string | null;
  source?: "chat" | "workflow" | "webhook" | "slack" | "automation";
  /**
   * Last agent-level cumulative cost (USD) seen from Cursor `getUsage().cost`.
   * Used to derive per-turn deltas when a per-run cost is unavailable.
   */
  cursor_agent_cost_usd?: number | null;
};

export type ChatAttribution = {
  execution_id?: string | null;
  workflow_id?: string | null;
  step_id?: string | null;
  source?: ChatSession["source"];
};

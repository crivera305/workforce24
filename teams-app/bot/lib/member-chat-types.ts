import type { AiStepAnalytics } from "./ai-analytics.js";
import type { HarnessEvent, HarnessToolCall } from "./harness/types.js";

export type ChatToolCall = HarnessToolCall;
export type ChatStreamEvent = HarnessEvent;

export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  at: string;
  /** Concise TL;DR spoken by chat voice (and shown at the top of long replies). */
  tldr?: string;
  tool_calls?: ChatToolCall[];
  analytics?: AiStepAnalytics;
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
  source?: "chat" | "workflow" | "webhook" | "slack";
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

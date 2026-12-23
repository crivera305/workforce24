import type { AiStepAnalytics } from "../ai-analytics.js";
import type { MemberAppTool } from "../app-plugin.js";
import type { HarnessId, ModelProvider } from "../providers.js";

export type { HarnessId, HarnessSelection } from "../providers.js";

export type HarnessCapabilities = {
  tools: boolean;
  streaming: boolean;
  resume: boolean;
  usage: boolean;
  /** Loads `skillPaths` natively (so skill bodies stay out of the prompt). */
  skills: boolean;
  /** Consumes inline `extensionFactories` (Pi-compatible app extensions). */
  extensions: boolean;
  /** Persists the transcript in `sessionFile` (Pi JSONL). */
  sessionFile: boolean;
};

/** Persisted per-chat state an adapter resumes from or writes back. */
export type HarnessConversationState = {
  /** Provider-native resumable agent id from a prior turn, when any. */
  resumableAgentId?: string | null;
  /** Prior cumulative agent cost in USD for harnesses that meter per agent. */
  previousAgentCostUsd?: number | null;
  /** Called when the adapter records a new cumulative agent cost watermark. */
  onAgentCostUsd?: (usd: number | null) => void;
};

export type HarnessHistoryMessage = {
  role: "user" | "assistant";
  content: string;
};

/** Base64-encoded image attached to the current user turn. */
export type HarnessImage = {
  data: string;
  mimeType: string;
};

export type HarnessToolCall = {
  id?: string;
  name: string;
  ok: boolean;
  status?: "running" | "completed" | "error";
  input?: unknown;
  output?: unknown;
};

export type HarnessEvent =
  | { type: "status"; status: string }
  | { type: "text_delta"; delta: string }
  | { type: "tool_call"; tool_call: HarnessToolCall };

/** Provider connection details resolved by the caller (base URL, local server backend). */
export type HarnessConnection = {
  baseUrl?: string;
  apiKey?: string | null;
  backend?: string;
};

export type HarnessRunArgs = {
  provider: ModelProvider;
  model: string;
  memberId: string;
  memberName: string;
  /** Member instructions + context (persona, skills, memory, workspace summary). */
  systemPrompt: string;
  history: HarnessHistoryMessage[];
  userMessage: string;
  /** Optional image attachments for models/harnesses that accept native image input. */
  userImages?: HarnessImage[];
  workspaceDir: string;
  /** Member app tools exposed to the harness as custom tools. */
  tools: MemberAppTool[];
  /** Include the harness's built-in file/shell tools. Defaults to true. */
  includeWorkspaceTools?: boolean;
  /**
   * Optional transcript file used to resume and persist harness sessions.
   * Omit for an ephemeral session.
   */
  sessionFile?: string;
  /** Optional skill directories (each holding a `SKILL.md`) exposed as harness skills. */
  skillPaths?: string[];
  /** Extra read-only directories the harness may read outside the member workspace. */
  readOnlyPaths?: string[];
  /** Optional extension files exposed to the harness extension loader. */
  extensionPaths?: string[];
  /** Inline harness extension factories (for example app-shipped extensions). */
  extensionFactories?: unknown[];
  connection?: HarnessConnection;
  /** Persisted conversation state (resume id, cost watermark) for multi-turn chats. */
  conversation?: HarnessConversationState;
  timeoutMs: number;
  onEvent?: (event: HarnessEvent) => void;
};

export type HarnessRunResult = {
  reply: string;
  agentId: string;
  toolCalls: HarnessToolCall[];
  analytics: AiStepAnalytics;
  harness: HarnessId;
};

/**
 * One agent execution runtime for member chat (tools, workspace, sessions).
 * Host-side one-shot and Builder tasks share Pi's model runtime instead.
 */
export interface HarnessAdapter {
  id: HarnessId;
  supports(provider: ModelProvider): boolean;
  capabilities: HarnessCapabilities;
  /** Default run timeout when callers do not supply an explicit one. */
  defaultTimeoutMs?: number;
  run(args: HarnessRunArgs): Promise<HarnessRunResult>;
}

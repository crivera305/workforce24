import type { AiStepAnalytics } from "../ai-analytics.js";
import type { MemberAppTool } from "../app-plugin.js";
import type { HarnessId, ModelProvider } from "../providers.js";

export type { HarnessId, HarnessSelection } from "../providers.js";

export type HarnessCapabilities = {
  tools: boolean;
  streaming: boolean;
  resume: boolean;
  usage: boolean;
};

export type HarnessHistoryMessage = {
  role: "user" | "assistant";
  content: string;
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
  run(args: HarnessRunArgs): Promise<HarnessRunResult>;
}

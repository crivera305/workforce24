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
 * One agent execution runtime. Providers are configured with an API mode
 * (direct completions) and a harness mode (tools, workspace, sessions).
 */
export interface HarnessAdapter {
  id: HarnessId;
  supports(provider: ModelProvider): boolean;
  capabilities: HarnessCapabilities;
  run(args: HarnessRunArgs): Promise<HarnessRunResult>;
}

import type {
  StepRunContext,
  TeamSecretStatus,
  WorkflowStep,
  WorkflowStepField,
  WorkflowStepFieldOption,
  WorkflowStepOptionSource,
  WorkflowStepOutputPreset,
  WorkflowStepTypeDef,
} from "./types.js";

// Re-export the workflow step definition types from the canonical contract in ./types.js.
export type {
  StepRunContext,
  WorkflowStepField,
  WorkflowStepFieldOption,
  WorkflowStepOptionSource,
  WorkflowStepOutputPreset,
  WorkflowStepTypeDef,
};

export type MemberAppTool = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (input: Record<string, unknown>) => Promise<unknown>;
};

export type WorkflowExecuteHelpers = {
  configString: (step: WorkflowStep, key: string, ctx: StepRunContext) => string;
  isTruthyWhen: (value: string) => boolean;
  log: (message: string, level?: "info" | "error") => void;
};

export type HostChatHistoryMessage = {
  role: "user" | "assistant";
  content: string;
};

export type HostChatResult = {
  reply: string;
  agentId: string;
};

export type HostChatArgs = {
  memberId: string;
  message: string;
  history: HostChatHistoryMessage[];
};

export type MemberToolBuildContext = {
  memberId: string;
  apps: Array<{
    id: string;
    assignment?: { permissions?: { tools?: string[]; procedures?: string[] } } | null;
  }>;
  secrets: TeamSecretStatus;
};

export type MemberTurnRecord = {
  memberId: string;
  chatId: string;
  userMessage: string;
  reply: string;
  at: string;
  toolCalls?: Array<{ name: string; ok: boolean; input?: unknown; output?: unknown }>;
  executionId?: string | null;
  workflowId?: string | null;
  stepId?: string | null;
  source?: string | null;
};

export type CatalogAppPlugin = {
  id: string;
  /** Lower runs first for host chat shortcuts. */
  chatOrder?: number;
  secretKeys?: string[];
  /** Non-secret values exposed on getSecretStatus as `${key}_VALUE`. */
  publicSecretKeys?: string[];
  workflowSteps?: WorkflowStepTypeDef[];
  executeWorkflowStep?: (
    step: WorkflowStep,
    ctx: StepRunContext,
    helpers: WorkflowExecuteHelpers,
  ) => Promise<unknown | undefined>;
  buildMemberTools?: (ctx: MemberToolBuildContext) => MemberAppTool[];
  tryHostChat?: (args: HostChatArgs) => Promise<HostChatResult | null>;
  memberContextLines?: (memberId: string, message?: string) => string[] | Promise<string[]>;
  /** Best-effort hook after a member finishes a chat or workflow turn. */
  afterMemberTurn?: (turn: MemberTurnRecord) => void | Promise<void>;
};

/**
 * Coerce common phone formats (e.g. "18559342424", "786-217-3303", "+17862173303")
 * into E.164 so users don't have to type a leading "+" in chat.
 */
export function coerceE164PhoneNumber(raw: unknown): string {
  const str = String(raw ?? "").trim();
  if (!str) return "";
  const compact = str.replace(/[\s().-]+/g, "");
  if (/^\+[1-9]\d{6,14}$/.test(compact)) return compact;
  if (/^1\d{10}$/.test(compact)) return `+${compact}`;
  if (/^\d{10}$/.test(compact)) return `+1${compact}`;
  if (/^[1-9]\d{6,14}$/.test(compact)) return `+${compact}`;
  return compact;
}

export function getAppPerms(
  apps: MemberToolBuildContext["apps"],
  appId: string,
): { tools: Set<string>; procedures: Set<string> } | null {
  const assigned = apps.find((a) => a.id === appId);
  if (!assigned) return null;
  return {
    tools: new Set(assigned.assignment?.permissions?.tools || []),
    procedures: new Set(assigned.assignment?.permissions?.procedures || []),
  };
}

export function hasAnyPerm(
  perms: { tools: Set<string>; procedures: Set<string> } | null,
  tools: string[],
  procedures: string[] = [],
): boolean {
  if (!perms) return false;
  return tools.some((t) => perms.tools.has(t)) || procedures.some((p) => perms.procedures.has(p));
}

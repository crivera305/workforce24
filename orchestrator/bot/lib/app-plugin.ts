import type { WorkflowStep, WorkflowStepType } from "./types.js";

export type MemberAppTool = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (input: Record<string, unknown>) => Promise<unknown>;
};

export type WorkflowStepFieldOption = { value: string; label: string };

export type WorkflowStepOptionSource = {
  endpoint: string;
  itemsKey: string;
  emptyLabel?: string;
  refreshable?: boolean;
};

export type WorkflowStepOutputPreset = { key: string; label: string };

export type WorkflowStepField = {
  key: string;
  label: string;
  placeholder?: string;
  required?: boolean;
  defaultValue?: string;
  options?: "ai-providers" | "ai-models" | "team-members" | WorkflowStepFieldOption[];
  optionsSource?: WorkflowStepOptionSource;
};

export type StepRunContext = {
  input: Record<string, unknown>;
  steps: Record<string, { output: unknown }>;
  previous: unknown;
  defaultMemberId?: string;
  memberChats?: Record<string, string>;
  executionId?: string | null;
  workflowId?: string | null;
};

export type WorkflowStepTypeDef = {
  type: WorkflowStepType;
  label: string;
  description: string;
  fields: WorkflowStepField[];
  outputs?: WorkflowStepOutputPreset[];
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
  secrets: Record<string, unknown>;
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
  memberContextLines?: (memberId: string) => string[] | Promise<string[]>;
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

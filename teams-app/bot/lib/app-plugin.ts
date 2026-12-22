import type { IncomingMessage, ServerResponse } from "node:http";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { KvStore } from "./runtime.js";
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

export type AppRouteContext = {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  pathname: string;
  kv: KvStore;
  port: number;
  publicDir: string;
};

export type WebhookAuthContext = {
  req: IncomingMessage;
  rawBody: string;
  body: Record<string, unknown>;
  teamId: string;
  bearerValid: boolean;
  configuredBearerSecret: string;
};

export type WebhookAuthResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

export type WebhookWorkflowPrepareContext = {
  req: IncomingMessage;
  body: Record<string, unknown>;
  url: URL;
  teamId: string;
  workflowId: string;
  stageOverride?: string;
};

export type WebhookWorkflowPrepareResult =
  | {
      kind: "respond";
      status: number;
      body: Record<string, unknown>;
    }
  | {
      kind: "run";
      input: Record<string, unknown>;
      asyncAck: boolean;
      responseMeta?: Record<string, unknown>;
      isDuplicate?: () => Record<string, unknown> | null;
    };

export type AppWebhookAdapter = {
  matches: (
    req: IncomingMessage,
    body: Record<string, unknown>,
    isWorkflowWebhook: boolean,
  ) => boolean;
  authorize: (ctx: WebhookAuthContext) => WebhookAuthResult;
  prepareWorkflow: (ctx: WebhookWorkflowPrepareContext) => WebhookWorkflowPrepareResult;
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

/**
 * A literal credential shape owned by an app (for example a GitHub PAT).
 * Core uses these to refuse saving secrets into shareable team/catalog config.
 */
export type CredentialPattern = {
  label: string;
  re: RegExp;
};

export type CatalogAppPlugin = {
  id: string;
  /** Lower runs first for host chat shortcuts. */
  chatOrder?: number;
  secretKeys?: string[];
  /** Non-secret values exposed on getSecretStatus as `${key}_VALUE`. */
  publicSecretKeys?: string[];
  /** Literal credential formats this app recognises (secret guard + redaction). */
  credentialPatterns?: CredentialPattern[];
  /** Per-member credential JSON basenames (for example `github.json`) hidden from file preview. */
  credentialFiles?: string[];
  workflowSteps?: WorkflowStepTypeDef[];
  executeWorkflowStep?: (
    step: WorkflowStep,
    ctx: StepRunContext,
    helpers: WorkflowExecuteHelpers,
  ) => Promise<unknown | undefined>;
  buildMemberTools?: (ctx: MemberToolBuildContext) => MemberAppTool[];
  /**
   * Pi extensions shipped by this app. They load into the member's Pi session
   * alongside Teams' sandbox extension, so apps can register Pi tools,
   * commands, and lifecycle handlers directly.
   */
  buildPiExtensions?: (ctx: MemberToolBuildContext) => ExtensionFactory[];
  tryHostChat?: (args: HostChatArgs) => Promise<HostChatResult | null>;
  memberContextLines?: (memberId: string, message?: string) => string[] | Promise<string[]>;
  /** Best-effort hook after a member finishes a chat or workflow turn. */
  afterMemberTurn?: (turn: MemberTurnRecord) => void | Promise<void>;
  /** Team-scoped HTTP routes owned by this app (validators, status, widgets). */
  handleTeamRoute?: (ctx: AppRouteContext) => Promise<boolean>;
  /** Optional webhook authentication and payload adapter. */
  webhookAdapter?: AppWebhookAdapter;
  /** Runs once when the UI server boots. */
  onBoot?: () => void | Promise<void>;
  /** Runs after team credentials are saved. */
  onTeamSecretsUpdated?: (teamId: string) => void | Promise<void>;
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

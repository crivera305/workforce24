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

export type AppPermissionSet = {
  tools: Set<string>;
  procedures: Set<string>;
};

function capabilityIds(value: string | string[]): string[] {
  return Array.isArray(value) ? value : [value];
}

function grantedCapabilities(perms: AppPermissionSet): Set<string> {
  return new Set<string>([...perms.tools, ...perms.procedures]);
}

export function getAppPerms(
  apps: MemberToolBuildContext["apps"],
  appId: string,
): AppPermissionSet | null {
  const assigned = apps.find((a) => a.id === appId);
  if (!assigned) return null;
  return {
    tools: new Set(assigned.assignment?.permissions?.tools || []),
    procedures: new Set(assigned.assignment?.permissions?.procedures || []),
  };
}

/**
 * Capability ids are `<app>.<resource>` for tools (resource families) and
 * `<app>.<resource>.<verb>` for procedures. A granted two-segment resource
 * scope (`hubspot.deal`) authorizes every capability beneath it
 * (`hubspot.deal.update-stage`), while concrete ids only match themselves.
 */
export function capabilityAllows(granted: Set<string>, id: string): boolean {
  const target = String(id || "");
  if (!target) return false;
  if (granted.has(target)) return true;
  const parts = target.split(".");
  if (parts.length < 3) return false;
  return granted.has(`${parts[0]}.${parts[1]}`);
}

/** True when any id is allowed by the member's tool/procedure grants. */
export function permissionAllows(
  permissions: { tools?: string[]; procedures?: string[] } | null | undefined,
  ids: string[],
): boolean {
  const granted = new Set<string>([
    ...(permissions?.tools || []),
    ...(permissions?.procedures || []),
  ]);
  return ids.some((id) => capabilityAllows(granted, id));
}

/**
 * True when the member holds `scope` itself or any granted capability nested
 * beneath it. For example `slack.message` matches both the `slack.message`
 * resource scope and `slack.message.send-channel`. Use this when any action
 * in a resource family should enable the host tool.
 */
export function hasScope(
  perms: AppPermissionSet | null,
  scopes: string | string[],
): boolean {
  if (!perms) return false;
  const granted = grantedCapabilities(perms);
  return capabilityIds(scopes).some((scope) => {
    const id = String(scope || "");
    if (!id) return false;
    const prefix = `${id}.`;
    return [...granted].some((grant) => grant === id || grant.startsWith(prefix));
  });
}

/**
 * True when any id is authorized by the member's grants. A resource scope
 * grant (`browser.page`) authorizes its actions (`browser.page.open`); a
 * concrete action only authorizes itself. A two-segment id such as
 * `slack.channel` therefore matches only an exact scope grant.
 */
export function hasCapability(
  perms: AppPermissionSet | null,
  ids: string | string[],
): boolean {
  if (!perms) return false;
  const granted = grantedCapabilities(perms);
  return capabilityIds(ids).some((id) => capabilityAllows(granted, id));
}

/**
 * The explicit app plugin contract.
 *
 * An app package folder named after its id under the installed catalog (or the
 * marketplace template tree) contributes capabilities to Teams only through
 * the fields below. Author with
 * `defineAppPlugin(...)` so the shape is type-checked and validated at load
 * time; a plugin that violates the contract is skipped with a warning instead
 * of failing startup.
 */

const APP_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const PLUGIN_FUNCTION_KEYS = [
  "executeWorkflowStep",
  "buildMemberTools",
  "buildPiExtensions",
  "tryHostChat",
  "memberContextLines",
  "afterMemberTurn",
  "handleTeamRoute",
  "onBoot",
  "onTeamSecretsUpdated",
] as const;

const PLUGIN_KEYS = new Set<string>([
  "id",
  "chatOrder",
  "secretKeys",
  "publicSecretKeys",
  "credentialPatterns",
  "credentialFiles",
  "workflowSteps",
  "webhookAdapter",
  ...PLUGIN_FUNCTION_KEYS,
]);

function validateStringList(value: unknown, field: string, label: string): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    throw new Error(`${label} field "${field}" must be an array of strings.`);
  }
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string" || !item.trim()) {
      throw new Error(`${label} field "${field}" must contain non-empty strings.`);
    }
    if (seen.has(item)) {
      throw new Error(`${label} field "${field}" contains duplicate "${item}".`);
    }
    seen.add(item);
  }
}

/**
 * Validate an app plugin against the explicit extension contract.
 * `expectedId` is the package folder id when loading an installed app package.
 */
export function validateAppPlugin(value: unknown, expectedId?: string): CatalogAppPlugin {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(
      `App plugin${expectedId ? ` "${expectedId}"` : ""} must export a plugin object.`,
    );
  }
  const plugin = value as Record<string, unknown>;
  const id = typeof plugin.id === "string" ? plugin.id.trim() : "";
  if (!APP_ID_PATTERN.test(id)) {
    throw new Error(
      `App plugin id "${String(plugin.id ?? "")}" must be lowercase kebab-case.`,
    );
  }
  if (expectedId !== undefined && id !== expectedId) {
    throw new Error(`App plugin id "${id}" must match folder id "${expectedId}".`);
  }
  const label = `App plugin "${id}"`;
  for (const key of Object.keys(plugin)) {
    if (!PLUGIN_KEYS.has(key)) {
      throw new Error(`${label} declares unknown field "${key}".`);
    }
  }
  if (
    plugin.chatOrder !== undefined &&
    (typeof plugin.chatOrder !== "number" || !Number.isFinite(plugin.chatOrder))
  ) {
    throw new Error(`${label} field "chatOrder" must be a finite number.`);
  }
  for (const field of ["secretKeys", "publicSecretKeys", "credentialFiles"]) {
    validateStringList(plugin[field], field, label);
  }
  if (plugin.credentialPatterns !== undefined) {
    if (!Array.isArray(plugin.credentialPatterns)) {
      throw new Error(`${label} field "credentialPatterns" must be an array.`);
    }
    for (const entry of plugin.credentialPatterns) {
      const pattern = entry as { label?: unknown; re?: unknown } | null;
      if (
        !pattern ||
        typeof pattern.label !== "string" ||
        !pattern.label.trim() ||
        !(pattern.re instanceof RegExp)
      ) {
        throw new Error(
          `${label} credentialPatterns entries must be { label: string, re: RegExp }.`,
        );
      }
    }
  }
  for (const key of PLUGIN_FUNCTION_KEYS) {
    if (plugin[key] !== undefined && typeof plugin[key] !== "function") {
      throw new Error(`${label} field "${key}" must be a function.`);
    }
  }
  if (plugin.workflowSteps !== undefined) {
    if (!Array.isArray(plugin.workflowSteps)) {
      throw new Error(`${label} field "workflowSteps" must be an array.`);
    }
    const seen = new Set<string>();
    for (const entry of plugin.workflowSteps) {
      const step = entry as { type?: unknown } | null;
      const type = step && typeof step.type === "string" ? step.type.trim() : "";
      if (!type) {
        throw new Error(`${label} workflowSteps entries must declare a string "type".`);
      }
      if (!type.startsWith(`${id}.`)) {
        throw new Error(
          `${label} workflow step type "${type}" must be namespaced as "${id}.<name>".`,
        );
      }
      if (seen.has(type)) {
        throw new Error(`${label} declares workflow step type "${type}" more than once.`);
      }
      seen.add(type);
    }
  }
  if (plugin.executeWorkflowStep !== undefined && plugin.workflowSteps === undefined) {
    throw new Error(`${label} declares executeWorkflowStep without workflowSteps.`);
  }
  if (plugin.webhookAdapter !== undefined) {
    const adapter = plugin.webhookAdapter as Record<string, unknown> | null;
    if (
      !adapter ||
      typeof adapter.matches !== "function" ||
      typeof adapter.authorize !== "function" ||
      typeof adapter.prepareWorkflow !== "function"
    ) {
      throw new Error(
        `${label} webhookAdapter must provide matches, authorize, and prepareWorkflow functions.`,
      );
    }
  }
  return plugin as unknown as CatalogAppPlugin;
}

/**
 * Authoring helper for an app plugin. Identical to `validateAppPlugin` and
 * enforces the contract when the package is defined and again when it loads.
 */
export function defineAppPlugin(plugin: CatalogAppPlugin): CatalogAppPlugin {
  return validateAppPlugin(plugin);
}

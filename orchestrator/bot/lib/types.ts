import type { ModelProvider } from "./providers.js";
export type { ModelProvider } from "./providers.js";

/** When provider is `local`, pick which OpenAI-compatible server to call. */
export type LocalBackend = "lmstudio" | "splash";

export type MemberDef = {
  id: string;
  name: string;
  description: string;
  /** Chat backend: Cursor SDK, OpenAI API, or Anthropic API. */
  provider?: ModelProvider;
  /**
   * Local only: route to the primary LM Studio / Ollama URL or the Splash URL.
   * Omit to infer from `model` (Splash model ids → Splash server).
   */
  local_backend?: LocalBackend;
  model: string;
  delegation: {
    autonomous: boolean;
  };
  /** Assigned product integrations (`catalog/apps`). */
  apps: string[];
  /** Assigned procedural / SkillMD skills (`catalog/skills`). */
  skills: string[];
};

/** Zapier-style linear step. Config fields depend on `type`. App packages register their own types. */
export type WorkflowStepType = string;

export type WorkflowStep = {
  /**
   * Runtime-only positional id (`step-1`, `step-2`, …). Not authored in YAML;
   * templates use `{{steps.N}}` by 1-based index.
   */
  id: string;
  name: string;
  type: WorkflowStepType;
  /** Type-specific settings; string fields may use {{templates}}. */
  config: Record<string, unknown>;
};

/**
 * A value the workflow run must supply. Steps reference it as `{{input.<key>}}`.
 * Declared in workflow.yaml so the UI can label and require it explicitly.
 */
export type WorkflowInput = {
  key: string;
  label?: string;
  required?: boolean;
  placeholder?: string;
};

export type WorkflowDef = {
  id: string;
  name: string;
  description: string;
  members: string[];
  /** Run inputs this workflow expects. Preserved even when empty/absent. */
  inputs?: WorkflowInput[];
  /** Ordered Zapier-style steps. Empty for legacy catalog workflows. */
  steps?: WorkflowStep[];
};

export type ExecutionRecord = {
  id: string;
  workflow_id: string;
  status: string;
  created_at: string;
  config_ref: string;
};

export type ExecutionState = {
  status: string;
  current_task: string | null;
  updated_at: string;
};

export type TaskRecord = {
  id: string;
  execution_id: string;
  member_id: string;
  title: string;
  status: string;
  delegate_to: string | null;
  requested_by: string | null;
  created_at: string;
};

export type JsonScalar = string | number | boolean | null;
export type JsonObject = { [key: string]: JsonScalar | JsonScalar[] | JsonObject };

export type EventRecord = {
  id: string;
  type: string;
  execution_id: string;
  at: string;
  payload: JsonObject;
};

export type ExecutionIndex = { ids: string[] };
export type Counter = { next: number };
export type ExecutionSummary = ExecutionRecord & { updated_at: string };

/**
 * Credential schema declared inside shareable app config (`app.yaml`).
 * Config ONLY describes the key name, label, scope, and whether it is secret.
 * Actual credential values live strictly under `runtime/team/<id>/`.
 */
export type DeclarativeCredentialField = {
  key: string;
  label: string;
  /** When true, value is masked and never returned by status endpoints or shown to LLMs. */
  secret: boolean;
  /** "team" stores in runtime/team/<id>/secrets.json; "member" allows per-member override in runtime/team/<id>/member/<m>/apps/<app>.json. */
  scope?: "team" | "member";
  required?: boolean;
  placeholder?: string;
  help?: string;
};

export type DeclarativeAuthSpec =
  | { type: "none" }
  | {
      type: "bearer";
      /** Credential key from `credentials[]` containing the bearer token. */
      secret_key: string;
    }
  | {
      type: "header";
      header: string;
      /** Template referencing `{{credential.<key>}}`, never a literal secret. */
      template: string;
    }
  | {
      type: "basic";
      username_key: string;
      password_key: string;
    }
  | {
      type: "query";
      param: string;
      secret_key: string;
    };

export type DeclarativeActionInput = {
  key: string;
  label?: string;
  required?: boolean;
  placeholder?: string;
  default?: string;
};

export type DeclarativeActionSpec = {
  label?: string;
  description?: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Relative path appended to `base_url` (or full URL). Supports `{{input.*}}` and `{{credential.*}}`. */
  path: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  /** Request body string or JSON-serializable object; string leaves support `{{input.*}}` and `{{credential.*}}`. */
  body?: unknown;
  inputs?: DeclarativeActionInput[];
  /** Optional map of output field name -> dot-path into parsed JSON response (e.g. "data.user.id"). */
  extract?: Record<string, string>;
};

export type DeclarativeIntegrationSpec = {
  kind: "rest";
  /** Base URL (may reference non-secret `{{credential.<key>}}` such as a tenant subdomain). */
  base_url: string;
  credentials: DeclarativeCredentialField[];
  auth: DeclarativeAuthSpec;
  /** Optional action key invoked when verifying credentials. */
  test_action?: string;
  actions: Record<string, DeclarativeActionSpec>;
};

export type AppUiConfig = {
  /** Short badge label for workflow nodes (e.g. "HS", "GH", "11", "TW", "#"). */
  mark?: string;
  /** Optional alternate badge label for the Member Enable Wizard (defaults to `mark`). */
  wizard_mark?: string;
  /** Primary brand hex/CSS color for wizard icon badges. */
  color?: string;
  /** Optional alternate background color for workflow step node icons (defaults to `color`). */
  step_color?: string;
  /** Suggested chat prompts shown on member chat home when this app is assigned. */
  chat_suggestions?: {
    primary?: string[];
    secondary?: string[];
  };
};

export type DeclarativeAppConfig = {
  id: string;
  name: string;
  description: string;
  software: string[];
  tools: string[];
  procedures: string[];
  ui?: AppUiConfig;
  integration: DeclarativeIntegrationSpec;
};


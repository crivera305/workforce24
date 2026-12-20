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

// ---------------------------------------------------------------------------
// Catalog / member view shapes
// ---------------------------------------------------------------------------

/** Shared shape of a catalog-backed skill or app definition (`catalog/` or team override). */
export type CatalogItemSummary = {
  id: string;
  name: string;
  description: string;
  software: string[];
  tools: string[];
  procedures: string[];
  ui?: AppUiConfig;
  version?: string;
  /** Where the definition came from: this team's override ("team") or the shared catalog. */
  source?: "team" | "catalog";
};

/** Procedural / SkillMD skill definition. Same shape as `AppSummary` by design. */
export type SkillSummary = CatalogItemSummary;

/** Product integration definition (`catalog/apps` or team override). */
export type AppSummary = CatalogItemSummary;

export type MemberPermissions = {
  members: string[];
  knowledge: string[];
  tools: string[];
  workflows: string[];
};

export type SkillPermissions = {
  tools: string[];
  procedures: string[];
};

export type AppPermissions = SkillPermissions;

export type AssignedSkill = {
  skill_id: string;
  permissions: SkillPermissions;
};

export type AssignedApp = {
  app_id: string;
  permissions: AppPermissions;
};

export type AssignedSkillView = SkillSummary & {
  assignment: AssignedSkill;
};

export type AssignedAppView = AppSummary & {
  assignment: AssignedApp;
};

export type MemberGuidanceFile = {
  name: string;
  path: string;
  content: string;
};

export type MemberWorkspaceFile = {
  path: string;
  size: number;
  modified_at: string;
};

// ---------------------------------------------------------------------------
// Workflow step definitions (shared by bot/lib/workflow-steps.ts and app plugins)
// ---------------------------------------------------------------------------

export type WorkflowStepFieldOption = { value: string; label: string };

export type WorkflowStepOptionSource = {
  /** API endpoint returning `{ [itemsKey]: Array<{ value, label }>, error?: string }`. */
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
  /** The step cannot run until this field has a value. */
  required?: boolean;
  /** Prefilled when the step is added to a workflow. */
  defaultValue?: string;
  /**
   * Render as a dropdown. Either a core built-in source ("ai-providers",
   * "ai-models", "team-members"), or a static list of `{ value, label }` choices.
   */
  options?:
    | "ai-providers"
    | "ai-models"
    | "team-members"
    | WorkflowStepFieldOption[];
  /** Live API option source. */
  optionsSource?: WorkflowStepOptionSource;
};

export type StepRunContext = {
  input: Record<string, unknown>;
  steps: Record<string, { output: unknown }>;
  previous: unknown;
  /** Default member assigned to the workflow (used by ai.run steps). */
  defaultMemberId?: string;
  /** Shared chat session IDs per member within a single workflow run. */
  memberChats?: Record<string, string>;
  /** When set, AI turns created by ai.run are attributed to this execution. */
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

// ---------------------------------------------------------------------------
// Team settings and config files (persisted keys are snake_case)
// ---------------------------------------------------------------------------

/**
 * Persisted `team/<id>/team.yaml` record.
 */
export type TeamRecord = {
  id: string;
  name: string;
  description: string;
  settings?: TeamSettings;
};

export type TeamSettings = {
  default_provider: ModelProvider;
  enabled_providers: ModelProvider[];
  /** Catalog app ids this team has enabled for members. */
  enabled_apps: string[];
  /** Catalog / SkillMD skill ids this team has enabled for members. */
  enabled_skills: string[];
  /** Installed workflow package ids this team has disabled. */
  disabled_workflows: string[];
  /** Installed member package ids this team has disabled. */
  disabled_members: string[];
  /** Catalog app ids this team has installed from Marketplace. */
  installed_apps: string[];
  /** Catalog member ids this team has installed from Marketplace. */
  installed_members: string[];
  /** Catalog workflow ids this team has installed from Marketplace. */
  installed_workflows: string[];
  openai?: {
    base_url?: string;
  };
  anthropic?: {
    base_url?: string;
  };
  local?: {
    /** LM Studio classic, Ollama, vLLM, etc. */
    base_url?: string;
    default_model?: string;
    /** Inco Splash (`splash serve` or LM Studio Bionic + Splash runtime). */
    splash?: {
      base_url?: string;
      default_model?: string;
    };
  };
};

/** Summary row returned by `listTeams()` and `GET /api/team`. */
export type TeamSummary = { id: string; name: string; description: string };

export type TeamSecrets = {
  CURSOR_API_KEY?: string;
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  /** Optional bearer token for a local OpenAI-compatible model server (Ollama, LM Studio, vLLM, etc.). */
  LOCAL_API_KEY?: string;
  /** Secret for authenticating inbound webhook requests. */
  WEBHOOK_SECRET?: string;
  [key: string]: string | undefined;
};

/**
 * Which credentials are configured, plus the non-secret values the settings UI
 * needs to show. Passwords and tokens are reported only as booleans.
 */
export type TeamSecretStatus = Record<string, boolean | string>;

export type TeamUserRole = "team_admin" | "member";

export type TeamUser = {
  id: string;
  name: string;
  email: string;
  role: TeamUserRole;
  created_at: string;
};

export type TeamConfigFile = {
  path: string;
  size: number;
  modified_at: string;
};

// ---------------------------------------------------------------------------
// Runtime SQLite index rows
// ---------------------------------------------------------------------------

export type ExecutionModelUsage = {
  model: string;
  provider: string;
  steps: number;
  tokens: number;
};

export type StoredExecutionSummary = ExecutionSummary & {
  member_id: string | null;
  duration_ms: number | null;
  steps: {
    total: number;
    succeeded: number;
    failed: number;
    skipped: number;
  };
  apps: string[];
  event_count: number;
  tokens: {
    input: number;
    output: number;
    total: number;
  };
  cost_usd: number | null;
  models: ExecutionModelUsage[];
};

export type ChatSummaryRow = {
  id: string;
  title: string;
  updated_at: string;
  created_at: string;
  message_count: number;
  source: string;
  execution_id: string | null;
  workflow_id: string | null;
};

// ---------------------------------------------------------------------------
// Schedules
// ---------------------------------------------------------------------------

export type ScheduleMode = "once" | "recurring";

export type WorkflowSchedule = {
  id: string;
  member_id: string;
  workflow_id: string;
  name: string;
  mode: ScheduleMode;
  run_at: string | null;
  interval_minutes: number | null;
  input: Record<string, unknown>;
  enabled: boolean;
  next_run_at: string | null;
  last_run_at: string | null;
  last_execution_id: string | null;
  last_status: "completed" | "failed" | null;
  created_at: string;
};


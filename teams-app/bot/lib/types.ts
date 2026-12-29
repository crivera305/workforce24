import type { HarnessSelection, ModelProvider } from "./providers.js";
export type { HarnessId, HarnessSelection, ModelProvider } from "./providers.js";

/**
 * Per-provider runtime modes.
 * - `api_enabled`: host-side model calls (Pi model runtime for workflow assist,
 *   memory reflection, and the Builder). Not used for member chat.
 * - `harness_enabled`: member chat agent runtime (Pi for non-Cursor providers,
 *   native Cursor Agent for Cursor).
 * - `harness`: `default` picks the provider's default harness; `pi` forces the universal Pi harness.
 */
export type ProviderRuntimeSettings = {
  api_enabled: boolean;
  harness_enabled: boolean;
  harness: HarnessSelection;
};

/** Partial patch shape accepted by team settings updates. */
export type ProviderRuntimeOverrides = Partial<
  Record<ModelProvider, Partial<ProviderRuntimeSettings>>
>;

/** When provider is `local`, pick which OpenAI-compatible server to call. */
export type LocalBackend = "lmstudio" | "splash";

/**
 * Per-member text-to-speech settings for chat replies. Speech is rendered in
 * the browser with the Web Speech API (free system/online voices), so no API
 * key or server-side audio service is required.
 */
export type MemberVoiceConfig = {
  /** Speak assistant replies aloud in chat. */
  enabled: boolean;
  /** Automatically read new assistant replies; when false, use the per-message speaker button. */
  auto_speak: boolean;
  /** Preferred browser voiceURI (optional; falls back to voice_name, then best available). */
  voice_uri: string;
  /** Preferred browser voice name stored alongside voice_uri for portability. */
  voice_name: string;
  /** BCP-47 language tag used when no exact voice match exists (e.g. en-US). */
  lang: string;
  /** Speech rate, 0.5–2. */
  rate: number;
  /** Speech pitch, 0–2. */
  pitch: number;
  /** Speech volume, 0–1. */
  volume: number;
};

export type MemberDef = {
  id: string;
  name: string;
  description: string;
  /** Work category (Operations, Engineering, Sales, ...) used to tailor proactive prompts. */
  category?: string;
  /** Default reply language id (see `member-language.ts`); English when unset. */
  language?: string;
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
  /**
   * Whether this member may use persistent Memory (Team + Member tiers) in
   * chat and workflows. Unset or `true` means enabled.
   */
  memory_enabled?: boolean;
  /**
   * Whether inbound Member Webhook requests (chat + workflow endpoints) are
   * accepted. Disabled by default; an operator must explicitly enable it.
   */
  webhook_enabled?: boolean;
  /**
   * Onboarding starter prompt state. Newly created members start with this
   * `true`; the first time their Home opens (in any browser) the composer is
   * prefilled with a prompt to suggest automations from their configured apps.
   * Cleared when the member's first user chat starts.
   */
  starter_prompt_pending?: boolean;
  /** Optional per-member voice reply configuration. */
  voice?: MemberVoiceConfig;
};

/** Most recent work attributed to a member: a workflow execution or an interactive chat. */
export type MemberLastActivity = {
  kind: "execution" | "chat";
  at: string;
  execution_id: string | null;
  workflow_id: string | null;
  workflow_name: string | null;
  status: string | null;
  chat_id: string | null;
  chat_title: string | null;
};

/** List-row shape for a member: definition plus team-level summary counters. */
export type MemberSummary = MemberDef & {
  workflows_count: number;
  last_activity: MemberLastActivity | null;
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
  /** Ordered Zapier-style steps. Empty when a workflow defines no steps. */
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

/** One bounded workflow.foreach iteration, exposed to templates as {{item}}, {{loop.*}}. */
export type StepLoopContext = {
  item: unknown;
  /** Template variable name for the current item (`item` by default, or config.item_var). */
  item_var: string;
  /** 1-based iteration number. */
  index: number;
  /** 0-based iteration number. */
  index0: number;
  first: boolean;
  last: boolean;
  length: number;
};

export type StepRunContext = {
  input: Record<string, unknown>;
  steps: Record<string, { output: unknown }>;
  previous: unknown;
  /** Set while executing the body of a workflow.foreach step. */
  loop?: StepLoopContext;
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

/** Schema version stamped on `team.yaml` blueprints and export manifests. */
export const TEAM_SCHEMA_VERSION = 1;

/**
 * Persisted `team/<id>/team.yaml` record.
 */
export type TeamRecord = {
  id: string;
  name: string;
  description: string;
  /** Blueprint schema version (defaults to 1 for legacy records without it). */
  schema_version?: number;
  /** Optional intended membership roles for blueprint provisioning. */
  memberships?: Array<{ role: TeamUserRole; min?: number }>;
  settings?: TeamSettings;
};

export type TeamSettings = {
  default_provider: ModelProvider;
  enabled_providers: ModelProvider[];
  /** Ordered fallback preference for enabled providers (first = highest priority). */
  provider_priority: ModelProvider[];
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
  deepseek?: {
    base_url?: string;
  };
  opencode?: {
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
  /** Per-provider API / harness runtime configuration (normalized with both on by default). */
  providers?: ProviderRuntimeOverrides;
};

/** Summary row returned by `listTeams()` and `GET /api/team`. */
export type TeamSummary = { id: string; name: string; description: string };

export type TeamSecrets = {
  CURSOR_API_KEY?: string;
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  DEEPSEEK_API_KEY?: string;
  /** Optional OpenCode gateway API key; free gateway models work without one. */
  OPENCODE_API_KEY?: string;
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
  username?: string;
  name: string;
  email: string;
  role: TeamUserRole;
  created_at: string;
  disabled?: boolean;
  mfa_enabled?: boolean;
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

/** Committed schedule configuration stored in `team/<teamId>/schedules.yaml`. */
export type WorkflowScheduleConfig = {
  id: string;
  member_id: string;
  workflow_id: string;
  name: string;
  mode: ScheduleMode;
  run_at: string | null;
  interval_minutes: number | null;
  /** Recurring schedules: local weekdays to run on (0=Sunday … 6=Saturday). Empty/null means every day. */
  days_of_week: number[] | null;
  /** Recurring schedules: local wall-clock time to run ("HH:MM", 24-hour). */
  time_of_day: string | null;
  /** Minutes east of UTC used to interpret time_of_day and days_of_week (JS: -getTimezoneOffset()). */
  timezone_offset_minutes: number | null;
  input: Record<string, unknown>;
  enabled: boolean;
  created_at: string;
};

/** Runtime execution state stored in `<state root>/team/<teamId>/schedules-state.json`. */
export type WorkflowScheduleState = {
  next_run_at: string | null;
  last_run_at: string | null;
  last_execution_id: string | null;
  last_status: "completed" | "failed" | "waiting_approval" | null;
};

/** Merged schedule view returned by `schedules.ts`. */
export type WorkflowSchedule = WorkflowScheduleConfig & WorkflowScheduleState;


import { buildActivityDigest } from "./activity-digest.js";
import {
  buildExecutionLookup,
  buildMemberRoster,
  buildScheduleHealth,
  buildTeamUsageReport,
} from "./team-actions.js";
import {
  formatAnalyticsLogLine,
  sumAiAnalytics,
  type AiStepAnalytics,
  type WorkflowAnalyticsSummary,
} from "./ai-analytics.js";
import { createAutomationChat, createChat, sendChatMessage } from "./member-chat.js";
import { httpRequest, type HttpRequestResult } from "./http-request.js";
import { withObservabilityContext } from "./observability/context.js";
import { metrics } from "./observability/metrics.js";
import { finishSpan, startSpan, withSpan } from "./observability/tracing.js";
import { memberExists, readWorkflow, workflowExists } from "./team.js";
import {
  executePluginWorkflowStep,
  listPluginWorkflowStepTypes,
  loadCatalogAppPlugins,
} from "./app-registry.js";
import {
  workflowConfigString,
  workflowIsTruthyWhen,
} from "./workflow-step-kit.js";
import {
  END_FOREACH_STEP_TYPE,
  FOREACH_STEP_TYPE,
  findEnclosingForeachStart,
  findForeachBlockEnd,
  validateWorkflowControlFlow,
} from "./workflow-control-flow.js";
import { loadGovernancePolicy } from "./governance-policy.js";
import { evaluateWorkflowGovernance } from "./workflow-governance.js";
import type {
  StepRunContext,
  WorkflowDef,
  WorkflowStep,
  WorkflowStepField,
  WorkflowStepFieldOption,
  WorkflowStepOptionSource,
  WorkflowStepOutputPreset,
  WorkflowStepType,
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

/** Shared gate: skip the step (without failing the run) unless the template resolves truthy. */
const WHEN_FIELD: WorkflowStepField = {
  key: "when",
  label: "Only run when (optional)",
  placeholder: "{{steps.2.output.enough_detail}}",
};

/** Shared error policy controls; appended to every executable step type. */
const ERROR_POLICY_FIELDS: WorkflowStepField[] = [
  {
    key: "on_error",
    label: "On error",
    defaultValue: "fail",
    options: [
      { value: "fail", label: "Stop workflow" },
      { value: "continue", label: "Continue workflow" },
      { value: "retry", label: "Retry this step" },
    ],
  },
  {
    key: "retry_attempts",
    label: "Retry attempts (when On error = Retry, 0–10)",
    defaultValue: "2",
    placeholder: "2",
  },
  {
    key: "retry_delay_ms",
    label: "Delay between retries (ms, 0–60000)",
    defaultValue: "500",
    placeholder: "500",
  },
];

const WORKFLOW_STEP_TYPES_BASE: WorkflowStepTypeDef[] = [
  {
    type: "set_value",
    label: "Set value",
    description: "Produce a value or message from templates — useful for wiring tests.",
    fields: [
      { key: "value", label: "Value / template", placeholder: "Hello {{previous.count}}", required: true },
    ],
    outputs: [{ key: "text", label: "Value" }],
  },
  {
    type: "approval.request",
    label: "Approval: request",
    description:
      "Pause the run until an operator approves or rejects this step. Downstream steps can gate on {{steps.N.output.approved}} / {{steps.N.output.decision}} (approved or rejected). Rejecting ends the run as rejected.",
    fields: [
      {
        key: "title",
        label: "Approval title",
        placeholder: "Approve refund for ticket",
        required: true,
      },
      {
        key: "message",
        label: "Message for the approver",
        placeholder: "Why this needs sign-off and what will happen next",
      },
    ],
    outputs: [
      { key: "approved", label: "Approved (true/false)" },
      { key: "decision", label: "Decision (approved / rejected)" },
      { key: "comment", label: "Approver comment" },
      { key: "decided_by", label: "Decided by" },
    ],
  },
  {
    type: "http.request",
    label: "HTTP: request",
    description:
      "Call any HTTP/JSON API or webhook with a templated method, URL, headers, query parameters, and body. Use the body field to POST JSON or text. Auth credentials come from the team secret or environment variable named in each step, so one workflow can call multiple endpoints with different credentials.",
    fields: [
      {
        key: "method",
        label: "Method",
        defaultValue: "GET",
        options: [
          { value: "GET", label: "GET" },
          { value: "POST", label: "POST" },
          { value: "PUT", label: "PUT" },
          { value: "PATCH", label: "PATCH" },
          { value: "DELETE", label: "DELETE" },
          { value: "HEAD", label: "HEAD" },
          { value: "OPTIONS", label: "OPTIONS" },
        ],
      },
      {
        key: "url",
        label: "URL",
        required: true,
        placeholder: "https://api.example.com/items",
      },
      {
        key: "headers",
        label: "Headers (JSON object or Name: value lines)",
        placeholder: '{"Accept":"application/json"}',
      },
      {
        key: "query",
        label: "Query params (JSON object or query string)",
        placeholder: '{"limit":"10"}',
      },
      {
        key: "body",
        label: "Request body (POST/PUT/PATCH/DELETE)",
        placeholder: '{"name":"{{input.name}}"}',
      },
      {
        key: "auth",
        label: "Authentication",
        defaultValue: "none",
        options: [
          { value: "none", label: "None" },
          { value: "bearer", label: "Bearer token" },
          { value: "api_key", label: "API key header" },
          { value: "basic", label: "Basic auth" },
        ],
      },
      {
        key: "auth_secret",
        label: "Auth secret name (team secret or env var)",
        placeholder: "STRIPE_API_KEY",
      },
      {
        key: "auth_header",
        label: "API key header override (optional)",
        placeholder: "X-API-Key",
      },
      {
        key: "auth_username",
        label: "Basic auth username (optional)",
        placeholder: "username",
      },
      {
        key: "response_path",
        label: "Response path (optional)",
        placeholder: "data.items[0].id",
      },
      {
        key: "timeout_ms",
        label: "Timeout (ms, optional)",
        defaultValue: "30000",
        placeholder: "30000",
      },
      {
        key: "fail_on_error",
        label: "Fail workflow on non-2xx response",
        defaultValue: "true",
        options: [
          { value: "false", label: "No" },
          { value: "true", label: "Yes" },
        ],
      },
    ],
    outputs: [
      { key: "status", label: "HTTP status" },
      { key: "status_text", label: "Status text" },
      { key: "ok", label: "HTTP ok (true/false)" },
      { key: "headers", label: "Response headers" },
      { key: "body", label: "Parsed response body" },
      { key: "text", label: "Response text" },
      { key: "value", label: "Value at response_path" },
      { key: "url", label: "Final URL" },
      { key: "method", label: "HTTP method" },
      { key: "duration_ms", label: "Duration (ms)" },
      { key: "truncated", label: "Response truncated (true/false)" },
    ],
  },
  {
    type: "workflow.exit",
    label: "Workflow: Exit",
    description:
      "End the run successfully when this step is reached. Pair with “Only run when” for conditional early exit — remaining steps are not run. First of the Workflow:* control steps.",
    fields: [
      {
        key: "message",
        label: "Message (optional)",
        placeholder: "No Open tickets — nothing to do.",
      },
    ],
    outputs: [
      { key: "text", label: "Exit message" },
      { key: "exited", label: "Exited" },
    ],
  },
  {
    type: FOREACH_STEP_TYPE,
    label: "Workflow: For each",
    description:
      "Run the steps between this marker and Workflow: End each once per item in a JSON array. The loop is data-bounded: items must be an array of at most max_iterations entries (1–100, default 25). Inside the loop use {{item}} / {{item.field}} (or your item variable name) and {{loop.index}}, {{loop.index0}}, {{loop.first}}, {{loop.last}}, {{loop.length}}.",
    fields: [
      {
        key: "items",
        label: "Items (JSON array or template)",
        required: true,
        placeholder: "{{steps.1.output.tickets}}",
      },
      {
        key: "max_iterations",
        label: "Max iterations (1–100, default 25)",
        defaultValue: "25",
        placeholder: "25",
      },
      {
        key: "item_var",
        label: "Item variable name (default item)",
        defaultValue: "item",
        placeholder: "item",
      },
    ],
    outputs: [
      { key: "count", label: "Iterations run" },
      { key: "total", label: "Item count" },
      { key: "results", label: "Iteration results" },
      { key: "text", label: "Summary" },
      { key: "exited", label: "Exited early (true/false)" },
    ],
  },
  {
    type: END_FOREACH_STEP_TYPE,
    label: "Workflow: End each",
    description:
      "Marks the end of the preceding Workflow: For each block. Loops cannot be nested, and approval.request is not supported inside a loop.",
    fields: [],
    outputs: [{ key: "text", label: "Marker" }],
  },
  {
    type: "team.activity_digest",
    label: "Teams: activity digest",
    description:
      "Gather recent executions, recurring failures, skipped steps, repeated tickets, open tasks, and schedule health for proactive review.",
    fields: [
      {
        key: "scope",
        label: "Scope",
        defaultValue: "member",
        options: [
          { value: "member", label: "Workflow member (own actions)" },
          { value: "team", label: "Whole team" },
        ],
      },
      {
        key: "window_hours",
        label: "Lookback window (hours)",
        placeholder: "168",
        defaultValue: "168",
      },
    ],
    outputs: [
      { key: "text", label: "Digest" },
      { key: "execution_count", label: "Executions" },
      { key: "failed_step_count", label: "Failed steps" },
      { key: "skipped_step_count", label: "Skipped steps" },
      { key: "repeated_ticket_count", label: "Repeated tickets" },
    ],
  },
  {
    type: "team.member_roster",
    label: "Teams: member roster",
    description:
      "List team members with model/provider config, apps, skills, assigned workflows, and latest activity.",
    fields: [
      {
        key: "member_id",
        label: "Member (optional)",
        placeholder: "All members",
        options: "team-members",
      },
    ],
    outputs: [
      { key: "text", label: "Roster" },
      { key: "count", label: "Member count" },
      { key: "empty", label: "No members" },
      { key: "members", label: "Members JSON" },
    ],
  },
  {
    type: "team.usage_report",
    label: "Teams: usage report",
    description:
      "Summarize AI turns, tokens, and cost per member and model over a lookback window.",
    fields: [
      {
        key: "scope",
        label: "Scope",
        defaultValue: "member",
        options: [
          { value: "member", label: "Workflow member" },
          { value: "team", label: "Whole team" },
        ],
      },
      {
        key: "window_hours",
        label: "Lookback window (hours)",
        placeholder: "168",
        defaultValue: "168",
      },
    ],
    outputs: [
      { key: "text", label: "Report" },
      { key: "turn_count", label: "AI turns" },
      { key: "total_tokens", label: "Total tokens" },
      { key: "total_cost_usd", label: "Total cost (USD)" },
      { key: "by_model", label: "By model JSON" },
      { key: "by_member", label: "By member JSON" },
      { key: "empty", label: "No usage" },
    ],
  },
  {
    type: "team.execution_lookup",
    label: "Teams: execution lookup",
    description:
      "Fetch an execution by id or the latest matching workflow/member/status, including failed steps, tokens, cost, and events.",
    fields: [
      {
        key: "execution_id",
        label: "Execution id (optional)",
        placeholder: "EX-00218",
      },
      {
        key: "workflow_id",
        label: "Workflow id or name (optional)",
        placeholder: "proactive-activity-review",
      },
      {
        key: "member_id",
        label: "Member (optional)",
        placeholder: "Any member",
        options: "team-members",
      },
      {
        key: "status",
        label: "Status (optional)",
        placeholder: "completed, failed, running",
      },
    ],
    outputs: [
      { key: "text", label: "Lookup summary" },
      { key: "found", label: "Found" },
      { key: "execution_id", label: "Execution id" },
      { key: "status", label: "Status" },
      { key: "failed_steps", label: "Failed steps JSON" },
      { key: "events", label: "Events JSON" },
    ],
  },
  {
    type: "team.schedule_health",
    label: "Teams: schedule health",
    description:
      "List workflow schedules with cadence, enabled/paused state, last run result, next run, and failing counts.",
    fields: [
      {
        key: "scope",
        label: "Scope",
        defaultValue: "member",
        options: [
          { value: "member", label: "Workflow member" },
          { value: "team", label: "Whole team" },
        ],
      },
      {
        key: "status",
        label: "Filter",
        defaultValue: "all",
        options: [
          { value: "all", label: "All schedules" },
          { value: "failing", label: "Failing only" },
          { value: "paused", label: "Paused only" },
          { value: "enabled", label: "Enabled only" },
        ],
      },
    ],
    outputs: [
      { key: "text", label: "Schedule health" },
      { key: "total_count", label: "Schedules in scope" },
      { key: "schedule_count", label: "Schedules shown" },
      { key: "failing_count", label: "Failing schedules" },
      { key: "paused_count", label: "Paused schedules" },
      { key: "schedules", label: "Schedules JSON" },
      { key: "empty", label: "No schedules" },
    ],
  },
  {
    type: "chat.message",
    label: "Chat: post message",
    description:
      "Post the result to a new visible thread in the member's Chats tab. Use this to deliver output to a person.",
    fields: [
      {
        key: "member_id",
        label: "Post as member",
        placeholder: "Workflow default member",
        options: "team-members",
      },
      {
        key: "title",
        label: "Thread title",
        placeholder: "Automation update",
      },
      {
        key: "text",
        label: "Message",
        placeholder: "{{previous.text}}",
        required: true,
      },
    ],
    outputs: [
      { key: "chat_id", label: "Chat id" },
      { key: "title", label: "Thread title" },
      { key: "text", label: "Message" },
      { key: "member_id", label: "Member" },
      { key: "at", label: "Posted at" },
    ],
  },
  {
    type: "ai.run",
    label: "AI: run step",
    description:
      "Send a prompt to the workflow's assigned member. Optionally override provider/model for this step (otherwise the member defaults are used). Reuses one chat session across the workflow run.",
    fields: [
      {
        key: "member_id",
        label: "Run as member",
        placeholder: "Workflow default member",
        options: "team-members",
      },
      {
        key: "provider",
        label: "AI provider",
        placeholder: "Member default",
        options: "ai-providers",
      },
      {
        key: "model",
        label: "Model",
        placeholder: "Member default",
        options: "ai-models",
      },
      {
        key: "prompt",
        label: "Prompt / instructions",
        placeholder: "Implement {{steps.1.output.text}}",
        required: true,
      },
      {
        key: "working_directory",
        label: "Working directory (optional)",
        placeholder: "{{steps.4.output.path}}",
      },
    ],
    outputs: [{ key: "text", label: "AI response" }],
  },
];

await loadCatalogAppPlugins();

function withControlFields<T extends { type: string; fields: WorkflowStepField[] }>(def: T): T {
  if (def.type === END_FOREACH_STEP_TYPE) return def;
  const fields = [...def.fields];
  for (const field of [...ERROR_POLICY_FIELDS, WHEN_FIELD]) {
    if (!fields.some((existing) => existing.key === field.key)) fields.push(field);
  }
  return { ...def, fields };
}

/** Every executable step type gets error policy controls plus the “Only run when” gate. */
export function workflowStepTypes(): WorkflowStepTypeDef[] {
  return [...WORKFLOW_STEP_TYPES_BASE, ...listPluginWorkflowStepTypes()].map(withControlFields);
}

/** A value a workflow needs before it can run. */
export function stepTypeDefinition(type: string) {
  return workflowStepTypes().find((t) => t.type === type) ?? null;
}

export type WorkflowRequirementIssue = {
  kind: "missing_config" | "missing_input" | "governance_approval_required";
  step_id: string;
  step_index: number;
  step_name: string;
  /** Config key for `missing_config`; the input key for `missing_input`. */
  field: string;
  field_label: string;
  message: string;
};

export type StepLogEntry = {
  at: string;
  elapsed_ms: number;
  level: "info" | "error";
  message: string;
};

export type StepRunResult = {
  ok: boolean;
  step_id: string;
  type: WorkflowStepType;
  output: unknown;
  logs: StepLogEntry[];
  error?: string;
  /** True when the step failed but on_error=continue let the workflow proceed. */
  handled_error?: boolean;
  /** 0-based position in the workflow's step list (useful when loops omit inner results). */
  step_index?: number;
  duration_ms: number;
  analytics?: AiStepAnalytics;
};

export function isStepSkipped(result: StepRunResult): boolean {
  const out = result.output;
  return Boolean(out && typeof out === "object" && (out as { skipped?: unknown }).skipped === true);
}

export function isStepExited(result: StepRunResult): boolean {
  const out = result.output;
  return Boolean(out && typeof out === "object" && (out as { exited?: unknown }).exited === true);
}

/** True when the step paused the run awaiting an operator decision (approval.request). */
export function isStepPaused(result: StepRunResult): boolean {
  const out = result.output;
  return Boolean(out && typeof out === "object" && (out as { pending?: unknown }).pending === true);
}

export function stepEventType(
  result: StepRunResult,
): "step-succeeded" | "step-failed" | "step-skipped" | "approval-requested" {
  if (!result.ok) return "step-failed";
  if (isStepSkipped(result)) return "step-skipped";
  if (isStepPaused(result)) return "approval-requested";
  return "step-succeeded";
}

/** Keep non-chat event detail readable; only hard-cap pathological blobs. */
const EVENT_SUMMARY_MAX_CHARS = 200_000;

function eventDetailText(text: string): string {
  const value = text.trim();
  if (!value) return value;
  if (value.length <= EVENT_SUMMARY_MAX_CHARS) return value;
  return `${value.slice(0, EVENT_SUMMARY_MAX_CHARS)}…`;
}

/**
 * Compact fields for execution event payloads.
 * When `omitText` is set (AI steps with a chat_id), skip embedding the reply —
 * chat is the source of truth and the UI resolves detail from it.
 */
export function summarizeStepOutput(
  output: unknown,
  opts?: { omitText?: boolean },
): Record<string, unknown> {
  if (output == null) return {};
  if (typeof output !== "object") {
    return opts?.omitText ? {} : { summary: eventDetailText(String(output)) };
  }
  const o = output as Record<string, unknown>;
  const summary: Record<string, unknown> = {};
  if (o.pending === true) {
    summary.pending = true;
    if (typeof o.title === "string" && o.title.trim()) summary.title = o.title;
    if (!opts?.omitText && typeof o.message === "string" && o.message.trim()) {
      summary.message = eventDetailText(o.message);
    }
    return summary;
  }
  if (o.skipped === true) {
    summary.skipped = true;
    if (typeof o.when === "string") summary.when = o.when;
    if (!opts?.omitText && typeof o.text === "string" && o.text.trim()) {
      summary.summary = eventDetailText(o.text);
    }
    return summary;
  }
  if (o.handled_error === true) {
    summary.handled_error = true;
    if (typeof o.error === "string" && o.error.trim()) {
      summary.error = eventDetailText(o.error);
    }
  }
  if (o.exited === true) {
    summary.exited = true;
    if (!opts?.omitText && typeof o.text === "string" && o.text.trim()) {
      summary.summary = eventDetailText(o.text);
    }
    return summary;
  }
  for (const key of [
    "count",
    "total",
    "empty",
    "exists",
    "id",
    "url",
    "subject",
    "repo",
    "state",
    "query",
    "branch",
  ] as const) {
    if (o[key] !== undefined && o[key] !== null && o[key] !== "") {
      summary[key] = o[key];
    }
  }
  if (!opts?.omitText && typeof o.text === "string" && o.text.trim()) {
    summary.summary = eventDetailText(o.text);
  }
  if (typeof o.embed_url === "string" && o.embed_url.trim()) {
    summary.embed_url = eventDetailText(o.embed_url);
  }
  if (typeof o.markdown === "string" && o.markdown.trim()) {
    summary.markdown = eventDetailText(o.markdown);
  }
  if (Array.isArray(o.tickets) && o.tickets.length) {
    const recent = o.tickets.slice(0, 5);
    summary.ticket_ids = recent
      .map((t) => (t && typeof t === "object" ? (t as { id?: unknown }).id : null))
      .filter((id) => id != null && id !== "");
    // Structured id → subject map so activity digests never parse app-specific text.
    const subjects: Record<string, string> = {};
    for (const ticket of recent) {
      if (!ticket || typeof ticket !== "object") continue;
      const { id, subject } = ticket as { id?: unknown; subject?: unknown };
      if (id == null || id === "" || typeof subject !== "string") continue;
      const trimmed = subject.trim();
      if (trimmed) subjects[String(id)] = trimmed;
    }
    if (Object.keys(subjects).length) summary.ticket_subjects = subjects;
  }
  if (Array.isArray(o.alerts)) {
    summary.alert_count = o.alerts.length;
  }
  return summary;
}

export function buildStepEventPayload(
  result: StepRunResult,
  index?: number,
): Record<string, unknown> {
  const out =
    result.output && typeof result.output === "object"
      ? (result.output as Record<string, unknown>)
      : null;
  const chatId = typeof out?.chat_id === "string" && out.chat_id.trim() ? out.chat_id.trim() : null;
  const memberId =
    typeof out?.member_id === "string" && out.member_id.trim() ? out.member_id.trim() : null;
  // AI turns already persist the reply on the chat; only store a pointer here.
  const linkedToChat = Boolean(chatId && memberId);
  return {
    step_id: result.step_id,
    step_type: result.type,
    type: result.type,
    duration_ms: result.duration_ms,
    error: result.error ?? null,
    skipped: isStepSkipped(result),
    ...(result.handled_error ? { handled_error: true } : {}),
    ...(index != null ? { index } : {}),
    analytics: result.analytics ?? null,
    ...summarizeStepOutput(result.output, { omitText: linkedToChat }),
    ...(chatId ? { chat_id: chatId } : {}),
    ...(memberId ? { member_id: memberId } : {}),
    ...(linkedToChat ? { detail_source: "chat" } : {}),
    ...(result.logs.length
      ? { log_messages: result.logs.slice(-6).map((l) => l.message) }
      : {}),
  };
}

/** Store step output under its 1-based number (`steps.1`, `steps.2`, …). */
export function rememberStepOutput(
  ctx: StepRunContext,
  stepIndexZeroBased: number,
  output: unknown,
): void {
  ctx.steps[String(stepIndexZeroBased + 1)] = { output };
}

function configString(step: WorkflowStep, key: string, ctx: StepRunContext): string {
  return workflowConfigString(step, key, ctx);
}

/** Pull a trailing ```json … ``` object from an AI reply so later steps can use {{steps.N.output.field}}. */
function extractStructuredOutput(text: string): Record<string, unknown> {
  const fence = text.match(/```json\s*([\s\S]*?)```/i);
  if (!fence?.[1]) return {};
  try {
    const parsed = JSON.parse(fence[1]) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Ignore malformed fences; the human-readable reply is still kept.
  }
  return {};
}

function isTruthyWhen(value: string): boolean {
  return workflowIsTruthyWhen(value);
}

type StepLogger = (message: string, level?: "info" | "error") => void;

type StepRunnerResult = {
  output: unknown;
  analytics?: AiStepAnalytics;
};

type StepRunnerArgs = {
  step: WorkflowStep;
  ctx: StepRunContext;
  log: StepLogger;
  /** For workflow.foreach: the body steps between it and its end marker. */
  loopBody?: Array<{ step: WorkflowStep; index: number }>;
};

type StepRunner = (args: StepRunnerArgs) => Promise<StepRunnerResult> | StepRunnerResult;

export type ExecuteWorkflowStepOptions = {
  loopBody?: Array<{ step: WorkflowStep; index: number }>;
};

type OnErrorPolicy = "fail" | "continue" | "retry";

const RESERVED_LOOP_VAR_NAMES = new Set(["input", "previous", "steps", "loop"]);
const FOREACH_MAX_ITERATIONS_DEFAULT = 25;
const FOREACH_MAX_ITERATIONS_LIMIT = 100;
const RETRY_ATTEMPTS_DEFAULT = 2;
const RETRY_ATTEMPTS_LIMIT = 10;
const RETRY_DELAY_MS_DEFAULT = 500;
const RETRY_DELAY_MS_LIMIT = 60_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseOnError(raw: string): OnErrorPolicy {
  const value = raw.trim().toLowerCase();
  if (!value) return "fail";
  if (value === "fail" || value === "continue" || value === "retry") return value;
  throw new Error(`Invalid on_error value "${raw}". Use fail, continue, or retry.`);
}

function parseBoundedInteger(
  raw: string,
  label: string,
  min: number,
  max: number,
  defaultValue: number,
): number {
  const value = raw.trim();
  if (!value) return defaultValue;
  if (!/^-?\d+$/.test(value)) {
    throw new Error(`Invalid ${label} value "${raw}". Use an integer between ${min} and ${max}.`);
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`Invalid ${label} value "${raw}". Use an integer between ${min} and ${max}.`);
  }
  return parsed;
}

function parseStepBoolean(raw: string, defaultValue: boolean, label: string): boolean {
  const value = raw.trim().toLowerCase();
  if (!value) return defaultValue;
  if (["true", "1", "yes", "on"].includes(value)) return true;
  if (["false", "0", "no", "off"].includes(value)) return false;
  throw new Error(`Invalid ${label} value "${raw}". Use true or false.`);
}

function httpResponsePreview(result: HttpRequestResult): string {
  const text = result.text.trim();
  if (!text) return "";
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

function httpStepOutput(result: HttpRequestResult): Record<string, unknown> {
  return {
    status: result.status,
    status_text: result.status_text,
    ok: result.ok,
    headers: result.headers,
    body: result.body,
    text: result.text,
    value: result.value,
    url: result.url,
    method: result.method,
    duration_ms: result.duration_ms,
    bytes: result.bytes,
    truncated: result.truncated,
  };
}

/**
 * Built-in workflow step runners keyed by step type. Plugin step types are
 * resolved through app-registry when the type is not present here.
 */
const BUILTIN_STEP_RUNNERS: Record<string, StepRunner> = {
  set_value: ({ step, ctx, log }) => {
    const value = configString(step, "value", ctx);
    log(`Rendered template value (${value.length} chars)`);
    return { output: { value, text: value } };
  },
  "workflow.exit": ({ step, ctx, log }) => {
    const message = configString(step, "message", ctx).trim() || "Exited workflow early.";
    log(message);
    return { output: { exited: true, text: message } };
  },
  [FOREACH_STEP_TYPE]: async ({ step, ctx, log, loopBody }) => {
    const body = loopBody ?? [];
    if (!body.length) {
      throw new Error(
        "Workflow: For each needs at least one step between it and Workflow: End each.",
      );
    }
    const itemsRaw = configString(step, "items", ctx);
    if (!itemsRaw) {
      throw new Error("Items is required — provide a JSON array or a template that resolves to one.");
    }
    let parsedItems: unknown;
    try {
      parsedItems = JSON.parse(itemsRaw);
    } catch {
      throw new Error(
        `Items must resolve to a JSON array. Received: ${itemsRaw.slice(0, 200)}`,
      );
    }
    if (!Array.isArray(parsedItems)) {
      throw new Error("Items must resolve to a JSON array.");
    }
    const items = parsedItems;
    const maxIterations = parseBoundedInteger(
      configString(step, "max_iterations", ctx),
      "max_iterations",
      1,
      FOREACH_MAX_ITERATIONS_LIMIT,
      FOREACH_MAX_ITERATIONS_DEFAULT,
    );
    if (items.length > maxIterations) {
      throw new Error(
        `Items array has ${items.length} entries, which exceeds max_iterations=${maxIterations}. Increase max_iterations (up to ${FOREACH_MAX_ITERATIONS_LIMIT}) or limit items before the loop.`,
      );
    }
    const itemVar = configString(step, "item_var", ctx) || "item";
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(itemVar)) {
      throw new Error(
        `Invalid item_var "${itemVar}". Use a letter or underscore followed by letters, digits, or underscores.`,
      );
    }
    if (RESERVED_LOOP_VAR_NAMES.has(itemVar)) {
      throw new Error(
        `Invalid item_var "${itemVar}". "${itemVar}" is reserved; choose another name such as "item".`,
      );
    }

    const outerPrevious = ctx.previous;
    const outerLoop = ctx.loop;
    const iterations: Array<{
      index: number;
      index0: number;
      item: unknown;
      steps: Array<Record<string, unknown>>;
    }> = [];
    let exited = false;
    let exitMessage = "";
    log(
      `Starting loop over ${items.length} item(s) (max_iterations=${maxIterations}, item_var=${itemVar})`,
    );
    try {
      for (let idx = 0; idx < items.length; idx += 1) {
        const item = items[idx];
        ctx.loop = {
          item,
          item_var: itemVar,
          index: idx + 1,
          index0: idx,
          first: idx === 0,
          last: idx === items.length - 1,
          length: items.length,
        };
        ctx.previous = outerPrevious;
        const stepResults: Array<Record<string, unknown>> = [];
        let iterationExited = false;
        log(`Iteration ${idx + 1}/${items.length}: started`);
        for (const entry of body) {
          const result = await executeWorkflowStep(entry.step, ctx);
          rememberStepOutput(ctx, entry.index, result.output);
          if (!isStepSkipped(result)) ctx.previous = result.output;
          stepResults.push({
            step_id: result.step_id,
            name: entry.step.name,
            type: entry.step.type,
            ok: result.ok,
            skipped: isStepSkipped(result),
            ...(result.handled_error ? { handled_error: true } : {}),
            output: result.output,
            ...(result.error ? { error: result.error } : {}),
            duration_ms: result.duration_ms,
            logs: result.logs,
          });
          if (!result.ok) {
            const message = `Iteration ${idx + 1}/${items.length} step "${entry.step.name}" failed: ${result.error || "unknown error"}`;
            log(message, "error");
            throw new Error(message);
          }
          if (isStepPaused(result)) {
            throw new Error(
              `Step "${entry.step.name}" (approval.request) is not supported inside workflow.foreach.`,
            );
          }
          if (isStepExited(result)) {
            const out =
              result.output && typeof result.output === "object"
                ? (result.output as Record<string, unknown>)
                : {};
            exitMessage =
              typeof out.text === "string" && out.text.trim()
                ? out.text.trim()
                : "Exited workflow early.";
            exited = true;
            iterationExited = true;
            log(`Iteration ${idx + 1}/${items.length} step "${entry.step.name}": exited — ${exitMessage}`);
          } else if (isStepSkipped(result)) {
            log(`Iteration ${idx + 1}/${items.length} step "${entry.step.name}": skipped`);
          } else {
            log(
              `Iteration ${idx + 1}/${items.length} step "${entry.step.name}": completed in ${result.duration_ms}ms${result.handled_error ? " (continued after error)" : ""}`,
            );
          }
          if (iterationExited) break;
        }
        iterations.push({ index: idx + 1, index0: idx, item, steps: stepResults });
        if (exited) break;
      }
    } finally {
      ctx.loop = outerLoop;
      ctx.previous = outerPrevious;
    }
    const output = {
      count: iterations.length,
      total: items.length,
      results: iterations,
      text: exited ? exitMessage : `Processed ${iterations.length} item(s).`,
      ...(exited ? { exited: true, exit_message: exitMessage } : {}),
    };
    log(
      exited
        ? `Loop exited early: ${exitMessage}`
        : `Completed loop: ${iterations.length} iteration(s)`,
    );
    return { output };
  },
  [END_FOREACH_STEP_TYPE]: ({ log }) => {
    const text = "End of each block marker.";
    log(text);
    return { output: { marker: true, text } };
  },
  "approval.request": ({ step, ctx, log }) => {
    const title = configString(step, "title", ctx).trim() || "Approval required";
    const message = configString(step, "message", ctx).trim();
    log(`Paused awaiting approval: ${title}`);
    return {
      output: {
        pending: true,
        title,
        message,
        requested_at: new Date().toISOString(),
      },
    };
  },
  "http.request": async ({ step, ctx, log }) => {
    const method = configString(step, "method", ctx) || "GET";
    const url = configString(step, "url", ctx);
    if (!url) throw new Error("An HTTP URL is required.");
    const headers = configString(step, "headers", ctx);
    const query = configString(step, "query", ctx);
    const body = configString(step, "body", ctx);
    const auth = configString(step, "auth", ctx) || "none";
    const authSecret = configString(step, "auth_secret", ctx);
    const authHeader = configString(step, "auth_header", ctx);
    const authUsername = configString(step, "auth_username", ctx);
    const responsePath = configString(step, "response_path", ctx);
    const timeoutRaw = configString(step, "timeout_ms", ctx);
    const failOnError = parseStepBoolean(
      configString(step, "fail_on_error", ctx),
      true,
      "fail_on_error",
    );

    log(`HTTP ${method.toUpperCase()} ${url}`);
    const result = await httpRequest({
      method,
      url,
      headers: headers || undefined,
      query: query || undefined,
      body: body || undefined,
      auth,
      auth_secret: authSecret || undefined,
      auth_header: authHeader || undefined,
      auth_username: authUsername || undefined,
      response_path: responsePath || undefined,
      timeout_ms: timeoutRaw || undefined,
    });

    if (failOnError && !result.ok) {
      const preview = httpResponsePreview(result);
      throw new Error(
        `HTTP ${result.status} ${result.status_text}${preview ? `: ${preview}` : ""}`,
      );
    }
    log(`HTTP ${result.status} ${result.status_text} (${result.duration_ms} ms)`);
    return { output: httpStepOutput(result) };
  },
  "team.activity_digest": ({ step, ctx, log }) => {
    const scopeRaw = configString(step, "scope", ctx).trim().toLowerCase();
    const scope = scopeRaw === "team" ? "team" : "member";
    const windowRaw = Number(configString(step, "window_hours", ctx) || "");
    const digest = buildActivityDigest({
      scope,
      memberId: scope === "member" ? ctx.defaultMemberId || null : null,
      windowHours: Number.isFinite(windowRaw) && windowRaw > 0 ? windowRaw : undefined,
      excludeExecutionId: ctx.executionId ?? null,
    });
    log(
      `Built activity digest: ${digest.execution_count} execution(s), ${digest.failed_step_count} failed step(s), ${digest.skipped_step_count} skipped step(s), ${digest.repeated_ticket_count} repeated ticket(s)`,
    );
    return { output: digest };
  },
  "team.member_roster": ({ step, ctx, log }) => {
    const memberId = configString(step, "member_id", ctx).trim();
    const roster = buildMemberRoster({ memberId: memberId || null });
    log(`Built member roster: ${roster.count} member(s)`);
    return { output: roster };
  },
  "team.usage_report": ({ step, ctx, log }) => {
    const scopeRaw = configString(step, "scope", ctx).trim().toLowerCase();
    const scope = scopeRaw === "team" ? "team" : "member";
    const windowRaw = Number(configString(step, "window_hours", ctx) || "");
    const report = buildTeamUsageReport({
      scope,
      memberId: scope === "member" ? ctx.defaultMemberId || null : null,
      windowHours: Number.isFinite(windowRaw) && windowRaw > 0 ? windowRaw : undefined,
    });
    log(
      `Built usage report: ${report.turn_count} AI turn(s), ${report.total_tokens} token(s), cost=${report.total_cost_usd != null ? `$${report.total_cost_usd.toFixed(4)}` : "unavailable"}`,
    );
    return { output: report };
  },
  "team.execution_lookup": ({ step, ctx, log }) => {
    const lookup = buildExecutionLookup({
      executionId: configString(step, "execution_id", ctx),
      workflowId: configString(step, "workflow_id", ctx),
      memberId: configString(step, "member_id", ctx),
      status: configString(step, "status", ctx),
      excludeExecutionId: ctx.executionId ?? null,
    });
    log(
      lookup.found
        ? `Found execution ${lookup.execution_id} (${lookup.status}, ${lookup.failed_steps.length} failed step(s))`
        : "No matching execution found.",
    );
    return { output: lookup };
  },
  "team.schedule_health": ({ step, ctx, log }) => {
    const scopeRaw = configString(step, "scope", ctx).trim().toLowerCase();
    const scope = scopeRaw === "team" ? "team" : "member";
    const health = buildScheduleHealth({
      scope,
      memberId: scope === "member" ? ctx.defaultMemberId || null : null,
      status: configString(step, "status", ctx),
    });
    log(
      `Built schedule health: ${health.schedule_count} shown of ${health.total_count}, ${health.failing_count} failing, ${health.paused_count} paused`,
    );
    return { output: health };
  },
  "chat.message": ({ step, ctx, log }) => {
    const memberId = configString(step, "member_id", ctx) || ctx.defaultMemberId || "";
    if (!memberId) throw new Error("No member is assigned to this workflow.");
    const text = configString(step, "text", ctx);
    if (!text) throw new Error("Message text is required.");
    const workflowName = ctx.workflowId ? readWorkflow(ctx.workflowId)?.name : "";
    const title = configString(step, "title", ctx) || workflowName || "Automation update";
    const chat = createAutomationChat(memberId, { title, content: text });
    log(`Posted message to chat ${chat.id} for ${memberId}`);
    const message = chat.messages[chat.messages.length - 1];
    return {
      output: {
        chat_id: chat.id,
        title: chat.title,
        text,
        member_id: memberId,
        at: message?.at ?? chat.updated_at,
      },
    };
  },
  "ai.run": async ({ step, ctx, log }) => {
    const memberId = configString(step, "member_id", ctx) || ctx.defaultMemberId || "";
    const prompt = configString(step, "prompt", ctx);
    const providerOverride = configString(step, "provider", ctx) || "";
    const modelOverride = configString(step, "model", ctx) || "";
    const workingDirectory = configString(step, "working_directory", ctx) || "";
    if (!memberId) throw new Error("No member is assigned to this workflow.");
    if (!prompt) throw new Error("Prompt is required.");
    const explicitChatId = configString(step, "chat_id", ctx);
    let chatId = explicitChatId || ctx.memberChats?.[memberId];
    const attribution = {
      execution_id: ctx.executionId || null,
      workflow_id: ctx.workflowId || null,
      step_id: step.id,
      source: "workflow" as const,
    };
    if (!chatId) {
      chatId = createChat(memberId, attribution).id;
      if (ctx.memberChats) {
        ctx.memberChats[memberId] = chatId;
      }
      log(`Created chat session ${chatId} for ${memberId}`);
    } else {
      log(`Reusing chat session ${chatId} for ${memberId}`);
    }
    const preview = prompt.replace(/\s+/g, " ").slice(0, 140);
    const overrideNote = [
      providerOverride && `provider=${providerOverride}`,
      modelOverride && `model=${modelOverride}`,
      workingDirectory && `cwd=${workingDirectory}`,
    ]
      .filter(Boolean)
      .join(", ");
    log(
      `Sending prompt to ${memberId}${overrideNote ? ` (${overrideNote})` : ""}: "${preview}${prompt.length > 140 ? "…" : ""}"`,
    );
    const chat = await sendChatMessage(memberId, chatId, prompt, {
      skipHostShortcuts: true,
      ...(providerOverride ? { provider: providerOverride } : {}),
      ...(modelOverride ? { model: modelOverride } : {}),
      ...(workingDirectory ? { workingDirectory } : {}),
      ...attribution,
    });
    const lastAssistant = [...chat.messages]
      .reverse()
      .find((m) => m.role === "assistant");
    const reply = lastAssistant?.content ?? "";
    const analytics = lastAssistant?.analytics;
    log(`Received reply from ${memberId} (${reply.length} chars)`);
    if (analytics) {
      log(formatAnalyticsLogLine(analytics));
    }
    const structured = extractStructuredOutput(reply);
    if (Object.keys(structured).length) {
      log(`Parsed structured fields: ${Object.keys(structured).join(", ")}`);
    }
    return {
      output: {
        ...ctx.input,
        member_id: memberId,
        chat_id: chat.id,
        execution_id: attribution.execution_id,
        workflow_id: attribution.workflow_id,
        step_id: step.id,
        reply,
        text: reply,
        ...structured,
        ...(analytics ? { analytics } : {}),
      },
      analytics,
    };
  },
};

async function runStepHandler(
  step: WorkflowStep,
  ctx: StepRunContext,
  log: StepLogger,
  loopBody?: ExecuteWorkflowStepOptions["loopBody"],
): Promise<StepRunnerResult> {
  const builtin = BUILTIN_STEP_RUNNERS[step.type];
  if (builtin) {
    return builtin({
      step,
      ctx,
      log,
      ...(loopBody ? { loopBody } : {}),
    });
  }
  const pluginOutput = await executePluginWorkflowStep(step, ctx, {
    configString,
    isTruthyWhen,
    log,
  });
  if (pluginOutput === undefined) {
    throw new Error(`Unknown step type "${(step as WorkflowStep).type}".`);
  }
  return { output: pluginOutput };
}

export async function executeWorkflowStep(
  step: WorkflowStep,
  ctx: StepRunContext,
  options?: ExecuteWorkflowStepOptions,
): Promise<StepRunResult> {
  const started = Date.now();
  const logs: StepLogEntry[] = [];
  const log: StepLogger = (message, level = "info") => {
    logs.push({
      at: new Date().toISOString(),
      elapsed_ms: Date.now() - started,
      level,
      message,
    });
  };
  log(`Starting "${step.name}" (${step.type})`);
  try {
    // Optional gate: any step may set config.when to skip without failing the run.
    if (Object.prototype.hasOwnProperty.call(step.config ?? {}, "when")) {
      const whenRaw = configString(step, "when", ctx);
      if (!isTruthyWhen(whenRaw)) {
        const reason = `Skipped — “Only run when” was ${JSON.stringify(whenRaw || "")} (need true/yes/1).`;
        log(reason);
        const duration_ms = Date.now() - started;
        return {
          ok: true,
          step_id: step.id,
          type: step.type,
          output: {
            skipped: true,
            when: whenRaw,
            text: reason,
          },
          logs,
          duration_ms,
        };
      }
    }

    const policy = parseOnError(configString(step, "on_error", ctx));
    const retryAttempts =
      policy === "retry"
        ? parseBoundedInteger(
            configString(step, "retry_attempts", ctx),
            "retry_attempts",
            0,
            RETRY_ATTEMPTS_LIMIT,
            RETRY_ATTEMPTS_DEFAULT,
          )
        : 0;
    const retryDelayMs =
      policy === "retry"
        ? parseBoundedInteger(
            configString(step, "retry_delay_ms", ctx),
            "retry_delay_ms",
            0,
            RETRY_DELAY_MS_LIMIT,
            RETRY_DELAY_MS_DEFAULT,
          )
        : 0;
    const maxAttempts = 1 + retryAttempts;
    let attempt = 0;

    while (true) {
      attempt += 1;
      if (attempt > 1) {
        log(`Retrying "${step.name}" (attempt ${attempt}/${maxAttempts})`);
      }
      try {
        const result = await runStepHandler(step, ctx, log, options?.loopBody);
        const duration_ms = Date.now() - started;
        log(
          `Completed in ${duration_ms}ms${attempt > 1 ? ` after ${attempt} attempt(s)` : ""}`,
        );
        return {
          ok: true,
          step_id: step.id,
          type: step.type,
          output: result.output,
          logs,
          duration_ms,
          ...(result.analytics
            ? { analytics: { ...result.analytics, duration_ms } }
            : {}),
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (attempt < maxAttempts) {
          log(
            `Attempt ${attempt}/${maxAttempts} failed: ${message} — retrying in ${retryDelayMs}ms`,
            "error",
          );
          if (retryDelayMs > 0) await sleep(retryDelayMs);
          continue;
        }
        if (policy === "continue") {
          const duration_ms = Date.now() - started;
          log(
            `Failed after ${duration_ms}ms: ${message} — continuing because on_error=continue`,
            "error",
          );
          return {
            ok: true,
            step_id: step.id,
            type: step.type,
            output: {
              handled_error: true,
              error: message,
              text: `Step failed but workflow continued: ${message}`,
            },
            logs,
            duration_ms,
            handled_error: true,
          };
        }
        throw err;
      }
    }
  } catch (err) {
    const duration_ms = Date.now() - started;
    const error = err instanceof Error ? err.message : String(err);
    log(`Failed after ${duration_ms}ms: ${error}`, "error");
    return {
      ok: false,
      step_id: step.id,
      type: step.type,
      output: null,
      logs,
      error,
      duration_ms,
    };
  }
}

export function normalizeWorkflowSteps(workflow: WorkflowDef): WorkflowStep[] {
  const steps = Array.isArray(workflow.steps) ? workflow.steps : [];
  return steps.map((step, index) => ({
    id: String(step.id || `step-${index + 1}`),
    name: String(step.name || step.type || `Step ${index + 1}`),
    type: step.type,
    config: step.config && typeof step.config === "object" ? { ...step.config } : {},
  }));
}

/**
 * Member that runs ai.run when a step leaves member_id blank.
 * Prefer the member who started the execution (schedule, member Run, webhook);
 * fall back to the workflow's first listed member.
 */
export function resolveWorkflowDefaultMemberId(
  workflow: WorkflowDef,
  executingMemberId?: string | null,
): string {
  const listed = (workflow.members ?? []).map((id) => String(id).trim()).filter(Boolean);
  const executing =
    typeof executingMemberId === "string" && executingMemberId.trim()
      ? executingMemberId.trim()
      : "";
  if (executing && memberExists(executing)) return executing;
  return listed[0] || "";
}

export async function testWorkflowStep(args: {
  workflowId: string;
  stepId: string;
  /** Simulated previous-step output for independent testing. */
  previous?: unknown;
  /**
   * Outputs from earlier steps (keyed by step id and/or 1-based number) so
   * templates like {{steps.2.output.enough_detail}} resolve when testing mid-chain.
   */
  prior?: Record<string, unknown>;
  input?: Record<string, unknown>;
  /** Member running the test (workflow default for blank ai.run member_id). */
  executingMemberId?: string | null;
}): Promise<StepRunResult> {
  if (!workflowExists(args.workflowId)) {
    throw new Error(`Unknown workflow "${args.workflowId}".`);
  }
  const workflow = readWorkflow(args.workflowId);
  const steps = normalizeWorkflowSteps(workflow);
  const step = steps.find((s) => s.id === args.stepId);
  if (!step) throw new Error(`Unknown step "${args.stepId}" in workflow "${args.workflowId}".`);
  // Policy-as-code: testing a gated write step directly still requires an
  // unconditional approval gate earlier in the workflow.
  const targetIndex = steps.findIndex((s) => s.id === step.id);
  const governanceIssues = evaluateWorkflowGovernance(steps, loadGovernancePolicy());
  const stepIssue = governanceIssues.find((issue) => issue.step_index === targetIndex);
  if (stepIssue) {
    const message = stepIssue.message;
    return {
      ok: false,
      step_id: step.id,
      type: step.type,
      output: { blocked: true, error: message, issues: governanceIssues },
      logs: [
        {
          at: new Date().toISOString(),
          elapsed_ms: 0,
          level: "error",
          message,
        },
      ],
      error: message,
      duration_ms: 0,
    };
  }

  const stepIndex = steps.findIndex((s) => s.id === args.stepId);
  const enclosingLoopStart = findEnclosingForeachStart(steps, stepIndex);
  if (enclosingLoopStart !== null) {
    const enclosing = steps[enclosingLoopStart];
    const error = `Step "${step.name}" runs inside a Workflow: For each block. Test the "${enclosing.name}" step to run the whole loop.`;
    return {
      ok: false,
      step_id: step.id,
      type: step.type,
      output: null,
      logs: [
        {
          at: new Date().toISOString(),
          elapsed_ms: 0,
          level: "error",
          message: error,
        },
      ],
      error,
      duration_ms: 0,
    };
  }
  const prevStep = stepIndex > 0 ? steps[stepIndex - 1] : null;
  const ctx: StepRunContext = {
    input: args.input && typeof args.input === "object" ? args.input : {},
    steps: {},
    previous: args.previous ?? null,
    defaultMemberId: resolveWorkflowDefaultMemberId(workflow, args.executingMemberId),
  };
  if (args.prior && typeof args.prior === "object") {
    for (const [key, output] of Object.entries(args.prior)) {
      const idx = steps.findIndex((s, i) => s.id === key || String(i + 1) === key);
      if (idx >= 0 && idx < stepIndex) {
        rememberStepOutput(ctx, idx, output);
      }
    }
  }
  if (prevStep && args.previous !== undefined) {
    rememberStepOutput(ctx, stepIndex - 1, args.previous);
  }
  const options: ExecuteWorkflowStepOptions =
    step.type === FOREACH_STEP_TYPE
      ? {
          loopBody: (() => {
            const endIndex = findForeachBlockEnd(steps, stepIndex);
            return steps
              .slice(stepIndex + 1, endIndex)
              .map((bodyStep, offset) => ({
                step: bodyStep,
                index: stepIndex + 1 + offset,
              }));
          })(),
        }
      : {};
  return executeWorkflowStep(step, ctx, options);
}

/** Snapshot persisted so an approved run can resume without re-executing earlier steps. */
export type WorkflowResumeState = {
  steps?: Record<string, { output: unknown }>;
  previous?: unknown;
  memberChats?: Record<string, string>;
  defaultMemberId?: string;
};

export type WorkflowPauseInfo = {
  step_id: string;
  step_index: number;
  type: "approval.request";
  title: string;
  message: string;
  requested_at: string;
  resume: {
    steps: Record<string, { output: unknown }>;
    previous: unknown;
    memberChats: Record<string, string>;
    defaultMemberId?: string;
  };
};

export type RunWorkflowStepsArgs = {
  workflowId: string;
  input?: Record<string, unknown>;
  /** When set, stop after this step (inclusive). */
  throughStepId?: string;
  /**
   * When set, rebuild context by re-running earlier steps (not returned in
   * `results`), then execute from this step through the end (or throughStepId).
   */
  fromStepId?: string;
  /**
   * Resume a paused run at `startIndex` (the step after the approval step)
   * using the persisted context snapshot, without re-running earlier steps.
   */
  resume?: WorkflowResumeState & { startIndex: number };
  /** Attribute ai.run AI turns to this execution. */
  executionId?: string | null;
  /** Member who started the run (schedule, member API, webhook). */
  executingMemberId?: string | null;
};

export type RunWorkflowStepsResult = {
  workflow_id: string;
  ok: boolean;
  /** Non-empty when the run was refused; nothing was executed. */
  blocked: WorkflowRequirementIssue[];
  results: StepRunResult[];
  /** 0-based index of the first result step in the workflow (fromStepId / resume). */
  from_step_index: number;
  output: unknown;
  analytics: WorkflowAnalyticsSummary;
  /** Set when a step paused the run (approval.request) — caller persists and waits. */
  paused?: WorkflowPauseInfo | null;
};

async function executeWorkflowStepTraced(
  step: WorkflowStep,
  ctx: StepRunContext,
  workflowId: string,
  options?: ExecuteWorkflowStepOptions,
): Promise<StepRunResult> {
  const stepType = String(step.type || "unknown");
  const span = startSpan(`workflow.step ${stepType}`, {
    "workflow.id": workflowId,
    "workflow.step.id": String(step.id || ""),
    "workflow.step.type": stepType,
  });
  const spanContext = {
    traceId: span.traceId,
    spanId: span.spanId,
    traceFlags: span.traceFlags,
  };
  try {
    const result = await withObservabilityContext(spanContext, () =>
      executeWorkflowStep(step, ctx, options),
    );
    const status = !result.ok
      ? "failed"
      : isStepSkipped(result)
        ? "skipped"
        : isStepPaused(result)
          ? "paused"
          : isStepExited(result)
            ? "exited"
            : "succeeded";
    metrics.workflowStepsTotal.inc({ type: stepType, status });
    if (typeof result.duration_ms === "number" && Number.isFinite(result.duration_ms)) {
      metrics.workflowStepDurationSeconds.observe(
        Math.max(0, result.duration_ms) / 1000,
        { type: stepType, status },
      );
    }
    finishSpan(
      span,
      result.ok ? "ok" : "error",
      result.ok ? undefined : new Error(result.error || `Workflow step "${step.id}" failed`),
      { "workflow.step.status": status },
    );
    return result;
  } catch (err) {
    metrics.workflowStepsTotal.inc({ type: stepType, status: "error" });
    finishSpan(span, "error", err, { "workflow.step.status": "error" });
    throw err;
  }
}

export function runWorkflowSteps(args: RunWorkflowStepsArgs): Promise<RunWorkflowStepsResult> {
  return withSpan(
    "workflow.run",
    () => runWorkflowStepsInner(args),
    {
      "workflow.id": args.workflowId,
      ...(args.executionId ? { "execution.id": args.executionId } : {}),
      ...(args.executingMemberId ? { "member.id": args.executingMemberId } : {}),
      ...(args.fromStepId ? { "workflow.from_step_id": args.fromStepId } : {}),
      ...(args.resume ? { "workflow.resume_start_index": args.resume.startIndex } : {}),
    },
  );
}

async function runWorkflowStepsInner(
  args: RunWorkflowStepsArgs,
): Promise<RunWorkflowStepsResult> {
  if (!workflowExists(args.workflowId)) {
    throw new Error(`Unknown workflow "${args.workflowId}".`);
  }
  const workflow = readWorkflow(args.workflowId);
  const steps = normalizeWorkflowSteps(workflow);
  validateWorkflowControlFlow(steps);
  const runInput = args.input && typeof args.input === "object" ? args.input : {};

  // Policy-as-code: refuse the run before executing anything when a gated app
  // write lacks an unconditional approval.request step earlier in the workflow.
  const governanceIssues = evaluateWorkflowGovernance(steps);
  if (governanceIssues.length) {
    const first = governanceIssues[0];
    const issueStep = steps[first.step_index];
    const message = first.message;
    const blockedResult: StepRunResult = {
      ok: false,
      step_id: first.step_id,
      type: issueStep?.type ?? "governance",
      output: { blocked: true, error: message, issues: governanceIssues },
      logs: [
        {
          at: new Date().toISOString(),
          elapsed_ms: 0,
          level: "error",
          message,
        },
      ],
      error: message,
      step_index: first.step_index,
      duration_ms: 0,
    };
    return {
      workflow_id: args.workflowId,
      ok: false,
      blocked: governanceIssues,
      results: [blockedResult],
      from_step_index: 0,
      output: null,
      analytics: sumAiAnalytics([]),
    };
  }

  if (!steps.length) {
    return {
      workflow_id: args.workflowId,
      ok: true,
      blocked: [],
      results: [],
      from_step_index: 0,
      output: args.input ?? null,
      analytics: sumAiAnalytics([]),
    };
  }

  let startIndex = 0;
  if (args.resume) {
    startIndex = Math.min(steps.length, Math.max(0, Math.floor(args.resume.startIndex)));
  } else if (args.fromStepId) {
    const found = steps.findIndex((s) => s.id === args.fromStepId);
    if (found < 0) {
      throw new Error(
        `Unknown step "${args.fromStepId}" in workflow "${args.workflowId}".`,
      );
    }
    if (steps[found].type === END_FOREACH_STEP_TYPE) {
      throw new Error(
        `Step "${args.fromStepId}" is a workflow.end_foreach marker and cannot be started from directly.`,
      );
    }
    const enclosing = findEnclosingForeachStart(steps, found);
    if (enclosing !== null) {
      throw new Error(
        `Step "${args.fromStepId}" is inside a workflow.foreach block; retry from the enclosing workflow.foreach step instead.`,
      );
    }
    startIndex = found;
  }

  const ctx: StepRunContext = {
    input: runInput,
    steps: args.resume?.steps ? { ...args.resume.steps } : {},
    previous: args.resume ? (args.resume.previous ?? null) : null,
    defaultMemberId:
      args.resume?.defaultMemberId ||
      resolveWorkflowDefaultMemberId(workflow, args.executingMemberId),
    memberChats: args.resume?.memberChats ? { ...args.resume.memberChats } : {},
    executionId: args.executionId || null,
    workflowId: args.workflowId,
  };
  const results: StepRunResult[] = [];

  /**
   * Execute one top-level step. A workflow.foreach consumes its whole block
   * (body steps + end marker) and emits one aggregated result at its position.
   */
  const executeOuterStepAt = async (
    index: number,
  ): Promise<{ result: StepRunResult; nextIndex: number }> => {
    const step = steps[index];
    if (step.type === FOREACH_STEP_TYPE) {
      const endIndex = findForeachBlockEnd(steps, index);
      const loopBody = steps
        .slice(index + 1, endIndex)
        .map((bodyStep, offset) => ({
          step: bodyStep,
          index: index + 1 + offset,
        }));
      const result = await executeWorkflowStepTraced(step, ctx, args.workflowId, { loopBody });
      result.step_index = index;
      return { result, nextIndex: endIndex + 1 };
    }
    const result = await executeWorkflowStepTraced(step, ctx, args.workflowId);
    result.step_index = index;
    return { result, nextIndex: index + 1 };
  };

  // Rebuild {{steps.N}} / {{previous}} for a mid-run retry without re-recording
  // those earlier steps on the execution timeline. Resumed runs skip this:
  // their prior outputs come from the persisted approval snapshot.
  for (let i = 0; !args.resume && i < startIndex; ) {
    const { result: prior, nextIndex } = await executeOuterStepAt(i);
    if (!prior.ok) {
      throw new Error(
        `Could not rebuild context for retry: step "${prior.step_id}" failed (${prior.error || "unknown error"}).`,
      );
    }
    rememberStepOutput(ctx, i, prior.output);
    if (!isStepSkipped(prior)) {
      ctx.previous = prior.output;
    }
    if (isStepExited(prior)) {
      return {
        workflow_id: args.workflowId,
        ok: true,
        blocked: [],
        results: [],
        from_step_index: startIndex,
        output: ctx.previous,
        analytics: sumAiAnalytics([]),
      };
    }
    i = nextIndex;
  }

  for (let i = startIndex; i < steps.length; ) {
    const step = steps[i];
    const { result, nextIndex } = await executeOuterStepAt(i);
    results.push(result);
    if (!result.ok) {
      return {
        workflow_id: args.workflowId,
        ok: false,
        blocked: [],
        results,
        from_step_index: startIndex,
        output: ctx.previous,
        analytics: sumAiAnalytics(results.map((r) => r.analytics)),
      };
    }
    if (isStepPaused(result)) {
      const out = (result.output && typeof result.output === "object"
        ? result.output
        : {}) as Record<string, unknown>;
      const title =
        typeof out.title === "string" && out.title.trim() ? out.title.trim() : "Approval required";
      const message = typeof out.message === "string" ? out.message : "";
      const requestedAt =
        typeof out.requested_at === "string" && out.requested_at
          ? out.requested_at
          : new Date().toISOString();
      return {
        workflow_id: args.workflowId,
        ok: true,
        blocked: [],
        results,
        from_step_index: startIndex,
        output: ctx.previous,
        analytics: sumAiAnalytics(results.map((r) => r.analytics)),
        paused: {
          step_id: step.id,
          step_index: i,
          type: "approval.request",
          title,
          message,
          requested_at: requestedAt,
          resume: {
            steps: { ...ctx.steps },
            previous: ctx.previous,
            memberChats: { ...(ctx.memberChats ?? {}) },
            ...(ctx.defaultMemberId ? { defaultMemberId: ctx.defaultMemberId } : {}),
          },
        },
      };
    }
    rememberStepOutput(ctx, i, result.output);
    // Soft-skips keep the last real step as {{previous}} so a gated
    // workflow.exit (or any when-skip) does not wipe useful prior output.
    if (!isStepSkipped(result)) {
      ctx.previous = result.output;
    }
    if (isStepExited(result)) break;
    if (args.throughStepId && step.id === args.throughStepId) break;
    i = nextIndex;
  }

  return {
    workflow_id: args.workflowId,
    ok: true,
    blocked: [],
    results,
    from_step_index: startIndex,
    output: ctx.previous,
    analytics: sumAiAnalytics(results.map((r) => r.analytics)),
  };
}

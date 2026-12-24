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
import { createChat, sendChatMessage } from "./member-chat.js";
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

function withWhenField<T extends { fields: WorkflowStepField[] }>(def: T): T {
  return {
    ...def,
    fields: def.fields.some((f) => f.key === "when") ? def.fields : [...def.fields, WHEN_FIELD],
  };
}

/** Every step type gets an optional “Only run when” gate at the end of its field list. */
export function workflowStepTypes(): WorkflowStepTypeDef[] {
  return [...WORKFLOW_STEP_TYPES_BASE, ...listPluginWorkflowStepTypes()].map(withWhenField);
}

/** A value a workflow needs before it can run. */
export function stepTypeDefinition(type: string) {
  return workflowStepTypes().find((t) => t.type === type) ?? null;
}

export type WorkflowRequirementIssue = {
  kind: "missing_config" | "missing_input";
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

export function stepEventType(
  result: StepRunResult,
): "step-succeeded" | "step-failed" | "step-skipped" {
  if (!result.ok) return "step-failed";
  if (isStepSkipped(result)) return "step-skipped";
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
  if (o.skipped === true) {
    summary.skipped = true;
    if (typeof o.when === "string") summary.when = o.when;
    if (!opts?.omitText && typeof o.text === "string" && o.text.trim()) {
      summary.summary = eventDetailText(o.text);
    }
    return summary;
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
};

type StepRunner = (args: StepRunnerArgs) => Promise<StepRunnerResult> | StepRunnerResult;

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
): Promise<StepRunnerResult> {
  const builtin = BUILTIN_STEP_RUNNERS[step.type];
  if (builtin) return builtin({ step, ctx, log });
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
    let output: unknown;
    let analytics: AiStepAnalytics | undefined;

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

    const result = await runStepHandler(step, ctx, log);
    output = result.output;
    analytics = result.analytics;

    const duration_ms = Date.now() - started;
    log(`Completed in ${duration_ms}ms`);
    return {
      ok: true,
      step_id: step.id,
      type: step.type,
      output,
      logs,
      duration_ms,
      ...(analytics ? { analytics: { ...analytics, duration_ms } } : {}),
    };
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

  const stepIndex = steps.findIndex((s) => s.id === args.stepId);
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
  return executeWorkflowStep(step, ctx);
}

type RunWorkflowStepsArgs = {
  workflowId: string;
  input?: Record<string, unknown>;
  /** When set, stop after this step (inclusive). */
  throughStepId?: string;
  /**
   * When set, rebuild context by re-running earlier steps (not returned in
   * `results`), then execute from this step through the end (or throughStepId).
   */
  fromStepId?: string;
  /** Attribute ai.run AI turns to this execution. */
  executionId?: string | null;
  /** Member who started the run (schedule, member API, webhook). */
  executingMemberId?: string | null;
};

type RunWorkflowStepsResult = {
  workflow_id: string;
  ok: boolean;
  /** Non-empty when the run was refused; nothing was executed. */
  blocked: WorkflowRequirementIssue[];
  results: StepRunResult[];
  /** 0-based index of the first result step in the workflow (fromStepId). */
  from_step_index: number;
  output: unknown;
  analytics: WorkflowAnalyticsSummary;
};

async function executeWorkflowStepTraced(
  step: WorkflowStep,
  ctx: StepRunContext,
  workflowId: string,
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
      executeWorkflowStep(step, ctx),
    );
    const status = !result.ok
      ? "failed"
      : isStepSkipped(result)
        ? "skipped"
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
  const runInput = args.input && typeof args.input === "object" ? args.input : {};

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
  if (args.fromStepId) {
    const found = steps.findIndex((s) => s.id === args.fromStepId);
    if (found < 0) {
      throw new Error(
        `Unknown step "${args.fromStepId}" in workflow "${args.workflowId}".`,
      );
    }
    startIndex = found;
  }

  const ctx: StepRunContext = {
    input: runInput,
    steps: {},
    previous: null,
    defaultMemberId: resolveWorkflowDefaultMemberId(workflow, args.executingMemberId),
    memberChats: {},
    executionId: args.executionId || null,
    workflowId: args.workflowId,
  };
  const results: StepRunResult[] = [];

  // Rebuild {{steps.N}} / {{previous}} for a mid-run retry without re-recording
  // those earlier steps on the execution timeline.
  for (let i = 0; i < startIndex; i += 1) {
    const prior = await executeWorkflowStepTraced(steps[i], ctx, args.workflowId);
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
  }

  for (let i = startIndex; i < steps.length; i += 1) {
    const step = steps[i];
    const result = await executeWorkflowStepTraced(step, ctx, args.workflowId);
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
    rememberStepOutput(ctx, i, result.output);
    // Soft-skips keep the last real step as {{previous}} so a gated
    // workflow.exit (or any when-skip) does not wipe useful prior output.
    if (!isStepSkipped(result)) {
      ctx.previous = result.output;
    }
    if (isStepExited(result)) break;
    if (args.throughStepId && step.id === args.throughStepId) break;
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

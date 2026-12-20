import {
  formatAnalyticsLogLine,
  sumAiAnalytics,
  type AiStepAnalytics,
  type WorkflowAnalyticsSummary,
} from "./ai-analytics.js";
import { runDeclarativeAppAction } from "./declarative-app.js";
import { createChat, sendChatMessage } from "./member-chat.js";
import { memberExists, readWorkflow, workflowExists } from "./org.js";
import {
  executePluginWorkflowStep,
  listPluginWorkflowStepTypes,
  loadCatalogAppPlugins,
} from "./app-registry.js";
import {
  renderTemplate as renderTemplateKit,
  workflowConfigString,
  workflowIsTruthyWhen,
} from "./workflow-step-kit.js";
import type { WorkflowDef, WorkflowStep, WorkflowStepType } from "./types.js";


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
  /** Live org API option source (replaces per-app hardcoded dropdown fetchers in the UI). */
  optionsSource?: WorkflowStepOptionSource;
};

/** Shared gate: skip the step (without failing the run) unless the template resolves truthy. */
const WHEN_FIELD: WorkflowStepField = {
  key: "when",
  label: "Only run when (optional)",
  placeholder: "{{steps.2.output.enough_detail}}",
};

const WORKFLOW_STEP_TYPES_BASE: Array<{
  type: WorkflowStepType;
  label: string;
  description: string;
  fields: WorkflowStepField[];
  outputs?: WorkflowStepOutputPreset[];
}> = [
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
  {
    type: "app.action",
    label: "App: run declarative action",
    description:
      "Execute an action defined on a declarative integration app (catalog or team app.yaml). Credentials are resolved strictly from runtime storage.",
    fields: [
      {
        key: "app_id",
        label: "App ID",
        placeholder: "linear",
        required: true,
      },
      {
        key: "action",
        label: "Action name",
        placeholder: "create_issue",
        required: true,
      },
      {
        key: "params_json",
        label: "Action params (JSON, optional)",
        placeholder: '{"title": "{{input.title}}"}',
      },
      {
        key: "member",
        label: "Member credential scope (optional)",
        placeholder: "Workflow default member",
        options: "team-members",
      },
    ],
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
export const WORKFLOW_STEP_TYPES = [
  ...WORKFLOW_STEP_TYPES_BASE,
  ...listPluginWorkflowStepTypes(),
].map(withWhenField);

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

/** A value a workflow needs before it can run. */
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

export function stepTypeDefinition(type: string) {
  return WORKFLOW_STEP_TYPES.find((t) => t.type === type) ?? null;
}

/** Fields the step type marks as required, with the catalog metadata for each. */
export function requiredStepFields(type: string): WorkflowStepField[] {
  return (stepTypeDefinition(type)?.fields ?? []).filter((f) => f.required);
}

/** `{{input.a.b}}` → `a`. Root keys a workflow run must supply. */
export function requiredInputKeys(steps: WorkflowStep[]): string[] {
  const keys = new Set<string>();
  const pattern = /\{\{\s*input\.([A-Za-z0-9_]+)/g;
  for (const step of steps) {
    for (const value of Object.values(step.config ?? {})) {
      const text = asString(value);
      let match: RegExpExecArray | null;
      pattern.lastIndex = 0;
      while ((match = pattern.exec(text)) !== null) keys.add(match[1]);
    }
  }
  return [...keys].sort();
}

/** Human label for a declared input, falling back to the raw key. */
function inputLabel(workflow: WorkflowDef, key: string): string {
  const declared = (workflow.inputs ?? []).find((i) => i.key === key);
  return declared?.label?.trim() || key;
}

/**
 * Root input keys the run must supply: keys referenced through `{{input.x}}`
 * by any step, plus the workflow's own `required` declared inputs.
 * Declared inputs with `required: false` stay optional even when templated.
 */
export function requiredWorkflowInputs(workflow: WorkflowDef): string[] {
  const optional = new Set(
    (workflow.inputs ?? [])
      .filter((declared) => declared.required === false)
      .map((declared) => declared.key),
  );
  const keys = new Set(
    requiredInputKeys(workflow.steps ?? []).filter((key) => !optional.has(key)),
  );
  for (const declared of workflow.inputs ?? []) {
    if (declared.required !== false) keys.add(declared.key);
  }
  return [...keys].sort();
}

function isEmptyConfigValue(value: unknown): boolean {
  return asString(value).trim() === "";
}

/**
 * Everything a workflow still needs before it can run: unfilled required step
 * config, plus `{{input.x}}` values the run itself must supply.
 */
export function validateWorkflowRequirements(
  workflow: WorkflowDef,
  opts: { input?: Record<string, unknown> } = {},
): WorkflowRequirementIssue[] {
  const steps = normalizeWorkflowSteps(workflow);
  const issues: WorkflowRequirementIssue[] = [];

  steps.forEach((step, index) => {
    for (const field of requiredStepFields(step.type)) {
      if (!isEmptyConfigValue(step.config?.[field.key])) continue;
      issues.push({
        kind: "missing_config",
        step_id: step.id,
        step_index: index,
        step_name: step.name,
        field: field.key,
        field_label: field.label,
        message: `Step ${index + 1} "${step.name}" needs ${field.label}.`,
      });
    }
  });

  if (opts.input) {
    for (const key of requiredWorkflowInputs(workflow)) {
      if (!isEmptyConfigValue(opts.input[key])) continue;
      const ownerIndex = steps.findIndex((step) =>
        Object.values(step.config ?? {}).some((v) =>
          new RegExp(`\\{\\{\\s*input\\.${key}\\b`).test(asString(v)),
        ),
      );
      const owner = ownerIndex >= 0 ? steps[ownerIndex] : null;
      const label = inputLabel(workflow, key);
      issues.push({
        kind: "missing_input",
        step_id: owner?.id ?? steps[0]?.id ?? "",
        step_index: Math.max(ownerIndex, 0),
        step_name: owner?.name ?? "Run input",
        field: key,
        field_label: label,
        message: owner
          ? `This workflow cannot run without ${label} "${key}" (used by step ${ownerIndex + 1}).`
          : `This workflow cannot run without its required input "${key}".`,
      });
    }
  }

  return issues;
}

/** Issues that block a run outright: unfilled required config and missing inputs. */
export function blockingRequirements(
  workflow: WorkflowDef,
  input: Record<string, unknown> = {},
): WorkflowRequirementIssue[] {
  return validateWorkflowRequirements(workflow, { input });
}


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
  if (Array.isArray(o.tickets) && o.tickets.length) {
    summary.ticket_ids = o.tickets
      .slice(0, 5)
      .map((t) => (t && typeof t === "object" ? (t as { id?: unknown }).id : null))
      .filter((id) => id != null && id !== "");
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

function asString(value: unknown, fallback = ""): string {
  if (value == null) return fallback;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function getPath(root: unknown, path: string): unknown {
  const parts = path.split(".").filter(Boolean);
  let cur: unknown = root;
  for (const part of parts) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/**
 * Resolve `{{input.x}}`, `{{previous.y}}`, `{{steps.1.output.z}}` in strings.
 * Step numbers are 1-based (`{{steps.1…}}`, `{{steps.2…}}`). Step ids are not supported.
 */
export function renderTemplate(template: string, ctx: StepRunContext): string {
  return renderTemplateKit(template, ctx);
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

export async function executeWorkflowStep(
  step: WorkflowStep,
  ctx: StepRunContext,
): Promise<StepRunResult> {
  const started = Date.now();
  const logs: StepLogEntry[] = [];
  const log = (message: string, level: "info" | "error" = "info") => {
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

    switch (step.type) {
      case "set_value": {
        const value = configString(step, "value", ctx);
        log(`Rendered template value (${value.length} chars)`);
        output = { value, text: value };
        break;
      }
      case "workflow.exit": {
        const message =
          configString(step, "message", ctx).trim() || "Exited workflow early.";
        log(message);
        output = { exited: true, text: message };
        break;
      }
      case "ai.run": {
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
        analytics = lastAssistant?.analytics;
        log(`Received reply from ${memberId} (${reply.length} chars)`);
        if (analytics) {
          log(formatAnalyticsLogLine(analytics));
        }
        const structured = extractStructuredOutput(reply);
        if (Object.keys(structured).length) {
          log(`Parsed structured fields: ${Object.keys(structured).join(", ")}`);
        }
        output = {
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
        };
        break;
      }
      case "app.action": {
        const appId = configString(step, "app_id", ctx).trim();
        const action = configString(step, "action", ctx).trim();
        const memberId = configString(step, "member", ctx) || ctx.defaultMemberId || undefined;
        const paramsJson = configString(step, "params_json", ctx).trim();
        let params: Record<string, unknown> = {};
        if (paramsJson) {
          let parsed: unknown;
          try {
            parsed = JSON.parse(paramsJson);
          } catch (err) {
            throw new Error(
              `app.action params_json is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error("app.action params_json must be a JSON object.");
          }
          params = parsed as Record<string, unknown>;
        } else if (step.config?.params && typeof step.config.params === "object" && !Array.isArray(step.config.params)) {
          params = step.config.params as Record<string, unknown>;
        }
        log(`Running declarative action ${appId}.${action}…`);
        const res = await runDeclarativeAppAction({
          appId,
          action,
          params,
          memberId,
        });
        if (!res.ok) {
          throw new Error(res.error || res.text || `${appId}.${action} failed`);
        }
        output = {
          ...res.extracted,
          status: res.status,
          data: res.data,
          extracted: res.extracted,
          text: res.text,
        };
        break;
      }

      default: {
        const pluginOutput = await executePluginWorkflowStep(step, ctx, {
          configString,
          isTruthyWhen,
          log,
        });
        if (pluginOutput === undefined) {
          throw new Error(`Unknown step type "${(step as WorkflowStep).type}".`);
        }
        output = pluginOutput;
        break;
      }
    }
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

export async function runWorkflowSteps(args: {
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
}): Promise<{
  workflow_id: string;
  ok: boolean;
  /** Non-empty when the run was refused; nothing was executed. */
  blocked: WorkflowRequirementIssue[];
  results: StepRunResult[];
  /** 0-based index of the first result step in the workflow (fromStepId). */
  from_step_index: number;
  output: unknown;
  analytics: WorkflowAnalyticsSummary;
}> {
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
    const prior = await executeWorkflowStep(steps[i], ctx);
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
    const result = await executeWorkflowStep(step, ctx);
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

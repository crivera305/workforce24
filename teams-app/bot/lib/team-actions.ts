import { getMemberAnalytics } from "./member-chat.js";
import {
  queryEventsForExecutionsFromDb,
  queryExecutionByIdFromDb,
  queryExecutionsFromDb,
  syncExecutionFromDisk,
} from "./runtime-db.js";
import { readTeamSchedules } from "./schedules.js";
import {
  linkedWorkflowIds,
  listMemberSummaries,
  listMembers,
  listWorkflows,
} from "./team.js";
import type {
  MemberLastActivity,
  WorkflowDef,
  WorkflowSchedule,
} from "./types.js";

const DEFAULT_USAGE_WINDOW_HOURS = 168;
const MAX_USAGE_WINDOW_HOURS = 24 * 90;
const MAX_ROSTER_MEMBERS = 100;
const MAX_LOOKUP_EVENTS = 200;
const MAX_EVENT_SUMMARY_CHARS = 4000;
const MAX_EVENT_ERROR_CHARS = 1000;
const MAX_SCHEDULES = 100;

type ReportScope = "member" | "team";

function clampWindowHours(raw: unknown): number {
  const value = Number(raw ?? DEFAULT_USAGE_WINDOW_HOURS);
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_USAGE_WINDOW_HOURS;
  return Math.min(Math.max(Math.round(value), 1), MAX_USAGE_WINDOW_HOURS);
}

function truncate(value: string, max: number): string {
  const trimmed = value.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`;
}

function workflowNameMap(workflows: WorkflowDef[]): Map<string, WorkflowDef> {
  return new Map(workflows.map((workflow) => [workflow.id, workflow]));
}

function workflowDisplayName(workflowId: string, byId: Map<string, WorkflowDef>): string {
  const workflow = byId.get(workflowId);
  if (workflow?.name) return workflow.name;
  return workflowId === "webhook-chat" ? "Webhook Chat" : workflowId;
}

function formatUsd(value: number | null): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "cost unavailable";
  return `$${value.toFixed(4)}`;
}

// ---------------------------------------------------------------------------
// Team member roster
// ---------------------------------------------------------------------------

export type TeamRosterMember = {
  id: string;
  name: string;
  description: string;
  provider: string;
  model: string;
  local_backend: string | null;
  autonomous: boolean;
  apps: string[];
  skills: string[];
  workflows_count: number;
  workflows: Array<{ id: string; name: string }>;
  last_activity: MemberLastActivity | null;
};

export type TeamMemberRoster = {
  text: string;
  count: number;
  empty: boolean;
  members: TeamRosterMember[];
};

export type TeamMemberRosterOptions = {
  memberId?: string | null;
};

/**
 * List team members with model configuration, assignments, and latest activity.
 * Deterministic and read-only; suitable for status digests and routing workflows.
 */
export function buildMemberRoster(opts: TeamMemberRosterOptions = {}): TeamMemberRoster {
  const requestedMemberId = typeof opts.memberId === "string" ? opts.memberId.trim() : "";
  const workflows = listWorkflows();
  const workflowById = workflowNameMap(workflows);
  const summaries = listMemberSummaries().filter(
    (member) => !requestedMemberId || member.id === requestedMemberId,
  );

  const members: TeamRosterMember[] = summaries.slice(0, MAX_ROSTER_MEMBERS).map((member) => {
    const workflowIds = linkedWorkflowIds(member.id);
    return {
      id: member.id,
      name: member.name || member.id,
      description: member.description || "",
      provider: member.provider || "default",
      model: member.model || "",
      local_backend: member.local_backend || null,
      autonomous: Boolean(member.delegation?.autonomous),
      apps: Array.isArray(member.apps) ? [...member.apps] : [],
      skills: Array.isArray(member.skills) ? [...member.skills] : [],
      workflows_count: workflowIds.length,
      workflows: workflowIds.map((id) => ({
        id,
        name: workflowDisplayName(id, workflowById),
      })),
      last_activity: member.last_activity ?? null,
    };
  });

  const lines: string[] = [];
  const heading = requestedMemberId
    ? `# Team member roster — ${requestedMemberId}`
    : "# Team member roster";
  lines.push(heading);
  lines.push(
    `Members: ${members.length}${requestedMemberId ? ` (filtered to ${requestedMemberId})` : ""}`,
  );

  if (!members.length) {
    lines.push("", requestedMemberId ? `- No member found with id "${requestedMemberId}".` : "- No members.");
  } else {
    for (const member of members) {
      const config = member.provider ? `${member.provider}/${member.model || "default"}` : member.model;
      const apps = member.apps.length ? member.apps.join(", ") : "none";
      const skills = member.skills.length ? member.skills.join(", ") : "none";
      lines.push(
        `- ${member.name} (${member.id}) — ${config}${member.local_backend ? ` · backend=${member.local_backend}` : ""} · ${member.autonomous ? "autonomous" : "supervised"} · workflows: ${member.workflows_count} · apps: ${apps} · skills: ${skills}`,
      );
      if (member.description) lines.push(`  Description: ${member.description}`);
      if (member.last_activity) {
        const a = member.last_activity;
        const what =
          a.kind === "execution"
            ? `execution ${a.execution_id ?? "?"} (${a.workflow_name ?? a.workflow_id ?? "workflow"}) ${a.status ?? ""}`.trim()
            : `chat ${a.chat_id ?? "?"} "${a.chat_title ?? "Untitled"}"`;
        lines.push(`  Last activity: ${what} at ${a.at}`);
      } else {
        lines.push("  Last activity: none");
      }
    }
  }

  return {
    text: lines.join("\n"),
    count: members.length,
    empty: members.length === 0,
    members,
  };
}

// ---------------------------------------------------------------------------
// Team AI usage report
// ---------------------------------------------------------------------------

export type TeamUsageModelRow = {
  provider: string;
  model: string;
  turns: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  cost_usd: number | null;
  priced_turns: number;
};

export type TeamUsageMemberRow = {
  member_id: string;
  member_name: string;
  turns: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  cost_usd: number | null;
  priced_turns: number;
  avg_duration_ms: number | null;
};

export type TeamUsageReport = {
  text: string;
  scope: ReportScope;
  member_id: string | null;
  member_name: string | null;
  window_hours: number;
  window_start: string;
  window_end: string;
  member_count: number;
  turn_count: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  total_cost_usd: number | null;
  priced_turns: number;
  by_model: TeamUsageModelRow[];
  by_member: TeamUsageMemberRow[];
  empty: boolean;
};

export type TeamUsageReportOptions = {
  scope?: ReportScope;
  memberId?: string | null;
  windowHours?: number;
  now?: Date;
};

/**
 * Aggregate AI turns, tokens, and cost per member and model over a lookback
 * window. Uses persisted chat analytics (interactive and workflow turns).
 */
export function buildTeamUsageReport(opts: TeamUsageReportOptions = {}): TeamUsageReport {
  const windowHours = clampWindowHours(opts.windowHours);
  const now = opts.now ?? new Date();
  const windowEnd = now.toISOString();
  const windowStart = new Date(now.getTime() - windowHours * 3_600_000).toISOString();

  const requestedScope: ReportScope = opts.scope === "team" ? "team" : "member";
  const requestedMemberId = typeof opts.memberId === "string" ? opts.memberId.trim() : "";
  const memberId = requestedScope === "member" && requestedMemberId ? requestedMemberId : null;
  const scope: ReportScope = memberId ? "member" : "team";

  const members = listMembers();
  const memberById = new Map(members.map((member) => [member.id, member]));
  const selectedMembers = memberId
    ? members.filter((member) => member.id === memberId)
    : members;
  const memberName = memberId ? memberById.get(memberId)?.name ?? memberId : null;

  const byModel = new Map<string, TeamUsageModelRow>();
  const byMember: TeamUsageMemberRow[] = [];
  let turnCount = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let reasoningTokens = 0;
  let totalTokens = 0;
  let totalCostUsd = 0;
  let pricedTurns = 0;

  for (const member of selectedMembers) {
    const analytics = getMemberAnalytics(member.id, { since: windowStart });
    const summary = analytics.summary;
    turnCount += summary.turns;
    inputTokens += summary.input_tokens;
    outputTokens += summary.output_tokens;
    cacheReadTokens += summary.cache_read_tokens;
    cacheWriteTokens += summary.cache_write_tokens;
    reasoningTokens += summary.reasoning_tokens;
    totalTokens += summary.total_tokens;
    if (typeof summary.total_cost_usd === "number" && Number.isFinite(summary.total_cost_usd)) {
      totalCostUsd += summary.total_cost_usd;
    }
    pricedTurns += summary.priced_turns;

    if (summary.turns > 0) {
      byMember.push({
        member_id: member.id,
        member_name: member.name || member.id,
        turns: summary.turns,
        input_tokens: summary.input_tokens,
        output_tokens: summary.output_tokens,
        cache_read_tokens: summary.cache_read_tokens,
        cache_write_tokens: summary.cache_write_tokens,
        reasoning_tokens: summary.reasoning_tokens,
        total_tokens: summary.total_tokens,
        cost_usd:
          summary.priced_turns > 0 && Number.isFinite(summary.total_cost_usd as number)
            ? summary.total_cost_usd
            : null,
        priced_turns: summary.priced_turns,
        avg_duration_ms: summary.avg_duration_ms,
      });
    }

    for (const row of analytics.by_model) {
      const key = `${row.provider}::${row.model}`;
      const bucket = byModel.get(key) ?? {
        provider: row.provider,
        model: row.model,
        turns: 0,
        input_tokens: 0,
        output_tokens: 0,
        cache_read_tokens: 0,
        cache_write_tokens: 0,
        reasoning_tokens: 0,
        total_tokens: 0,
        cost_usd: null,
        priced_turns: 0,
      };
      bucket.turns += row.turns;
      bucket.input_tokens += row.input_tokens;
      bucket.output_tokens += row.output_tokens;
      bucket.cache_read_tokens += row.cache_read_tokens;
      bucket.cache_write_tokens += row.cache_write_tokens;
      bucket.reasoning_tokens += row.reasoning_tokens;
      bucket.total_tokens += row.total_tokens;
      if (row.priced_turns > 0) {
        const prev = bucket.cost_usd ?? 0;
        bucket.cost_usd = Number((prev + row.cost_usd).toFixed(6));
        bucket.priced_turns += row.priced_turns;
      }
      byModel.set(key, bucket);
    }
  }

  const modelRows = [...byModel.values()].sort(
    (a, b) => b.total_tokens - a.total_tokens || b.turns - a.turns,
  );
  byMember.sort((a, b) => b.total_tokens - a.total_tokens || b.turns - a.turns);
  const totalCost =
    pricedTurns > 0 ? Number(totalCostUsd.toFixed(6)) : null;

  const lines: string[] = [];
  const scopeLabel = scope === "member" && memberName ? memberName : "Whole team";
  lines.push(`# AI usage report — ${scopeLabel} — last ${windowHours}h`);
  lines.push(`Window: ${windowStart} → ${windowEnd}`);
  lines.push(
    `Members with turns: ${byMember.length} · Turns: ${turnCount} · Tokens: ${totalTokens} (in ${inputTokens} / out ${outputTokens}) · Cost: ${formatUsd(totalCost)}`,
  );

  lines.push("", "## By model");
  if (modelRows.length) {
    for (const row of modelRows) {
      lines.push(
        `- ${row.provider}/${row.model} — ${row.turns} turn${row.turns === 1 ? "" : "s"} · ${row.total_tokens} tokens (in ${row.input_tokens} / out ${row.output_tokens}) · ${formatUsd(row.cost_usd)}`,
      );
    }
  } else {
    lines.push("- No AI turns in window.");
  }

  lines.push("", "## By member");
  if (byMember.length) {
    for (const row of byMember) {
      const avg =
        typeof row.avg_duration_ms === "number" ? ` · avg ${Math.round(row.avg_duration_ms)}ms` : "";
      lines.push(
        `- ${row.member_name} (${row.member_id}) — ${row.turns} turn${row.turns === 1 ? "" : "s"} · ${row.total_tokens} tokens (in ${row.input_tokens} / out ${row.output_tokens}) · ${formatUsd(row.cost_usd)}${avg}`,
      );
    }
  } else {
    lines.push("- No member usage in window.");
  }

  return {
    text: lines.join("\n"),
    scope,
    member_id: memberId,
    member_name: memberName,
    window_hours: windowHours,
    window_start: windowStart,
    window_end: windowEnd,
    member_count: byMember.length,
    turn_count: turnCount,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    cache_read_tokens: cacheReadTokens,
    cache_write_tokens: cacheWriteTokens,
    reasoning_tokens: reasoningTokens,
    total_tokens: totalTokens,
    total_cost_usd: totalCost,
    priced_turns: pricedTurns,
    by_model: modelRows,
    by_member: byMember,
    empty: turnCount === 0,
  };
}

// ---------------------------------------------------------------------------
// Execution lookup
// ---------------------------------------------------------------------------

export type ExecutionLookupFailedStep = {
  step_id: string;
  step_name: string;
  step_type: string;
  error: string;
  at: string;
};

export type ExecutionLookupEvent = {
  id: string;
  type: string;
  at: string;
  step_id?: string;
  step_name?: string;
  step_type?: string;
  error?: string;
  summary?: string;
};

export type TeamExecutionLookup = {
  text: string;
  found: boolean;
  empty: boolean;
  execution_id: string | null;
  workflow_id: string | null;
  workflow_name: string | null;
  status: string | null;
  member_id: string | null;
  member_name: string | null;
  created_at: string | null;
  updated_at: string | null;
  duration_ms: number | null;
  steps: {
    total: number;
    succeeded: number;
    failed: number;
    skipped: number;
  } | null;
  tokens: { input: number; output: number; total: number } | null;
  cost_usd: number | null;
  failed_steps: ExecutionLookupFailedStep[];
  event_count: number;
  events: ExecutionLookupEvent[];
};

export type TeamExecutionLookupOptions = {
  executionId?: string | null;
  workflowId?: string | null;
  memberId?: string | null;
  status?: string | null;
  excludeExecutionId?: string | null;
};

function resolveWorkflowFilter(
  raw: string,
  workflows: WorkflowDef[],
): { id: string; name: string; def: WorkflowDef | null } | null {
  const value = raw.trim();
  if (!value) return null;
  const exact = workflows.find((workflow) => workflow.id === value);
  if (exact) return { id: exact.id, name: exact.name || exact.id, def: exact };
  const lowered = value.toLowerCase();
  const named = workflows.find(
    (workflow) => (workflow.name || "").trim().toLowerCase() === lowered,
  );
  if (named) return { id: named.id, name: named.name || named.id, def: named };
  return { id: value, name: value, def: null };
}

function resolveStepFromWorkflow(
  workflow: WorkflowDef | null,
  payload: Record<string, unknown>,
): { id: string; name: string; type: string } {
  const stepId = typeof payload.step_id === "string" ? payload.step_id : "";
  let step = workflow?.steps?.find((candidate) => candidate.id === stepId);
  if (!step && typeof payload.index === "number") {
    step = workflow?.steps?.[payload.index];
  }
  return {
    id: stepId || step?.id || "",
    name: step?.name || stepId || "step",
    type:
      step?.type ||
      (typeof payload.step_type === "string"
        ? payload.step_type
        : typeof payload.type === "string"
          ? payload.type
          : ""),
  };
}

function emptyExecutionLookup(
  message: string,
  filters: TeamExecutionLookupOptions,
): TeamExecutionLookup {
  return {
    text: `# Execution lookup\n${message}`,
    found: false,
    empty: true,
    execution_id: typeof filters.executionId === "string" && filters.executionId.trim() ? filters.executionId.trim() : null,
    workflow_id:
      typeof filters.workflowId === "string" && filters.workflowId.trim() ? filters.workflowId.trim() : null,
    workflow_name: null,
    status: null,
    member_id:
      typeof filters.memberId === "string" && filters.memberId.trim() ? filters.memberId.trim() : null,
    member_name: null,
    created_at: null,
    updated_at: null,
    duration_ms: null,
    steps: null,
    tokens: null,
    cost_usd: null,
    failed_steps: [],
    event_count: 0,
    events: [],
  };
}

/**
 * Look up one execution (by id, or the latest matching workflow/member/status)
 * with step counts, tokens/cost, failed steps, and a compact event trace.
 */
export function buildExecutionLookup(
  opts: TeamExecutionLookupOptions = {},
): TeamExecutionLookup {
  const requestedExecutionId =
    typeof opts.executionId === "string" ? opts.executionId.trim() : "";
  const workflows = listWorkflows();
  const workflowById = workflowNameMap(workflows);
  const workflowFilter = resolveWorkflowFilter(
    typeof opts.workflowId === "string" ? opts.workflowId : "",
    workflows,
  );
  const requestedMemberId = typeof opts.memberId === "string" ? opts.memberId.trim() : "";
  const requestedStatus = typeof opts.status === "string" ? opts.status.trim() : "";
  const excludeExecutionId =
    typeof opts.excludeExecutionId === "string" ? opts.excludeExecutionId.trim() : "";

  let summary = requestedExecutionId
    ? queryExecutionByIdFromDb(requestedExecutionId)
    : null;
  if (requestedExecutionId && !summary) {
    try {
      summary = syncExecutionFromDisk(requestedExecutionId);
    } catch {
      summary = null;
    }
  }

  if (!requestedExecutionId) {
    const matches = queryExecutionsFromDb({
      workflowId: workflowFilter?.id,
      memberId: requestedMemberId || undefined,
      status: requestedStatus || undefined,
      limit: 50,
    }).executions.filter((exec) => !excludeExecutionId || exec.id !== excludeExecutionId);
    summary = matches[0] ?? null;
  }

  if (!summary) {
    const parts: string[] = [];
    if (requestedExecutionId) parts.push(`execution_id="${requestedExecutionId}"`);
    if (workflowFilter) parts.push(`workflow="${workflowFilter.id}"`);
    if (requestedMemberId) parts.push(`member="${requestedMemberId}"`);
    if (requestedStatus) parts.push(`status="${requestedStatus}"`);
    const detail = parts.length ? ` matching ${parts.join(", ")}` : "";
    return emptyExecutionLookup(`No execution found${detail}.`, opts);
  }

  const workflow = workflowById.get(summary.workflow_id) ?? workflowFilter?.def ?? null;
  const workflowName =
    workflow?.name || (workflowFilter && workflowFilter.id === summary.workflow_id ? workflowFilter.name : null) ||
    workflowDisplayName(summary.workflow_id, workflowById);
  const member = summary.member_id
    ? listMembers().find((item) => item.id === summary!.member_id) ?? null
    : null;

  const rawEvents = queryEventsForExecutionsFromDb([summary.id], {
    limit: MAX_LOOKUP_EVENTS,
  });
  const failedSteps: ExecutionLookupFailedStep[] = [];
  const events: ExecutionLookupEvent[] = [];

  for (const event of rawEvents) {
    const payload = (event.payload && typeof event.payload === "object"
      ? event.payload
      : {}) as Record<string, unknown>;
    const step = resolveStepFromWorkflow(workflow, payload);
    const errorText = typeof payload.error === "string" ? truncate(payload.error, MAX_EVENT_ERROR_CHARS) : "";
    const summaryText =
      typeof payload.summary === "string"
        ? truncate(payload.summary, MAX_EVENT_SUMMARY_CHARS)
        : typeof payload.text === "string"
          ? truncate(payload.text, MAX_EVENT_SUMMARY_CHARS)
          : "";
    if (event.type === "step-failed") {
      failedSteps.push({
        step_id: step.id,
        step_name: step.name,
        step_type: step.type,
        error: errorText || "Unknown error",
        at: event.at,
      });
    }
    const compact: ExecutionLookupEvent = {
      id: event.id,
      type: event.type,
      at: event.at,
    };
    if (step.id || step.name !== "step" || step.type) {
      if (step.id) compact.step_id = step.id;
      if (step.name && step.name !== "step") compact.step_name = step.name;
      if (step.type) compact.step_type = step.type;
    }
    if (errorText) compact.error = errorText;
    if (summaryText) compact.summary = summaryText;
    events.push(compact);
  }

  const lines: string[] = [];
  lines.push(`# Execution ${summary.id} — ${workflowName}`);
  lines.push(`Status: ${summary.status}`);
  lines.push(
    `Member: ${member ? `${member.name || member.id} (${summary.member_id})` : summary.member_id ?? "unassigned"}`,
  );
  lines.push(`Workflow: ${workflowName} (${summary.workflow_id})`);
  lines.push(
    `Created: ${summary.created_at} · Updated: ${summary.updated_at}${summary.duration_ms != null ? ` · Duration: ${Math.round(summary.duration_ms)}ms` : ""}`,
  );
  lines.push(
    `Steps: ${summary.steps.total} total · ${summary.steps.succeeded} succeeded · ${summary.steps.failed} failed · ${summary.steps.skipped} skipped`,
  );
  lines.push(
    `Tokens: ${summary.tokens.total} (in ${summary.tokens.input} / out ${summary.tokens.output}) · Cost: ${formatUsd(summary.cost_usd)}`,
  );

  lines.push("", "## Failed steps");
  if (failedSteps.length) {
    for (const step of failedSteps) {
      lines.push(
        `- ${step.step_id || step.step_name} "${step.step_name}" (${step.step_type || "step"}) at ${step.at} — ${step.error}`,
      );
    }
  } else {
    lines.push("- None.");
  }

  lines.push("", "## Events");
  if (events.length) {
    for (const event of events) {
      const stepLabel = event.step_name || event.step_id;
      const detail = event.error
        ? ` — error: ${event.error}`
        : event.summary
          ? ` — ${truncate(event.summary.replace(/\s+/g, " "), 240)}`
          : "";
      lines.push(
        `- ${event.id} ${event.type} at ${event.at}${stepLabel ? ` · ${stepLabel}${event.step_type ? ` (${event.step_type})` : ""}` : ""}${detail}`,
      );
    }
  } else {
    lines.push("- No events recorded.");
  }

  if (rawEvents.length >= MAX_LOOKUP_EVENTS) {
    lines.push("", `(Showing the first ${MAX_LOOKUP_EVENTS} events.)`);
  }

  return {
    text: lines.join("\n"),
    found: true,
    empty: false,
    execution_id: summary.id,
    workflow_id: summary.workflow_id,
    workflow_name: workflowName,
    status: summary.status,
    member_id: summary.member_id,
    member_name: member ? member.name || member.id : null,
    created_at: summary.created_at,
    updated_at: summary.updated_at,
    duration_ms: summary.duration_ms,
    steps: summary.steps,
    tokens: summary.tokens,
    cost_usd: summary.cost_usd,
    failed_steps: failedSteps,
    event_count: rawEvents.length,
    events,
  };
}

// ---------------------------------------------------------------------------
// Schedule health
// ---------------------------------------------------------------------------

export type TeamScheduleHealthRow = WorkflowSchedule & {
  workflow_name: string;
  member_name: string;
  cadence: string;
  state: "enabled" | "paused";
  failing: boolean;
  last_summary: string;
};

export type TeamScheduleHealthReport = {
  text: string;
  scope: ReportScope;
  member_id: string | null;
  member_name: string | null;
  filter: string;
  total_count: number;
  schedule_count: number;
  enabled_count: number;
  paused_count: number;
  failing_count: number;
  schedules: TeamScheduleHealthRow[];
  empty: boolean;
};

export type TeamScheduleHealthOptions = {
  scope?: ReportScope;
  memberId?: string | null;
  status?: string | null;
};

function scheduleCadence(schedule: WorkflowSchedule): string {
  return schedule.mode === "recurring"
    ? `recurring every ${schedule.interval_minutes ?? "?"}m`
    : `once at ${schedule.run_at ?? schedule.next_run_at ?? "?"}`;
}

function scheduleLastSummary(schedule: WorkflowSchedule): string {
  if (!schedule.last_run_at) return "never run";
  const execution = schedule.last_execution_id ?? "no execution";
  return `last ${schedule.last_status ?? "unknown"} (${execution}) at ${schedule.last_run_at}`;
}

/**
 * Report schedule membership and health across a member or the whole team.
 * Optionally filter the returned rows to failing, paused, or enabled schedules.
 */
export function buildScheduleHealth(
  opts: TeamScheduleHealthOptions = {},
): TeamScheduleHealthReport {
  const workflows = listWorkflows();
  const workflowById = workflowNameMap(workflows);
  const members = listMembers();
  const memberById = new Map(members.map((member) => [member.id, member]));

  const requestedScope: ReportScope = opts.scope === "team" ? "team" : "member";
  const requestedMemberId = typeof opts.memberId === "string" ? opts.memberId.trim() : "";
  const memberId = requestedScope === "member" && requestedMemberId ? requestedMemberId : null;
  const scope: ReportScope = memberId ? "member" : "team";
  const memberName = memberId ? memberById.get(memberId)?.name ?? memberId : null;

  const statusRaw = typeof opts.status === "string" ? opts.status.trim().toLowerCase() : "";
  const filter = ["failing", "paused", "enabled"].includes(statusRaw) ? statusRaw : "all";

  const scoped = readTeamSchedules().filter(
    (schedule) => !memberId || schedule.member_id === memberId,
  );

  const rows: TeamScheduleHealthRow[] = scoped.map((schedule) => {
    const workflowName = workflowDisplayName(schedule.workflow_id, workflowById);
    const member = memberById.get(schedule.member_id);
    return {
      ...schedule,
      workflow_name: workflowName,
      member_name: member?.name || schedule.member_id,
      cadence: scheduleCadence(schedule),
      state: schedule.enabled ? "enabled" : "paused",
      failing: Boolean(schedule.enabled && schedule.last_status === "failed"),
      last_summary: scheduleLastSummary(schedule),
    };
  });

  const enabledCount = scoped.filter((schedule) => schedule.enabled).length;
  const pausedCount = scoped.filter((schedule) => !schedule.enabled).length;
  const failingCount = scoped.filter(
    (schedule) => schedule.enabled && schedule.last_status === "failed",
  ).length;

  const filtered = rows
    .filter((row) => {
      if (filter === "failing") return row.failing;
      if (filter === "paused") return row.state === "paused";
      if (filter === "enabled") return row.state === "enabled";
      return true;
    })
    .sort((a, b) => {
      if (a.failing !== b.failing) return a.failing ? -1 : 1;
      if (a.state !== b.state) return a.state === "enabled" ? -1 : 1;
      return a.next_run_at && b.next_run_at
        ? a.next_run_at.localeCompare(b.next_run_at)
        : String(a.next_run_at ?? "").localeCompare(String(b.next_run_at ?? ""));
    })
    .slice(0, MAX_SCHEDULES);

  const lines: string[] = [];
  const scopeLabel = scope === "member" && memberName ? memberName : "Whole team";
  lines.push(`# Schedule health — ${scopeLabel}`);
  lines.push(
    `Schedules: ${scoped.length} total · ${enabledCount} enabled · ${pausedCount} paused · ${failingCount} failing`,
  );
  if (filter !== "all") {
    lines.push(`Filter: ${filter} (${filtered.length} shown)`);
  }

  lines.push("", "## Schedules");
  if (filtered.length) {
    for (const schedule of filtered) {
      const next = schedule.next_run_at ? ` · next ${schedule.next_run_at}` : "";
      const flag = schedule.failing ? " · FAILING" : "";
      lines.push(
        `- "${schedule.name}" → ${schedule.workflow_name} · member=${schedule.member_name} (${schedule.member_id}) · ${schedule.cadence} · ${schedule.state} · ${schedule.last_summary}${next}${flag}`,
      );
    }
  } else {
    lines.push(scoped.length ? `- No schedules match filter "${filter}".` : "- No schedules configured.");
  }

  return {
    text: lines.join("\n"),
    scope,
    member_id: memberId,
    member_name: memberName,
    filter,
    total_count: scoped.length,
    schedule_count: filtered.length,
    enabled_count: enabledCount,
    paused_count: pausedCount,
    failing_count: failingCount,
    schedules: filtered,
    empty: filtered.length === 0,
  };
}

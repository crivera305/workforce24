import {
  queryEventsForExecutionsFromDb,
  queryExecutionsFromDb,
  queryTasksFromDb,
} from "./runtime-db.js";
import { listMemberSchedules, readTeamSchedules } from "./schedules.js";
import { listMembers, listWorkflows } from "./team.js";
import { memberExecutionScope } from "./team/execution-scope.js";
import type { TaskRecord, WorkflowDef, WorkflowSchedule } from "./types.js";

export type ActivityDigestScope = "member" | "team";

export type ActivityFailureGroup = {
  workflow_id: string;
  workflow_name: string;
  step_name: string;
  step_type: string;
  error: string;
  count: number;
  execution_ids: string[];
  first_at: string;
  last_at: string;
};

export type ActivitySkippedStep = {
  workflow_id: string;
  workflow_name: string;
  step_name: string;
  step_type: string;
  count: number;
  execution_ids: string[];
  last_at: string;
  when: string | null;
};

export type ActivityTicketMention = {
  ticket_id: string;
  subject: string | null;
  count: number;
  workflows: string[];
  execution_ids: string[];
  last_at: string;
};

export type ActivityWorkflowStat = {
  workflow_id: string;
  workflow_name: string;
  runs: number;
  completed: number;
  failed: number;
  failed_steps: number;
  skipped_steps: number;
  last_execution_id: string;
  last_status: string;
  last_at: string;
};

export type ActivityDigestSchedule = WorkflowSchedule & { workflow_name: string };

export type ActivityDigest = {
  text: string;
  scope: ActivityDigestScope;
  member_id: string | null;
  member_name: string | null;
  window_hours: number;
  window_start: string;
  window_end: string;
  execution_count: number;
  completed_execution_count: number;
  failed_execution_count: number;
  other_execution_count: number;
  failed_step_count: number;
  skipped_step_count: number;
  workflow_summary: ActivityWorkflowStat[];
  failure_groups: ActivityFailureGroup[];
  skipped_steps: ActivitySkippedStep[];
  tickets: ActivityTicketMention[];
  repeated_ticket_count: number;
  open_tasks: TaskRecord[];
  schedules: ActivityDigestSchedule[];
  failing_schedule_count: number;
};

export type ActivityDigestOptions = {
  /** Lookback window in hours (default 168 = 7 days). */
  windowHours?: number;
  /** `member` scopes to the member's own runs; `team` covers every member. */
  scope?: ActivityDigestScope;
  memberId?: string | null;
  /** Exclude the currently running review execution from its own digest. */
  excludeExecutionId?: string | null;
  now?: Date;
};

const DEFAULT_WINDOW_HOURS = 168;
const MAX_WINDOW_HOURS = 24 * 90;
const MAX_FAILURE_GROUPS = 15;
const MAX_SKIPPED_GROUPS = 12;
const MAX_TICKETS = 15;
const MAX_WORKFLOW_ROWS = 25;
const MAX_OPEN_TASKS = 20;
const MAX_SCHEDULES = 30;
const MAX_ERROR_CHARS = 400;
const CLOSED_TASK_STATUSES = new Set(["completed", "complete", "done", "closed", "cancelled", "canceled"]);

function truncate(value: string, max: number): string {
  const trimmed = value.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`;
}

function normalizedErrorKey(error: string): string {
  return error.replace(/\s+/g, " ").trim().slice(0, 180).toLowerCase();
}

function errorText(payload: Record<string, unknown>): string {
  return typeof payload.error === "string" ? payload.error.trim() : "";
}

function resolveStepInfo(
  workflow: WorkflowDef | undefined,
  payload: Record<string, unknown>,
): { name: string; type: string } {
  const stepId = typeof payload.step_id === "string" ? payload.step_id : "";
  const steps = workflow?.steps ?? [];
  let step = stepId ? steps.find((s) => s.id === stepId) : undefined;
  if (!step && typeof payload.index === "number") step = steps[payload.index];
  const name = step?.name || stepId || "step";
  const type = step?.type || (typeof payload.step_type === "string" ? payload.step_type : "");
  return { name, type };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function subjectForTicket(payload: Record<string, unknown>, ticketId: string): string | null {
  // Preferred: structured id → subject map recorded by summarizeStepOutput.
  const map = payload.ticket_subjects;
  if (map && typeof map === "object" && !Array.isArray(map)) {
    const subject = (map as Record<string, unknown>)[ticketId];
    if (typeof subject === "string" && subject.trim()) return subject.trim();
  }
  if (String(payload.id ?? "") === ticketId && typeof payload.subject === "string") {
    const subject = payload.subject.trim();
    if (subject) return subject;
  }
  // Fallback for app step summaries that print a "ticket <id>" heading followed
  // by a "Subject:" line; app-agnostic so core does not name any app here.
  if (typeof payload.summary === "string") {
    const match = payload.summary.match(
      new RegExp(
        `(?:^|\\n)[^\\n]*\\bticket\\s+${escapeRegExp(ticketId)}\\b[^\\n]*\\nSubject:\\s*([^\\n]+)`,
        "i",
      ),
    );
    const subject = match?.[1]?.trim();
    if (subject) return subject;
  }
  return null;
}

function payloadTicketIds(payload: Record<string, unknown>): string[] {
  if (!Array.isArray(payload.ticket_ids)) return [];
  return payload.ticket_ids
    .map((id) => (typeof id === "string" || typeof id === "number" ? String(id).trim() : ""))
    .filter(Boolean);
}

function uniqueRecent(ids: string[], limit = 5): string[] {
  return [...new Set(ids)].slice(0, limit);
}

function safeWorkflowName(workflowId: string, workflowById: Map<string, WorkflowDef>): string {
  const workflow = workflowById.get(workflowId);
  if (workflow?.name) return workflow.name;
  return workflowId === "webhook-chat" ? "Webhook Chat" : workflowId;
}

/**
 * Deterministic evidence digest for proactive reviews: recent executions,
 * recurring failures, skipped steps, repeated tickets, open tasks, and schedule
 * health over a lookback window.
 */
export function buildActivityDigest(opts: ActivityDigestOptions = {}): ActivityDigest {
  const rawHours = Number(opts.windowHours ?? DEFAULT_WINDOW_HOURS);
  const windowHours =
    Number.isFinite(rawHours) && rawHours > 0
      ? Math.min(Math.max(Math.round(rawHours), 1), MAX_WINDOW_HOURS)
      : DEFAULT_WINDOW_HOURS;
  const now = opts.now ?? new Date();
  const windowEnd = now.toISOString();
  const windowStart = new Date(now.getTime() - windowHours * 3_600_000).toISOString();

  const workflows = listWorkflows();
  const workflowById = new Map(workflows.map((w) => [w.id, w]));
  const members = listMembers();
  const memberById = new Map(members.map((m) => [m.id, m]));
  const requestedScope: ActivityDigestScope = opts.scope === "team" ? "team" : "member";
  const requestedMemberId = typeof opts.memberId === "string" ? opts.memberId.trim() : "";
  const memberId = requestedScope === "member" && requestedMemberId ? requestedMemberId : null;
  const scope: ActivityDigestScope = memberId ? "member" : "team";
  const memberName = memberId ? memberById.get(memberId)?.name ?? memberId : null;

  const attribution = memberId
    ? memberExecutionScope(memberId, workflows)
    : { extraExecutionIds: [], soleWorkflowIds: [] };

  const queried = queryExecutionsFromDb({
    memberId: memberId ?? undefined,
    extraExecutionIds: attribution.extraExecutionIds,
    soleWorkflowIds: attribution.soleWorkflowIds,
    since: windowStart,
    limit: 1000,
  }).executions;
  const excludeExecutionId =
    typeof opts.excludeExecutionId === "string" ? opts.excludeExecutionId.trim() : "";
  const executions = excludeExecutionId
    ? queried.filter((exec) => exec.id !== excludeExecutionId)
    : queried;
  const executionById = new Map(executions.map((exec) => [exec.id, exec]));

  const events = queryEventsForExecutionsFromDb(
    executions.map((exec) => exec.id),
    { limit: 50_000 },
  );

  // ---- per-workflow stats -------------------------------------------------
  const workflowStats = new Map<
    string,
    {
      runs: number;
      completed: number;
      failed: number;
      failed_steps: number;
      skipped_steps: number;
      last_execution_id: string;
      last_status: string;
      last_at: string;
    }
  >();
  let completedExecutions = 0;
  let failedExecutions = 0;
  for (const exec of executions) {
    const stat = workflowStats.get(exec.workflow_id) ?? {
      runs: 0,
      completed: 0,
      failed: 0,
      failed_steps: 0,
      skipped_steps: 0,
      last_execution_id: exec.id,
      last_status: exec.status,
      last_at: exec.created_at,
    };
    stat.runs += 1;
    const status = String(exec.status || "").toLowerCase();
    if (status === "completed" || status === "succeeded" || status === "success") {
      stat.completed += 1;
      completedExecutions += 1;
    } else if (status === "failed" || status === "error") {
      stat.failed += 1;
      failedExecutions += 1;
    }
    workflowStats.set(exec.workflow_id, stat);
  }

  // ---- failure / skip / ticket aggregation --------------------------------
  type FailureAcc = ActivityFailureGroup & { executionSet: Set<string> };
  type SkippedAcc = ActivitySkippedStep & { executionSet: Set<string> };
  type TicketAcc = ActivityTicketMention & { executionSet: Set<string>; workflowSet: Set<string> };
  const failureMap = new Map<string, FailureAcc>();
  const skippedMap = new Map<string, SkippedAcc>();
  const ticketMap = new Map<string, TicketAcc>();
  let failedStepCount = 0;
  let skippedStepCount = 0;

  for (const event of events) {
    const payload = (event.payload && typeof event.payload === "object"
      ? event.payload
      : {}) as Record<string, unknown>;
    const exec = executionById.get(event.execution_id);
    const workflowId = exec?.workflow_id ?? "";
    const workflow = workflowId ? workflowById.get(workflowId) : undefined;
    const workflowName = workflowId
      ? safeWorkflowName(workflowId, workflowById)
      : "Unknown workflow";

    if (event.type === "step-failed") {
      failedStepCount += 1;
      const stat = workflowStats.get(workflowId);
      if (stat) stat.failed_steps += 1;
      const step = resolveStepInfo(workflow, payload);
      const error = truncate(errorText(payload) || "Unknown error", MAX_ERROR_CHARS);
      const key = `${workflowId}::${step.name}::${normalizedErrorKey(error)}`;
      const existing = failureMap.get(key);
      if (existing) {
        existing.count += 1;
        existing.executionSet.add(event.execution_id);
        if (event.at < existing.first_at) existing.first_at = event.at;
        if (event.at > existing.last_at) existing.last_at = event.at;
      } else {
        failureMap.set(key, {
          workflow_id: workflowId,
          workflow_name: workflowName,
          step_name: step.name,
          step_type: step.type,
          error,
          count: 1,
          execution_ids: [],
          executionSet: new Set([event.execution_id]),
          first_at: event.at,
          last_at: event.at,
        });
      }
    } else if (event.type === "step-skipped") {
      skippedStepCount += 1;
      const stat = workflowStats.get(workflowId);
      if (stat) stat.skipped_steps += 1;
      const step = resolveStepInfo(workflow, payload);
      const key = `${workflowId}::${step.name}::${step.type}`;
      const when = typeof payload.when === "string" ? payload.when : null;
      const existing = skippedMap.get(key);
      if (existing) {
        existing.count += 1;
        existing.executionSet.add(event.execution_id);
        if (event.at > existing.last_at) existing.last_at = event.at;
        if (when != null) existing.when = when;
      } else {
        skippedMap.set(key, {
          workflow_id: workflowId,
          workflow_name: workflowName,
          step_name: step.name,
          step_type: step.type,
          count: 1,
          execution_ids: [],
          executionSet: new Set([event.execution_id]),
          last_at: event.at,
          when,
        });
      }
    }

    for (const ticketId of payloadTicketIds(payload)) {
      const existing = ticketMap.get(ticketId) ?? {
        ticket_id: ticketId,
        subject: null,
        count: 0,
        workflows: [],
        execution_ids: [],
        executionSet: new Set<string>(),
        workflowSet: new Set<string>(),
        last_at: event.at,
      };
      if (!existing.executionSet.has(event.execution_id)) {
        existing.executionSet.add(event.execution_id);
        existing.count += 1;
      }
      if (workflowId) {
        existing.workflowSet.add(workflowId);
        if (!existing.workflows.includes(workflowName)) existing.workflows.push(workflowName);
      }
      if (event.at > existing.last_at) existing.last_at = event.at;
      const subject = subjectForTicket(payload, ticketId);
      if (subject) existing.subject = subject;
      ticketMap.set(ticketId, existing);
    }
  }

  const failureGroups: ActivityFailureGroup[] = [...failureMap.values()]
    .map(({ executionSet, ...group }) => ({
      ...group,
      execution_ids: uniqueRecent(
        [...executionSet].sort((a, b) => {
          const aAt = executionById.get(a)?.created_at ?? "";
          const bAt = executionById.get(b)?.created_at ?? "";
          return bAt.localeCompare(aAt) || b.localeCompare(a);
        }),
      ),
    }))
    .sort((a, b) => b.count - a.count || b.last_at.localeCompare(a.last_at))
    .slice(0, MAX_FAILURE_GROUPS);

  const skippedSteps: ActivitySkippedStep[] = [...skippedMap.values()]
    .map(({ executionSet, ...group }) => ({
      ...group,
      execution_ids: uniqueRecent(
        [...executionSet].sort((a, b) => {
          const aAt = executionById.get(a)?.created_at ?? "";
          const bAt = executionById.get(b)?.created_at ?? "";
          return bAt.localeCompare(aAt) || b.localeCompare(a);
        }),
      ),
    }))
    .sort((a, b) => b.count - a.count || b.last_at.localeCompare(a.last_at))
    .slice(0, MAX_SKIPPED_GROUPS);

  const allTickets: ActivityTicketMention[] = [...ticketMap.values()]
    .map(({ executionSet, workflowSet, ...ticket }) => ({
      ...ticket,
      execution_ids: uniqueRecent(
        [...executionSet].sort((a, b) => {
          const aAt = executionById.get(a)?.created_at ?? "";
          const bAt = executionById.get(b)?.created_at ?? "";
          return bAt.localeCompare(aAt) || b.localeCompare(a);
        }),
      ),
    }))
    .sort((a, b) => b.count - a.count || b.last_at.localeCompare(a.last_at));
  const repeatedTicketCount = allTickets.filter((t) => t.count >= 2).length;
  const tickets = allTickets.slice(0, MAX_TICKETS);

  const workflowSummary: ActivityWorkflowStat[] = [...workflowStats.entries()]
    .map(([workflowId, stat]) => ({
      workflow_id: workflowId,
      workflow_name: safeWorkflowName(workflowId, workflowById),
      ...stat,
    }))
    .sort((a, b) => b.failed - a.failed || b.runs - a.runs || b.last_at.localeCompare(a.last_at))
    .slice(0, MAX_WORKFLOW_ROWS);

  // ---- tasks & schedules --------------------------------------------------
  const openTasks = queryTasksFromDb(memberId ? { memberId } : {})
    .filter((task) => !CLOSED_TASK_STATUSES.has(String(task.status || "").toLowerCase()))
    .slice(0, MAX_OPEN_TASKS);

  const schedules: ActivityDigestSchedule[] = (
    memberId ? listMemberSchedules(memberId) : readTeamSchedules()
  )
    .map((schedule) => ({
      ...schedule,
      workflow_name: safeWorkflowName(schedule.workflow_id, workflowById),
    }))
    .slice(0, MAX_SCHEDULES);
  const failingScheduleCount = schedules.filter(
    (schedule) => schedule.enabled && schedule.last_status === "failed",
  ).length;

  // ---- human-readable digest text -----------------------------------------
  const lines: string[] = [];
  const scopeLabel = scope === "member" && memberName ? memberName : "Whole team";
  lines.push(`# Activity review digest — ${scopeLabel} — last ${windowHours}h`);
  lines.push(`Window: ${windowStart} → ${windowEnd}`);
  const otherExecutions = Math.max(0, executions.length - completedExecutions - failedExecutions);
  lines.push(
    `Scope: ${scope === "member" && memberId ? `member ${memberId} (${memberName ?? memberId})` : "whole team"}`,
  );
  lines.push(
    `Executions: ${executions.length} (${completedExecutions} completed, ${failedExecutions} failed, ${otherExecutions} other) · Failed steps: ${failedStepCount} · Skipped steps: ${skippedStepCount}`,
  );

  lines.push("", "## Recurring failures");
  if (failureGroups.length) {
    for (const group of failureGroups) {
      lines.push(
        `- [${group.count}×] ${group.workflow_name} — step "${group.step_name}" (${group.step_type || "step"}) — executions: ${group.execution_ids.join(", ")} — last ${group.last_at}`,
      );
      lines.push(`  Error: ${truncate(group.error, 320).replace(/\s+/g, " ")}`);
    }
  } else {
    lines.push("- None in window.");
  }

  lines.push("", "## Skipped steps (possible duplicate / no-op work)");
  if (skippedSteps.length) {
    for (const group of skippedSteps) {
      const when = group.when != null ? ` · when=${group.when}` : "";
      lines.push(
        `- [${group.count}×] ${group.workflow_name} — step "${group.step_name}" (${group.step_type || "step"}) — executions: ${group.execution_ids.join(", ")} · last ${group.last_at}${when}`,
      );
    }
  } else {
    lines.push("- None in window.");
  }

  lines.push("", "## Tickets seen across runs");
  if (tickets.length) {
    for (const ticket of tickets) {
      const subject = ticket.subject ? ` — "${ticket.subject}"` : "";
      const workflowsLabel = ticket.workflows.length ? ` across ${ticket.workflows.join(", ")}` : "";
      lines.push(
        `- Ticket ${ticket.ticket_id}${subject} — seen in ${ticket.count} execution${ticket.count === 1 ? "" : "s"}${workflowsLabel} (${ticket.execution_ids.join(", ")}) · last ${ticket.last_at}`,
      );
    }
    if (allTickets.length > tickets.length) {
      lines.push(`- …and ${allTickets.length - tickets.length} more ticket(s).`);
    }
  } else {
    lines.push("- None in window.");
  }

  lines.push("", "## Workflow runs");
  if (workflowSummary.length) {
    for (const stat of workflowSummary) {
      const parts = [`${stat.runs} run${stat.runs === 1 ? "" : "s"}`, `${stat.completed} completed`];
      if (stat.failed) parts.push(`${stat.failed} failed`);
      if (stat.failed_steps) parts.push(`${stat.failed_steps} failed step${stat.failed_steps === 1 ? "" : "s"}`);
      if (stat.skipped_steps) parts.push(`${stat.skipped_steps} skipped step${stat.skipped_steps === 1 ? "" : "s"}`);
      lines.push(
        `- ${stat.workflow_name} — ${parts.join(", ")} — last ${stat.last_status} ${stat.last_execution_id} at ${stat.last_at}`,
      );
    }
  } else {
    lines.push("- No executions in window.");
  }

  lines.push("", "## Open tasks");
  if (openTasks.length) {
    for (const task of openTasks) {
      lines.push(
        `- ${task.id} "${task.title}" — status=${task.status} · member=${task.member_id}${task.delegate_to ? ` · delegate=${task.delegate_to}` : ""} · execution=${task.execution_id} · created=${task.created_at}`,
      );
    }
  } else {
    lines.push("- None.");
  }

  lines.push("", "## Schedules");
  if (schedules.length) {
    for (const schedule of schedules) {
      const cadence =
        schedule.mode === "recurring"
          ? `recurring every ${schedule.interval_minutes ?? "?"}m`
          : `once at ${schedule.run_at ?? schedule.next_run_at ?? "?"}`;
      const state = schedule.enabled ? "enabled" : "paused";
      const last = schedule.last_run_at
        ? `last ${schedule.last_status ?? "unknown"} (${schedule.last_execution_id ?? "no execution"}) at ${schedule.last_run_at}`
        : "never run";
      const next = schedule.next_run_at ? ` · next ${schedule.next_run_at}` : "";
      lines.push(
        `- "${schedule.name}" → ${schedule.workflow_name} · ${cadence} · ${state} · ${last}${next}`,
      );
    }
  } else {
    lines.push("- None.");
  }

  return {
    text: lines.join("\n"),
    scope,
    member_id: memberId,
    member_name: memberName,
    window_hours: windowHours,
    window_start: windowStart,
    window_end: windowEnd,
    execution_count: executions.length,
    completed_execution_count: completedExecutions,
    failed_execution_count: failedExecutions,
    other_execution_count: otherExecutions,
    failed_step_count: failedStepCount,
    skipped_step_count: skippedStepCount,
    workflow_summary: workflowSummary,
    failure_groups: failureGroups,
    skipped_steps: skippedSteps,
    tickets,
    repeated_ticket_count: repeatedTicketCount,
    open_tasks: openTasks,
    schedules,
    failing_schedule_count: failingScheduleCount,
  };
}

/**
 * Approval gates for workflow runs (`approval.request` steps).
 *
 * A run that reaches an `approval.request` step pauses: the runner returns a
 * `paused` snapshot, the execution is parked as `waiting_approval`, and a
 * pending approval record (encrypted at rest like all runtime state) is saved
 * under `<execution>/approvals/<step>.yaml`. An operator approves or rejects
 * it from the portal; approving resumes from the next step using the stored
 * context snapshot (earlier steps are never re-executed), rejecting ends the
 * run as `rejected`.
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { redactPiiTextForTeam } from "./pii-redaction.js";
import { teamPaths } from "./paths.js";
import { queryExecutionsFromDb } from "./runtime-db.js";
import {
  finishExecution,
  markExecutionWaitingApproval,
  nextExecutionEventId,
  readExecution,
  recordEvent,
  reopenExecution,
  type KvStore,
} from "./runtime.js";
import type { ExecutionSummary, JsonObject } from "./types.js";
import {
  buildStepEventPayload,
  runWorkflowSteps,
  stepEventType,
  type RunWorkflowStepsResult,
  type StepRunResult,
  type WorkflowPauseInfo,
} from "./workflow-steps.js";
import { readStateYamlFile, writeStateYamlFile } from "./yaml.js";

export type ApprovalStatus = "pending" | "approved" | "rejected";

export type ApprovalResumeState = {
  steps: Record<string, { output: unknown }>;
  previous: unknown;
  memberChats?: Record<string, string>;
  defaultMemberId?: string;
};

export type ApprovalRecord = {
  execution_id: string;
  workflow_id: string;
  step_id: string;
  step_index: number;
  title: string;
  message: string;
  status: ApprovalStatus;
  requested_at: string;
  member_id: string | null;
  input: Record<string, unknown>;
  /** Context snapshot used to resume after approval; omitted once decided. */
  resume?: ApprovalResumeState;
  decided_at?: string | null;
  decision?: "approved" | "rejected" | null;
  comment?: string | null;
  decided_by?: string | null;
};

/** Client-facing approval record (never exposes the resume context snapshot or run input). */
export type ApprovalSummary = Omit<ApprovalRecord, "resume" | "input">;

export type ApprovalDecisionResult = {
  approved: boolean;
  decision: "approved" | "rejected";
  approval: ApprovalSummary;
  execution: ExecutionSummary | null;
  run: RunWorkflowStepsResult | null;
};

export class ApprovalError extends Error {
  status: number;
  code: string;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "ApprovalError";
    this.code = code;
    this.status = status;
  }
}

const EXECUTION_ID_RE = /^[A-Za-z0-9_-]+$/;
const STEP_ID_RE = /^[A-Za-z0-9_-]+$/;

function approvalsDir(executionId: string): string {
  if (!EXECUTION_ID_RE.test(executionId) || executionId.includes("..")) {
    throw new ApprovalError("invalid_execution", `Invalid execution id "${executionId}".`, 400);
  }
  return join(teamPaths().executionsRoot, executionId, "approvals");
}

function approvalPath(executionId: string, stepId: string): string {
  if (!STEP_ID_RE.test(stepId) || stepId.includes("..")) {
    throw new ApprovalError("invalid_step", `Invalid approval step id "${stepId}".`, 400);
  }
  return join(approvalsDir(executionId), `${stepId}.yaml`);
}

function isApprovalRecord(value: unknown): value is ApprovalRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<ApprovalRecord>;
  return (
    typeof record.execution_id === "string" &&
    typeof record.step_id === "string" &&
    typeof record.status === "string" &&
    (record.status === "pending" ||
      record.status === "approved" ||
      record.status === "rejected")
  );
}

/** Strip the internal resume snapshot before returning records to clients. */
export function toApprovalSummary(record: ApprovalRecord): ApprovalSummary {
  const { resume: _resume, input: _input, ...summary } = record;
  return summary;
}

export function readApprovalRecord(
  executionId: string,
  stepId: string,
): ApprovalRecord | null {
  const path = approvalPath(executionId, stepId);
  if (!existsSync(path)) return null;
  const record = readStateYamlFile<unknown>(path);
  return isApprovalRecord(record) ? record : null;
}

export function listApprovalRecords(executionId: string): ApprovalRecord[] {
  const dir = approvalsDir(executionId);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".yaml"))
    .sort()
    .map((name) => {
      try {
        const record = readStateYamlFile<unknown>(join(dir, name));
        return isApprovalRecord(record) ? record : null;
      } catch {
        return null;
      }
    })
    .filter((record): record is ApprovalRecord => Boolean(record))
    .sort((a, b) => a.step_index - b.step_index);
}

/** Approval records for one execution (pending and decided), safe to send to the UI. */
export function listApprovalSummaries(executionId: string): ApprovalSummary[] {
  return listApprovalRecords(executionId).map(toApprovalSummary);
}

/** Pending approval records for one execution. */
export function listPendingApprovals(executionId: string): ApprovalSummary[] {
  return listApprovalSummaries(executionId).filter((record) => record.status === "pending");
}

/**
 * Pending approvals across every execution the team currently has parked as
 * `waiting_approval`, newest request first.
 */
export function listPendingApprovalsForTeam(): ApprovalSummary[] {
  const { executions } = queryExecutionsFromDb({ status: "waiting_approval", limit: 500 });
  const out: ApprovalSummary[] = [];
  for (const execution of executions) {
    for (const record of listPendingApprovals(execution.id)) {
      out.push({
        ...record,
        execution_id: execution.id,
        workflow_id: record.workflow_id || execution.workflow_id,
        member_id: record.member_id ?? execution.member_id ?? null,
      });
    }
  }
  return out.sort((a, b) => String(b.requested_at).localeCompare(String(a.requested_at)));
}

function pendingApprovalRecordFromPause(
  executionId: string,
  paused: WorkflowPauseInfo,
  meta: { workflowId: string; memberId?: string | null; input?: Record<string, unknown> },
): ApprovalRecord {
  return {
    execution_id: executionId,
    workflow_id: meta.workflowId,
    step_id: paused.step_id,
    step_index: paused.step_index,
    // Display fields live on the execution trail; redact before persistence.
    // `input`/`resume` stay verbatim (encrypted internal state needed to resume).
    title: redactPiiTextForTeam(paused.title),
    message: redactPiiTextForTeam(paused.message),
    status: "pending",
    requested_at: paused.requested_at,
    member_id: meta.memberId ?? null,
    input:
      meta.input && typeof meta.input === "object" && !Array.isArray(meta.input)
        ? (meta.input as Record<string, unknown>)
        : {},
    resume: paused.resume,
  };
}

/**
 * Record a workflow run's step events and apply its outcome:
 * - paused run → save the pending approval record and park as `waiting_approval`
 * - otherwise → finish as completed/failed
 */
export async function recordWorkflowRunOutcome(
  kv: KvStore,
  executionId: string,
  run: RunWorkflowStepsResult,
  meta: { workflowId: string; memberId?: string | null; input?: Record<string, unknown> },
): Promise<{ execution: ExecutionSummary | null; paused: boolean }> {
  for (const [offset, stepResult] of run.results.entries()) {
    const eventId = nextExecutionEventId(executionId);
    await recordEvent(kv, {
      execution_id: executionId,
      event_id: eventId,
      type: stepEventType(stepResult),
      payload: buildStepEventPayload(
        stepResult,
        stepResult.step_index ?? run.from_step_index + offset,
      ) as JsonObject,
    });
  }
  if (run.paused) {
    const record = pendingApprovalRecordFromPause(executionId, run.paused, meta);
    writeStateYamlFile(approvalPath(executionId, run.paused.step_id), record);
    const execution = await markExecutionWaitingApproval(kv, executionId);
    return { execution, paused: true };
  }
  const execution = await finishExecution(kv, executionId, run.ok ? "completed" : "failed");
  return { execution, paused: false };
}

function approvalOutput(record: ApprovalRecord, decision: ApprovalDecisionResult) {
  return {
    title: record.title,
    message: record.message,
    approved: decision.approved,
    decision: decision.decision,
    comment: decision.approval.comment ?? null,
    decided_by: decision.approval.decided_by ?? null,
    decided_at: decision.approval.decided_at ?? null,
    text: decision.approved
      ? `Approved: ${record.title}`
      : `Rejected: ${record.title}`,
  };
}

/**
 * Approve or reject a pending approval step and resume/end the run.
 * Approval records are single-use: deciding twice raises ApprovalError.
 */
export async function decideApproval(
  kv: KvStore,
  executionId: string,
  stepId: string,
  input: { approved: boolean; comment?: string | null; decided_by?: string | null },
): Promise<ApprovalDecisionResult> {
  let execution;
  try {
    execution = readExecution(executionId);
  } catch {
    throw new ApprovalError("not_found", `Unknown execution "${executionId}".`, 404);
  }
  const record = readApprovalRecord(executionId, stepId);
  if (!record) {
    throw new ApprovalError(
      "not_found",
      `No approval request "${stepId}" found on ${executionId}.`,
      404,
    );
  }
  if (record.status !== "pending") {
    throw new ApprovalError(
      "already_decided",
      `Approval "${stepId}" on ${executionId} was already ${record.status}.`,
      409,
    );
  }
  if (String(execution.status).toLowerCase() !== "waiting_approval") {
    throw new ApprovalError(
      "not_waiting",
      `Execution ${executionId} is "${execution.status}", not waiting for approval.`,
      409,
    );
  }

  const approved = Boolean(input.approved);
  const decidedAt = new Date().toISOString();
  const summary: ApprovalSummary = {
    execution_id: executionId,
    workflow_id: record.workflow_id,
    step_id: record.step_id,
    step_index: record.step_index,
    title: record.title,
    message: record.message,
    status: approved ? "approved" : "rejected",
    requested_at: record.requested_at,
    member_id: record.member_id ?? null,
    decided_at: decidedAt,
    decision: approved ? "approved" : "rejected",
    comment: input.comment?.trim() ? redactPiiTextForTeam(input.comment.trim()) : null,
    decided_by: input.decided_by?.trim() ? input.decided_by.trim() : "operator",
  };
  // Persist the decided record without the resume snapshot — it is single-use.
  writeStateYamlFile(approvalPath(executionId, stepId), summary);

  const result: ApprovalDecisionResult = {
    approved,
    decision: approved ? "approved" : "rejected",
    approval: summary,
    execution: null,
    run: null,
  };

  await recordEvent(kv, {
    execution_id: executionId,
    event_id: nextExecutionEventId(executionId),
    type: "approval-decided",
    payload: {
      step_id: stepId,
      step_index: record.step_index,
      step_type: "approval.request",
      title: record.title,
      approved,
      decision: summary.decision,
      comment: summary.comment,
      decided_by: summary.decided_by,
      decided_at: decidedAt,
    } as JsonObject,
  });

  const requestedMs = Date.parse(record.requested_at);
  const durationMs = Number.isFinite(requestedMs) ? Math.max(0, Date.now() - requestedMs) : 0;
  const approvalResult: StepRunResult = {
    ok: true,
    step_id: stepId,
    type: "approval.request",
    output: approvalOutput(record, result),
    logs: [
      {
        at: decidedAt,
        elapsed_ms: durationMs,
        level: "info",
        message: `${summary.decision} by ${summary.decided_by}`,
      },
    ],
    duration_ms: durationMs,
  };
  await recordEvent(kv, {
    execution_id: executionId,
    event_id: nextExecutionEventId(executionId),
    type: "step-succeeded",
    payload: buildStepEventPayload(approvalResult, record.step_index) as JsonObject,
  });

  if (!approved) {
    result.execution = await finishExecution(kv, executionId, "rejected");
    return result;
  }

  await reopenExecution(kv, executionId);
  const output = approvalResult.output;
  let run: RunWorkflowStepsResult;
  try {
    run = await runWorkflowSteps({
      workflowId: record.workflow_id,
      input: record.input ?? {},
      executionId,
      executingMemberId: record.member_id ?? null,
      resume: {
        startIndex: record.step_index + 1,
        steps: {
          ...(record.resume?.steps ?? {}),
          [String(record.step_index + 1)]: { output },
        },
        previous: output,
        memberChats: record.resume?.memberChats ?? {},
        ...(record.resume?.defaultMemberId
          ? { defaultMemberId: record.resume.defaultMemberId }
          : {}),
      },
    });
  } catch (err) {
    await finishExecution(kv, executionId, "failed");
    throw err;
  }
  const outcome = await recordWorkflowRunOutcome(kv, executionId, run, {
    workflowId: record.workflow_id,
    memberId: record.member_id ?? null,
    input: record.input,
  });
  result.run = run;
  result.execution = outcome.execution;
  return result;
}

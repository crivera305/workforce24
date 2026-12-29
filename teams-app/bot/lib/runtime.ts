import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { memberExists, workflowConfigRef, workflowExists } from "./team.js";
import { metrics } from "./observability/metrics.js";
import { teamPaths } from "./paths.js";
import { redactPiiForTeam } from "./pii-redaction.js";
import {
  countExecutionsByMemberWorkflowFromDb,
  countExecutionsByWorkflowFromDb,
  indexExecutionEvent,
  indexTaskRecord,
  listActiveExecutionIdsFromDb,
  queryExecutionsFromDb,
  queryTasksFromDb,
  syncExecutionFromDisk,
} from "./runtime-db.js";
import type {
  Counter,
  EventRecord,
  ExecutionIndex,
  ExecutionRecord,
  ExecutionState,
  ExecutionSummary,
  JsonObject,
  TaskRecord,
} from "./types.js";
import { readStateYamlFile, writeStateYamlFile } from "./yaml.js";

/** Subset of Agent SDK `ctx.host.kv` used by runtime helpers. */
export type KvStore = {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
};

function asIndex(value: unknown): ExecutionIndex {
  if (value && typeof value === "object" && Array.isArray((value as ExecutionIndex).ids)) {
    return value as ExecutionIndex;
  }
  return { ids: [] };
}

function asCounter(value: unknown): Counter {
  if (value && typeof value === "object" && typeof (value as Counter).next === "number") {
    return value as Counter;
  }
  return { next: 1 };
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, "0");
}

export async function nextExecutionId(kv: KvStore): Promise<string> {
  const counter = asCounter(await kv.get("counters:execution"));
  const id = `EX-${pad(counter.next, 5)}`;
  await kv.put("counters:execution", { next: counter.next + 1 });
  return id;
}

export async function nextTaskId(kv: KvStore, executionId: string): Promise<string> {
  const key = `counters:task:${executionId}`;
  const counter = asCounter(await kv.get(key));
  const id = `TASK-${pad(counter.next, 3)}`;
  await kv.put(key, { next: counter.next + 1 });
  return id;
}

function jsonSafeInput(value: unknown): JsonObject | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const keys = Object.keys(value as Record<string, unknown>);
  if (!keys.length) return undefined;
  try {
    const parsed = JSON.parse(JSON.stringify(value));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as JsonObject;
    }
  } catch {
    // Ignore non-serializable input.
  }
  return undefined;
}

export async function startExecution(
  kv: KvStore,
  workflowId: string,
  opts?: { memberId?: string | null; trigger?: string; input?: Record<string, unknown> },
): Promise<{ execution: ExecutionRecord; state: ExecutionState }> {
  if (!workflowExists(workflowId)) {
    throw new Error(`Unknown workflow "${workflowId}".`);
  }

  const memberId =
    typeof opts?.memberId === "string" && opts.memberId.trim() ? opts.memberId.trim() : null;
  const id = await nextExecutionId(kv);
  const createdAt = new Date().toISOString();
  const execution: ExecutionRecord = {
    id,
    workflow_id: workflowId,
    status: "running",
    created_at: createdAt,
    config_ref: workflowConfigRef(workflowId),
  };
  const state: ExecutionState = {
    status: "running",
    current_task: null,
    updated_at: createdAt,
  };

  const dir = join(teamPaths().executionsRoot, id);
  mkdirSync(join(dir, "events"), { recursive: true });
  mkdirSync(join(dir, "tasks"), { recursive: true });
  writeStateYamlFile(join(dir, "execution.yaml"), execution);
  writeStateYamlFile(join(dir, "state.yaml"), state);

  const index = asIndex(await kv.get("executions:index"));
  if (!index.ids.includes(id)) {
    index.ids.push(id);
    await kv.put("executions:index", index);
  }
  const summary: ExecutionSummary = { ...execution, updated_at: createdAt };
  await kv.put(`execution:${id}`, summary);
  await kv.put(`execution:${id}:tasks`, { ids: [] });

  const input = jsonSafeInput(opts?.input);
  // Keep the original run input in encrypted KV (not the execution trail) so
  // retry-from-failed-step can rebuild context even when trail redaction is on.
  if (input) await kv.put(`execution:${id}:input`, input);
  const event: EventRecord = {
    id: "000001",
    type: "execution-started",
    execution_id: id,
    at: createdAt,
    payload: redactPiiForTeam({
      workflow_id: workflowId,
      ...(memberId ? { member_id: memberId } : {}),
      ...(opts?.trigger?.trim() ? { trigger: opts.trigger.trim() } : {}),
      ...(input ? { input } : {}),
    }),
  };
  writeStateYamlFile(join(dir, "events", "000001-execution-started.yaml"), event);
  await kv.put(`event:${id}:000001`, { recorded: true });
  syncExecutionFromDisk(id);
  metrics.executionsStartedTotal.inc({ trigger: opts?.trigger?.trim() || "manual" });

  return { execution, state };
}

export async function startWebhookExecution(
  kv: KvStore,
  input: { memberId: string; chatId: string },
): Promise<{ execution: ExecutionRecord; state: ExecutionState }> {
  const id = await nextExecutionId(kv);
  const createdAt = new Date().toISOString();
  const execution: ExecutionRecord = {
    id,
    workflow_id: "webhook-chat",
    status: "running",
    created_at: createdAt,
    config_ref: `members/${input.memberId}/member.yaml`,
  };
  const state: ExecutionState = {
    status: "running",
    current_task: null,
    updated_at: createdAt,
  };

  const dir = join(teamPaths().executionsRoot, id);
  mkdirSync(join(dir, "events"), { recursive: true });
  mkdirSync(join(dir, "tasks"), { recursive: true });
  writeStateYamlFile(join(dir, "execution.yaml"), execution);
  writeStateYamlFile(join(dir, "state.yaml"), state);

  const index = asIndex(await kv.get("executions:index"));
  if (!index.ids.includes(id)) {
    index.ids.push(id);
    await kv.put("executions:index", index);
  }
  const summary: ExecutionSummary = { ...execution, updated_at: createdAt };
  await kv.put(`execution:${id}`, summary);
  await kv.put(`execution:${id}:tasks`, { ids: [] });

  const event: EventRecord = {
    id: "000001",
    type: "execution-started",
    execution_id: id,
    at: createdAt,
    payload: redactPiiForTeam({
      trigger: "webhook",
      member_id: input.memberId,
      chat_id: input.chatId,
    }),
  };
  writeStateYamlFile(join(dir, "events", "000001-execution-started.yaml"), event);
  await kv.put(`event:${id}:000001`, { recorded: true });
  syncExecutionFromDisk(id);
  metrics.executionsStartedTotal.inc({ trigger: "webhook" });

  return { execution, state };
}

/** Set a terminal execution back to running (e.g. before retrying a failed step). */
export async function reopenExecution(
  kv: KvStore,
  executionId: string,
): Promise<ExecutionSummary | null> {
  const dir = join(teamPaths().executionsRoot, executionId);
  const execPath = join(dir, "execution.yaml");
  if (!existsSync(execPath)) return null;
  const updatedAt = new Date().toISOString();
  const execution = readStateYamlFile<ExecutionRecord>(execPath);
  const updatedExecution: ExecutionRecord = { ...execution, status: "running" };
  const statePath = join(dir, "state.yaml");
  const prevState = existsSync(statePath)
    ? readStateYamlFile<ExecutionState>(statePath)
    : { status: "running", current_task: null, updated_at: updatedAt };
  const updatedState: ExecutionState = {
    ...prevState,
    status: "running",
    updated_at: updatedAt,
  };
  writeStateYamlFile(execPath, updatedExecution);
  writeStateYamlFile(statePath, updatedState);
  const summary: ExecutionSummary = { ...updatedExecution, updated_at: updatedAt };
  await kv.put(`execution:${executionId}`, summary);
  syncExecutionFromDisk(executionId);
  return summary;
}

/** Next 6-digit event id for an execution (max existing + 1, or 000002). */
export function nextExecutionEventId(executionId: string): string {
  const events = listExecutionEvents(executionId);
  let max = 1; // 000001 is always execution-started
  for (const ev of events) {
    const n = Number.parseInt(String(ev.id || ""), 10);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return pad(max + 1, 6);
}

/**
 * Locate the failed step to retry: the last step-failed event that was not
 * followed by a later step outcome for the same step_id.
 */
export function findRetryableFailedStep(
  events: Array<{ type?: string; payload?: Record<string, unknown> | null }>,
): { step_id: string; step_type: string | null; index: number | null } | null {
  let lastFailed: {
    step_id: string;
    step_type: string | null;
    index: number | null;
    at: number;
  } | null = null;
  for (let at = 0; at < events.length; at++) {
    const ev = events[at];
    if (ev.type !== "step-failed") continue;
    const payload = (ev.payload ?? {}) as Record<string, unknown>;
    const stepId = typeof payload.step_id === "string" ? payload.step_id.trim() : "";
    if (!stepId) continue;
    const stepType =
      typeof payload.step_type === "string"
        ? payload.step_type
        : typeof payload.type === "string"
          ? payload.type
          : null;
    const indexRaw = payload.index;
    const index =
      typeof indexRaw === "number" && Number.isFinite(indexRaw)
        ? indexRaw
        : typeof indexRaw === "string" && /^\d+$/.test(indexRaw)
          ? Number(indexRaw)
          : null;
    lastFailed = { step_id: stepId, step_type: stepType, index, at };
  }
  if (!lastFailed) return null;
  const failed = lastFailed;
  const laterOutcome = events.slice(failed.at + 1).some((ev) => {
    if (ev.type !== "step-succeeded" && ev.type !== "step-failed" && ev.type !== "step-skipped") {
      return false;
    }
    const payload = (ev.payload ?? {}) as Record<string, unknown>;
    return payload.step_id === failed.step_id;
  });
  if (laterOutcome) return null;
  return {
    step_id: failed.step_id,
    step_type: failed.step_type,
    index: failed.index,
  };
}

async function setExecutionStatus(
  kv: KvStore,
  executionId: string,
  status: string,
  opts?: { countAsFinished?: boolean },
): Promise<ExecutionSummary | null> {
  const dir = join(teamPaths().executionsRoot, executionId);
  const execPath = join(dir, "execution.yaml");
  if (!existsSync(execPath)) return null;
  const updatedAt = new Date().toISOString();
  const execution = readStateYamlFile<ExecutionRecord>(execPath);
  // Already in the same status — keep the original updated_at.
  if (execution.status === status) {
    const statePath = join(dir, "state.yaml");
    const state = existsSync(statePath)
      ? readStateYamlFile<ExecutionState>(statePath)
      : { status, current_task: null, updated_at: execution.created_at };
    const summary: ExecutionSummary = {
      ...execution,
      updated_at: state.updated_at || execution.created_at,
    };
    await kv.put(`execution:${executionId}`, summary);
    syncExecutionFromDisk(executionId);
    return summary;
  }
  const updatedExecution: ExecutionRecord = { ...execution, status };
  const statePath = join(dir, "state.yaml");
  const prevState = existsSync(statePath)
    ? readStateYamlFile<ExecutionState>(statePath)
    : { status, current_task: null, updated_at: updatedAt };
  const updatedState: ExecutionState = {
    ...prevState,
    status,
    updated_at: updatedAt,
  };
  writeStateYamlFile(execPath, updatedExecution);
  writeStateYamlFile(statePath, updatedState);
  const summary: ExecutionSummary = { ...updatedExecution, updated_at: updatedAt };
  await kv.put(`execution:${executionId}`, summary);
  syncExecutionFromDisk(executionId);
  if (opts?.countAsFinished) {
    metrics.executionsFinishedTotal.inc({ status });
    const createdAtMs = Date.parse(execution.created_at);
    if (Number.isFinite(createdAtMs)) {
      metrics.executionDurationSeconds.observe(
        Math.max(0, Date.now() - createdAtMs) / 1000,
        { status },
      );
    }
  }
  return summary;
}

export async function finishExecution(
  kv: KvStore,
  executionId: string,
  status: "completed" | "failed" | "rejected",
): Promise<ExecutionSummary | null> {
  return setExecutionStatus(kv, executionId, status, { countAsFinished: true });
}

/**
 * Park a run at an approval.request step. The execution is no longer active
 * (reconciliation leaves it alone) and can be resumed once an operator decides.
 */
export async function markExecutionWaitingApproval(
  kv: KvStore,
  executionId: string,
): Promise<ExecutionSummary | null> {
  return setExecutionStatus(kv, executionId, "waiting_approval");
}

export function listExecutionEvents(executionId: string): EventRecord[] {
  const eventsDir = join(teamPaths().executionsRoot, executionId, "events");
  if (!existsSync(eventsDir)) return [];
  return readdirSync(eventsDir)
    .filter((f) => f.endsWith(".yaml"))
    .sort()
    .map((f) => readStateYamlFile<EventRecord>(join(eventsDir, f)));
}

function isActiveExecutionStatus(status: string | undefined): boolean {
  const s = String(status || "").toLowerCase();
  return s === "running" || s === "queued" || s === "pending" || s === "";
}

/**
 * Derive a terminal status from recorded events when the execution is still
 * marked active. A step-failed (or webhook-failed) means the run failed.
 * When every recorded step succeeded and there is at least one step event,
 * treat the run as completed (covers interrupted finish writes).
 */
export function derivedExecutionStatusFromEvents(
  currentStatus: string | undefined,
  events: Array<{ type?: string }>,
): "completed" | "failed" | null {
  if (!isActiveExecutionStatus(currentStatus)) return null;
  const types = events.map((e) => String(e.type || ""));
  if (types.includes("step-failed") || types.includes("webhook-failed")) {
    return "failed";
  }
  if (types.includes("webhook-completed")) {
    return "completed";
  }
  const stepEvents = types.filter(
    (t) => t === "step-succeeded" || t === "step-failed" || t === "step-skipped",
  );
  if (
    stepEvents.length > 0 &&
    stepEvents.every((t) => t === "step-succeeded" || t === "step-skipped")
  ) {
    return "completed";
  }
  return null;
}

/** Persist a corrected terminal status when events contradict an active status. */
export async function reconcileExecutionStatus(
  kv: KvStore,
  executionId: string,
): Promise<ExecutionSummary | null> {
  const execPath = join(teamPaths().executionsRoot, executionId, "execution.yaml");
  if (!existsSync(execPath)) return null;
  const execution = readStateYamlFile<ExecutionRecord>(execPath);
  if (!isActiveExecutionStatus(execution.status)) {
    const statePath = join(teamPaths().executionsRoot, executionId, "state.yaml");
    const state = existsSync(statePath)
      ? readStateYamlFile<ExecutionState>(statePath)
      : { status: execution.status, current_task: null, updated_at: execution.created_at };
    return { ...execution, updated_at: state.updated_at };
  }
  const events = listExecutionEvents(executionId);
  const derived = derivedExecutionStatusFromEvents(execution.status, events);
  if (!derived) {
    const statePath = join(teamPaths().executionsRoot, executionId, "state.yaml");
    const state = existsSync(statePath)
      ? readStateYamlFile<ExecutionState>(statePath)
      : { status: execution.status, current_task: null, updated_at: execution.created_at };
    return { ...execution, updated_at: state.updated_at };
  }
  return finishExecution(kv, executionId, derived);
}

/** Reconcile only executions currently marked active in SQLite. */
export async function reconcileActiveExecutions(kv: KvStore): Promise<void> {
  for (const id of listActiveExecutionIdsFromDb()) {
    await reconcileExecutionStatus(kv, id);
  }
}

export function listExecutionDirs(): string[] {
  const executionsRoot = teamPaths().executionsRoot;
  if (!existsSync(executionsRoot)) return [];
  return readdirSync(executionsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .filter((id) => existsSync(join(executionsRoot, id, "execution.yaml")))
    .sort();
}

/** Per-workflow run counts served directly from the SQLite runtime index. */
export function countExecutionsByWorkflow(): Record<string, number> {
  return countExecutionsByWorkflowFromDb();
}

/** Key for schedule run counts: `${member_id}::${workflow_id}`. */
export function memberWorkflowExecutionKey(memberId: string, workflowId: string): string {
  return `${String(memberId || "").trim()}::${String(workflowId || "").trim()}`;
}

/**
 * Count executions by member + workflow from the SQLite runtime index.
 * Used to show how many times a schedule's workflow has run for that member.
 */
export function countExecutionsByMemberWorkflow(): Record<string, number> {
  return countExecutionsByMemberWorkflowFromDb();
}

export async function listExecutions(kv: KvStore): Promise<ExecutionSummary[]> {
  await reconcileActiveExecutions(kv);
  return queryExecutionsFromDb().executions;
}

export function readExecution(executionId: string): ExecutionRecord {
  const path = join(teamPaths().executionsRoot, executionId, "execution.yaml");
  if (!existsSync(path)) {
    throw new Error(`Unknown execution "${executionId}".`);
  }
  return readStateYamlFile<ExecutionRecord>(path);
}

export async function assignTask(
  kv: KvStore,
  input: {
    execution_id: string;
    member_id: string;
    title: string;
    delegate_to?: string | null;
    requested_by?: string | null;
  },
): Promise<TaskRecord> {
  readExecution(input.execution_id);
  if (!memberExists(input.member_id)) {
    throw new Error(`Unknown member "${input.member_id}".`);
  }
  if (input.delegate_to && !memberExists(input.delegate_to)) {
    throw new Error(`Unknown delegate_to member "${input.delegate_to}".`);
  }
  if (input.requested_by && !memberExists(input.requested_by)) {
    throw new Error(`Unknown requested_by member "${input.requested_by}".`);
  }

  const id = await nextTaskId(kv, input.execution_id);
  const createdAt = new Date().toISOString();
  const task: TaskRecord = {
    id,
    execution_id: input.execution_id,
    member_id: input.member_id,
    title: input.title,
    status: "pending",
    delegate_to: input.delegate_to ?? null,
    requested_by: input.requested_by ?? null,
    created_at: createdAt,
  };

  const executionsRoot = teamPaths().executionsRoot;
  const taskDir = join(executionsRoot, input.execution_id, "tasks", id);
  writeStateYamlFile(join(taskDir, "task.yaml"), task);

  const taskIndex = asIndex(await kv.get(`execution:${input.execution_id}:tasks`));
  if (!taskIndex.ids.includes(id)) {
    taskIndex.ids.push(id);
    await kv.put(`execution:${input.execution_id}:tasks`, taskIndex);
  }

  const statePath = join(executionsRoot, input.execution_id, "state.yaml");
  const state: ExecutionState = {
    status: "running",
    current_task: id,
    updated_at: createdAt,
  };
  writeStateYamlFile(statePath, state);

  const summary = (await kv.get(`execution:${input.execution_id}`)) as ExecutionSummary | undefined;
  if (summary) {
    await kv.put(`execution:${input.execution_id}`, {
      ...summary,
      updated_at: createdAt,
    });
  }
  indexTaskRecord(task);
  syncExecutionFromDisk(input.execution_id);

  return task;
}

export function listTasksOnDisk(executionId?: string): TaskRecord[] {
  return queryTasksFromDb({ executionId });
}

export async function recordEvent(
  kv: KvStore,
  input: {
    execution_id: string;
    event_id: string;
    type: string;
    payload?: JsonObject;
  },
): Promise<{ recorded: boolean; event: EventRecord; deduped: boolean }> {
  readExecution(input.execution_id);
  if (!/^\d{6}$/.test(input.event_id)) {
    throw new Error(`event_id must be a 6-digit string like "000002", got "${input.event_id}".`);
  }

  const markerKey = `event:${input.execution_id}:${input.event_id}`;
  const existing = await kv.get(markerKey);
  const eventsDir = join(teamPaths().executionsRoot, input.execution_id, "events");
  const filePath = join(eventsDir, `${input.event_id}-${input.type}.yaml`);

  if (existing || existsSync(filePath)) {
    const event = existsSync(filePath)
      ? readStateYamlFile<EventRecord>(filePath)
      : {
          id: input.event_id,
          type: input.type,
          execution_id: input.execution_id,
          at: new Date().toISOString(),
          payload: input.payload ?? {},
        };
    return { recorded: true, event, deduped: true };
  }

  const event: EventRecord = {
    id: input.event_id,
    type: input.type,
    execution_id: input.execution_id,
    at: new Date().toISOString(),
    payload: redactPiiForTeam(input.payload ?? {}),
  };
  mkdirSync(eventsDir, { recursive: true });
  writeStateYamlFile(filePath, event);
  await kv.put(markerKey, { recorded: true });
  indexExecutionEvent(event);

  // Keep execution status aligned with terminal step/webhook outcomes.
  if (input.type === "step-failed" || input.type === "webhook-failed") {
    await finishExecution(kv, input.execution_id, "failed");
  } else if (input.type === "webhook-completed") {
    await finishExecution(kv, input.execution_id, "completed");
  }

  return { recorded: true, event, deduped: false };
}

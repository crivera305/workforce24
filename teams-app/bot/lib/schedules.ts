import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { teamPaths } from "./paths.js";
import type { ScheduleMode, WorkflowSchedule } from "./types.js";

// Re-export the schedule types from the canonical contract in ./types.js.
export type { ScheduleMode, WorkflowSchedule };

function schedulesFilePath(): string {
  return join(teamPaths().runtimeRoot, "schedules.json");
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeScheduleRecord(raw: unknown): WorkflowSchedule | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const item = raw as Partial<WorkflowSchedule>;
  const id = asString(item.id);
  const workflowId = asString(item.workflow_id);
  if (!id || !workflowId) return null;
  const memberId = asString(item.member_id);
  const mode: ScheduleMode = item.mode === "recurring" ? "recurring" : "once";
  const input =
    item.input && typeof item.input === "object" && !Array.isArray(item.input)
      ? (item.input as Record<string, unknown>)
      : {};
  const lastStatus =
    item.last_status === "completed" || item.last_status === "failed" ? item.last_status : null;
  return {
    id,
    member_id: memberId,
    workflow_id: workflowId,
    name: asString(item.name) || workflowId,
    mode,
    run_at: item.run_at ?? null,
    interval_minutes:
      typeof item.interval_minutes === "number" && Number.isFinite(item.interval_minutes)
        ? item.interval_minutes
        : null,
    input,
    enabled: item.enabled !== false,
    next_run_at: item.next_run_at ?? null,
    last_run_at: item.last_run_at ?? null,
    last_execution_id: item.last_execution_id ?? null,
    last_status: lastStatus,
    created_at: asString(item.created_at) || new Date().toISOString(),
  };
}

function readRawTeamSchedules(): unknown[] {
  const path = schedulesFilePath();
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn(
      `[schedules] ignoring unreadable schedules file ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return [];
  }
}

export function readTeamSchedules(): WorkflowSchedule[] {
  return readRawTeamSchedules()
    .map((item) => normalizeScheduleRecord(item))
    .filter((item): item is WorkflowSchedule => item !== null);
}

function writeTeamSchedules(items: WorkflowSchedule[]): void {
  const path = schedulesFilePath();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(items, null, 2) + "\n", "utf8");
}

export function listMemberSchedules(memberId: string): WorkflowSchedule[] {
  return readTeamSchedules().filter((s) => s.member_id === memberId);
}

function parseScheduleDateTime(raw: string | null | undefined, label: string): string {
  const value = String(raw ?? "").trim();
  if (!value) {
    throw new Error(`Invalid ${label} date/time for schedule.`);
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid ${label} date/time for schedule.`);
  }
  return parsed.toISOString();
}

export function createSchedule(input: {
  member_id: string;
  workflow_id: string;
  name?: string;
  mode: ScheduleMode;
  run_at?: string | null;
  interval_minutes?: number | null;
  next_run_at?: string | null;
  input?: Record<string, unknown>;
}): WorkflowSchedule {
  const now = new Date();
  const mode: ScheduleMode = input.mode === "recurring" ? "recurring" : "once";
  let runAt: string | null = null;
  let intervalMinutes: number | null = null;
  let nextRunAt: string | null = null;

  if (mode === "once") {
    const raw = String(input.run_at ?? input.next_run_at ?? "").trim();
    const parsed = raw ? new Date(raw) : new Date(now.getTime() + 60_000);
    if (Number.isNaN(parsed.getTime())) {
      throw new Error("Invalid run_at date/time for one-time schedule.");
    }
    runAt = parsed.toISOString();
    nextRunAt = runAt;
  } else {
    const mins = Math.max(1, Math.round(Number(input.interval_minutes) || 60));
    intervalMinutes = mins;
    const explicitNext = String(input.next_run_at ?? "").trim();
    nextRunAt = explicitNext
      ? parseScheduleDateTime(explicitNext, "next_run_at")
      : new Date(now.getTime() + mins * 60_000).toISOString();
  }

  const schedule: WorkflowSchedule = {
    id: `sch_${randomBytes(4).toString("hex")}`,
    member_id: input.member_id,
    workflow_id: input.workflow_id,
    name: String(input.name ?? "").trim() || input.workflow_id,
    mode,
    run_at: runAt,
    interval_minutes: intervalMinutes,
    input: input.input && typeof input.input === "object" && !Array.isArray(input.input) ? input.input : {},
    enabled: true,
    next_run_at: nextRunAt,
    last_run_at: null,
    last_execution_id: null,
    last_status: null,
    created_at: now.toISOString(),
  };

  const all = readTeamSchedules();
  all.unshift(schedule);
  writeTeamSchedules(all);
  return schedule;
}

export type ScheduleUpdatePatch = Partial<
  Pick<
    WorkflowSchedule,
    | "enabled"
    | "name"
    | "workflow_id"
    | "mode"
    | "run_at"
    | "interval_minutes"
    | "input"
    | "last_run_at"
    | "last_execution_id"
    | "last_status"
    | "next_run_at"
  >
>;

function recomputeNextRunAt(schedule: WorkflowSchedule, nowMs = Date.now()): void {
  if (schedule.mode === "once") {
    schedule.interval_minutes = null;
    schedule.next_run_at = schedule.run_at;
    return;
  }
  schedule.mode = "recurring";
  const mins = Math.max(1, Math.round(Number(schedule.interval_minutes) || 60));
  schedule.interval_minutes = mins;
  schedule.run_at = null;
  schedule.next_run_at = new Date(nowMs + mins * 60_000).toISOString();
}

export function updateSchedule(
  scheduleId: string,
  patch: ScheduleUpdatePatch,
): WorkflowSchedule | null {
  const all = readTeamSchedules();
  const idx = all.findIndex((s) => s.id === scheduleId);
  if (idx === -1) return null;
  const current = all[idx];
  const next: WorkflowSchedule = { ...current };

  if (typeof patch.enabled === "boolean") next.enabled = patch.enabled;
  if (typeof patch.name === "string") {
    const trimmed = patch.name.trim();
    if (trimmed) next.name = trimmed;
  }
  if (typeof patch.workflow_id === "string" && patch.workflow_id.trim()) {
    next.workflow_id = patch.workflow_id.trim();
  }
  if (patch.mode === "once" || patch.mode === "recurring") next.mode = patch.mode;
  if (patch.run_at !== undefined) {
    if (patch.run_at === null || patch.run_at === "") {
      next.run_at = null;
    } else {
      const parsed = new Date(patch.run_at);
      if (Number.isNaN(parsed.getTime())) {
        throw new Error("Invalid run_at date/time for schedule.");
      }
      next.run_at = parsed.toISOString();
    }
  }
  if (patch.interval_minutes !== undefined && patch.interval_minutes !== null) {
    next.interval_minutes = Math.max(1, Math.round(Number(patch.interval_minutes) || 60));
  }
  if (patch.input && typeof patch.input === "object" && !Array.isArray(patch.input)) {
    next.input = patch.input;
  }
  if (patch.last_run_at !== undefined) next.last_run_at = patch.last_run_at;
  if (patch.last_execution_id !== undefined) next.last_execution_id = patch.last_execution_id;
  if (patch.last_status !== undefined) next.last_status = patch.last_status;

  const timingChanged =
    (patch.mode !== undefined && patch.mode !== current.mode) ||
    (patch.run_at !== undefined && (next.run_at || null) !== (current.run_at || null)) ||
    (patch.interval_minutes !== undefined &&
      next.interval_minutes !== current.interval_minutes);

  if (patch.next_run_at !== undefined) {
    if (patch.next_run_at === null || patch.next_run_at === "") {
      next.next_run_at = null;
    } else {
      const parsed = parseScheduleDateTime(patch.next_run_at, "next_run_at");
      next.next_run_at = parsed;
      if (next.mode === "once") next.run_at = parsed;
    }
  } else if (timingChanged) {
    recomputeNextRunAt(next);
  } else if (patch.enabled === true && !next.next_run_at) {
    recomputeNextRunAt(next);
  }

  all[idx] = next;
  writeTeamSchedules(all);
  return next;
}

export function deleteSchedule(scheduleId: string): boolean {
  const all = readTeamSchedules();
  const next = all.filter((s) => s.id !== scheduleId);
  if (next.length === all.length) return false;
  writeTeamSchedules(next);
  return true;
}

export function getDueSchedules(nowMs = Date.now()): WorkflowSchedule[] {
  return readTeamSchedules().filter(
    (s) => s.enabled && s.next_run_at && Date.parse(s.next_run_at) <= nowMs,
  );
}

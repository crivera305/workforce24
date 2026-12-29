import { randomBytes } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { assertNoSecretsInConfig } from "./app-credentials.js";
import {
  readEncryptedJsonFile,
  readEncryptedTextFile,
  writeEncryptedJsonFile,
} from "./data-crypto.js";
import { teamPaths } from "./paths.js";
import type {
  ScheduleMode,
  WorkflowSchedule,
  WorkflowScheduleConfig,
  WorkflowScheduleState,
} from "./types.js";
import { readYamlFile, writeYamlFile } from "./yaml.js";

// Re-export the schedule types from the canonical contract in ./types.js.
export type {
  ScheduleMode,
  WorkflowSchedule,
  WorkflowScheduleConfig,
  WorkflowScheduleState,
};

const SCHEDULE_STATE_FILE_VERSION = 1;

/** Legacy runtime schedules file (pre-config split). Migrated on read/startup. */
function legacySchedulesFilePath(teamId?: string): string {
  return join(teamPaths(teamId).runtimeRoot, "schedules.json");
}

function parseSchedulesYaml(parsed: unknown): unknown[] | null {
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === "object") {
    const list = (parsed as { schedules?: unknown }).schedules;
    if (Array.isArray(list)) return list;
  }
  return null;
}

function readConfigSchedulesRaw(path: string): unknown[] {
  if (!existsSync(path)) return [];
  try {
    const parsed = readYamlFile<unknown>(path);
    const list = parseSchedulesYaml(parsed);
    if (list) return list;
    console.warn(
      `[schedules] ignoring invalid schedules file ${path}: expected a "schedules" list`,
    );
    return [];
  } catch (err) {
    console.warn(
      `[schedules] ignoring unreadable schedules file ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return [];
  }
}

function readStateMapFile(path: string): Record<string, WorkflowScheduleState> {
  if (!existsSync(path)) return {};
  try {
    const parsed = readEncryptedJsonFile<unknown>(path);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const rawStates = (parsed as { states?: unknown }).states;
    const states =
      rawStates && typeof rawStates === "object" && !Array.isArray(rawStates)
        ? rawStates
        : parsed;
    const out: Record<string, WorkflowScheduleState> = {};
    for (const [id, value] of Object.entries(states as Record<string, unknown>)) {
      if (!id) continue;
      out[id] = normalizeScheduleStateRecord(value);
    }
    return out;
  } catch (err) {
    console.warn(
      `[schedules] ignoring unreadable schedule state file ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return {};
  }
}

function writeStateMapFile(path: string, states: Record<string, WorkflowScheduleState>): void {
  const cleaned: Record<string, WorkflowScheduleState> = {};
  for (const [id, state] of Object.entries(states)) {
    if (
      state.next_run_at ||
      state.last_run_at ||
      state.last_execution_id ||
      state.last_status
    ) {
      cleaned[id] = state;
    }
  }
  if (Object.keys(cleaned).length === 0) {
    if (existsSync(path)) rmSync(path, { force: true });
    return;
  }
  writeEncryptedJsonFile(path, {
    version: SCHEDULE_STATE_FILE_VERSION,
    states: cleaned,
  });
}

function writeConfigSchedulesFile(path: string, schedules: WorkflowScheduleConfig[]): void {
  writeYamlFile(path, { schedules });
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeScheduleConfigRecord(raw: unknown): WorkflowScheduleConfig | null {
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
  return {
    id,
    member_id: memberId,
    workflow_id: workflowId,
    name: asString(item.name) || workflowId,
    mode,
    run_at: typeof item.run_at === "string" && item.run_at.trim() ? item.run_at : null,
    interval_minutes:
      typeof item.interval_minutes === "number" && Number.isFinite(item.interval_minutes)
        ? item.interval_minutes
        : null,
    days_of_week: (() => {
      try {
        return parseScheduleDaysOfWeek(item.days_of_week);
      } catch {
        return null;
      }
    })(),
    time_of_day: (() => {
      try {
        return parseScheduleTimeOfDay(item.time_of_day);
      } catch {
        return null;
      }
    })(),
    timezone_offset_minutes: normalizeTimezoneOffsetMinutes(item.timezone_offset_minutes),
    input,
    enabled: item.enabled !== false,
    created_at: asString(item.created_at) || new Date().toISOString(),
  };
}

function normalizeScheduleStateRecord(raw: unknown): WorkflowScheduleState {
  const item =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Partial<WorkflowSchedule>)
      : {};
  const lastStatus =
    item.last_status === "completed" ||
    item.last_status === "failed" ||
    item.last_status === "waiting_approval"
      ? item.last_status
      : null;
  return {
    next_run_at:
      typeof item.next_run_at === "string" && item.next_run_at.trim()
        ? item.next_run_at
        : null,
    last_run_at:
      typeof item.last_run_at === "string" && item.last_run_at.trim() ? item.last_run_at : null,
    last_execution_id:
      typeof item.last_execution_id === "string" && item.last_execution_id.trim()
        ? item.last_execution_id
        : null,
    last_status: lastStatus,
  };
}

function toScheduleConfig(schedule: WorkflowSchedule): WorkflowScheduleConfig {
  return {
    id: schedule.id,
    member_id: schedule.member_id,
    workflow_id: schedule.workflow_id,
    name: schedule.name,
    mode: schedule.mode,
    run_at: schedule.run_at,
    interval_minutes: schedule.interval_minutes,
    days_of_week: schedule.days_of_week,
    time_of_day: schedule.time_of_day,
    timezone_offset_minutes: schedule.timezone_offset_minutes,
    input: schedule.input,
    enabled: schedule.enabled,
    created_at: schedule.created_at,
  };
}

function readConfigSchedulesNormalized(teamId?: string): WorkflowScheduleConfig[] {
  return readConfigSchedulesRaw(teamPaths(teamId).schedulesPath)
    .map((item) => normalizeScheduleConfigRecord(item))
    .filter((item): item is WorkflowScheduleConfig => item !== null);
}

function readStateMap(teamId?: string): Record<string, WorkflowScheduleState> {
  return readStateMapFile(teamPaths(teamId).schedulesStatePath);
}

function writeStateMap(
  teamId: string | undefined,
  states: Record<string, WorkflowScheduleState>,
): void {
  writeStateMapFile(teamPaths(teamId).schedulesStatePath, states);
}

function mergeConfigLists(
  existing: WorkflowScheduleConfig[],
  incoming: WorkflowScheduleConfig[],
): WorkflowScheduleConfig[] {
  const seen = new Set(existing.map((item) => item.id));
  const merged = [...existing];
  for (const item of incoming) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
}

function splitLegacySchedules(records: unknown[]): {
  configs: WorkflowScheduleConfig[];
  states: Record<string, WorkflowScheduleState>;
} {
  const configs: WorkflowScheduleConfig[] = [];
  const states: Record<string, WorkflowScheduleState> = {};
  for (const raw of records) {
    const config = normalizeScheduleConfigRecord(raw);
    if (!config) continue;
    configs.push(config);
    states[config.id] = normalizeScheduleStateRecord(raw);
  }
  return { configs, states };
}

/**
 * Move a legacy runtime `schedules.json` into the team config root
 * (`team/<id>/schedules.yaml`) plus encrypted runtime state
 * (`schedules-state.json`). Idempotent; the legacy file is removed only after
 * both new files are written.
 */
export function migrateLegacySchedulesForTeam(teamId?: string): {
  legacyFound: boolean;
  migrated: boolean;
} {
  const paths = teamPaths(teamId);
  const legacyPath = legacySchedulesFilePath(teamId);
  if (!existsSync(legacyPath)) return { legacyFound: false, migrated: false };

  let parsed: unknown;
  try {
    parsed = JSON.parse(readEncryptedTextFile(legacyPath));
  } catch (err) {
    console.warn(
      `[schedules] could not read legacy schedules file ${legacyPath}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return { legacyFound: true, migrated: false };
  }
  if (!Array.isArray(parsed)) {
    console.warn(
      `[schedules] ignoring invalid legacy schedules file ${legacyPath}: expected a JSON array`,
    );
    return { legacyFound: true, migrated: false };
  }

  const legacy = splitLegacySchedules(parsed);
  const existingConfigs = readConfigSchedulesNormalized(teamId);
  const configs = mergeConfigLists(existingConfigs, legacy.configs);
  const states = readStateMap(teamId);
  for (const [id, state] of Object.entries(legacy.states)) {
    if (!states[id]) states[id] = state;
  }
  writeConfigSchedulesFile(paths.schedulesPath, configs);
  writeStateMap(teamId, states);
  rmSync(legacyPath, { force: true });
  return { legacyFound: true, migrated: true };
}

function ensureLegacySchedulesMigrated(teamId?: string): void {
  try {
    migrateLegacySchedulesForTeam(teamId);
  } catch (err) {
    console.warn(
      `[schedules] legacy schedules migration failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function defaultScheduleState(
  config: WorkflowScheduleConfig,
  nowMs = Date.now(),
): WorkflowScheduleState {
  const nextRunAt =
    config.mode === "once"
      ? config.run_at
      : computeRecurringNextRunAt(
          {
            interval_minutes: config.interval_minutes,
            days_of_week: config.days_of_week,
            time_of_day: config.time_of_day,
            timezone_offset_minutes: config.timezone_offset_minutes,
          },
          nowMs,
        );
  return {
    next_run_at: nextRunAt,
    last_run_at: null,
    last_execution_id: null,
    last_status: null,
  };
}

function mergeSchedule(
  config: WorkflowScheduleConfig,
  state: WorkflowScheduleState,
): WorkflowSchedule {
  return {
    ...config,
    next_run_at: state.next_run_at,
    last_run_at: state.last_run_at,
    last_execution_id: state.last_execution_id,
    last_status: state.last_status,
  };
}

/** Weekday short labels for recurring schedules, indexed by JS `getDay()` (0=Sunday). */
export const SCHEDULE_WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** Parse and validate an `HH:MM` (24-hour) wall-clock time. Returns null for blank input. */
export function parseScheduleTimeOfDay(raw: unknown): string | null {
  const value = String(raw ?? "").trim();
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) {
    throw new Error(`Invalid time_of_day "${value}". Use HH:MM (24-hour).`);
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    throw new Error(`Invalid time_of_day "${value}". Use HH:MM (24-hour).`);
  }
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/** Parse and validate weekday numbers (0=Sunday … 6=Saturday). Returns sorted unique values or null. */
export function parseScheduleDaysOfWeek(raw: unknown): number[] | null {
  if (raw === null || raw === undefined) return null;
  if (!Array.isArray(raw)) {
    throw new Error("Invalid days_of_week. Use an array of weekday numbers (0=Sunday … 6=Saturday).");
  }
  const days = new Set<number>();
  for (const entry of raw) {
    const day = Number(entry);
    if (!Number.isInteger(day) || day < 0 || day > 6) {
      throw new Error("Invalid days_of_week. Use weekday numbers 0 (Sunday) through 6 (Saturday).");
    }
    days.add(day);
  }
  const sorted = [...days].sort((a, b) => a - b);
  return sorted.length ? sorted : null;
}

function normalizeTimezoneOffsetMinutes(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const value = Number(raw);
  if (!Number.isFinite(value)) return null;
  return Math.max(-840, Math.min(840, Math.round(value)));
}

export function parseScheduleTimezoneOffsetMinutes(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < -840 || value > 840) {
    throw new Error("Invalid timezone_offset_minutes. Use minutes east of UTC (-840 to 840).");
  }
  return Math.round(value);
}

function hasScheduleDay(days: number[] | null, weekday: number): boolean {
  return !days || !days.length || days.includes(weekday);
}

/**
 * Compute the next run time for a recurring schedule.
 *
 * - Legacy interval-only schedules step forward by `interval_minutes` from `fromMs`.
 * - `time_of_day` anchors the local wall-clock time. Sub-daily intervals step from that anchor.
 * - Daily/weekly intervals run on `days_of_week` when set (for example Mon–Fri).
 * - `timezone_offset_minutes` is minutes east of UTC (JS: `-getTimezoneOffset()`).
 */
export function computeRecurringNextRunAt(
  schedule: Pick<
    WorkflowSchedule,
    "interval_minutes" | "time_of_day" | "days_of_week" | "timezone_offset_minutes"
  >,
  fromMs = Date.now(),
): string {
  const minutes = Math.max(1, Math.round(Number(schedule.interval_minutes) || 60));
  const intervalMs = minutes * 60_000;
  const timeOfDay = parseScheduleTimeOfDay(schedule.time_of_day);
  const days = parseScheduleDaysOfWeek(schedule.days_of_week);
  const offsetMinutes = normalizeTimezoneOffsetMinutes(schedule.timezone_offset_minutes) ?? 0;
  const offsetMs = offsetMinutes * 60_000;

  if (!timeOfDay) {
    // No wall-clock anchor: preserve interval stepping, optionally skipping excluded weekdays.
    let candidate = fromMs + intervalMs;
    if (days && days.length) {
      for (let guard = 0; guard < 5000; guard += 1) {
        const local = new Date(candidate + offsetMs);
        if (hasScheduleDay(days, local.getUTCDay())) break;
        candidate += intervalMs;
      }
    }
    return new Date(candidate).toISOString();
  }

  const [hours, mins] = timeOfDay.split(":").map(Number);

  if (minutes >= 1440) {
    const localNow = new Date(fromMs + offsetMs);
    let year = localNow.getUTCFullYear();
    let month = localNow.getUTCMonth();
    let day = localNow.getUTCDate();

    if (minutes >= 10080 && (!days || !days.length)) {
      // Weekly+ without explicit weekdays: anchor to today's weekday.
      const weekday = localNow.getUTCDay();
      const anchorLocal = Date.UTC(year, month, day, hours, mins, 0, 0);
      const anchorUtc = anchorLocal - offsetMs;
      let candidate = anchorUtc;
      if (candidate <= fromMs) {
        const stepDays = Math.max(1, Math.round(minutes / 1440));
        const periods = Math.ceil((fromMs - candidate + 1) / (stepDays * 86_400_000));
        candidate += periods * stepDays * 86_400_000;
      }
      if (hasScheduleDay(days, weekday)) return new Date(candidate).toISOString();
    }

    for (let guard = 0; guard < 370; guard += 1) {
      const localMidnight = Date.UTC(year, month, day, hours, mins, 0, 0);
      const candidateUtc = localMidnight - offsetMs;
      const weekday = new Date(localMidnight).getUTCDay();
      if (candidateUtc > fromMs && hasScheduleDay(days, weekday)) {
        return new Date(candidateUtc).toISOString();
      }
      const next = new Date(localMidnight + 86_400_000);
      year = next.getUTCFullYear();
      month = next.getUTCMonth();
      day = next.getUTCDate();
    }
    return new Date(fromMs + intervalMs).toISOString();
  }

  // Sub-daily recurrence anchored to the chosen wall-clock time.
  const localNow = new Date(fromMs + offsetMs);
  const anchorLocal = Date.UTC(
    localNow.getUTCFullYear(),
    localNow.getUTCMonth(),
    localNow.getUTCDate(),
    hours,
    mins,
    0,
    0,
  );
  let candidateUtc = anchorLocal - offsetMs;
  if (candidateUtc <= fromMs) {
    const steps = Math.floor((fromMs - candidateUtc) / intervalMs) + 1;
    candidateUtc += steps * intervalMs;
  }
  if (days && days.length) {
    for (let guard = 0; guard < 5000; guard += 1) {
      const local = new Date(candidateUtc + offsetMs);
      if (hasScheduleDay(days, local.getUTCDay())) break;
      candidateUtc += intervalMs;
    }
  }
  return new Date(candidateUtc).toISOString();
}

export function readTeamSchedules(): WorkflowSchedule[] {
  ensureLegacySchedulesMigrated();
  const configs = readConfigSchedulesNormalized();
  const storedStates = readStateMap();
  const configIds = new Set(configs.map((config) => config.id));
  const hasOrphanStates = Object.keys(storedStates).some((id) => !configIds.has(id));
  const states: Record<string, WorkflowScheduleState> = {};
  const now = Date.now();
  let stateChanged = false;
  for (const config of configs) {
    const stored = storedStates[config.id];
    if (stored) {
      states[config.id] = stored;
      continue;
    }
    const fallback = defaultScheduleState(config, now);
    states[config.id] = fallback;
    // Persist derived state (e.g. after team import) so next_run_at does not
    // drift on every read and eventual due schedules actually fire.
    if (
      fallback.next_run_at ||
      fallback.last_run_at ||
      fallback.last_execution_id ||
      fallback.last_status
    ) {
      stateChanged = true;
    }
  }
  if (stateChanged || hasOrphanStates) {
    try {
      writeStateMap(undefined, states);
    } catch (err) {
      console.warn(
        `[schedules] could not persist schedule state: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return configs.map((config) =>
    mergeSchedule(config, states[config.id] ?? defaultScheduleState(config, now)),
  );
}

function writeConfigSchedules(items: WorkflowScheduleConfig[]): void {
  writeConfigSchedulesFile(teamPaths().schedulesPath, items);
}

export function listMemberSchedules(memberId: string): WorkflowSchedule[] {
  return readTeamSchedules().filter((s) => s.member_id === memberId);
}

/** Remove every schedule owned by a member (used by DSAR erasure). */
export function deleteSchedulesForMember(memberId: string): number {
  ensureLegacySchedulesMigrated();
  const configs = readConfigSchedulesNormalized();
  const removedIds = configs
    .filter((config) => config.member_id === memberId)
    .map((config) => config.id);
  if (removedIds.length === 0) return 0;
  const kept = configs.filter((config) => config.member_id !== memberId);
  writeConfigSchedules(kept);
  const states = readStateMap();
  let stateChanged = false;
  for (const id of removedIds) {
    if (id in states) {
      delete states[id];
      stateChanged = true;
    }
  }
  if (stateChanged) writeStateMap(undefined, states);
  return removedIds.length;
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
  days_of_week?: number[] | null;
  time_of_day?: string | null;
  timezone_offset_minutes?: number | null;
  next_run_at?: string | null;
  input?: Record<string, unknown>;
}): WorkflowSchedule {
  const now = new Date();
  const mode: ScheduleMode = input.mode === "recurring" ? "recurring" : "once";
  let runAt: string | null = null;
  let intervalMinutes: number | null = null;
  let nextRunAt: string | null = null;
  let daysOfWeek: number[] | null = null;
  let timeOfDay: string | null = null;
  let timezoneOffsetMinutes: number | null = null;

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
    daysOfWeek = parseScheduleDaysOfWeek(input.days_of_week);
    timeOfDay = parseScheduleTimeOfDay(input.time_of_day);
    timezoneOffsetMinutes = parseScheduleTimezoneOffsetMinutes(input.timezone_offset_minutes);
    const explicitNext = String(input.next_run_at ?? "").trim();
    nextRunAt = explicitNext
      ? parseScheduleDateTime(explicitNext, "next_run_at")
      : computeRecurringNextRunAt(
          {
            interval_minutes: intervalMinutes,
            days_of_week: daysOfWeek,
            time_of_day: timeOfDay,
            timezone_offset_minutes: timezoneOffsetMinutes,
          },
          now.getTime(),
        );
  }

  const config: WorkflowScheduleConfig = {
    id: `sch_${randomBytes(4).toString("hex")}`,
    member_id: input.member_id,
    workflow_id: input.workflow_id,
    name: String(input.name ?? "").trim() || input.workflow_id,
    mode,
    run_at: runAt,
    interval_minutes: intervalMinutes,
    days_of_week: daysOfWeek,
    time_of_day: timeOfDay,
    timezone_offset_minutes: timezoneOffsetMinutes,
    input: input.input && typeof input.input === "object" && !Array.isArray(input.input) ? input.input : {},
    enabled: true,
    created_at: now.toISOString(),
  };
  assertNoSecretsInConfig({ name: config.name, input: config.input }, "schedule");
  const state: WorkflowScheduleState = {
    next_run_at: nextRunAt,
    last_run_at: null,
    last_execution_id: null,
    last_status: null,
  };

  ensureLegacySchedulesMigrated();
  const configs = readConfigSchedulesNormalized();
  configs.unshift(config);
  writeConfigSchedules(configs);
  const states = readStateMap();
  states[config.id] = state;
  writeStateMap(undefined, states);
  return mergeSchedule(config, state);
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
    | "days_of_week"
    | "time_of_day"
    | "timezone_offset_minutes"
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
    schedule.days_of_week = null;
    schedule.time_of_day = null;
    schedule.timezone_offset_minutes = null;
    schedule.next_run_at = schedule.run_at;
    return;
  }
  schedule.mode = "recurring";
  const mins = Math.max(1, Math.round(Number(schedule.interval_minutes) || 60));
  schedule.interval_minutes = mins;
  schedule.run_at = null;
  schedule.next_run_at = computeRecurringNextRunAt(schedule, nowMs);
}

export function updateSchedule(
  scheduleId: string,
  patch: ScheduleUpdatePatch,
): WorkflowSchedule | null {
  ensureLegacySchedulesMigrated();
  const configs = readConfigSchedulesNormalized();
  const idx = configs.findIndex((config) => config.id === scheduleId);
  if (idx === -1) return null;
  const currentConfig = configs[idx];
  const states = readStateMap();
  const storedState = states[scheduleId];
  const currentState = storedState ?? defaultScheduleState(currentConfig);
  const current = mergeSchedule(currentConfig, currentState);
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
  if (patch.days_of_week !== undefined) {
    next.days_of_week = parseScheduleDaysOfWeek(patch.days_of_week);
  }
  if (patch.time_of_day !== undefined) {
    next.time_of_day = parseScheduleTimeOfDay(patch.time_of_day);
  }
  if (patch.timezone_offset_minutes !== undefined) {
    next.timezone_offset_minutes = parseScheduleTimezoneOffsetMinutes(
      patch.timezone_offset_minutes,
    );
  }
  if (patch.input && typeof patch.input === "object" && !Array.isArray(patch.input)) {
    next.input = patch.input;
  }
  if (patch.last_run_at !== undefined) next.last_run_at = patch.last_run_at;
  if (patch.last_execution_id !== undefined) next.last_execution_id = patch.last_execution_id;
  if (patch.last_status !== undefined) next.last_status = patch.last_status;

  const daysEqual =
    JSON.stringify(parseScheduleDaysOfWeek(current.days_of_week)) ===
    JSON.stringify(next.days_of_week);
  const timingChanged =
    (patch.mode !== undefined && patch.mode !== current.mode) ||
    (patch.run_at !== undefined && (next.run_at || null) !== (current.run_at || null)) ||
    (patch.interval_minutes !== undefined &&
      next.interval_minutes !== current.interval_minutes) ||
    !daysEqual ||
    (next.time_of_day ?? null) !== (current.time_of_day ?? null) ||
    (next.timezone_offset_minutes ?? null) !== (current.timezone_offset_minutes ?? null);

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

  if (typeof patch.name === "string" || patch.input !== undefined) {
    assertNoSecretsInConfig({ name: next.name, input: next.input }, "schedule");
  }
  const nextConfig = toScheduleConfig(next);
  const nextState: WorkflowScheduleState = {
    next_run_at: next.next_run_at,
    last_run_at: next.last_run_at,
    last_execution_id: next.last_execution_id,
    last_status: next.last_status,
  };
  if (JSON.stringify(nextConfig) !== JSON.stringify(currentConfig)) {
    configs[idx] = nextConfig;
    writeConfigSchedules(configs);
  }
  if (JSON.stringify(nextState) !== JSON.stringify(currentState) || !storedState) {
    states[scheduleId] = nextState;
    writeStateMap(undefined, states);
  }
  return next;
}

export function deleteSchedule(scheduleId: string): boolean {
  ensureLegacySchedulesMigrated();
  const configs = readConfigSchedulesNormalized();
  const next = configs.filter((config) => config.id !== scheduleId);
  if (next.length === configs.length) return false;
  writeConfigSchedules(next);
  const states = readStateMap();
  if (scheduleId in states) {
    delete states[scheduleId];
    writeStateMap(undefined, states);
  }
  return true;
}

export function getDueSchedules(nowMs = Date.now()): WorkflowSchedule[] {
  return readTeamSchedules().filter(
    (s) => s.enabled && s.next_run_at && Date.parse(s.next_run_at) <= nowMs,
  );
}

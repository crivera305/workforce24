import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expandCumulativeCostsToDeltas } from "./ai-analytics.js";
import { currentTeamId, memberChatsDir, teamPaths } from "./paths.js";
import { readOrgSchedules } from "./schedules.js";
import type {
  EventRecord,
  ExecutionRecord,
  ExecutionState,
  ExecutionSummary,
  TaskRecord,
} from "./types.js";
import { readYamlFile } from "./yaml.js";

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

type DbEntry = {
  db: DatabaseSync;
  dbPath: string;
  teamId: string;
  bootstrapped: boolean;
  /** Last observed mtimeMs of each member's chats directory (`memberId -> mtimeMs`). */
  chatDirMtime: Map<string, number>;
};

const dbCache = new Map<string, DbEntry>();

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS executions (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  config_ref TEXT,
  member_id TEXT,
  duration_ms INTEGER,
  steps_total INTEGER NOT NULL DEFAULT 0,
  steps_succeeded INTEGER NOT NULL DEFAULT 0,
  steps_failed INTEGER NOT NULL DEFAULT 0,
  steps_skipped INTEGER NOT NULL DEFAULT 0,
  apps_json TEXT NOT NULL DEFAULT '[]',
  event_count INTEGER NOT NULL DEFAULT 0,
  tokens_input INTEGER NOT NULL DEFAULT 0,
  tokens_output INTEGER NOT NULL DEFAULT 0,
  tokens_total INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL,
  models_json TEXT NOT NULL DEFAULT '[]'
);

CREATE INDEX IF NOT EXISTS idx_executions_created_at ON executions(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_executions_member_created ON executions(member_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_executions_workflow ON executions(workflow_id);
CREATE INDEX IF NOT EXISTS idx_executions_member_workflow ON executions(member_id, workflow_id);
CREATE INDEX IF NOT EXISTS idx_executions_status ON executions(status);

CREATE TABLE IF NOT EXISTS execution_events (
  execution_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  type TEXT NOT NULL,
  at TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  PRIMARY KEY (execution_id, event_id)
);

CREATE INDEX IF NOT EXISTS idx_execution_events_at ON execution_events(at DESC);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT NOT NULL,
  execution_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  delegate_to TEXT,
  requested_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (execution_id, id)
);

CREATE INDEX IF NOT EXISTS idx_tasks_member ON tasks(member_id);
CREATE INDEX IF NOT EXISTS idx_tasks_created_at ON tasks(created_at ASC);

CREATE TABLE IF NOT EXISTS chat_summaries (
  member_id TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  message_count INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'chat',
  execution_id TEXT,
  workflow_id TEXT,
  mtime_ms REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (member_id, chat_id)
);

CREATE INDEX IF NOT EXISTS idx_chat_summaries_member_updated
  ON chat_summaries(member_id, updated_at DESC);
`;

function isActiveStatus(status: string | undefined): boolean {
  const s = String(status || "").toLowerCase();
  return s === "running" || s === "queued" || s === "pending" || s === "";
}

function deriveTerminalStatusFromEvents(
  currentStatus: string | undefined,
  events: Array<{ type?: string }>,
): "completed" | "failed" | null {
  if (!isActiveStatus(currentStatus)) return null;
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

export function memberIdFromConfigRef(ref: string | undefined | null): string | null {
  if (!ref) return null;
  const match = ref.match(/(?:^|\/)members\/([^/]+)\//);
  return match?.[1] ?? null;
}

function getMeta(db: DatabaseSync, key: string): string | null {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as
    | { value?: string }
    | undefined;
  return typeof row?.value === "string" ? row.value : null;
}

function setMeta(db: DatabaseSync, key: string, value: string): void {
  db.prepare(
    "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
}

/**
 * Compute pre-aggregated summary metrics for one execution from its record,
 * state, and events. Called on write and during one-time disk backfill.
 */
export function computeExecutionMetrics(args: {
  execution: ExecutionRecord;
  state?: ExecutionState | null;
  events: Array<{ id?: string; type?: string; at?: string; payload?: Record<string, unknown> | null }>;
  scheduleMemberId?: string | null;
  fallbackWorkflowStepCount?: number;
  soleWorkflowMemberId?: string | null;
}): StoredExecutionSummary {
  const { execution, state, events } = args;

  let memberIdFromEvents: string | null = null;
  for (const ev of events) {
    const p = (ev.payload ?? null) as Record<string, unknown> | null;
    if (typeof p?.member_id === "string" && p.member_id.trim()) {
      memberIdFromEvents = p.member_id.trim();
      break;
    }
  }

  const resolvedMemberId =
    memberIdFromConfigRef(execution.config_ref) ||
    (typeof args.scheduleMemberId === "string" && args.scheduleMemberId.trim()
      ? args.scheduleMemberId.trim()
      : null) ||
    memberIdFromEvents ||
    (typeof args.soleWorkflowMemberId === "string" && args.soleWorkflowMemberId.trim()
      ? args.soleWorkflowMemberId.trim()
      : null) ||
    null;

  const stepEvents = events.filter(
    (ev) =>
      ev.type === "step-succeeded" ||
      ev.type === "step-failed" ||
      ev.type === "step-skipped",
  );
  const succeeded = stepEvents.filter((ev) => ev.type === "step-succeeded").length;
  const failed = stepEvents.filter((ev) => ev.type === "step-failed").length;
  const skipped = stepEvents.filter((ev) => ev.type === "step-skipped").length;
  const total = stepEvents.length || args.fallbackWorkflowStepCount || 0;

  const appsSet = new Set<string>();
  for (const ev of stepEvents) {
    const p = (ev.payload ?? {}) as Record<string, unknown>;
    const stType = String(p.step_type ?? p.type ?? "");
    if (stType && stType !== "ai" && stType !== "prompt" && stType !== "transform") {
      appsSet.add((stType.split(".")[0] || stType).toUpperCase());
    }
  }

  const startMs = Date.parse(execution.created_at);
  const endIso =
    typeof state?.updated_at === "string" && state.updated_at
      ? state.updated_at
      : execution.created_at;
  const endMs = Date.parse(endIso);
  const durationMs =
    Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs ? endMs - startMs : null;

  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let costUsd = 0;
  let hasCost = false;
  const rawProviderCosts: Array<number | null> = [];
  const otherCosts: number[] = [];
  const modelUsage = new Map<string, ExecutionModelUsage>();

  for (const ev of events) {
    const p = (ev.payload ?? {}) as Record<string, unknown>;
    const a = (p.analytics ?? null) as Record<string, unknown> | null;
    if (!a) continue;
    const usage =
      a.usage && typeof a.usage === "object" ? (a.usage as Record<string, unknown>) : a;
    const inTok = Number(usage.input_tokens ?? usage.inputTokens ?? 0) || 0;
    const outTok = Number(usage.output_tokens ?? usage.outputTokens ?? 0) || 0;
    const cacheRead = Number(usage.cache_read_tokens ?? usage.cacheReadTokens ?? 0) || 0;
    const cacheWrite = Number(usage.cache_write_tokens ?? usage.cacheWriteTokens ?? 0) || 0;
    const usageTotal = Number(usage.total_tokens ?? usage.totalTokens ?? 0) || 0;
    const stepTokens = usageTotal || inTok + outTok + cacheRead + cacheWrite;
    inputTokens += inTok;
    outputTokens += outTok;
    totalTokens += stepTokens;

    const model = String(a.model ?? "").trim();
    if (model) {
      const provider = String(a.provider ?? "").trim() || "unknown";
      const key = `${provider}\0${model}`;
      const cur = modelUsage.get(key) || { model, provider, steps: 0, tokens: 0 };
      cur.steps += 1;
      cur.tokens += stepTokens;
      modelUsage.set(key, cur);
    }

    const stepCost = Number(a.cost_usd ?? a.costUsd ?? NaN);
    const costSource = String(a.cost_source ?? a.costSource ?? "unavailable");
    if (Number.isFinite(stepCost) && stepCost >= 0) {
      if (costSource === "provider") rawProviderCosts.push(stepCost);
      else otherCosts.push(stepCost);
    } else if (costSource === "provider") {
      rawProviderCosts.push(null);
    }
  }

  for (const c of expandCumulativeCostsToDeltas(rawProviderCosts)) {
    if (typeof c === "number") {
      costUsd += c;
      hasCost = true;
    }
  }
  for (const c of otherCosts) {
    costUsd += c;
    hasCost = true;
  }

  const diskStatus =
    typeof state?.status === "string" && state.status ? String(state.status) : execution.status;
  const derived = deriveTerminalStatusFromEvents(diskStatus, events);
  const status = (derived || diskStatus) as ExecutionRecord["status"];

  return {
    ...execution,
    status,
    updated_at: endIso,
    member_id: resolvedMemberId,
    duration_ms: durationMs,
    steps: { total, succeeded, failed, skipped },
    apps: Array.from(appsSet),
    event_count: events.length,
    tokens: {
      input: inputTokens,
      output: outputTokens,
      total: totalTokens || inputTokens + outputTokens,
    },
    cost_usd: hasCost ? Number(costUsd.toFixed(6)) : null,
    models: [...modelUsage.values()].sort((a, b) => b.tokens - a.tokens || b.steps - a.steps),
  };
}

function upsertExecutionRow(db: DatabaseSync, summary: StoredExecutionSummary): void {
  db.prepare(
    `INSERT INTO executions (
       id, workflow_id, status, created_at, updated_at, config_ref, member_id,
       duration_ms, steps_total, steps_succeeded, steps_failed, steps_skipped,
       apps_json, event_count, tokens_input, tokens_output, tokens_total,
       cost_usd, models_json
     ) VALUES (
       ?, ?, ?, ?, ?, ?, ?,
       ?, ?, ?, ?, ?,
       ?, ?, ?, ?, ?,
       ?, ?
     )
     ON CONFLICT(id) DO UPDATE SET
       workflow_id = excluded.workflow_id,
       status = excluded.status,
       created_at = excluded.created_at,
       updated_at = excluded.updated_at,
       config_ref = excluded.config_ref,
       member_id = excluded.member_id,
       duration_ms = excluded.duration_ms,
       steps_total = excluded.steps_total,
       steps_succeeded = excluded.steps_succeeded,
       steps_failed = excluded.steps_failed,
       steps_skipped = excluded.steps_skipped,
       apps_json = excluded.apps_json,
       event_count = excluded.event_count,
       tokens_input = excluded.tokens_input,
       tokens_output = excluded.tokens_output,
       tokens_total = excluded.tokens_total,
       cost_usd = excluded.cost_usd,
       models_json = excluded.models_json`,
  ).run(
    summary.id,
    summary.workflow_id,
    summary.status,
    summary.created_at,
    summary.updated_at,
    summary.config_ref ?? null,
    summary.member_id ?? null,
    summary.duration_ms ?? null,
    summary.steps.total,
    summary.steps.succeeded,
    summary.steps.failed,
    summary.steps.skipped,
    JSON.stringify(summary.apps),
    summary.event_count,
    summary.tokens.input,
    summary.tokens.output,
    summary.tokens.total,
    summary.cost_usd ?? null,
    JSON.stringify(summary.models),
  );
}

function upsertEventRow(db: DatabaseSync, event: EventRecord): void {
  db.prepare(
    `INSERT INTO execution_events (execution_id, event_id, type, at, payload_json)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(execution_id, event_id) DO UPDATE SET
       type = excluded.type,
       at = excluded.at,
       payload_json = excluded.payload_json`,
  ).run(
    event.execution_id,
    event.id,
    event.type,
    event.at,
    JSON.stringify(event.payload ?? {}),
  );
}

function upsertTaskRow(db: DatabaseSync, task: TaskRecord): void {
  db.prepare(
    `INSERT INTO tasks (id, execution_id, member_id, title, status, delegate_to, requested_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(execution_id, id) DO UPDATE SET
       member_id = excluded.member_id,
       title = excluded.title,
       status = excluded.status,
       delegate_to = excluded.delegate_to,
       requested_by = excluded.requested_by,
       created_at = excluded.created_at`,
  ).run(
    task.id,
    task.execution_id,
    task.member_id,
    task.title,
    task.status,
    task.delegate_to ?? null,
    task.requested_by ?? null,
    task.created_at,
  );
}

function migrateKvFromJsonIfNeeded(db: DatabaseSync, kvPath: string): void {
  if (getMeta(db, "kv_migrated") === "1") return;
  if (existsSync(kvPath)) {
    try {
      const parsed = JSON.parse(readFileSync(kvPath, "utf8")) as Record<string, unknown>;
      const now = new Date().toISOString();
      const stmt = db.prepare(
        `INSERT OR IGNORE INTO kv (key, value, updated_at) VALUES (?, ?, ?)`,
      );
      db.exec("BEGIN");
      try {
        for (const [k, v] of Object.entries(parsed)) {
          stmt.run(k, JSON.stringify(v), now);
        }
        setMeta(db, "kv_migrated", "1");
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
      return;
    } catch {
      // Corrupt or unreadable legacy kv.json — start fresh without crashing.
    }
  }
  setMeta(db, "kv_migrated", "1");
}

function readScheduleMemberMap(): Map<string, string> {
  const map = new Map<string, string>();
  try {
    for (const sch of readOrgSchedules()) {
      if (sch.last_execution_id && sch.member_id) {
        map.set(sch.last_execution_id, sch.member_id);
      }
    }
  } catch {
    // Schedules file optional.
  }
  return map;
}

function backfillExecutionsAndTasksFromDiskIfNeeded(db: DatabaseSync, teamId: string): void {
  if (getMeta(db, "executions_backfilled_v1") === "1") return;

  const paths = teamPaths(teamId);
  const executionsRoot = paths.executionsRoot;
  if (!existsSync(executionsRoot)) {
    setMeta(db, "executions_backfilled_v1", "1");
    return;
  }

  const scheduleMemberByExecId = readScheduleMemberMap();
  const dirs = readdirSync(executionsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  db.exec("BEGIN");
  try {
    for (const id of dirs) {
      const dir = join(executionsRoot, id);
      const execPath = join(dir, "execution.yaml");
      if (!existsSync(execPath)) continue;
      let execution: ExecutionRecord;
      try {
        execution = readYamlFile<ExecutionRecord>(execPath);
      } catch {
        continue;
      }
      const statePath = join(dir, "state.yaml");
      let state: ExecutionState | null = null;
      if (existsSync(statePath)) {
        try {
          state = readYamlFile<ExecutionState>(statePath);
        } catch {
          state = null;
        }
      }

      const eventsDir = join(dir, "events");
      const events: EventRecord[] = [];
      if (existsSync(eventsDir)) {
        for (const f of readdirSync(eventsDir)
          .filter((name) => name.endsWith(".yaml"))
          .sort()) {
          try {
            const ev = readYamlFile<EventRecord>(join(eventsDir, f));
            if (ev && ev.id) {
              events.push({ ...ev, execution_id: ev.execution_id || id });
            }
          } catch {
            // Skip unreadable event file.
          }
        }
      }

      const summary = computeExecutionMetrics({
        execution,
        state,
        events,
        scheduleMemberId: scheduleMemberByExecId.get(id) ?? null,
      });
      upsertExecutionRow(db, summary);
      for (const ev of events) {
        upsertEventRow(db, ev);
      }

      const tasksRoot = join(dir, "tasks");
      if (existsSync(tasksRoot)) {
        for (const ent of readdirSync(tasksRoot, { withFileTypes: true })) {
          if (!ent.isDirectory()) continue;
          const taskPath = join(tasksRoot, ent.name, "task.yaml");
          if (!existsSync(taskPath)) continue;
          try {
            const task = readYamlFile<TaskRecord>(taskPath);
            if (task && task.id) upsertTaskRow(db, task);
          } catch {
            // Skip unreadable task file.
          }
        }
      }
    }
    setMeta(db, "executions_backfilled_v1", "1");
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

function getDbEntry(teamId: string = currentTeamId()): DbEntry {
  const paths = teamPaths(teamId);
  const dbPath = paths.runtimeDbPath;
  const cached = dbCache.get(dbPath);
  if (cached && existsSync(dbPath)) {
    return cached;
  }
  if (cached) {
    try {
      cached.db.close();
    } catch {
      // ignore close errors
    }
    dbCache.delete(dbPath);
  }

  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA synchronous = NORMAL;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA temp_store = MEMORY;");
  db.exec(SCHEMA_SQL);

  const entry: DbEntry = {
    db,
    dbPath,
    teamId,
    bootstrapped: false,
    chatDirMtime: new Map(),
  };
  dbCache.set(dbPath, entry);

  migrateKvFromJsonIfNeeded(db, paths.kvPath);
  backfillExecutionsAndTasksFromDiskIfNeeded(db, teamId);
  entry.bootstrapped = true;

  return entry;
}

export function getRuntimeDb(teamId: string = currentTeamId()): DatabaseSync {
  return getDbEntry(teamId).db;
}

export function closeTeamRuntimeDb(teamId: string = currentTeamId()): void {
  const dbPath = teamPaths(teamId).runtimeDbPath;
  const cached = dbCache.get(dbPath);
  if (!cached) return;
  try {
    cached.db.close();
  } catch {
    // ignore
  }
  dbCache.delete(dbPath);
}

// ---------------------------------------------------------------------------
// KV operations
// ---------------------------------------------------------------------------

export function runtimeKvGet(key: string, teamId: string = currentTeamId()): unknown {
  const db = getRuntimeDb(teamId);
  const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(key) as
    | { value?: string }
    | undefined;
  if (typeof row?.value !== "string") return undefined;
  try {
    return JSON.parse(row.value);
  } catch {
    return undefined;
  }
}

export function runtimeKvPut(key: string, value: unknown, teamId: string = currentTeamId()): void {
  const db = getRuntimeDb(teamId);
  db.prepare(
    `INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, JSON.stringify(value), new Date().toISOString());
}

// ---------------------------------------------------------------------------
// Execution + Event + Task indexing & queries
// ---------------------------------------------------------------------------

function rowToStoredExecutionSummary(row: Record<string, unknown>): StoredExecutionSummary {
  let apps: string[] = [];
  let models: ExecutionModelUsage[] = [];
  try {
    const parsed = JSON.parse(String(row.apps_json || "[]"));
    if (Array.isArray(parsed)) apps = parsed.map(String);
  } catch {
    apps = [];
  }
  try {
    const parsed = JSON.parse(String(row.models_json || "[]"));
    if (Array.isArray(parsed)) models = parsed as ExecutionModelUsage[];
  } catch {
    models = [];
  }

  return {
    id: String(row.id),
    workflow_id: String(row.workflow_id),
    status: String(row.status) as ExecutionRecord["status"],
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    config_ref: typeof row.config_ref === "string" ? row.config_ref : "",
    member_id: typeof row.member_id === "string" && row.member_id ? row.member_id : null,
    duration_ms: typeof row.duration_ms === "number" ? row.duration_ms : null,
    steps: {
      total: Number(row.steps_total) || 0,
      succeeded: Number(row.steps_succeeded) || 0,
      failed: Number(row.steps_failed) || 0,
      skipped: Number(row.steps_skipped) || 0,
    },
    apps,
    event_count: Number(row.event_count) || 0,
    tokens: {
      input: Number(row.tokens_input) || 0,
      output: Number(row.tokens_output) || 0,
      total: Number(row.tokens_total) || 0,
    },
    cost_usd: typeof row.cost_usd === "number" ? row.cost_usd : null,
    models,
  };
}

/**
 * Recompute and persist one execution's indexed summary and events from disk
 * into `runtime.db`. Cheap (1 execution dir only) — called on every write to
 * an execution so reads never scan disk.
 */
export function syncExecutionFromDisk(
  executionId: string,
  opts?: { teamId?: string; scheduleMemberId?: string | null },
): StoredExecutionSummary | null {
  const teamId = opts?.teamId ?? currentTeamId();
  const db = getRuntimeDb(teamId);
  const dir = join(teamPaths(teamId).executionsRoot, executionId);
  const execPath = join(dir, "execution.yaml");
  if (!existsSync(execPath)) return null;

  const execution = readYamlFile<ExecutionRecord>(execPath);
  const statePath = join(dir, "state.yaml");
  const state = existsSync(statePath) ? readYamlFile<ExecutionState>(statePath) : null;
  const eventsDir = join(dir, "events");
  const events: EventRecord[] = existsSync(eventsDir)
    ? readdirSync(eventsDir)
        .filter((f) => f.endsWith(".yaml"))
        .sort()
        .map((f) => readYamlFile<EventRecord>(join(eventsDir, f)))
    : [];

  const summary = computeExecutionMetrics({
    execution,
    state,
    events,
    scheduleMemberId: opts?.scheduleMemberId ?? null,
  });

  db.exec("BEGIN");
  try {
    upsertExecutionRow(db, summary);
    for (const ev of events) {
      if (ev && ev.id) {
        upsertEventRow(db, { ...ev, execution_id: ev.execution_id || executionId });
      }
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  return summary;
}

export function indexExecutionEvent(event: EventRecord, teamId: string = currentTeamId()): void {
  const db = getRuntimeDb(teamId);
  upsertEventRow(db, event);
  syncExecutionFromDisk(event.execution_id, { teamId });
}

export function indexTaskRecord(task: TaskRecord, teamId: string = currentTeamId()): void {
  const db = getRuntimeDb(teamId);
  upsertTaskRow(db, task);
}

/** Return ids of executions currently marked active in SQLite (typically 0 or a handful). */
export function listActiveExecutionIdsFromDb(teamId: string = currentTeamId()): string[] {
  const db = getRuntimeDb(teamId);
  const rows = db
    .prepare(
      `SELECT id FROM executions WHERE LOWER(status) IN ('running', 'queued', 'pending', '')`,
    )
    .all() as Array<{ id: string }>;
  return rows.map((r) => String(r.id));
}

export type ExecutionQueryOptions = {
  teamId?: string;
  memberId?: string;
  workflowId?: string;
  status?: string;
  limit?: number;
  offset?: number;
  /** Additional execution ids to include when filtering by member (e.g. schedule links). */
  extraExecutionIds?: string[];
  /** Legacy fallback workflow ids solely assigned to this member (matches unattributed runs). */
  soleWorkflowIds?: string[];
};

export function queryExecutionsFromDb(opts: ExecutionQueryOptions = {}): {
  executions: StoredExecutionSummary[];
  total: number;
} {
  const teamId = opts.teamId ?? currentTeamId();
  const db = getRuntimeDb(teamId);

  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (opts.memberId) {
    const memberOr: string[] = [
      "member_id = ?",
      `id IN (SELECT execution_id FROM tasks WHERE member_id = ? OR delegate_to = ? OR requested_by = ?)`,
    ];
    params.push(opts.memberId, opts.memberId, opts.memberId, opts.memberId);

    if (opts.extraExecutionIds?.length) {
      const placeholders = opts.extraExecutionIds.map(() => "?").join(", ");
      memberOr.push(`id IN (${placeholders})`);
      params.push(...opts.extraExecutionIds);
    }
    if (opts.soleWorkflowIds?.length) {
      const placeholders = opts.soleWorkflowIds.map(() => "?").join(", ");
      memberOr.push(`(member_id IS NULL AND workflow_id IN (${placeholders}))`);
      params.push(...opts.soleWorkflowIds);
    }
    clauses.push(`(${memberOr.join(" OR ")})`);
  }

  if (opts.workflowId) {
    clauses.push("workflow_id = ?");
    params.push(opts.workflowId);
  }

  if (opts.status) {
    clauses.push("LOWER(status) = LOWER(?)");
    params.push(opts.status);
  }

  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";

  const countRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM executions ${where}`)
    .get(...params) as { cnt?: number } | undefined;
  const total = Number(countRow?.cnt) || 0;

  let sql = `SELECT * FROM executions ${where} ORDER BY created_at DESC, id DESC`;
  const listParams = [...params];
  if (typeof opts.limit === "number" && Number.isFinite(opts.limit) && opts.limit > 0) {
    sql += " LIMIT ?";
    listParams.push(Math.floor(opts.limit));
    if (typeof opts.offset === "number" && Number.isFinite(opts.offset) && opts.offset > 0) {
      sql += " OFFSET ?";
      listParams.push(Math.floor(opts.offset));
    }
  }

  const rows = db.prepare(sql).all(...listParams) as Array<Record<string, unknown>>;
  return {
    executions: rows.map(rowToStoredExecutionSummary),
    total,
  };
}

export function queryExecutionByIdFromDb(
  executionId: string,
  teamId: string = currentTeamId(),
): StoredExecutionSummary | null {
  const db = getRuntimeDb(teamId);
  const row = db
    .prepare("SELECT * FROM executions WHERE id = ?")
    .get(executionId) as Record<string, unknown> | undefined;
  return row ? rowToStoredExecutionSummary(row) : null;
}

export function queryRecentEventsForExecutions(
  executionIds: string[],
  limit = 40,
  teamId: string = currentTeamId(),
): Array<EventRecord & { execution_id: string }> {
  if (!executionIds.length) return [];
  const db = getRuntimeDb(teamId);
  const placeholders = executionIds.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `SELECT execution_id, event_id, type, at, payload_json
       FROM execution_events
       WHERE execution_id IN (${placeholders})
       ORDER BY at DESC, event_id DESC
       LIMIT ?`,
    )
    .all(...executionIds, Math.max(1, Math.floor(limit))) as Array<{
    execution_id: string;
    event_id: string;
    type: string;
    at: string;
    payload_json: string;
  }>;

  return rows
    .reverse()
    .map((r) => ({
      id: r.event_id,
      type: r.type,
      execution_id: r.execution_id,
      at: r.at,
      payload: JSON.parse(r.payload_json || "{}") as EventRecord["payload"],
    }));
}

export function countExecutionsByWorkflowFromDb(
  teamId: string = currentTeamId(),
): Record<string, number> {
  const db = getRuntimeDb(teamId);
  const rows = db
    .prepare("SELECT workflow_id, COUNT(*) AS cnt FROM executions GROUP BY workflow_id")
    .all() as Array<{ workflow_id: string; cnt: number }>;
  const out: Record<string, number> = {};
  for (const r of rows) {
    if (r.workflow_id) out[r.workflow_id] = Number(r.cnt) || 0;
  }
  return out;
}

export function countExecutionsByMemberWorkflowFromDb(
  teamId: string = currentTeamId(),
): Record<string, number> {
  const db = getRuntimeDb(teamId);
  const rows = db
    .prepare(
      `SELECT member_id, workflow_id, COUNT(*) AS cnt
       FROM executions
       WHERE member_id IS NOT NULL AND member_id != ''
       GROUP BY member_id, workflow_id`,
    )
    .all() as Array<{ member_id: string; workflow_id: string; cnt: number }>;
  const out: Record<string, number> = {};
  for (const r of rows) {
    out[`${r.member_id.trim()}::${r.workflow_id.trim()}`] = Number(r.cnt) || 0;
  }
  return out;
}

export function countExecutionsByWorkflowForMemberFromDb(
  memberId: string,
  opts?: { extraExecutionIds?: string[]; soleWorkflowIds?: string[]; teamId?: string },
): Record<string, number> {
  const teamId = opts?.teamId ?? currentTeamId();
  const db = getRuntimeDb(teamId);
  const memberOr: string[] = [
    "member_id = ?",
    `id IN (SELECT execution_id FROM tasks WHERE member_id = ? OR delegate_to = ? OR requested_by = ?)`,
  ];
  const params: Array<string> = [memberId, memberId, memberId, memberId];
  if (opts?.extraExecutionIds?.length) {
    memberOr.push(`id IN (${opts.extraExecutionIds.map(() => "?").join(", ")})`);
    params.push(...opts.extraExecutionIds);
  }
  if (opts?.soleWorkflowIds?.length) {
    memberOr.push(`(member_id IS NULL AND workflow_id IN (${opts.soleWorkflowIds.map(() => "?").join(", ")}))`);
    params.push(...opts.soleWorkflowIds);
  }

  const rows = db
    .prepare(
      `SELECT workflow_id, COUNT(*) AS cnt
       FROM executions
       WHERE (${memberOr.join(" OR ")})
       GROUP BY workflow_id`,
    )
    .all(...params) as Array<{ workflow_id: string; cnt: number }>;
  const out: Record<string, number> = {};
  for (const r of rows) {
    if (r.workflow_id) out[r.workflow_id] = Number(r.cnt) || 0;
  }
  return out;
}

export function queryTasksFromDb(
  opts: { executionId?: string; memberId?: string; teamId?: string } = {},
): TaskRecord[] {
  const teamId = opts.teamId ?? currentTeamId();
  const db = getRuntimeDb(teamId);
  const clauses: string[] = [];
  const params: string[] = [];
  if (opts.executionId) {
    clauses.push("execution_id = ?");
    params.push(opts.executionId);
  }
  if (opts.memberId) {
    clauses.push("(member_id = ? OR delegate_to = ? OR requested_by = ?)");
    params.push(opts.memberId, opts.memberId, opts.memberId);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const rows = db
    .prepare(`SELECT * FROM tasks ${where} ORDER BY created_at ASC, id ASC`)
    .all(...params) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    execution_id: String(r.execution_id),
    member_id: String(r.member_id),
    title: String(r.title),
    status: String(r.status) as TaskRecord["status"],
    delegate_to: typeof r.delegate_to === "string" ? r.delegate_to : null,
    requested_by: typeof r.requested_by === "string" ? r.requested_by : null,
    created_at: String(r.created_at),
  }));
}

// ---------------------------------------------------------------------------
// Chat summaries index (avoids parsing full chat transcripts on list)
// ---------------------------------------------------------------------------

type ChatSessionLike = {
  id: string;
  member_id: string;
  title: string;
  created_at: string;
  updated_at: string;
  source?: string;
  execution_id?: string | null;
  workflow_id?: string | null;
  messages?: Array<{ execution_id?: string | null; workflow_id?: string | null }>;
};

function extractChatSummary(chat: ChatSessionLike): ChatSummaryRow {
  const messages = Array.isArray(chat.messages) ? chat.messages : [];
  const msgExecId =
    messages.find((m) => typeof m.execution_id === "string" && m.execution_id.trim())
      ?.execution_id || null;
  const executionId = chat.execution_id || msgExecId || null;
  const msgWfId =
    messages.find((m) => typeof m.workflow_id === "string" && m.workflow_id.trim())
      ?.workflow_id || null;
  const workflowId = chat.workflow_id || msgWfId || null;
  return {
    id: chat.id,
    title: chat.title || "New chat",
    created_at: chat.created_at,
    updated_at: chat.updated_at,
    message_count: messages.length,
    source: chat.source || (executionId ? "workflow" : "chat"),
    execution_id: executionId,
    workflow_id: workflowId,
  };
}

export function upsertChatSummaryInDb(
  memberId: string,
  chat: ChatSessionLike,
  mtimeMs = Date.now(),
  teamId: string = currentTeamId(),
): void {
  const entry = getDbEntry(teamId);
  const summary = extractChatSummary(chat);
  entry.db
    .prepare(
      `INSERT INTO chat_summaries (
         member_id, chat_id, title, created_at, updated_at,
         message_count, source, execution_id, workflow_id, mtime_ms
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(member_id, chat_id) DO UPDATE SET
         title = excluded.title,
         created_at = excluded.created_at,
         updated_at = excluded.updated_at,
         message_count = excluded.message_count,
         source = excluded.source,
         execution_id = excluded.execution_id,
         workflow_id = excluded.workflow_id,
         mtime_ms = excluded.mtime_ms`,
    )
    .run(
      memberId,
      summary.id,
      summary.title,
      summary.created_at,
      summary.updated_at,
      summary.message_count,
      summary.source,
      summary.execution_id,
      summary.workflow_id,
      mtimeMs,
    );
  // Keep cached directory mtime fresh after our own write.
  const root = memberChatsDir(memberId, teamId);
  if (existsSync(root)) {
    try {
      entry.chatDirMtime.set(memberId, statSync(root).mtimeMs);
    } catch {
      // ignore
    }
  }
}

export function deleteChatSummaryFromDb(
  memberId: string,
  chatId: string,
  teamId: string = currentTeamId(),
): void {
  const entry = getDbEntry(teamId);
  entry.db
    .prepare("DELETE FROM chat_summaries WHERE member_id = ? AND chat_id = ?")
    .run(memberId, chatId);
}

/**
 * Return lightweight chat metadata for a member without reading/parsing full
 * chat transcripts. Syncs incrementally from disk only when the member's
 * `chats/` directory mtime changes (or on first read in this process).
 */
export function listChatSummariesFromDb(
  memberId: string,
  teamId: string = currentTeamId(),
): ChatSummaryRow[] {
  const entry = getDbEntry(teamId);
  const root = memberChatsDir(memberId, teamId);

  if (existsSync(root)) {
    let dirMtime = 0;
    try {
      dirMtime = statSync(root).mtimeMs;
    } catch {
      dirMtime = 0;
    }
    const lastSeen = entry.chatDirMtime.get(memberId);
    if (lastSeen === undefined || lastSeen !== dirMtime) {
      const existingRows = entry.db
        .prepare("SELECT chat_id, mtime_ms FROM chat_summaries WHERE member_id = ?")
        .all(memberId) as Array<{ chat_id: string; mtime_ms: number }>;
      const knownMtime = new Map(existingRows.map((r) => [r.chat_id, Number(r.mtime_ms) || 0]));

      const files = readdirSync(root).filter((f) => f.endsWith(".json"));
      const diskIds = new Set<string>();

      entry.db.exec("BEGIN");
      try {
        for (const f of files) {
          const full = join(root, f);
          let stMtime = 0;
          try {
            stMtime = statSync(full).mtimeMs;
          } catch {
            continue;
          }
          const chatId = f.slice(0, -".json".length);
          diskIds.add(chatId);
          if (knownMtime.get(chatId) === stMtime) continue;
          try {
            const parsed = JSON.parse(readFileSync(full, "utf8")) as ChatSessionLike;
            if (!parsed?.id) continue;
            const summary = extractChatSummary(parsed);
            entry.db
              .prepare(
                `INSERT INTO chat_summaries (
                   member_id, chat_id, title, created_at, updated_at,
                   message_count, source, execution_id, workflow_id, mtime_ms
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(member_id, chat_id) DO UPDATE SET
                   title = excluded.title,
                   created_at = excluded.created_at,
                   updated_at = excluded.updated_at,
                   message_count = excluded.message_count,
                   source = excluded.source,
                   execution_id = excluded.execution_id,
                   workflow_id = excluded.workflow_id,
                   mtime_ms = excluded.mtime_ms`,
              )
              .run(
                memberId,
                summary.id,
                summary.title,
                summary.created_at,
                summary.updated_at,
                summary.message_count,
                summary.source,
                summary.execution_id,
                summary.workflow_id,
                stMtime,
              );
          } catch {
            // Skip malformed chat file.
          }
        }
        // Prune rows whose files were removed from disk.
        for (const id of knownMtime.keys()) {
          if (!diskIds.has(id)) {
            entry.db
              .prepare("DELETE FROM chat_summaries WHERE member_id = ? AND chat_id = ?")
              .run(memberId, id);
          }
        }
        entry.db.exec("COMMIT");
      } catch (err) {
        entry.db.exec("ROLLBACK");
        throw err;
      }
      entry.chatDirMtime.set(memberId, dirMtime);
    }
  } else {
    entry.db.prepare("DELETE FROM chat_summaries WHERE member_id = ?").run(memberId);
  }

  const rows = entry.db
    .prepare(
      `SELECT chat_id, title, created_at, updated_at, message_count, source, execution_id, workflow_id
       FROM chat_summaries
       WHERE member_id = ?
       ORDER BY updated_at DESC`,
    )
    .all(memberId) as Array<{
    chat_id: string;
    title: string;
    created_at: string;
    updated_at: string;
    message_count: number;
    source: string;
    execution_id: string | null;
    workflow_id: string | null;
  }>;

  return rows.map((r) => ({
    id: r.chat_id,
    title: r.title,
    created_at: r.created_at,
    updated_at: r.updated_at,
    message_count: Number(r.message_count) || 0,
    source: r.source || "chat",
    execution_id: r.execution_id ?? null,
    workflow_id: r.workflow_id ?? null,
  }));
}

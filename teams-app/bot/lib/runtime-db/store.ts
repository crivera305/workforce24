import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { currentTeamId, teamPaths } from "../paths.js";
import { readTeamSchedules } from "../schedules.js";
import type { EventRecord, ExecutionRecord, ExecutionState, TaskRecord } from "../types.js";
import { readYamlFile } from "../yaml.js";
import { computeExecutionMetrics } from "./metrics.js";
import { SCHEMA_SQL, getMeta, setMeta } from "./schema.js";
import type { StoredExecutionSummary } from "../types.js";

export type DbEntry = {
  db: DatabaseSync;
  dbPath: string;
  teamId: string;
  bootstrapped: boolean;
  /** Last observed mtimeMs of each member's chats directory (`memberId -> mtimeMs`). */
  chatDirMtime: Map<string, number>;
};

const dbCache = new Map<string, DbEntry>();

export function upsertExecutionRow(db: DatabaseSync, summary: StoredExecutionSummary): void {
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

export function upsertEventRow(db: DatabaseSync, event: EventRecord): void {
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

export function upsertTaskRow(db: DatabaseSync, task: TaskRecord): void {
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
    for (const sch of readTeamSchedules()) {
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

export function getDbEntry(teamId: string = currentTeamId()): DbEntry {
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

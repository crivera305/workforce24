import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { currentTeamId, teamPaths } from "../paths.js";
import type { EventRecord, ExecutionRecord, ExecutionState, TaskRecord } from "../types.js";
import { readField } from "../data-crypto.js";
import { readStateYamlFile } from "../yaml.js";
import { computeExecutionMetrics } from "./metrics.js";
import { getRuntimeDb, upsertExecutionRow, upsertEventRow, upsertTaskRow } from "./store.js";
import type { ExecutionModelUsage, StoredExecutionSummary } from "../types.js";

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

  const execution = readStateYamlFile<ExecutionRecord>(execPath);
  const statePath = join(dir, "state.yaml");
  const state = existsSync(statePath) ? readStateYamlFile<ExecutionState>(statePath) : null;
  const eventsDir = join(dir, "events");
  const events: EventRecord[] = existsSync(eventsDir)
    ? readdirSync(eventsDir)
        .filter((f) => f.endsWith(".yaml"))
        .sort()
        .map((f) => readStateYamlFile<EventRecord>(join(eventsDir, f)))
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
  /** Fallback workflow ids solely assigned to this member (matches unattributed runs). */
  soleWorkflowIds?: string[];
  /** Only include executions created at or after this ISO timestamp. */
  since?: string;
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

  if (opts.since) {
    clauses.push("created_at >= ?");
    params.push(opts.since);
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
      payload: JSON.parse(readField(r.payload_json) || "{}") as EventRecord["payload"],
    }));
}

/**
 * Every event for the given executions (oldest first). Used by activity digests
 * that need failures, skips, and step outputs for a bounded set of runs.
 */
export function queryEventsForExecutionsFromDb(
  executionIds: string[],
  opts: { types?: string[]; limit?: number; teamId?: string } = {},
): Array<EventRecord & { execution_id: string }> {
  if (!executionIds.length) return [];
  const teamId = opts.teamId ?? currentTeamId();
  const db = getRuntimeDb(teamId);
  const idPlaceholders = executionIds.map(() => "?").join(", ");
  const params: Array<string | number> = [...executionIds];
  let typeClause = "";
  if (opts.types?.length) {
    typeClause = ` AND type IN (${opts.types.map(() => "?").join(", ")})`;
    params.push(...opts.types);
  }
  const limit = Math.max(1, Math.floor(opts.limit ?? 20_000));
  const rows = db
    .prepare(
      `SELECT execution_id, event_id, type, at, payload_json
       FROM execution_events
       WHERE execution_id IN (${idPlaceholders})${typeClause}
       ORDER BY at ASC, event_id ASC
       LIMIT ?`,
    )
    .all(...params, limit) as Array<{
    execution_id: string;
    event_id: string;
    type: string;
    at: string;
    payload_json: string;
  }>;

  return rows.map((r) => ({
    id: r.event_id,
    type: r.type,
    execution_id: r.execution_id,
    at: r.at,
    payload: JSON.parse(readField(r.payload_json) || "{}") as EventRecord["payload"],
  }));
}

/**
 * Find executions whose stored event payload contains a text fragment (for
 * example a webhook conversation_id persisted on the execution-started event).
 * Returns most recently active execution ids first.
 */
export function queryExecutionIdsByEventPayloadContains(
  needle: string,
  opts: { limit?: number; eventType?: string; teamId?: string } = {},
): string[] {
  const text = String(needle || "").trim();
  if (!text) return [];
  const teamId = opts.teamId ?? currentTeamId();
  const db = getRuntimeDb(teamId);
  const limit = Math.max(1, Math.min(Math.floor(opts.limit ?? 20), 200));
  // Payloads are encrypted at rest, so the substring match runs against the
  // decrypted JSON in application memory (still case-insensitive like LIKE).
  const params: Array<string | number> = [];
  let filterClause = "";
  if (opts.eventType?.trim()) {
    filterClause = " WHERE type = ?";
    params.push(opts.eventType.trim());
  }
  const rows = db
    .prepare(
      `SELECT execution_id, at, payload_json
       FROM execution_events${filterClause}
       ORDER BY at DESC, event_id DESC`,
    )
    .all(...params) as Array<{ execution_id: string; at: string; payload_json: string }>;
  const needleLower = text.toLowerCase();
  const latestByExecution = new Map<string, string>();
  for (const row of rows) {
    let payloadText: string;
    try {
      payloadText = readField(row.payload_json);
    } catch {
      continue;
    }
    if (!payloadText.toLowerCase().includes(needleLower)) continue;
    const executionId = String(row.execution_id);
    const at = String(row.at || "");
    const existing = latestByExecution.get(executionId);
    if (existing === undefined || at > existing) {
      latestByExecution.set(executionId, at);
    }
  }
  return [...latestByExecution.entries()]
    .sort((a, b) => b[1].localeCompare(a[1]) || b[0].localeCompare(a[0]))
    .slice(0, limit)
    .map(([executionId]) => executionId);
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
    title: readField(String(r.title)),
    status: String(r.status) as TaskRecord["status"],
    delegate_to: typeof r.delegate_to === "string" ? r.delegate_to : null,
    requested_by: typeof r.requested_by === "string" ? r.requested_by : null,
    created_at: String(r.created_at),
  }));
}

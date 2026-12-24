import { encryptField, isEncryptedField } from "../data-crypto.js";
import { currentTeamId } from "../paths.js";
import { getRuntimeDb } from "./store.js";

/**
 * Maintenance operations on the runtime SQLite database:
 * - legacy plaintext field encryption migration
 * - retention purge of expired usage analytics
 * - DSAR erasure of all rows attributable to a member
 */

/** Encrypt any legacy plaintext sensitive columns in place. Idempotent. */
export function encryptLegacyRuntimeDbFields(teamId: string = currentTeamId()): number {
  const db = getRuntimeDb(teamId);
  let updated = 0;
  type Migration = {
    table: string;
    column: string;
    encrypted: (raw: unknown) => string;
    where?: string;
  };
  const migrations: Migration[] = [
    {
      table: "kv",
      column: "value",
      encrypted: (raw) => encryptField(String(raw ?? "")),
    },
    {
      table: "execution_events",
      column: "payload_json",
      encrypted: (raw) => encryptField(String(raw ?? "{}")),
    },
    {
      table: "tasks",
      column: "title",
      encrypted: (raw) => encryptField(String(raw ?? "")),
    },
    {
      table: "chat_summaries",
      column: "title",
      encrypted: (raw) => encryptField(String(raw ?? "")),
    },
    {
      table: "ai_turns",
      column: "chat_title",
      encrypted: (raw) => encryptField(String(raw ?? "")),
      where: "chat_title IS NOT NULL AND chat_title != ''",
    },
    {
      table: "usage_searches",
      column: "query",
      encrypted: (raw) => encryptField(String(raw ?? "")),
    },
    {
      table: "usage_search_hits",
      column: "target_name",
      encrypted: (raw) => encryptField(String(raw ?? "")),
      where: "target_name IS NOT NULL",
    },
    {
      table: "usage_references",
      column: "target_name",
      encrypted: (raw) => encryptField(String(raw ?? "")),
      where: "target_name IS NOT NULL",
    },
  ];

  db.exec("BEGIN");
  try {
    for (const m of migrations) {
      const where = m.where ? ` WHERE ${m.where}` : "";
      const rows = db
        .prepare(`SELECT rowid AS _rowid, ${m.column} AS val FROM ${m.table}${where}`)
        .all() as Array<{ _rowid: number; val: unknown }>;
      const update = db.prepare(`UPDATE ${m.table} SET ${m.column} = ? WHERE rowid = ?`);
      for (const row of rows) {
        if (typeof row.val !== "string" || isEncryptedField(row.val)) continue;
        update.run(m.encrypted(row.val), row._rowid);
        updated += 1;
      }
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return updated;
}

/** Delete usage analytics rows older than `cutoffIso`. */
export function deleteUsageBeforeFromDb(
  cutoffIso: string,
  teamId: string = currentTeamId(),
): { searches: number; hits: number; references: number } {
  const db = getRuntimeDb(teamId);
  db.exec("BEGIN");
  try {
    const hits = db
      .prepare(
        `DELETE FROM usage_search_hits
          WHERE search_id IN (SELECT id FROM usage_searches WHERE at < ?)`,
      )
      .run(cutoffIso).changes;
    const searches = db.prepare("DELETE FROM usage_searches WHERE at < ?").run(cutoffIso).changes;
    const references = db
      .prepare("DELETE FROM usage_references WHERE at < ?")
      .run(cutoffIso).changes;
    db.exec("COMMIT");
    return {
      searches: Number(searches) || 0,
      hits: Number(hits) || 0,
      references: Number(references) || 0,
    };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Delete a single execution and its events/tasks from the runtime index. */
export function deleteExecutionFromDb(
  executionId: string,
  teamId: string = currentTeamId(),
): { executions: number; events: number; tasks: number } {
  const db = getRuntimeDb(teamId);
  db.exec("BEGIN");
  try {
    const events = db
      .prepare("DELETE FROM execution_events WHERE execution_id = ?")
      .run(executionId).changes;
    const tasks = db.prepare("DELETE FROM tasks WHERE execution_id = ?").run(executionId).changes;
    const executions = db.prepare("DELETE FROM executions WHERE id = ?").run(executionId).changes;
    db.exec("COMMIT");
    return {
      executions: Number(executions) || 0,
      events: Number(events) || 0,
      tasks: Number(tasks) || 0,
    };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Execution ids where a member is the owner or a task participant. */
export function listExecutionIdsForMemberFromDb(
  memberId: string,
  teamId: string = currentTeamId(),
): string[] {
  const db = getRuntimeDb(teamId);
  const rows = db
    .prepare(
      `SELECT DISTINCT id FROM executions
        WHERE member_id = ?
           OR id IN (SELECT execution_id FROM tasks WHERE member_id = ? OR delegate_to = ? OR requested_by = ?)
        ORDER BY id`,
    )
    .all(memberId, memberId, memberId, memberId) as Array<{ id: string }>;
  return rows.map((r) => String(r.id));
}

export type MemberDataErasureCounts = {
  executions: number;
  events: number;
  tasks: number;
  chats: number;
  ai_turns: number;
  usage_searches: number;
  usage_hits: number;
  usage_references: number;
};

/**
 * DSAR erasure: delete every runtime DB row attributable to a member, including
 * AI turn rows (unlike normal chat deletion, which keeps analytics).
 */
export function deleteMemberDataFromDb(
  memberId: string,
  teamId: string = currentTeamId(),
): MemberDataErasureCounts {
  const db = getRuntimeDb(teamId);
  const executionIds = listExecutionIdsForMemberFromDb(memberId, teamId);
  const counts: MemberDataErasureCounts = {
    executions: 0,
    events: 0,
    tasks: 0,
    chats: 0,
    ai_turns: 0,
    usage_searches: 0,
    usage_hits: 0,
    usage_references: 0,
  };
  db.exec("BEGIN");
  try {
    for (const executionId of executionIds) {
      counts.events += Number(
        db.prepare("DELETE FROM execution_events WHERE execution_id = ?").run(executionId).changes,
      ) || 0;
      counts.tasks += Number(
        db.prepare("DELETE FROM tasks WHERE execution_id = ?").run(executionId).changes,
      ) || 0;
      counts.executions += Number(
        db.prepare("DELETE FROM executions WHERE id = ?").run(executionId).changes,
      ) || 0;
    }
    counts.tasks +=
      Number(
        db
          .prepare(
            "DELETE FROM tasks WHERE member_id = ? OR delegate_to = ? OR requested_by = ?",
          )
          .run(memberId, memberId, memberId).changes,
      ) || 0;
    counts.chats =
      Number(db.prepare("DELETE FROM chat_summaries WHERE member_id = ?").run(memberId).changes) || 0;
    counts.ai_turns =
      Number(db.prepare("DELETE FROM ai_turns WHERE member_id = ?").run(memberId).changes) || 0;
    counts.usage_hits =
      Number(
        db.prepare("DELETE FROM usage_search_hits WHERE target_member_id = ?").run(memberId)
          .changes,
      ) || 0;
    counts.usage_searches =
      Number(
        db.prepare("DELETE FROM usage_searches WHERE actor_member_id = ?").run(memberId).changes,
      ) || 0;
    counts.usage_references =
      Number(
        db
          .prepare(
            "DELETE FROM usage_references WHERE actor_member_id = ? OR target_member_id = ?",
          )
          .run(memberId, memberId).changes,
      ) || 0;
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return counts;
}

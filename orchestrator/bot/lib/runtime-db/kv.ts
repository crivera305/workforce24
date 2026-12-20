import { currentTeamId } from "../paths.js";
import { getRuntimeDb } from "./store.js";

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

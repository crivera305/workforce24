import type { DatabaseSync } from "node:sqlite";

export const SCHEMA_SQL = `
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

CREATE TABLE IF NOT EXISTS ai_turns (
  member_id TEXT NOT NULL,
  turn_id TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  chat_title TEXT NOT NULL DEFAULT '',
  chat_created_at TEXT,
  at TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'unknown',
  model TEXT NOT NULL DEFAULT 'unknown',
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  reasoning_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL,
  cost_source TEXT NOT NULL DEFAULT 'unavailable',
  duration_ms INTEGER,
  execution_id TEXT,
  workflow_id TEXT,
  step_id TEXT,
  chat_deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (member_id, turn_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_turns_member_at
  ON ai_turns(member_id, at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_turns_member_chat
  ON ai_turns(member_id, chat_id);

CREATE TABLE IF NOT EXISTS usage_searches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'agent',
  actor_member_id TEXT,
  query TEXT NOT NULL DEFAULT '',
  search_scope TEXT NOT NULL DEFAULT 'all',
  result_count INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_usage_searches_type_at
  ON usage_searches(resource_type, at DESC);

CREATE TABLE IF NOT EXISTS usage_search_hits (
  search_id INTEGER NOT NULL,
  rank INTEGER NOT NULL,
  resource_type TEXT NOT NULL,
  target_scope TEXT NOT NULL,
  target_member_id TEXT,
  target_path TEXT,
  target_id TEXT,
  target_name TEXT,
  score REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (search_id, rank)
);

CREATE INDEX IF NOT EXISTS idx_usage_search_hits_target
  ON usage_search_hits(resource_type, target_scope, target_member_id, target_path, target_id);

CREATE TABLE IF NOT EXISTS usage_references (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'agent',
  actor_member_id TEXT,
  target_scope TEXT NOT NULL,
  target_member_id TEXT,
  target_path TEXT,
  target_id TEXT,
  target_name TEXT
);

CREATE INDEX IF NOT EXISTS idx_usage_references_type_at
  ON usage_references(resource_type, at DESC);

CREATE INDEX IF NOT EXISTS idx_usage_references_target
  ON usage_references(resource_type, target_scope, target_member_id, target_path, target_id);
`;

export function getMeta(db: DatabaseSync, key: string): string | null {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as
    | { value?: string }
    | undefined;
  return typeof row?.value === "string" ? row.value : null;
}

export function setMeta(db: DatabaseSync, key: string, value: string): void {
  db.prepare(
    "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
}

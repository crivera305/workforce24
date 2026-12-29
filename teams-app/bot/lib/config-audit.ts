import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { encryptField, readField } from "./data-crypto.js";
import { dataProtectionDir } from "./data-protection-audit.js";
import { currentTeamId } from "./paths.js";

/**
 * Team-scoped configuration audit trail.
 *
 * Records who changed team configuration (workflows, members, assignments,
 * permissions, settings, secrets metadata, and governance policies) — the
 * equivalent of a reviewable Git history for YAML config, with actor and
 * before/after metadata. Stored encrypted line-by-line at
 * `<state root>/data-protection/teams/<teamId>/config-audit.ndjson`.
 *
 * Secret values are never written here; secret updates record key names only.
 */

export type ConfigAuditActor = {
  id?: string | null;
  username?: string | null;
  role?: string | null;
  super_admin?: boolean;
};

export type ConfigAuditEntry = {
  id: string;
  at: string;
  team_id: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  actor?: ConfigAuditActor;
  summary?: string;
  changed_fields?: string[];
  before?: unknown;
  after?: unknown;
};

export type ConfigAuditInput = {
  action: string;
  entity_type: string;
  entity_id?: string | null;
  summary?: string;
  changed_fields?: string[];
  before?: unknown;
  after?: unknown;
  actor?: ConfigAuditActor | null;
  team_id?: string;
};

const ACTION_RE = /^[a-z][a-z0-9_.-]{1,80}$/;
const MAX_FIELD_CHARS = 2000;
const MAX_LIMIT = 500;

function auditFilePath(teamId: string): string {
  return join(dataProtectionDir(), "teams", teamId, "config-audit.ndjson");
}

export function configAuditActor(
  session?: {
    userId?: string | null;
    username?: string | null;
    role?: string | null;
    superAdmin?: boolean;
  } | null,
): ConfigAuditActor | undefined {
  if (!session) return undefined;
  if (!session.userId && !session.username) return undefined;
  return {
    id: session.userId ?? null,
    username: session.username ?? null,
    role: session.role ?? null,
    ...(session.superAdmin ? { super_admin: true } : {}),
  };
}

/** Top-level keys whose value changed between two config snapshots. */
export function diffFieldKeys(before: unknown, after: unknown): string[] {
  if (!before || !after || typeof before !== "object" || typeof after !== "object") return [];
  if (Array.isArray(before) || Array.isArray(after)) return [];
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  const keys = new Set([...Object.keys(b), ...Object.keys(a)]);
  return [...keys]
    .filter((key) => JSON.stringify(b[key]) !== JSON.stringify(a[key]))
    .sort();
}

function sanitizeValue(value: unknown): unknown {
  if (value === undefined) return undefined;
  try {
    const json = JSON.stringify(value);
    if (!json) return undefined;
    if (json.length <= MAX_FIELD_CHARS) return JSON.parse(json);
    return { truncated: true, preview: json.slice(0, MAX_FIELD_CHARS) };
  } catch {
    return String(value).slice(0, MAX_FIELD_CHARS);
  }
}

/**
 * Append one configuration change to the team audit trail. Best-effort: an
 * audit write failure never breaks the configuration change that triggered it.
 */
export function appendConfigAudit(input: ConfigAuditInput): ConfigAuditEntry | null {
  try {
    const teamId = input.team_id ?? currentTeamId();
    if (!validTeamId(teamId)) return null;
    const action = String(input.action || "").trim();
    if (!ACTION_RE.test(action)) return null;
    const entry: ConfigAuditEntry = {
      id: randomUUID(),
      at: new Date().toISOString(),
      team_id: teamId,
      action,
      entity_type: String(input.entity_type || "config").slice(0, 80),
      entity_id: input.entity_id ? String(input.entity_id).slice(0, 200) : null,
      ...(input.actor ? { actor: input.actor } : {}),
      ...(input.summary ? { summary: String(input.summary).slice(0, 500) } : {}),
      ...(input.changed_fields?.length
        ? { changed_fields: [...new Set(input.changed_fields.map(String))].sort() }
        : {}),
      ...(input.before !== undefined ? { before: sanitizeValue(input.before) } : {}),
      ...(input.after !== undefined ? { after: sanitizeValue(input.after) } : {}),
    };
    const path = auditFilePath(teamId);
    const dir = join(dataProtectionDir(), "teams", teamId);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    appendFileSync(path, `${encryptField(JSON.stringify(entry))}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    return entry;
  } catch {
    return null;
  }
}

function validTeamId(teamId: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(teamId);
}

/** Most recent configuration audit entries for a team (newest first). */
export function listConfigAudit(
  limit = 50,
  opts: { teamId?: string } = {},
): ConfigAuditEntry[] {
  const teamId = opts.teamId ?? currentTeamId();
  if (!validTeamId(teamId)) return [];
  const path = auditFilePath(teamId);
  if (!existsSync(path)) return [];
  const capped = Math.max(1, Math.min(Math.floor(limit) || 50, MAX_LIMIT));
  const lines = readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const entries: ConfigAuditEntry[] = [];
  for (const line of lines.slice(-capped)) {
    try {
      const parsed = JSON.parse(readField(line)) as ConfigAuditEntry;
      if (parsed && typeof parsed === "object" && parsed.action) entries.push(parsed);
    } catch {
      // Skip corrupt/undecryptable lines.
    }
  }
  return entries.reverse();
}

/** Count all configuration audit entries for a team. */
export function countConfigAudit(teamId: string = currentTeamId()): number {
  if (!validTeamId(teamId)) return 0;
  const path = auditFilePath(teamId);
  if (!existsSync(path)) return 0;
  const lines = readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  let count = 0;
  for (const line of lines) {
    try {
      const parsed = JSON.parse(readField(line)) as ConfigAuditEntry;
      if (parsed && parsed.action) count += 1;
    } catch {
      // Skip corrupt lines.
    }
  }
  return count;
}

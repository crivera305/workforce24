import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { encryptField, readField } from "./data-crypto.js";
import { stateRoot } from "./paths.js";

/**
 * Append-only audit trail for privacy operations (DSAR export/erasure,
 * retention purges, at-rest encryption migration). Stored encrypted under
 * `<state root>/data-protection/audit.ndjson`, one field-enveloped JSON entry
 * per line.
 */

export type DataProtectionAuditAction =
  | "dsar.export"
  | "dsar.erase"
  | "retention.purge"
  | "retention.policy_updated"
  | "pii.policy_updated"
  | "governance.policy_updated"
  | "encryption.migrated"
  | "encryption.key_rotated"
  | "backup.created"
  | "backup.restored"
  | "backup.drill_completed"
  | "security.retention_run"
  | "compliance.settings_updated"
  | "compliance.records_updated";

export type DataProtectionAuditActor = {
  id?: string | null;
  username?: string | null;
  role?: string | null;
};

export type DataProtectionAuditEntry = {
  id: string;
  at: string;
  action: DataProtectionAuditAction;
  actor?: DataProtectionAuditActor;
  team_id?: string;
  subject_type?: string;
  subject_id?: string;
  details?: Record<string, unknown>;
};

export function dataProtectionDir(): string {
  return join(stateRoot, "data-protection");
}

export function dataProtectionAuditPath(): string {
  return join(dataProtectionDir(), "audit.ndjson");
}

export function appendDataProtectionAudit(
  input: Omit<DataProtectionAuditEntry, "id" | "at">,
): DataProtectionAuditEntry {
  const entry: DataProtectionAuditEntry = {
    id: randomUUID(),
    at: new Date().toISOString(),
    ...input,
  };
  const dir = dataProtectionDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  appendFileSync(dataProtectionAuditPath(), `${encryptField(JSON.stringify(entry))}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  return entry;
}

export function listDataProtectionAudit(
  limit = 50,
  opts: { teamId?: string } = {},
): DataProtectionAuditEntry[] {
  const path = dataProtectionAuditPath();
  if (!existsSync(path)) return [];
  const capped = Math.max(1, Math.min(Math.floor(limit) || 50, 500));
  const lines = readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const entries: DataProtectionAuditEntry[] = [];
  for (const line of lines.slice(-capped)) {
    try {
      entries.push(JSON.parse(readField(line)) as DataProtectionAuditEntry);
    } catch {
      // Skip corrupt/undecryptable lines.
    }
  }
  const scoped = opts.teamId
    ? entries.filter((entry) => !entry.team_id || entry.team_id === opts.teamId)
    : entries;
  return scoped.reverse();
}

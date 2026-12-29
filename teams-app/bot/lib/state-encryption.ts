import { existsSync, readdirSync, readFileSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";
import {
  dataKeyFingerprint,
  encryptField,
  isEncryptedDataBuffer,
  isEncryptedField,
  writeEncryptedFileBuffer,
  writePrivateTextFile,
} from "./data-crypto.js";
import {
  listMemberConfigIds,
  memberChatsDir,
  memberKnowledgeDir,
  memberLogsPath,
  memberMemoryDir,
  runtimeTeamRoot,
  teamKnowledgeDir,
  teamMemoryDir,
  teamPaths,
  withTeam,
} from "./paths.js";
import { encryptLegacyRuntimeDbFields } from "./runtime-db.js";
import { migrateLegacyRetentionPolicyForTeam } from "./data-retention.js";
import { migrateLegacyGovernancePolicyForTeam } from "./governance-policy.js";
import { migrateLegacyPiiRedactionPolicyForTeam } from "./pii-redaction.js";
import { migrateLegacySchedulesForTeam } from "./schedules.js";
import { listTeams } from "./team-settings.js";

export type StateEncryptionMigrationResult = {
  teams_scanned: number;
  files_encrypted: number;
  log_lines_encrypted: number;
  db_rows_encrypted: number;
  errors: string[];
};

export type StateEncryptionStatus = {
  algorithm: "aes-256-gcm";
  key_derivation: "HMAC-SHA256";
  key_fingerprint: string;
  encrypted_stores: string[];
  host_disk_encryption_required_for: string[];
};

const ENCRYPTED_STORES = [
  "portal accounts and sessions (auth/users.json, auth/sessions.json)",
  "team secrets and per-member app credentials (secrets.json)",
  "platform-wide integration credentials (platform-secrets.json)",
  "runtime SQLite fields (KV values, event payloads, task titles, chat titles, AI turn titles, usage queries/targets)",
  "chat transcripts (chats/*.json)",
  "execution records, events, and tasks (executions/**/*.yaml)",
  "member activity logs (logs.ndjson lines)",
  "memories (team and member tiers)",
  "knowledge-base documents, extracted text indexes, and manifests",
  "builder sessions",
  "schedule runtime execution state (schedules-state.json)",
];

const HOST_ENCRYPTION_BOUNDARY = [
  "member workspaces created by agent tools (workspace/)",
  "agent harness session files (chats/*.pi.jsonl)",
  "chat image attachments stored inside the member workspace (workspace/chat-uploads/)",
];

/** Encrypt one file in place if it is still legacy plaintext. */
function encryptFileInPlace(path: string): boolean {
  let raw: Buffer;
  let st;
  try {
    st = statSync(path);
    if (!st.isFile()) return false;
    raw = readFileSync(path);
  } catch {
    return false;
  }
  if (isEncryptedDataBuffer(raw)) return false;
  writeEncryptedFileBuffer(path, raw);
  try {
    // Preserve timestamps so freshness checks (e.g. knowledge manifests) stay valid.
    utimesSync(path, st.atime, st.mtime);
  } catch {
    // Best-effort.
  }
  return true;
}

/** Walk a directory and encrypt every regular file in place. */
function encryptTreeInPlace(root: string): { files: number; errors: string[] } {
  let files = 0;
  const errors: string[] = [];
  if (!existsSync(root)) return { files, errors };
  const visit = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      errors.push(`Cannot read ${dir}: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        if (encryptFileInPlace(full)) files += 1;
      } catch (err) {
        errors.push(`Cannot encrypt ${full}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  };
  visit(root);
  return { files, errors };
}

/** Re-encrypt legacy plaintext NDJSON log lines as field envelopes. */
function encryptLogFileInPlace(path: string): { encrypted: number; hadPlaintext: boolean } {
  if (!existsSync(path)) return { encrypted: 0, hadPlaintext: false };
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return { encrypted: 0, hadPlaintext: false };
  }
  const lines = raw.split("\n");
  let encrypted = 0;
  let hadPlaintext = false;
  const next = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (isEncryptedField(trimmed)) return trimmed;
    hadPlaintext = true;
    encrypted += 1;
    return encryptField(trimmed);
  });
  if (hadPlaintext) {
    writePrivateTextFile(path, `${next.join("\n").replace(/\n+$/, "")}\n`);
  }
  return { encrypted, hadPlaintext };
}

function encryptTeamState(teamId: string, result: StateEncryptionMigrationResult): void {
  const paths = teamPaths(teamId);
  if (!existsSync(paths.runtimeRoot)) return;

  // 1) Runtime SQLite columns.
  try {
    result.db_rows_encrypted += encryptLegacyRuntimeDbFields(teamId);
  } catch (err) {
    result.errors.push(
      `Cannot encrypt runtime DB for team ${teamId}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  // 2) Team-level stores.
  const teamTrees = [
    teamKnowledgeDir(teamId),
    teamMemoryDir(teamId),
    join(paths.runtimeRoot, "builder-sessions"),
    join(paths.runtimeRoot, "executions"),
  ];
  for (const root of teamTrees) {
    const walked = encryptTreeInPlace(root);
    result.files_encrypted += walked.files;
    result.errors.push(...walked.errors);
  }
  // Schedule configuration moved to team/<id>/schedules.yaml. Move any legacy
  // runtime schedules.json into config + encrypted runtime state, then encrypt
  // any leftover legacy/runtime schedule state files in place.
  const legacySchedulesPath = join(paths.runtimeRoot, "schedules.json");
  try {
    const migration = migrateLegacySchedulesForTeam(teamId);
    if (!migration.migrated && encryptFileInPlace(legacySchedulesPath)) {
      result.files_encrypted += 1;
    }
    if (encryptFileInPlace(paths.schedulesStatePath)) result.files_encrypted += 1;
  } catch (err) {
    result.errors.push(
      `Cannot migrate schedules for team ${teamId}: ${err instanceof Error ? err.message : String(err)}`,
    );
    try {
      if (encryptFileInPlace(legacySchedulesPath)) result.files_encrypted += 1;
    } catch {
      // Best-effort; the migration error is already recorded.
    }
  }

  // 3) Per-member stores.
  let members: string[] = [];
  try {
    members = listMemberConfigIds(teamId);
  } catch {
    members = [];
  }
  for (const memberId of members) {
    try {
      // Chat transcripts: .json only; .pi.jsonl is harness-owned and stays plaintext.
      const chatsDir = memberChatsDir(memberId, teamId);
      if (existsSync(chatsDir)) {
        for (const file of readdirSync(chatsDir)) {
          if (!file.endsWith(".json")) continue;
          if (encryptFileInPlace(join(chatsDir, file))) result.files_encrypted += 1;
        }
      }
      const logs = encryptLogFileInPlace(memberLogsPath(memberId, teamId));
      result.log_lines_encrypted += logs.encrypted;
      for (const root of [
        memberKnowledgeDir(memberId, teamId),
        memberMemoryDir(memberId, teamId),
      ]) {
        const walked = encryptTreeInPlace(root);
        result.files_encrypted += walked.files;
        result.errors.push(...walked.errors);
      }
    } catch (err) {
      result.errors.push(
        `Cannot encrypt member ${memberId} state for team ${teamId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

/**
 * Idempotent startup migration: encrypt every legacy plaintext customer-data
 * store under the state root with the configured data key. Runs per team and
 * never touches the member workspace / harness session files documented as the
 * host-disk-encryption boundary.
 */
export function encryptLegacyStateAtRest(): StateEncryptionMigrationResult {
  const result: StateEncryptionMigrationResult = {
    teams_scanned: 0,
    files_encrypted: 0,
    log_lines_encrypted: 0,
    db_rows_encrypted: 0,
    errors: [],
  };
  let teamIds: string[] = [];
  try {
    teamIds = listTeams().map((team) => team.id);
  } catch {
    teamIds = [];
  }
  for (const teamId of teamIds) {
    // Move legacy encrypted runtime policies into team/<id>/policies/ first,
    // even when the team has no runtime directory yet.
    try {
      withTeam(teamId, () => {
        migrateLegacyGovernancePolicyForTeam(teamId);
        migrateLegacyRetentionPolicyForTeam(teamId);
        migrateLegacyPiiRedactionPolicyForTeam(teamId);
      });
    } catch (err) {
      result.errors.push(
        `Policy migration failed for team ${teamId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!existsSync(join(runtimeTeamRoot, teamId))) continue;
    result.teams_scanned += 1;
    try {
      withTeam(teamId, () => encryptTeamState(teamId, result));
    } catch (err) {
      result.errors.push(
        `Migration failed for team ${teamId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return result;
}

export function getStateEncryptionStatus(): StateEncryptionStatus {
  return {
    algorithm: "aes-256-gcm",
    key_derivation: "HMAC-SHA256",
    key_fingerprint: dataKeyFingerprint(),
    encrypted_stores: [...ENCRYPTED_STORES],
    host_disk_encryption_required_for: [...HOST_ENCRYPTION_BOUNDARY],
  };
}

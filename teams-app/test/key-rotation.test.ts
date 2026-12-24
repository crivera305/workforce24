import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

// Isolate state root and old key before importing app modules.
const STATE_ROOT = mkdtempSync(join(tmpdir(), "teams-key-rotation-test-"));
const OLD_KEY_B64 = randomBytes(32).toString("base64");
const OLD_KEY = Buffer.from(OLD_KEY_B64, "base64");
const NEW_KEY = randomBytes(32);
const NEW_KEY_B64 = NEW_KEY.toString("base64");

process.env.TEAMS_STATE_ROOT = STATE_ROOT;
process.env.TEAMS_SECRETS_KEY = OLD_KEY_B64;
process.env.TEAMS_SECRETS_KEY_FILE = "";
process.env.TEAMS_BACKUP_DIR = "";

const dataCrypto = await import("../bot/lib/data-crypto.js");
const secretsStore = await import("../bot/lib/secrets-store.js");
const audit = await import("../bot/lib/data-protection-audit.js");
const teamSettings = await import("../bot/lib/team-settings.js");
const runtimeDb = await import("../bot/lib/runtime-db.js");
const backup = await import("../bot/lib/backup.js");
const keyRotation = await import("../bot/lib/key-rotation.js");

const TEAM_ID = "rotate-team";
teamSettings.createTeam({ id: TEAM_ID, name: "Rotate Team" });
const teamRoot = join(STATE_ROOT, "team", TEAM_ID);
const secretPath = join(teamRoot, "secrets.json");
const chatPath = join(teamRoot, "chats", "chat-1.json");
const logsPath = join(teamRoot, "member", "alice", "logs.ndjson");
const workspacePath = join(teamRoot, "member", "alice", "workspace", "notes.txt");
const SECRET_VALUE = { OPENAI_API_KEY: "sk-rotation-secret-value" };
const CHAT_PLAINTEXT = Buffer.from(JSON.stringify([{ role: "user", text: "hello rotation" }]));
const LOG_MESSAGE = { at: "2026-01-01T00:00:00.000Z", msg: "rotation log line" };

secretsStore.writeSecretJson(secretPath, SECRET_VALUE);
dataCrypto.writeEncryptedFileBuffer(chatPath, CHAT_PLAINTEXT);
mkdirSync(join(teamRoot, "member", "alice"), { recursive: true });
writeFileSync(logsPath, `${dataCrypto.encryptField(JSON.stringify(LOG_MESSAGE))}\n`, {
  encoding: "utf8",
  mode: 0o600,
});
audit.appendDataProtectionAudit({
  action: "encryption.migrated",
  subject_type: "team",
  subject_id: TEAM_ID,
  details: { marker: "audit-rotation-marker" },
});
runtimeDb.runtimeKvPut("rotation-kv-key", { secret: "kv-rotation-secret" }, TEAM_ID);
runtimeDb.closeTeamRuntimeDb(TEAM_ID);
mkdirSync(join(teamRoot, "member", "alice", "workspace"), { recursive: true });
writeFileSync(workspacePath, "workspace-plaintext-marker", "utf8");
// Pre-existing backup should be skipped (it still requires the old key).
const preexistingBackup = backup.createBackup({
  outputDir: join(STATE_ROOT, "backups"),
  configRoot: null,
  label: "preexisting",
  keep: 0,
});

after(() => {
  runtimeDb.closeTeamRuntimeDb(TEAM_ID);
  for (const teamId of [TEAM_ID]) {
    try {
      teamSettings.deleteTeam(teamId);
    } catch {
      // Best-effort cleanup.
    }
  }
  rmSync(STATE_ROOT, { recursive: true, force: true });
});

describe("master key rotation", () => {
  it("preflights with --dry-run without modifying state", () => {
    const result = keyRotation.rotateStateKeys({ newKey: NEW_KEY, dryRun: true });
    assert.equal(result.dry_run, true);
    assert.equal(result.verified, false);
    assert.equal(result.backup_archive, null);
    assert.equal(result.files_reencrypted > 0, true);
    assert.equal(result.sqlite_rows_reencrypted >= 1, true);
    assert.equal(result.secret_envelopes >= 1, true);
    assert.equal(result.field_lines >= 2, true);
    assert.equal(result.skipped_backups >= 2, true);
    assert.equal(result.old_key_id, secretsStore.secretsKeyId(OLD_KEY));
    assert.equal(result.new_key_id, secretsStore.secretsKeyId(NEW_KEY));

    // State still decrypts with the old key.
    assert.deepEqual(secretsStore.readSecretJson(secretPath), SECRET_VALUE);
    assert.deepEqual(dataCrypto.readEncryptedFileBuffer(chatPath), CHAT_PLAINTEXT);
    const auditEntries = audit.listDataProtectionAudit(10);
    assert.equal(auditEntries.length, 1);
    assert.equal(auditEntries[0].details?.marker, "audit-rotation-marker");
  });

  it("rejects an unchanged or invalid new key", () => {
    assert.throws(
      () => keyRotation.rotateStateKeys({ newKey: OLD_KEY, dryRun: true }),
      /must differ/i,
    );
    assert.throws(
      () => keyRotation.rotateStateKeys({ newKey: Buffer.alloc(16), dryRun: true }),
      /32-byte/i,
    );
  });

  it("re-encrypts all encrypted stores, backs up first, verifies, and skips old backups", () => {
    const result = keyRotation.rotateStateKeys({ newKey: NEW_KEY });
    assert.equal(result.dry_run, false);
    assert.equal(result.verified, true);
    assert.equal(result.files_reencrypted > 0, true);
    assert.equal(result.sqlite_rows_reencrypted >= 1, true);
    assert.equal(result.secret_envelopes >= 1, true);
    assert.equal(result.field_lines >= 2, true);
    assert.equal(result.skipped_backups >= 2, true);
    assert.ok(result.backup_archive);
    assert.equal(existsSync(result.backup_archive), true);
    const backupRaw = readFileSync(result.backup_archive);
    assert.equal(backupRaw.subarray(0, 8).toString("utf8"), "TMDATA01");

    // Old-key backup remains restorable with the old key.
    process.env.TEAMS_SECRETS_KEY = OLD_KEY_B64;
    assert.equal(backup.verifyBackup(result.backup_archive).key_fingerprint.length > 0, true);
    assert.equal(backup.verifyBackup(preexistingBackup.archive_path).key_fingerprint.length > 0, true);

    // Old key can no longer read rotated state.
    assert.throws(() => secretsStore.readSecretJson(secretPath), /key/i);
    assert.throws(() => dataCrypto.readEncryptedFileBuffer(chatPath));
    assert.equal(audit.listDataProtectionAudit(10).length, 0);

    // New key reads every store.
    process.env.TEAMS_SECRETS_KEY = NEW_KEY_B64;
    assert.deepEqual(secretsStore.readSecretJson(secretPath), SECRET_VALUE);
    assert.deepEqual(dataCrypto.readEncryptedFileBuffer(chatPath), CHAT_PLAINTEXT);
    const logLine = readFileSync(logsPath, "utf8").trim();
    assert.deepEqual(JSON.parse(dataCrypto.decryptField(logLine)), LOG_MESSAGE);
    assert.throws(() => dataCrypto.decryptField(logLine, OLD_KEY), /key|decrypt/i);
    const auditEntries = audit.listDataProtectionAudit(10);
    assert.equal(auditEntries.length, 1);
    assert.equal(auditEntries[0].details?.marker, "audit-rotation-marker");
    const kvValue = runtimeDb.runtimeKvGet("rotation-kv-key", TEAM_ID) as { secret?: string };
    assert.deepEqual(kvValue, { secret: "kv-rotation-secret" });
    runtimeDb.closeTeamRuntimeDb(TEAM_ID);

    // Plaintext workspace files and pre-existing backups were left untouched.
    assert.equal(readFileSync(workspacePath, "utf8"), "workspace-plaintext-marker");
    assert.equal(
      readFileSync(preexistingBackup.archive_path).subarray(0, 8).toString("utf8"),
      "TMDATA01",
    );
  });

  it("is idempotent/resumable when re-run against already rotated state", () => {
    process.env.TEAMS_SECRETS_KEY = OLD_KEY_B64;
    try {
      const rerun = keyRotation.rotateStateKeys({ newKey: NEW_KEY, dryRun: true });
      assert.equal(rerun.files_reencrypted, 0);
      assert.equal(rerun.files_already_rotated > 0, true);
      assert.equal(rerun.secret_envelopes >= 1, true);
    } finally {
      process.env.TEAMS_SECRETS_KEY = NEW_KEY_B64;
    }
  });
});

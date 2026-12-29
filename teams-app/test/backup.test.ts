import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, it } from "node:test";

// Isolate state root and key before importing app modules.
const STATE_ROOT = mkdtempSync(join(tmpdir(), "teams-backup-test-"));
const CONFIG_ROOT = mkdtempSync(join(tmpdir(), "teams-backup-config-"));
const BACKUP_DIR = join(STATE_ROOT, "default-backups");
const TEST_KEY = randomBytes(32).toString("base64");
process.env.TEAMS_STATE_ROOT = STATE_ROOT;
process.env.TEAMS_BACKUP_DIR = BACKUP_DIR;
process.env.TEAMS_SECRETS_KEY = TEST_KEY;
process.env.TEAMS_SECRETS_KEY_FILE = "";

const paths = await import("../bot/lib/paths.js");
const runtimeDb = await import("../bot/lib/runtime-db.js");
const teamSettings = await import("../bot/lib/team-settings.js");
const backup = await import("../bot/lib/backup.js");

const createdTeams: string[] = [];
const tempDirs: string[] = [];

function newTeam(prefix: string): string {
  const id = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  teamSettings.createTeam({ id, name: `Backup ${prefix}` });
  createdTeams.push(id);
  return id;
}

function newTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

// Seed committed team config snapshot fixture.
writeFileSync(join(CONFIG_ROOT, "team.yaml"), "id: backup-team\nname: Backup Team\n", "utf8");
mkdirSync(join(CONFIG_ROOT, "member", "alice"), { recursive: true });
writeFileSync(
  join(CONFIG_ROOT, "member", "alice", "member.yaml"),
  "id: alice\nname: Alice\n",
  "utf8",
);

const TEAM_ID = newTeam("backup");
let workspaceFilePath = "";
await paths.withTeam(TEAM_ID, async () => {
  runtimeDb.runtimeKvPut("backup-kv-key", { secret: "backup-secret-value" });
  const workspace = join(
    STATE_ROOT,
    "team",
    TEAM_ID,
    "member",
    "backup-member",
    "workspace",
  );
  mkdirSync(workspace, { recursive: true });
  workspaceFilePath = join(workspace, "notes.txt");
  writeFileSync(workspaceFilePath, "workspace-plaintext-marker", "utf8");
});

let primaryBackup: Awaited<ReturnType<typeof backup.createBackup>>;

after(() => {
  runtimeDb.closeTeamRuntimeDb(TEAM_ID);
  for (const teamId of createdTeams) {
    try {
      teamSettings.deleteTeam(teamId);
    } catch {
      // Best-effort cleanup.
    }
  }
  for (const dir of [STATE_ROOT, CONFIG_ROOT, ...tempDirs]) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("encrypted backup and restore", () => {
  it("creates an encrypted archive, verifies it, and restores state, SQLite, and config", () => {
    const outputDir = join(STATE_ROOT, "primary-backups");
    const result = backup.createBackup({
      outputDir,
      configRoot: CONFIG_ROOT,
      label: "unit test",
      keep: 0,
    });
    primaryBackup = result;

    assert.equal(result.config_included, true);
    assert.equal(result.file_count > 0, true);
    assert.deepEqual(result.sqlite_snapshots, [`team/${TEAM_ID}/runtime.db`]);
    assert.equal(result.key_fingerprint.length > 0, true);
    assert.equal(existsSync(result.archive_path), true);
    assert.equal(existsSync(result.checksum_path), true);
    assert.equal(statSync(result.archive_path).mode & 0o777, 0o600);
    assert.equal(statSync(result.checksum_path).mode & 0o777, 0o600);
    assert.match(result.archive_path, /teams-backup-\d{8}T\d{6}Z-unit-test\.tmbak$/);
    assert.equal(readFileSync(result.checksum_path, "utf8").startsWith(result.sha256), true);

    // Archive is an AES-256-GCM envelope: no plaintext paths or content leak.
    const raw = readFileSync(result.archive_path);
    assert.equal(raw.subarray(0, 8).toString("utf8"), "TMDATA01");
    assert.equal(raw.includes(Buffer.from("workspace-plaintext-marker")), false);
    assert.equal(raw.includes(Buffer.from("backup-secret-value")), false);
    assert.equal(raw.includes(Buffer.from("backup-kv-key")), false);
    assert.equal(raw.includes(Buffer.from(STATE_ROOT)), false);

    const verified = backup.verifyBackup(result.archive_path);
    assert.equal(verified.archive_path, result.archive_path);
    assert.equal(verified.archive_sha256, result.sha256);
    assert.equal(verified.file_count, result.file_count);
    assert.equal(verified.key_fingerprint, result.key_fingerprint);
    assert.deepEqual(verified.sqlite_snapshots, result.sqlite_snapshots);
    assert.equal(verified.config_included, true);
    assert.equal(verified.label, "unit-test");

    const manifest = backup.readBackupManifest(result.archive_path);
    assert.equal(manifest.format, "teams-app/backup-manifest");
    assert.equal(manifest.entries.some((entry) => entry.path === "team-config/team.yaml"), true);
    assert.equal(manifest.entries.some((entry) => entry.path.startsWith("/")), false);
    assert.equal(JSON.stringify(manifest).includes(STATE_ROOT), false);

    const target = newTempDir("teams-backup-restore-");
    const configTarget = newTempDir("teams-backup-config-restore-");
    const restored = backup.restoreBackup({
      archivePath: result.archive_path,
      targetStateRoot: target,
      restoreConfig: true,
      targetConfigRoot: configTarget,
    });
    assert.equal(restored.restored_files + restored.restored_config_files, result.file_count);
    assert.equal(restored.restored_sqlite.length, 1);
    assert.equal(restored.restored_sqlite[0].integrity, "ok");
    assert.equal(restored.restored_sqlite[0].path, `team/${TEAM_ID}/runtime.db`);

    // Plaintext workspace file is restored byte-for-byte.
    assert.equal(
      readFileSync(
        join(target, "team", TEAM_ID, "member", "backup-member", "workspace", "notes.txt"),
        "utf8",
      ),
      "workspace-plaintext-marker",
    );
    // Restored SQLite snapshot is valid and contains the WAL-visible KV row
    // (value remains field-encrypted).
    const db = new DatabaseSync(join(target, "team", TEAM_ID, "runtime.db"));
    try {
      const row = db
        .prepare("SELECT value FROM kv WHERE key = ?")
        .get("backup-kv-key") as { value: string } | undefined;
      assert.ok(row);
      assert.equal(row.value.includes("backup-secret-value"), false);
    } finally {
      db.close();
    }
    // Committed team config restored to the separate config target.
    assert.equal(
      readFileSync(join(configTarget, "team.yaml"), "utf8"),
      "id: backup-team\nname: Backup Team\n",
    );
    assert.equal(
      readFileSync(join(configTarget, "member", "alice", "member.yaml"), "utf8"),
      "id: alice\nname: Alice\n",
    );
  });

  it("rejects tampered archives, wrong keys, and non-empty targets without force", () => {
    const archivePath = primaryBackup.archive_path;

    // Tampered archive fails authenticated decryption.
    const tampered = join(newTempDir("teams-backup-tamper-"), "tampered.tmbak");
    const raw = Buffer.from(readFileSync(archivePath));
    raw[raw.length - 1] = (raw[raw.length - 1] ?? 0) ^ 0xff;
    writeFileSync(tampered, raw);
    assert.throws(() => backup.verifyBackup(tampered), /Cannot decrypt backup archive|tampered/);

    // Wrong master key fails closed.
    process.env.TEAMS_SECRETS_KEY = randomBytes(32).toString("base64");
    try {
      assert.throws(() => backup.verifyBackup(archivePath), /Cannot decrypt backup archive/);
    } finally {
      process.env.TEAMS_SECRETS_KEY = TEST_KEY;
    }

    // Non-empty target requires force.
    const nonEmptyTarget = newTempDir("teams-backup-nonempty-");
    writeFileSync(join(nonEmptyTarget, "existing.txt"), "keep", "utf8");
    assert.throws(
      () =>
        backup.restoreBackup({
          archivePath,
          targetStateRoot: nonEmptyTarget,
        }),
      /non-empty state root/,
    );
    const restored = backup.restoreBackup({
      archivePath,
      targetStateRoot: nonEmptyTarget,
      force: true,
    });
    assert.equal(restored.restored_files > 0, true);
    assert.equal(existsSync(join(nonEmptyTarget, "existing.txt")), true);
    assert.equal(existsSync(join(nonEmptyTarget, "team", TEAM_ID, "runtime.db")), true);

    // Config restore requires a config target.
    assert.throws(
      () =>
        backup.restoreBackup({
          archivePath,
          targetStateRoot: newTempDir("teams-backup-config-required-"),
          restoreConfig: true,
        }),
      /targetConfigRoot is required/,
    );
  });

  it("backups and restores one team into a live multi-team instance without clobbering others", () => {
    const configRoot = newTempDir("teams-backup-team-config-");
    const outputDir = join(STATE_ROOT, "team-backups");
    const otherTeam = newTeam("backup-other");

    for (const [teamId, name] of [
      [TEAM_ID, "Backup Team"],
      [otherTeam, "Other Team"],
    ] as const) {
      mkdirSync(join(configRoot, teamId), { recursive: true });
      writeFileSync(
        join(configRoot, teamId, "team.yaml"),
        `id: ${teamId}\nname: ${name}\nschema_version: 1\n`,
        "utf8",
      );
    }
    mkdirSync(join(configRoot, TEAM_ID, "policies"), { recursive: true });
    writeFileSync(
      join(configRoot, TEAM_ID, "policies", "governance.yaml"),
      "version: 1\npolicy:\n  require_approval_for_app_writes: true\n",
      "utf8",
    );

    const otherRuntimeDir = join(STATE_ROOT, "team", otherTeam);
    mkdirSync(otherRuntimeDir, { recursive: true });
    writeFileSync(join(otherRuntimeDir, "other-state.txt"), "other-team-runtime", "utf8");

    const result = backup.createBackup({
      outputDir,
      configRoot,
      teamId: TEAM_ID,
      keep: 0,
    });
    assert.equal(result.scope, "team");
    assert.equal(result.team_id, TEAM_ID);
    assert.deepEqual(result.sqlite_snapshots, [`team/${TEAM_ID}/runtime.db`]);

    const manifest = backup.readBackupManifest(result.archive_path);
    assert.equal(manifest.scope, "team");
    assert.equal(manifest.team_id, TEAM_ID);
    assert.equal(
      manifest.entries.every(
        (entry) =>
          entry.path.startsWith(`team/${TEAM_ID}/`) ||
          entry.path.startsWith(`data-protection/teams/${TEAM_ID}/`) ||
          entry.path.startsWith(`team-config/${TEAM_ID}/`),
      ),
      true,
    );
    assert.equal(
      manifest.entries.some((entry) => entry.path.includes(otherTeam)),
      false,
      "team-scoped backup must not include other teams",
    );

    const verified = backup.verifyBackup(result.archive_path);
    assert.equal(verified.scope, "team");
    assert.equal(verified.team_id, TEAM_ID);

    // Restore into a live instance that already runs another team.
    const liveState = newTempDir("teams-backup-live-state-");
    const liveConfig = newTempDir("teams-backup-live-config-");
    mkdirSync(join(liveState, "team", otherTeam), { recursive: true });
    writeFileSync(
      join(liveState, "team", otherTeam, "existing.txt"),
      "other-team-state",
      "utf8",
    );
    mkdirSync(join(liveConfig, otherTeam), { recursive: true });
    writeFileSync(
      join(liveConfig, otherTeam, "team.yaml"),
      `id: ${otherTeam}\nname: Other Team\n`,
      "utf8",
    );

    const restored = backup.restoreBackup({
      archivePath: result.archive_path,
      targetStateRoot: liveState,
      restoreConfig: true,
      targetConfigRoot: liveConfig,
      teamId: TEAM_ID,
    });
    assert.equal(restored.scope, "team");
    assert.equal(restored.team_id, TEAM_ID);
    assert.equal(
      readFileSync(
        join(liveState, "team", TEAM_ID, "member", "backup-member", "workspace", "notes.txt"),
        "utf8",
      ),
      "workspace-plaintext-marker",
    );
    assert.equal(
      readFileSync(join(liveState, "team", otherTeam, "existing.txt"), "utf8"),
      "other-team-state",
      "live state for other teams is preserved",
    );
    assert.equal(
      readFileSync(join(liveConfig, TEAM_ID, "team.yaml"), "utf8"),
      `id: ${TEAM_ID}\nname: Backup Team\nschema_version: 1\n`,
    );
    assert.equal(
      readFileSync(join(liveConfig, TEAM_ID, "policies", "governance.yaml"), "utf8"),
      "version: 1\npolicy:\n  require_approval_for_app_writes: true\n",
    );
    assert.equal(
      readFileSync(join(liveConfig, otherTeam, "team.yaml"), "utf8"),
      `id: ${otherTeam}\nname: Other Team\n`,
      "live config for other teams is preserved",
    );

    // Restoring the same team without force is refused (its target dir is now non-empty).
    assert.throws(
      () =>
        backup.restoreBackup({
          archivePath: result.archive_path,
          targetStateRoot: liveState,
          restoreConfig: true,
          targetConfigRoot: liveConfig,
          teamId: TEAM_ID,
        }),
      /Refusing to restore team/,
    );

    // Force replaces the target team while still leaving other teams untouched.
    writeFileSync(join(liveConfig, TEAM_ID, "stale.yaml"), "stale\n", "utf8");
    writeFileSync(join(liveState, "team", TEAM_ID, "stale-state.txt"), "stale\n", "utf8");
    const forced = backup.restoreBackup({
      archivePath: result.archive_path,
      targetStateRoot: liveState,
      restoreConfig: true,
      targetConfigRoot: liveConfig,
      teamId: TEAM_ID,
      force: true,
    });
    assert.equal(forced.scope, "team");
    assert.equal(existsSync(join(liveConfig, TEAM_ID, "stale.yaml")), false);
    assert.equal(existsSync(join(liveState, "team", TEAM_ID, "stale-state.txt")), false);
    assert.equal(
      readFileSync(join(liveState, "team", otherTeam, "existing.txt"), "utf8"),
      "other-team-state",
    );
    assert.equal(
      readFileSync(join(liveConfig, otherTeam, "team.yaml"), "utf8"),
      `id: ${otherTeam}\nname: Other Team\n`,
    );

    // Mismatched team assertion fails closed.
    assert.throws(
      () =>
        backup.restoreBackup({
          archivePath: result.archive_path,
          targetStateRoot: newTempDir("teams-backup-team-mismatch-"),
          teamId: otherTeam,
        }),
      /Archive is for team/,
    );
  });

  it("prunes old backups, excludes its own output directory, and skips symlinks", () => {
    const nestedOut = join(STATE_ROOT, "nested-backups");
    const base = Date.UTC(2026, 0, 1, 0, 0, 0);
    for (let i = 0; i < 3; i += 1) {
      backup.createBackup({
        outputDir: nestedOut,
        configRoot: null,
        label: `run-${i}`,
        keep: 2,
        now: base + i * 60_000,
      });
    }
    let listed = backup.listBackups(nestedOut);
    assert.equal(listed.length, 2);
    assert.equal(listed[0]?.label, "run-2");
    assert.equal(listed[1]?.label, "run-1");
    const prunedArchive = join(nestedOut, "teams-backup-20260101T000000Z-run-0.tmbak");
    assert.equal(existsSync(prunedArchive), false);
    assert.equal(existsSync(`${prunedArchive}.sha256`), false);
    assert.equal(listed[0]?.sha256?.length ?? 0, 64);

    // Add a symlink in the state root; it is skipped with a warning and never archived.
    const linkPath = join(STATE_ROOT, "unsafe-link.txt");
    let symlinkCreated = false;
    try {
      symlinkSync("/etc/hosts", linkPath);
      symlinkCreated = true;
    } catch {
      // Symlink creation may be restricted; test still passes without it.
    }
    const afterSymlink = backup.createBackup({
      outputDir: nestedOut,
      configRoot: null,
      label: "run-3",
      keep: 2,
      now: base + 4 * 60_000,
    });
    try {
      if (symlinkCreated) rmSync(linkPath, { force: true });
    } catch {
      // Best-effort cleanup.
    }
    const manifest = backup.readBackupManifest(afterSymlink.archive_path);
    assert.equal(
      manifest.entries.some((entry) => entry.path.startsWith("nested-backups/")),
      false,
    );
    assert.equal(
      manifest.entries.some((entry) => entry.path === "unsafe-link.txt"),
      false,
    );
    if (symlinkCreated) {
      assert.equal(
        manifest.warnings.some((warning) => warning.includes("Skipped symlink")),
        true,
      );
    }
    listed = backup.listBackups(nestedOut);
    assert.equal(listed.length, 2);
    assert.equal(backup.resolveLatestBackup(nestedOut), afterSymlink.archive_path);
  });

  it("runs a restore drill against a temporary target and validates SQLite", () => {
    const drill = backup.runRestoreDrill({ archivePath: primaryBackup.archive_path });
    assert.equal(drill.ok, true);
    assert.equal(drill.archive_path, primaryBackup.archive_path);
    assert.equal(drill.file_count > 0, true);
    assert.equal(drill.restored_sqlite.length, 1);
    assert.equal(drill.restored_sqlite[0]?.integrity, "ok");
    assert.equal(drill.duration_ms >= 0, true);
  });

  it("validates safe archive entry names", () => {
    assert.equal(
      backup.assertSafeBackupEntryName("team/1/runtime.db"),
      "team/1/runtime.db",
    );
    for (const bad of ["/abs/path", "../escape", "a/../b", "a//b", "a\\b", "", "."]) {
      assert.throws(() => backup.assertSafeBackupEntryName(bad), /Invalid backup entry/);
    }
  });
});

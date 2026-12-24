import {
  chmodSync,
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  dataKeyFingerprint,
  dataKeyIdForMaster,
  decryptDataBuffer,
  decryptField,
  encryptDataBuffer,
  encryptField,
  isEncryptedDataBuffer,
  isEncryptedField,
} from "./data-crypto.js";
import { createBackup } from "./backup.js";
import { stateRoot as defaultStateRoot } from "./paths.js";
import {
  decryptSecretValuesWithKey,
  encryptSecretValuesWithKey,
  isEncryptedSecretEnvelope,
  resolveSecretsKey,
  secretsKeyId,
} from "./secrets-store.js";

/**
 * Master-key rotation for encrypted state.
 *
 * Re-encrypts every app-managed encrypted unit under the state root with a new
 * master key: binary `TMDATA01` files, secrets JSON envelopes, encrypted
 * NDJSON/field lines, and encrypted TEXT columns in SQLite runtime databases.
 * Plaintext (e.g., workspace scratchpads and harness session files) is left
 * untouched. Existing `.tmbak` backup archives are skipped because their tar
 * payload contains old-key envelopes; take a fresh backup after rotation and
 * retire old backups under the key-custody procedure.
 *
 * The operation is preflighted before writing (every encrypted unit must be
 * decryptable with the old key or already rotated), takes a pre-rotation backup
 * unless disabled, writes each unit atomically, and is resumable after an
 * interruption. Stop the UI server before rotating.
 */

const SQLITE_MAGIC = "SQLite format 3\u0000";

export type KeyRotationOptions = {
  newKey: Buffer;
  stateRoot?: string;
  dryRun?: boolean;
  skipBackup?: boolean;
  backupDir?: string;
};

export type KeyRotationResult = {
  old_key_id: string;
  new_key_id: string;
  old_data_fingerprint: string;
  new_data_fingerprint: string;
  dry_run: boolean;
  files_scanned: number;
  files_reencrypted: number;
  files_already_rotated: number;
  files_plaintext_skipped: number;
  sqlite_files: number;
  sqlite_rows_reencrypted: number;
  secret_envelopes: number;
  field_lines: number;
  skipped_backups: number;
  warnings: string[];
  backup_archive: string | null;
  verified: boolean;
};

type RotateStats = {
  filesScanned: number;
  filesReencrypted: number;
  filesAlreadyRotated: number;
  filesPlaintextSkipped: number;
  sqliteFiles: number;
  sqliteRowsReencrypted: number;
  secretEnvelopes: number;
  fieldLines: number;
  skippedBackups: number;
  warnings: string[];
};

type KeyContext = {
  oldMaster: Buffer;
  newMaster: Buffer;
  oldDataKeyId: string;
  newDataKeyId: string;
  oldSecretKeyId: string;
  newSecretKeyId: string;
};

function emptyStats(): RotateStats {
  return {
    filesScanned: 0,
    filesReencrypted: 0,
    filesAlreadyRotated: 0,
    filesPlaintextSkipped: 0,
    sqliteFiles: 0,
    sqliteRowsReencrypted: 0,
    secretEnvelopes: 0,
    fieldLines: 0,
    skippedBackups: 0,
    warnings: [],
  };
}

function isBackupArtifact(name: string): boolean {
  return name.endsWith(".tmbak") || name.endsWith(".tmbak.sha256");
}

function walkFiles(root: string, stats: RotateStats): string[] {
  const files: string[] = [];
  const visit = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      stats.warnings.push(
        `Could not read directory ${dir}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        visit(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (isBackupArtifact(entry.name)) {
        stats.skippedBackups += 1;
        continue;
      }
      files.push(full);
    }
  };
  visit(root);
  return files.sort();
}

function writeAtomic(path: string, data: Buffer, mode: number): void {
  const dir = dirname(path);
  const tmp = join(dir, `.${randomBytes(8).toString("hex")}.rotate.tmp`);
  try {
    writeFileSync(tmp, data, { mode });
    chmodSync(tmp, mode);
    renameSync(tmp, path);
    chmodSync(path, mode);
  } catch (err) {
    try {
      if (existsSync(tmp)) rmSync(tmp, { force: true });
    } catch {
      // Ignore cleanup failure.
    }
    throw err;
  }
}

function rotateFieldValue(
  value: string,
  ctx: KeyContext,
  path: string,
): { changed: boolean; value: string } {
  if (!isEncryptedField(value)) return { changed: false, value };
  const keyId = value.split(":")[2] ?? "";
  if (keyId === ctx.newDataKeyId) return { changed: false, value };
  if (keyId !== ctx.oldDataKeyId) {
    throw new Error(
      `Cannot rotate ${path}: encrypted field uses unknown key id ${keyId || "(missing)"}.`,
    );
  }
  const plain = decryptField(value, ctx.oldMaster);
  return { changed: true, value: encryptField(plain, ctx.newMaster) };
}

function verifyFieldValue(value: string, ctx: KeyContext, path: string): void {
  if (!isEncryptedField(value)) return;
  if ((value.split(":")[2] ?? "") !== ctx.newDataKeyId) {
    throw new Error(`Verification failed for ${path}: field is not encrypted with the new key.`);
  }
  decryptField(value, ctx.newMaster);
}

function rotateSecretEnvelopeText(
  text: string,
  ctx: KeyContext,
  path: string,
  stats: RotateStats,
): { changed: boolean; text: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { changed: false, text };
  }
  if (!isEncryptedSecretEnvelope(parsed)) return { changed: false, text };
  if (parsed.key_id === ctx.newSecretKeyId) {
    decryptSecretValuesWithKey(parsed, ctx.newMaster, path);
    stats.secretEnvelopes += 1;
    return { changed: false, text };
  }
  if (parsed.key_id !== ctx.oldSecretKeyId) {
    throw new Error(
      `Cannot rotate ${path}: secret envelope uses unknown key_id ${parsed.key_id}.`,
    );
  }
  const value = decryptSecretValuesWithKey(parsed, ctx.oldMaster, path);
  const nextEnvelope = encryptSecretValuesWithKey(value, ctx.newMaster);
  stats.secretEnvelopes += 1;
  return { changed: true, text: `${JSON.stringify(nextEnvelope, null, 2)}\n` };
}

function rotateFieldTextFile(
  text: string,
  ctx: KeyContext,
  path: string,
  stats: RotateStats,
): { changed: boolean; text: string } {
  const lines = text.split("\n");
  let changed = false;
  const next = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || !isEncryptedField(trimmed)) return line;
    const result = rotateFieldValue(trimmed, ctx, path);
    if (result.changed) {
      changed = true;
      stats.fieldLines += 1;
    }
    return line.replace(trimmed, result.value);
  });
  return { changed, text: changed ? next.join("\n") : text };
}

function verifyFieldTextFile(text: string, ctx: KeyContext, path: string): void {
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || !isEncryptedField(trimmed)) continue;
    verifyFieldValue(trimmed, ctx, path);
  }
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

type SqliteRewrite = {
  rowsChanged: number;
  pendingUpdates: Array<{ table: string; column: string; rowid: number; value: string }>;
};

function processSqlite(
  dbPath: string,
  ctx: KeyContext,
  stats: RotateStats,
  writeChanges: boolean,
  verifyOnly: boolean,
): SqliteRewrite {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    const tables = db
      .prepare(
        "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      )
      .all() as Array<{ name: string; sql?: string | null }>;
    const result: SqliteRewrite = { rowsChanged: 0, pendingUpdates: [] };
    for (const table of tables) {
      const tableName = String(table.name);
      const createSql = String(table.sql ?? "");
      if (/without\s+rowid/i.test(createSql)) {
        stats.warnings.push(`Skipped WITHOUT ROWID table ${tableName} in ${dbPath}.`);
        continue;
      }
      const cols = db.prepare(`PRAGMA table_info(${quoteIdent(tableName)})`).all() as Array<{
        name: string;
      }>;
      const columnNames = cols.map((c) => String(c.name));
      let rows: Array<Record<string, unknown>>;
      try {
        rows = db.prepare(`SELECT rowid AS __rowid, * FROM ${quoteIdent(tableName)}`).all() as Array<
          Record<string, unknown>
        >;
      } catch (err) {
        stats.warnings.push(
          `Skipped table ${tableName} in ${dbPath}: ${err instanceof Error ? err.message : String(err)}`,
        );
        continue;
      }
      for (const row of rows) {
        const rowid = Number(row.__rowid);
        for (const column of columnNames) {
          const value = row[column];
          if (typeof value !== "string" || !isEncryptedField(value)) continue;
          if (verifyOnly) {
            verifyFieldValue(value, ctx, `${dbPath}#${tableName}.${column}`);
            continue;
          }
          const rotated = rotateFieldValue(value, ctx, `${dbPath}#${tableName}.${column}`);
          if (rotated.changed) {
            result.rowsChanged += 1;
            result.pendingUpdates.push({
              table: tableName,
              column,
              rowid,
              value: rotated.value,
            });
          }
        }
      }
    }
    if (writeChanges && result.pendingUpdates.length > 0) {
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const update of result.pendingUpdates) {
          db.prepare(
            `UPDATE ${quoteIdent(update.table)} SET ${quoteIdent(update.column)} = ? WHERE rowid = ?`,
          ).run(update.value, update.rowid);
        }
        db.exec("COMMIT");
      } catch (err) {
        try {
          db.exec("ROLLBACK");
        } catch {
          // Ignore rollback failure.
        }
        throw err;
      }
    }
    return result;
  } finally {
    db.close();
  }
}

function looksLikeSqlite(raw: Buffer): boolean {
  if (raw.length < 16) return false;
  return raw.subarray(0, 16).toString("utf8") === SQLITE_MAGIC;
}

function rotateBuffer(
  path: string,
  raw: Buffer,
  ctx: KeyContext,
  stats: RotateStats,
  dryRun: boolean,
): { changed: boolean; data: Buffer } {
  if (isEncryptedDataBuffer(raw)) {
    let plain: Buffer | null = null;
    try {
      plain = decryptDataBuffer(raw, ctx.oldMaster);
    } catch {
      try {
        decryptDataBuffer(raw, ctx.newMaster);
        stats.filesAlreadyRotated += 1;
        return { changed: false, data: raw };
      } catch {
        throw new Error(`Cannot rotate ${path}: file cannot be decrypted with the old or new key.`);
      }
    }
    stats.filesReencrypted += 1;
    if (dryRun) return { changed: true, data: raw };
    return { changed: true, data: encryptDataBuffer(plain, ctx.newMaster) };
  }

  if (looksLikeSqlite(raw)) {
    stats.sqliteFiles += 1;
    const result = processSqlite(path, ctx, stats, !dryRun, false);
    stats.sqliteRowsReencrypted += result.rowsChanged;
    if (result.rowsChanged > 0) stats.filesReencrypted += 1;
    // SQLite rows are rewritten transactionally in place; never overwrite the
    // database file with the stale pre-rotation buffer.
    return { changed: false, data: raw };
  }

  // Only attempt text handling when the buffer has no NUL bytes.
  if (raw.includes(0)) {
    stats.filesPlaintextSkipped += 1;
    return { changed: false, data: raw };
  }
  const text = raw.toString("utf8");
  const trimmed = text.trimStart();
  if (trimmed.startsWith("{")) {
    const result = rotateSecretEnvelopeText(text, ctx, path, stats);
    if (result.changed) stats.filesReencrypted += 1;
    return {
      changed: result.changed,
      data: result.changed ? Buffer.from(result.text, "utf8") : raw,
    };
  }
  if (trimmed.startsWith("teams-data:v1:")) {
    const result = rotateFieldTextFile(text, ctx, path, stats);
    if (result.changed) stats.filesReencrypted += 1;
    return {
      changed: result.changed,
      data: result.changed ? Buffer.from(result.text, "utf8") : raw,
    };
  }
  stats.filesPlaintextSkipped += 1;
  return { changed: false, data: raw };
}

function verifyFileWithNewKey(path: string, raw: Buffer, ctx: KeyContext, stats: RotateStats): void {
  if (isEncryptedDataBuffer(raw)) {
    decryptDataBuffer(raw, ctx.newMaster);
    return;
  }
  if (looksLikeSqlite(raw)) {
    processSqlite(path, ctx, stats, false, true);
    return;
  }
  if (raw.includes(0)) return;
  const text = raw.toString("utf8");
  const trimmed = text.trimStart();
  if (trimmed.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return;
    }
    if (isEncryptedSecretEnvelope(parsed)) {
      if (parsed.key_id !== ctx.newSecretKeyId) {
        throw new Error(`Verification failed for ${path}: secret envelope still uses old key.`);
      }
      decryptSecretValuesWithKey(parsed, ctx.newMaster, path);
    }
    return;
  }
  if (trimmed.startsWith("teams-data:v1:")) {
    verifyFieldTextFile(text, ctx, path);
  }
}

export function rotateStateKeys(options: KeyRotationOptions): KeyRotationResult {
  const root = resolve(options.stateRoot ?? defaultStateRoot);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new Error(`State root does not exist or is not a directory: ${root}`);
  }
  if (!Buffer.isBuffer(options.newKey) || options.newKey.length !== 32) {
    throw new Error("New master key must be a 32-byte Buffer.");
  }
  const oldMaster = resolveSecretsKey();
  const newMaster = options.newKey;
  if (oldMaster.equals(newMaster)) {
    throw new Error("New master key must differ from the currently configured key.");
  }
  const ctx: KeyContext = {
    oldMaster,
    newMaster,
    oldDataKeyId: dataKeyIdForMaster(oldMaster),
    newDataKeyId: dataKeyIdForMaster(newMaster),
    oldSecretKeyId: secretsKeyId(oldMaster),
    newSecretKeyId: secretsKeyId(newMaster),
  };
  const dryRun = Boolean(options.dryRun);
  const stats = emptyStats();
  const files = walkFiles(root, stats);
  stats.filesScanned = files.length;

  let backupArchive: string | null = null;
  if (!dryRun && !options.skipBackup) {
    const outputDir = options.backupDir
      ? resolve(options.backupDir)
      : join(root, "backups");
    const backup = createBackup({
      outputDir,
      stateRoot: root,
      configRoot: null,
      label: "pre-key-rotation",
      keep: 0,
    });
    backupArchive = backup.archive_path;
  }

  const pendingWrites: Array<{
    path: string;
    data: Buffer;
    mode: number;
    atime: Date;
    mtime: Date;
  }> = [];
  for (const path of files) {
    let st;
    let raw;
    try {
      st = statSync(path);
      raw = readFileSync(path);
    } catch (err) {
      stats.warnings.push(
        `Could not read ${path}: ${err instanceof Error ? err.message : String(err)}`,
      );
      continue;
    }
    const rotated = rotateBuffer(path, raw, ctx, stats, dryRun);
    if (rotated.changed && !dryRun) {
      pendingWrites.push({
        path,
        data: rotated.data,
        mode: st.mode & 0o777,
        atime: st.atime,
        mtime: st.mtime,
      });
    }
  }

  if (!dryRun) {
    for (const write of pendingWrites) {
      writeAtomic(write.path, write.data, write.mode);
      try {
        utimesSync(write.path, write.atime, write.mtime);
      } catch {
        // Best-effort timestamp preservation.
      }
    }
  }

  let verified = false;
  if (!dryRun) {
    const verifyStats = emptyStats();
    const verifyFiles = walkFiles(root, verifyStats);
    for (const path of verifyFiles) {
      let raw: Buffer;
      try {
        raw = readFileSync(path);
      } catch (err) {
        throw new Error(
          `Verification failed reading ${path}: ${err instanceof Error ? err.message : String(err)}` +
            (backupArchive ? ` Pre-rotation backup: ${backupArchive}` : ""),
        );
      }
      try {
        verifyFileWithNewKey(path, raw, ctx, verifyStats);
      } catch (err) {
        throw new Error(
          `Key rotation verification failed for ${path}: ${err instanceof Error ? err.message : String(err)}` +
            (backupArchive ? ` Pre-rotation backup: ${backupArchive}` : ""),
        );
      }
    }
    verified = true;
  }

  return {
    old_key_id: ctx.oldSecretKeyId,
    new_key_id: ctx.newSecretKeyId,
    old_data_fingerprint: dataKeyFingerprint(oldMaster),
    new_data_fingerprint: dataKeyFingerprint(newMaster),
    dry_run: dryRun,
    files_scanned: stats.filesScanned,
    files_reencrypted: stats.filesReencrypted,
    files_already_rotated: stats.filesAlreadyRotated,
    files_plaintext_skipped: stats.filesPlaintextSkipped,
    sqlite_files: stats.sqliteFiles,
    sqlite_rows_reencrypted: stats.sqliteRowsReencrypted,
    secret_envelopes: stats.secretEnvelopes,
    field_lines: stats.fieldLines,
    skipped_backups: stats.skippedBackups,
    warnings: stats.warnings,
    backup_archive: backupArchive,
    verified,
  };
}

import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  dataKeyFingerprint,
  decryptDataBuffer,
  encryptDataBuffer,
  isEncryptedDataBuffer,
} from "./data-crypto.js";
import {
  stateRoot as defaultStateRoot,
  teamIdPattern,
  teamRoot as defaultConfigRoot,
} from "./paths.js";
import { resolveEffectiveBackupDirectory } from "./platform-settings.js";

/**
 * Encrypted backup, verification, restore, and restore-drill tooling for the
 * Teams state root and mounted team configuration (`TEAMS_TEAM_ROOT`).
 *
 * Archive layout:
 * - Encrypted file: AES-256-GCM `TMDATA01` envelope (from `data-crypto.ts`,
 *   key derived from `TEAMS_SECRETS_KEY` with a domain-separated key).
 * - Plaintext inside the envelope: POSIX ustar archive containing
 *   `manifest.json` plus every regular file in the state root (SQLite databases
 *   are replaced by consistent `VACUUM INTO` snapshots) and an optional
 *   `team-config/` snapshot of the mounted team configuration.
 *
 * The archive is written atomically with mode 0600. Symlinks are skipped and
 * recorded in manifest warnings; archive entry names are validated on both
 * create and restore to prevent path traversal.
 */

const BLOCK_SIZE = 512;
const ARCHIVE_PREFIX = "teams-backup-";
const ARCHIVE_EXT = ".tmbak";
const DEFAULT_KEEP = 14;
const MAX_ENTRIES = 200_000;
const MAX_UNCOMPRESSED_BYTES = 1024 * 1024 * 1024;
const SQLITE_HEADER = "SQLite format 3\u0000";
const CONFIG_PREFIX = "team-config/";
const MANIFEST_NAME = "manifest.json";
/** Per-team runtime subtrees captured in a team-scoped backup. */
const TEAM_STATE_PREFIXES = (teamId: string) => [
  `team/${teamId}/`,
  `data-protection/teams/${teamId}/`,
];

export type BackupManifestEntry = {
  path: string;
  size: number;
  sha256: string;
  mode: number;
};

export type BackupScope = "instance" | "team";

export type BackupManifest = {
  format: "teams-app/backup-manifest";
  version: 1;
  scope: BackupScope;
  /** Set when `scope` is `"team"`. */
  team_id: string | null;
  created_at: string;
  label: string | null;
  key_fingerprint: string;
  config_included: boolean;
  sqlite_snapshots: string[];
  warnings: string[];
  entries: BackupManifestEntry[];
};

export type CreateBackupOptions = {
  outputDir?: string;
  stateRoot?: string;
  configRoot?: string | null;
  /** Back up one team only (its runtime state + team config). */
  teamId?: string;
  label?: string;
  keep?: number;
  now?: number;
};

export type CreateBackupResult = {
  archive_path: string;
  checksum_path: string;
  sha256: string;
  size_bytes: number;
  created_at: string;
  scope: BackupScope;
  team_id: string | null;
  file_count: number;
  sqlite_snapshots: string[];
  config_included: boolean;
  warnings: string[];
  pruned: string[];
  key_fingerprint: string;
  output_dir: string;
};

export type VerifyBackupResult = {
  archive_path: string;
  archive_sha256: string;
  size_bytes: number;
  created_at: string;
  scope: BackupScope;
  team_id: string | null;
  label: string | null;
  file_count: number;
  total_bytes: number;
  sqlite_snapshots: string[];
  config_included: boolean;
  warnings: string[];
  key_fingerprint: string;
};

export type BackupListEntry = {
  file_name: string;
  path: string;
  size_bytes: number;
  modified_at: string;
  sha256: string | null;
  label: string | null;
};

export type RestoreBackupOptions = {
  archivePath: string;
  targetStateRoot: string;
  restoreConfig?: boolean;
  targetConfigRoot?: string;
  force?: boolean;
  /** Optional assertion for team-scoped archives (must match the manifest). */
  teamId?: string;
};

export type RestoreBackupResult = {
  archive_path: string;
  target_state_root: string;
  target_config_root: string | null;
  scope: BackupScope;
  team_id: string | null;
  created_at: string;
  restored_files: number;
  restored_config_files: number;
  restored_bytes: number;
  restored_sqlite: Array<{ path: string; integrity: string }>;
  warnings: string[];
};

export type RestoreDrillResult = {
  ok: true;
  archive_path: string;
  created_at: string;
  duration_ms: number;
  file_count: number;
  restored_sqlite: Array<{ path: string; integrity: string }>;
};

function sha256(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function backupDirDefault(stateRoot: string): string {
  return resolveEffectiveBackupDirectory({ stateRootDir: stateRoot });
}

function toPosixPath(path: string): string {
  return path.split(sep).join("/");
}

/** Reject absolute paths, traversal, empty segments, backslashes, and NUL. */
export function assertSafeBackupEntryName(name: string): string {
  const normalized = String(name ?? "");
  if (
    !normalized ||
    normalized.startsWith("/") ||
    normalized.includes("\\") ||
    normalized.includes("\0") ||
    normalized.split("/").some((part) => part === "" || part === "." || part === "..")
  ) {
    throw new Error(`Invalid backup entry "${name}".`);
  }
  return normalized;
}

function tarOctal(value: number, digits: number): string {
  if (!Number.isInteger(value) || value < 0) throw new Error(`Invalid tar value ${value}.`);
  const octal = value.toString(8);
  if (octal.length > digits) throw new Error(`Value ${value} exceeds tar field size.`);
  return `${octal.padStart(digits, "0")}\0`;
}

function splitTarName(name: string): { name: string; prefix: string } {
  if (Buffer.byteLength(name) <= 100) return { name, prefix: "" };
  // Split at a slash so prefix <= 155 bytes and name <= 100 bytes.
  const parts = name.split("/");
  for (let i = parts.length - 1; i >= 1; i -= 1) {
    const prefix = parts.slice(0, i).join("/");
    const rest = parts.slice(i).join("/");
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(rest) <= 100) {
      return { name: rest, prefix };
    }
  }
  throw new Error(`Backup entry path is too long: ${name}`);
}

function makeTarHeader(entry: BackupManifestEntry, mtimeSeconds: number): Buffer {
  const header = Buffer.alloc(BLOCK_SIZE, 0);
  const safeName = assertSafeBackupEntryName(entry.path);
  const { name, prefix } = splitTarName(safeName);
  if (entry.size > 0o77777777777) throw new Error(`File too large for tar: ${entry.path}`);
  header.write(name, 0, 100, "utf8");
  header.write(tarOctal(entry.mode & 0o777, 7), 100, 8, "ascii");
  header.write(tarOctal(0, 7), 108, 8, "ascii");
  header.write(tarOctal(0, 7), 116, 8, "ascii");
  header.write(tarOctal(entry.size, 11), 124, 12, "ascii");
  header.write(tarOctal(Math.max(0, Math.floor(mtimeSeconds)), 11), 136, 12, "ascii");
  // Checksum field is filled with spaces while computing the unsigned sum.
  header.fill(0x20, 148, 156);
  header.write("0", 156, 1, "ascii"); // regular file
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  header.write(prefix, 345, 155, "utf8");
  let sum = 0;
  for (let i = 0; i < BLOCK_SIZE; i += 1) sum += header[i] ?? 0;
  header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
  return header;
}

function createTar(files: Array<{ manifest: BackupManifestEntry; data: Buffer; mtimeSeconds: number }>): Buffer {
  const chunks: Buffer[] = [];
  let total = 0;
  for (const file of files) {
    const header = makeTarHeader(file.manifest, file.mtimeSeconds);
    const padLength = (BLOCK_SIZE - (file.data.length % BLOCK_SIZE)) % BLOCK_SIZE;
    const dataBlock = padLength ? Buffer.concat([file.data, Buffer.alloc(padLength)]) : file.data;
    chunks.push(header, dataBlock);
    total += file.data.length;
    if (total > MAX_UNCOMPRESSED_BYTES) {
      throw new Error("Backup source exceeds the maximum supported size.");
    }
  }
  chunks.push(Buffer.alloc(BLOCK_SIZE * 2));
  return Buffer.concat(chunks);
}

function parseTarOctal(field: Buffer): number {
  const text = field.toString("ascii").replace(/\0.*$/s, "").trim();
  if (!text) return 0;
  if (!/^[0-7]+$/.test(text)) throw new Error("Invalid tar header.");
  const parsed = Number.parseInt(text, 8);
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error("Invalid tar header.");
  return parsed;
}

function readTar(buf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let offset = 0;
  let totalBytes = 0;
  while (offset + BLOCK_SIZE <= buf.length) {
    const header = buf.subarray(offset, offset + BLOCK_SIZE);
    let allZero = true;
    for (let i = 0; i < BLOCK_SIZE; i += 1) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const storedChecksum = parseTarOctal(header.subarray(148, 156));
    let sum = 0;
    for (let i = 0; i < BLOCK_SIZE; i += 1) {
      sum += i >= 148 && i < 156 ? 0x20 : (header[i] ?? 0);
    }
    if (storedChecksum !== sum) throw new Error("Corrupt backup archive: bad tar header checksum.");

    const typeFlag = header[156];
    if (typeFlag !== 0x30 && typeFlag !== 0) {
      throw new Error("Corrupt backup archive: unsupported tar entry type.");
    }
    const nameField = header.subarray(0, 100).toString("utf8").replace(/\0.*$/s, "");
    const prefixField = header.subarray(345, 500).toString("utf8").replace(/\0.*$/s, "");
    const rawName = prefixField ? `${prefixField}/${nameField}` : nameField;
    const name = assertSafeBackupEntryName(rawName);
    if (entries.has(name)) throw new Error(`Corrupt backup archive: duplicate entry "${name}".`);
    if (entries.size >= MAX_ENTRIES) throw new Error("Backup archive has too many entries.");

    const size = parseTarOctal(header.subarray(124, 136));
    const dataStart = offset + BLOCK_SIZE;
    const dataEnd = dataStart + size;
    if (dataEnd > buf.length) throw new Error("Corrupt backup archive: truncated entry.");
    totalBytes += size;
    if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
      throw new Error("Backup archive contents exceed the maximum supported size.");
    }
    entries.set(name, buf.subarray(dataStart, dataEnd));
    offset = dataStart + Math.ceil(size / BLOCK_SIZE) * BLOCK_SIZE;
  }
  if (entries.size === 0) throw new Error("Corrupt backup archive: no entries found.");
  return entries;
}

function isSqliteDatabasePath(path: string): boolean {
  const ext = extname(path).toLowerCase();
  return ext === ".db" || ext === ".sqlite" || ext === ".sqlite3";
}

function isSqliteDatabaseFile(path: string): boolean {
  if (!isSqliteDatabasePath(path)) return false;
  let fd: number | null = null;
  try {
    fd = openSync(path, "r");
    const header = Buffer.alloc(16);
    const bytes = readSync(fd, header, 0, 16, 0);
    return bytes === 16 && header.toString("utf8") === SQLITE_HEADER;
  } catch {
    return false;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

function walkFiles(root: string, opts: { skipDirs?: string[]; warnings: string[]; label: string }): string[] {
  const out: string[] = [];
  const skip = (opts.skipDirs ?? []).map((dir) => resolve(dir));
  const visit = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      opts.warnings.push(`Could not read directory in ${opts.label}: ${errorText(err)}`);
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      const resolved = resolve(full);
      if (skip.some((skipped) => resolved === skipped || resolved.startsWith(`${skipped}${sep}`))) {
        continue;
      }
      if (entry.isSymbolicLink()) {
        opts.warnings.push(`Skipped symlink in ${opts.label}: ${toPosixPath(relative(root, full))}`);
        continue;
      }
      if (entry.isDirectory()) {
        visit(full);
        continue;
      }
      if (!entry.isFile()) {
        opts.warnings.push(`Skipped non-regular file in ${opts.label}: ${toPosixPath(relative(root, full))}`);
        continue;
      }
      out.push(full);
    }
  };
  visit(root);
  return out.sort();
}

function snapshotSqlite(dbPath: string, destPath: string): void {
  const db = new DatabaseSync(dbPath);
  try {
    const escaped = destPath.replace(/'/g, "''");
    db.exec(`VACUUM INTO '${escaped}'`);
  } finally {
    db.close();
  }
}

function atomicWriteFile(path: string, data: Buffer, mode: number): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = join(
    dirname(path),
    `.${basename(path)}.tmp-${process.pid}-${randomBytes(6).toString("hex")}`,
  );
  try {
    writeFileSync(tmp, data, { mode });
    chmodSync(tmp, mode);
    renameSync(tmp, path);
  } catch (err) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // Best-effort cleanup.
    }
    throw err;
  }
}

function timestampForFile(nowMs: number): string {
  return new Date(nowMs).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function sanitizeLabel(label: string | undefined | null): string | null {
  if (!label) return null;
  const cleaned = String(label)
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return cleaned || null;
}

function uniqueArchivePath(outputDir: string, nowMs: number, label: string | null): string {
  const suffix = label ? `-${label}` : "";
  const base = `${ARCHIVE_PREFIX}${timestampForFile(nowMs)}${suffix}`;
  let candidate = join(outputDir, `${base}${ARCHIVE_EXT}`);
  let index = 1;
  while (existsSync(candidate)) {
    candidate = join(outputDir, `${base}-${index}${ARCHIVE_EXT}`);
    index += 1;
  }
  return candidate;
}

function readSidecarSha(path: string): string | null {
  const sidecar = `${path}.sha256`;
  if (!existsSync(sidecar)) return null;
  try {
    const raw = readFileSync(sidecar, "utf8").trim().split(/\s+/)[0] ?? "";
    return /^[a-f0-9]{64}$/.test(raw) ? raw : null;
  } catch {
    return null;
  }
}

function listBackupPaths(dir: string): string[] {
  if (!existsSync(dir)) return [];
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter(
      (name) => name.startsWith(ARCHIVE_PREFIX) && name.endsWith(ARCHIVE_EXT),
    );
  } catch {
    return [];
  }
  return names
    .map((name) => join(dir, name))
    .sort((a, b) => {
      let am = 0;
      let bm = 0;
      try {
        am = statSync(a).mtimeMs;
      } catch {
        // Missing while sorting.
      }
      try {
        bm = statSync(b).mtimeMs;
      } catch {
        // Missing while sorting.
      }
      if (am !== bm) return bm - am;
      return basename(b).localeCompare(basename(a));
    });
}

/** Delete oldest backups beyond `keep`. `keep <= 0` disables pruning. */
export function pruneBackups(backupDir: string, keep: number = DEFAULT_KEEP): string[] {
  if (!Number.isFinite(keep) || keep <= 0) return [];
  const files = listBackupPaths(backupDir);
  const removed: string[] = [];
  for (const archive of files.slice(Math.floor(keep))) {
    try {
      rmSync(archive, { force: true });
      rmSync(`${archive}.sha256`, { force: true });
      removed.push(basename(archive));
    } catch {
      // Best-effort; keep remaining files.
    }
  }
  return removed;
}

export function listBackups(backupDir?: string): BackupListEntry[] {
  const dir = backupDir || backupDirDefault(defaultStateRoot);
  return listBackupPaths(dir).map((path) => {
    const fileName = basename(path);
    let sizeBytes = 0;
    let modifiedAt = new Date(0).toISOString();
    try {
      const st = statSync(path);
      sizeBytes = st.size;
      modifiedAt = st.mtime.toISOString();
    } catch {
      // Unreadable entry still listed.
    }
    const stem = fileName.slice(ARCHIVE_PREFIX.length, -ARCHIVE_EXT.length);
    const labelPart = stem.length > 17 && stem[16] === "-" ? stem.slice(17) : null;
    return {
      file_name: fileName,
      path,
      size_bytes: sizeBytes,
      modified_at: modifiedAt,
      sha256: readSidecarSha(path),
      label: labelPart || null,
    };
  });
}

export function resolveLatestBackup(backupDir?: string): string {
  const dir = backupDir || backupDirDefault(defaultStateRoot);
  const latest = listBackups(dir)[0];
  if (!latest) throw new Error(`No backups found in ${dir}.`);
  return latest.path;
}

function walkTeamScopedDirs(
  root: string,
  relDirs: string[],
  opts: { skipDirs?: string[]; warnings: string[]; label: string },
): string[] {
  const out: string[] = [];
  for (const rel of relDirs) {
    const dir = join(root, ...rel.split("/"));
    if (!existsSync(dir) || !statSync(dir).isDirectory()) continue;
    out.push(
      ...walkFiles(dir, {
        ...opts,
        label: `${opts.label} (${rel})`,
      }),
    );
  }
  return out.sort();
}

export function createBackup(options: CreateBackupOptions = {}): CreateBackupResult {
  const stateRoot = resolve(options.stateRoot ?? defaultStateRoot);
  if (!existsSync(stateRoot) || !statSync(stateRoot).isDirectory()) {
    throw new Error(`State root does not exist or is not a directory: ${stateRoot}`);
  }
  const teamId = options.teamId?.trim() || null;
  if (teamId !== null && !teamIdPattern.test(teamId)) {
    throw new Error(`Invalid team id "${teamId}".`);
  }
  const nowMs = typeof options.now === "number" ? options.now : Date.now();
  const createdAt = new Date(nowMs).toISOString();
  const label = sanitizeLabel(options.label ?? (teamId ? `team-${teamId}` : undefined));
  const outputDir = resolve(options.outputDir ?? backupDirDefault(stateRoot));
  const configRoot =
    options.configRoot === null
      ? null
      : resolve(options.configRoot ?? defaultConfigRoot);
  if (configRoot !== null && (!existsSync(configRoot) || !statSync(configRoot).isDirectory())) {
    throw new Error(`Team config root does not exist or is not a directory: ${configRoot}`);
  }
  if (teamId !== null) {
    const runtimeDir = join(stateRoot, "team", teamId);
    const scopedConfigDir = configRoot ? join(configRoot, teamId) : null;
    const hasRuntime = existsSync(runtimeDir) && statSync(runtimeDir).isDirectory();
    const hasConfig = Boolean(
      scopedConfigDir && existsSync(scopedConfigDir) && statSync(scopedConfigDir).isDirectory(),
    );
    if (!hasRuntime && !hasConfig) {
      throw new Error(`Team "${teamId}" not found in state root or team config root.`);
    }
    if (configRoot !== null && !hasConfig) {
      throw new Error(`Team config directory not found for team "${teamId}": ${scopedConfigDir}`);
    }
  }
  const keep = options.keep === undefined ? DEFAULT_KEEP : Math.floor(options.keep);

  const warnings: string[] = [];
  const stagingDir = mkdtempSync(join(tmpdir(), "teams-backup-stage-"));
  const entries: Array<{ manifest: BackupManifestEntry; data: Buffer; mtimeSeconds: number }> = [];
  const sqliteSnapshots: string[] = [];
  let totalSourceBytes = 0;

  try {
    const skipDirs = [outputDir, stagingDir];
    const stateFiles =
      teamId === null
        ? walkFiles(stateRoot, { skipDirs, warnings, label: "state root" })
        : walkTeamScopedDirs(stateRoot, TEAM_STATE_PREFIXES(teamId), {
            skipDirs,
            warnings,
            label: "state root",
          });

    // Identify SQLite databases first and replace them with consistent snapshots.
    const handledSqlite = new Set<string>();
    let snapshotIndex = 0;
    for (const full of stateFiles) {
      if (!isSqliteDatabaseFile(full)) continue;
      const rel = toPosixPath(relative(stateRoot, full));
      const snapshotPath = join(stagingDir, `snapshot-${snapshotIndex}.db`);
      snapshotIndex += 1;
      try {
        snapshotSqlite(full, snapshotPath);
        const data = readFileSync(snapshotPath);
        rmSync(snapshotPath, { force: true });
        totalSourceBytes += data.length;
        if (totalSourceBytes > MAX_UNCOMPRESSED_BYTES) {
          throw new Error("Backup source exceeds the maximum supported size.");
        }
        entries.push({
          manifest: { path: rel, size: data.length, sha256: sha256(data), mode: 0o600 },
          data,
          mtimeSeconds: Math.floor(statSync(full).mtimeMs / 1000),
        });
        handledSqlite.add(rel);
        sqliteSnapshots.push(rel);
      } catch (err) {
        rmSync(snapshotPath, { force: true });
        warnings.push(`Could not snapshot SQLite database ${rel}; copied raw file: ${errorText(err)}`);
      }
    }

    for (const full of stateFiles) {
      const rel = toPosixPath(relative(stateRoot, full));
      if (handledSqlite.has(rel)) continue;
      const isSidecar = rel.endsWith("-wal") || rel.endsWith("-shm");
      if (isSidecar) {
        const baseRel = rel.slice(0, rel.lastIndexOf("-"));
        if (handledSqlite.has(baseRel)) continue;
      }
      let data: Buffer;
      let st;
      try {
        st = statSync(full);
        data = readFileSync(full);
      } catch (err) {
        warnings.push(`Could not read file in state root (${rel}): ${errorText(err)}`);
        continue;
      }
      totalSourceBytes += data.length;
      if (totalSourceBytes > MAX_UNCOMPRESSED_BYTES) {
        throw new Error("Backup source exceeds the maximum supported size.");
      }
      entries.push({
        manifest: {
          path: rel,
          size: data.length,
          sha256: sha256(data),
          mode: st.mode & 0o777,
        },
        data,
        mtimeSeconds: Math.floor(st.mtimeMs / 1000),
      });
    }

    let configIncluded = false;
    if (configRoot !== null) {
      const configSourceRoot = teamId === null ? configRoot : join(configRoot, teamId);
      const configFiles = walkFiles(configSourceRoot, {
        skipDirs: [stagingDir],
        warnings,
        label: "team config",
      });
      for (const full of configFiles) {
        const rel = toPosixPath(relative(configRoot, full));
        let data: Buffer;
        let st;
        try {
          st = statSync(full);
          data = readFileSync(full);
        } catch (err) {
          warnings.push(`Could not read file in team config (${rel}): ${errorText(err)}`);
          continue;
        }
        totalSourceBytes += data.length;
        if (totalSourceBytes > MAX_UNCOMPRESSED_BYTES) {
          throw new Error("Backup source exceeds the maximum supported size.");
        }
        entries.push({
          manifest: {
            path: `${CONFIG_PREFIX}${rel}`,
            size: data.length,
            sha256: sha256(data),
            mode: st.mode & 0o777,
          },
          data,
          mtimeSeconds: Math.floor(st.mtimeMs / 1000),
        });
        configIncluded = true;
      }
    }

    entries.sort((a, b) => a.manifest.path.localeCompare(b.manifest.path));

    const manifest: BackupManifest = {
      format: "teams-app/backup-manifest",
      version: 1,
      scope: teamId === null ? "instance" : "team",
      team_id: teamId,
      created_at: createdAt,
      label,
      key_fingerprint: dataKeyFingerprint(),
      config_included: configIncluded,
      sqlite_snapshots: sqliteSnapshots.sort(),
      warnings: [...warnings],
      entries: entries.map((entry) => entry.manifest),
    };
    const manifestData = Buffer.from(JSON.stringify(manifest, null, 2), "utf8");
    const manifestEntry = {
      manifest: {
        path: MANIFEST_NAME,
        size: manifestData.length,
        sha256: sha256(manifestData),
        mode: 0o600,
      } satisfies BackupManifestEntry,
      data: manifestData,
      mtimeSeconds: Math.floor(nowMs / 1000),
    };

    const tar = createTar([manifestEntry, ...entries]);
    const encrypted = encryptDataBuffer(tar);
    if (!isEncryptedDataBuffer(encrypted)) throw new Error("Backup encryption failed.");

    mkdirSync(outputDir, { recursive: true, mode: 0o700 });
    const archivePath = uniqueArchivePath(outputDir, nowMs, label);
    const checksumPath = `${archivePath}.sha256`;
    const archiveSha = sha256(encrypted);
    atomicWriteFile(archivePath, encrypted, 0o600);
    atomicWriteFile(checksumPath, Buffer.from(`${archiveSha}  ${basename(archivePath)}\n`, "utf8"), 0o600);

    const pruned = pruneBackups(outputDir, keep);

    return {
      archive_path: archivePath,
      checksum_path: checksumPath,
      sha256: archiveSha,
      size_bytes: encrypted.length,
      created_at: createdAt,
      scope: manifest.scope,
      team_id: manifest.team_id,
      file_count: entries.length,
      sqlite_snapshots: manifest.sqlite_snapshots,
      config_included: configIncluded,
      warnings,
      pruned,
      key_fingerprint: manifest.key_fingerprint,
      output_dir: outputDir,
    };
  } finally {
    rmSync(stagingDir, { recursive: true, force: true });
  }
}

type OpenArchive = {
  archivePath: string;
  archiveSha256: string;
  archiveSize: number;
  manifest: BackupManifest;
  entries: Map<string, Buffer>;
};

function openArchive(archivePath: string): OpenArchive {
  if (!existsSync(archivePath)) throw new Error(`Backup archive not found: ${archivePath}`);
  const raw = readFileSync(archivePath);
  if (!isEncryptedDataBuffer(raw)) {
    throw new Error("Not a valid encrypted backup archive.");
  }
  let tar: Buffer;
  try {
    tar = decryptDataBuffer(raw);
  } catch (err) {
    throw new Error(
      `Cannot decrypt backup archive (wrong TEAMS_SECRETS_KEY or tampered archive): ${errorText(err)}`,
    );
  }
  const entries = readTar(tar);
  const manifestBuf = entries.get(MANIFEST_NAME);
  if (!manifestBuf) throw new Error("Corrupt backup archive: manifest.json is missing.");
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(manifestBuf.toString("utf8")) as BackupManifest;
  } catch {
    throw new Error("Corrupt backup archive: manifest.json is not valid JSON.");
  }
  if (
    !manifest ||
    typeof manifest !== "object" ||
    manifest.format !== "teams-app/backup-manifest" ||
    manifest.version !== 1 ||
    !Array.isArray(manifest.entries) ||
    !Array.isArray(manifest.sqlite_snapshots) ||
    !Array.isArray(manifest.warnings)
  ) {
    throw new Error("Corrupt backup archive: invalid manifest.");
  }
  const rawManifest = manifest as BackupManifest & Record<string, unknown>;
  const scope: BackupScope = rawManifest.scope === "team" ? "team" : "instance";
  const teamIdRaw = typeof rawManifest.team_id === "string" ? rawManifest.team_id.trim() : "";
  if (scope === "team" && !teamIdPattern.test(teamIdRaw)) {
    throw new Error("Corrupt backup archive: invalid team scope.");
  }
  manifest.scope = scope;
  manifest.team_id = scope === "team" ? teamIdRaw : null;
  const declared = new Set<string>();
  for (const entry of manifest.entries) {
    if (
      !entry ||
      typeof entry.path !== "string" ||
      typeof entry.size !== "number" ||
      typeof entry.sha256 !== "string" ||
      typeof entry.mode !== "number"
    ) {
      throw new Error("Corrupt backup archive: invalid manifest entry.");
    }
    const safePath = assertSafeBackupEntryName(entry.path);
    if (declared.has(safePath)) throw new Error(`Corrupt backup archive: duplicate manifest entry "${safePath}".`);
    declared.add(safePath);
    const data = entries.get(safePath);
    if (!data) throw new Error(`Corrupt backup archive: missing entry "${safePath}".`);
    if (data.length !== entry.size) {
      throw new Error(`Corrupt backup archive: size mismatch for "${safePath}".`);
    }
    if (sha256(data) !== entry.sha256) {
      throw new Error(`Corrupt backup archive: checksum mismatch for "${safePath}".`);
    }
  }
  for (const name of entries.keys()) {
    if (name === MANIFEST_NAME) continue;
    if (!declared.has(name)) {
      throw new Error(`Corrupt backup archive: unexpected entry "${name}".`);
    }
  }
  if (scope === "team" && manifest.team_id) {
    const allowedState = TEAM_STATE_PREFIXES(manifest.team_id);
    const allowedConfig = `${CONFIG_PREFIX}${manifest.team_id}/`;
    for (const name of declared) {
      const allowed =
        allowedState.some((prefix) => name.startsWith(prefix)) ||
        name.startsWith(allowedConfig);
      if (!allowed) {
        throw new Error(
          `Corrupt backup archive: entry "${name}" is outside team "${manifest.team_id}".`,
        );
      }
    }
  }
  for (const dbPath of manifest.sqlite_snapshots) {
    const data = entries.get(dbPath);
    if (!data) throw new Error(`Corrupt backup archive: missing SQLite snapshot "${dbPath}".`);
    if (data.length < 16 || data.subarray(0, 16).toString("utf8") !== SQLITE_HEADER) {
      throw new Error(`Corrupt backup archive: invalid SQLite snapshot "${dbPath}".`);
    }
  }
  return {
    archivePath,
    archiveSha256: sha256(raw),
    archiveSize: raw.length,
    manifest,
    entries,
  };
}

/** Decrypt and validate an archive, manifest, and every per-file checksum. */
export function verifyBackup(archivePath: string): VerifyBackupResult {
  const open = openArchive(archivePath);
  const totalBytes = open.manifest.entries.reduce((sum, entry) => sum + entry.size, 0);
  return {
    archive_path: open.archivePath,
    archive_sha256: open.archiveSha256,
    size_bytes: open.archiveSize,
    created_at: open.manifest.created_at,
    scope: open.manifest.scope,
    team_id: open.manifest.team_id,
    label: open.manifest.label,
    file_count: open.manifest.entries.length,
    total_bytes: totalBytes,
    sqlite_snapshots: [...open.manifest.sqlite_snapshots],
    config_included: open.manifest.config_included,
    warnings: [...open.manifest.warnings],
    key_fingerprint: open.manifest.key_fingerprint,
  };
}

function prepareTarget(targetPath: string, force: boolean, label: string): string {
  const resolved = resolve(targetPath);
  if (resolved === sep || resolved === dirname(resolved)) {
    throw new Error(`Refusing to restore into filesystem root: ${resolved}`);
  }
  if (existsSync(resolved)) {
    if (!statSync(resolved).isDirectory()) {
      throw new Error(`${label} is not a directory: ${resolved}`);
    }
    const existing = readdirSync(resolved);
    if (existing.length > 0 && !force) {
      throw new Error(
        `Refusing to restore into non-empty ${label}: ${resolved} (pass force to overwrite).`,
      );
    }
  } else {
    mkdirSync(resolved, { recursive: true, mode: 0o700 });
  }
  return resolved;
}

function isNonEmptyDirectory(path: string): boolean {
  if (!existsSync(path) || !statSync(path).isDirectory()) return false;
  try {
    return readdirSync(path).length > 0;
  } catch {
    return true;
  }
}

/** Prepare a target root for a team-scoped restore (may contain other teams). */
function prepareTeamRoot(targetPath: string, label: string): string {
  const resolved = resolve(targetPath);
  if (resolved === sep || resolved === dirname(resolved)) {
    throw new Error(`Refusing to restore into filesystem root: ${resolved}`);
  }
  if (existsSync(resolved)) {
    if (!statSync(resolved).isDirectory()) {
      throw new Error(`${label} is not a directory: ${resolved}`);
    }
  } else {
    mkdirSync(resolved, { recursive: true, mode: 0o700 });
  }
  return resolved;
}

function sqliteIntegrity(path: string): string {
  const db = new DatabaseSync(path);
  try {
    const row = db.prepare("PRAGMA integrity_check").get() as Record<string, unknown> | undefined;
    const value = row ? Object.values(row)[0] : undefined;
    return typeof value === "string" && value ? value : "unknown";
  } finally {
    db.close();
  }
}

/** Restore a verified archive into a state directory (and optionally team config). */
export function restoreBackup(options: RestoreBackupOptions): RestoreBackupResult {
  if (!options.archivePath) throw new Error("archivePath is required.");
  if (!options.targetStateRoot) throw new Error("targetStateRoot is required.");
  const open = openArchive(options.archivePath);
  const force = Boolean(options.force);
  const restoreConfig = Boolean(options.restoreConfig);
  const scope = open.manifest.scope;
  const teamId = open.manifest.team_id;
  const requestedTeam = options.teamId?.trim();
  if (requestedTeam) {
    if (scope !== "team") {
      throw new Error("Archive is not team-scoped; teamId cannot be used with an instance backup.");
    }
    if (requestedTeam !== teamId) {
      throw new Error(`Archive is for team "${teamId}", not "${requestedTeam}".`);
    }
  }

  const stateFiles = open.manifest.entries.filter((entry) => !entry.path.startsWith(CONFIG_PREFIX));
  const configFiles = open.manifest.entries.filter((entry) => entry.path.startsWith(CONFIG_PREFIX));

  if (restoreConfig) {
    if (!options.targetConfigRoot) {
      throw new Error("targetConfigRoot is required when restoreConfig is true.");
    }
    if (configFiles.length === 0) {
      throw new Error("Archive does not contain a team-config snapshot.");
    }
  }

  const targetStateRoot =
    scope === "team"
      ? prepareTeamRoot(options.targetStateRoot, "state root")
      : prepareTarget(options.targetStateRoot, force, "state root");
  const resolvedTargetConfigRoot =
    restoreConfig && options.targetConfigRoot ? resolve(options.targetConfigRoot) : null;

  // Team-scoped restores may target a live instance that already contains other
  // teams, but must not clobber this team's existing state/config without force.
  if (scope === "team" && teamId) {
    const stateDirs = TEAM_STATE_PREFIXES(teamId)
      .filter((prefix) => stateFiles.some((entry) => entry.path.startsWith(prefix)))
      .map((prefix) => join(targetStateRoot, ...prefix.split("/").filter(Boolean)));
    const configTeamDir = resolvedTargetConfigRoot ? join(resolvedTargetConfigRoot, teamId) : null;
    if (!force) {
      for (const dir of stateDirs) {
        if (isNonEmptyDirectory(dir)) {
          throw new Error(
            `Refusing to restore team "${teamId}" over existing state at ${dir} (pass force to overwrite).`,
          );
        }
      }
      if (restoreConfig && configTeamDir && isNonEmptyDirectory(configTeamDir)) {
        throw new Error(
          `Refusing to restore team "${teamId}" over existing config at ${configTeamDir} (pass force to overwrite).`,
        );
      }
    } else {
      for (const dir of stateDirs) rmSync(dir, { recursive: true, force: true });
      if (restoreConfig && configTeamDir) rmSync(configTeamDir, { recursive: true, force: true });
    }
  }

  let targetConfigRoot: string | null = null;

  const writeEntries = (
    root: string,
    files: BackupManifestEntry[],
    stripPrefix = "",
  ): { count: number; bytes: number } => {
    let count = 0;
    let bytes = 0;
    for (const entry of files) {
      const relRaw = stripPrefix && entry.path.startsWith(stripPrefix)
        ? entry.path.slice(stripPrefix.length)
        : entry.path;
      const rel = assertSafeBackupEntryName(relRaw);
      const dest = resolve(root, rel);
      if (dest !== root && !dest.startsWith(`${root}${sep}`)) {
        throw new Error(`Unsafe backup entry path "${entry.path}".`);
      }
      const data = open.entries.get(entry.path);
      if (!data) throw new Error(`Missing archive entry "${entry.path}".`);
      const mode = entry.mode & 0o777 || 0o600;
      atomicWriteFile(dest, data, mode);
      count += 1;
      bytes += data.length;
    }
    return { count, bytes };
  };

  const stateWritten = writeEntries(targetStateRoot, stateFiles);
  let configWritten = { count: 0, bytes: 0 };
  if (restoreConfig && options.targetConfigRoot) {
    targetConfigRoot =
      scope === "team"
        ? prepareTeamRoot(options.targetConfigRoot, "team config")
        : prepareTarget(options.targetConfigRoot, force, "team config");
    configWritten = writeEntries(targetConfigRoot, configFiles, CONFIG_PREFIX);
  }

  const restoredSqlite: Array<{ path: string; integrity: string }> = [];
  for (const dbPath of open.manifest.sqlite_snapshots) {
    const dest = join(targetStateRoot, ...dbPath.split("/"));
    if (!existsSync(dest)) throw new Error(`Restored SQLite snapshot is missing: ${dbPath}`);
    const integrity = sqliteIntegrity(dest);
    restoredSqlite.push({ path: dbPath, integrity });
    if (integrity !== "ok") {
      throw new Error(`Restored SQLite database ${dbPath} failed integrity_check: ${integrity}`);
    }
  }

  return {
    archive_path: open.archivePath,
    target_state_root: targetStateRoot,
    target_config_root: targetConfigRoot,
    scope,
    team_id: teamId,
    created_at: open.manifest.created_at,
    restored_files: stateWritten.count,
    restored_config_files: configWritten.count,
    restored_bytes: stateWritten.bytes + configWritten.bytes,
    restored_sqlite: restoredSqlite,
    warnings: [...open.manifest.warnings],
  };
}

/** Restore an archive to a temporary directory, validate SQLite, and clean up. */
export function runRestoreDrill(
  options: { archivePath?: string; backupDir?: string } = {},
): RestoreDrillResult {
  const archivePath = options.archivePath ?? resolveLatestBackup(options.backupDir);
  const startedAt = Date.now();
  const tempTarget = mkdtempSync(join(tmpdir(), "teams-restore-drill-"));
  try {
    const restored = restoreBackup({
      archivePath,
      targetStateRoot: tempTarget,
      force: false,
    });
    return {
      ok: true,
      archive_path: archivePath,
      created_at: restored.created_at,
      duration_ms: Date.now() - startedAt,
      file_count: restored.restored_files,
      restored_sqlite: restored.restored_sqlite,
    };
  } finally {
    rmSync(tempTarget, { recursive: true, force: true });
  }
}

/** Read manifest metadata without rewriting anything (used by listings/tests). */
export function readBackupManifest(archivePath: string): BackupManifest {
  return openArchive(archivePath).manifest;
}

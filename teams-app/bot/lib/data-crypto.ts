import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { resolveSecretsKey } from "./secrets-store.js";

/**
 * Application-level encryption at rest for customer/runtime data.
 *
 * Every app-managed data store (SQLite runtime DB columns, chat transcripts,
 * execution records/events/tasks, member logs, memories, knowledge-base files,
 * builder sessions, schedules) is written as an AES-256-GCM envelope derived
 * from the same master key used for credentials (`TEAMS_SECRETS_KEY` /
 * `TEAMS_SECRETS_KEY_FILE`), with independent key derivation and AAD so data
 * envelopes can never be confused with the secrets envelope format.
 *
 * Two envelope shapes:
 * - Binary file envelope: `TMDATA01` magic + 12-byte IV + 16-byte GCM tag +
 *   ciphertext. Used for every encrypted state file.
 * - Text field envelope (`teams-data:v1:<key_id>:<base64>`): used for values
 *   stored inside SQLite columns and NDJSON log lines.
 *
 * Legacy plaintext files/fields are readable through `read*` helpers so
 * existing state can be migrated in place by `encryptLegacyStateAtRest()`;
 * every write always produces an encrypted envelope.
 */

const ALGORITHM = "aes-256-gcm" as const;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const FILE_MAGIC = Buffer.from("TMDATA01", "ascii");
const FIELD_PREFIX = "teams-data:v1:";
const DERIVATION_CONTEXT = "teams-app:data-at-rest:v1";

export class DataEncryptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DataEncryptionError";
  }
}

/** Derive a domain-separated 32-byte data key from the master key. */
function resolveDataKey(masterKey?: Buffer): Buffer {
  const master = masterKey ?? resolveSecretsKey();
  return createHmac("sha256", master).update(DERIVATION_CONTEXT).digest();
}

function dataKeyId(key: Buffer): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 16);
}

/** Short key id for a derived data key (used by field envelopes and rotation). */
export function dataKeyIdForMaster(masterKey: Buffer): string {
  return dataKeyId(resolveDataKey(masterKey));
}

function envelopeAad(keyId: string): Buffer {
  return Buffer.from(`teams-app-data:${DERIVATION_CONTEXT}:${keyId}`, "utf8");
}

/** Short fingerprint of the configured data key (safe to log; no key material). */
export function dataKeyFingerprint(masterKey?: Buffer): string {
  try {
    return dataKeyId(resolveDataKey(masterKey));
  } catch {
    return "unconfigured";
  }
}

// ---------------------------------------------------------------------------
// Binary envelopes (files)
// ---------------------------------------------------------------------------

export function encryptDataBuffer(plain: Buffer, masterKey?: Buffer): Buffer {
  const key = resolveDataKey(masterKey);
  const keyId = dataKeyId(key);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(envelopeAad(keyId));
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([FILE_MAGIC, iv, cipher.getAuthTag(), ciphertext]);
}

export function isEncryptedDataBuffer(buf: Buffer): boolean {
  return (
    buf.length >= FILE_MAGIC.length + IV_BYTES + TAG_BYTES &&
    buf.subarray(0, FILE_MAGIC.length).equals(FILE_MAGIC)
  );
}

export function decryptDataBuffer(buf: Buffer, masterKey?: Buffer): Buffer {
  if (!isEncryptedDataBuffer(buf)) {
    throw new DataEncryptionError("Data is not an encrypted envelope.");
  }
  const key = resolveDataKey(masterKey);
  const keyId = dataKeyId(key);
  const ivStart = FILE_MAGIC.length;
  const tagStart = ivStart + IV_BYTES;
  const cipherStart = tagStart + TAG_BYTES;
  const iv = buf.subarray(ivStart, tagStart);
  const tag = buf.subarray(tagStart, cipherStart);
  const ciphertext = buf.subarray(cipherStart);
  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAAD(envelopeAad(keyId));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (err) {
    throw new DataEncryptionError(
      `Cannot decrypt data: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

// ---------------------------------------------------------------------------
// Text field envelopes (SQLite columns / NDJSON lines)
// ---------------------------------------------------------------------------

export function isEncryptedField(value: unknown): boolean {
  return typeof value === "string" && value.startsWith(FIELD_PREFIX);
}

export function encryptField(plain: string, masterKey?: Buffer): string {
  const key = resolveDataKey(masterKey);
  const keyId = dataKeyId(key);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(envelopeAad(keyId));
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.from(String(plain), "utf8")),
    cipher.final(),
  ]);
  const blob = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
  return `${FIELD_PREFIX}${keyId}:${blob.toString("base64")}`;
}

export function decryptField(value: string, masterKey?: Buffer): string {
  if (!isEncryptedField(value)) {
    throw new DataEncryptionError("Stored value is not an encrypted data field.");
  }
  const parts = String(value).split(":");
  // teams-data:v1:<keyId>:<base64>
  const keyId = parts[2];
  const blob = Buffer.from(parts.slice(3).join(":") || "", "base64");
  if (!keyId || blob.length < IV_BYTES + TAG_BYTES) {
    throw new DataEncryptionError("Encrypted data field is malformed.");
  }
  const key = resolveDataKey(masterKey);
  if (dataKeyId(key) !== keyId) {
    throw new DataEncryptionError(
      `Cannot decrypt data field: key mismatch (stored ${keyId}, configured ${dataKeyId(key)}).`,
    );
  }
  const iv = blob.subarray(0, IV_BYTES);
  const tag = blob.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = blob.subarray(IV_BYTES + TAG_BYTES);
  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAAD(envelopeAad(keyId));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch (err) {
    throw new DataEncryptionError(
      `Cannot decrypt data field: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/**
 * Read a stored field: decrypt when it is an encrypted envelope, otherwise
 * return the legacy plaintext value (used only until migration runs).
 */
export function readField(value: unknown): string {
  if (typeof value !== "string") return value === undefined || value === null ? "" : String(value);
  return isEncryptedField(value) ? decryptField(value) : value;
}

// ---------------------------------------------------------------------------
// File helpers
// ---------------------------------------------------------------------------

function secureDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    // Ignore on filesystems without POSIX modes.
  }
}

function atomicWriteFile(path: string, data: Buffer, mode = 0o600): void {
  secureDir(dirname(path));
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, data, { mode });
    try {
      chmodSync(tmp, mode);
    } catch {
      // Ignore on filesystems without POSIX modes.
    }
    renameSync(tmp, path);
    try {
      chmodSync(path, mode);
    } catch {
      // Ignore on filesystems without POSIX modes.
    }
  } catch (err) {
    try {
      if (existsSync(tmp)) rmSync(tmp, { force: true });
    } catch {
      // Ignore cleanup failure.
    }
    throw err;
  }
}

/**
 * Write a plain UTF-8 text file with 0600 permissions. Used for line-oriented
 * stores (NDJSON logs) where each line is its own encrypted field envelope.
 */
export function writePrivateTextFile(path: string, text: string): void {
  atomicWriteFile(path, Buffer.from(text, "utf8"), 0o600);
}

/** Write `plain` as an encrypted binary envelope file. */
export function writeEncryptedFileBuffer(path: string, plain: Buffer, mode = 0o600): void {
  atomicWriteFile(path, encryptDataBuffer(plain), mode);
}

/**
 * Read a state file: decrypt when it is an encrypted envelope, or return the
 * raw bytes for legacy plaintext files awaiting migration.
 */
export function readEncryptedFileBuffer(path: string): Buffer {
  const raw = readFileSync(path);
  return isEncryptedDataBuffer(raw) ? decryptDataBuffer(raw) : raw;
}

export function isFileEncrypted(path: string): boolean {
  let fd: number | null = null;
  try {
    fd = openSync(path, "r");
    const head = Buffer.alloc(FILE_MAGIC.length);
    const read = readSync(fd, head, 0, head.length, 0);
    return read === head.length && head.equals(FILE_MAGIC);
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // ignore close failure
      }
    }
  }
}

export function writeEncryptedTextFile(path: string, text: string): void {
  writeEncryptedFileBuffer(path, Buffer.from(text, "utf8"));
}

export function readEncryptedTextFile(path: string): string {
  return readEncryptedFileBuffer(path).toString("utf8");
}

export function writeEncryptedJsonFile(path: string, value: unknown, mode = 0o600): void {
  writeEncryptedTextFile(path, `${JSON.stringify(value, null, 2)}\n`);
  try {
    chmodSync(path, mode);
  } catch {
    // Ignore on filesystems without POSIX modes.
  }
}

export function readEncryptedJsonFile<T>(path: string): T {
  return JSON.parse(readEncryptedTextFile(path)) as T;
}

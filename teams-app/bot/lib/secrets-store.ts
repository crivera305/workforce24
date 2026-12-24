import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { stateRoot } from "./paths.js";

/**
 * Single place that reads and writes runtime secret files (`secrets.json` and
 * per-member app credential JSON). Every credential file gets:
 *
 * - AES-256-GCM envelope encryption, always; plaintext storage is never used;
 * - a mandatory master key from `TEAMS_SECRETS_KEY` or `TEAMS_SECRETS_KEY_FILE`
 *   (reads and writes fail closed when no key is configured);
 * - fail-closed reads when a file is not an encrypted envelope or has no/wrong key;
 * - 0700 directories (under the state root) and 0600 files.
 *
 * The key must live outside the state directory (environment / key file /
 * secret manager). Encryption at rest protects backups, copies, and other
 * local users; it is not a substitute for host and container isolation.
 */

export type SecretJson = Record<string, unknown>;

export type SecretEnvelope = {
  format: "teams-app-secrets";
  version: 1;
  alg: "aes-256-gcm";
  key_id: string;
  iv: string;
  tag: string;
  ciphertext: string;
};

const ENVELOPE_FORMAT = "teams-app-secrets" as const;
const ENVELOPE_VERSION = 1 as const;
const ALGORITHM = "aes-256-gcm" as const;
const KEY_BYTES = 32;
const IV_BYTES = 12;

function parseKeyMaterial(raw: string, source: string): Buffer {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  const normalized = trimmed.replace(/-/g, "+").replace(/_/g, "/");
  const decoded = Buffer.from(normalized, "base64");
  if (decoded.length === KEY_BYTES) {
    return decoded;
  }
  throw new Error(
    `Invalid ${source}: expected a ${KEY_BYTES}-byte key encoded as base64 or hex (generate one with: openssl rand -base64 32).`,
  );
}

/** Parse 32-byte key material (base64 or hex) for rotation/CLI tooling. */
export function parseSecretsKeyMaterial(raw: string, source = "key"): Buffer {
  return parseKeyMaterial(raw, source);
}

export class SecretsKeyMissingError extends Error {
  constructor() {
    super(
      "No secrets encryption key configured. Set TEAMS_SECRETS_KEY (32-byte base64 or hex) or " +
        "TEAMS_SECRETS_KEY_FILE. Generate one with: npm run secrets:init",
    );
    this.name = "SecretsKeyMissingError";
  }
}

/** Resolve the 32-byte master key from `TEAMS_SECRETS_KEY` or `TEAMS_SECRETS_KEY_FILE`; fail closed if absent. */
export function resolveSecretsKey(): Buffer {
  const fromEnv = process.env.TEAMS_SECRETS_KEY?.trim();
  if (fromEnv) {
    return parseKeyMaterial(fromEnv, "TEAMS_SECRETS_KEY");
  }
  const keyFile = process.env.TEAMS_SECRETS_KEY_FILE?.trim();
  if (keyFile) {
    if (!existsSync(keyFile)) {
      throw new Error(`TEAMS_SECRETS_KEY_FILE points to a missing file: ${keyFile}`);
    }
    return parseKeyMaterial(readFileSync(keyFile, "utf8"), "TEAMS_SECRETS_KEY_FILE");
  }
  throw new SecretsKeyMissingError();
}

/**
 * Startup guard: return the configured key or throw when encryption is not
 * configured, so a server can refuse to start rather than store secrets in
 * plaintext.
 */
export function assertSecretsEncryptionConfigured(): Buffer {
  return resolveSecretsKey();
}

export function secretsKeyId(key: Buffer): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 16);
}

function envelopeAad(keyId: string): Buffer {
  return Buffer.from(`${ENVELOPE_FORMAT}:v${ENVELOPE_VERSION}:${keyId}`, "utf8");
}

function encryptSecretJson(value: SecretJson, key: Buffer): SecretEnvelope {
  const iv = randomBytes(IV_BYTES);
  const keyId = secretsKeyId(key);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(envelopeAad(keyId));
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.from(JSON.stringify(value), "utf8")),
    cipher.final(),
  ]);
  return {
    format: ENVELOPE_FORMAT,
    version: ENVELOPE_VERSION,
    alg: ALGORITHM,
    key_id: keyId,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
}

function decryptSecretJson(envelope: SecretEnvelope, key: Buffer, path: string): SecretJson {
  const keyId = secretsKeyId(key);
  if (envelope.key_id !== keyId) {
    throw new Error(
      `Cannot decrypt ${path}: secrets key mismatch (file key_id ${envelope.key_id}, configured key_id ${keyId}).`,
    );
  }
  try {
    const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(envelope.iv, "base64"));
    decipher.setAAD(envelopeAad(keyId));
    decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, "base64")),
      decipher.final(),
    ]).toString("utf8");
    const parsed = JSON.parse(plaintext) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as SecretJson;
  } catch (err) {
    throw new Error(
      `Cannot decrypt ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/** Encrypt a secrets JSON object with an explicit master key (key-rotation tooling). */
export function encryptSecretValuesWithKey(value: SecretJson, key: Buffer): SecretEnvelope {
  return encryptSecretJson(value, key);
}

/** Decrypt a secrets envelope with an explicit master key (key-rotation tooling). */
export function decryptSecretValuesWithKey(
  envelope: SecretEnvelope,
  key: Buffer,
  path = "secrets envelope",
): SecretJson {
  return decryptSecretJson(envelope, key, path);
}

export function isEncryptedSecretEnvelope(value: unknown): value is SecretEnvelope {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return (
    v.format === ENVELOPE_FORMAT &&
    v.version === ENVELOPE_VERSION &&
    v.alg === ALGORITHM &&
    typeof v.key_id === "string" &&
    typeof v.iv === "string" &&
    typeof v.tag === "string" &&
    typeof v.ciphertext === "string"
  );
}

function isInsideStateRoot(target: string): boolean {
  const root = resolve(stateRoot);
  const abs = resolve(target);
  const rel = relative(root, abs);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function chmodDirQuiet(path: string): void {
  if (!existsSync(path)) return;
  try {
    if (statSync(path).isDirectory()) chmodSync(path, 0o700);
  } catch {
    // Best-effort hardening; the write still relies on 0600 files.
  }
}

/** Create `dir` (and parents) and tighten every state-root ancestor to 0700. */
function ensureSecureDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodDirQuiet(dir);
  if (!isInsideStateRoot(dir)) return;
  const root = resolve(stateRoot);
  let current = resolve(dir);
  while (true) {
    chmodDirQuiet(current);
    if (current === root) break;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

/** Tighten existing directories for a secret path without creating anything. */
function tightenExistingDir(dir: string): void {
  if (!isInsideStateRoot(dir)) return;
  const root = resolve(stateRoot);
  let current = resolve(dir);
  while (true) {
    chmodDirQuiet(current);
    if (current === root) break;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

/**
 * Read a secret JSON file. Requires a configured master key (fail closed).
 * Non-envelope (plaintext or malformed) files are rejected; encrypted files
 * fail closed when the key is missing or does not match.
 */
export function readSecretJson<T extends SecretJson = SecretJson>(path: string): T {
  const key = resolveSecretsKey();
  if (!existsSync(path)) return {} as T;
  tightenExistingDir(dirname(path));
  const rawText = readFileSync(path, "utf8");
  if (!rawText.trim()) return {} as T;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new Error(
      `Cannot read secrets file ${path}: invalid JSON (${err instanceof Error ? err.message : String(err)}).`,
    );
  }
  if (isEncryptedSecretEnvelope(parsed)) {
    return decryptSecretJson(parsed, key, path) as T;
  }
  throw new Error(`Cannot read secrets file ${path}: not an encrypted secrets envelope.`);
}

/**
 * Atomically write a secret JSON file (0600 inside 0700 state directories) as
 * an AES-256-GCM envelope. Requires a configured master key; there is no
 * plaintext fallback.
 */
export function writeSecretJson(path: string, value: SecretJson): void {
  const key = resolveSecretsKey();
  ensureSecureDir(dirname(path));
  const payload = encryptSecretJson(value, key);
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(payload, null, 2) + "\n", {
      encoding: "utf8",
      mode: 0o600,
    });
    try {
      chmodSync(tmp, 0o600);
    } catch {
      // Ignore on filesystems without POSIX modes.
    }
    renameSync(tmp, path);
    try {
      chmodSync(path, 0o600);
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

function listSubdirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

/**
 * Tighten directory permissions for the runtime state root and its
 * secret-holding team/member directories. Safe to call on startup.
 */
export function hardenStateRootPermissions(): void {
  const root = resolve(stateRoot);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  chmodDirQuiet(root);
  const runtimeTeams = join(root, "team");
  if (!existsSync(runtimeTeams)) return;
  chmodDirQuiet(runtimeTeams);
  for (const teamId of listSubdirs(runtimeTeams)) {
    const teamDir = join(runtimeTeams, teamId);
    chmodDirQuiet(teamDir);
    const memberDir = join(teamDir, "member");
    if (!existsSync(memberDir)) continue;
    chmodDirQuiet(memberDir);
    for (const memberId of listSubdirs(memberDir)) {
      const memberAbs = join(memberDir, memberId);
      chmodDirQuiet(memberAbs);
      const appsDir = join(memberAbs, "apps");
      if (existsSync(appsDir)) chmodDirQuiet(appsDir);
    }
  }
}

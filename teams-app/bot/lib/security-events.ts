import { createHmac, randomUUID } from "node:crypto";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { encryptField, isEncryptedField, readField } from "./data-crypto.js";
import { redactLogFields, setLogObserver, type LogFields, type LogLevel } from "./observability/logger.js";
import { metrics } from "./observability/metrics.js";
import { stateRoot } from "./paths.js";
import { resolveSecretsKey } from "./secrets-store.js";

/**
 * Centralized, tamper-evident security event log.
 *
 * Every captured authentication, authorization, webhook, backup, key-management
 * or security event is stored encrypted (field envelope) and hash-chained with
 * a keyed HMAC derived from the master key under
 * `<state root>/security/events.ndjson`. Any modification, reordering, deletion
 * of a middle/leading record or insertion breaks chain verification. Retention
 * pruning re-chains the retained window (and records the prune event).
 *
 * High-severity events can be routed to an incident alert webhook with
 * `TEAMS_SECURITY_ALERT_WEBHOOK` (threshold `TEAMS_SECURITY_ALERT_MIN_SEVERITY`,
 * default `high`).
 */

export type SecurityEventSeverity = "info" | "medium" | "high" | "critical";

export const SECURITY_EVENT_SEVERITIES: SecurityEventSeverity[] = [
  "info",
  "medium",
  "high",
  "critical",
];

const SEVERITY_RANK: Record<SecurityEventSeverity, number> = {
  info: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

const GENESIS_HASH = "0".repeat(64);
const CHAIN_CONTEXT = "teams-app:security-events:chain:v1";
const DEFAULT_RETENTION_DAYS = 180;
const ALERT_TIMEOUT_MS = 5000;

export type SecurityEventActor = {
  id?: string | null;
  username?: string | null;
  role?: string | null;
};

export type SecurityEventEntry = {
  id: string;
  seq: number;
  at: string;
  event: string;
  severity: SecurityEventSeverity;
  source?: string;
  message?: string;
  team_id?: string;
  request_id?: string;
  trace_id?: string;
  ip?: string;
  actor?: SecurityEventActor;
  details?: Record<string, unknown>;
  prev_hash: string;
  hash: string;
};

export type SecurityEventInput = {
  event: string;
  severity?: SecurityEventSeverity;
  level?: "info" | "warn" | "error";
  source?: string;
  message?: string;
  team_id?: string;
  request_id?: string;
  trace_id?: string;
  ip?: string;
  actor?: SecurityEventActor;
  details?: Record<string, unknown>;
};

export type SecurityEventVerification = {
  ok: boolean;
  count: number;
  errors: string[];
  last_hash: string;
};

export type SecurityEventRetentionResult = {
  removed: number;
  remaining: number;
  rechained: boolean;
  retention_days: number;
};

export type SecurityAlertStatus = {
  configured: boolean;
  min_severity: SecurityEventSeverity;
  attempts: number;
  failures: number;
  last_attempt_at: string | null;
  last_event: string | null;
  last_delivered: boolean | null;
};

const SEVERITY_OVERRIDES: Record<string, SecurityEventSeverity> = {
  "security.tamper_detected": "critical",
  "webhook.auth_failed": "high",
  "webhook.rejected": "high",
  "backup.failed": "high",
  "auth.mfa_enrollment_break_glass_used": "high",
  "auth.bootstrap_reset": "high",
};

export function securityEventDir(): string {
  return join(stateRoot, "security");
}

export function securityEventLogPath(): string {
  return join(securityEventDir(), "events.ndjson");
}

export function classifySecurityEventSeverity(
  event: string,
  level: "info" | "warn" | "error" = "info",
): SecurityEventSeverity {
  if (SEVERITY_OVERRIDES[event]) return SEVERITY_OVERRIDES[event];
  if (level === "error") return "high";
  if (level === "warn") return "medium";
  return "info";
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((key) => obj[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`).join(",")}}`;
}

function chainKey(masterKey?: Buffer): Buffer {
  const master = masterKey ?? resolveSecretsKey();
  return createHmac("sha256", master).update(CHAIN_CONTEXT).digest();
}

function computeEntryHash(
  entryWithoutHash: Omit<SecurityEventEntry, "hash">,
  masterKey?: Buffer,
): string {
  return createHmac("sha256", chainKey(masterKey))
    .update(entryWithoutHash.prev_hash)
    .update("\n")
    .update(stableStringify(entryWithoutHash))
    .digest("hex");
}

type TailState = { path: string; size: number; seq: number; hash: string };
let tailCache: TailState | null = null;

function readTailState(path: string): TailState {
  const size = existsSync(path) ? statSync(path).size : 0;
  if (tailCache && tailCache.path === path && tailCache.size === size) return tailCache;
  if (!existsSync(path) || size === 0) {
    tailCache = { path, size: 0, seq: 0, hash: GENESIS_HASH };
    return tailCache;
  }
  const raw = readFileSync(path, "utf8");
  const lines = raw.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) {
    tailCache = { path, size: 0, seq: 0, hash: GENESIS_HASH };
    return tailCache;
  }
  const last = lines[lines.length - 1];
  if (!isEncryptedField(last)) {
    throw new Error("Security event log chain is corrupt: last line is not an encrypted entry.");
  }
  let entry: SecurityEventEntry;
  try {
    entry = JSON.parse(readField(last)) as SecurityEventEntry;
  } catch (err) {
    throw new Error(
      `Security event log chain is unreadable: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (
    !entry ||
    typeof entry.seq !== "number" ||
    typeof entry.hash !== "string" ||
    typeof entry.prev_hash !== "string"
  ) {
    throw new Error("Security event log chain is corrupt: invalid tail entry.");
  }
  tailCache = { path, size, seq: entry.seq, hash: entry.hash };
  return tailCache;
}

function appendEncryptedLine(path: string, line: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const existed = existsSync(path);
  appendFileSync(path, `${line}\n`, { encoding: "utf8", mode: 0o600 });
  if (!existed) {
    try {
      chmodSync(path, 0o600);
    } catch {
      // Best-effort on filesystems without POSIX modes.
    }
  }
  tailCache = null;
}

/** Append a security event to the encrypted, hash-chained log. */
export function recordSecurityEvent(input: SecurityEventInput): SecurityEventEntry {
  if (!input || typeof input.event !== "string" || !input.event.trim()) {
    throw new Error("Security event name is required.");
  }
  const path = securityEventLogPath();
  const tail = readTailState(path);
  const event = input.event.trim();
  const entryWithoutHash: Omit<SecurityEventEntry, "hash"> = {
    id: randomUUID(),
    seq: tail.seq + 1,
    at: new Date().toISOString(),
    event,
    severity: input.severity ?? classifySecurityEventSeverity(event, input.level),
    ...(input.source ? { source: input.source } : {}),
    ...(input.message ? { message: input.message } : {}),
    ...(input.team_id ? { team_id: input.team_id } : {}),
    ...(input.request_id ? { request_id: input.request_id } : {}),
    ...(input.trace_id ? { trace_id: input.trace_id } : {}),
    ...(input.ip ? { ip: input.ip } : {}),
    ...(input.actor ? { actor: input.actor } : {}),
    ...(input.details ? { details: input.details } : {}),
    prev_hash: tail.hash,
  };
  const hash = computeEntryHash(entryWithoutHash);
  const entry: SecurityEventEntry = { ...entryWithoutHash, hash };
  appendEncryptedLine(path, encryptField(JSON.stringify(entry)));
  metrics.securityEventsTotal.inc({ severity: entry.severity });
  maybeDispatchAlert(entry);
  return entry;
}

function decodeEventLine(line: string): SecurityEventEntry {
  const parsed = JSON.parse(readField(line)) as SecurityEventEntry;
  if (!parsed || typeof parsed.event !== "string") {
    throw new Error("Malformed security event entry.");
  }
  return parsed;
}

export function readAllSecurityEvents(): SecurityEventEntry[] {
  const path = securityEventLogPath();
  if (!existsSync(path)) return [];
  const lines = readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.map((line) => decodeEventLine(line));
}

export function verifySecurityEventChain(masterKey?: Buffer): SecurityEventVerification {
  const path = securityEventLogPath();
  const errors: string[] = [];
  if (!existsSync(path)) {
    return { ok: true, count: 0, errors, last_hash: GENESIS_HASH };
  }
  const lines = readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  let prevHash = GENESIS_HASH;
  let lastHash = GENESIS_HASH;
  let count = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const position = index + 1;
    if (!isEncryptedField(line)) {
      errors.push(`Line ${position}: entry is not encrypted.`);
      prevHash = "";
      continue;
    }
    let entry: SecurityEventEntry;
    try {
      entry = decodeEventLine(line);
    } catch (err) {
      errors.push(
        `Line ${position}: cannot decode (${err instanceof Error ? err.message : String(err)}).`,
      );
      prevHash = "";
      continue;
    }
    count += 1;
    if (entry.seq !== position) {
      errors.push(`Line ${position}: sequence mismatch (found ${entry.seq}).`);
    }
    if (entry.prev_hash !== prevHash) {
      errors.push(`Line ${position}: previous hash mismatch.`);
    }
    const { hash: storedHash, ...withoutHash } = entry;
    const expectedHash = computeEntryHash(withoutHash, masterKey);
    if (storedHash !== expectedHash) {
      errors.push(`Line ${position}: entry hash mismatch.`);
    }
    prevHash = storedHash;
    lastHash = storedHash;
  }
  return { ok: errors.length === 0, count, errors, last_hash: lastHash };
}

export function resolveSecurityEventRetentionDays(
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = String(env.TEAMS_SECURITY_EVENT_RETENTION_DAYS ?? "").trim();
  if (!raw) return DEFAULT_RETENTION_DAYS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_RETENTION_DAYS;
  return Math.floor(parsed);
}

/** Prune events older than the retention window and re-chain the remainder. */
export function pruneSecurityEvents(
  options: { retentionDays?: number; now?: number } = {},
): SecurityEventRetentionResult {
  const retentionDays = options.retentionDays ?? resolveSecurityEventRetentionDays();
  const now = options.now ?? Date.now();
  const cutoff = now - retentionDays * 24 * 60 * 60 * 1000;
  const entries = readAllSecurityEvents();
  const kept = entries.filter((entry) => {
    const at = Date.parse(entry.at);
    return Number.isFinite(at) && at >= cutoff;
  });
  const removed = entries.length - kept.length;
  if (removed === 0) {
    return { removed: 0, remaining: kept.length, rechained: false, retention_days: retentionDays };
  }
  const path = securityEventLogPath();
  const lines: string[] = [];
  let prevHash = GENESIS_HASH;
  kept.forEach((entry, index) => {
    const { hash: _oldHash, ...rest } = entry;
    const renumbered: Omit<SecurityEventEntry, "hash"> = {
      ...rest,
      seq: index + 1,
      prev_hash: prevHash,
    };
    const hash = computeEntryHash(renumbered);
    prevHash = hash;
    lines.push(encryptField(JSON.stringify({ ...renumbered, hash } satisfies SecurityEventEntry)));
  });
  const content = lines.length > 0 ? `${lines.join("\n")}\n` : "";
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(tmp, content, { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(tmp, 0o600);
  } catch {
    // Best-effort.
  }
  renameSync(tmp, path);
  tailCache = null;
  recordSecurityEvent({
    event: "security.retention_pruned",
    severity: "info",
    source: "security.events",
    details: { removed, remaining: kept.length, retention_days: retentionDays },
  });
  return { removed, remaining: kept.length, rechained: true, retention_days: retentionDays };
}

// ---------------------------------------------------------------------------
// Alert routing
// ---------------------------------------------------------------------------

export type SecurityAlertRoutingOverride = {
  webhookUrl: string;
  minSeverity: SecurityEventSeverity;
};

let alertRoutingOverride: SecurityAlertRoutingOverride | null = null;

/**
 * Runtime alert-routing configuration set by the server from persisted platform
 * settings (Super Admin UI). When set it takes precedence over the environment
 * so operators can change webhook routing without restarting the process.
 */
export function setSecurityAlertRoutingOverride(
  routing: SecurityAlertRoutingOverride | null,
): void {
  if (!routing) {
    alertRoutingOverride = null;
    return;
  }
  const minSeverity = (SECURITY_EVENT_SEVERITIES as string[]).includes(routing.minSeverity)
    ? routing.minSeverity
    : "high";
  alertRoutingOverride = {
    webhookUrl: String(routing.webhookUrl ?? "").trim(),
    minSeverity,
  };
}

export function getSecurityAlertRoutingOverride(): SecurityAlertRoutingOverride | null {
  return alertRoutingOverride ? { ...alertRoutingOverride } : null;
}

export function resolveSecurityAlertMinSeverity(
  env: NodeJS.ProcessEnv = process.env,
): SecurityEventSeverity {
  if (alertRoutingOverride) return alertRoutingOverride.minSeverity;
  const raw = String(env.TEAMS_SECURITY_ALERT_MIN_SEVERITY ?? "high").trim().toLowerCase();
  return (SECURITY_EVENT_SEVERITIES as string[]).includes(raw)
    ? (raw as SecurityEventSeverity)
    : "high";
}

function securityAlertWebhookUrl(env: NodeJS.ProcessEnv = process.env): string {
  if (alertRoutingOverride) return alertRoutingOverride.webhookUrl;
  return String(env.TEAMS_SECURITY_ALERT_WEBHOOK ?? "").trim();
}

let alertAttempts = 0;
let alertFailures = 0;
let lastAlertAttemptAt: string | null = null;
let lastAlertEvent: string | null = null;
let lastAlertDelivered: boolean | null = null;

export function getSecurityAlertStatus(): SecurityAlertStatus {
  return {
    configured: Boolean(securityAlertWebhookUrl()),
    min_severity: resolveSecurityAlertMinSeverity(),
    attempts: alertAttempts,
    failures: alertFailures,
    last_attempt_at: lastAlertAttemptAt,
    last_event: lastAlertEvent,
    last_delivered: lastAlertDelivered,
  };
}

function alertPayload(entry: SecurityEventEntry): Record<string, unknown> {
  const actor = entry.actor?.username || entry.actor?.id || "unknown";
  const text = `[${entry.severity.toUpperCase()}] Security event ${entry.event} (${actor})`;
  return {
    text,
    event: entry.event,
    severity: entry.severity,
    id: entry.id,
    at: entry.at,
    source: entry.source,
    team_id: entry.team_id,
    actor: entry.actor,
    ip: entry.ip,
    message: entry.message,
    details: entry.details,
    hash: entry.hash,
  };
}

function maybeDispatchAlert(entry: SecurityEventEntry): void {
  const url = securityAlertWebhookUrl();
  if (!url) return;
  const minSeverity = resolveSecurityAlertMinSeverity();
  if (SEVERITY_RANK[entry.severity] < SEVERITY_RANK[minSeverity]) return;
  if (entry.event === "security.alert_delivery_failed") return;
  alertAttempts += 1;
  lastAlertAttemptAt = new Date().toISOString();
  lastAlertEvent = entry.event;
  lastAlertDelivered = null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ALERT_TIMEOUT_MS);
  timer.unref?.();
  void fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(alertPayload(entry)),
    signal: controller.signal,
  })
    .then(async (res) => {
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      lastAlertDelivered = true;
      metrics.securityAlertDeliveriesTotal.inc({ status: "success" });
      try {
        await res.body?.cancel();
      } catch {
        // Ignore body cleanup failure.
      }
    })
    .catch((err) => {
      lastAlertFailuresSafe();
      metrics.securityAlertDeliveriesTotal.inc({ status: "failed" });
      lastAlertDelivered = false;
      // Avoid recursive alerting/logging observers; write a redacted line to stderr.
      const reason = err instanceof Error ? err.message : String(err);
      try {
        process.stderr.write(
          `${JSON.stringify({
            ts: new Date().toISOString(),
            level: "warn",
            service: "teams-app",
            component: "security.events",
            msg: "Security alert webhook delivery failed",
            event: "security.alert_delivery_failed",
            target_event: entry.event,
            error: reason,
          })}\n`,
        );
      } catch {
        // Logging must never crash the server.
      }
    })
    .finally(() => {
      clearTimeout(timer);
    });
}

function lastAlertFailuresSafe(): void {
  alertFailures += 1;
}

// ---------------------------------------------------------------------------
// Logger bridge
// ---------------------------------------------------------------------------

const CAPTURED_EVENT_PREFIX =
  /^(?:auth|webhook|rbac|backup|security|data_protection|dsar|retention|key_rotation)\./;

function levelToLogLevel(level: LogLevel): "info" | "warn" | "error" {
  if (level === "error") return "error";
  if (level === "warn") return "warn";
  return "info";
}

function entryToEventInput(entry: LogFields, level: LogLevel): SecurityEventInput | null {
  if (entry.component === "security.events") return null;
  const event = typeof entry.event === "string" ? entry.event : "";
  if (!event || !CAPTURED_EVENT_PREFIX.test(event)) return null;
  const {
    component,
    event: _event,
    level: _level,
    ts: _ts,
    msg,
    user_id,
    username,
    actor_user_id,
    actor_username,
    actor_role,
    team_id,
    request_id,
    trace_id,
    ip,
    error_stack: _errorStack,
    ...details
  } = entry;
  const actor: SecurityEventActor = {};
  const actorId = actor_user_id ?? user_id;
  const actorUsername = actor_username ?? username;
  if (typeof actorId === "string" && actorId) actor.id = actorId;
  if (typeof actorUsername === "string" && actorUsername) actor.username = actorUsername;
  if (typeof actor_role === "string" && actor_role) actor.role = actor_role;
  const logLevel = levelToLogLevel(level);
  return {
    event,
    level: logLevel,
    severity: classifySecurityEventSeverity(event, logLevel),
    source: typeof component === "string" ? component : undefined,
    message: typeof msg === "string" ? msg : undefined,
    team_id: typeof team_id === "string" ? team_id : undefined,
    request_id: typeof request_id === "string" ? request_id : undefined,
    trace_id: typeof trace_id === "string" ? trace_id : undefined,
    ip: typeof ip === "string" ? ip : undefined,
    actor: Object.keys(actor).length > 0 ? actor : undefined,
    details: redactLogFields(details) as Record<string, unknown>,
  };
}

/** Register the logger observer that mirrors security-relevant logs into the event store. */
export function installSecurityEventLogObserver(): () => void {
  setLogObserver((entry, level) => {
    const input = entryToEventInput(entry, level);
    if (!input) return;
    try {
      recordSecurityEvent(input);
    } catch (err) {
      try {
        process.stderr.write(
          `${JSON.stringify({
            ts: new Date().toISOString(),
            level: "warn",
            service: "teams-app",
            component: "security.events",
            msg: "Failed to persist security event",
            source_event: input.event,
            error: err instanceof Error ? err.message : String(err),
          })}\n`,
        );
      } catch {
        // Logging must never crash the server.
      }
    }
  });
  return () => setLogObserver(null);
}

/** List events newest-first with optional filters. Corrupt lines are skipped (see verify). */
export function listSecurityEvents(
  options: {
    limit?: number;
    since?: string;
    event?: string;
    severity?: string;
    teamId?: string;
  } = {},
): SecurityEventEntry[] {
  const path = securityEventLogPath();
  if (!existsSync(path)) return [];
  const sinceMs = options.since ? Date.parse(options.since) : Number.NaN;
  const entries: SecurityEventEntry[] = [];
  for (const line of readFileSync(path, "utf8").split("\n").map((l) => l.trim()).filter(Boolean)) {
    let entry: SecurityEventEntry;
    try {
      entry = decodeEventLine(line);
    } catch {
      continue;
    }
    if (options.event && entry.event !== options.event) continue;
    if (options.severity && entry.severity !== options.severity) continue;
    if (options.teamId && entry.team_id && entry.team_id !== options.teamId) continue;
    if (Number.isFinite(sinceMs) && Date.parse(entry.at) < sinceMs) continue;
    entries.push(entry);
  }
  const capped = Math.max(1, Math.min(Math.floor(options.limit ?? 100) || 100, 500));
  return entries.slice(-capped).reverse();
}

/** Background maintenance helper (retention prune) used by the UI server loop. */
export function runSecurityEventMaintenance(options: { now?: number } = {}): SecurityEventRetentionResult {
  return pruneSecurityEvents(options);
}

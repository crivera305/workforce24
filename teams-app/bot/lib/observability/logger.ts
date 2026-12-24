import { redactSecrets } from "../app-credentials.js";
import { getObservabilityContext } from "./context.js";

export type LogLevel = "debug" | "info" | "warn" | "error" | "silent";
export type LogFields = Record<string, unknown>;
export type LogSink = (line: string, level: LogLevel) => void;

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

const LEVEL_ALIASES: Record<string, LogLevel> = {
  trace: "debug",
  fatal: "error",
  off: "silent",
  none: "silent",
};

/** Current minimum log level from `TEAMS_LOG_LEVEL` (default: info). */
export function resolveLogLevel(env: NodeJS.ProcessEnv = process.env): LogLevel {
  const raw = String(env.TEAMS_LOG_LEVEL ?? "info").trim().toLowerCase();
  const normalized = LEVEL_ALIASES[raw] ?? raw;
  return normalized in LEVEL_RANK ? (normalized as LogLevel) : "info";
}

const SENSITIVE_KEY_RE =
  /^(?:authorization|cookie|set-cookie|password|passwd|secret|token|api[_-]?key|apikey|credential|credentials|private[_-]?key)$/i;
const SENSITIVE_KEY_SUFFIX_RE =
  /(?:^|[_-])(?:password|passwd|secret|token|api[_-]?key|apikey|credential|private[_-]?key)$/i;

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_RE.test(key) || SENSITIVE_KEY_SUFFIX_RE.test(key);
}

/** Scrub known runtime secrets/credential shapes from free-form error text. */
export function redactLogText(text: string): string {
  if (!text) return text;
  try {
    return redactSecrets(text);
  } catch {
    return text;
  }
}

function redactLogValue(
  value: unknown,
  depth = 0,
  seen = new WeakSet<object>(),
): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "function" || typeof value === "symbol") return String(value);
  if (depth > 6) return "[Truncated]";
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) return redactLogValue(errorLogFields(value), depth + 1, seen);
  if (typeof value !== "object") return String(value);
  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((item) => redactLogValue(item, depth + 1, seen));
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    out[key] = isSensitiveKey(key)
      ? "[REDACTED]"
      : redactLogValue(entry, depth + 1, seen);
  }
  seen.delete(value);
  return out;
}

/** Redact sensitive keys/free-form secret shapes from structured log fields. */
export function redactLogFields(fields: LogFields): LogFields {
  return redactLogValue(fields) as LogFields;
}

/** Error fields for structured logs; stack/message text is scrubbed of secrets. */
export function errorLogFields(err: unknown): LogFields {
  if (err instanceof Error) {
    return {
      error_name: err.name || "Error",
      error_message: redactLogText(err.message || ""),
      ...(err.stack ? { error_stack: redactLogText(err.stack) } : {}),
    };
  }
  return { error: redactLogText(String(err ?? "Unknown error")) };
}

let customSink: LogSink | null = null;
export type LogObserver = (entry: LogFields, level: LogLevel) => void;
let logObserver: LogObserver | null = null;

/** Replace the log sink (tests); pass null to restore stdout/stderr. */
export function setLogSink(sink: LogSink | null): void {
  customSink = sink;
}

/** Observe redacted structured log entries (used to mirror security events). */
export function setLogObserver(observer: LogObserver | null): void {
  logObserver = observer;
}

function emit(line: string, level: LogLevel): void {
  if (customSink) {
    customSink(line, level);
    return;
  }
  try {
    const stream = level === "warn" || level === "error" ? process.stderr : process.stdout;
    stream.write(`${line}\n`);
  } catch {
    // Logging must never crash the server.
  }
}

function contextLogFields(): LogFields {
  const ctx = getObservabilityContext();
  const out: LogFields = {};
  if (ctx.requestId) out.request_id = ctx.requestId;
  if (ctx.traceId) out.trace_id = ctx.traceId;
  if (ctx.spanId) out.span_id = ctx.spanId;
  if (ctx.teamId) out.team_id = ctx.teamId;
  if (ctx.userId) out.user_id = ctx.userId;
  if (ctx.executionId) out.execution_id = ctx.executionId;
  if (ctx.workflowId) out.workflow_id = ctx.workflowId;
  return out;
}

export type Logger = {
  debug: (message: string, fields?: LogFields) => void;
  info: (message: string, fields?: LogFields) => void;
  warn: (message: string, fields?: LogFields, err?: unknown) => void;
  error: (message: string, fields?: LogFields, err?: unknown) => void;
  child: (fields: LogFields) => Logger;
};

function writeLog(
  level: Exclude<LogLevel, "silent">,
  message: string,
  baseFields: LogFields,
  fields?: LogFields,
  err?: unknown,
): void {
  const min = resolveLogLevel();
  if (LEVEL_RANK[level] < LEVEL_RANK[min]) return;
  const ts = new Date().toISOString();
  const merged: LogFields = {
    ...baseFields,
    ...(fields ?? {}),
    ...(err !== undefined ? errorLogFields(err) : {}),
  };
  const entry: LogFields = {
    ts,
    level,
    service: "teams-app",
    msg: String(message),
    ...contextLogFields(),
    ...(redactLogValue(merged) as LogFields),
  };
  let line: string;
  try {
    line = JSON.stringify(entry);
  } catch {
    line = JSON.stringify({
      ts,
      level,
      service: "teams-app",
      msg: String(message),
      log_serialization_error: true,
    });
  }
  if (logObserver) {
    try {
      logObserver(entry, level);
    } catch {
      // Observers must never break logging.
    }
  }
  emit(line, level);
}

export function createLogger(baseFields: LogFields = {}): Logger {
  return {
    debug: (message, fields) => writeLog("debug", message, baseFields, fields),
    info: (message, fields) => writeLog("info", message, baseFields, fields),
    warn: (message, fields, err) => writeLog("warn", message, baseFields, fields, err),
    error: (message, fields, err) => writeLog("error", message, baseFields, fields, err),
    child: (fields) => createLogger({ ...baseFields, ...fields }),
  };
}

export const logger = createLogger();

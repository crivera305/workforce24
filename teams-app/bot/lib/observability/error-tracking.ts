import { randomBytes } from "node:crypto";
import { getObservabilityContext } from "./context.js";
import { logger, redactLogText, errorLogFields } from "./logger.js";
import { metrics } from "./metrics.js";
import { flushSpans } from "./tracing.js";

export type CaptureErrorContext = {
  component?: string;
  message?: string;
  [key: string]: unknown;
};

type SentryConfig = {
  dsn: string;
  endpoint: string;
  publicKey: string;
  environment: string;
};

type SentryFrame = {
  function?: string;
  filename?: string;
  lineno?: number;
  colno?: number;
};

function parseSentryDsn(
  dsn: string,
  env: NodeJS.ProcessEnv = process.env,
): SentryConfig | null {
  const raw = dsn.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const publicKey = decodeURIComponent(url.username || "");
    const parts = url.pathname.split("/").filter(Boolean);
    const projectId = parts.pop();
    if (!publicKey || !projectId) return null;
    const prefix = parts.length ? `/${parts.join("/")}` : "";
    return {
      dsn: raw,
      endpoint: `${url.protocol}//${url.host}${prefix}/api/${projectId}/envelope/`,
      publicKey,
      environment:
        env.SENTRY_ENVIRONMENT?.trim() || env.TEAMS_ENV?.trim() || env.NODE_ENV?.trim() || "production",
    };
  } catch {
    return null;
  }
}

function parseStackFrames(stack: string | undefined): { frames: SentryFrame[] } | undefined {
  if (!stack) return undefined;
  const frames: SentryFrame[] = [];
  for (const line of stack.split("\n").slice(1)) {
    const match = /^\s*at\s+(?:(.+?)\s+\()?([^()\s]+?):(\d+):(\d+)\)?\s*$/.exec(line);
    if (!match) continue;
    const lineno = Number(match[3]);
    const colno = Number(match[4]);
    frames.push({
      function: match[1] || "<anonymous>",
      filename: match[2],
      ...(Number.isFinite(lineno) ? { lineno } : {}),
      ...(Number.isFinite(colno) ? { colno } : {}),
    });
  }
  return frames.length ? { frames: frames.reverse() } : undefined;
}

const pendingSends = new Set<Promise<void>>();

function sendSentryEvent(
  config: SentryConfig,
  err: Error,
  context: CaptureErrorContext,
): void {
  const obs = getObservabilityContext();
  const eventId = randomBytes(16).toString("hex");
  const tags: Record<string, string> = {};
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(context)) {
    if (key === "component" || key === "message" || value === undefined) continue;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      extra[key] = value;
    } else {
      extra[key] = value;
    }
  }
  if (context.component) tags.component = String(context.component);
  if (obs.teamId) tags.team_id = obs.teamId;
  if (obs.executionId) tags.execution_id = obs.executionId;
  if (obs.workflowId) tags.workflow_id = obs.workflowId;
  if (obs.requestId) extra.request_id = extra.request_id ?? obs.requestId;
  if (obs.userId) extra.user_id = extra.user_id ?? obs.userId;

  const stacktrace = parseStackFrames(err.stack);
  const traceId = obs.traceId;
  const spanId = obs.spanId;
  const event: Record<string, unknown> = {
    event_id: eventId,
    timestamp: Date.now() / 1000,
    platform: "node",
    level: "error",
    logger: context.component ? String(context.component) : "teams-app",
    environment: config.environment,
    message: { formatted: redactLogText(String(context.message || err.message || err.name)) },
    exception: {
      values: [
        {
          type: err.name || "Error",
          value: redactLogText(err.message || ""),
          ...(stacktrace ? { stacktrace } : {}),
        },
      ],
    },
    tags,
    extra,
    ...(traceId
      ? {
          contexts: {
            trace: {
              trace_id: traceId,
              ...(spanId ? { span_id: spanId } : {}),
            },
          },
        }
      : {}),
  };

  const eventJson = JSON.stringify(event);
  const envelope = [
    JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString(), dsn: config.dsn }),
    JSON.stringify({ type: "event", length: Buffer.byteLength(eventJson) }),
    eventJson,
  ].join("\n");

  const task = (async () => {
    try {
      const res = await fetch(config.endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/x-sentry-envelope",
          "x-sentry-auth": `Sentry sentry_version=7, sentry_client=teams-app/1.0, sentry_key=${config.publicKey}`,
        },
        body: envelope,
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        logger.warn("Sentry event export failed", {
          endpoint: config.endpoint,
          status: res.status,
        });
      }
    } catch (sendErr) {
      logger.warn("Sentry event export failed", { endpoint: config.endpoint }, sendErr);
    }
  })();
  pendingSends.add(task);
  void task.finally(() => pendingSends.delete(task));
}

/**
 * Record an unexpected error: increment error metrics, emit a structured error
 * log (with secret redaction), and forward to Sentry when `SENTRY_DSN` is set.
 */
export function captureError(err: unknown, context: CaptureErrorContext = {}): void {
  const error = err instanceof Error ? err : new Error(String(err ?? "Unknown error"));
  const component = String(context.component || "teams-app");
  const errorType = error.name || "Error";
  metrics.errorsTotal.inc({ component, type: errorType });

  const { component: _component, message: contextMessage, ...rest } = context;
  const message = redactLogText(String(contextMessage || error.message || "Unhandled error"));
  logger.error(message, { component, ...rest }, error);

  const sentry = parseSentryDsn(process.env.SENTRY_DSN ?? "");
  if (sentry) sendSentryEvent(sentry, error, context);
}

/** Resolve once all in-flight Sentry envelope requests have settled. */
export async function flushErrorTracking(): Promise<void> {
  await Promise.allSettled([...pendingSends]);
}

let processHandlersInstalled = false;

/** Install process-level capture for uncaught exceptions and rejections. */
export function installProcessErrorHandlers(): void {
  if (processHandlersInstalled) return;
  processHandlersInstalled = true;
  process.on("uncaughtException", (err) => {
    captureError(err, { component: "process", message: "Uncaught exception" });
    void Promise.allSettled([flushSpans(), flushErrorTracking()]).finally(() => process.exit(1));
  });
  process.on("unhandledRejection", (reason) => {
    captureError(reason, { component: "process", message: "Unhandled promise rejection" });
  });
}

export { errorLogFields };

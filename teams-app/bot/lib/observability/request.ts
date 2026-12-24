import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  getObservabilityContext,
  normalizeRequestId,
  withObservabilityContext,
  type ObservabilityContext,
} from "./context.js";
import { captureError } from "./error-tracking.js";
import { logger, type LogFields } from "./logger.js";
import { metrics } from "./metrics.js";
import { finishSpan, parseTraceparent, startSpan } from "./tracing.js";

type ResponseMeta = { teamId?: string; userId?: string };
const responseMeta = new WeakMap<ServerResponse, ResponseMeta>();

/** Attach actor metadata for the final request log line. */
export function setResponseObservabilityMeta(
  res: ServerResponse,
  patch: ResponseMeta,
): void {
  responseMeta.set(res, { ...(responseMeta.get(res) ?? {}), ...patch });
}

const DYNAMIC_PARENT_SEGMENTS = new Set([
  "members",
  "workflows",
  "executions",
  "apps",
  "skills",
  "chats",
  "schedules",
  "steps",
  "sessions",
  "users",
]);
const ID_SEGMENT_RE =
  /^(?:EX-\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|chat-\d+[a-z0-9-]*|log-\d+[a-z0-9-]*|[0-9a-f]{16,})$/i;

/**
 * Collapse path parameters to `:id` so Prometheus labels stay bounded and
 * routes group cleanly across teams.
 */
export function normalizeMetricRoute(pathname: string): string {
  let path = pathname || "/";
  path = path.replace(/^\/api\/team\/[^/]+(?=\/|$)/, "/api");
  path = path.replace(/^\/team\/[^/]+(?=\/|$)/, "/team/:teamId");
  if (path.startsWith("/integrations/")) return "/integrations/:app/:asset";
  const segments = path.split("/");
  let previous = "";
  for (let i = 0; i < segments.length; i += 1) {
    const original = segments[i];
    if (!original) {
      previous = "";
      continue;
    }
    if (previous && DYNAMIC_PARENT_SEGMENTS.has(previous)) {
      segments[i] = ":id";
    } else if (ID_SEGMENT_RE.test(original)) {
      segments[i] = ":id";
    }
    previous = original;
  }
  return segments.join("/") || "/";
}

function safePathname(rawUrl: string | undefined): string {
  try {
    return new URL(rawUrl ?? "/", "http://localhost").pathname;
  } catch {
    return "/";
  }
}

const STATIC_ASSET_RE = /\.(?:js|mjs|css|map|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|otf)$/i;

function isQuietRoute(pathname: string): boolean {
  return (
    pathname === "/api/health" ||
    pathname === "/api/metrics" ||
    pathname.startsWith("/integrations/") ||
    pathname.startsWith("/marketplace/v1/") ||
    STATIC_ASSET_RE.test(pathname)
  );
}

/**
 * Wrap an HTTP request with request-id correlation, a server span, access
 * logging, and Prometheus HTTP metrics. Unhandled errors are captured once
 * and rethrown so the caller can send a 500 response.
 */
export async function withRequestObservability(
  req: IncomingMessage,
  res: ServerResponse,
  handler: () => Promise<void>,
): Promise<void> {
  const method = String(req.method || "GET").toUpperCase();
  const pathname = safePathname(req.url);
  const route = normalizeMetricRoute(pathname);
  const startedAt = process.hrtime.bigint();
  const requestId = normalizeRequestId(req.headers["x-request-id"]) ?? randomUUID();
  const inboundTrace = parseTraceparent(req.headers["traceparent"]);
  res.setHeader("x-request-id", requestId);

  const baseContext: ObservabilityContext = { requestId };
  if (inboundTrace) {
    baseContext.traceId = inboundTrace.traceId;
    baseContext.spanId = inboundTrace.spanId;
    baseContext.traceFlags = inboundTrace.traceFlags;
  }

  metrics.httpRequestsInFlight.inc();
  let decremented = false;
  let thrown: unknown;
  let hadError = false;

  try {
    await withObservabilityContext(baseContext, async () => {
      const span = startSpan(
        `HTTP ${method}`,
        {
          "http.request.method": method,
          "http.route": route,
          "url.path": pathname,
        },
        { kind: "server" },
      );
      await withObservabilityContext(
        { traceId: span.traceId, spanId: span.spanId, traceFlags: span.traceFlags },
        async () => {
          try {
            await handler();
          } catch (err) {
            thrown = err;
            hadError = true;
          } finally {
            const status =
              res.headersSent || res.writableEnded ? res.statusCode || 200 : 500;
            const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
            finishSpan(span, hadError ? "error" : "ok", hadError ? thrown : undefined, {
              "http.response.status_code": status,
            });

            metrics.httpRequestsInFlight.dec();
            decremented = true;
            metrics.httpRequestsTotal.inc({ method, route, status: String(status) });
            metrics.httpRequestDurationSeconds.observe(durationMs / 1_000, {
              method,
              route,
            });

            const meta = responseMeta.get(res) ?? {};
            const fields: LogFields = {
              method,
              route,
              status,
              duration_ms: Math.round(durationMs * 100) / 100,
              ...(meta.teamId ? { team_id: meta.teamId } : {}),
              ...(meta.userId ? { user_id: meta.userId } : {}),
            };
            if (hadError) {
              captureError(thrown, {
                component: "ui.http",
                message: "http request failed",
                ...fields,
              });
            } else if (status >= 500) {
              logger.error("http request", fields);
            } else if (status >= 400) {
              logger.warn("http request", fields);
            } else if (isQuietRoute(pathname)) {
              logger.debug("http request", fields);
            } else {
              logger.info("http request", fields);
            }
          }
        },
      );
    });
  } finally {
    if (!decremented) metrics.httpRequestsInFlight.dec();
  }

  if (hadError) throw thrown;
}

export { getObservabilityContext };

import { randomBytes } from "node:crypto";
import {
  getObservabilityContext,
  withObservabilityContext,
  type ObservabilityContext,
} from "./context.js";
import { errorLogFields, logger } from "./logger.js";

export type SpanKind = "internal" | "server" | "client";
export type SpanAttributes = Record<string, string | number | boolean | null | undefined>;
export type TraceContext = { traceId: string; spanId: string; traceFlags: string };

export type Span = {
  name: string;
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  traceFlags: string;
  kind: SpanKind;
  startTimeUnixNano: bigint;
  endTimeUnixNano?: bigint;
  attributes: Record<string, string | number | boolean>;
  status: "ok" | "error";
  errorType?: string;
  errorMessage?: string;
};

const TRACEPARENT_RE =
  /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})(?:-.*)?$/i;
const ZERO_TRACE = "0".repeat(32);
const ZERO_SPAN = "0".repeat(16);

// Offset using hrtime so span timestamps stay monotonic across wall-clock jumps.
const EPOCH_OFFSET_NS = BigInt(Date.now()) * 1_000_000n - process.hrtime.bigint();

function nowUnixNano(): bigint {
  return process.hrtime.bigint() + EPOCH_OFFSET_NS;
}

/** Parse a W3C `traceparent` header. Invalid or zeroed ids return null. */
export function parseTraceparent(raw: unknown): TraceContext | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match = TRACEPARENT_RE.exec(trimmed);
  if (!match) return null;
  const version = match[1].toLowerCase();
  if (version === "ff") return null;
  const traceId = match[2].toLowerCase();
  const spanId = match[3].toLowerCase();
  const traceFlags = match[4].toLowerCase();
  if (traceId === ZERO_TRACE || spanId === ZERO_SPAN) return null;
  return { traceId, spanId, traceFlags };
}

export function formatTraceparent(
  traceId: string,
  spanId: string,
  traceFlags = "01",
): string {
  return `00-${traceId}-${spanId}-${traceFlags}`;
}

function sanitizeAttributes(attributes: SpanAttributes = {}): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || value === null) continue;
    out[key] = value;
  }
  return out;
}

/** Start a span under the currently active trace/span context (or a new trace). */
export function startSpan(
  name: string,
  attributes: SpanAttributes = {},
  opts: { kind?: SpanKind; traceId?: string; parentSpanId?: string; traceFlags?: string } = {},
): Span {
  const current = getObservabilityContext();
  const traceId = opts.traceId ?? current.traceId ?? randomBytes(16).toString("hex");
  const parentSpanId =
    opts.parentSpanId ??
    (current.traceId && current.traceId !== traceId ? undefined : current.spanId);
  const spanId = randomBytes(8).toString("hex");
  const traceFlags = opts.traceFlags ?? current.traceFlags ?? "01";
  return {
    name,
    traceId,
    spanId,
    ...(parentSpanId ? { parentSpanId } : {}),
    traceFlags,
    kind: opts.kind ?? "internal",
    startTimeUnixNano: nowUnixNano(),
    attributes: sanitizeAttributes(attributes),
    status: "ok",
  };
}

export function finishSpan(
  span: Span,
  status: "ok" | "error" = "ok",
  err?: unknown,
  extraAttributes: SpanAttributes = {},
): void {
  if (span.endTimeUnixNano !== undefined) return;
  span.endTimeUnixNano = nowUnixNano();
  span.status = status;
  Object.assign(span.attributes, sanitizeAttributes(extraAttributes));
  if (status === "error" && err !== undefined) {
    if (err instanceof Error) {
      span.errorType = err.name || "Error";
      span.errorMessage = err.message || "";
    } else {
      span.errorType = "Error";
      span.errorMessage = String(err);
    }
  }
  const durationMs =
    Number(span.endTimeUnixNano - span.startTimeUnixNano) / 1_000_000;
  logger.debug("span", {
    span_name: span.name,
    trace_id: span.traceId,
    span_id: span.spanId,
    ...(span.parentSpanId ? { parent_span_id: span.parentSpanId } : {}),
    duration_ms: Math.round(durationMs * 100) / 100,
    span_status: span.status,
    ...span.attributes,
    ...(status === "error" && err !== undefined ? errorLogFields(err) : {}),
  });
  queueSpan(span);
}

/**
 * Run `fn` inside a new span. Nested calls automatically become child spans of
 * the active span; sync throws and rejected promises mark the span as failed.
 */
export function withSpan<T>(
  name: string,
  fn: () => T,
  attributes: SpanAttributes = {},
  kind: SpanKind = "internal",
): T {
  const span = startSpan(name, attributes, { kind });
  const spanContext: ObservabilityContext = {
    traceId: span.traceId,
    spanId: span.spanId,
    traceFlags: span.traceFlags,
  };
  return withObservabilityContext(spanContext, () => {
    let result: T;
    try {
      result = fn();
    } catch (err) {
      finishSpan(span, "error", err);
      throw err;
    }
    if (result && typeof (result as { then?: unknown }).then === "function") {
      return (result as unknown as Promise<T>).then(
        (value) => {
          finishSpan(span, "ok");
          return value;
        },
        (err) => {
          finishSpan(span, "error", err);
          throw err;
        },
      ) as unknown as T;
    }
    finishSpan(span, "ok");
    return result;
  });
}

type SpanExporterConfig = {
  endpoint: string;
  headers: Record<string, string>;
  serviceName: string;
};

function parseOtlpHeaders(raw: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  if (!raw?.trim()) return headers;
  for (const part of raw.split(",")) {
    const index = part.indexOf("=");
    if (index <= 0) continue;
    const key = part.slice(0, index).trim();
    const valueRaw = part.slice(index + 1).trim();
    if (!key) continue;
    try {
      headers[key] = decodeURIComponent(valueRaw);
    } catch {
      headers[key] = valueRaw;
    }
  }
  return headers;
}

function resolveSpanExporter(env: NodeJS.ProcessEnv = process.env): SpanExporterConfig | null {
  const tracesEndpoint = env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?.trim();
  const baseEndpoint = env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  let endpoint = tracesEndpoint || "";
  if (!endpoint && baseEndpoint) {
    endpoint = `${baseEndpoint.replace(/\/+$/, "")}/v1/traces`;
  }
  if (!endpoint) return null;
  return {
    endpoint,
    headers: {
      "content-type": "application/json",
      ...parseOtlpHeaders(env.OTEL_EXPORTER_OTLP_HEADERS),
    },
    serviceName: env.OTEL_SERVICE_NAME?.trim() || "teams-app",
  };
}

function otlpValue(value: string | number | boolean): Record<string, unknown> {
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "number") {
    if (Number.isInteger(value)) return { intValue: String(value) };
    return { doubleValue: value };
  }
  return { stringValue: value };
}

const SPAN_KIND_CODES: Record<SpanKind, number> = {
  internal: 1,
  server: 2,
  client: 3,
};

function spanToOtlp(span: Span): Record<string, unknown> {
  const attributes = Object.entries(span.attributes).map(([key, value]) => ({
    key,
    value: otlpValue(value),
  }));
  return {
    traceId: span.traceId,
    spanId: span.spanId,
    ...(span.parentSpanId ? { parentSpanId: span.parentSpanId } : {}),
    name: span.name,
    kind: SPAN_KIND_CODES[span.kind],
    startTimeUnixNano: span.startTimeUnixNano.toString(),
    endTimeUnixNano: (span.endTimeUnixNano ?? span.startTimeUnixNano).toString(),
    attributes,
    status: {
      code: span.status === "error" ? 2 : 1,
      ...(span.errorMessage ? { message: span.errorMessage } : {}),
    },
  };
}

function buildOtlpPayload(spans: Span[], serviceName: string): Record<string, unknown> {
  const resourceAttributes = [{ key: "service.name", value: { stringValue: serviceName } }];
  return {
    resourceSpans: [
      {
        resource: { attributes: resourceAttributes },
        scopeSpans: [
          {
            scope: { name: "teams-app" },
            spans: spans.map(spanToOtlp),
          },
        ],
      },
    ],
  };
}

const MAX_QUEUED_SPANS = 500;
const FLUSH_THRESHOLD = 50;
const FLUSH_INTERVAL_MS = 2000;

let spanQueue: Span[] = [];
let flushTimer: NodeJS.Timeout | null = null;
let flushChain: Promise<void> = Promise.resolve();

function queueSpan(span: Span): void {
  if (!resolveSpanExporter()) return;
  if (spanQueue.length >= MAX_QUEUED_SPANS) spanQueue.shift();
  spanQueue.push(span);
  if (spanQueue.length >= FLUSH_THRESHOLD) {
    void flushSpans();
    return;
  }
  if (!flushTimer) {
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flushSpans();
    }, FLUSH_INTERVAL_MS);
    flushTimer.unref?.();
  }
}

/** Flush buffered spans to the configured OTLP/HTTP collector. */
export function flushSpans(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  const config = resolveSpanExporter();
  if (!config || spanQueue.length === 0) {
    spanQueue = [];
    return flushChain;
  }
  const batch = spanQueue;
  spanQueue = [];
  const payload = buildOtlpPayload(batch, config.serviceName);
  const send = async (): Promise<void> => {
    try {
      const res = await fetch(config.endpoint, {
        method: "POST",
        headers: config.headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        logger.warn("OTLP trace export failed", {
          endpoint: config.endpoint,
          status: res.status,
          span_count: batch.length,
        });
      }
    } catch (err) {
      logger.warn("OTLP trace export failed", {
        endpoint: config.endpoint,
        span_count: batch.length,
      }, err);
    }
  };
  flushChain = flushChain.then(send, send);
  return flushChain;
}

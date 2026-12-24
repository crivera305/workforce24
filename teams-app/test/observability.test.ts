import assert from "node:assert/strict";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import {
  captureError,
  createLogger,
  flushErrorTracking,
  flushSpans,
  formatTraceparent,
  MetricsRegistry,
  metricsRegistry,
  normalizeMetricRoute,
  parseTraceparent,
  resolveLogLevel,
  setLogSink,
  withObservabilityContext,
  withSpan,
} from "../bot/lib/observability/index.js";

async function withEnv(
  patch: Record<string, string | undefined>,
  fn: () => Promise<void> | void,
): Promise<void> {
  const saved = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(patch)) {
    saved.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    await fn();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function listen(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => handler(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as AddressInfo).port;
  return { server, url: `http://127.0.0.1:${port}` };
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

describe("structured logger", () => {
  it("emits JSON with correlation context and redacts sensitive fields", async () => {
    await withEnv({ TEAMS_LOG_LEVEL: "debug" }, () => {
      const lines: Array<{ line: string; level: string }> = [];
      setLogSink((line, level) => lines.push({ line, level }));
      try {
        const log = createLogger({ component: "unit" }).child({ subcomponent: "logger" });
        withObservabilityContext(
          {
            requestId: "req-123",
            traceId: "a".repeat(32),
            spanId: "b".repeat(16),
            teamId: "1",
            userId: "alice",
          },
          () => {
            log.info("hello", {
              route: "/api/example",
              authorization: "Bearer super-secret",
              nested: { password: "hunter2", api_key: "k-123", ok: true },
            });
            log.error("failed", { component: "unit" }, new Error("boom"));
          },
        );

        assert.equal(lines.length, 2);
        const info = JSON.parse(lines[0].line) as Record<string, unknown>;
        assert.equal(info.level, "info");
        assert.equal(lines[0].level, "info");
        assert.equal(info.service, "teams-app");
        assert.equal(info.msg, "hello");
        assert.equal(info.component, "unit");
        assert.equal(info.subcomponent, "logger");
        assert.equal(info.request_id, "req-123");
        assert.equal(info.trace_id, "a".repeat(32));
        assert.equal(info.span_id, "b".repeat(16));
        assert.equal(info.team_id, "1");
        assert.equal(info.user_id, "alice");
        assert.ok(typeof info.ts === "string" && !Number.isNaN(Date.parse(info.ts)));
        assert.equal(info.authorization, "[REDACTED]");
        assert.deepEqual(info.nested, {
          password: "[REDACTED]",
          api_key: "[REDACTED]",
          ok: true,
        });

        const err = JSON.parse(lines[1].line) as Record<string, unknown>;
        assert.equal(err.level, "error");
        assert.equal(lines[1].level, "error");
        assert.equal(err.component, "unit");
        assert.equal(err.error_name, "Error");
        assert.match(String(err.error_message), /boom/);
      } finally {
        setLogSink(null);
      }
    });
  });

  it("filters by TEAMS_LOG_LEVEL", async () => {
    await withEnv({ TEAMS_LOG_LEVEL: "warn" }, () => {
      const lines: string[] = [];
      setLogSink((line) => lines.push(line));
      try {
        const log = createLogger();
        log.debug("debug message");
        log.info("info message");
        log.warn("warn message");
        log.error("error message");
        const parsed = lines.map((line) => JSON.parse(line) as { msg: string });
        assert.deepEqual(
          parsed.map((entry) => entry.msg),
          ["warn message", "error message"],
        );
      } finally {
        setLogSink(null);
      }
    });
    assert.equal(resolveLogLevel({ TEAMS_LOG_LEVEL: "trace" }), "debug");
    assert.equal(resolveLogLevel({ TEAMS_LOG_LEVEL: "fatal" }), "error");
    assert.equal(resolveLogLevel({ TEAMS_LOG_LEVEL: "nonsense" }), "info");
    assert.equal(resolveLogLevel({}), "info");
  });
});

describe("metrics registry", () => {
  it("renders Prometheus counters, gauges, and histograms", () => {
    const registry = new MetricsRegistry();
    const requests = registry.counter("test_requests_total", "Requests.", ["method", "route"]);
    requests.inc({ method: "GET", route: '/a"b\n' });
    requests.inc({ method: "GET", route: '/a"b\n' }, 2);

    const duration = registry.histogram("test_duration_seconds", "Duration.", ["route"], [0.5, 1]);
    duration.observe(0.25, { route: "/x" });
    duration.observe(2, { route: "/x" });

    const gauge = registry.gauge("test_gauge", "Gauge.");
    gauge.set(42);
    gauge.dec();
    gauge.inc({}, 4);

    const text = registry.render();
    assert.match(text, /# HELP test_requests_total Requests\./);
    assert.match(text, /# TYPE test_requests_total counter/);
    assert.match(text, /test_requests_total\{method="GET",route="\/a\\"b\\n"\} 3/);
    assert.match(text, /test_duration_seconds_bucket\{route="\/x",le="0\.5"\} 1/);
    assert.match(text, /test_duration_seconds_bucket\{route="\/x",le="1"\} 1/);
    assert.match(text, /test_duration_seconds_bucket\{route="\/x",le="\+Inf"\} 2/);
    assert.match(text, /test_duration_seconds_sum\{route="\/x"\} 2\.25/);
    assert.match(text, /test_duration_seconds_count\{route="\/x"\} 2/);
    assert.match(text, /test_gauge 45/);
    assert.throws(() => registry.counter("test_gauge", "duplicate"), /already registered/);
  });

  it("normalizes dynamic route segments for bounded label cardinality", () => {
    assert.equal(
      normalizeMetricRoute("/api/team/1/members/ceo/chats/chat-123/messages"),
      "/api/members/:id/chats/:id/messages",
    );
    assert.equal(
      normalizeMetricRoute("/api/team/my-team/executions/EX-00042"),
      "/api/executions/:id",
    );
    assert.equal(
      normalizeMetricRoute("/api/workflows/abc-123/steps/step-1/test"),
      "/api/workflows/:id/steps/:id/test",
    );
    assert.equal(normalizeMetricRoute("/team/1/onboarding"), "/team/:teamId/onboarding");
    assert.equal(normalizeMetricRoute("/api/health"), "/api/health");
    assert.equal(
      normalizeMetricRoute("/marketplace/v1/apps/github"),
      "/marketplace/v1/apps/:id",
    );
  });

  it("exposes process gauges in the default registry", () => {
    const text = metricsRegistry.render();
    assert.match(text, /teams_process_resident_memory_bytes \d+/);
    assert.match(text, /teams_process_uptime_seconds [\d.]+/);
    assert.match(text, /teams_nodejs_info\{version="[^"]+"\} 1/);
  });
});

describe("tracing", () => {
  it("parses and formats W3C traceparent headers", () => {
    const traceId = "1".repeat(32);
    const spanId = "2".repeat(16);
    assert.deepEqual(parseTraceparent(formatTraceparent(traceId, spanId, "01")), {
      traceId,
      spanId,
      traceFlags: "01",
    });
    assert.equal(parseTraceparent("not-a-traceparent"), null);
    assert.equal(parseTraceparent(`00-${"0".repeat(32)}-${spanId}-01`), null);
    assert.equal(parseTraceparent(`00-${traceId}-${"0".repeat(16)}-01`), null);
    assert.equal(parseTraceparent(`ff-${traceId}-${spanId}-01`), null);
    assert.equal(parseTraceparent(undefined), null);
  });

  it("links parent/child spans and exports OTLP JSON when configured", async () => {
    const received: Array<{
      url?: string;
      headers: Record<string, string | string[] | undefined>;
      body: Record<string, unknown>;
    }> = [];
    const { server, url } = await listen((req, res) => {
      let body = "";
      req.on("data", (chunk: Buffer | string) => {
        body += String(chunk);
      });
      req.on("end", () => {
        received.push({
          url: req.url,
          headers: req.headers,
          body: JSON.parse(body) as Record<string, unknown>,
        });
        res.writeHead(200, { "content-type": "application/json" });
        res.end("{}");
      });
    });
    try {
      await withEnv(
        {
          OTEL_EXPORTER_OTLP_ENDPOINT: url,
          OTEL_EXPORTER_OTLP_HEADERS: "x-test-header=abc",
          TEAMS_LOG_LEVEL: "silent",
        },
        async () => {
          const value = await withSpan(
            "parent",
            async () => {
              await new Promise((resolve) => setTimeout(resolve, 1));
              return withSpan(
                "child",
                async () => {
                  await new Promise((resolve) => setTimeout(resolve, 1));
                  return "ok";
                },
                { "child.attr": 7, "child.flag": true },
              );
            },
            { "parent.attr": "x" },
          );
          assert.equal(value, "ok");
          await assert.rejects(async () => {
            await withSpan("failing", async () => {
              throw new Error("boom");
            });
          });
          await flushSpans();
        },
      );

      assert.equal(received.length, 1);
      assert.equal(received[0].url, "/v1/traces");
      assert.equal(received[0].headers["x-test-header"], "abc");
      assert.match(String(received[0].headers["content-type"]), /application\/json/);
      const resourceSpans = received[0].body.resourceSpans as Array<Record<string, unknown>>;
      const scopeSpans = resourceSpans[0].scopeSpans as Array<Record<string, unknown>>;
      const spans = scopeSpans[0].spans as Array<Record<string, unknown>>;
      assert.equal(spans.length, 3);

      const parent = spans.find((span) => span.name === "parent");
      const child = spans.find((span) => span.name === "child");
      const failing = spans.find((span) => span.name === "failing");
      assert.ok(parent && child && failing);
      assert.equal(parent.traceId, child.traceId);
      assert.match(String(failing.traceId), /^[0-9a-f]{32}$/);
      assert.equal(failing.parentSpanId, undefined);
      assert.equal(child.parentSpanId, parent.spanId);
      assert.equal(parent.parentSpanId, undefined);
      assert.equal(parent.kind, 1);
      assert.equal(parent.status && (parent.status as { code: number }).code, 1);
      assert.equal(failing.status && (failing.status as { code: number }).code, 2);
      const childAttrs = child.attributes as Array<{ key: string; value: Record<string, unknown> }>;
      assert.equal(childAttrs.find((attr) => attr.key === "child.attr")?.value.intValue, "7");
      assert.equal(childAttrs.find((attr) => attr.key === "child.flag")?.value.boolValue, true);
      assert.match(String(parent.startTimeUnixNano), /^\d+$/);
    } finally {
      await closeServer(server);
    }
  });
});

describe("error tracking", () => {
  it("captures structured errors and forwards Sentry envelopes when SENTRY_DSN is set", async () => {
    const received: Array<{
      url?: string;
      headers: Record<string, string | string[] | undefined>;
      body: string;
    }> = [];
    const { server, url } = await listen((req, res) => {
      let body = "";
      req.on("data", (chunk: Buffer | string) => {
        body += String(chunk);
      });
      req.on("end", () => {
        received.push({ url: req.url, headers: req.headers, body });
        res.writeHead(200, { "content-type": "application/json" });
        res.end("{}");
      });
    });
    try {
      await withEnv(
        {
          SENTRY_DSN: `${url.replace("://", "://publickey@")}/42`,
          TEAMS_LOG_LEVEL: "silent",
        },
        async () => {
          withObservabilityContext(
            {
              requestId: "req-error-1",
              traceId: "c".repeat(32),
              spanId: "d".repeat(16),
              teamId: "1",
            },
            () => {
              captureError(new Error("boom"), {
                component: "unit.test",
                message: "unit failure",
                extra_field: "x",
              });
            },
          );
          await flushErrorTracking();
        },
      );

      assert.equal(received.length, 1);
      assert.equal(received[0].url, "/api/42/envelope/");
      assert.match(String(received[0].headers["x-sentry-auth"]), /sentry_key=publickey/);
      assert.match(String(received[0].headers["x-sentry-auth"]), /sentry_version=7/);
      const lines = received[0].body.split("\n");
      assert.ok(lines.length >= 3);
      const envelopeHeader = JSON.parse(lines[0]) as Record<string, unknown>;
      assert.ok(typeof envelopeHeader.event_id === "string");
      assert.ok(typeof envelopeHeader.dsn === "string");
      const itemHeader = JSON.parse(lines[1]) as Record<string, unknown>;
      assert.equal(itemHeader.type, "event");
      assert.ok(typeof itemHeader.length === "number");
      const event = JSON.parse(lines[2]) as Record<string, unknown>;
      assert.equal(event.event_id, envelopeHeader.event_id);
      const exception = event.exception as { values: Array<Record<string, unknown>> };
      assert.equal(exception.values[0].type, "Error");
      assert.equal(exception.values[0].value, "boom");
      const tags = event.tags as Record<string, string>;
      assert.equal(tags.component, "unit.test");
      assert.equal(tags.team_id, "1");
      const extra = event.extra as Record<string, unknown>;
      assert.equal(extra.request_id, "req-error-1");
      assert.equal(extra.extra_field, "x");
      const contexts = event.contexts as { trace: Record<string, string> };
      assert.equal(contexts.trace.trace_id, "c".repeat(32));
      assert.equal(contexts.trace.span_id, "d".repeat(16));
      assert.match(metricsRegistry.render(), /teams_errors_total\{component="unit\.test",type="Error"\} 1/);
    } finally {
      await closeServer(server);
    }
  });
});

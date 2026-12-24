import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  loginUi,
  startUiServer,
  waitForHealthy,
} from "./ui-server-support.js";

async function waitFor<T>(
  probe: () => T | null | undefined | false,
  timeoutMs = 3000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: T | null | undefined | false = probe();
  while (!last && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    last = probe();
  }
  assert.ok(last, "condition was not met before timeout");
  return last;
}

describe("observability UI integration", () => {
  it("propagates request ids, logs structured requests, and serves protected Prometheus metrics", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-obs-ui-"));
    const server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
      env: {
        TEAMS_LOG_LEVEL: "info",
        TEAMS_METRICS_TOKEN: "metrics-secret-token",
      },
    });
    const base = `http://127.0.0.1:${server.port}`;
    try {
      await waitForHealthy(server);

      // Metrics require a portal session or the bearer token.
      const unauthMetrics = await fetch(`${base}/api/metrics`);
      assert.equal(unauthMetrics.status, 401);
      const wrongToken = await fetch(`${base}/api/metrics`, {
        headers: { authorization: "Bearer wrong-token" },
      });
      assert.equal(wrongToken.status, 401);

      const health = await fetch(`${base}/api/health`);
      assert.equal(health.status, 200);
      const generatedId = health.headers.get("x-request-id");
      assert.match(String(generatedId), /^[0-9a-f-]{36}$/i);

      const cookie = await loginUi(server.port);
      const traceId = "e".repeat(32);
      const inboundSpan = "f".repeat(16);
      const apiRes = await fetch(`${base}/api/team/1/team-settings`, {
        headers: {
          cookie,
          "x-request-id": "req-obs-1",
          traceparent: `00-${traceId}-${inboundSpan}-01`,
        },
      });
      assert.equal(apiRes.status, 200);
      assert.equal(apiRes.headers.get("x-request-id"), "req-obs-1");

      const metricsRes = await fetch(`${base}/api/metrics`, { headers: { cookie } });
      assert.equal(metricsRes.status, 200);
      assert.match(
        String(metricsRes.headers.get("content-type")),
        /^text\/plain; version=0\.0\.4/,
      );
      const metricsBody = await metricsRes.text();
      assert.match(metricsBody, /# TYPE teams_http_requests_total counter/);
      assert.match(
        metricsBody,
        /teams_http_requests_total\{method="GET",route="\/api\/team-settings",status="200"\} 1/,
      );
      assert.match(metricsBody, /teams_process_resident_memory_bytes \d+/);

      const bearerMetrics = await fetch(`${base}/api/metrics`, {
        headers: { authorization: "Bearer metrics-secret-token" },
      });
      assert.equal(bearerMetrics.status, 200);
      assert.match(await bearerMetrics.text(), /teams_http_requests_total/);

      const logEntry = await waitFor(() => {
        for (const line of server.logs().split("\n")) {
          if (!line.startsWith("{")) continue;
          try {
            const entry = JSON.parse(line) as Record<string, unknown>;
            if (entry.msg === "http request" && entry.request_id === "req-obs-1") {
              return entry;
            }
          } catch {
            // Ignore non-JSON lines emitted by legacy console callers.
          }
        }
        return null;
      });
      assert.equal(logEntry.method, "GET");
      assert.equal(logEntry.route, "/api/team-settings");
      assert.equal(logEntry.status, 200);
      assert.equal(logEntry.trace_id, traceId);
      assert.equal(logEntry.team_id, "1");
      assert.equal(logEntry.user_id, "test-user");
      assert.ok(typeof logEntry.duration_ms === "number");
      assert.ok(typeof logEntry.span_id === "string");
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });
});

import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { renderMetrics } from "../bot/lib/observability/index.js";

/** True when the request carries a valid `TEAMS_METRICS_TOKEN` bearer token. */
export function metricsBearerTokenAuthorized(
  req: IncomingMessage,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const expected = String(env.TEAMS_METRICS_TOKEN ?? "").trim();
  if (!expected) return false;
  const header = String(req.headers.authorization || "");
  const supplied = header.toLowerCase().startsWith("bearer ")
    ? header.slice(7).trim()
    : "";
  if (!supplied) return false;
  const a = createHash("sha256").update(supplied, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

/** Serve Prometheus text exposition metrics. */
export function sendMetricsResponse(res: ServerResponse): void {
  const body = renderMetrics();
  res.writeHead(200, {
    "content-type": "text/plain; version=0.0.4; charset=utf-8",
    "cache-control": "no-store",
    "content-length": String(Buffer.byteLength(body)),
  });
  res.end(body);
}

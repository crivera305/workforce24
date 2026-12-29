/**
 * Lightweight in-memory rate limiting for the local control plane.
 *
 * The portal is single-process and usually loopback-only, so a fixed-window
 * counter is enough to stop runaway clients, accidental loops, and abuse of
 * the expensive routes (LLM turns, TTS synthesis, workflow runs, webhooks).
 */

export type RateLimitDecision =
  | { allowed: true }
  | { allowed: false; retryAfterSec: number };

type Bucket = { count: number; resetAt: number };

export class FixedWindowRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly maxBuckets = 10_000) {}

  consume(key: string, limit: number, windowMs: number, now = Date.now()): RateLimitDecision {
    if (limit <= 0 || windowMs <= 0) return { allowed: true };
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      this.buckets.set(key, bucket);
      if (this.buckets.size > this.maxBuckets) this.prune(now);
    }
    if (bucket.count >= limit) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
      };
    }
    bucket.count += 1;
    return { allowed: true };
  }

  private prune(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
    // Hard cap so a flood of unique keys cannot grow memory without bound.
    const overflow = this.buckets.size - this.maxBuckets;
    if (overflow <= 0) return;
    let removed = 0;
    for (const key of this.buckets.keys()) {
      this.buckets.delete(key);
      removed += 1;
      if (removed >= overflow) break;
    }
  }
}

export const RATE_LIMIT_WINDOW_MS = 60_000;

export type RateLimitRule = {
  id: string;
  limit: number;
  windowMs: number;
  matches: (method: string, pathname: string) => boolean;
};

export type RateLimitCheck = { ruleId: string; retryAfterSec: number };

const TEAM_PREFIX = String.raw`\/api(?:\/team\/[^/]+)?`;
const TTS_PATH_RE = new RegExp(`^${TEAM_PREFIX}\\/tts$`);
const CHAT_MESSAGE_RE = new RegExp(`^${TEAM_PREFIX}\\/members\\/[^/]+\\/chats\\/[^/]+\\/messages$`);
const BUILDER_MESSAGE_RE = new RegExp(
  `^${TEAM_PREFIX}\\/builder\\/sessions\\/[^/]+\\/(?:message|browser\\/handoff)$`,
);
const WORKFLOW_RUN_RE = new RegExp(`^${TEAM_PREFIX}\\/workflows\\/[^/]+\\/(?:run|assist)$`);
const WORKFLOW_STEP_TEST_RE = new RegExp(`^${TEAM_PREFIX}\\/workflows\\/[^/]+\\/steps\\/[^/]+\\/test$`);
const CATALOG_WORKFLOW_ASSIST_RE = new RegExp(`^${TEAM_PREFIX}\\/catalog\\/workflows\\/[^/]+\\/assist$`);
const SCHEDULE_RUN_RE = new RegExp(`^${TEAM_PREFIX}\\/members\\/[^/]+\\/schedules\\/[^/]+\\/run$`);
const WEBHOOK_PATH_RE = /^\/api\/webhooks(?:\/|$)/;

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function apiRateLimitRules(env: NodeJS.ProcessEnv = process.env): RateLimitRule[] {
  const apiMax = positiveInt(env.TEAMS_RATE_LIMIT_API_PER_MIN, 600);
  const ttsMax = positiveInt(env.TEAMS_RATE_LIMIT_TTS_PER_MIN, 30);
  const turnsMax = positiveInt(env.TEAMS_RATE_LIMIT_TURNS_PER_MIN, 120);
  const webhooksMax = positiveInt(env.TEAMS_RATE_LIMIT_WEBHOOKS_PER_MIN, 120);
  const post = (method: string) => method === "POST";
  return [
    {
      id: "webhooks",
      limit: webhooksMax,
      windowMs: RATE_LIMIT_WINDOW_MS,
      matches: (method, pathname) => post(method) && WEBHOOK_PATH_RE.test(pathname),
    },
    {
      id: "tts",
      limit: ttsMax,
      windowMs: RATE_LIMIT_WINDOW_MS,
      matches: (method, pathname) => post(method) && TTS_PATH_RE.test(pathname),
    },
    {
      id: "turns",
      limit: turnsMax,
      windowMs: RATE_LIMIT_WINDOW_MS,
      matches: (method, pathname) =>
        post(method) &&
        (CHAT_MESSAGE_RE.test(pathname) ||
          BUILDER_MESSAGE_RE.test(pathname) ||
          WORKFLOW_RUN_RE.test(pathname) ||
          WORKFLOW_STEP_TEST_RE.test(pathname) ||
          CATALOG_WORKFLOW_ASSIST_RE.test(pathname) ||
          SCHEDULE_RUN_RE.test(pathname)),
    },
    {
      id: "api",
      limit: apiMax,
      windowMs: RATE_LIMIT_WINDOW_MS,
      // Health checks and Prometheus scrapes must never be throttled.
      matches: (_method, pathname) =>
        pathname.startsWith("/api/") &&
        pathname !== "/api/health" &&
        pathname !== "/api/metrics",
    },
  ];
}

/** Consume one slot from every matching rule; returns the first exceeded rule. */
export function checkRequestRateLimit(
  limiter: FixedWindowRateLimiter,
  rules: RateLimitRule[],
  method: string,
  pathname: string,
  clientKey: string,
  now = Date.now(),
): RateLimitCheck | null {
  const upperMethod = method.toUpperCase();
  for (const rule of rules) {
    if (!rule.matches(upperMethod, pathname)) continue;
    const decision = limiter.consume(
      `${rule.id}:${clientKey}`,
      rule.limit,
      rule.windowMs,
      now,
    );
    if (!decision.allowed) {
      return { ruleId: rule.id, retryAfterSec: decision.retryAfterSec };
    }
  }
  return null;
}

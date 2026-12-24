import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Request-scoped observability correlation data. Propagated through
 * AsyncLocalStorage so every log line, metric point, and span emitted while
 * handling a request or background task can be tied back together.
 */
export type ObservabilityContext = {
  requestId?: string;
  traceId?: string;
  spanId?: string;
  traceFlags?: string;
  teamId?: string;
  userId?: string;
  executionId?: string;
  workflowId?: string;
};

const storage = new AsyncLocalStorage<ObservabilityContext>();

export function getObservabilityContext(): ObservabilityContext {
  return storage.getStore() ?? {};
}

/** Run `fn` with `patch` merged into the current observability context. */
export function withObservabilityContext<T>(
  patch: ObservabilityContext,
  fn: () => T,
): T {
  const next: ObservabilityContext = { ...(storage.getStore() ?? {}) };
  for (const key of Object.keys(patch) as Array<keyof ObservabilityContext>) {
    const value = patch[key];
    if (value !== undefined) next[key] = value;
  }
  return storage.run(next, fn);
}

/** Accept a caller-supplied `x-request-id` only when it is a safe short token. */
export function normalizeRequestId(raw: unknown): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128) return null;
  if (!/^[A-Za-z0-9._:-]+$/.test(trimmed)) return null;
  return trimmed;
}

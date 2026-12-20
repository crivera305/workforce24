import { expandCumulativeCostsToDeltas } from "../ai-analytics.js";
import type { ExecutionRecord, ExecutionState } from "../types.js";
import type { ExecutionModelUsage, StoredExecutionSummary } from "../types.js";

function isActiveStatus(status: string | undefined): boolean {
  const s = String(status || "").toLowerCase();
  return s === "running" || s === "queued" || s === "pending" || s === "";
}

function deriveTerminalStatusFromEvents(
  currentStatus: string | undefined,
  events: Array<{ type?: string }>,
): "completed" | "failed" | null {
  if (!isActiveStatus(currentStatus)) return null;
  const types = events.map((e) => String(e.type || ""));
  if (types.includes("step-failed") || types.includes("webhook-failed")) {
    return "failed";
  }
  if (types.includes("webhook-completed")) {
    return "completed";
  }
  const stepEvents = types.filter(
    (t) => t === "step-succeeded" || t === "step-failed" || t === "step-skipped",
  );
  if (
    stepEvents.length > 0 &&
    stepEvents.every((t) => t === "step-succeeded" || t === "step-skipped")
  ) {
    return "completed";
  }
  return null;
}

export function memberIdFromConfigRef(ref: string | undefined | null): string | null {
  if (!ref) return null;
  const match = ref.match(/(?:^|\/)members\/([^/]+)\//);
  return match?.[1] ?? null;
}

/**
 * Compute pre-aggregated summary metrics for one execution from its record,
 * state, and events. Called on write and during one-time disk backfill.
 */
export function computeExecutionMetrics(args: {
  execution: ExecutionRecord;
  state?: ExecutionState | null;
  events: Array<{ id?: string; type?: string; at?: string; payload?: Record<string, unknown> | null }>;
  scheduleMemberId?: string | null;
  fallbackWorkflowStepCount?: number;
  soleWorkflowMemberId?: string | null;
}): StoredExecutionSummary {
  const { execution, state, events } = args;

  let memberIdFromEvents: string | null = null;
  for (const ev of events) {
    const p = (ev.payload ?? null) as Record<string, unknown> | null;
    if (typeof p?.member_id === "string" && p.member_id.trim()) {
      memberIdFromEvents = p.member_id.trim();
      break;
    }
  }

  const resolvedMemberId =
    memberIdFromConfigRef(execution.config_ref) ||
    (typeof args.scheduleMemberId === "string" && args.scheduleMemberId.trim()
      ? args.scheduleMemberId.trim()
      : null) ||
    memberIdFromEvents ||
    (typeof args.soleWorkflowMemberId === "string" && args.soleWorkflowMemberId.trim()
      ? args.soleWorkflowMemberId.trim()
      : null) ||
    null;

  const stepEvents = events.filter(
    (ev) =>
      ev.type === "step-succeeded" ||
      ev.type === "step-failed" ||
      ev.type === "step-skipped",
  );
  const succeeded = stepEvents.filter((ev) => ev.type === "step-succeeded").length;
  const failed = stepEvents.filter((ev) => ev.type === "step-failed").length;
  const skipped = stepEvents.filter((ev) => ev.type === "step-skipped").length;
  const total = stepEvents.length || args.fallbackWorkflowStepCount || 0;

  const appsSet = new Set<string>();
  for (const ev of stepEvents) {
    const p = (ev.payload ?? {}) as Record<string, unknown>;
    const stType = String(p.step_type ?? p.type ?? "");
    if (stType && stType !== "ai" && stType !== "prompt" && stType !== "transform") {
      appsSet.add((stType.split(".")[0] || stType).toUpperCase());
    }
  }

  const startMs = Date.parse(execution.created_at);
  const endIso =
    typeof state?.updated_at === "string" && state.updated_at
      ? state.updated_at
      : execution.created_at;
  const endMs = Date.parse(endIso);
  const durationMs =
    Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs ? endMs - startMs : null;

  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let costUsd = 0;
  let hasCost = false;
  const rawProviderCosts: Array<number | null> = [];
  const otherCosts: number[] = [];
  const modelUsage = new Map<string, ExecutionModelUsage>();

  for (const ev of events) {
    const p = (ev.payload ?? {}) as Record<string, unknown>;
    const a = (p.analytics ?? null) as Record<string, unknown> | null;
    if (!a) continue;
    const usage =
      a.usage && typeof a.usage === "object" ? (a.usage as Record<string, unknown>) : a;
    const inTok = Number(usage.input_tokens ?? usage.inputTokens ?? 0) || 0;
    const outTok = Number(usage.output_tokens ?? usage.outputTokens ?? 0) || 0;
    const cacheRead = Number(usage.cache_read_tokens ?? usage.cacheReadTokens ?? 0) || 0;
    const cacheWrite = Number(usage.cache_write_tokens ?? usage.cacheWriteTokens ?? 0) || 0;
    const usageTotal = Number(usage.total_tokens ?? usage.totalTokens ?? 0) || 0;
    const stepTokens = usageTotal || inTok + outTok + cacheRead + cacheWrite;
    inputTokens += inTok;
    outputTokens += outTok;
    totalTokens += stepTokens;

    const model = String(a.model ?? "").trim();
    if (model) {
      const provider = String(a.provider ?? "").trim() || "unknown";
      const key = `${provider}\0${model}`;
      const cur = modelUsage.get(key) || { model, provider, steps: 0, tokens: 0 };
      cur.steps += 1;
      cur.tokens += stepTokens;
      modelUsage.set(key, cur);
    }

    const stepCost = Number(a.cost_usd ?? a.costUsd ?? NaN);
    const costSource = String(a.cost_source ?? a.costSource ?? "unavailable");
    if (Number.isFinite(stepCost) && stepCost >= 0) {
      if (costSource === "provider") rawProviderCosts.push(stepCost);
      else otherCosts.push(stepCost);
    } else if (costSource === "provider") {
      rawProviderCosts.push(null);
    }
  }

  for (const c of expandCumulativeCostsToDeltas(rawProviderCosts)) {
    if (typeof c === "number") {
      costUsd += c;
      hasCost = true;
    }
  }
  for (const c of otherCosts) {
    costUsd += c;
    hasCost = true;
  }

  const diskStatus =
    typeof state?.status === "string" && state.status ? String(state.status) : execution.status;
  const derived = deriveTerminalStatusFromEvents(diskStatus, events);
  const status = (derived || diskStatus) as ExecutionRecord["status"];

  return {
    ...execution,
    status,
    updated_at: endIso,
    member_id: resolvedMemberId,
    duration_ms: durationMs,
    steps: { total, succeeded, failed, skipped },
    apps: Array.from(appsSet),
    event_count: events.length,
    tokens: {
      input: inputTokens,
      output: outputTokens,
      total: totalTokens || inputTokens + outputTokens,
    },
    cost_usd: hasCost ? Number(costUsd.toFixed(6)) : null,
    models: [...modelUsage.values()].sort((a, b) => b.tokens - a.tokens || b.steps - a.steps),
  };
}

import type { ModelProvider } from "./types.js";

export type TokenUsageCounts = {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
};

export type AiStepAnalytics = {
  provider: ModelProvider;
  model: string;
  usage: TokenUsageCounts;
  /** USD cost for this step, or null when unavailable. */
  cost_usd: number | null;
  /**
   * "provider" when billed cost came directly from the provider/SDK,
   * "estimated" when derived from model token pricing,
   * "unavailable" when neither is available.
   */
  cost_source: "provider" | "estimated" | "unavailable";
  duration_ms?: number;
};

type ModelRatePerMillion = {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
};

/**
 * Approximate USD per 1M tokens for fallback cost estimation when a provider
 * returns token counts without billed dollar cost.
 */
const MODEL_RATES: Array<{ match: RegExp; rate: ModelRatePerMillion }> = [
  // Anthropic Claude
  { match: /claude[-_.]?(?:opus[-_.]?4|4[-_.]?opus)/i, rate: { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 } },
  { match: /claude[-_.]?(?:sonnet[-_.]?4|4[-_.]?sonnet|3[-_.]?7[-_.]?sonnet|3[-_.]?5[-_.]?sonnet)/i, rate: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 } },
  { match: /claude[-_.]?(?:haiku[-_.]?4|4[-_.]?haiku|3[-_.]?5[-_.]?haiku)/i, rate: { input: 0.8, output: 4, cacheRead: 0.08, cacheWrite: 1 } },
  // OpenAI
  { match: /^gpt-5(?:-pro)?/i, rate: { input: 1.25, output: 10, cacheRead: 0.125 } },
  { match: /^gpt-5-mini/i, rate: { input: 0.25, output: 2, cacheRead: 0.025 } },
  { match: /^gpt-4\.1-mini/i, rate: { input: 0.4, output: 1.6, cacheRead: 0.1 } },
  { match: /^gpt-4\.1-nano/i, rate: { input: 0.1, output: 0.4, cacheRead: 0.025 } },
  { match: /^gpt-4\.1/i, rate: { input: 2, output: 8, cacheRead: 0.5 } },
  { match: /^gpt-4o-mini/i, rate: { input: 0.15, output: 0.6, cacheRead: 0.075 } },
  { match: /^gpt-4o/i, rate: { input: 2.5, output: 10, cacheRead: 1.25 } },
  { match: /^o3-mini/i, rate: { input: 1.1, output: 4.4, cacheRead: 0.55 } },
  { match: /^o3\b/i, rate: { input: 2, output: 8, cacheRead: 0.5 } },
  { match: /^o4-mini/i, rate: { input: 1.1, output: 4.4, cacheRead: 0.275 } },
  // DeepSeek (approximate pay-as-you-go rates)
  { match: /^deepseek/i, rate: { input: 0.28, output: 0.42, cacheRead: 0.028 } },
  // Gemini / Grok
  { match: /gemini[-_.]?2\.5[-_.]?pro/i, rate: { input: 1.25, output: 10, cacheRead: 0.3125 } },
  { match: /gemini[-_.]?2\.5[-_.]?flash/i, rate: { input: 0.15, output: 0.6, cacheRead: 0.0375 } },
  { match: /grok[-_.]?4/i, rate: { input: 3, output: 15, cacheRead: 0.75 } },
];

export function emptyTokenUsage(): TokenUsageCounts {
  return {
    input_tokens: 0,
    output_tokens: 0,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    reasoning_tokens: 0,
    total_tokens: 0,
  };
}

export function normalizeTokenUsage(raw?: Partial<TokenUsageCounts> | null): TokenUsageCounts {
  const input_tokens = Math.max(0, Math.round(Number(raw?.input_tokens) || 0));
  const output_tokens = Math.max(0, Math.round(Number(raw?.output_tokens) || 0));
  const cache_read_tokens = Math.max(0, Math.round(Number(raw?.cache_read_tokens) || 0));
  const cache_write_tokens = Math.max(0, Math.round(Number(raw?.cache_write_tokens) || 0));
  const reasoning_tokens = Math.max(0, Math.round(Number(raw?.reasoning_tokens) || 0));
  const computedTotal = input_tokens + output_tokens + cache_read_tokens + cache_write_tokens;
  const total_tokens = Math.max(computedTotal, Math.round(Number(raw?.total_tokens) || 0));
  return {
    input_tokens,
    output_tokens,
    cache_read_tokens,
    cache_write_tokens,
    reasoning_tokens,
    total_tokens,
  };
}

export function estimateCostUsd(model: string, usage: TokenUsageCounts): number | null {
  if (!model || usage.total_tokens <= 0) return null;
  const entry = MODEL_RATES.find((r) => r.match.test(model));
  if (!entry) return null;
  const { rate } = entry;
  const cacheReadRate = rate.cacheRead ?? rate.input * 0.25;
  const cacheWriteRate = rate.cacheWrite ?? rate.input * 1.25;
  const usd =
    (usage.input_tokens * rate.input +
      usage.output_tokens * rate.output +
      usage.cache_read_tokens * cacheReadRate +
      usage.cache_write_tokens * cacheWriteRate) /
    1_000_000;
  return Number(usd.toFixed(6));
}

/** Cursor / SDK billed cost shape (float cents). */
export type UsageCostLike = {
  chargedCents?: number;
  rawCostCents?: number;
};

export function usageCostToUsd(cost: UsageCostLike | null | undefined): number | null {
  if (!cost || typeof cost !== "object") return null;
  const charged = Number(cost.chargedCents);
  const raw = Number(cost.rawCostCents);
  const cents =
    Number.isFinite(charged) && charged > 0 ? charged : Number.isFinite(raw) ? raw : NaN;
  if (!Number.isFinite(cents) || cents < 0) return null;
  return Number((cents / 100).toFixed(6));
}

/**
 * Resolve a per-turn USD cost from Cursor `agent.getUsage()`.
 * Prefer the matching run's cost (per turn). Fall back to agent-level
 * cumulative cost minus the previous watermark so resumed agents don't
 * report a growing total as each step's cost.
 */
export function resolveProviderCostUsd(args: {
  runCost?: UsageCostLike | null;
  agentCost?: UsageCostLike | null;
  previousAgentCostUsd?: number | null;
}): { costUsd: number | null; agentCostUsd: number | null } {
  const runUsd = usageCostToUsd(args.runCost ?? null);
  const agentUsd = usageCostToUsd(args.agentCost ?? null);
  if (runUsd !== null) {
    return { costUsd: runUsd, agentCostUsd: agentUsd };
  }
  if (agentUsd === null) {
    return { costUsd: null, agentCostUsd: null };
  }
  const prev =
    typeof args.previousAgentCostUsd === "number" && Number.isFinite(args.previousAgentCostUsd)
      ? Math.max(0, args.previousAgentCostUsd)
      : 0;
  return {
    costUsd: Number(Math.max(0, agentUsd - prev).toFixed(6)),
    agentCostUsd: agentUsd,
  };
}

/**
 * When a chronological series of provider costs is non-decreasing (agent
 * cumulative totals mistakenly stored per turn), convert to per-turn deltas.
 * Leaves fluctuating/independent costs unchanged.
 */
export function expandCumulativeCostsToDeltas(
  costs: Array<number | null | undefined>,
): Array<number | null> {
  const indexed = costs.map((c, i) => ({
    i,
    v: typeof c === "number" && Number.isFinite(c) && c >= 0 ? c : null,
  }));
  const numeric = indexed.filter((x): x is { i: number; v: number } => x.v !== null);
  if (numeric.length < 2) {
    return costs.map((c) => (typeof c === "number" && Number.isFinite(c) ? c : null));
  }
  for (let i = 1; i < numeric.length; i += 1) {
    if (numeric[i].v + 1e-9 < numeric[i - 1].v) {
      return costs.map((c) => (typeof c === "number" && Number.isFinite(c) ? c : null));
    }
  }
  const sum = numeric.reduce((acc, x) => acc + x.v, 0);
  const last = numeric[numeric.length - 1].v;
  // Triangular double-count: sum of cumulatives >> final cumulative.
  if (!(sum > last * 1.25 + 1e-9)) {
    return costs.map((c) => (typeof c === "number" && Number.isFinite(c) ? c : null));
  }
  const out: Array<number | null> = costs.map(() => null);
  let prev = 0;
  for (const { i, v } of numeric) {
    out[i] = Number(Math.max(0, v - prev).toFixed(6));
    prev = v;
  }
  return out;
}

type LogEntryWithAnalytics = {
  at?: string;
  details?: Record<string, unknown> | null;
  [key: string]: unknown;
};

/**
 * When provider `cost_usd` values on execution logs are agent-cumulative,
 * attach `cost_step_usd` (per-turn delta) and `cost_usd_cumulative` (recorded
 * total) so the UI can show both. Leaves non-cumulative series unchanged.
 */
export function annotateLogAnalyticsWithStepCosts<T extends LogEntryWithAnalytics>(
  logs: T[],
): T[] {
  if (!Array.isArray(logs) || logs.length === 0) return logs;

  const chrono = logs
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => {
      const ta = Date.parse(String(a.entry.at ?? "")) || 0;
      const tb = Date.parse(String(b.entry.at ?? "")) || 0;
      return ta - tb || a.index - b.index;
    });

  const slots: Array<{ logIndex: number; cost: number }> = [];
  const raw: Array<number | null> = [];
  for (const { entry, index } of chrono) {
    const details =
      entry.details && typeof entry.details === "object"
        ? (entry.details as Record<string, unknown>)
        : null;
    const analytics =
      details?.analytics && typeof details.analytics === "object"
        ? (details.analytics as Record<string, unknown>)
        : null;
    if (!analytics) continue;
    const source = String(analytics.cost_source ?? analytics.costSource ?? "unavailable");
    if (source !== "provider") continue;
    const costRaw = Number(analytics.cost_usd ?? analytics.costUsd ?? NaN);
    if (!Number.isFinite(costRaw) || costRaw < 0) continue;
    slots.push({ logIndex: index, cost: costRaw });
    raw.push(costRaw);
  }

  if (slots.length < 2) return logs;

  const deltas = expandCumulativeCostsToDeltas(raw);
  const didExpand = deltas.some(
    (d, i) => d != null && raw[i] != null && Math.abs(d - (raw[i] as number)) > 1e-9,
  );
  if (!didExpand) return logs;

  return logs.map((entry, index) => {
    const slotIdx = slots.findIndex((s) => s.logIndex === index);
    if (slotIdx < 0) return entry;
    const step = deltas[slotIdx];
    const cumulative = raw[slotIdx];
    if (step == null || cumulative == null) return entry;
    const details =
      entry.details && typeof entry.details === "object"
        ? { ...(entry.details as Record<string, unknown>) }
        : {};
    const analytics =
      details.analytics && typeof details.analytics === "object"
        ? { ...(details.analytics as Record<string, unknown>) }
        : {};
    details.analytics = {
      ...analytics,
      cost_step_usd: step,
      cost_usd_cumulative: cumulative,
    };
    return { ...entry, details };
  });
}

export function buildAiAnalytics(args: {
  provider: ModelProvider;
  model: string;
  usage?: Partial<TokenUsageCounts> | null;
  providerCostUsd?: number | null;
  duration_ms?: number;
}): AiStepAnalytics {
  const usage = normalizeTokenUsage(args.usage);
  const providerCost =
    typeof args.providerCostUsd === "number" && Number.isFinite(args.providerCostUsd) && args.providerCostUsd >= 0
      ? Number(args.providerCostUsd.toFixed(6))
      : null;

  let cost_usd: number | null = null;
  let cost_source: AiStepAnalytics["cost_source"] = "unavailable";

  if (providerCost !== null && (providerCost > 0 || usage.total_tokens === 0)) {
    cost_usd = providerCost;
    cost_source = "provider";
  } else {
    const estimated = estimateCostUsd(args.model, usage);
    if (estimated !== null) {
      cost_usd = estimated;
      cost_source = "estimated";
    } else if (providerCost !== null) {
      cost_usd = providerCost;
      cost_source = "provider";
    }
  }

  return {
    provider: args.provider,
    model: args.model || "auto",
    usage,
    cost_usd,
    cost_source,
    ...(args.duration_ms !== undefined ? { duration_ms: args.duration_ms } : {}),
  };
}

export type WorkflowAnalyticsSummary = {
  ai_steps: number;
  usage: TokenUsageCounts;
  cost_usd: number | null;
  cost_source: "provider" | "estimated" | "mixed" | "unavailable";
};

export function sumAiAnalytics(items: Array<AiStepAnalytics | undefined | null>): WorkflowAnalyticsSummary {
  const valid = items.filter((item): item is AiStepAnalytics => Boolean(item));
  const usage = emptyTokenUsage();
  let costTotal = 0;
  let hasCost = false;
  const sources = new Set<AiStepAnalytics["cost_source"]>();

  for (const item of valid) {
    usage.input_tokens += item.usage.input_tokens;
    usage.output_tokens += item.usage.output_tokens;
    usage.cache_read_tokens += item.usage.cache_read_tokens;
    usage.cache_write_tokens += item.usage.cache_write_tokens;
    usage.reasoning_tokens += item.usage.reasoning_tokens;
    usage.total_tokens += item.usage.total_tokens;
    if (typeof item.cost_usd === "number" && Number.isFinite(item.cost_usd)) {
      costTotal += item.cost_usd;
      hasCost = true;
      sources.add(item.cost_source);
    }
  }

  let cost_source: WorkflowAnalyticsSummary["cost_source"] = "unavailable";
  if (hasCost) {
    if (sources.size === 1) {
      const only = [...sources][0];
      cost_source = only === "provider" ? "provider" : "estimated";
    } else {
      cost_source = "mixed";
    }
  }

  return {
    ai_steps: valid.length,
    usage,
    cost_usd: hasCost ? Number(costTotal.toFixed(6)) : null,
    cost_source,
  };
}

export function formatAnalyticsLogLine(analytics: AiStepAnalytics): string {
  const u = analytics.usage;
  const tokenPart =
    u.total_tokens > 0
      ? `${u.total_tokens.toLocaleString("en-US")} tokens (${u.input_tokens.toLocaleString("en-US")} in / ${u.output_tokens.toLocaleString("en-US")} out${
          u.cache_read_tokens > 0 ? ` / ${u.cache_read_tokens.toLocaleString("en-US")} cache read` : ""
        })`
      : "0 tokens reported";
  const costPart =
    analytics.cost_usd !== null
      ? `${analytics.cost_source === "estimated" ? "~" : ""}$${analytics.cost_usd.toFixed(4)}`
      : "cost n/a";
  return `Analytics (${analytics.provider}/${analytics.model}): ${tokenPart} · ${costPart}`;
}

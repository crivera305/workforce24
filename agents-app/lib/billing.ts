import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  PRICING_TIERS,
  TOPUP_PACKS,
  TRIAL_CREDITS,
  TRIAL_MAX_AGENTS,
  defaultWorkspaceBilling,
  getPricingTier,
  getTopupPack,
  intervalMonths,
  isBillingInterval,
  priceCentsFor,
  type BillingInterval,
  type BillingPayment,
  type BillingTierId,
  type PricingTier,
  type SubscriptionStatus,
  type TopupPack,
  type WorkspaceBilling,
} from "./pricing.js";
import {
  listWorkspaces,
  newId,
  pushActivity,
  readWorkspace,
  writeWorkspace,
  type WorkspaceMeta,
} from "./store.js";
import { ApiError, badRequest } from "./http.js";

// ---------------------------------------------------------------------------
// Billing state helpers (pure where possible so they are easy to test)
// ---------------------------------------------------------------------------

export function ensureBilling(meta: WorkspaceMeta): WorkspaceBilling {
  const base = defaultWorkspaceBilling();
  const current = meta.billing && typeof meta.billing === "object" ? meta.billing : base;
  meta.billing = { ...base, ...current };
  if (!Array.isArray(meta.billing.payments)) meta.billing.payments = [];
  if (!Number.isFinite(Number(meta.billing.topup_credits))) meta.billing.topup_credits = 0;
  meta.billing.topup_credits = Math.max(0, Math.floor(Number(meta.billing.topup_credits) || 0));
  return meta.billing;
}

export function isSubscriptionActive(meta: WorkspaceMeta, nowMs: number = Date.now()): boolean {
  const b = ensureBilling(meta);
  if (!b.tier || !b.interval) return false;
  if (b.status !== "active" && b.status !== "trialing" && b.status !== "past_due") return false;
  if (!getPricingTier(b.tier)) return false;
  if (b.current_period_end) {
    const endMs = new Date(b.current_period_end).getTime();
    if (Number.isFinite(endMs) && endMs <= nowMs) return false;
  }
  return true;
}

export type WorkspaceEntitlements = {
  tier: PricingTier | null;
  tier_id: BillingTierId | "trial";
  name: string;
  credits_per_month: number;
  max_agents: number;
  subscribed: boolean;
};

export function effectiveEntitlements(meta: WorkspaceMeta, nowMs: number = Date.now()): WorkspaceEntitlements {
  const b = ensureBilling(meta);
  if (isSubscriptionActive(meta, nowMs)) {
    const tier = getPricingTier(b.tier);
    if (tier) {
      return {
        tier,
        tier_id: tier.id,
        name: tier.name,
        credits_per_month: tier.credits_per_month,
        max_agents: tier.max_agents,
        subscribed: true,
      };
    }
  }
  return {
    tier: null,
    tier_id: "trial",
    name: "Free trial",
    credits_per_month: TRIAL_CREDITS,
    max_agents: TRIAL_MAX_AGENTS,
    subscribed: false,
  };
}

export function maxAgentsForWorkspace(meta: WorkspaceMeta, nowMs: number = Date.now()): number {
  return effectiveEntitlements(meta, nowMs).max_agents;
}

/** Spend credits, consuming plan credits before one-time top-up credits. */
export function chargeCreditsInMeta(meta: WorkspaceMeta, cost: number): void {
  const b = ensureBilling(meta);
  const amount = Math.max(0, Number(cost) || 0);
  const before = Math.max(0, Number(meta.credits) || 0);
  const topupBefore = Math.min(before, Math.max(0, b.topup_credits));
  const nonTopup = Math.max(0, before - topupBefore);
  const fromTopup = Math.max(0, Math.min(topupBefore, amount - Math.min(nonTopup, amount)));
  meta.credits = Math.max(0, before - amount);
  b.topup_credits = Math.max(0, topupBefore - fromTopup);
}

export function addTopupCreditsToMeta(
  meta: WorkspaceMeta,
  credits: number,
  payment: BillingPayment,
): void {
  const b = ensureBilling(meta);
  const amount = Math.max(0, Math.floor(Number(credits) || 0));
  if (!amount) return;
  meta.credits = Math.max(0, Number(meta.credits) || 0) + amount;
  b.topup_credits = Math.max(0, b.topup_credits) + amount;
  recordPayment(meta, payment);
}

function recordPayment(meta: WorkspaceMeta, payment: BillingPayment): boolean {
  const b = ensureBilling(meta);
  if (b.payments.some((p) => p.id === payment.id)) return false;
  b.payments.unshift(payment);
  if (b.payments.length > 50) b.payments.length = 50;
  if (payment.status === "paid") b.last_payment_at = payment.created_at;
  return true;
}

export function addMonths(date: Date, months: number): Date {
  const d = new Date(date.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

function nextMonthIso(baseIso: string | null | undefined, fallbackMs: number): string {
  const base = baseIso ? new Date(baseIso) : new Date(fallbackMs);
  if (!Number.isFinite(base.getTime())) return addMonths(new Date(fallbackMs), 1).toISOString();
  return addMonths(base, 1).toISOString();
}

function unixToIso(value: unknown): string | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(n * 1000).toISOString();
}

function asId(value: unknown): string | null {
  if (typeof value === "string" && value) return value;
  if (value && typeof value === "object" && typeof (value as { id?: unknown }).id === "string") {
    return (value as { id: string }).id;
  }
  return null;
}

const KNOWN_STATUSES: SubscriptionStatus[] = [
  "active",
  "trialing",
  "past_due",
  "canceled",
  "unpaid",
  "incomplete",
  "incomplete_expired",
  "paused",
];

function normalizeSubscriptionStatus(value: unknown): SubscriptionStatus {
  return KNOWN_STATUSES.includes(value as SubscriptionStatus) ? (value as SubscriptionStatus) : "none";
}

type StripeSubscriptionLike = {
  id?: string;
  customer?: string | { id?: string } | null;
  status?: string;
  cancel_at_period_end?: boolean;
  current_period_start?: number;
  current_period_end?: number;
  metadata?: Record<string, string> | null;
};

/**
 * Apply a Stripe-style subscription snapshot to a workspace. Grants a fresh
 * monthly credit allowance when a subscription starts, changes tier, or enters
 * a new billing period. Top-up credits already in the balance are preserved.
 */
export function applySubscriptionToWorkspace(
  meta: WorkspaceMeta,
  sub: StripeSubscriptionLike,
  opts: {
    provider?: "stripe" | "demo";
    tier?: BillingTierId | null;
    interval?: BillingInterval | null;
    nowMs?: number;
  } = {},
): WorkspaceMeta {
  const b = ensureBilling(meta);
  const nowMs = opts.nowMs ?? Date.now();
  const metadata = sub.metadata ?? {};
  const tierId = (opts.tier ?? metadata.tier ?? b.tier) as string | null;
  const tier = getPricingTier(tierId);
  if (!tier) throw badRequest("Unknown billing tier.", "unknown_tier");
  const rawInterval = opts.interval ?? metadata.interval ?? b.interval;
  const interval: BillingInterval = isBillingInterval(rawInterval) ? rawInterval : "monthly";

  const prevActive = isSubscriptionActive(meta, nowMs);
  const prevSubscriptionId = b.subscription_id;
  const prevPeriodStart = b.current_period_start;
  const prevTier = b.tier;
  const prevStatus = b.status;

  const status = normalizeSubscriptionStatus(sub.status ?? "active");
  const subscriptionId = sub.id ?? b.subscription_id;
  const customerId = asId(sub.customer) ?? b.customer_id;
  const periodStart = unixToIso(sub.current_period_start) ?? b.current_period_start ?? new Date(nowMs).toISOString();
  const periodEnd =
    unixToIso(sub.current_period_end) ??
    b.current_period_end ??
    addMonths(new Date(nowMs), intervalMonths(interval)).toISOString();

  b.tier = tier.id;
  b.interval = interval;
  b.status = status;
  b.provider = opts.provider ?? b.provider;
  b.customer_id = customerId;
  b.subscription_id = subscriptionId;
  b.current_period_start = periodStart;
  b.current_period_end = periodEnd;
  b.cancel_at_period_end = Boolean(sub.cancel_at_period_end);

  const isNewOrChanged =
    !prevActive ||
    prevSubscriptionId !== subscriptionId ||
    prevTier !== tier.id ||
    prevPeriodStart !== periodStart;
  const grantsCredits = status === "active" || status === "trialing";
  if (grantsCredits && isNewOrChanged) {
    meta.credits = tier.credits_per_month + Math.max(0, b.topup_credits);
    b.credits_reset_at = nextMonthIso(periodStart, nowMs);
    meta.billing_cycle_start = periodStart;
  } else if (grantsCredits && !b.credits_reset_at) {
    b.credits_reset_at = nextMonthIso(periodStart, nowMs);
  }

  const statusChanged = prevStatus !== status || prevTier !== tier.id || prevIntervalChanged(prevSubscriptionId, subscriptionId);
  if (statusChanged && opts.provider === "stripe") {
    pushActivity(meta, `Subscription ${status} · ${tier.name} (${interval})`);
  }
  meta.billing = b;
  return meta;
}

function prevIntervalChanged(prevSubscriptionId: string | null, nextSubscriptionId: string | null): boolean {
  return Boolean(nextSubscriptionId && prevSubscriptionId !== nextSubscriptionId);
}

/**
 * Grant monthly credits on the workspace's credit anniversary while a
 * subscription is active (monthly, quarterly, or annual). Trial workspaces do not renew.
 */
export function reconcileCreditsIfDue(
  meta: WorkspaceMeta,
  nowMs: number = Date.now(),
): WorkspaceMeta | null {
  const b = ensureBilling(meta);
  if (!isSubscriptionActive(meta, nowMs)) return null;
  const ent = effectiveEntitlements(meta, nowMs);
  if (!ent.tier) return null;
  const resetMs = b.credits_reset_at ? new Date(b.credits_reset_at).getTime() : NaN;
  if (!Number.isFinite(resetMs)) {
    b.credits_reset_at = nextMonthIso(b.current_period_start, nowMs);
    return writeWorkspace(meta);
  }
  if (nowMs < resetMs) return null;

  let next = new Date(resetMs);
  let guard = 0;
  while (next.getTime() <= nowMs && guard < 240) {
    next = addMonths(next, 1);
    guard += 1;
  }
  if (next.getTime() <= nowMs) next = addMonths(new Date(nowMs), 1);

  const previousReset = new Date(resetMs).toISOString();
  b.credits_reset_at = next.toISOString();
  meta.credits = ent.tier.credits_per_month + Math.max(0, b.topup_credits);
  meta.billing_cycle_start = previousReset;
  pushActivity(meta, `Monthly credits renewed (${ent.tier.credits_per_month})`);
  return writeWorkspace(meta);
}

// ---------------------------------------------------------------------------
// Provider + summary
// ---------------------------------------------------------------------------

export type BillingProviderMode = "stripe" | "demo" | "unconfigured";

export function billingProviderMode(): BillingProviderMode {
  if (process.env.STRIPE_SECRET_KEY?.trim()) return "stripe";
  if (process.env.BILLING_DEMO_MODE === "false") return "unconfigured";
  if (process.env.NODE_ENV === "production") return "unconfigured";
  return "demo";
}

export function billingSummary(meta: WorkspaceMeta, nowMs: number = Date.now()) {
  const b = ensureBilling(meta);
  const ent = effectiveEntitlements(meta, nowMs);
  const provider = billingProviderMode();
  const active = ent.subscribed;
  return {
    tier: ent.tier_id,
    tier_name: ent.name,
    paid_tier: b.tier,
    interval: active ? b.interval : null,
    status: active ? b.status : b.status === "canceled" ? "canceled" : "none",
    subscribed: active,
    provider,
    can_manage: provider === "stripe" && Boolean(b.customer_id),
    max_agents: ent.max_agents,
    credits_per_month: ent.credits_per_month,
    credits: meta.credits,
    topup_credits: b.topup_credits,
    credits_reset_at: active ? b.credits_reset_at : null,
    current_period_start: b.current_period_start,
    current_period_end: b.current_period_end,
    cancel_at_period_end: b.cancel_at_period_end,
    payments: b.payments.slice(0, 20),
    pricing: PRICING_TIERS,
    topups: TOPUP_PACKS,
    trial: { credits_per_month: TRIAL_CREDITS, max_agents: TRIAL_MAX_AGENTS },
  };
}

export type BillingSummary = ReturnType<typeof billingSummary>;

// ---------------------------------------------------------------------------
// Stripe REST client (no SDK dependency)
// ---------------------------------------------------------------------------

function stripeSecretKey(): string {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) throw new ApiError(503, "Payments are not configured yet.", "billing_unconfigured");
  return key;
}

function stripeCurrency(): string {
  return (process.env.BILLING_CURRENCY?.trim() || "usd").toLowerCase();
}

export function encodeStripeParams(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  const add = (key: string, value: unknown): void => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) {
      value.forEach((item, i) => add(`${key}[${i}]`, item));
      return;
    }
    if (typeof value === "object") {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) add(`${key}[${k}]`, v);
      return;
    }
    search.append(key, String(value));
  };
  for (const [key, value] of Object.entries(params)) add(key, value);
  return search.toString();
}

async function stripeRequest<T = Record<string, unknown>>(
  method: "GET" | "POST",
  path: string,
  params?: Record<string, unknown>,
): Promise<T> {
  const encoded = params ? encodeStripeParams(params) : "";
  const url = method === "GET" && encoded ? `https://api.stripe.com${path}?${encoded}` : `https://api.stripe.com${path}`;
  const res = await fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${stripeSecretKey()}`,
      "content-type": "application/x-www-form-urlencoded",
      "stripe-version": "2024-06-20",
    },
    body: method === "POST" ? encoded : undefined,
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const msg =
      (json as { error?: { message?: string } } | null)?.error?.message ||
      `Stripe request failed (${res.status}).`;
    console.warn("[agents] Stripe request failed:", msg);
    throw new ApiError(502, msg, "stripe_error");
  }
  return (json ?? {}) as T;
}

export function verifyStripeSignature(
  payload: string,
  header: string | undefined,
  secret: string,
  toleranceSec: number = 300,
): boolean {
  if (!header || !secret) return false;
  let timestamp = "";
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const item = part.trim();
    if (!item) continue;
    const eq = item.indexOf("=");
    if (eq <= 0) continue;
    const key = item.slice(0, eq);
    const value = item.slice(eq + 1);
    if (key === "t") timestamp = value;
    else if (key === "v1") signatures.push(value);
  }
  if (!timestamp || !signatures.length) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;
  if (toleranceSec > 0 && Math.abs(Date.now() / 1000 - ts) > toleranceSec) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest("hex");
  const expectedBuf = Buffer.from(expected);
  for (const sig of signatures) {
    const buf = Buffer.from(sig);
    if (buf.length === expectedBuf.length && timingSafeEqual(buf, expectedBuf)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Checkout + portal
// ---------------------------------------------------------------------------

export type CheckoutInput = {
  kind?: unknown;
  tier?: unknown;
  interval?: unknown;
  pack_id?: unknown;
  packId?: unknown;
};

export type CheckoutResult = {
  url: string;
  demo: boolean;
  meta: WorkspaceMeta;
};

function applyDemoSubscription(meta: WorkspaceMeta, tier: PricingTier, interval: BillingInterval): WorkspaceMeta {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const periodEnd = addMonths(new Date(now), intervalMonths(interval)).toISOString();
  const b = ensureBilling(meta);
  const syntheticSub: StripeSubscriptionLike = {
    id: b.subscription_id && b.provider === "demo" ? b.subscription_id : `demo_sub_${randomBytes(6).toString("hex")}`,
    customer: b.customer_id || `demo_cus_${randomBytes(6).toString("hex")}`,
    status: "active",
    cancel_at_period_end: false,
    current_period_start: Math.floor(now / 1000),
    current_period_end: Math.floor(Date.parse(periodEnd) / 1000),
    metadata: { workspace_id: meta.id, tier: tier.id, interval },
  };
  applySubscriptionToWorkspace(meta, syntheticSub, {
    provider: "demo",
    tier: tier.id,
    interval,
    nowMs: now,
  });
  recordPayment(meta, {
    id: `demo_${newId("pay")}`,
    type: "subscription",
    description: `Workforce24 Agents — ${tier.name} (${interval})`,
    amount_cents: priceCentsFor(tier, interval),
    currency: stripeCurrency(),
    status: "paid",
    tier: tier.id,
    interval,
    credits: tier.credits_per_month,
    created_at: nowIso,
  });
  pushActivity(meta, `Subscribed to ${tier.name} (${interval}) · ${tier.credits_per_month} credits/month`);
  return writeWorkspace(meta);
}

function applyDemoTopup(meta: WorkspaceMeta, pack: TopupPack): WorkspaceMeta {
  const b = ensureBilling(meta);
  const payment: BillingPayment = {
    id: `demo_${newId("pay")}`,
    type: "topup",
    description: `${pack.credits} credits`,
    amount_cents: pack.price_cents,
    currency: stripeCurrency(),
    status: "paid",
    credits: pack.credits,
    created_at: new Date().toISOString(),
  };
  if (!b.payments.some((p) => p.id === payment.id)) {
    addTopupCreditsToMeta(meta, pack.credits, payment);
    pushActivity(meta, `Added ${pack.credits} credits (top-up)`);
    writeWorkspace(meta);
  }
  return meta;
}

function stripeRecurringFor(interval: BillingInterval): { interval: "month" | "year"; interval_count?: number } {
  if (interval === "annual") return { interval: "year" };
  if (interval === "quarterly") return { interval: "month", interval_count: 3 };
  return { interval: "month" };
}

export async function createCheckout(
  meta: WorkspaceMeta,
  input: CheckoutInput,
  opts: { baseUrl: string; email?: string | null },
): Promise<CheckoutResult> {
  const mode = billingProviderMode();
  if (mode === "unconfigured") {
    throw new ApiError(503, "Payments are not configured yet.", "billing_unconfigured");
  }
  const baseUrl = opts.baseUrl.replace(/\/$/, "");
  const b = ensureBilling(meta);
  const kindRaw = String(input.kind ?? "").trim().toLowerCase();
  const packId = String(input.pack_id ?? input.packId ?? "").trim();
  const isTopup = kindRaw === "topup" || Boolean(packId && !input.tier);

  if (isTopup) {
    const pack = getTopupPack(packId);
    if (!pack) throw badRequest("Choose a credit pack.", "unknown_pack");
    if (mode === "demo") {
      const updated = applyDemoTopup(meta, pack);
      return { url: `${baseUrl}/billing?checkout=success&demo=1`, demo: true, meta: updated };
    }
    const customer = b.customer_id && !b.customer_id.startsWith("demo_") ? b.customer_id : null;
    const params: Record<string, unknown> = {
      mode: "payment",
      line_items: [
        {
          price_data: {
            currency: stripeCurrency(),
            unit_amount: pack.price_cents,
            product_data: {
              name: `Workforce24 Agents — ${pack.credits} credits`,
              description: pack.blurb,
            },
          },
          quantity: 1,
        },
      ],
      success_url: `${baseUrl}/billing?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/billing?checkout=canceled`,
      client_reference_id: meta.id,
      metadata: {
        workspace_id: meta.id,
        kind: "topup",
        pack_id: pack.id,
        credits: String(pack.credits),
      },
      allow_promotion_codes: "true",
    };
    if (customer) params.customer = customer;
    else if (opts.email) params.customer_email = opts.email;
    const session = await stripeRequest<{ id?: string; url?: string }>("POST", "/v1/checkout/sessions", params);
    if (!session.url) throw new ApiError(502, "Stripe did not return a checkout URL.", "stripe_error");
    return { url: session.url, demo: false, meta };
  }

  const tier = getPricingTier(String(input.tier ?? "").trim());
  if (!tier) throw badRequest("Choose a plan to continue.", "unknown_tier");
  if (!isBillingInterval(input.interval)) {
    throw badRequest("Choose monthly, quarterly, or annual billing.", "invalid_interval");
  }
  const interval = input.interval;
  if (mode === "demo") {
    const updated = applyDemoSubscription(meta, tier, interval);
    return { url: `${baseUrl}/billing?checkout=success&demo=1`, demo: true, meta: updated };
  }

  const customer = b.customer_id && !b.customer_id.startsWith("demo_") ? b.customer_id : null;
  const params: Record<string, unknown> = {
    mode: "subscription",
    line_items: [
      {
        price_data: {
          currency: stripeCurrency(),
          unit_amount: priceCentsFor(tier, interval),
          recurring: stripeRecurringFor(interval),
          product_data: {
            name: `Workforce24 Agents — ${tier.name}`,
            description: `${tier.credits_per_month} credits per month · up to ${tier.max_agents} agents`,
          },
        },
        quantity: 1,
      },
    ],
    success_url: `${baseUrl}/billing?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${baseUrl}/billing?checkout=canceled`,
    client_reference_id: meta.id,
    metadata: {
      workspace_id: meta.id,
      kind: "subscription",
      tier: tier.id,
      interval,
    },
    subscription_data: {
      metadata: {
        workspace_id: meta.id,
        tier: tier.id,
        interval,
      },
    },
    allow_promotion_codes: "true",
  };
  if (customer) params.customer = customer;
  else if (opts.email) params.customer_email = opts.email;
  const session = await stripeRequest<{ id?: string; url?: string }>("POST", "/v1/checkout/sessions", params);
  if (!session.url) throw new ApiError(502, "Stripe did not return a checkout URL.", "stripe_error");
  return { url: session.url, demo: false, meta };
}

export async function createBillingPortal(
  meta: WorkspaceMeta,
  baseUrl: string,
): Promise<{ url: string; demo: boolean }> {
  const mode = billingProviderMode();
  if (mode === "unconfigured") {
    throw new ApiError(503, "Payments are not configured yet.", "billing_unconfigured");
  }
  const base = baseUrl.replace(/\/$/, "");
  if (mode === "demo") return { url: `${base}/billing?portal=demo`, demo: true };
  const b = ensureBilling(meta);
  if (!b.customer_id || b.customer_id.startsWith("demo_")) {
    throw badRequest("Choose a plan first to manage billing.", "no_customer");
  }
  const session = await stripeRequest<{ url?: string }>("POST", "/v1/billing_portal/sessions", {
    customer: b.customer_id,
    return_url: `${base}/billing`,
  });
  if (!session.url) throw new ApiError(502, "Stripe did not return a billing portal URL.", "stripe_error");
  return { url: session.url, demo: false };
}

// ---------------------------------------------------------------------------
// Checkout reconciliation + webhook
// ---------------------------------------------------------------------------

type StripeCheckoutSession = {
  id: string;
  mode?: string;
  payment_status?: string;
  status?: string;
  amount_total?: number | null;
  currency?: string | null;
  customer?: string | { id?: string } | null;
  subscription?: string | { id?: string } | null;
  invoice?: string | { id?: string } | null;
  metadata?: Record<string, string> | null;
  client_reference_id?: string | null;
};

async function applyCheckoutSessionObject(
  session: StripeCheckoutSession,
  opts: { expectedWorkspaceId?: string } = {},
): Promise<WorkspaceMeta | null> {
  const metaId = session.metadata?.workspace_id || session.client_reference_id || "";
  if (opts.expectedWorkspaceId && metaId && metaId !== opts.expectedWorkspaceId) {
    throw new ApiError(403, "This checkout belongs to another workspace.", "checkout_mismatch");
  }
  const wsId = metaId || opts.expectedWorkspaceId || "";
  if (!wsId) return null;
  const meta = readWorkspace(wsId);
  if (!meta) return null;
  const b = ensureBilling(meta);
  const customerId = asId(session.customer);

  if (session.mode === "subscription") {
    const subId = asId(session.subscription);
    if (!subId) return null;
    const sub = await stripeRequest<StripeSubscriptionLike>(
      "GET",
      `/v1/subscriptions/${encodeURIComponent(subId)}`,
    );
    const merged: StripeSubscriptionLike = {
      ...sub,
      customer: sub.customer ?? customerId,
      metadata: { ...(sub.metadata ?? {}), ...(session.metadata ?? {}) },
    };
    const beforeKey = `${b.tier}|${b.interval}|${b.status}|${b.subscription_id}`;
    applySubscriptionToWorkspace(meta, merged, {
      provider: "stripe",
      tier: getPricingTier(merged.metadata?.tier ?? null)?.id ?? null,
      interval: isBillingInterval(merged.metadata?.interval) ? merged.metadata!.interval : null,
    });
    if (
      session.payment_status === "paid" ||
      meta.billing.status === "active" ||
      meta.billing.status === "trialing"
    ) {
      const invoiceId = asId(session.invoice);
      const tier = getPricingTier(meta.billing.tier);
      recordPayment(meta, {
        id: invoiceId ? `invoice_${invoiceId}` : `checkout_${session.id}`,
        type: "subscription",
        description: `Workforce24 Agents — ${tier?.name ?? "Plan"} (${meta.billing.interval ?? "monthly"})`,
        amount_cents: Math.max(0, Number(session.amount_total) || 0),
        currency: (session.currency || stripeCurrency()).toLowerCase(),
        status: "paid",
        tier: meta.billing.tier,
        interval: meta.billing.interval,
        credits: tier?.credits_per_month,
        created_at: new Date().toISOString(),
      });
    }
    const afterKey = `${meta.billing.tier}|${meta.billing.interval}|${meta.billing.status}|${meta.billing.subscription_id}`;
    if (beforeKey !== afterKey) {
      const tier = getPricingTier(meta.billing.tier);
      pushActivity(meta, `Subscribed to ${tier?.name ?? "a plan"} (${meta.billing.interval ?? "monthly"})`);
    }
    writeWorkspace(meta);
    return meta;
  }

  if (session.mode === "payment") {
    if (session.payment_status !== "paid" && session.status !== "complete") return null;
    const pack = getTopupPack(session.metadata?.pack_id ?? "");
    const credits = Math.max(
      0,
      Math.floor(Number(session.metadata?.credits) || pack?.credits || 0),
    );
    if (!credits) return null;
    const payment: BillingPayment = {
      id: `checkout_${session.id}`,
      type: "topup",
      description: `${credits} credits`,
      amount_cents: Math.max(0, Number(session.amount_total) || 0),
      currency: (session.currency || stripeCurrency()).toLowerCase(),
      status: "paid",
      credits,
      created_at: new Date().toISOString(),
      invoice_url: asId(session.invoice),
    };
    if (!b.payments.some((p) => p.id === payment.id)) {
      addTopupCreditsToMeta(meta, credits, payment);
      pushActivity(meta, `Added ${credits} credits (top-up)`);
      writeWorkspace(meta);
    }
    return meta;
  }
  return null;
}

export async function confirmCheckoutSession(
  meta: WorkspaceMeta,
  sessionId: string,
): Promise<WorkspaceMeta> {
  const id = String(sessionId ?? "").trim();
  if (!id || !/^cs_[A-Za-z0-9_]+$/.test(id)) {
    throw badRequest("Checkout session is missing or invalid.", "invalid_session");
  }
  if (billingProviderMode() !== "stripe") {
    return readWorkspace(meta.id) ?? meta;
  }
  const session = await stripeRequest<StripeCheckoutSession>(
    "GET",
    `/v1/checkout/sessions/${encodeURIComponent(id)}`,
  );
  const updated = await applyCheckoutSessionObject(session, { expectedWorkspaceId: meta.id });
  return updated ?? (readWorkspace(meta.id) ?? meta);
}

function findWorkspaceForStripeRef(
  customerId: string | null,
  subscriptionId: string | null,
): WorkspaceMeta | null {
  const all = listWorkspaces();
  if (subscriptionId) {
    for (const meta of all) {
      if (ensureBilling(meta).subscription_id === subscriptionId) return meta;
    }
  }
  if (customerId) {
    for (const meta of all) {
      if (ensureBilling(meta).customer_id === customerId) return meta;
    }
  }
  return null;
}

export type StripeEvent = {
  id?: string;
  type?: string;
  data?: { object?: Record<string, unknown> };
};

export async function handleStripeWebhook(
  rawBody: string,
  signatureHeader: string | undefined,
): Promise<{ received: true }> {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret) {
    throw new ApiError(503, "Stripe webhook secret is not configured.", "webhook_unconfigured");
  }
  if (!verifyStripeSignature(rawBody, signatureHeader, secret)) {
    throw new ApiError(400, "Invalid Stripe webhook signature.", "invalid_signature");
  }
  let event: StripeEvent;
  try {
    event = JSON.parse(rawBody) as StripeEvent;
  } catch {
    throw badRequest("Invalid webhook payload.", "invalid_payload");
  }
  const type = String(event.type || "");
  const object = (event.data?.object ?? {}) as Record<string, any>;

  if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
    await applyCheckoutSessionObject(object as StripeCheckoutSession);
  } else if (type === "customer.subscription.updated" || type === "customer.subscription.deleted") {
    const sub = object as StripeSubscriptionLike;
    const meta = findWorkspaceForStripeRef(asId(sub.customer), asId(sub.id));
    if (meta) {
      const tierId = getPricingTier(sub.metadata?.tier ?? null)?.id ?? null;
      const interval = isBillingInterval(sub.metadata?.interval) ? sub.metadata!.interval : null;
      applySubscriptionToWorkspace(meta, sub, { provider: "stripe", tier: tierId, interval });
      if (type === "customer.subscription.deleted") pushActivity(meta, "Subscription canceled");
      writeWorkspace(meta);
    }
  } else if (type === "invoice.paid") {
    const invoice = object;
    const subId = asId(invoice.subscription);
    if (subId) {
      const meta = findWorkspaceForStripeRef(asId(invoice.customer), subId);
      if (meta) {
        const sub = await stripeRequest<StripeSubscriptionLike>(
          "GET",
          `/v1/subscriptions/${encodeURIComponent(subId)}`,
        );
        applySubscriptionToWorkspace(meta, sub, {
          provider: "stripe",
          tier: getPricingTier(sub.metadata?.tier ?? null)?.id ?? null,
          interval: isBillingInterval(sub.metadata?.interval) ? sub.metadata!.interval : null,
        });
        const tier = getPricingTier(meta.billing.tier);
        recordPayment(meta, {
          id: `invoice_${String(invoice.id || subId)}`,
          type: "subscription",
          description: `Workforce24 Agents — ${tier?.name ?? "Plan"} renewal`,
          amount_cents: Math.max(0, Number(invoice.amount_paid) || 0),
          currency: (invoice.currency || stripeCurrency()).toLowerCase(),
          status: "paid",
          tier: meta.billing.tier,
          interval: meta.billing.interval,
          credits: tier?.credits_per_month,
          created_at: new Date().toISOString(),
          invoice_url: typeof invoice.hosted_invoice_url === "string" ? invoice.hosted_invoice_url : null,
        });
        writeWorkspace(meta);
      }
    }
  }
  return { received: true };
}

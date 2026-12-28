/**
 * Workforce24 Agents pricing — single source of truth for the one simple plan,
 * its billing terms, and one-time top-up packs. Used by the API, billing, the
 * app UI, and the server-rendered landing page.
 *
 * One plan with 250 credits a month and all 32 AI employees. The only choice is
 * how you pay, matching Sintra's public pricing: $48.50/mo monthly, $23.60/mo
 * billed quarterly ($70.80 every three months), or $15.60/mo billed yearly
 * ($187.20 a year). Plan displays always show the monthly rate, never the term
 * total.
 *
 * Top-up credits are priced slightly above the annual plan's effective rate
 * ($15.60 per 250 credits) so a subscription always stays the best value.
 */

export type BillingTierId = "agents";
/** Older workspaces stored one of the retired tier ids; they resolve to the one plan. */
export type LegacyBillingTierId = "starter" | "pro" | "scale";
export type BillingInterval = "monthly" | "quarterly" | "annual";

export type SubscriptionStatus =
  | "none"
  | "active"
  | "trialing"
  | "past_due"
  | "canceled"
  | "unpaid"
  | "incomplete"
  | "incomplete_expired"
  | "paused";

export type PricingTier = {
  id: BillingTierId;
  name: string;
  tagline: string;
  monthly_cents: number;
  quarterly_cents: number;
  annual_cents: number;
  credits_per_month: number;
  max_agents: number;
  features: string[];
};

export type TopupPack = {
  id: string;
  credits: number;
  price_cents: number;
  blurb: string;
};

export type BillingPayment = {
  id: string;
  type: "subscription" | "topup";
  description: string;
  amount_cents: number;
  currency: string;
  status: "paid" | "pending" | "failed";
  tier?: BillingTierId | null;
  interval?: BillingInterval | null;
  credits?: number;
  created_at: string;
  invoice_url?: string | null;
};

export type WorkspaceBilling = {
  tier: BillingTierId | null;
  interval: BillingInterval | null;
  status: SubscriptionStatus;
  provider: "stripe" | "demo" | null;
  customer_id: string | null;
  subscription_id: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  credits_reset_at: string | null;
  last_payment_at: string | null;
  /** Unspent credits bought through one-time top-ups; preserved across monthly resets. */
  topup_credits: number;
  payments: BillingPayment[];
};

/** Welcome credits and limits for a workspace that has not subscribed yet. */
export const TRIAL_CREDITS = 250;
export const TRIAL_MAX_AGENTS = 3;

export const PRICING_TIERS: readonly PricingTier[] = [
  {
    id: "agents",
    name: "Agents",
    tagline: "One simple plan for your whole AI team.",
    monthly_cents: 4850,
    quarterly_cents: 7080,
    annual_cents: 18720,
    credits_per_month: 250,
    max_agents: 32,
    features: [
      "250 credits every month (about 60 replies)",
      "All 32 ready-made AI employees",
      "Build your own employees in plain English",
      "All 9 app connections",
      "Choose which apps each employee can use",
      "Shared business memory",
      "Scheduled tasks and automations",
      "Direct support from our team",
    ],
  },
] as const;

export const TOPUP_PACKS: readonly TopupPack[] = [
  { id: "credits-250", credits: 250, price_cents: 1900, blurb: "About 60 replies" },
  { id: "credits-1000", credits: 1000, price_cents: 6900, blurb: "About 250 replies" },
  { id: "credits-3000", credits: 3000, price_cents: 19500, blurb: "About 750 replies" },
] as const;

export const DEFAULT_TOPUP_PACK_ID = TOPUP_PACKS[0]!.id;

/** Number of months covered by each billing term. */
export const INTERVAL_MONTHS: Record<BillingInterval, number> = {
  monthly: 1,
  quarterly: 3,
  annual: 12,
};

const TIER_ALIASES: Record<string, BillingTierId> = {
  agents: "agents",
  starter: "agents",
  pro: "agents",
  scale: "agents",
};

export function getPricingTier(id: string | null | undefined): PricingTier | null {
  if (!id) return null;
  const normalized = TIER_ALIASES[String(id).trim().toLowerCase()];
  if (!normalized) return null;
  return PRICING_TIERS.find((tier) => tier.id === normalized) ?? null;
}

export function getTopupPack(id: string | null | undefined): TopupPack | null {
  if (!id) return null;
  return TOPUP_PACKS.find((pack) => pack.id === id) ?? null;
}

export function isBillingInterval(value: unknown): value is BillingInterval {
  return value === "monthly" || value === "quarterly" || value === "annual";
}

export function intervalMonths(interval: BillingInterval): number {
  return INTERVAL_MONTHS[interval];
}

/** Charge for one billing term of the plan. */
export function priceCentsFor(tier: PricingTier, interval: BillingInterval): number {
  if (interval === "annual") return tier.annual_cents;
  if (interval === "quarterly") return tier.quarterly_cents;
  return tier.monthly_cents;
}

/** Monthly-equivalent price for any billing term, used for all plan price displays. */
export function monthlyEquivalentCents(tier: PricingTier, interval: BillingInterval): number {
  return Math.round(priceCentsFor(tier, interval) / intervalMonths(interval));
}

/** Percent saved by paying for a term upfront instead of the monthly price. */
export function savingsPct(tier: PricingTier, interval: BillingInterval): number {
  if (interval === "monthly") return 0;
  const fullPrice = tier.monthly_cents * intervalMonths(interval);
  if (fullPrice <= 0) return 0;
  return Math.round((1 - priceCentsFor(tier, interval) / fullPrice) * 100);
}

export function formatPriceCents(cents: number): string {
  const whole = Number.isFinite(cents) ? Math.max(0, Math.round(cents)) : 0;
  if (whole % 100 === 0) return `$${whole / 100}`;
  return `$${(whole / 100).toFixed(2)}`;
}

export function defaultWorkspaceBilling(): WorkspaceBilling {
  return {
    tier: null,
    interval: null,
    status: "none",
    provider: null,
    customer_id: null,
    subscription_id: null,
    current_period_start: null,
    current_period_end: null,
    cancel_at_period_end: false,
    credits_reset_at: null,
    last_payment_at: null,
    topup_credits: 0,
    payments: [],
  };
}

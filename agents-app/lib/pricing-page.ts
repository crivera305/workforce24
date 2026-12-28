import {
  PRICING_TIERS,
  TOPUP_PACKS,
  formatPriceCents,
  monthlyEquivalentCents,
  savingsPct,
  type BillingInterval,
} from "./pricing.js";

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function intervalNote(tier: (typeof PRICING_TIERS)[number], interval: BillingInterval): string {
  if (interval === "monthly") return "Billed monthly";
  const label = interval === "annual" ? "annually" : "quarterly";
  return `Billed ${label} · save ${savingsPct(tier, interval)}%`;
}

/** Server-rendered plan card for the public landing page (one simple plan). */
export function renderPricingCardsHtml(): string {
  return PRICING_TIERS.map((tier) => {
    const price = (interval: BillingInterval) => formatPriceCents(monthlyEquivalentCents(tier, interval));
    return `
        <article class="price-card price-card--featured reveal">
          <header class="price-head">
            <h3>${esc(tier.name)}</h3>
            <p>${esc(tier.tagline)}</p>
          </header>
          <div class="price-line">
            <span class="price-amount" data-price-monthly hidden>${price("monthly")}</span>
            <span class="price-amount" data-price-quarterly hidden>${price("quarterly")}</span>
            <span class="price-amount" data-price-annual>${price("annual")}</span>
            <span class="price-period">/month</span>
          </div>
          <p class="price-annual-note" data-interval-note="monthly" hidden>${intervalNote(tier, "monthly")}</p>
          <p class="price-annual-note" data-interval-note="quarterly" hidden>${intervalNote(tier, "quarterly")}</p>
          <p class="price-annual-note" data-interval-note="annual">${intervalNote(tier, "annual")}</p>
          <p class="price-credit"><strong>${tier.credits_per_month.toLocaleString("en-US")} credits</strong> every month · up to ${tier.max_agents} AI employees</p>
          <ul class="price-features">
            ${tier.features
              .map(
                (feature) =>
                  `<li><svg class="ic"><use href="#ic-check"></use></svg><span>${esc(feature)}</span></li>`,
              )
              .join("")}
          </ul>
          <a
            class="btn btn-primary btn-block price-cta"
            href="/signup?plan=${encodeURIComponent(tier.id)}&amp;interval=annual"
            data-plan-cta
            data-plan="${esc(tier.id)}"
            data-interval="annual"
          >Get started</a>
        </article>`;
  }).join("");
}

/** One-time top-up packs shown under the plan card. */
export function renderPricingTopupsHtml(): string {
  return `
        <div class="topup-strip">
          <div class="topup-copy">
            <svg class="ic"><use href="#ic-bolt"></use></svg>
            <div>
              <strong>Need more credits?</strong>
              <span>Top up anytime. Extra credits stay in your balance until used.</span>
            </div>
          </div>
          <div class="topup-packs">
            ${TOPUP_PACKS.map(
              (pack) =>
                `<div class="topup-pack"><strong>${pack.credits.toLocaleString("en-US")} credits</strong><span>${formatPriceCents(pack.price_cents)}</span></div>`,
            ).join("")}
          </div>
        </div>`;
}

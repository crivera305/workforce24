# Workforce24 Teams — Pricing Inventory & Proposal

> **Status: INTERNAL ONLY — DO NOT PUBLISH.** No Teams price, tier, seat count, or free/cheap self-host claim is final or approved for public copy. Public pages and marketing copy must continue to say Teams pricing is **not finalized** and must not quote numbers or change public pricing copy until the founder signs off. Everything below is inventory, context, or **CANDIDATE / PENDING FOUNDER SIGN-OFF**.
>
> **Date:** 2026-12-28 · **Product:** Workforce24 Teams (separate from Workforce24 Agents; do not blend Agents pricing, credits, or roster claims into Teams).
>
> **Founder direction received 2026-12-28 (recorded here for internal planning only):**
> - **Model:** free/cheap self-host (**open core**) + **paid cloud/managed** tier.
> - **Price band:** **$50+ per seat/month** or **custom enterprise quote**.
> - **Publication:** **internal only for now** — do not change public pricing copy or publish any numbers on public pages; public pages stay "not finalized."

---

## 1. Pricing inventory (every place pricing is mentioned or implied)

### 1.1 Teams-facing public pages and marketing copy

| File / lines | Exact current wording | Notes |
| --- | --- | --- |
| `teams-app/ui/public/landing/vs-sintra.html:185` | "Sintra AI is a cloud platform of 12 named AI Employees for solo owners and small businesses — one flat subscription, metered in credits. Workforce24 Teams is a multiplayer AI teams framework, cloud-hosted or run locally…" | Sintra pricing description, not a Teams claim. |
| `teams-app/ui/public/landing/vs-sintra.html:232` | Summary row: "Multi-model routing, metered in credits" (Sintra AI) | Sintra comparison row. |
| `teams-app/ui/public/landing/vs-sintra.html:657-667` | Pricing table, Sintra: "Flat subscription: from $15.60/month billed annually ($48.50 month-to-month), 250 monthly credits, 14-day money-back guarantee. Top-ups are non-refundable." Workforce24: "**Workforce24 Agents** is one simple plan: $48.50/month monthly, $23.60/month billed quarterly ($70.80 every 3 months), or $15.60/month billed annually ($187.20/year) — 250 monthly credits and all 32 AI employees included on every plan. Top-ups from $19. **Workforce24 Teams** installs locally in one line; Teams pricing is not finalized." | Only Teams pricing statement: not finalized. Keep as-is publicly. |
| `teams-app/ui/public/landing/vs-sintra.html:890-891` | "12 named AI Employees on every plan, from $15.60/month billed annually, with a 14-day money-back guarantee. No setup beyond choosing a plan." | Sintra strength card. |
| `teams-app/ui/public/landing/vs-sintra.html:954` | "…priced as a flat subscription with credits." (Sintra in FAQ) | Sintra FAQ. |
| `teams-app/ui/public/landing/vs-sintra.html:1195` | "Agents pricing: one simple plan — $48.50/mo monthly, $23.60/mo billed quarterly ($70.80 every 3 months), $15.60/mo billed annually ($187.20/year); 250 credits/mo; all 32 AI employees; top-ups $19/250 credits, $69/1,000, $195/3,000 (checked December 28, 2026)." | Agents pricing source note. |
| `teams-app/ui/public/landing/vs-sintra.html:1309` | Footer: "Cloud-hosted or run locally · Git-native · AI optional · Sintra checked Dec 26, 2026 · Workforce24 pricing checked Dec 28, 2026" | Implies Workforce24 pricing was checked; Teams remains not finalized. |
| `teams-app/ui/public/landing/framework.html:683-684` | "Pricing isn't finalized yet: install locally and inspect the trail before you decide." | Teams pricing statement. Keep as-is publicly. |
| `teams-app/ui/public/landing/framework.html:726` | "Code-first framework: MIT-licensed and free, with a path to CrewAI AMP and Enterprise." | CrewAI positioning; not Teams pricing. |
| `teams-app/ui/public/landing/framework.html:768-770` | CrewAI: "Framework free (MIT — you pay for tokens). AMP Basic is free with 2 automations and 50 runs/month; Enterprise is custom." Teams: "Not finalized yet — install locally in one line and evaluate before you decide." | Teams/CrewAI pricing row. Keep as-is publicly. |
| `teams-app/ui/public/landing/framework.html:786` | Link: `crewai.com/pricing` | Competitor pricing citation. |
| `teams-app/ui/public/landing.html` | No Teams or Agents price claims. (Only `$` occurrences are shell prompts in install snippets; no pricing section.) | Confirm before adding any pricing block. |
| `workforce24/index.html:395` | "Everything in Agents, plus unlimited agents & members" | Implied Teams packaging/entitlement; no price. |
| `workforce24/index.html:415,596,691,795` | Links to `https://teams.workforce24.dev` ("Explore Workforce24 Teams", etc.) | Implied commercial destination; cloud-hosted availability unverified in repo (founder to confirm). |
| `workforce24/choose.html:378-379,408,480-481` | "Everything in Agents, plus unlimited agents & members"; chip "Team Chat & workflows"; comparison row "Everything in Agents, plus unlimited agents & members." | Implied Teams plan entitlement; no price. |
| `workforce24/README.md:129` | "No invented testimonials, logos, user counts, press mentions, or pricing tiers." | Content guardrail. |
| `marketing/agents-vs-teams/index.html:687-690` | Agents chips: "One simple plan", "250 credits / month", "$48.50/mo · $15.60/mo annual", "Top-ups from $19" | Agents pricing context. |
| `marketing/agents-vs-teams/index.html:718-719` | Teams chips: "No per-run credit meter" and "Starter workflows copy from enabled apps" | **Updated 2026-12-28:** removed unsupported "1,000 monthly credits" and "3 starter workflows seeded"; repo has no Teams credit/execution metering and copies app starter workflows when an app is enabled. |
| `marketing/agents-vs-teams/index.html:765-768` | "Teams unlocks **Team Chat, multi-step workflows, execution trails, and controls** — with **no per-run credit meter** — and copies starter workflows from the apps you enable so you can run one immediately." | **Updated 2026-12-28** to match repo reality; no pricing numbers. |
| `marketing/agents-vs-teams/index.html:774` | "Features and limits reflect the current build. · workforce24.dev" | **Updated 2026-12-28** from "Plan limits and credit allowances reflect the current build." |
| `marketing/copy/messaging.md:54` | Proof points / Models: Don't say "Cheaper than any alternative" (no pricing validated yet) | Pricing guardrail. |
| `marketing/copy/messaging.md:68` | "**No invented pricing.** Workforce24 Agents has one published simple plan: $48.50/mo monthly, $23.60/mo billed quarterly ($70.80 every 3 months), $15.60/mo billed annually ($187.20/year) — 250 credits/mo, all 32 AI employees, top-ups from $19. Teams pricing is not finalized; don't quote Teams tiers or "free forever" in ads. Say "install locally" / "self-hosted" for Teams." | Canonical copy guardrail. Keep until founder approves publication. |
| `marketing/copy/linkedin.md:84` | "When someone asks about pricing: 'Pricing isn't finalized yet — right now you can self-host locally in one line and bring your own model keys. I'm talking to early teams to figure out what a paid hosted tier should include.'" | Reply script. |
| `marketing/copy/hacker-news.md:37` | "**"What's the catch?"** 'Early product: no paying users, pricing not finalized, solo founder. It's real software — the tests and features are in the repo — not a waitlist.'" | Q&A. |
| `marketing/copy/product-hunt.md:8` | "- **Pricing:** Free / self-hosted install (only list paid tiers after you have decided them)" | Listing field. |
| `marketing/copy/ads.md:3` | "Keep claims identical to the landing page. Do not add user counts, customer logos, pricing, or "SOC 2 certified" (the repo has a control program, not an audit)." | Ad guardrail. |
| `marketing/copy/ads.md:12` | "**Negative keywords:** `free`, `jobs`, `career`, `course`, `tutorial`, `download`, `crypto`, `template`." | Paid-search guardrail; relevant if a free tier is announced. |
| `marketing/README.md:135` | "Workforce24 Agents has one published simple plan — $48.50/mo monthly, $23.60/mo billed quarterly ($70.80 every 3 months), $15.60/mo billed annually ($187.20/year); 250 credits/mo; all 32 AI employees; top-ups from $19. Teams pricing is not finalized; do not quote Teams tiers or "free forever" in ads." | Marketing kit guardrail. |
| `marketing/README.md:45` | Battle-card description: "…with public pricing/limits, honest fit/non-fit, and verification open items" | Implied reference. |
| `teams-app/ui/public/index.html` | Product UI; no pricing/billing surface found. Governance toggle only: "Require an approval step before app writes in workflows" | Confirms Teams repo has no billing UI. |

### 1.2 Internal battle cards

| File / lines | Exact current wording | Notes |
| --- | --- | --- |
| `marketing/battle-cards/workforce24-teams-vs-crewai.md:7` | "**Workforce24 Agents** (the SMB AI-employee product) is a separate product and a separate card (`workforce24-agents-vs-sintra.md`); do not blend its pricing, credit, or roster claims into Teams claims." | Attribution rule. |
| `marketing/battle-cards/workforce24-teams-vs-crewai.md:10` | "**Workforce24 Teams:** pricing is **not finalized**. Do not quote a Teams tier, per-member price, or "free forever" — say "install locally in one line and evaluate" and route pricing questions to the founders." | Pricing quick reference. **Keep as-is** — internal pricing direction is not inserted into the battle card. |
| `marketing/battle-cards/workforce24-teams-vs-crewai.md:11` | CrewAI: "the CrewAI framework is MIT-licensed and free (you pay your model provider for tokens). **CrewAI AMP** … has a **free Basic plan** … **2 automations**, **50 workflow executions/month** (also the maximum; no additional executions on Basic) … and an **Enterprise plan priced by custom quote only** … A third-party report (2026-12-13) says the old $25/mo Professional plan was removed in spring 2026 and an AWS Marketplace listing shows $99/mo for 100 executions, 2 live crews, 5 seats — `[VERIFY]` before repeating." | Competitor anchor + third-party `[VERIFY]`. |
| `marketing/battle-cards/workforce24-teams-vs-crewai.md:17` | "…The public pricing ladder is a free Basic AMP plan capped at 2 automations and 50 executions a month, then a custom-quoted Enterprise plan." | TL;DR competitor summary. |
| `marketing/battle-cards/workforce24-teams-vs-crewai.md:34` | Stage row: "Early-stage working product; no paying users yet per `YC_APPLICATION_DRAFT.md`; Teams pricing not finalized" | Teams pricing status. |
| `marketing/battle-cards/workforce24-teams-vs-crewai.md:36` | How you buy: "Framework: free MIT (bring your own model tokens). AMP Basic: free, 2 automations + 50 executions/month. AMP Enterprise: custom quote through sales" / Teams: "Not finalized — do not quote. Install locally in one line (Docker Desktop) or use the cloud-hosted Teams app and evaluate" | Teams status + CrewAI anchor. |
| `marketing/battle-cards/workforce24-teams-vs-crewai.md:52` | Upgrade path: "…Workforce24 Agents is the SMB on-ramp; Teams is the governed upgrade path. Teams pricing not finalized" | Teams status. |
| `marketing/battle-cards/workforce24-teams-vs-crewai.md:63` | Pricing model: "Framework free; AMP Basic free with **2 automations and 50 workflow executions/month** (no extra executions on Basic); paid path is **Enterprise custom quote**" / Teams: "**Not finalized** — do not quote tiers, per-member price, or "free forever"" | Side-by-side pricing row. |
| `marketing/battle-cards/workforce24-teams-vs-crewai.md:95` | "**A free on-ramp.** The Basic AMP plan includes … — capped at 2 automations and 50 executions/month." | CrewAI strength. |
| `marketing/battle-cards/workforce24-teams-vs-crewai.md:115` | "…there's no per-run credit meter in the product." | Implied Teams pricing constraint. |
| `marketing/battle-cards/workforce24-teams-vs-crewai.md:143` | "**"Tell me the price today and let me compare."** → **Teams pricing is not finalized; we cannot quote it.** …" | Objection handling. |
| `marketing/battle-cards/workforce24-teams-vs-crewai.md:156-157` | Pricing rows mapping CrewAI Basic free / Enterprise custom vs Teams control claims. | Competitor mapping. |
| `marketing/battle-cards/workforce24-teams-vs-crewai.md:175` | "CrewAI's platform is free only up to 2 automations and 50 workflow executions a month; past that it's a custom enterprise quote. Teams is an installable control plane you can run locally today — and we'll be transparent that our pricing isn't finalized yet." | Objection handling. |
| `marketing/battle-cards/workforce24-teams-vs-crewai.md:187` | "True — Teams pricing is not finalized and we're an early working product. Install it locally in one line with Docker Desktop, run a workflow, inspect the trail, and talk to us before you decide. No credit card, no fabricated customer logos." | Objection handling. |
| `marketing/battle-cards/workforce24-teams-vs-crewai.md:200` | "…*(CrewAI Basic cap: 2 automations, 50 executions/month; Enterprise quote. Teams: no metering implemented in repo, pricing not finalized.)*" | Discovery question. |
| `marketing/battle-cards/workforce24-teams-vs-crewai.md:222-233` | Landmines: "Any Teams price, tier, per-member/month number, or "free forever" — Teams pricing is not finalized." / ""Cheaper than CrewAI" or "CrewAI is expensive"…" / "**"Unlimited executions" or "no metering forever"** — no metering is implemented in the Teams repo today and pricing is unfinalized; say that precisely." / "Teams is open source — there is no `LICENSE` file in the repo and license/open-source wording is undecided…" | Landmines. |
| `marketing/battle-cards/workforce24-teams-vs-crewai.md:248` | Demo close: "…and be upfront that Teams pricing is not finalized." | Talk track. |
| `marketing/battle-cards/workforce24-teams-vs-crewai.md:258-264` | CrewAI pricing sources (pricing page, homepage, docs, third-party `[VERIFY]` items). | Competitor citations. |
| `marketing/battle-cards/workforce24-teams-vs-crewai.md:284-289` | Open items: "Confirm Teams pricing and packaging (and whether it is cloud-hosted, self-hosted, or both) with the founders — Teams pricing remains **not finalized / do not quote**; founder pricing direction is internal-only and not public." | Explicit open founder decision. |
| `marketing/battle-cards/workforce24-agents-vs-sintra.md:9-17,34-59,87-98,162-167,204,211-215,239-261` | Agents pricing: "One simple plan — **$48.50/mo monthly**, **$23.60/mo billed quarterly** ($70.80 every 3 months), **$15.60/mo billed annually** ($187.20/year). **250 credits every month**, **all 32 AI employees** included. **250 free credits to start, no credit card.** Top-ups: **$19 / 250 credits**, **$69 / 1,000**, **$195 / 3,000** — never expire." Plus "Teams pricing not finalized — do not quote" (`:66`, `:120`, `:204`). | Agents context; separate product. |

### 1.3 YC draft, vision, and product source

| File / lines | Exact current wording | Notes |
| --- | --- | --- |
| `YC_APPLICATION_DRAFT.md:259-267` | "1. **Agents — SMB, self-serve.** A single low-friction plan, credit-metered with a 3-agent cap in the current build; cloud or local, same account as Teams. This is the paid on-ramp and the distribution engine (`[FOUNDER: confirm price and credits]`). 2. **Teams — Enterprise.** Unlimited agents, Team Chat delegation, multi-step workflows, execution trails, RBAC, SSO, and compliance controls. Sold cloud-hosted per active member/month (e.g. `$[29]/member/month`) or as an annual enterprise license + support with cloud-hosted, dedicated, or self-hosted/air-gapped deployment and custom integrations. This is the expansion and enterprise contract (`[FOUNDER: confirm pricing and deployment packaging]`)." | **Existing Teams pricing draft is now stale against founder band:** placeholder `$[29]/member/month` is below the founder-directed $50+/seat/month band; do not treat as approved. Also adds annual enterprise license + support. Update once pricing is finalized. |
| `YC_APPLICATION_DRAFT.md:273-276` | "**Model economics:** customers bring their own model keys, so inference cost is theirs; our gross margin is software. When we host models or sell Agents credits, usage is metered." / TAM framing uses "monthly price" and "annual contract value" placeholders. | Implied Teams pricing constraints. |
| `YC_APPLICATION_DRAFT.md:360` | "7. **What's the first paid thing?** — An SMB on Agents at a named price self-serving…" | Paid motion reference. |
| `VISION.md:310-313` | "Agents has a credit meter (`CREDIT_COSTS`, `MAX_AGENTS`). There is no notion of a member's or workflow's **value / ROI**, no budget enforcement, and no customer-facing autonomy control plane…" | Implied absence of Teams metering/budgeting. |
| `VISION.md:487-494` | "**Keep the ladder.** Agents (SMB, self-serve, credit-metred) → Teams (enterprise control plane, cloud or self-hosted) is the concrete, sellable story…" / "Package autonomy levels (supervised → approval → autonomous) as what customers buy…" | Implied future packaging direction (not shipped pricing). |
| `agents-app/lib/pricing.ts:6-13,82-113` | Source of truth for Agents: "One plan with 250 credits a month and all 32 AI employees. The only choice is how you pay, matching Sintra's public pricing: $48.50/mo monthly, $23.60/mo billed quarterly ($70.80 every three months), or $15.60/mo billed yearly ($187.20 a year)." `PRICING_TIERS`: `agents` monthly 4850 cents, quarterly 7080, annual 18720, 250 credits/mo, max 32 agents. `TRIAL_CREDITS = 250`, `TRIAL_MAX_AGENTS = 3`. `TOPUP_PACKS`: $19/250, $69/1,000, $195/3,000. | **Agents only** — do not reuse as Teams source of truth. |
| `agents-app/lib/config.ts:27-30` | `CREDIT_COSTS = { agent_chat: 4, automation_run: 8 }`; `DEFAULT_CREDITS = TRIAL_CREDITS`; `MAX_AGENTS = TRIAL_MAX_AGENTS` | Agents credit economics context. |
| `agents-app/public/landing.html:9,919-920,952-998,1190-1191,1216-1222,1245-1260,1278-1281,1305` | Agents public pricing: "Start free with 250 credits. One simple plan from $48.50/mo — $23.60/mo quarterly, or $15.60/mo billed yearly."; comparison table ($48.50/mo, $23.60/mo quarterly, $15.60/mo annual, 250 free credits no card, 250 credits/mo, top-ups from $19); "We match the leading AI employee platform at $48.50/mo — $23.60/mo billed quarterly, or $15.60/mo billed yearly — and include 32 ready-made roles instead of 7–12 on one simple plan."; "Every new workspace starts with 250 free credits. Pick monthly, quarterly, or annual billing…"; "Prices in USD. Annual plans are billed once a year and quarterly plans every three months; both still grant credits every month. Payments are handled securely by Stripe…" | Agents public pricing context; also contains competitor anchors below. |
| `agents-app/public/app.js:611-646,1819-1941,2157-2209` | Billing UI copy: "Free trial"; "One simple plan for a monthly credit allowance — top up credits anytime. Monthly, quarterly, and annual billing are all supported — annual saves 68%."; "Need a little more this month? Top-up credits are added instantly and never expire."; Teams upgrade modal labels: "Teams plan" / "Cloud-hosted or run locally, same account, separate product." / "Upgrade to Workforce24 Teams" — no Teams price shown. | Agents billing UI + implied Teams upgrade path; no Teams pricing. |
| `teams-app/` (repo-wide) | No Teams billing, pricing, subscription, credit meter, or checkout implementation found. `teams-app/bot/lib/http-request.ts:215` uses `STRIPE_API_KEY` only as an example secret name. | **Key constraint:** any paid cloud/managed billing or seat enforcement must ship new code; no metering exists. |

### 1.4 Other marketing assets

| File / lines | Finding |
| --- | --- |
| `marketing/d-id-landing/index.html` | No pricing, role-count, or workflow-count claims found. |
| `marketing/copy/email.md` | No explicit pricing claim; says "no paying customers yet" and invites feedback. |
| `marketing/copy/x-twitter.md` | No explicit pricing claim; launch thread CTA is install/website. |
| `marketing/config.json` | `domain`, `product`, `product_line` only; no pricing config. |
| `marketing/graphics/render.mjs` / `out/*.png` | No pricing numbers; footers show role counts (updated from 25 to 32 in source; re-render PNGs if publishing). |

---

## 2. Competitor anchors already in the repo

### CrewAI (from `marketing/battle-cards/workforce24-teams-vs-crewai.md` and `teams-app/ui/public/landing/framework.html`, checked 2026-12-28)

- **Framework:** MIT-licensed and free; customer pays model provider for tokens.
- **CrewAI AMP Basic:** free — visual Studio + AI copilot, GitHub integration, tracing, guardrails, human-in-the-loop input, cron scheduling, workflow chat, CrewAI cloud — capped at **2 automations** and **50 workflow executions/month** (also the maximum; no additional executions on Basic).
- **CrewAI AMP Enterprise:** **custom quote only** — SSO (Entra, Okta), RBAC, workload identity, PII redaction, policies, enterprise connectors, dedicated VPC/NAT, deploy on CrewAI cloud / your VPC / your own infrastructure, 45-day onboarding, forward-deployed engineering and training.
- **Third-party figures (`[VERIFY]` before repeating):** old $25/mo Professional plan removed in spring 2026; AWS Marketplace listing $99/mo (or $1,188/12 months) for 100 executions/month, 2 live crews, 5 seats.

### Sintra AI (from `teams-app/ui/public/landing/vs-sintra.html`, checked 2026-12-26)

- Flat subscription: **$48.50/month month-to-month**, **$15.60/month billed annually** ($187.20/year), **250 monthly credits**, 14-day money-back guarantee; top-ups non-refundable.
- 12 named AI Employees on every plan; no free trial.
- Positioned for solo owners/small businesses, not enterprise; no self-hosting.

### Other competitors in the Agents landing comparison (`agents-app/public/landing.html`, checked December 2026 — verify before reuse)

- **Lindy:** $49.99/seat/mo monthly; $50 free credits with 7-day trial; 5,000 credits/seat pooled across team; $10 per 1,000 extra credits; build-your-own agents with 40+ skills included.
- **Marblism:** $44/mo monthly, $24/mo billed yearly; no free trial, 7-day money-back guarantee; 7 employees included; 50 hours/mo on one plan; top-ups available but price not published.

### Internal anchors

- **Workforce24 Agents:** one simple plan — $48.50/mo monthly, $23.60/mo billed quarterly ($70.80 every 3 months), $15.60/mo billed annually ($187.20/year); 250 credits/mo; all 32 AI employees; 250 free credits to start; top-ups $19/250, $69/1,000, $195/3,000. **Context only — separate product, do not blend.**
- **Founder-directed Teams band (2026-12-28, internal only):** $50+ per seat/month or custom enterprise quote; free/cheap self-host (open core) + paid cloud/managed.
- **YC draft placeholder:** Teams "Sold cloud-hosted per active member/month (e.g. `$[29]/member/month`) or as an annual enterprise license + support" — explicitly unfinalized and below the founder-directed band; update post-approval.

---

## 3. Constraints from the product and positioning

- **Governed installable control plane**, not a code-first agent framework: value is named members, app packages, per-member permissions, RBAC/SSO/2FA/passkeys, policy-as-code (`require_approval_for_app_writes`), `approval.request` workflow gates, sandboxed workspaces, encrypted state, and a step-level execution trail.
- **AI optional / deterministic first:** app-only workflows run with **zero model calls**; customers bring their own model keys. Per-token or per-credit metering would conflict with that promise and add billing complexity.
- **No metering or billing in the Teams repo today:** `teams-app/` has no Stripe, subscription, credit, or execution-metering code (only a secret-name example `STRIPE_API_KEY`). Any paid cloud/managed seat billing or enforcement would require new product code and infrastructure.
- **Single Node service + SQLite + YAML state, no external DB/queue:** cloud hosting unit economics are simple and cheap; the main cost is support/operations, not per-run compute. That favors subscription/seat pricing over usage metering.
- **Cloud-hosted or run locally:** the repo says local install is one line with Docker Desktop, and copy also says cloud-hosted Teams; `YC_APPLICATION_DRAFT.md` still asks the founder to confirm `teams.workforce24.dev` is live. **DECISION NEEDED FROM FOUNDER:** confirm paid cloud-hosted/managed Teams is live and supported before selling cloud seats.
- **Open-core direction creates a license decision:** no `LICENSE` file exists in the repo and open-source license wording is undecided. The earlier battle card explicitly says do not call Teams open source until confirmed. Any free/cheap self-host (open core) positioning must wait on an explicit license choice. See Section 6.
- **Compliance posture:** SOC 2 control program and policy suite, HIPAA readiness program — **not certified**. Do not sell "certified" or enterprise-grade claims. Single Node + SQLite; not a VPC/on-prem Kubernetes platform.

---

## 4. Pricing model options

| Model | How it works | Pros | Cons / risks | Fit for Teams |
| --- | --- | --- | --- | --- |
| **Free/cheap self-host (open core) + paid cloud/managed** | Self-hosted install offered free or cheap under an open-core model; paid cloud/managed tier per seat or custom enterprise; optional commercial self-host support/license | Drives adoption/trust; evaluators can run locally in one line; cloud captures convenience, management, and support; matches founder direction; open core can still monetize managed/commercial terms | Requires a real LICENSE/edition boundary and free-tier scope; free tier can cannibalize paid if limits too weak; cloud must be live and operated; license wording is currently undecided | **FOUNDER-DIRECTED — RECOMMENDED HYBRID** |
| **Per-seat (active human member)** | Charge per human operator/workspace member per month on paid cloud/managed; AI members/workflows unmetered | Matches RBAC/SSO/approvals value; predictable; aligns with YC draft and founder $50+/seat/month band; no metering code needed if entitlement checks are added at auth/team level | Requires defining seat vs AI member; needs cloud billing + seat enforcement; self-hosted commercial would need license enforcement | **Recommended for paid cloud/managed** (fits founder band) |
| **Per-workspace flat** | One monthly price per team/workspace | Simplest to sell; mirrors Agents "one simple plan"; no seat counting | Under-monetizes larger orgs; conflicts with founder per-seat/$50+ direction; no natural expansion revenue | Secondary option only if founder changes direction |
| **Usage / per-execution / credits** | Charge per workflow run, credit, or token | Scales with consumption; mirrors Agents credit meter | No metering exists in Teams; app-only runs make zero model calls; BYO model keys (no token COGS); punishes deterministic automation and contradicts "AI optional"; billing code + reporting overhead | **NOT RECOMMENDED — keep Teams unmetered** |
| **Enterprise custom quote (license + support)** | Quoted annual enterprise agreement with support/SLA for cloud-managed or self-hosted/dedicated/air-gapped; custom DPA/terms | Captures regulated/self-hosted buyers; high ACV; matches founder band "or custom enterprise quote" and YC draft | Requires sales/support capacity; no enterprise K8s offering yet; legal/license terms needed | **RECOMMENDED as top tier (custom quote)** |

---

## 5. Recommended packaging and candidate price points

> **Publication status: INTERNAL ONLY — DO NOT PUBLISH.** All tier names, prices, limits, and discounts below are **CANDIDATE / PENDING FOUNDER SIGN-OFF**. Public pages and marketing copy stay "not finalized" until the founder explicitly approves publication. Do not add any of these numbers to public copy yet.
>
> **Founder direction (2026-12-28):** free/cheap self-host (open core) + paid cloud/managed; price band **$50+ per seat/month or custom enterprise quote**; **internal only**.

### Recommended model

**Open-core / dual-deployment hybrid — founder-directed:** a **free (or cheap) self-hosted open-core tier** + a **paid cloud/managed Teams tier priced at $50+ per seat/month** + a **custom-quote enterprise tier**. Keep workflow executions, workflow runs, AI members, and model calls **unmetered** in Teams (no credits, no credits-to-tokens); customers bring their own model keys, consistent with the product and repo.

**Why (and why no metering):**
- The repo has **no Teams metering or billing**, app-only workflows make **zero model calls**, and customers bring their own model keys — there is no per-run COGS to meter. Per-credit/per-execution pricing would contradict "AI optional" and require new metering product code.
- A single Node + SQLite process makes cloud hosting cheap to operate; the real cost is support/operations, which fits per-seat subscription pricing.
- **$50+ per active human member/month** sits at/above the per-seat market anchors (Lindy at $49.99/seat/mo, Marblism at $44/mo) and matches the founder band; it is well above Sintra's SMB flat plan, which is appropriate because Teams sells governance, multi-step workflows, and local/cloud deployment — not a consumer-style flat helper subscription.
- **Free/cheap self-host (open core)** preserves the one-line local install funnel and technical evaluation path; **paid cloud/managed** monetizes convenience and operations; **custom enterprise quote** captures support, compliance, and self-hosted/air-gapped buyers.

### Candidate tiers (CANDIDATE / PENDING FOUNDER SIGN-OFF — INTERNAL ONLY)

| Tier | Packaging (candidate) | Candidate price points (CANDIDATE — PENDING FOUNDER SIGN-OFF) | Notes / decisions |
| --- | --- | --- | --- |
| **Teams Self-host (open core)** | Self-hosted Docker install; community/self-service support; all shipped governance features (members, workflows, approvals, RBAC/SSO/2FA/passkeys, marketplace, execution trail); bring your own model keys; license wording required | **$0 (free open core)** or **cheap low-cost self-host license (e.g., one-time/low annual, candidate)** — **CANDIDATE / PENDING FOUNDER SIGN-OFF** | **TOP DECISION NEEDED FROM FOUNDER:** open-source license choice (no `LICENSE` file exists), free-vs-cheap boundary, free-tier scope (seat cap? feature caps? support level?), and edition boundary vs paid cloud/managed. Do not call Teams open source until license is confirmed. |
| **Teams Cloud / Managed** | Per **active human member**/month (define seat = portal user with a team role, not AI member); unlimited AI members/workflows/apps; cloud-hosted/managed; all governance features; BYOK; annual discount TBD | Founder band: **$50+ per seat/month**. Candidate range: **$50–$99 per active human member/month**. **Recommended starting point (CANDIDATE / PENDING FOUNDER SIGN-OFF): $50/member/month monthly** at the floor of the band; candidate higher managed tier **$75–$99/member/month** if managed hosting/support/SSO services are bundled. Candidate minimum seats and annual prepay price **TBD**. | **DECISION NEEDED FROM FOUNDER:** final price(s), seat definition, minimum seats, annual discount/prepay, included support/SLA, whether a cheap self-host commercial option exists, and Stripe/billing ownership. No public publication yet. |
| **Teams Enterprise (custom quote)** | Custom-quoted annual enterprise agreement + priority support/SLA; cloud-managed or self-hosted/dedicated/air-gapped deployment; SSO/SCIM/advanced controls as scoped; custom DPA/terms; optional onboarding | **Custom enterprise quote only (no public list price).** Internal anchor only — candidate floor **$15,000–$25,000/year**, or **$100+/member/month** equivalent for enterprise terms (CANDIDATE / PENDING FOUNDER SIGN-OFF). | **DECISION NEEDED FROM FOUNDER:** whether self-hosted commercial + support is sold now at all, support SLA, custom-quote floor, air-gapped/dedicated promises (not built as enterprise K8s), and legal/license terms. |

### Rationale vs anchors

- **CrewAI Basic** stops at 2 automations / 50 executions per month; **CrewAI Enterprise** is custom quote. Teams can avoid execution caps and credits entirely and price on governed human seats or custom enterprise agreements — a cleaner contrast than competing on run credits.
- **Lindy ($49.99/seat/mo)** and **Marblism ($44/mo)** show the upper per-seat/team-agent market; the founder-directed **$50+/seat/month** band sits at/above those anchors, which supports a premium governed-control-plane position rather than an SMB flat plan.
- **Sintra ($15.60–$48.50/mo, 12 cloud employees)** is an SMB flat plan; Teams should not try to match it — Teams sells governance, multi-step workflows, local/cloud deployment, and team RBAC/SSO.
- **Workforce24 Agents ($48.50/mo monthly, $15.60/mo annual)** is the SMB on-ramp; Teams paid cloud at $50+/seat is a distinct per-seat upgrade path, and free/cheap self-host keeps the entry point accessible.
- **YC draft placeholder (`$[29]/member/month`)** is below the founder band and stale; update after sign-off.

---

## 6. Decisions needed from founder

1. **DECISION NEEDED FROM FOUNDER — License and free-tier scope (TOP):** there is **no `LICENSE` file** in the repo and open-source license wording is undecided. Choose the open-core license, what "free self-host" includes (unlimited seats? feature caps? support level?), what "cheap self-host" would cost if not free, and the edition boundary between self-host and paid cloud/managed. **Do not call Teams open source or quote a free tier publicly until this is resolved.**
2. **DECISION NEEDED FROM FOUNDER — Final prices within the $50+ band:** sign off exact paid cloud/managed per-seat price(s), whether there are one or multiple paid tiers, minimum seats, annual discount/prepay, and whether anything launches at design-partner pricing.
3. **DECISION NEEDED FROM FOUNDER — Seat definition:** human portal users with team roles (recommended) vs AI members vs workspaces vs both; what counts as an active member; admin/read-only seats?
4. **DECISION NEEDED FROM FOUNDER — Enterprise scope and quote floor:** define what "Enterprise custom quote" includes, the internal quote floor, support SLA, and whether air-gapped/dedicated/VPC/K8s deployment is promised (not shipped in repo).
5. **DECISION NEEDED FROM FOUNDER — Cloud availability:** confirm `teams.workforce24.dev` is live, operated, and sellable as paid cloud-hosted/managed Teams before quoting cloud pricing.
6. **DECISION NEEDED FROM FOUNDER — Billing implementation:** Teams has no billing/metering code today; decide whether to build Stripe seat billing/enforcement in Teams, reuse Agents billing patterns, or sell manually/invoiced initially. **Recommendation: keep execution/credit metering out.**
7. **DECISION NEEDED FROM FOUNDER — Publication timing and copy changes:** founder directed **internal only for now**. Decide when and how to publish pricing; until then keep public pages on "not finalized" and do not quote numbers in ads, replies, or battle cards. (The contradictory Teams "1,000 monthly credits" / "3 starter workflows seeded" copy in `marketing/agents-vs-teams/index.html` has been corrected in the repo to "No per-run credit meter" / starter workflows copied from enabled apps.)
8. **DECISION NEEDED FROM FOUNDER — No-metering language:** decide whether paid Teams may say "unmetered executions" once published, or avoid absolute "unlimited/no metering forever" until packaging is locked. Current battle card landmine says don't say "unlimited executions" or "no metering forever" while pricing is unfinalized; keep that until approved.
9. **DECISION NEEDED FROM FOUNDER — YC draft update:** replace the stale `$[29]/member/month` placeholder with the approved band/packaging once finalized.

---

## 7. Publication guardrails and files to update once pricing is approved

### Current publication status

- **INTERNAL ONLY.** Do not change public pricing copy, do not publish any Teams numbers, and keep all public pages saying Teams pricing is "not finalized."
- Battle card Teams pricing language stays **"not finalized / do not quote"** (no internal numbers in the battle card).
- Public-facing pages should not acquire candidate numbers until the founder approves publication and the license/free-tier decision is resolved.

### Files to update once pricing is approved and publication is authorized

**License / repo docs**

- Add root `LICENSE` file (open-core license chosen by founder) and update `README.md` / `teams-app/README.md` license/deployment sections; update any "do not call Teams open source" wording once license is confirmed.

**Public Teams pages**

- `teams-app/ui/public/landing/vs-sintra.html` — Pricing row (`:657-667`), footer pricing-check line (`:1309`), and any Teams pricing FAQ; keep Agents pricing separate and dated.
- `teams-app/ui/public/landing/framework.html` — Compliance note pricing line (`:683-684`), `#vs-crewai` Pricing row (`:768-770`), and FAQ if pricing cited.
- `teams-app/ui/public/landing.html` — Add/update Teams pricing section or FAQ; currently has no pricing claim.
- `teams-app/ui/public/index.html` (product UI) — If paid cloud requires plan/billing/entitlement UI; Teams repo has no billing UI today.

**Main site**

- `workforce24/index.html` — Product cards/FAQ/CTA if Teams pricing or free/paid path is surfaced.
- `workforce24/choose.html` — Product comparison `Everything in Agents…` row and any Teams plan chips/FAQ.
- `workforce24/README.md` — Content guardrail about pricing tiers if Teams pricing becomes public.

**Marketing kit and copy**

- `marketing/copy/messaging.md` — Proof points (Roles/Workflows), Models "Don't say" row, and "No invented pricing" guardrail (`:54`, `:68`).
- `marketing/copy/linkedin.md` — Pricing comment reply script (`:84`).
- `marketing/copy/hacker-news.md` — "What's the catch?" pricing answer (`:37`); posting notes if cloud-hosted claim changes.
- `marketing/copy/product-hunt.md` — Pricing field (`:8`) and listing/maker copy if paid tiers announced.
- `marketing/copy/ads.md` — Pricing guardrail (`:3`); negative keyword `free` (`:12`) if a free tier is promoted; ad copy if pricing included.
- `marketing/copy/email.md` and `marketing/copy/x-twitter.md` — Add/update pricing or free-start language if launch copy changes.
- `marketing/README.md` — Content guardrails pricing paragraph (`:135`); asset/copy notes if pricing pages change.
- `marketing/agents-vs-teams/index.html` — Teams plan chips/upgrade paragraph/footer if pricing is surfaced (credit/seed claims already corrected 2026-12-28; no pricing shown).
- `marketing/graphics/render.mjs` + `marketing/graphics/out/*.png` — If pricing appears in graphics/CTA; re-render assets after copy changes.

**Internal sales and fundraising docs**

- `marketing/battle-cards/workforce24-teams-vs-crewai.md` — Pricing quick reference (`:10-11`), snapshot (`:34-36`), upgrade path (`:52`), side-by-side pricing model (`:63`), objection handling (`:143`, `:175`, `:187`), discovery (`:200`), landmines (`:222-233`), talk track (`:248`), open items (`:284-289`). Keep "not finalized / do not quote" until founder approves publication.
- `marketing/battle-cards/workforce24-agents-vs-sintra.md` — Upgrade path (`:66`), not-fit routing (`:120`), landmines (`:204`), open items (`:261`).
- `YC_APPLICATION_DRAFT.md` — Pricing/revenue section (`:259-276`) and "first paid thing" (`:360`); replace founder placeholders (including stale `$[29]/member/month`) with approved packaging, prices, and cloud confirmation.
- `VISION.md` — Go-to-market ladder/packaging notes (`:310-313`, `:487-494`) if tiers or monetization model change.

**Product/UI and operational docs**

- `agents-app/public/app.js` — Teams upgrade modal/plan copy (`:2157-2209`, `:1986`, `:1661`, etc.) if Teams plan name or packaging changes; ensure no Agents price is presented as Teams price.
- `agents-app/public/landing.html` + `agents-app/lib/pricing.ts` + `agents-app/lib/config.ts` — Only if Agents/Teams bundle pricing or credit rules change; otherwise leave Agents pricing as is (but keep Teams separate).
- `compliance/subprocessor-register.md` / `compliance/privacy-notice.md` (and `compliance/` docs) — If paid cloud billing adds a payment processor (e.g., Stripe) or changes data handling.
- `README.md` / `teams-app/README.md` — If deployment/packaging docs describe paid cloud vs self-hosted tiers or open-core license.
- `marketing/copy/ads.md` and any price comparison/page schema — Only after founder approval; never publish unapproved numbers.

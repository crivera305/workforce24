# Battle card (build draft): Workforce24 vs Sintra AI

> **Status:** working draft for internal enablement. Everything about Sintra comes from their public pages on **2026-12-26**; everything about Workforce24 comes from this repo (see `marketing/copy/messaging.md`). Items marked `[VERIFY]` must be confirmed before this card is shown to anyone outside the team.
>
> **Owner:** _[NAME]_ · **Last updated:** 2026-12-26 · **Next review:** _[DATE]_
>
> **Public landing page:** `/vs/sintra` (source: `teams-app/ui/public/landing/vs-sintra.html`, styles: `teams-app/ui/public/landing/compare.css`). The external page is the trimmed, public-safe version of this card: no internal talk tracks, discovery questions, pricing guidance, or landmines.

---

## 1. TL;DR

**Sintra AI** is a cloud SaaS that sells 12 named AI Employees (Soshie, Penn, Buddy, Cassie, etc.) to solopreneurs and small business owners. One flat subscription, a shared "Brain AI" memory, 1,000+ cloud app connections, and credit-metered usage. It does the work for you in its cloud.

**Workforce24** is a self-hosted, local-first workspace where you define AI team members with explicit apps, skills, and permissions, then run workflows that can be **app-only with zero model calls** or mixed AI + app, on schedules, webhooks, or the API, with every step recorded.

**The frame:** Sintra is a **hired content-and-admin helper team for a solo owner**. Workforce24 is a **control plane for repeatable, auditable workflows your team can delegate to**. They overlap on the word "AI team"; they are not the same product, buyer, or trust model.

**One-line contrast:** *Sintra rents you a cloud team that chats. Workforce24 gives you a team you can run, inspect, and keep on your own machine.*

**Sintra says the quiet part itself:** their own site tells buyers it **won't work for an enterprise solution, complex AI workflows, or custom AI confidentiality settings**, and lists "you want help today" and "you sell coaching, trades, services..." as its sweet spot. Section 5 turns that checklist into our qualification script.

---

## 2. Snapshot

| | Sintra AI | Workforce24 |
| --- | --- | --- |
| Category | Cloud AI employee SaaS | Self-hosted Teams control plane / workspace |
| Company | Vilnius, Lithuania; $17M seed (June 2025, Earlybird VC) | Early-stage; no paying users yet per `YC_APPLICATION_DRAFT.md` |
| Ideal buyer | Solopreneur / owner-operator, non-technical, content + admin toil | Technical teams and ops-minded leaders who need real app actions, audit trails, and data control |
| How you buy | Flat subscription, annual from $15.60/mo (monthly $48.50/mo), 250 credits/mo | Install locally in one line; pricing not finalized — **do not quote tiers** |
| Where it runs | Sintra's cloud (AWS / GCP), US data processing | Your machine or server, Docker Desktop; SQLite; plain YAML/JSON in Git |
| Works on | Chat, Team Chat (beta), scheduled tasks, event automations | Browser UI, API, webhooks, schedules, Builder Studio |
| "Team" unit | 12 pre-built named employees + community marketplace | 25 member role templates + custom members; explicit permissions |

---

## 3. Side-by-side

Use this as the internal truth table. Keep the third column for what we say out loud.

| Dimension | Sintra AI (public claims, checked 2026-12-26) | Workforce24 (this repo) | Talk track |
| --- | --- | --- | --- |
| **Deployment** | Cloud-only SaaS; no self-hosting or on-prem | Self-hosted via Docker Desktop (macOS/Linux); one Node service, no external DB or queue | "If your data can't leave your environment, the decision is already made." |
| **Data control** | Customer data processed in the US and provider countries; export via support; no internal DB connections | Runs against your files and state root; AES-256-GCM credentials at rest with fail-closed reads | "Your data, files, and secrets stay under your keys." |
| **Workflows** | Scheduled tasks and event automations; Sintra's own page says complex chained multi-step workflows, branching, conditional logic, webhooks, and custom code steps are **not available** today | 35 app workflow starters + 6 catalog workflows; ordered multi-step YAML; app-only, AI-only, or mixed; runs from UI, API, webhook, or schedule | "Show us the five-step process with a conditional. Can we build it here, together?" |
| **AI optional** | Every action runs through models; credit-metered | App-only workflows make **zero model calls** (`hubspot.get_ticket` -> `hubspot.update_ticket`); AI is a step (`ai.run`) | "Automation first, AI where judgment helps. No tokens, no credit meter." |
| **Models** | Multi-model routing across OpenAI, Anthropic, Google; no BYOK | Route AI steps across Cursor, OpenAI, Anthropic, DeepSeek, or a local model by team priority | "Bring your own keys and local models; no lock-in." |
| **Integrations** | 28 native + 1,000+ via Composio; permissioned cloud app sign-in | 9 real app integrations shipped: HubSpot, GitHub, Slack, Twilio, ElevenLabs, Browser, Runway, OpenAI Image, FTP; each app is a first-class package with tools, workflows, tests | "Narrower slate, deeper per-app behavior. Ask what a native integration actually does in the workflow." |
| **Roles** | 12 named employees (Soshie, Penn, Buddy, Vizzy, Cassie, Milli, Emmie, Dexter, Seomi, Commet, Gigi, Scouty) + 200+ community employees | 25 role templates (Software Engineer, QA Engineer, DevOps, Security Engineer, CFO, HR Manager, ...) + conversational Builder Studio | "Sintra's roster is built for content and solo admin. Ours is built for engineering, finance, HR, and support operations." |
| **API / triggers** | No public API; schedules and events; no arbitrary HTTP triggers | Bearer-auth webhooks, HTTP API, cron-like schedules | "Can your stack call it? Ours can." |
| **Tool permissions** | Approve each app's connection; role-based handoffs | Per-member tool permissions, OS-sandboxed member workspaces | "Every member gets exactly the tools you grant." |
| **Audit trail** | Searches chat history; no step-level execution record advertised | Every run records trigger, steps, model route, token usage, tool calls, outputs, failures | "When something goes wrong, you can read the run, not scroll a chat." |
| **Portal security** | Encrypted in transit and at rest; DPA published | Loopback portal, signed session cookies, TOTP 2FA, WebAuthn passkeys, OIDC SSO, RBAC | "We built the controls before having users." |
| **Compliance** | Publishes DPA and GDPR export process `[VERIFY: SOC 2 / ISO status]` | SOC 2 **control program and policy suite**, not certified | Never say "SOC 2 certified" for either side; say "control program" for us. |
| **Extensibility** | No custom code steps; community employees are prompt/config packages | Packages in marketplace (apps, members, skills, workflows); YAML + Git; app plugin contract | "If it needs custom logic, you can write a workflow step or an app package. Sintra's own docs say no." |
| **Price shape** | Flat subscription, unlimited seats, 250 credits/mo (top-ups non-refundable) | Not finalized; do not quote | "Compare total cost of the workflow you need, including credits." |
| **Support** | 24/7 support | Early-stage; direct founder support | Don't compete on support SLAs. |

---

## 4. Where Sintra is genuinely strong (respect it, don't attack it)

- **Lowest friction in the category.** From $15.60/mo annual for 12 roles, 14-day money-back guarantee, no technical setup.
- **Written for a non-technical owner.** Named employees, guided onboarding, "hire" mental model, no prompt expertise assumed.
- **Content and marketing muscle.** Social scheduling, email campaigns, copywriting, SEO, image/video generation, website builder — day-one output for a solo operator.
- **Brain AI shared memory.** Brand kit, docs, lightweight CRM, durable business memory across chats.
- **Breadth via Composio.** 1,000+ cloud app connections; browser-use for long-tail tools.
- **Momentum.** $17M seed, 200+ community employees, polished marketing surface.

**Use this when the prospect wants:** fast, cheap, non-technical marketing and admin help in the cloud.

---

## 5. Sintra's own fit / non-fit list — mapped to Workforce24

Sintra publicly tells buyers who it is **not** for. That checklist is the cleanest qualification tool in this category — use it verbatim, then map each row to what Workforce24 does. *(Screenshot shared 2026-12-26 from the Sintra site planning section; confirm exact URL before external use.)*

### 5a. "Sintra AI is great when..." — when Sintra is the right recommendation

| Sintra's own words | Workforce24 counterpart | What to do in the deal |
| --- | --- | --- |
| You're solo, or a small team | Team workspaces with users, RBAC, and per-member permissions | If they're solo and only need cloud content, **qualify out honestly**. |
| You want to get the most out of AI | AI is a step, not the product; app-only runs make zero model calls | Reframe: "most out of AI" isn't the goal; **right tool per step** is. |
| You run 1–5 businesses | Team-scoped config/runtime per team id; team export/import; self-hosted, so one install can serve your own businesses | Only claim multi-team isolation that the UI exposes — `[VERIFY: multi-team switcher]` before pitching. |
| You wear too many hats | 25 member role templates + Builder Studio | Good overlap, but our roles skew engineering/ops/finance, not marketing-only. |
| You've got more tasks/ideas than time | Workflows, schedules, Builder Studio from a prompt | Both solve this; ours solves it with repeatable runs, not chat. |
| You want help today | One-line Docker install; no hosted onboarding | **Sintra wins on time-to-first-output.** Don't pretend otherwise. |
| You sell coaching, trades, services, lessons, real estate, products, events, consulting | Not our ICP — our buyer is a technical team with app workflows and audit needs | **This row is a disqualifier for us.** Recommend Sintra and keep the relationship warm. |

### 5b. "But won't work if you want..." — Sintra's own disqualifiers, and where we compare

| Sintra says it won't work if you want... | Workforce24 answer | Evidence / proof to show | Guardrail |
| --- | --- | --- | --- |
| **An Enterprise solution** | Self-hosted control plane with loopback portal, signed session cookies, TOTP 2FA, WebAuthn passkeys, OIDC SSO, RBAC, per-member tool permissions, OS-sandboxed member workspaces, AES-256-GCM secrets with fail-closed reads, step-level execution trail, team config export/import, and a SOC 2 control program + policy suite | `compliance/README.md`, `compliance/control-matrix.md`, portal auth code/tests, execution detail view | We are **not** a large enterprise vendor and **not** SOC 2 certified. Say "SOC 2 control program" and "self-hosted"; be upfront about company stage. |
| **A power tool with AI coding ability** | Software Engineer, Software Architect, QA Engineer, DevOps Engineer, and Security Engineer member templates; GitHub app (search code, branches/PRs, comments, Dependabot alerts); YAML/Git workflow definitions; cursor/pi harnesses for coding turns | `marketplace/members/software-engineer/instructions.md`, `marketplace/apps/github/`, `teams-app/bot/lib/harness/` | Show the actual GitHub workflow and member instructions; don't claim a full IDE/autonomous repo agent beyond what ships. |
| **Multi-client AI project management** | Team-scoped config and runtime (`team/<teamId>/`), isolated state, export/import per team; apps and members resolved per team | `teams-app/bot/lib/paths.ts`, `team-export.ts` | `[VERIFY]` what the UI exposes for multiple teams before claiming multi-client management; do not pitch as an agency client portal. |
| **Complex AI workflows and data analysis** | Ordered multi-step YAML workflows with per-step `when` conditions, app-only or mixed AI + app steps, triggers from UI/API/webhook/schedule, and a recorded trail per run; Data Engineer / Business Analyst / Database Administrator members | `marketplace/*/workflows/` (35 app starters + 6 catalog workflows), `teams-app/bot/lib/workflow-steps.ts`, execution detail UI | Don't claim a visual canvas or arbitrary scripting unless it ships. Keep the demo to a real 3–5 step workflow with one condition. |
| **An AI eCommerce tool for 1K+ products** | **Not our lane either** — no Shopify/WooCommerce/eCommerce app ships today | `marketplace/apps/` (HubSpot, GitHub, Slack, Twilio, ElevenLabs, Browser, Runway, OpenAI Image, FTP) | Don't fake an eCommerce answer. If this is their need, both products are a miss. |
| **Custom AI confidentiality settings** | Self-hosted and local-first: files, credentials, logs, and state stay on your infrastructure; bring your own provider keys or route to a local model; secrets encrypted at rest with fail-closed reads; member workspaces sandboxed | Docker install, `team/<id>/` YAML in Git, `secrets-store.ts`, model routing by team priority, `local-backends.ts` | Say "stays on your machine"; don't claim formal certifications or data-residency guarantees beyond self-hosting. |
| **Fully automated AI that publishes without your approval** | Workflows run automatically on schedule/webhook/API by design; app-only steps carry no model risk; every run is inspectable after the fact | Execution trail, schedules, webhooks, app-only HubSpot workflow | **No built-in human-approval gate `[VERIFY]`** — if the prospect needs a manual approval step, qualify it; don't promise a feature that isn't shipped. |

**How to use this in a call:** open with 5a. If the prospect matches two or more "great when" rows (solo, content-first, wants help today), recommend Sintra in the room. If they match any "won't work" row — especially **enterprise, coding, complex workflows, or AI confidentiality** — pivot straight to the matching Proof column and run the relevant discovery question from Section 8.

---

## 6. Where Workforce24 wins

Five pillars. For each: **claim -> proof to show -> talk track.**

1. **Data stays yours (self-host + encrypted secrets)**
   - Proof: Docker install, `team/<id>/` YAML in Git, AES-256-GCM secrets with fail-closed reads.
   - Talk track: "Sintra is cloud-only and processes in the US. Workforce24 was built so the workspace, credentials, and data never leave your environment."
2. **Deterministic first, AI where it helps (no credits, no model calls)**
   - Proof: app-only workflow `hubspot.get_ticket` -> `hubspot.update_ticket`; execution trail shows zero model calls vs a routed AI step.
   - Talk track: "Not every step needs a model. Ours can run app-to-app and cost nothing in tokens; AI is a step you add when judgment is needed. Sintra meters everything in credits."
3. **Workflows that finish multi-step work (with API, webhooks, schedules)**
   - Proof: 35 app starters + 6 catalog workflows; trigger from UI/API/webhook/schedule; webhook docs at `/docs/webhooks`.
   - Talk track: "Ask Sintra for a branching five-step workflow with an HTTP trigger. Their own site lists those as unavailable. Here it is as YAML in Git."
4. **Every run leaves a trail (step-level audit, permissions, RBAC)**
   - Proof: execution detail view — steps, tool calls, model route, tokens, failures; per-member tool permissions and sandboxed workspace.
   - Talk track: "This isn't a chat transcript. It's an execution record you can hand to an auditor, a manager, or a debugger."
5. **Extensible by design (real app packages, Git-native config, Builder Studio)**
   - Proof: marketplace package layout; app plugin contract enforced on install; team export/import.
   - Talk track: "When a process changes, you edit YAML and commit it. When we don't have an app, an engineer can add a real one."

**Also relevant:** BYOK / local model routing (Sintra has no BYOK `[VERIFY]`), and members for engineering/security/finance roles rather than content-only roles.

---

## 7. Where we lose (qualify honestly)

Do **not** fight for deals where the buyer wants all of the below:

- **"I don't have Docker and don't want any setup."** -> Sintra wins on time-to-value today.
- **"I need to post to Instagram/TikTok/LinkedIn today."** -> Sintra's social stack and website builder are deeper.
- **"I need 1,000 app connections on day one."** -> Sintra's Composio breadth wins today; our 9 apps are deliberate and deeper.
- **"Just do marketing content for me, cheap."** -> Sintra at $15.60/mo annual is the honest recommendation.

When you hit those, say so plainly and plant the seed: "If repeatable workflows, data control, or an audit trail become requirements, come back."

---

## 8. Objection handling

| Prospect / competitor says | Response |
| --- | --- |
| "Sintra gives me 12 employees for $15.60/mo." | "That's a great deal for marketing and admin work in the cloud. The question is whether the work you need can run app-only, on a schedule or webhook, with a step-by-step audit trail and your data staying local. That's what Workforce24 is for." |
| "Sintra has 1,000+ integrations." | "Breadth via a cloud connector is useful. Ask what each integration can actually do inside a multi-step workflow. We ship 9 apps as first-class packages with tools, workflows, and tests — and an engineer can add more." |
| "Why self-host? SaaS is easier." | "If your team requires credentials, files, and logs to stay on your infrastructure, self-hosting isn't a feature downgrade — it's the requirement. Our install is one line with Docker Desktop." |
| "Sintra has Brain AI shared memory." | "Shared context is table stakes. We give each member instructions, apps, skills, and tool permissions — and route models per team, including local models. Memory isn't the whole product." |
| "Your product is early / no customers." | "True — it's an early working product. We built the guardrails, audit trail, and compliance control program first. Try it locally; no credit meter." |
| "Can't I just use Team Chat?" | "Chat is a great interface for drafting. It won't branch, fire on a webhook, or leave a structured execution record. When the task becomes a process, that's the buying moment for us." |
| "What about compliance?" | "Sintra publishes a DPA and processes in the US `[VERIFY: their SOC 2/ISO status]`. Workforce24 is self-hosted with a SOC 2 control program and policy suite — not certified. Don't call either certified." |

---

## 9. Discovery questions (qualify before demo)

1. Walk me through a process that runs every week. How many steps, and which apps does it touch?
2. Does any step need to fire from an outside system (webhook/API), or branch on a condition?
3. Could any step run without a model at all?
4. Where are your credentials and customer data allowed to live? Any policy against US cloud processing?
5. Who needs to see what ran and prove it later — manager, auditor, customer?
6. Do you need members for engineering, finance, or support operations, or mostly content?
7. Who owns the machine this would run on? Do you have Docker Desktop?
8. What are you using today — Sintra, ChatGPT/Claude, Zapier, or manual work?

**Buying signals for us:** webhook/API requirement, no-model path, local data requirement, multi-step/branching workflow, audit trail, SSO/2FA/RBAC, engineering or finance roles.
**Buying signals for Sintra:** solo owner, content-first, social publishing, website builder, zero setup, tight monthly budget.

---

## 10. Trap questions (ask carefully, don't mislead)

- "How would Sintra run a five-step workflow across HubSpot, GitHub, and Slack with an approval branch?" *(Their own solutions page says chained multi-step workflows, branching, webhooks, and custom code are not available as of 2026-09-30. Re-verify before using.)*
- "Can Sintra call your internal database or your own API?" *(Their public pages say no public API and no internal DB connections.)*
- "What happens to credentials and data if your policy requires them to stay on your infrastructure?" *(Cloud-only, US processing.)*
- "Can you bring your own model key or run a local model?" *(No BYOK per their public pages `[VERIFY]`.)*
- "What does 250 credits cover for the process you described?"

**Landmines — never say:**
- "SOC 2 certified" (for us or them)
- Customer names, logos, counts, or "trusted by"
- Specific Workforce24 pricing or "free forever"
- Any claim about Sintra that isn't in Section 11 or freshly verified
- "Sintra is just a chatbot" — it's a real product with real strengths

---

## 11. Talk tracks & copy snippets

**Cold/warm email angle (ops leader):**
> Sintra AI is a good fit when you want cloud helpers to draft content. Workforce24 is different: a self-hosted workspace where your team members run multi-step workflows — app-only when possible, AI only when it helps — from a webhook, schedule, or the API, with a recorded trail behind every step. Worth 15 minutes to see if that's the gap?

**Discovery call opener:**
> Before we demo, tell me which process hurts most. If it's "write my social posts," we're probably not your tool today. If it's "this five-step ticket-to-Slack handoff needs to run on its own and be auditable," let me show you that exact workflow.

**Three-slide demo flow (15 min):**
1. Install line + Teams UI landing (self-hosted, local-first).
2. App-only workflow (HubSpot get -> update) showing **zero model calls** in the execution record.
3. Mixed workflow with an AI step + webhook trigger, then open the execution trail (steps, route, tokens, tool calls).

---

## 12. Sources (Sintra, checked 2026-12-26)

- Pricing: <https://sintra.ai/pricing> — $48.50/mo 1-month, $23.60/mo 3-month, $15.60/mo 12-month; 250 credits; 14-day money-back.
- AI Teammates: <https://sintra.ai/solutions/ai-teammates> — 12 employees, roles, flat pricing, seats/workspaces, credits.
- AI info page: <https://sintra.ai/llms-info> — company history ($17M seed June 2025), multi-model providers, security/privacy, Brain AI, no public API, US data processing, browser-use scope.
- Help center: <https://help.sintra.ai/en/articles/12266334-what-is-sintra-ai> and <https://help.sintra.ai/en/articles/12606924-what-is-a-sintra-ai-workspace-and-how-does-it-work> — Brain AI, Team Chat beta, automations, credits per workspace.
- Workflow automation limits: <https://sintra.ai/solutions/ai-workflow-automation> — explicitly lists no chained multi-step workflows, branching, webhooks, custom code, public API, internal DB connections, self-hosting (checked 2026-09-30 on their page).
- No-code builder limits: <https://sintra.ai/solutions/no-code-ai-agent-builder> — no public API, no internal DB, no self-hosting, no BYOK.
- Fit/non-fit checklist ("Sintra AI is great when..." / "But won't work if you want..."): screenshot shared by the team 2026-12-26; URL to confirm `[VERIFY]`. Lists enterprise, AI coding, multi-client project management, complex workflows, 1K+ product eCommerce, custom AI confidentiality, and unapproved publishing as not-for-Sintra.

**Workforce24 sources:** `marketing/copy/messaging.md` (claims, proof points, guardrails), `marketplace/` (9 apps, 25 members, 41 workflow yamls), `compliance/` (SOC 2 control program), `README.md` and `teams-app/README.md`.

---

## 13. Open items before this card ships

- [ ] Confirm the exact URL of Sintra's "great when / won't work if you want" checklist section shown in the 2026-12-26 screenshot and cite it in Section 12.
- [ ] Verify Workforce24 multi-team UI exposure and whether any human-approval step exists in workflows (marked `[VERIFY]` in Section 5b).
- [ ] Verify Sintra security/compliance status (SOC 2 / ISO / trust center) and BYOK claim against a current source.
- [ ] Re-check Sintra workflow limits page before external use; note the date checked in the footer.
- [ ] Confirm our current integration, member, and workflow counts against `marketplace/`; update if changed.
- [ ] Decide Workforce24 pricing position (do not publish numbers until finalized).
- [ ] Record a 3-minute demo of the three-slide flow for async sales follow-up.
- [ ] Legal review: ensure all Sintra statements are cited, dated, and framed as public claims.
- [ ] Produce the one-page external version (remove internal-only talk tracks and landmines).

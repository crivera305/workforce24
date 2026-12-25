# YC Application Draft — Workforce24

Working draft for the **Y Combinator Spring 2027** application.

| | |
| --- | --- |
| Apply at | https://www.ycombinator.com/apply |
| Spring 2027 on-time deadline | **Mon Feb 22, 2027, 8pm PT** (decisions by Mar 12) |
| Summer 2027 deadline | Mon Apr 26, 2027 |
| Batch | Mar–Jun 2027, in-person in San Francisco |
| Review | Rolling — applying earlier is better |

> **How to use this file**
> Everything not marked `[FOUNDER]` is pulled from this repository as of Dec 24, 2026.
> Every `[FOUNDER]` marker is a fact only you can supply — fill in all of them and
> delete the bracket text before submitting. Do not invent traction.
> The live form changes between batches; confirm wording at apply.ycombinator.com.

---

## 1. Founders

### Who writes code, or does other technical work on your product? Was any of it done by a non-founder? Please explain.

> `[FOUNDER: confirm]` I ([NAME]) designed and wrote the product. The codebase is
> 249 TypeScript files (~70k lines) in `teams-app/` plus the marketplace packages.
> I used AI coding tools (Cursor / Cursor Agent) as a writing accelerator;
> architecture, product decisions, and all review are mine, and no non-founder wrote
> product code. `[FOUNDER: adjust to the truth — if anyone else contributed, say who and what.]`

### Are you looking for a cofounder?

`[FOUNDER: answer honestly.]` YC funds solo founders regularly. If yes, say what
profile you want (e.g. "sales/founder who has sold to SMB operators"). If no, say
why you're moving fast solo. YC Co-founder Matching is a free option if you want one.

### How long have the founders known one another, and how did you meet?

`[FOUNDER: state years and concrete shared history — co-workers, school, previous project.]`

---

## 2. Company

### Company name
**Workforce24**

### Describe what your company does in 50 characters or less.

**Recommended (46 chars):**
> `AI team members with real apps and permissions`

Alternatives (all ≤50):
- `Local-first AI teammates that run real workflows` (48)
- `AI teammates that run your back-office workflows` (48)
- `Hire AI members with real apps and audit trails` (47)
- `Self-hosted AI team members for real workflows` (46)

### Company URL, if any
`[FOUNDER: deploy the existing landing page (teams-app/ui/public/landing.html) to your
domain first — e.g. https://workforce24.dev — and put it here.]`

### Please provide a link to the product, if any. (and demo login if required)
`[FOUNDER: two options, see "Before you submit" — (a) a hosted, single-tenant demo
with throwaway credentials, or (b) the self-hosted path:
`curl -fsSL https://<your-domain>/install.sh | sh` (needs Docker Desktop) —
if you use the installer, paste the first two lines of instructions in this box.]`

### Demo video
Attach the 2–3 minute demo recorded with `YC_DEMO_WALKTHROUGH.md` (limit: 3 min,
100 MB). Do not put the demo inside the founder video — this is its own field.

### What is your company going to make? Please describe your product and what it does or will do.

> Workforce24 is a self-hosted workspace where a small company creates AI team members —
> for example a Software Engineer, a Support Agent, or a Chief of Staff — gives each one
> a model, instructions, skills, and scoped access to real apps (HubSpot, GitHub, Slack,
> Twilio, a headless browser, FTP, OpenAI images, ElevenLabs, Runway), and assigns them
> workflows.
>
> A workflow is a short YAML list of steps. A step either calls an app directly
> (`hubspot.get_ticket`, `github.search_code`, `slack.send_channel`), or runs an AI step
> (`ai.run`) when judgment is needed. A workflow can be all app steps with zero model
> calls, or mix both. Workflows run from the browser UI, an HTTP API, a webhook, or a
> schedule, and every run records each step's inputs, outputs, logs, model/token usage,
> and failures in an execution trail you can inspect.
>
> Everything runs from one command (`curl -fsSL …/install.sh | sh`) on a laptop or a
> server: one Node process, SQLite, and plain YAML/JSON files you own. Members can also
> be chatted with directly, have their own workspaces with an OS-sandboxed shell, and
> keep memory and a knowledge base.
>
> Today the working product ships 9 real app integrations, 25 member role templates,
> 35 app workflow starters, a conversational Builder Studio, a Marketplace, login with
> SSO/passkeys/2FA, encryption at rest, and an auditable SOC 2 control program —
> no users or revenue yet `[FOUNDER: update if that changes before submitting]`.

### Where do you live now, and where would the company be based after YC?

`[FOUNDER: City, Country currently → San Francisco Bay Area, USA after YC.]`

### Explain your decision regarding location.

`[FOUNDER: real reason — e.g. "We want to be in SF during the batch for the YC
network and early US design partners; we can run the company from anywhere because
the product is self-hosted software."]`

---

## 3. Progress

### How far along are you?

> Working end-to-end product, not a prototype:
>
> - **Product:** Teams control plane with members, YAML workflows (AI and app-only
>   steps), schedules, webhooks, API, SSE member chat, Builder Studio (conversational
>   builder), Marketplace, knowledge base, memory, and a full execution trail.
> - **Integrations:** 9 real apps — HubSpot, GitHub, Slack, Twilio, ElevenLabs,
>   Browser (bundled headless Chromium sidecar), Runway, OpenAI Image, FTP — with 35
>   ready-made app workflows plus 6 catalog workflows.
> - **Catalog:** 25 member role templates (CEO, COO, CTO, Software Engineer, Support,
>   Sales, HR, Finance, …).
> - **Auth & security:** portal login with sessions, TOTP 2FA, WebAuthn passkeys, OIDC
>   SSO, RBAC, rate limiting, CSP; AES-256-GCM encryption at rest for secrets and
>   customer data; encrypted backups with tested restore drills; OS-sandboxed member
>   workspaces (bubblewrap on Linux, `sandbox-exec` on macOS); security-event log.
> - **Compliance:** full SOC 2 policy suite, TSC-mapped controls, risk register,
>   incident/breach/DR runbooks in `compliance/`, plus an in-app SOC 2 readiness page.
> - **Operations:** structured logs, Prometheus metrics, OpenTelemetry/OTLP tracing,
>   Sentry-compatible error tracking, hourly retention purges, DSAR export/erasure.
> - **Distribution:** one-line Docker installer (`install.sh`) and a marketing landing
>   page at `/landing` (also shown at `/` when signed out).
> - **Quality:** typecheck clean, 692 tests passing across 128 test files (last verified
>   Dec 24, 2026).
>
> Built by one founder over `[FOUNDER: duration, e.g. "X months, Y of them full-time"]`.
> No paying users yet `[FOUNDER: update if untrue]`.

### How long have each of you been working on this? How much of that has been full-time? Please explain.

`[FOUNDER: e.g. "I started Workforce24 in Month Year. I have worked on it full-time since
Month Year; before that it was evenings and weekends while at ..."]`

### What tech stack are you using, or planning to use, to build this product? Include AI models and AI coding tools you use.

> **Runtime:** Node 22 + TypeScript 6 (`tsx`, no bundler), a single process, SQLite
> (`node:sqlite`), YAML/JSON config, no frontend framework (vanilla JS/CSS served on
> the fly). Dependencies are deliberately few: `zod`, `js-yaml`, `ws`,
> `@simplewebauthn/server`, and three agent SDKs.
>
> **AI:** `@grok/agent-sdk` for the platform agent scaffold (tools, hooks, evals);
> `@earendil-works/pi-coding-agent` as the core member harness (OpenAI, Anthropic,
> DeepSeek, and local OpenAI-compatible models via LM Studio / Ollama); `@cursor/sdk`
> as the Cursor adapter. Models are routed per team by priority and can be skipped
> entirely for app-only workflows.
>
> **Infra:** Docker Compose (app + headless Chromium sidecar + self-hosted Kokoro TTS
> sidecar), GitHub Actions CI (typecheck + tests + secret scan + dependency audit).
>
> **AI coding tools:** Cursor (Agent mode) for day-to-day development
> `[FOUNDER: confirm/edit]`.

### Are people using your product?

`[FOUNDER: answer truthfully — "No, not yet" is acceptable.]` If you have started
user conversations, this is where to state the number of design partners, pilot
conversations, or weekly active users and what they actually do with it. YC asks for
active users, not signups.

### Do you have revenue?

`[FOUNDER: "No" is acceptable at this stage. If yes: MRR, growth rate, number of
paying customers, and what they pay for.]`

### Previous batch / accelerator

`[FOUNDER: if this is a re-application, state exactly what changed in numbers.
If none, "No".]`

---

## 4. Idea

### Why did you pick this idea to work on? Do you have domain expertise in this area? How do you know people need what you're making?

`[FOUNDER: write the real story — this is one of the most important answers.]`
Useful raw material from the repo (use only what is true):
- The seed team `VisitorHive` ([team/1](teams-app/team/1/team.yaml)) is modelled on a
  real PHP 7.2 / Symfony 4.4 product workflow: HubSpot backlog ticket prequalification,
  GitHub Dependabot vulnerabilities → HubSpot ticket, HubSpot bug-ticket triage with
  code pointers → Slack, PR risk brief.
- App workflow starters include real operator jobs: ElevenLabs customer-support call →
  HubSpot ticket, HubSpot ticket digests, GitHub PR/dependabot digests, Twilio SMS/voice
  alerts.
- Answer: what you saw teams doing manually, why existing tools failed you, and what
  evidence (conversations, waitlist, design partners, your own daily use) says people
  need it.

### Who are your competitors? What do you understand about your business that they don't?

> **Competitors / alternatives:** Zapier & n8n (workflow automation, AI added as a
> step), general assistants (ChatGPT, Claude, Copilot), and cloud "AI employee" /
> agent platforms (Lindy, Relevance AI, CrewAI, Copilot Studio, OpenAI agent tooling).
>
> **What we understand differently:** most real back-office work is a repeatable,
> auditable process, not an open-ended chat. Teams need:
> 1. **Named roles with least-privilege access** to real apps — not a bot with every
>    credential.
> 2. **Deterministic automation first, AI only where judgment helps.** Many workflows
>    should run with zero model calls; AI is a step, not the product.
> 3. **Self-hosted, local-first, plain files.** Configuration lives in YAML/JSON in Git;
>    the customer's data, credentials, and execution history stay on their machine or
>    their cloud, not ours. That is what makes it sellable to companies with compliance
>    review.
> 4. **An audit trail for everything.** Every trigger, step, model route, token cost,
>    tool call, and failure is recorded and inspectable.
>
> This is why the product already ships encryption at rest, sandboxed member shells,
> SSO/passkeys/2FA, backups/DR, and a SOC 2 control program before it has a user —
> the buyer for AI that touches company systems is the buyer who asks for those first.

### How do or will you make money? How much could you make?

> **Draft — `[FOUNDER: pick and validate with 5+ customer conversations before submitting]`**
>
> Open-core, three tiers:
> 1. **Community / self-hosted — free.** Everything in this repo; bring your own model
>    keys. Distribution and bottom-up adoption.
> 2. **Cloud Teams — paid per active member/month** (e.g. `$[29]/member/month`).
>    We host it, manage upgrades, and cover model routing. Customer can still bring
>    their own provider keys (`[FOUNDER: confirm pricing]`).
> 3. **Enterprise self-hosted — annual license + support** (SSO, compliance package,
>    air-gapped, custom integrations). This is the upsell for regulated / security-
>    reviewed buyers, and it is already the direction the repo is built for.
>
> **Model economics:** customers bring their own model keys, so inference cost is
> theirs; our gross margin is software. When we do host models, usage is metered per
> member.
>
> **Rough market framing (bottom-up, replace with your own numbers):** `[FOUNDER:
> number of SMB/mid-market teams in your beachhead × realistic annual price × share
> you can reach]`. Start with a narrow beachhead you can sell to this quarter rather
> than a top-down "$50B TAM" figure.

### If you had any other ideas you considered applying with, please list them.

`[FOUNDER: 1–3 honest ideas or "None — this is the one I want to work on."]`

---

## 5. Equity

### Have you formed ANY legal entity yet?

`[FOUNDER: state the truth. If none: "Not yet — I am prepared to incorporate as a
Delaware C-corp if accepted." (A one-person run through an existing LLC is fine too;
say which.)]`

### Have you taken any investment yet?

`[FOUNDER: SAFEs, friends & family, none, amounts and dates.]`

### Are you currently fundraising?

`[FOUNDER: yes/no, amount, and whether you will fundraise during or after YC.]`

---

## 6. Curious

### What convinced you to apply to Y Combinator? Did someone encourage you to apply?

`[FOUNDER: specific reason + any YC alum/founder who encouraged you + referral
relationship, if any.]`

### How did you hear about Y Combinator?

`[FOUNDER: e.g. YC content, Startup School, a founder, a friend.]`

---

## 7. Videos

### Founder video — 1 minute, every founder appears and speaks

YC guidance: do not read a script, do not make a produced ad, and do not put the
product demo in this video (the demo goes in its own field). Speak from a few notes.

- **0:00–0:10** — Who you are, where you're based, what you're building in one sentence
  ("AI team members that work in your real apps, with real permissions").
- **0:10–0:30** — The problem you watched happen and who has it. One concrete example
  from your own experience.
- **0:30–0:50** — What you've built so far and the single most impressive thing
  ("I built the whole thing solo: 9 real integrations, encrypted state, sandboxed
  members, 692 tests").
- **0:50–1:00** — Why you, and why now.

### Product demo — 2–3 minutes, screen recording

Follow [`YC_DEMO_WALKTHROUGH.md`](YC_DEMO_WALKTHROUGH.md). Target: show one app-only
workflow run end-to-end from the UI through the execution trail, plus (if a provider
key is configured) one AI member turn. Record at 1280×800, speak over it, upload under
3 minutes and 100 MB.

---

## 8. Likely YC interview questions (prep)

1. **What do you make?** — One plain sentence, then the two-step model: members with
   scoped app access + workflows that run on schedules, triggers, or webhooks.
2. **Who is the customer and what do they pay for?** — Pick one narrow beachhead
   (`[FOUNDER: decide — e.g. SMB ops teams on HubSpot + Slack]`); describe the job
   that gets done and what they move from (manual work, Zapier + ChatGPT, a VA).
3. **Why won't Zapier/OpenAI/Copilot just do this?** — Per-member least privilege,
   self-hosted/encrypted/auditable, deterministic steps with AI only where needed,
   YAML/Git config.
4. **Who actually feels this pain first?** — Name a real person/role and what they
   do today.
5. **How did you build all this alone?** — Be specific: small dependency footprint,
   thin adapters, heavy tests; AI coding tools used honestly.
6. **Show me a workflow actually running.** — Demo: app-only "Browser: Capture Page"
   → execution trail; then explain the AI step.
7. **What's the first paid thing?** — A design partner / pilot at a named price, for
   a named outcome (e.g. "HubSpot backlog triage running daily").
8. **What's hard for a competitor to copy?** — The integration depth per app +
   permission model + audit trail + compliance posture; the OSS/Git distribution loop.
9. **What are the biggest risks?** — Model/provider dependence (mitigated by the
   multi-provider harness + app-only steps), adoption friction (one-line install),
   trust (local-first + encryption + audit).
10. **What do you want from YC?** — First customers in your beachhead, network for
    design partners, help picking the first paid wedge.

---

## 9. Before you submit — checklist

### Repo and distribution (can do now)
- [x] Working tree committed and clean (`git status` clean, `make docker-verify` green)
- [ ] **Add a git remote and push** — `git remote -v` is currently empty
- [ ] Deploy the existing landing page (`teams-app/ui/public/landing.html` + `/landing/*`)
      to a public domain so the Company URL works
- [ ] Make `curl -fsSL https://<domain>/install.sh | sh` work for a stranger on a
      fresh machine (the installer is served by the app; test on a clean Docker host)
- [ ] Decide the product link: hosted demo with throwaway credentials **or** the
      self-hosted one-liner (do not expose the current app publicly — it is built for
      local/trusted operators, and plugins run in-process)

### Application content
- [ ] Replace every `[FOUNDER]` marker in this file
- [ ] Get 3–5 real customer conversations and put the learnings in "Are people using
      your product?" and "Why did you pick this idea?"
- [ ] Pick and validate the business model and the 50-character description
- [ ] Finalize legal basics (entity/incorporation plan, any prior funding)

### Videos
- [ ] Record the 1-minute founder video (all founders on camera)
- [ ] Record the 2–3 minute product demo using `YC_DEMO_WALKTHROUGH.md`
- [ ] Check the demo file is < 3 min and < 100 MB

### Submit
- [ ] Create an account at https://www.ycombinator.com/apply and fill every field
- [ ] Re-read the answers once for plain, matter-of-fact language (no marketing-speak)
- [ ] Submit before **Mon Feb 22, 2027, 8pm PT** (rolling review — earlier is better)

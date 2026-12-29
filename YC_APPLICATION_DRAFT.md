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
> Everything not marked `[FOUNDER]` is pulled from this repository as of Dec 26, 2026.
> Every `[FOUNDER]` marker is a fact only you can supply — fill in all of them and
> delete the bracket text before submitting. Do not invent traction.
> The live form changes between batches; confirm wording at apply.ycombinator.com.

---

## 1. Founders

### Who writes code, or does other technical work on your product? Was any of it done by a non-founder? Please explain.

> `[FOUNDER: confirm]` I ([NAME]) designed and wrote the product. The codebase is
> 371 TypeScript files (~97k lines) in `teams-app/` plus 11 TypeScript files
> (~3.9k lines) in the standalone `agents-app/` product and the marketplace packages.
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

**Recommended (44 chars):**

> `Enterprise Level AI Workforce Teams & Agents`

Alternatives (all ≤50):

- `AI agents for SMB, AI teams for enterprise` (42)
- `AI team members with real apps and permissions` (46)
- `Hire AI members with real apps and audit trails` (47)
- `Cloud or self-hosted AI agents and AI teams` (43)

### Company URL, if any

`[FOUNDER: deploy the existing landing page (teams-app/ui/public/landing.html) to your domain first — e.g. https://workforce24.dev — and put it here. Confirm the cloud-hosted Teams app is live at https://teams.workforce24.dev (Agents already points its "Upgrade to Teams" flow there) and link it as the product URL if it is.]`

### Please provide a link to the product, if any. (and demo login if required)

`[FOUNDER: options, see "Before you submit" — (a) the cloud-hosted Teams app at https://teams.workforce24.dev with a demo login, (b) the Agents app (cloud or self-hosted, same account, upgrades to Teams in place), or (c) the self-hosted path:` curl -fsSL https:///install.sh | sh `(needs Docker Desktop) — if you use the installer, paste the first two lines of instructions in this box.]`

### Demo video

Attach the 2–3 minute demo recorded with `YC_DEMO_WALKTHROUGH.md` (limit: 3 min,
100 MB). Do not put the demo inside the founder video — this is its own field.

### What is your company going to make? Please describe your product and what it does or will do.

> Workforce24 is an enterprise-level AI workforce platform — **AI Workforce Teams &
> Agents** — sold as a two-step ladder: **Agents** for SMBs and **Teams** for
> enterprise. An SMB starts self-serve in Agents, hires separate
> AI agents for a specific role, connects real apps, and runs them on a schedule. When
> they need agents working as a team, they upgrade in place on the same account to
> **Teams** — the enterprise control plane — where a company creates named AI team
> members (Software Engineer, Support Agent, Chief of Staff, …), gives each one a
> model, instructions, skills, and scoped access to real apps (HubSpot, GitHub, Slack,
> Twilio, a headless browser, FTP, OpenAI images, ElevenLabs, Runway), and assigns
> them workflows.
>
> A workflow is a short YAML list of steps. A step either calls an app directly
> (`hubspot.get_ticket`, `github.search_code`, `slack.send_channel`), or runs an AI step
> (`ai.run`) when judgment is needed. A workflow can be all app steps with zero model
> calls, or mix both. Workflows run from the browser UI, an HTTP API, a webhook, or a
> schedule, and every run records each step's inputs, outputs, logs, model/token usage,
> and failures in an execution trail you can inspect.
>
> Teams is cloud-hosted at `https://teams.workforce24.dev` — sign in anywhere, nothing
> to install — and an enterprise customer can export the same team config and run it
> self-hosted inside their own environment from one command
> (`curl -fsSL …/install.sh | sh`): one Node process, SQLite, and plain YAML/JSON files
> they own. Either way members can be chatted with directly, have their own workspaces
> with an OS-sandboxed shell, and keep memory and a knowledge base.
>
> The ladder is **Agents (SMB) → Teams (Enterprise)**: Agents is the low-friction
> SMB plan (credit-metered, capped at 3 agents in the current build) and Teams is the
> enterprise product with unlimited agents, team delegation, multi-step workflows,
> execution trails, RBAC, SSO, and compliance controls, on the same account.
>
> Today the working product ships 9 real app integrations, 32 member role templates,
> 35 app workflow starters, a conversational Builder Studio, a Marketplace, login with
> SSO/passkeys/2FA, encryption at rest, and auditable SOC 2 and HIPAA control
> programs — no users or revenue yet `[FOUNDER: update if that changes before submitting]`.

### Where do you live now, and where would the company be based after YC?

`[FOUNDER: City, Country currently → San Francisco Bay Area, USA after YC.]`

### Explain your decision regarding location.

`[FOUNDER: real reason — e.g. "We want to be in SF during the batch for the YC network, early SMB design partners on Agents, and enterprise buyers for Teams; we can run the company from anywhere because Teams is cloud-hosted with a self-hosted export for enterprises that require it."]`

---

## 3. Progress

### How far along are you?

> Working end-to-end product, not a prototype:
>
> - **Product:** Two products on one stack — **Agents** (SMB: standalone AI agents,
> credit-metered, 3-agent cap, separate container, 11 TypeScript files, ~3.9k
> lines) and **Teams** (Enterprise: control plane with members, YAML workflows for
> AI and app-only steps, schedules, webhooks, API, SSE member chat, Builder Studio,
> Marketplace, knowledge base, memory, and a full execution trail). They share
> accounts and workspaces, so Agents upgrades to Teams in place.
> - **Deployment:** cloud-hosted Teams at `https://teams.workforce24.dev` (same
> account as Agents) plus self-hosted export and a one-line Docker installer
> (`install.sh`) for enterprise customers who need it inside their own
> environment.
> - **Integrations:** 9 real apps — HubSpot, GitHub, Slack, Twilio, ElevenLabs,
> Browser (bundled headless Chromium sidecar), Runway, OpenAI Image, FTP — with 35
> ready-made app workflows plus 8 catalog workflows.
> - **Catalog:** 32 member role templates (CEO, COO, CTO, Software Engineer, Support,
> Sales, HR, Finance, …).
> - **Auth & security:** portal login with sessions, TOTP 2FA, WebAuthn passkeys, OIDC
> SSO, RBAC, rate limiting, CSP; AES-256-GCM encryption at rest for secrets and
> customer data; encrypted backups with tested restore drills; OS-sandboxed member
> workspaces (bubblewrap on Linux, `sandbox-exec` on macOS); security-event log.
> - **Compliance:** full SOC 2 policy suite (TSC-mapped controls, risk register,
> incident/breach/DR runbooks) and a HIPAA readiness program (45 CFR Part 164
> control mapping, risk analysis, BAA register, breach procedure) in `compliance/`,
> plus in-app SOC 2 and HIPAA readiness pages for Super Admins.
> - **Operations:** structured logs, Prometheus metrics, OpenTelemetry/OTLP tracing,
> Sentry-compatible error tracking, hourly retention purges, DSAR export/erasure.
> - **Distribution:** cloud-hosted Teams signup (Agents → Teams upgrade on the same
> account), a one-line Docker installer (`install.sh`) for self-hosted
> deployments, and a marketing landing page at `/landing` (also shown at `/` when
> signed out).
> - **Quality:** typecheck clean, 743 tests across 134 test files (726 for Teams,
> 17 for Agents; last verified Dec 26, 2026).
>
> Built by one founder over `[FOUNDER: duration, e.g. "X months, Y of them full-time"]`.
> No paying users yet `[FOUNDER: update if untrue]`.

### How long have each of you been working on this? How much of that has been full-time? Please explain.

`[FOUNDER: e.g. "I started Workforce24 in Month Year. I have worked on it full-time since Month Year; before that it was evenings and weekends while at ..."]`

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

`[FOUNDER: "No" is acceptable at this stage. If yes: MRR, growth rate, number of paying customers, and what they pay for.]`

### Previous batch / accelerator

`[FOUNDER: if this is a re-application, state exactly what changed in numbers. If none, "No".]`

---

## 4. Idea

### Why did you pick this idea to work on? Do you have domain expertise in this area? How do you know people need what you're making?

`[FOUNDER: write the real story — this is one of the most important answers.]`
Useful raw material from the repo (use only what is true):

- The seed team `VisitorHive` ([team-seeds/1](teams-app/team-seeds/1/team.yaml)) is modelled on a
real PHP 7.2 / Symfony 4.4 product workflow: HubSpot backlog ticket prequalification,
GitHub Dependabot vulnerabilities → HubSpot ticket, HubSpot bug-ticket triage with
code pointers → Slack, PR risk brief.
- App workflow starters include real operator jobs: ElevenLabs customer-support call →
HubSpot ticket, HubSpot ticket digests, GitHub PR/dependabot digests, Twilio SMS/voice
alerts.
- The scale story: **Agents (SMB) is the self-serve on-ramp; Teams (Enterprise) is the
expansion** — same account, same stack, cloud-hosted or self-hosted export.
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
>
> 1. **Named roles with least-privilege access** to real apps — not a bot with every
> credential.
> 2. **Deterministic automation first, AI only where judgment helps.** Many workflows
> should run with zero model calls; AI is a step, not the product.
> 3. **Deployment fit: cloud-hosted or self-hosted, plain files.** Teams is
> cloud-hosted for SMBs and teams that want zero ops, and enterprise customers can
> export the same config and run it inside their own environment so data,
> credentials, and execution history stay on their infrastructure. Configuration
> lives in YAML/JSON in Git. That is what makes it sellable both bottom-up and to
> companies with compliance review.
> 4. **An audit trail for everything.** Every trigger, step, model route, token cost,
> tool call, and failure is recorded and inspectable.
>
> This is why the enterprise Teams tier already ships encryption at rest, sandboxed
> member shells, SSO/passkeys/2FA, backups/DR, and SOC 2 and HIPAA control programs
> before it has a user — the buyer for AI that touches company systems is the buyer
> who asks for those first. Agents is the SMB on-ramp into that enterprise product:
> a self-serve account that expands into Teams instead of a competitor's tool.

### How do or will you make money? How much could you make?

> **Draft — `[FOUNDER: pick and validate with 5+ customer conversations before submitting]`**
>
> One ladder, two tiers: **Agents (SMB) → Teams (Enterprise)**. Same account, in-place
> upgrade — the SMB tier is the wedge, the enterprise tier is the scale.
>
> 1. **Agents — SMB, self-serve.** A single low-friction plan, credit-metered with a
> 3-agent cap in the current build; cloud or local, same account as Teams. This is
> the paid on-ramp and the distribution engine (`[FOUNDER: confirm price and credits]`).
> 2. **Teams — Enterprise.** Unlimited agents, Team Chat delegation, multi-step
> workflows, execution trails, RBAC, SSO, and compliance controls. Sold cloud-hosted
> per active member/month (e.g. `$[29]/member/month`) or as an annual enterprise
> license + support with cloud-hosted, dedicated, or self-hosted/air-gapped
> deployment and custom integrations. This is the expansion and enterprise
> contract (`[FOUNDER: confirm pricing and deployment packaging]`).
>
> A customer never migrates: they start in Agents and upgrade to Teams on the same
> account. Self-hosted community distribution (`[FOUNDER: confirm license/open-source wording before stating publicly]`) stays the bottom of the funnel.
>
> **Model economics:** customers bring their own model keys, so inference cost is
> theirs; our gross margin is software. When we host models or sell Agents credits,
> usage is metered.
>
> **Rough market framing (bottom-up, replace with your own numbers):** `[FOUNDER: SMB Agents accounts (number of SMBs in beachhead × monthly price) expanding into Teams seats, plus enterprise Teams contracts (number of target enterprise accounts × annual contract value)]`. Start with a narrow SMB beachhead you can sell this
> quarter, then show the Agents → Teams expansion path rather than a top-down
> "$50B TAM" figure.

### If you had any other ideas you considered applying with, please list them.

`[FOUNDER: 1–3 honest ideas or "None — this is the one I want to work on."]`

---

## 5. Equity

### Have you formed ANY legal entity yet?

`[FOUNDER: state the truth. If none: "Not yet — I am prepared to incorporate as a Delaware C-corp if accepted." (A one-person run through an existing LLC is fine too; say which.)]`

### Have you taken any investment yet?

`[FOUNDER: SAFEs, friends & family, none, amounts and dates.]`

### Are you currently fundraising?

`[FOUNDER: yes/no, amount, and whether you will fundraise during or after YC.]`

---

## 6. Curious

### What convinced you to apply to Y Combinator? Did someone encourage you to apply?

`[FOUNDER: specific reason + any YC alum/founder who encouraged you + referral relationship, if any.]`

### How did you hear about Y Combinator?

`[FOUNDER: e.g. YC content, Startup School, a founder, a friend.]`

---

## 7. Videos

### Founder video — 1 minute, every founder appears and speaks

YC guidance: do not read a script, do not make a produced ad, and do not put the
product demo in this video (the demo goes in its own field). Speak from a few notes.

- **0:00–0:10** — Who you are, where you're based, what you're building in one sentence
("Enterprise-level AI workforce — Teams and Agents: agents for SMBs that grow into
AI teams for the enterprise").
- **0:10–0:30** — The problem you watched happen and who has it (SMB on Agents;
enterprise on Teams). One concrete example from your own experience.
- **0:30–0:50** — What you've built so far and the single most impressive thing
("I built the whole thing solo: 9 real integrations, cloud-hosted Teams with
self-hosted export, encrypted state, sandboxed members, 743 tests").
- **0:50–1:00** — Why you, and why now.

### Product demo — 2–3 minutes, screen recording

Follow [`YC_DEMO_WALKTHROUGH.md`](YC_DEMO_WALKTHROUGH.md). Target: show one app-only
workflow run end-to-end from the UI through the execution trail, plus (if a provider
key is configured) one AI member turn. Record at 1280×800, speak over it, upload under
3 minutes and 100 MB.

---

## 8. Likely YC interview questions (prep)

1. **What do you make?** — "Enterprise-level AI workforce Teams & Agents." Then the
ladder: **Agents for SMBs**
(separate agents with scoped app access, self-serve) upgrades in place to **Teams
for Enterprise** (named members + workflows that run on schedules, triggers, or
webhooks, cloud-hosted or self-hosted).
2. **Who is the customer and what do they pay for?** — Two-step ladder: start with a
narrow SMB beachhead in **Agents** (`[FOUNDER: decide — e.g. SMB ops teams on HubSpot + Slack]`); the same account upgrades to **Teams** for enterprise buyers
(workflows, RBAC, SSO, compliance, cloud-hosted or self-hosted). Describe the job
that gets done and what they move from (manual work, Zapier + ChatGPT, a VA).
3. **Why won't Zapier/OpenAI/Copilot just do this?** — Per-member least privilege,
cloud-hosted or self-hosted/encrypted/auditable, deterministic steps with AI only
where needed, YAML/Git config, and an SMB → enterprise ladder on one account.
4. **Who actually feels this pain first?** — Name a real person/role and what they
do today.
5. **How did you build all this alone?** — Be specific: small dependency footprint,
thin adapters, heavy tests; AI coding tools used honestly.
6. **Show me a workflow actually running.** — Demo: app-only "Browser: Capture Page"
→ execution trail; then explain the AI step.
7. **What's the first paid thing?** — An SMB on Agents at a named price self-serving
into the product, or a Teams design partner / pilot for a named outcome (e.g.
"HubSpot backlog triage running daily").
8. **What's hard for a competitor to copy?** — The integration depth per app +
permission model + audit trail + enterprise compliance posture; the same-account
Agents (SMB) → Teams (Enterprise) ladder; the cloud + self-hosted export
deployment story; the OSS/Git distribution loop.
9. **What are the biggest risks?** — Model/provider dependence (mitigated by the
multi-provider harness + app-only steps), adoption friction (cloud self-serve
signup or one-line install), trust (cloud-hosted or self-hosted + encryption +
audit).
10. **What do you want from YC?** — First SMB Agents customers, enterprise design
partners for Teams, network for design partners, help picking the first paid
wedge.

---

## 9. Before you submit — checklist

### Repo and distribution (can do now)

- [x] Working tree committed and clean (`git status` clean, `make docker-verify` green)
- [ ] **Add a git remote and push** — `git remote -v` is currently empty
- [ ] Deploy the existing landing page (`teams-app/ui/public/landing.html` + `/landing/*`)
  ```
  to a public domain so the Company URL works
  ```
- [ ] Confirm the cloud-hosted Teams app is live at `https://teams.workforce24.dev`
  ```
  with a demo login (Agents already points its "Upgrade to Teams" CTA there)
  ```
- [ ] Make `curl -fsSL https://<domain>/install.sh | sh` work for a stranger on a
  ```
  fresh machine (the installer is served by the app; test on a clean Docker host)
  ```
- [ ] Decide the product link: cloud-hosted Teams demo login **or** Agents cloud /
  ```
  self-hosted **or** the self-hosted Teams one-liner (do not expose the current
  local app publicly — it is built for local/trusted operators, and plugins run
  in-process)
  ```

### Application content

- [ ] Replace every `[FOUNDER]` marker in this file
- [ ] Get 3–5 real customer conversations and put the learnings in "Are people using
  ```
  your product?" and "Why did you pick this idea?"
  ```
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

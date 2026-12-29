# VISION — The operating system that agents and teams run on

**The AI factory: fully autonomous AI organizations, built on Workforce24.**

> **Status:** Strategy / vision doc. Grounded in this repository as of **Dec 26, 2026**.
> Everything in "What exists today" is backed by code or config in this repo;
> everything in "What is missing" is explicitly marked as not found in the repo
> (not a claim that it is impossible — just not built yet).
>
> Read alongside [`ARCHITECTURE.md`](ARCHITECTURE.md) (how the system works) and
> [`YC_APPLICATION_DRAFT.md`](YC_APPLICATION_DRAFT.md) (current go-to-market
> narrative). This file is the north star; those are the present-tense story.

---

## 1. The thesis

**Workforce24 is the operating system that agents and teams run on.**

An operating system sits between the hardware and the programs, and it provides
the resources every program needs so they can run together on one machine:
scheduling, protected memory and boundaries, device access, permissions, logs,
and a shell to manage it all. Workforce24 is that layer for AI work:

| OS concept | Workforce24 |
| --- | --- |
| Processes / programs | Members (agents and teams) and the workflows they run |
| Hardware / devices | Models, harnesses, and real apps (HubSpot, GitHub, Slack, Browser, …) |
| Memory | Two-tier team/member memory and knowledge base |
| Users & permissions | Members with least-privilege app/tool permissions, delegate rosters, RBAC/SSO |
| Scheduler & IPC | Schedules, webhooks, triggers, tasks, delegation, chat sessions |
| Filesystem | Member workspaces, plain YAML/JSON config in Git, encrypted state root |
| Kernel / audit log | Execution trail: every step, event, task, token, cost, failure |
| Security | OS-sandboxed shells, encryption at rest, approval gates, budget caps |
| Shell / admin | Teams UI, Builder Studio, Marketplace, Agent SDK/CLI |

On top of that OS, an operator can build an **AI factory** — the machinery for
standing up and running organizations whose work is done by AI members:

1. **Define an organization** — roles, reporting/delegation lines, permissions,
   tools, and operating procedures.
2. **Set intent** — goals, outcomes, and standing responsibilities.
3. **Let the organization work** — members sense state, plan, delegate, act through
   real apps, and escalate when judgment or authority is missing.
4. **Keep it trustworthy** — least-privilege access, approval gates, spend
   controls, and an audit trail behind every action.
5. **Improve it** — outcomes feed back into planning, routing, and policy.

A **fully autonomous AI organization** closes that loop without a human typing the
next instruction. Humans remain in the loop where the organization says they must
be — setting goals, approving irreversible actions, reviewing exceptions — but not
as the trigger for routine work.

Today the product is a strong **operating system + execution rail** with a human at
the trigger. This document maps what already exists to that thesis, names the
gaps honestly, and proposes the sequence to close them.

### Positioning language

- **Canonical:** *The operating system that agents and teams run on.*
- **Existing brand language to unify with:** `marketing/copy/messaging.md` and the
  landing page already call Workforce24 "the local-first operating system for
  teams of members." Extend that phrase to cover both **agents** (SMB) and
  **teams** (enterprise), and keep "local-first / cloud or self-hosted" as a
  modifier, not the primary noun.
- **AI factory / autonomous organizations** is the *outcome* customers get from
  running on the OS — not a replacement for the OS positioning.
- Avoid OS claims that aren't true of the shipped system (e.g. multi-tenant
  isolation, arbitrary third-party process hosting). It is an operating system
  for agents and teams *this product defines and runs*, not a general kernel.

---

## 2. Where Workforce24 stands: the autonomy ladder

| Level | Name | Who decides what work happens | State in this repo |
| --- | --- | --- | --- |
| **L0** | **Tool-assisted team** | Human authors a workflow; human/UI/API/webhook/schedule triggers it | **Shipped.** Members, workflows, schedules, webhooks, execution trails, 9 app integrations, Builder Studio, Marketplace |
| **L1** | **Proactive team** | Organization inspects its own state and surfaces/acts on routine triggers; operator approves the loop once | **Partially shipped.** `team.activity_digest`, `team.schedule_health`, `team.usage_report` steps; 84 proactivity prompt cards; prompt-to-schedule; Agents automations (recurring + event triggers). Still needs a human to schedule or click the prompt, and nothing routes findings back into action automatically |
| **L2** | **Delegated organization** | Members hold standing roles, receive/assign tasks, hand off work to peers, and complete multi-step work without a human per step | **Primitives only.** Delegate rosters in `permissions.yaml`, `delegation.autonomous` flag, task records with `delegate_to` / `requested_by`, capability-fallback delegation in chat. No autonomous dispatch/queue/escalation engine |
| **L3** | **Goal-driven, self-improving organization** | Humans set objectives and guardrails; the organization plans, executes, re-plans from outcomes, and improves its own policies and evals | **Not built.** No goal/objective object, planner, outcome metrics loop, budget enforcement, or autonomy evals |

The strategic move is **L0 → L1 → L2 → L3 without abandoning the properties
that make L0 sellable**: deterministic-first execution, least privilege, audit
trails, plain YAML/Git config, cloud or self-hosted, bring-your-own-model.

---

## 3. What exists today (the raw material)

### 3.1 Named roles and an org chart in config

- **32 role templates** in `marketplace/members/` (ai-deck-builder, blog-writer,
  business-analyst, ceo, cfo, chief-of-staff, content-strategist, coo, cto,
  customer-success-manager, customer-support-specialist, data-engineer,
  database-administrator, devops-engineer, email-outreach-writer, finance-analyst,
  hr-manager, lead-magnet-helper, marketing-manager, personal-brand-assistant,
  product-manager, project-manager, qa-engineer, sales-development-representative,
  sales-representative, security-engineer, social-media-captioner,
  software-architect, software-engineer, sop-builder, technical-support-engineer,
  ux-ui-designer). `teams-app/catalog/members/` currently has **ceo** and
  **software-engineer** installed as reference packages.
- A **member** (`<team config root>/<teamId>/member/<memberId>/`, `TEAMS_TEAM_ROOT`) carries:
  - `member.yaml` — name, description, category, provider/model, apps, skills,
    `delegation.autonomous` (default `false` in templates), voice settings.
  - `instructions.md` — its role prompt.
  - `permissions.yaml` — `members` (delegate roster), `knowledge`, `tools`,
    `workflows`.
- **Delegation roster is real config**: `permissions.members` is read into the
  member prompt as "Members it can delegate to" and used by
  `resolveCapabilityActor()` (`bot/lib/member-chat-support.ts`) so a member can
  fall back to a permitted peer that has the capability it lacks.

### 3.2 Least-privilege access to real apps

- 9 real integrations under `teams-app/catalog/apps/`: **browser** (headless
  Chromium via CDP sidecar), **elevenlabs**, **ftp**, **github**, **hubspot**,
  **openai**, **runway**, **slack**, **twilio**.
- Each app package ships its own `plugin.ts`, `host/`, `tools/`, `ui/`, tests,
  and workflow starters. Per-member assignment narrows tools and procedures.
- Credentials are encrypted at rest (`bot/lib/secrets-store.ts`, AES-256-GCM,
  fail-closed), never in Git; member shells are OS-sandboxed
  (`harness/sandbox.ts` — bubblewrap on Linux, `sandbox-exec` on macOS); the
  portal has RBAC, sessions, TOTP 2FA, WebAuthn passkeys, OIDC SSO.

### 3.3 The execution rail: workflows as repeatable processes

- `bot/lib/workflow-steps.ts` defines the step catalog. Built-in types:
  `set_value`, `workflow.exit`, `team.activity_digest`, `team.member_roster`,
  `team.usage_report`, `team.execution_lookup`, `team.schedule_health`, and
  `ai.run` (sends a prompt to a member, optionally overriding provider/model,
  reusing one chat session across the run). App plugins register their own step
  types (`hubspot.get_ticket`, `github.search_code`, …).
- **Every step has an optional "Only run when" gate** (`when` field), enabling
  conditional execution and early exit inside a workflow.
- **Deterministic first**: workflows can run with zero model calls; AI is a step,
  not the substrate. This is a design constraint worth keeping in every autonomy
  layer above it.
- **Triggers today**: browser UI, HTTP API, app/webhook routes
  (`/api/webhooks/team/<teamId>/…`, fail-closed auth), and scheduled runs
  (`bot/lib/schedules.ts` + `ui/scheduler.ts` tick loop).
- **Prompt schedules** (`bot/lib/prompt-schedules.ts`): a member prompt from the
  library becomes a single-step `ai.run` workflow plus a schedule, with rollback
  if the schedule creation fails.

### 3.4 Agents as the SMB on-ramp

- `agents-app/` is a separate standalone product (own container, port 4190) for
  SMB users to hire separate agents. It has **automations** with recurring and
  event triggers (`agents-app/lib/automations.ts`), credit charges
  (`CREDIT_COSTS`), and an agent cap (`MAX_AGENTS = 3`) in
  `agents-app/lib/config.ts`.
- Agents keeps its own runtime state root (`~/.local/state/agents-app`),
  separate from Teams' `~/.local/state/teams-app`, while workspace team config
  lives in shared mounted team storage (`TEAMS_TEAM_ROOT`, default
  `~/.local/state/teams-app-config`) outside the checkout — the distribution
  ladder in the YC draft.

### 3.5 Memory, knowledge, and context

- **Two-tier memory** (`bot/lib/memory.ts`): `team` memory shared across the team
  and `member` memory private to one member, written/read by members through
  tools and promotable by operators.
- **Two-tier knowledge base** (`bot/lib/knowledge-base.ts`): operator-curated
  team and member knowledge, with extracted text sidecars and retrieval.
- **Usage analytics** (`bot/lib/resource-usage.ts`): tracks search impressions
  and references so teams can see which documents/memories are actually used.
- **Per-member prompt context** (`bot/lib/member-prompt.ts`) injects settings,
  permissions, delegation roster, connected apps, recent executions/events,
  open tasks, and a library of **84 proactivity prompts**
  (`catalog/proactivity-prompts.json`) — including prompts like
  `team-delegation-audit`.
- **Member workspace** with OS-sandboxed shell, files, logs (`member-logs.ts`).

### 3.6 Observability, cost attribution, and compliance

- **Execution trail**: `execution.yaml`, `state.yaml`, per-event YAML, per-task
  YAML, SQLite index (`runtime.db`: kv, meta, executions, execution_events,
  tasks, chat_summaries), plus `runtime.ts` / `runtime-db/` query helpers.
- **AI analytics** (`bot/lib/ai-analytics.ts`): turns, tokens, cost per member
  and model; `team.usage_report` workflow step exposes this to members.
- **Team-actions report builders** (`bot/lib/team-actions.ts`): deterministic
  roster, usage report, execution lookup, and schedule-health reports — already
  usable as inputs to a "chief of staff" review loop.
- **Platform observability**: structured JSON logs with redaction, Prometheus
  `/api/metrics`, W3C/OTLP tracing, Sentry-compatible error capture.
- **Governance**: `compliance/` contains a SOC 2 policy suite and HIPAA
  readiness program, with in-app readiness pages for Super Admins. (Control
  program and policy suite — not a completed third-party audit.)

### 3.7 Authoring and distribution

- **Builder Studio** (`bot/lib/builder-agent.ts`): conversational creation of
  members and workflows.
- **Marketplace** (`marketplace/`, `/marketplace/v1`): installable apps,
  members, skills, and workflow templates; installed copies must match
  templates (`marketplace:check`).
- **Workflow catalog**: 35 app workflow starters + 8 catalog workflows modeled
  on the VisitorHive seed team (HubSpot backlog prequalification, Dependabot →
  HubSpot tickets, bug-ticket triage, PR risk brief, ops digest, ticket
  autopilot, batch ticket follow-up, and refund approval).

### 3.8 Quality and evals

- 743 tests across 134 test files per [`YC_APPLICATION_DRAFT.md`](YC_APPLICATION_DRAFT.md)
  (726 Teams + 17 Agents, last verified Dec 26, 2026); `npm run verify` is the
  required gate.
- Agent SDK evals (`teams-app/evals/`) currently contain **one smoke eval**
  (`smoke.eval.ts`: `list_members` is called) and `evals.config.ts`.

---

## 4. What is missing (the gaps to an autonomous organization)

Each gap names why it matters and where the seam already exists in the code.

### G1 — No goal / intent layer

There is no first-class objective, OKR, or standing responsibility object, and no
planner that decomposes an objective into tasks and workflows. Work starts only
because a human or a schedule calls a specific workflow by id.

- **Why it matters:** "Autonomous organization" means the org knows *what outcome
  it is trying to produce*, not just *which scripts exist*.
- **Seam:** new team-scoped domain object + SQLite table (alongside
  `runtime-db/schema.ts`), a workflow step type (see `WORKFLOW_STEP_TYPES_BASE`
  in `workflow-steps.ts` for extension pattern), and a Chief-of-Staff/COO role
  template from `marketplace/members/`.

### G2 — `delegation.autonomous` is a flag, not an engine

`delegation.autonomous` exists in member config, Builder input, the member
prompt context ("Autonomous delegation: enabled/disabled"), and `team-actions`
roster output. **No runtime code path was found that dispatches work, wakes a
delegate, or gates an action based on it.** It defaults to `false` in shipped
templates.

Likewise, tasks (`runtime.ts` `assignTask`) are records with `status: "pending"`,
`delegate_to`, `requested_by`, an execution id, and a title. There is no queue
worker, claim/complete lifecycle, dependency graph, retry, or escalation policy
found in the repo.

- **Why it matters:** L2 autonomy is exactly "work moves between members without
  a human per hop." The primitives are named but inert.
- **Seam:** `runtime.ts` + `runtime-db/schema.ts` (tasks), `team/members.ts`
  (config), `member-prompt.ts` (prompt context), `ui/scheduler.ts` (background
  loop), `member-chat-support.ts` (existing capability delegation).

### G3 — No state watchers / general wake-ups

Workflows can be triggered by webhook or schedule, but only for a *specific,
pre-authored* workflow. There is no generic "watch this condition and decide
whether to act" layer (e.g. "ticket untouched 24h", "schedule failing", "failed
execution retried twice", "new email matches a rule"). The `team.*` digest steps
are **pull-based**: something still has to be scheduled to run them.

- **Why it matters:** proactive behavior needs **sensing** independent of the
  action. Schedules fire on time; autonomy fires on state.
- **Seam:** `ui/scheduler.ts` tick loop is the natural host for a watcher poll;
  `bot/lib/activity-digest.ts` already computes the state summaries;
  `bot/lib/runtime-db/` already indexes executions, events, tasks, and schedules.

### G4 — No approval gates, budgets, or kill switch for autonomous actions

Not found in the repo:

- a human-approval workflow step type (an operator must approve before a
  write-capable app step or `ai.run` action proceeds);
- per-member / per-team spend caps or rate limits over autonomous runs (cost is
  measured in `ai-analytics.ts`, not enforced);
- a global pause / kill switch for autonomous work (individual schedules can be
  paused; members can be disabled; there is no org-wide "stop all autonomous
  execution" control).

- **Why it matters:** the moment a member can act without a human trigger, the
  cost of a mistake is unbounded. "Autonomy, with guardrails" is already the
  brand's tagline — the guardrails must be real before autonomy is enabled.
- **Seam:** `workflow-steps.ts` (new step type), `team-settings.ts` (team-level
  policy/budget config), `ai-analytics.ts` (spend source of truth),
  `schedules.ts` (pause), `runtime.ts` (execution gate before write steps).

### G5 — No outcome loop and no autonomy evals

- Memory and knowledge exist, but there is no **outcome metric** (tickets
  resolved, SLA met, PRs merged, leads converted, revenue) attached to work.
- Agent SDK evals cover one tool-call smoke case; there is no suite asserting
  *decision quality* (did the member route correctly? did it delegate to the
  right peer? did it escalate when it should?).
- `analysis.md` and the repo show strong infrastructure tests; nothing measures
  whether autonomous behavior is getting better or worse.

- **Why it matters:** L3 (self-improving) is impossible without a measurement
  loop. Also, autonomy without evals is unshippable to enterprise buyers.
- **Seam:** `teams-app/evals/` (Agent SDK evals), `bot/lib/ai-analytics.ts`
  (usage already logged), `bot/lib/runtime-db/executions.ts` (execution history),
  and app packages can expose outcome signals (e.g. HubSpot ticket closed).

### G6 — Cross-member workflow orchestration is static

A workflow has assigned members and `ai.run` steps that can override the member
for one step, but the steps and handoffs are authored up front. There is no
protocol for a member to spawn a sub-task, route it to a peer from its delegation
roster, wait/aggregate, or escalate on failure or ambiguity.

- **Why it matters:** an org chart of 32 roles is only an org chart if work can
  flow along its edges at runtime.
- **Seam:** `workflow-steps.ts` (`ai.run`, `when`), `runtime.ts` tasks,
  `member-chat-support.ts` (`resolveCapabilityActor`, `logDelegation`),
  `member-prompt.ts` (delegation roster).

### G7 — Autonomy economics are measured, not managed

Cost per turn/member/model exists (`ai-analytics.ts`, `team.usage_report`), and
Agents has a credit meter (`CREDIT_COSTS`, `MAX_AGENTS`). There is no notion of a
member's or workflow's **value / ROI**, no budget enforcement, and no
customer-facing autonomy control plane (autonomy level per member, e.g.
"supervised" vs "autonomous", beyond the boolean).

- **Why it matters:** an autonomous organization must be economically legible:
  what did this member cost, what outcome did it produce, should it be allowed
  to keep running?
- **Seam:** `ai-analytics.ts`, `team-settings.ts`, Agents credit system, and the
  existing execution/task model for linking cost to outcome.

### G8 — Runtime scale shape for autonomy

The system is deliberately local-first: one Node process, SQLite, YAML/JSON on
disk, a `setInterval` scheduler tick. That is a virtue for L0/L1 and self-hosting,
but autonomous loops multiply background work (watchers, retries, concurrent
member runs). There is no durable job queue, lease/lock across processes, or
backpressure mechanism found in the repo.

- **Why it matters:** the autonomy layer must not turn a clean single-process
  design into racy background work.
- **Seam:** keep the single-writer discipline; add a durable task/queue table in
  SQLite with explicit claims and idempotency keys, rather than new daemons.

---

## 5. Target architecture: the autonomous org loop

```mermaid
flowchart LR
  subgraph human["Humans (on the loop, not in every step)"]
    op["Operator: goals, guardrails,\napprovals, exceptions"]
  end

  subgraph loop["Autonomous organization loop"]
    G["1. INTENT\nGoals / objectives\n(team-scoped, YAML + DB)"]
    S["2. SENSE\nWatchers + schedules\n+ webhooks + app state"]
    P["3. PLAN\nPlanner member\n(Chief of Staff / COO)\ndecomposes into tasks"]
    D["4. DELEGATE\nTask graph:\nassign / hand off / escalate\nvia delegation roster"]
    A["5. ACT\nMembers + workflows\n(deterministic steps + ai.run)\nthrough scoped apps"]
    O["6. OBSERVE\nExecution trail,\ntasks, events,\noutcome signals, cost"]
    L["7. LEARN\nEvals, org memory,\nrouting & policy updates"]
  end

  subgraph guard["Guardrails (always on)"]
    PO["Policy & permissions\n(least privilege, sandboxes)"]
    AP["Approval gates\n(irreversible actions)"]
    BU["Budgets & rate limits\n+ kill switch"]
    AU["Audit trail\n+ compliance evidence"]
  end

  op --> G
  G --> P
  S --> P
  P --> D --> A --> O
  O --> L
  L --> P
  O --> G
  guard -.-> P & D & A & O
  op -.-> AP
```

### New concepts and where they attach

| Concept | What it is | First home |
| --- | --- | --- |
| **Goal** | Objective + metric + horizon + owning member + status | new `bot/lib/goals.ts`, SQLite table, YAML under team config if Git-tracked |
| **Planner** | Member role (Chief of Staff/COO) that turns goal + state into tasks/workflow drafts and re-plans on outcome | Chief-of-Staff template + a workflow step type (`team.plan` or similar) |
| **Task graph** | Existing tasks extended: dependencies, parent/child, assignee, status transitions, artifacts, escalation | `runtime.ts`, `runtime-db/schema.ts`, `ui/routes/executions.ts` |
| **Watcher** | Condition evaluated on a tick or event; opens/advances tasks | `ui/scheduler.ts` + `runtime-db/` indexes + `activity-digest.ts` |
| **Autonomy policy** | Per-member autonomy level: `supervised` (suggest only) → `approval` → `autonomous`; per-action gates; budgets | `team/members.ts`, `team-settings.ts`, `workflow-steps.ts` |
| **Approval step** | Workflow/task pauses until an operator approves/denies with an audit record | new workflow step type + execution state |
| **Outcome** | Measured result attached to executions/tasks/members; feeds analytics + evals | `ai-analytics.ts` extension, app packages expose outcome hooks |
| **Org memory** | Promote useful member memories and decisions to shared team memory; decision log | `memory.ts` (already has team tier + promotion), `resource-usage.ts` |
| **Autonomy evals** | Scenario tests that assert delegation, routing, escalation, refusal, and approval behavior | `teams-app/evals/` |

### Principles to keep (inherited from the current product)

1. **Deterministic first, AI where judgment helps.** Steps are code unless a
   model is needed. Autonomy must not turn every tick into a token burn.
2. **Least privilege by default.** Every action runs through the acting member's
   app/tool/procedure permissions; delegation cannot escalate privileges.
3. **Audit everything.** Every wake-up, plan, delegation, approval decision,
   and outcome is an event in the existing trail.
4. **Plain files, Git-friendly.** Goals, roles, policies, and workflows remain
   YAML/JSON in the team repo; runtime state stays in the state root.
5. **Cloud or self-hosted, BYO models and keys.** Enterprise autonomy must run
   inside the customer's environment.
6. **Human on the loop for irreversible actions.** Failure to get approval is a
   safe stop, not a bypass.

---

## 6. Sequencing: from L0 to L3

### Horizon 0 — Shipped (today)

Execution rail, roles, apps, schedules, webhooks, memory/knowledge, Builder,
Marketplace, compliance controls, Agents (SMB) on-ramp.

### Horizon 1 — "Proactive team with real guardrails" (close G4, part of G2/G3)

**Goal:** make the existing proactive primitives safe and automatic enough for
design partners.

1. **Guardrails first:**
   - Approval gate as a first-class workflow step (`await approval`), with
     approve/deny recorded as events and surfaced in the UI.
   - Per-member and per-team **budget caps / rate limits** enforced before
     `ai.run` and write-capable app steps, sourced from `ai-analytics.ts`.
   - A **kill switch / pause autonomous work** in team settings that halts
     scheduled/watcher-initiated runs (individual pause already exists).
   - Per-member **autonomy level** replacing the boolean with explicit semantics:
     `supervised` (suggest actions/tasks only) → `approval` (execute with gate) →
     `autonomous` (execute, logged).
2. **Watchers / event-driven wake-ups:**
   - A team-scoped watcher definition: source (schedule, webhook, execution
     status, task status, app state), condition, and target (task/workflow/plan).
   - Reuse `team.activity_digest` and `team.schedule_health` as the first
     condition sources so a "weekly ops review" becomes a real loop: digest →
     findings → tasks → assignment → review.
3. **Activate `delegation.autonomous`:** give the flag real meaning — a member
   with a delegate roster may create tasks for permitted peers (subject to the
   peer's autonomy level/approval policy), with `logDelegation`-style events.

**Exit criteria:** an operator can schedule a Chief-of-Staff review loop that
detects failing schedules or stuck tickets, creates tasks, delegates them to the
right members, pauses on any write action that isn't approved, stays under a
budget, and shows the full trail.

### Horizon 2 — "Delegated, goal-driven organization" (close G1, G6, partial G5)

1. **Goals & planner:** objectives with metrics; a planner step that decomposes a
   goal into tasks/workflows, attaches owners from the roster, and re-plans from
   outcomes. Start narrow: one domain (e.g. HubSpot support ops — tickets,
   triage, SLA, digests) where the seed team and app workflows already exist.
2. **Task graph:** dependencies, handoffs, wait/aggregate, retries, escalation
   to a reviewer member or the operator.
3. **Outcome signals:** app packages emit outcome events (ticket closed, PR
   merged, email sent) linked to executions/tasks; goal progress becomes
   data, not prose.
4. **Autonomy evals:** scenario suites for delegation choice, escalation,
   refusal, and approval behavior; run in CI and on model/policy changes.

**Exit criteria:** a goal produces tasks without a human listing the steps; work
flows between at least two roles along the delegation roster; the system can show
whether the goal is on track and why.

### Horizon 3 — "Self-improving autonomous organization" (close G5, G7, G8 as needed)

1. **Closed loop:** outcome metrics drive routing/policy changes and planner
   adjustments; org memory captures decisions and lessons; usefulness analytics
   prune what members don't use.
2. **Economic legibility:** cost-to-outcome per member/workflow/goal; budget
   policies that adapt; an "AI org P&L" view for operators.
3. **Self-healing operations:** watchers retry/repair failing schedules and stuck
   tasks; planner proposes fixes and (within policy) applies them.
4. **Marketplace of operating units:** installable role packages with their own
   instructions, permissions, skills, evals, and autonomy policy (the Marketplace
   already installs members/apps/workflows; add policy + evals as part of the
   package).
5. **Durability at scale:** durable task/wake-up queue in SQLite with leases and
   idempotency; optional multi-process worker if a customer outgrows the single
   node.

**Exit criteria:** humans set goals and guardrails; the org executes and
improves week over week with measured outcomes and bounded risk.

---

## 7. Relationship to go-to-market and the YC narrative

- **Lead with the operating system.** *Workforce24 is the operating system that
  agents and teams run on.* Agents (SMB) and Teams (enterprise) are the two
  experiences running on that OS; the AI factory / autonomous organization is
  what the OS makes possible. This is the umbrella under which the existing
  "local-first operating system for teams of members" copy fits as a modifier.
- **Keep the ladder.** Agents (SMB, self-serve, credit-metred) → Teams
  (enterprise control plane, cloud or self-hosted) is the concrete, sellable
  story in [`YC_APPLICATION_DRAFT.md`](YC_APPLICATION_DRAFT.md). The OS is the
  *what*; the ladder is the *how*; the autonomous organization is the *why*.
- **Autonomy is the product, not a feature toggle.** Package autonomy levels
  (supervised → approval → autonomous) as what customers buy: SMBs get proactive
  agents; enterprise gets governed autonomous organizations with approvals,
  budgets, audit, and self-hosting.
- **Messaging already leans this way.** `marketing/copy/messaging.md` includes
  "Autonomy, with guardrails" and "Roles, not chatbots," and the landing page
  already says "operating system" — unify on *the operating system that agents
  and teams run on* and use the same voice: concrete, no hype, no claims of
  full autonomy that aren't shipped.
- **Do not overclaim today.** The working product is L0 with L1 pieces. Every
  external claim should map to a shipped capability in this repo.

### Proposed product proof points for the next phase

- A Chief-of-Staff loop that detects an operational failure and takes it through
  approval → delegation → execution → verification → audit trail.
- A member that refuses or escalates an action outside its permissions (and the
  trail proves it).
- A budget cap that stops autonomous work and shows the operator why.
- An eval suite that catches a regression in delegation/routing before deploy.

---

## 8. Risks and non-goals

**Risks**

| Risk | Why it matters | Mitigation (grounded in existing assets) |
| --- | --- | --- |
| Runaway cost / loops | Autonomous wakes and retries can multiply token spend | Budgets and rate limits (G4), deterministic-first steps, digest gating, execution caps |
| Irreversible actions | Write apps (HubSpot, Slack, FTP, Twilio) can cause real damage | Approval gates, autonomy levels, least privilege, dry-run, kill switch, full audit trail |
| Prompt injection / untrusted content | Member prompts read app content, emails, tickets, docs | Sandboxed workspaces, permission boundaries, treat external content as untrusted (already documented for memory/journal), approval for high-impact actions |
| Model/provider dependence | Autonomy must not hinge on one vendor | Core harness supports multiple providers and local models (`@earendil-works/pi-coding-agent` + Cursor adapter) |
| Trust and enterprise scrutiny | Buyers ask for compliance proof before autonomy | Existing SOC 2/HIPAA control program, encryption at rest, SSO/RBAC, self-hosted export, audit trails |
| Complexity / overreach | Adding a planner too early produces flaky autonomous behavior | Sequential horizons with exit criteria; narrow first domain; evals before expanding |

**Non-goals (for now)**

- Fully unattended organizations with no human approval for irreversible actions.
- A general-purpose AGI planner. Autonomy should be bounded by explicit goals,
  roles, permissions, and policies.
- Replacing the deterministic workflow engine with an agent loop. Workflows stay
  the execution substrate; autonomy is a layer above them.
- Uprooting local-first / self-hosted as the default architecture; scale
  additions should remain optional and compatible with SQLite/self-host.

---

## 9. Metrics that tell us the loop is working

Autonomy should be measured, not asserted:

| Metric | Definition | Why |
| --- | --- | --- |
| **Autonomy ratio** | % of executions/tasks initiated without a human trigger (schedule, watcher, delegation) | Core L1→L2 movement |
| **Completion rate** | % of delegated tasks completed without human intervention | Quality of delegation/planning |
| **Escalation quality** | % of escalations that were justified; % of missed escalations | Trustworthiness of judgment |
| **Approval friction** | Approval wait time and deny rate on gated actions | Whether gates are in the right places |
| **Cost per outcome** | Token/compute cost per goal, task, or outcome | Economic legibility (G7) |
| **Outcome attainment** | % of goals/tasks meeting their success metric | G5 loop |
| **Eval pass rate** | Autonomy eval suite pass rate across providers/models | Reliability before shipping changes |
| **Incident rate** | Policy violations, failed approvals, bad writes per 100 autonomous actions | Risk control |

Instrument with the existing execution/event/task store and `ai-analytics.ts`;
render in the Teams UI and `team.*` report steps.

---

## 10. Where to start (first three bets)

1. **Guardrails (G4) — ship before enabling autonomy.**
   - Add approval gate workflow step + execution state.
   - Add team/member budget & rate-limit enforcement over `ai.run` and write app
     steps using `ai-analytics.ts`.
   - Add autonomy levels and a global pause control.
   - Files: `teams-app/bot/lib/workflow-steps.ts`, `runtime.ts`,
     `team-settings.ts`, `team/members.ts`, `ui/routes/*`, client parts.
2. **Watchers + act on existing digests (G3, first half of G2).**
   - A watcher model in team config + evaluation in `ui/scheduler.ts` against
     `runtime-db/` indexes and `activity-digest.ts`.
   - Convert "ops review" into a real loop: digest → findings → tasks (with
     `delegate_to`) → notifications, guarded by approvals/budgets.
3. **Goals + planner v0 (G1) in one domain.**
   - Team-scoped goal object, a planner workflow step that drafts tasks and
     assigns owners from the delegation roster, and outcome tracking on the
     seed HubSpot/GitHub/Slack workflows (VisitorHive team `1`).
   - Validate with autonomy evals in `teams-app/evals/` plus tests under
     `teams-app/test/`.

Every bet must finish with `npm run verify` (typecheck + tests), and per the
workspace rule, browser validation of the affected UI flows before being called
done.

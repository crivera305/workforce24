# Architecture — Workforce24 / Teams

A visual map of the whole system, from the outside in. Read it top-down: each
level zooms in one layer deeper.

| Level | Question it answers | Section |
| --- | --- | --- |
| **L0** | Who and what talks to Teams? | [System context](#level-0--system-context) |
| **L1** | What runs where, and what is in the repo? | [Containers & repository](#level-1--containers--repository) |
| **L2** | How are the code layers stacked? | [Runtime layers](#level-2--runtime-layers) |
| **L3** | What are the domain objects and how do they relate? | [Domain model](#level-3--domain-model) |
| **L4** | How do the main flows actually execute? | [Key flows](#level-4--key-flows) |
| **L5** | What is on disk, and what are the trust boundaries? | [Storage](#storage-map) · [Trust boundaries](#trust--security-boundaries) |

For commands, setup, and contributor rules see [`README.md`](README.md),
[`teams-app/README.md`](teams-app/README.md), and [`CONTEXT.md`](CONTEXT.md).

---

## Level 0 — System context

Teams is a local **control plane** for a team of AI members. Operators use the
browser UI; external events arrive through app webhooks and Slack; member work
runs through LLM providers and is acted out via external app integrations.

```mermaid
flowchart LR
  operator["Operator (browser)"]
  slack["Slack workspace"]
  maker["Marketplace<br/>templates"]
  teams["Teams control plane<br/>(teams-app, Node 22 + TypeScript)"]
  state[("Runtime state<br/>~/.local/state/teams-app<br/>or /state")]
  llm["Model providers<br/>Cursor SDK · OpenAI · Anthropic<br/>DeepSeek · OpenCode · local LLM"]
  apps["External products<br/>HubSpot · GitHub · Slack<br/>Twilio · ElevenLabs<br/>OpenAI · Browser (CDP) · FTP"]

  operator -->|"HTTP UI :3924"| teams
  slack -->|"webhooks / Socket Mode"| teams
  maker -->|"/marketplace/v1 + install"| teams
  teams --> state
  teams -->|"model turns"| llm
  teams -->|"member app tools + workflows"| apps
```

Key properties at this level:

- **Single Node process** (`ui/server.ts`) serves the UI, API, webhooks,
  scheduler, marketplace webservice, and Slack attachment.
- **Local-first**: SQLite + YAML + JSON files under a state directory outside
  the git checkout. No external database or queue.
- **Portal login + loopback**: the UI/API port is published on `127.0.0.1`
  only, and every portal route requires a signed session cookie obtained by
  signing in at `/login` with `TEAMS_UI_USERNAME` / `TEAMS_UI_PASSWORD` (the
  server refuses to start without them). `/api/webhooks/*` and `/api/health`
  stay public; webhooks keep their own bearer/provider authentication.

---

## Level 1 — Containers & repository

```mermaid
flowchart TB
  subgraph host["Docker Compose (or local Node)"]
    subgraph app["teams-app container (Node 22)"]
      server["ui/server.ts<br/>HTTP + API + static assets"]
      routes["ui/routes/*<br/>HTTP handlers"]
      domain["bot/lib/*<br/>domain + persistence"]
      sched["ui/scheduler.ts<br/>cron-like loop"]
      plugins["App plugins<br/>catalog/apps/*/plugin.ts"]
      harness["HarnessAdapter<br/>Pi (core) · Cursor (adapter) · OpenCode (adapter)"]
      sqlite[("runtime.db<br/>SQLite")]
    end
    subgraph browser["browser sidecar"]
      cdp["Chromium under Xvfb<br/>CDP :9222"]
    end
    subgraph volumes["Mounts"]
      code[("bot/ ui/ catalog/ team/<br/>read-write code + config")]
      state[("State dir → /state")]
      mkt[("../marketplace → /marketplace")]
    end
  end

  server --> routes --> domain
  domain --> sqlite
  domain --> plugins
  domain --> harness
  sched --> domain
  plugins --> cdp
  server --> code
  domain --> state
  server --> mkt
```

### Repository layout

```text
workforce24/
├── README.md                  # onboarding + quick start
├── ARCHITECTURE.md            # this document
├── CONTEXT.md                 # compact map for coding agents
├── marketplace/               # source-of-truth installable templates
│   ├── apps/<id>/             #   + .zip packages
│   ├── members/<id>/
│   └── workflows/<id>/
└── teams-app/                 # the application
    ├── bot/                   # Agent SDK project + domain layer
    │   ├── agent.ts           #   defineAgent (SDK surface)
    │   ├── instructions.md    #   always-on platform prompt
    │   ├── tools/*.ts         #   SDK platform tools
    │   ├── hooks/memory.ts    #   shared memory hook
    │   ├── skills/teams/      #   canonical layout/overview rules
    │   └── lib/               #   import-only domain code (the brains)
    │       ├── harness/       #     HarnessAdapter: pi-*, cursor-adapter, opencode-adapter
    │       ├── team/          #     team/member/workflow/catalog CRUD
    │       ├── runtime-db/    #     SQLite schema + stores
    │       └── ...            #     chat, prompt, workflow steps, apps
    ├── ui/                    # HTTP server + browser client
    │   ├── server.ts          #   entry point
    │   ├── routes/*.ts        #   API handlers
    │   ├── scheduler.ts       #   schedule execution loop
    │   ├── client-source.ts   #   concatenates client parts
    │   ├── public/            #   index.html, builder.js, helpers
    │   ├── client/app/*.js    #   ordered JS parts → /app.js
    │   └── client/styles/*.css#   ordered CSS parts → /styles.css
    ├── catalog/               # installed apps/members/skills/workflows
    ├── team-seeds/            # shipped seed team templates (seeded into TEAMS_TEAM_ROOT)
    ├── test/                  # platform Node tests
    ├── evals/                 # Agent SDK evals
    ├── docs/                  # contributor guides
    └── scripts/               # maintenance scripts
```

**Config vs. runtime separation**

- **Team configuration** lives outside the checkout in mounted host storage at
  `~/.local/state/teams-app-config` (`TEAMS_TEAM_ROOT`; Docker: `/team-config`,
  host path `TEAMS_TEAM_HOST_DIR`). `teams-app/team-seeds/` holds only the
  shipped seed templates (`1`, `skin-boutique`), copied into the team root on
  startup when missing; customer and workspace teams never enter the repo.
- **Shipped catalog config** lives in `teams-app/catalog/` (installed
  packages, synced from repo-root `marketplace/`).
- **Runtime state** lives outside the checkout at
  `~/.local/state/teams-app` (Docker: `/state`). Nothing in the state root is
  committed; backup/export is separate.
- **Marketplace** templates are the source of truth for shipped packages;
  installed copies in `catalog/` must match while present
  (`npm run marketplace:check`).

---

## Level 2 — Runtime layers

```mermaid
flowchart TB
  subgraph client["Browser client (no build step)"]
    html["ui/public/index.html"]
    bundle["/app.js + /styles.css<br/>concatenated from ui/client/app + ui/client/styles"]
    appui["/integrations/<appId>/index.js<br/>app package UIs"]
    clientRouter["Client router + state<br/>01-core.js api() → /api/team/<id>/…"]
  end

  subgraph http["HTTP server (ui/server.ts)"]
    global["Global routes<br/>/api/health · /api/integrations/manifest<br/>/api/webhooks/* · /api/catalog"]
    teamapi["Team routes: /api/team/<teamId>/…<br/>withTeam(teamId) AsyncLocalStorage"]
    handlers["ui/routes/*<br/>marketplace · team · members · workflows<br/>builder · executions · tts · webhooks"]
    mktapi["/marketplace/v1/*<br/>serves repo-root marketplace/"]
    assets["Static assets<br/>public/ · /app.js · /styles.css"]
  end

  subgraph domain["Domain layer (bot/lib)"]
    teamlib["team.ts → team/*<br/>members · workflows · catalog · assignments<br/>member-detail · member-summary"]
    chat["member-chat.ts → runtime<br/>queue + reply + prompt + stores + analytics"]
    wflib["workflow-steps.ts · runtime.ts<br/>runtime-db/* · schedules.ts"]
    appsys["app-registry.ts · app-plugin.ts<br/>marketplace-store.ts · team-export.ts"]
    settings["team-settings.ts · secrets-store.ts<br/>providers.ts · models.ts · app-credentials.ts"]
  end

  subgraph exec["Execution engines"]
    harness["HarnessAdapter registry<br/>pi-adapter (core) · cursor-adapter · opencode-adapter"]
    sandbox["Confined tools + OS sandbox<br/>confined-tools.ts · sandbox.ts"]
    plugins["App plugins (in-process)<br/>member tools · pi extensions · workflow steps<br/>host chat · routes · webhook adapters"]
    sdkagent["Agent SDK agent<br/>bot/agent.ts + bot/tools/*"]
  end

  subgraph persist["Persistence"]
    files["YAML / JSON config<br/>catalog/ · team/<id>/"]
    statefiles["State files<br/>executions/ · chats/ · workspaces/ · logs"]
    sqlite[("runtime.db<br/>kv · meta · executions · events<br/>tasks · chat_summaries · ai_turns")]
    secrets["Encrypted secrets<br/>AES-256-GCM envelopes"]
  end

  client --> http
  handlers --> teamlib
  handlers --> chat
  handlers --> wflib
  handlers --> appsys
  handlers --> settings
  teamlib --> files
  chat --> harness
  chat --> plugins
  wflib --> harness
  wflib --> plugins
  appsys --> plugins
  teamlib --> sqlite
  wflib --> sqlite
  chat --> statefiles
  wflib --> statefiles
  settings --> secrets
  sdkagent --> teamlib
```

**Layer rules**

| Layer | Responsibility | Example files |
| --- | --- | --- |
| **Client** | Routes, views, forms, chat UI. Calls `/api/…`; never touches disk. | `ui/client/app/*.js`, `ui/public/*` |
| **HTTP / routes** | Parse requests, enforce team scope, shape JSON. Stay thin. | `ui/server.ts`, `ui/routes/*.ts` |
| **Domain** | All validation, filesystem/SQLite/model work. | `bot/lib/**` |
| **Execution engines** | Run member turns and workflow steps. | `bot/lib/harness/*`, app plugins |
| **Persistence** | Config files, state files, SQLite index, encrypted secrets. | `paths.ts`, `runtime-db/*`, `secrets-store.ts` |
| **Agent SDK surface** | SDK-facing agent + evals; UI calls `bot/lib` directly. | `bot/agent.ts`, `bot/tools/*`, `evals/` |

> Routes never duplicate domain logic, and client code never reaches state
> directly. Team scoping is implicit via `withTeam(teamId, fn)` +
> `currentTeamId()` (`bot/lib/paths.ts`).

---

## Level 3 — Domain model

```mermaid
erDiagram
  TEAM ||--o{ MEMBER : "has"
  TEAM ||--o{ WORKFLOW : "owns"
  TEAM ||--o{ SCHEDULE : "schedules"
  TEAM ||--o{ TEAM_APP : "enables/assigns"
  TEAM ||--o{ APP_CONFIG : "overrides"
  TEAM ||--|| SECRETS : "holds encrypted"
  TEAM ||--o{ EXECUTION : "records"

  MEMBER ||--o{ TEAM_APP : "assigned with permissions"
  MEMBER ||--o{ CHAT : "has"
  MEMBER ||--o{ AI_TURN : "meters"

  APP ||--o{ TEAM_APP : "installed as"
  APP ||--o{ APP_WORKFLOW_TEMPLATE : "ships"
  SKILL ||--o{ MEMBER_SKILL : "assigned"

  MEMBER ||--o{ MEMBER_SKILL : "has"
  WORKFLOW ||--o{ EXECUTION : "runs as"
  EXECUTION ||--o{ EXECUTION_EVENT : "logs"
  EXECUTION ||--o{ TASK : "tracks"
  SCHEDULE ||--o{ EXECUTION : "triggers"

  MARKETPLACE_TEMPLATE ||--|| APP : "installs into catalog"
```

| Term | Meaning | Lives in |
| --- | --- | --- |
| **Team** | One AI team: config + runtime. Default id `1`. | config `team/<teamId>/` · runtime `<state root>/team/<teamId>/` |
| **Member** | A worker with role, model, apps, skills, permissions, workspace. | `team/<teamId>/member/<memberId>/` |
| **App** | Real integration package for an external product. | `catalog/apps/<appId>/` (template: `marketplace/apps/<appId>/`) |
| **App tools / procedures** | Coarse capabilities (`app.tool`) and named actions (`app.action`) allowlisted per member. | `app.yaml`, `assigned-apps/<appId>.yaml` |
| **Skill** | Procedural / SkillMD pack. | `catalog/skills/<skillId>/` |
| **Workflow** | Ordered steps run by a member or trigger. | `team/<teamId>/workflows/<workflowId>/workflow.yaml` |
| **Execution** | One workflow run: status, steps, events, tasks. | `<state root>/team/<teamId>/executions/<executionId>/` + SQLite |
| **Schedule** | One-time or recurring trigger for a workflow. | config `team/<teamId>/schedules.yaml` · runtime `<state root>/team/<teamId>/schedules-state.json` |
| **Chat** | A member conversation transcript + harness session. | `<state root>/team/<teamId>/member/<memberId>/chats/` |
| **Catalog** | Installed packages shared by teams. | `teams-app/catalog/` |
| **Marketplace** | Template source served at `/marketplace/v1`. | repo-root `marketplace/` |
| **Builder** | In-app studio that creates members/workflows conversationally. | `bot/lib/builder-agent.ts`, `ui/routes/builder.ts` |

Resolution order for apps/skills/workflows: **team override first, then
catalog**. Ids are kebab-case; workflow display names are `<App>: <Action>`.

---

## Level 4 — Key flows

### 4.1 HTTP request lifecycle

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser client
  participant S as ui/server.ts
  participant W as withTeam(teamId)
  participant R as Route handler
  participant D as bot/lib domain
  participant P as Persistence

  B->>S: GET/POST /api/team/1/…
  S->>S: match /api/team/:teamId(/route)
  S->>W: enter AsyncLocalStorage team scope
  W->>R: handleTeamApi(scoped URL)
  R->>D: call domain function
  D->>P: read/write config · state · SQLite
  P-->>D: data
  D-->>R: domain result
  R-->>B: JSON (or text/asset)
```

- `/app.js` + `/styles.css` are assembled on demand from
  `ui/client/app/*.js` and `ui/client/styles/*.css` (filename order).
- `/integrations/<appId>/...` serves each installed app's `ui/index.js` and
  `ui/styles.css`; `/api/integrations/manifest` lists them.
- `/marketplace/v1/*` serves `marketplace/` templates.
- Webhooks and catalog routes are global; `dispatchIntegrationTeamRoutes` lets
  app packages own their own team routes.

### 4.2 Member chat turn

```mermaid
sequenceDiagram
  autonumber
  participant U as Chat UI
  participant C as member-chat.ts
  participant RT as member-chat-runtime.ts
  participant P as member-prompt.ts
  participant T as App plugins
  participant H as HarnessAdapter
  participant DB as Chat store + SQLite
  participant L as LLM provider

  U->>C: sendChatMessage(member, chat, message)
  C->>C: serialize per member:chat queue
  C->>RT: runMemberReply(...)
  RT->>RT: getMemberDetail + provider/model resolution
  RT->>P: buildMemberContext (persona, permissions,<br/>enabled apps/tools/procedures, skills, workspace)
  RT->>T: buildMemberAppTools (permission-gated)
  RT->>H: adapter.run({systemPrompt, history, tools,<br/>skillPaths, sessionFile, extensions})
  H->>L: model turns
  L-->>H: text deltas + tool calls
  H->>T: execute allowed app tools
  H-->>RT: reply + toolCalls + analytics
  RT->>DB: persist transcript, harness session,<br/>chat summary, ai_turns metrics
  RT-->>U: stream events → assistant reply
```

- **One run path** (`HarnessAdapter`): Pi is the core harness for ordinary
  providers; `@cursor/sdk` is the Cursor adapter and `opencode-ai` is the native
  OpenCode adapter behind the same seam. Provider fallback preserves the Pi
  transcript and quarantines corrupt session files.
- **Member context** includes role, instructions, permissions, connected apps
  with enabled tools/procedures, assigned skills, memory, and workspace.
- **App tools** are built per turn through each plugin's
  `buildMemberTools` gate, so permissions are enforced at runtime.
- **Turns are serialized** per `memberId:chatId` so concurrent Slack/UI
  messages cannot corrupt the harness session.

### 4.3 Tools vs. procedures (app capability model)

```mermaid
flowchart LR
  appyaml["app.yaml<br/>tools: [...]<br/>procedures: [...]"]
  assign["member assigned-apps/<app>.yaml<br/>permissions.tools + permissions.procedures"]
  host["host/member-tools.ts<br/>hasCapability / hasScope"]
  live["Live MemberAppTool[]<br/>exposed to harness"]
  slash["Slash menu<br/>/ and chat prompt library"]
  quick["Member Quick View<br/>app tab → tool tree"]
  prompt["Member prompt<br/>catalog + enabled tools/procedures"]

  appyaml --> assign --> host
  appyaml --> slash
  appyaml --> quick
  host --> live --> prompt
  assign --> prompt
  slash -->|"action prompt prefill"| chat["Member chat"]
  quick -->|"action click → chat prefill"| chat
  live --> chat
```

- **Naming convention**: every capability is namespaced as
  `<app>.<resource>` for tools (resource scopes) and
  `<app>.<resource>.<verb>` for procedures/actions. Examples:
  `hubspot.deal`, `hubspot.ticket.open`, `slack.message.send-channel`.
- **Tools** are coarse capability ids (`hubspot.ticket`, `slack.message`)
  that gate runtime tool code in the app's `host/member-tools.ts`.
- **Procedures** are named, curated actions (`hubspot.ticket.open`,
  `elevenlabs.agent.list`). They surface in the slash menu and the
  Members Quick View tree with labels/descriptions/prompts from
  `MEMBER_SLASH_ACTION_OVERRIDES`. Their parent tool is derived from the
  two-segment ID prefix (`MEMBER_PROCEDURE_TOOL_MAP` holds exceptions only).
  A procedure unlocks its mapped host tool through `hasCapability` — it is not
  standalone executable code.
- **Resource-scope grants**: assigning a two-segment scope such as
  `hubspot.deal` authorizes every capability under it (e.g.
  `hubspot.deal.update-stage`, `hubspot.deal.list-pipelines`). Host gates use
  `hasCapability` (scope or exact action) or `hasScope` (scope or any nested
  action family); both resolve through `capabilityAllows` on the backend and
  `memberCapabilityAllowed` on the client. Removing access to a resource is a
  single prefix check rather than an exhaustive list of action ids.

### 4.4 Workflow execution

```mermaid
sequenceDiagram
  autonumber
  participant T as Trigger<br/>UI · API · webhook · scheduler
  participant R as runtime.ts
  participant WS as workflow-steps.ts
  participant P as App plugins
  participant H as Harness (agent steps)
  participant S as SQLite + execution files
  participant I as integrations

  T->>R: startExecution(workflowId, {trigger, input})
  R->>S: create execution row + state files
  R->>WS: runWorkflowSteps(executionId, input)
  loop each step
    WS->>P: executePluginWorkflowStep (app step)
    WS->>H: agent step via harness
    WS->>I: app API calls
    WS->>S: recordEvent (step event)
  end
  WS-->>R: ok/failed results
  R->>S: finishExecution(status, metrics)
```

- Scheduler (`ui/scheduler.ts`) polls due schedules each tick, runs the
  workflow, and advances `next_run_at`; failures are recorded so a schedule is
  not retried in an endless loop.
- Webhooks (`ui/routes/webhooks.ts`) can ask an app plugin's webhook adapter to
  authorize/prepare a run (sync or async acknowledgement).

### 4.5 App package anatomy

```text
catalog/apps/<appId>/          # same shape as marketplace/apps/<appId>/
├── app.yaml                   # id, version, name, software, tools, procedures, ui
├── instructions.md            # guidance injected into the member prompt
├── plugin.ts                  # defineAppPlugin(...) — extension contract
├── host/
│   ├── member-tools.ts        # permission-gated MemberAppTool[] for chat
│   ├── chat.ts                # intent routing / host chat
│   ├── workflow.ts            # workflow step type + executor
│   └── <vendor>.ts            # API client for the product
├── ui/
│   ├── index.js               # browser bundle served at /integrations/<id>/
│   └── styles.css
├── workflows/                 # app-shipped workflow starters
└── test/                      # app-owned tests
```

Plugin hooks (all optional, registered through `bot/lib/app-plugin.ts` and
loaded by `bot/lib/app-registry.ts`): boot hook, team routes, member tools,
Pi extensions, workflow step types, host chat, after-member-turn hook, webhook
adapter, and UI assets.

### 4.6 Browser client

```mermaid
flowchart LR
  idx["index.html"]
  core["01-core.js<br/>state · router · api() · toast"]
  parts["02…23-*.js<br/>screens + bindings, shared module scope"]
  css["01…19-*.css<br/>cascade order"]
  served["/app.js<br/>/styles.css"]
  appui["/integrations/<appId>/index.js<br/>+ styles.css"]
  api["/api/team/<id>/…"]

  idx --> served
  core --> parts
  parts --> served
  css --> served
  idx --> appui
  core --> api
  appui --> api
```

- No build step: source parts are concatenated at request time and share one
  module scope. Only `01-core.js` has `import` statements; keep numeric prefixes
  because order defines execution/cascade.
- Each app's UI declares what it needs via `/api/integrations/manifest` and is
  mounted in the workspace/member app views.
- Member Quick View (`16b-members-quick-view.js`) is a 50% split column on the
  Members page with collapsible sections and an interactive Apps-tab → tool
  tree → chat-prefill action flow.

---

## Storage map

```text
Shipped + team config (TEAMS_TEAM_ROOT; Docker /team-config)   Runtime state (<state root>; Docker /state)
──────────────────────────────────────────────────────────────  ─────────────────────────────────────────────
teams-app/team-seeds/<teamId>/                                 team/<teamId>/
  shipped seed templates (seeded on startup)                     secrets.json              (AES-256-GCM encrypted)
team/<teamId>/ (in mounted team config root)                     runtime.db                (SQLite index + KV)
  team.yaml (schema_version, settings)                           schedules-state.json      (encrypted)
  schedules.yaml (schedule config)                               executions/<id>/
  policies/                                                        execution.yaml, state.yaml, events/*.yaml, tasks/
    governance.yaml, retention.yaml,                               member/<memberId>/
    pii-redaction.yaml                                              workspace/            (sandboxed working dir)
  member/<memberId>/                                                chats/*.json + *.pi.jsonl (transcripts + session)
    member.yaml, instructions.md                                    logs.ndjson
    permissions.yaml                                                app credential files  (encrypted envelopes)
    assigned-apps/<app>.yaml
    rules/
  workflows/<id>/workflow.yaml
  overrides (apps/, skills/)
teams-app/catalog/ (installed packages)
  apps/<id>/, skills/<id>/, members/<id>/, workflows/<id>/
```

Any runtime credential file goes through `bot/lib/secrets-store.ts`: `0600`
files in `0700` directories, always encrypted envelopes, fail-closed without
`TEAMS_SECRETS_KEY`. Secrets are never exported in team config zips.

---

## Trust & security boundaries

| Boundary | What it protects | How |
| --- | --- | --- |
| **Member sandbox** | Host filesystem, state, checkout, secrets | Pi workspace tools are replaced with confined equivalents; `bash` runs under `bubblewrap` (Linux) or `sandbox-exec` (macOS) with only the member workspace writable; fails closed if no sandbox is available |
| **Plugin trust** | Control-plane process integrity | Installed `plugin.ts` runs in-process with full privileges. Only install trusted packages; app code cannot import another app |
| **Secrets at rest** | Credentials on disk/backups | AES-256-GCM envelopes with `key_id`; master key required at startup; no plaintext fallback |
| **Backups & recovery** | Customer state loss/corruption | Encrypted `TMDATA01` archives of state root + consistent SQLite snapshots (`bot/lib/backup.ts`); restore drills + DR runbook in `compliance/runbooks/`; monitoring/alerting runbooks and incident process in `compliance/` |
| **Network surface** | Control API + portal | Portal login (`TEAMS_UI_USERNAME` / `TEAMS_UI_PASSWORD`, fail-closed startup, HMAC-signed `HttpOnly` `SameSite=Lax` session cookie, login rate limit); unauthenticated requests get 401 JSON for `/api/*` and `/marketplace/*` or redirect to `/login`; UI port bound to `127.0.0.1` only; browser CDP sidecar only on the compose network |
| **Team isolation** | Cross-team config/runtime reads | `withTeam(teamId, fn)` + `teamPaths()` via `AsyncLocalStorage`; team-scoped API routes only |

---

## Where to change what

| Task | Primary files |
| --- | --- |
| Team/member/workflow CRUD | `bot/lib/team/*.ts`, `ui/routes/{team,members,workflows}.ts`, `ui/client/app/{03,11,12,14,16}-*.js` |
| Team config zip export/import | `bot/lib/team-export.ts`, `ui/routes/team.ts`, client `13-providers-and-team-settings.js`, `17-workspace-bindings-and-webhooks.js` |
| App integration package | `catalog/apps/<id>/` (template `marketplace/apps/<id>/`), `bot/lib/app-registry.ts`, contract `bot/lib/app-plugin.ts` |
| Marketplace install/zip | `bot/lib/marketplace-store.ts`, `marketplace-catalog.ts`, `app-marketplace.ts`, `ui/routes/marketplace.ts` |
| Executions / events / tasks | `bot/lib/runtime.ts`, `bot/lib/runtime-db/*`, `ui/routes/executions.ts`, client `21-execution-detail-and-scheduler.js` |
| Member chat / models | `bot/lib/member-chat.ts`, `member-chat-runtime.ts`, `member-prompt.ts`, `harness/*`, `ui/routes/members.ts`, client `09-member-chat-and-logs.js` |
| Member Quick View / app tool tree | `ui/client/app/16b-members-quick-view.js`, `00-member-apps-tools-catalog.js`, `ui/client/styles/18-members-quick-view.css` |
| Slash actions / prompt catalog | `ui/client/app/19a-slash-action-catalog.js`, `22-chat-slash-actions.js`, `19c-member-prompt-picker.js` |
| Workflow builder / steps | `bot/lib/workflow-steps.ts`, `bot/lib/team/workflows.ts`, client `07-workflow-builder.js`, `08-workflow-run.js` |
| Schedules | `bot/lib/schedules.ts`, `ui/scheduler.ts`, client `21-execution-detail-and-scheduler.js` |
| Team settings / secrets / providers | `bot/lib/team-settings.ts`, `secrets-store.ts`, `app-credentials.ts`, `providers.ts`, `models.ts` |
| Builder Studio | `bot/lib/builder-agent.ts`, `ui/routes/builder.ts`, `ui/public/builder.js` |
| Platform agent tools / prompt | `bot/tools/*.ts`, `bot/instructions.md`, `bot/skills/teams/` |
| Client styling | `ui/client/styles/NN-*.css` |

---

## Glossary

| Term | Plain-English meaning |
| --- | --- |
| **Team** | The container for members, workloads, and settings. |
| **Member** | An AI worker with a role, model, apps, skills, and permissions. |
| **App** | A connection to an external product, packaged with tools, UI, workflows, and instructions. |
| **Tool** | A coarse app capability (e.g. `slack.message`) that gates host tool code. |
| **Procedure** | A named playbook/action the app teaches (e.g. `hubspot.ticket.open`); surfaces in chat and the UI and unlocks its mapped tool. |
| **Skill** | A procedural guide / SkillMD pack assigned to a member. |
| **Workflow** | An ordered multi-step process owned by a team, composed of core, app, and agent steps. |
| **Execution** | One recorded run of a workflow. |
| **Chat turn** | One user→member exchange, run through a harness (Pi or Cursor). |
| **Harness** | The agent execution runtime behind `HarnessAdapter`. |
| **Catalog** | Installed packages shared across teams. |
| **Marketplace** | Template source for installable packages. |

---

## Deeper docs

- [`README.md`](README.md) — quick start, conventions, commands
- [`CONTEXT.md`](CONTEXT.md) — compact architecture map for coding agents
- [`teams-app/README.md`](teams-app/README.md) — products, agent stack, setup, secrets
- [`teams-app/AGENTS.md`](teams-app/AGENTS.md) — coding-agent loop and rules
- [`teams-app/docs/adding-skills-apps-workflows.md`](teams-app/docs/adding-skills-apps-workflows.md) — authoring apps/skills/workflows
- [`teams-app/bot/skills/teams/reference-layout.md`](teams-app/bot/skills/teams/reference-layout.md) — YAML schemas
- [`teams-app/ui/client/README.md`](teams-app/ui/client/README.md) — client source-part rules
- [`marketplace/README.md`](marketplace/README.md) — marketplace layout and routes
- [`teams-app/catalog/README.md`](teams-app/catalog/README.md) — catalog contents

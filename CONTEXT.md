# CONTEXT — architecture map

Compact map for coding agents and local LLMs. Read this first, then open only
the files a task needs. Deeper docs are listed at the bottom.

## Repo at a glance

- `teams-app/` — Node 22 + TypeScript **Teams** control plane:
  Agent SDK project (`bot/`), HTTP UI + webhooks + scheduler (`ui/`), tests,
  and the installed catalog (`catalog/`). Runs as Docker service `teams-app`
  (`teams-app/docker-compose.yml`, container `teams-app`, image
  `teams-app:latest`, source bind-mounted at `/app`); UI at
  `http://teams.localhost:3924`. Node 22.13+, never Bun.
- `marketplace/` — installable package templates (local stand-in for a future
  remote Marketplace webservice), served read-only at `GET /marketplace/v1`.

## Domain model

| Term | Meaning | Lives in |
| --- | --- | --- |
| **Team** | One AI team: config + runtime. Default id `1` (`TEAMS_TEAM_ID`). | config `team/<teamId>/`, runtime `<state root>/team/<teamId>/` |
| **Member** | A worker with a role, model, apps, skills, and permissions | `team/<teamId>/member/<memberId>/`, runtime `<state root>/team/<teamId>/member/<memberId>/` |
| **App** | Connection to an external product (GitHub, Slack, HubSpot, FTP, …) | `catalog/apps/<appId>/`, enabled per team in `team.yaml` `settings.enabled_apps` |
| **Skill** | Procedure / SkillMD pack | `catalog/skills/<skillId>/`, team toggle `settings.enabled_skills` |
| **Workflow** | Ordered steps members run (templates under catalog / app packages; team runs use the team copy) | `team/<teamId>/workflows/<workflowId>/workflow.yaml`; templates in `catalog/workflows/`, `catalog/apps/<appId>/workflows/` |
| **Execution** | One run of a workflow (steps, events, tasks) | `<state root>/team/<teamId>/executions/<executionId>/` |
| **Schedule** | Cron-like trigger for a workflow | `<state root>/team/<teamId>/schedules.json` |
| **Catalog** | Installed packages shared by teams | `teams-app/catalog/{apps,members,skills,workflows}` |
| **Marketplace** | Template source that installs into the catalog | repo-root `marketplace/{apps,members,workflows}` |
| **Builder** | Conversational in-app studio that creates members and workflows | `bot/lib/builder-agent.ts`, `ui/routes/builder.ts`, `ui/public/builder.js` |

Resolution order for apps/skills/workflows: **team override first, then catalog**.
`marketplace/` and `catalog/` are not the same thing: edit templates under
`marketplace/`, install/update into `catalog/`; local edits and uninstalls
legitimately make them diverge.

## Code map

```text
teams-app/
  bot/
    agent.ts              # Agent SDK agent (defineAgent)
    instructions.md       # always-on prompt for platform tools
    hooks/memory.ts       # shared memory journal hook
    tools/*.ts            # platform tools: list/create members, workflows, executions, tasks, record_event
    skills/teams/         # canonical layout + overview rules for the served agent
    lib/                  # import-only platform code (never auto-discovered)
      paths.ts            # project roots, teamPaths(), currentTeamId(), withTeam() AsyncLocalStorage
      team.ts -> team/      # team/member/workflow/catalog/workspace CRUD (barrel re-export)
        members.ts workflows.ts catalog.ts assignments.ts member-detail.ts member-workspace.ts shared.ts types.ts
      runtime.ts          # executions, events, tasks on disk
      runtime-db.ts -> runtime-db/   # SQLite index + KV (barrel re-export)
        store.ts schema.ts metrics.ts kv.ts executions.ts chat-summaries.ts types.ts
      member-chat.ts      # member chats, streaming turns, tool calls, chat summaries
      llm-runner.ts       # model turn execution (Cursor SDK / local backends / external chat)
      workflow-steps.ts   # step type definitions + per-step runners
      workflow-naming.ts  # workflow display-name validation (<App>: <Action>)
      app-registry.ts app-plugin.ts app-credentials.ts
      catalog.ts catalog-plugin-scan.ts catalog-workflow-paths.ts app-workflow-starters.ts
      marketplace-store.ts marketplace-catalog.ts app-marketplace.ts
      team-settings.ts    # team.yaml/settings, users, providers, secret storage
      models.ts providers.ts local-backends.ts ai-analytics.ts
      schedules.ts member-logs.ts builder-agent.ts
  ui/
    server.ts             # HTTP server: /api, /team pages, /marketplace/v1, static assets
    http.ts               # route context, JSON/text/static/gzip helpers
    client-source.ts      # concatenates ui/client/app + ui/client/styles into /app.js + /styles.css
    scheduler.ts          # background schedule loop
    routes/               # /api handlers: team, members, workflows, executions, catalog,
                          # marketplace, builder, webhooks, integrations/registry
    public/               # index.html shell, builder.js, core/integration-registry.js, docs pages
    client/app/*.js       # 21 ordered client source parts (shared module scope) -> /app.js
    client/styles/*.css   # 13 ordered CSS parts (cascade order) -> /styles.css
  catalog/                # installed apps/members/skills/workflows + defaults.yaml
  team/<teamId>/          # committed team config (team.yaml, member/, workflows/, users.yaml, overrides)
  test/                   # platform Node tests (catalog/apps/<id>/test/ run too)
  evals/                  # Agent SDK evals
  docs/                   # contributor guides
```

Runtime state (state root defaults to `~/.local/state/teams-app`, outside the
checkout; Docker mounts it at `/state`; per-team under `team/<teamId>/`):
`secrets.json`, `runtime.db` (SQLite: `kv`, `meta`, `executions`, `execution_events`,
`tasks`, `chat_summaries`), `executions/<id>/` (`execution.yaml`, `state.yaml`,
`events/*.yaml`, `tasks/`), `member/<memberId>/` (`workspace/`, `chats/`,
`logs.ndjson`), `schedules.json`.

## Request flow

1. **Browser** loads `ui/public/index.html`, `/app.js`, `/styles.css`.
   - `/app.js` and `/styles.css` are assembled on demand from `ui/client/app/*.js`
     and `ui/client/styles/*.css` by `ui/client-source.ts` (filename order; only
     `01-core.js` has `import`s). Edit the parts, never a monolith.
   - Client router handles `/team/<teamId>/…` paths and calls `/api/…` via `api()`
     in `ui/client/app/01-core.js`.
   - App UIs load `/api/integrations/manifest` and mount package bundles from
     `/integrations/<appId>/index.js` + `styles.css`.
2. **HTTP server** (`ui/server.ts`):
   - `/api/team/<teamId>/<route>` runs `withTeam(teamId, …)` then the team route
     handlers (`ui/routes/{marketplace,team,members,workflows,builder,executions}.ts`
     plus app route plugins registered in `ui/routes/integrations/registry.ts`).
   - Global routes: `ui/routes/webhooks.ts`, `ui/routes/catalog.ts`;
     plus `/api/health`, `/api/integrations/manifest`.
   - `/marketplace/v1/*` serves `marketplace/` templates
     (`ui/routes/marketplace.ts`).
   - Slack Socket Mode attaches here; `ui/scheduler.ts` starts alongside.
3. **Domain layer** `bot/lib/`: all filesystem/SQLite/model work. Routes stay thin.
4. **Agent SDK agent** (`bot/agent.ts` + `bot/instructions.md` + `bot/tools/*.ts`)
   is the SDK-facing surface; UI workflows call `bot/lib` directly.

## Where to change what

| Task | Primary files |
| --- | --- |
| Team/member/workflow CRUD | `bot/lib/team/*.ts` (update `bot/lib/team.ts` re-exports), `ui/routes/{team,members,workflows}.ts`, client `ui/client/app/{03,11,12,14,16}-*.js` |
| App integration package | `catalog/apps/<id>/` (or template `marketplace/apps/<id>/`), `bot/lib/app-registry.ts`, `ui/routes/integrations/registry.ts` |
| Marketplace install/zip | `bot/lib/marketplace-store.ts`, `marketplace-catalog.ts`, `app-marketplace.ts`, `ui/routes/marketplace.ts` |
| Executions / events / tasks | `bot/lib/runtime.ts`, `bot/lib/runtime-db/executions.ts`, `ui/routes/executions.ts`, client `21-execution-detail-and-scheduler.js` |
| Member chat / models | `bot/lib/member-chat.ts`, `llm-runner.ts`, `external-chat.ts`, `ui/routes/members.ts`, client `09-member-chat-and-logs.js` |
| Workflow builder / steps | `bot/lib/workflow-steps.ts`, `bot/lib/team/workflows.ts`, client `07-workflow-builder.js` + `08-workflow-run-and-legacy.js` |
| Schedules | `bot/lib/schedules.ts`, `ui/scheduler.ts`, client `21-execution-detail-and-scheduler.js` |
| Team settings / secrets / providers | `bot/lib/team-settings.ts`, `app-credentials.ts`, `models.ts`, `providers.ts`, `ui/routes/team.ts`, client `13-providers-and-team-settings.js` |
| Builder Studio | `bot/lib/builder-agent.ts`, `ui/routes/builder.ts`, `ui/public/builder.js` |
| Platform agent tools / prompt | `bot/tools/*.ts`, `bot/instructions.md`, `bot/skills/teams/` |
| Client styling | `ui/client/styles/NN-*.css` (concatenated in filename order) |

Client parts at a glance: `01-core` (state/routing/api/toast), `02-dashboard`,
`03-workspace-workflows`, `04-workspace-executions`, `05-workspace-schedules`,
`06-workspace-apps-marketplace`, `07-workflow-builder`,
`08-workflow-run-and-legacy`, `09-member-chat-and-logs`,
`10-member-executions-analytics`, `11-member-catalog-and-detail`,
`12-navigation-and-member-wizard`, `13-providers-and-team-settings`, `14-admin`,
`15-refresh-and-admin-bindings`, `16-member-actions-and-workspace-files`,
`17-workspace-bindings-and-webhooks`, `18-chat-submit-and-workflow-actions`,
`19-workspace-event-bindings`, `20-filters-and-misc-bindings`,
`21-execution-detail-and-scheduler`.

## Commands

```bash
# from teams-app/ (host shell or inside teams-app)
npm run ui          # start UI server on :3924 (TEAMS_UI_PORT; open http://teams.localhost:3924)
npm run verify      # tsc --noEmit then npm test — the required pre-done check
npm run check       # tsc --noEmit only (tsx does not typecheck)
npm test            # node --test: test/*.test.ts + catalog/apps/*/test/*.test.ts
npx agent-sdk validate --dir .
npx agent-sdk eval --dir .   # model turns need a Cursor credential

# Docker (from teams-app/)
make docker-up && make docker-bash && make docker-test
make docker-verify  # tsc + tests inside the container
```

## Invariants and gotchas

- **Team scoping is implicit**: `currentTeamId()` reads `AsyncLocalStorage`
  from `bot/lib/paths.ts`. Team-scoped code must run inside `withTeam(teamId, fn)`;
  the UI server does this for `/api/team/<teamId>/…`. Never read `team/` paths
  without going through `teamPaths()`.
- **Never store secrets in git.** Secrets live in `<state root>/team/<id>/secrets.json`
  or per-member runtime; config validation rejects secrets in `team.yaml` /
  workflow yaml. All runtime
  credential files go through `bot/lib/secrets-store.ts`: `0600` files inside
  `0700` state directories, always AES-256-GCM envelopes, and fail-closed
  reads/writes when no `TEAMS_SECRETS_KEY` / `TEAMS_SECRETS_KEY_FILE` is
  configured, the file is not an encrypted envelope, or the key is wrong. Fresh
  checkouts run `npm run secrets:init` before the UI server starts (template in
  `teams-app/.env.example`).
- **No build step for the frontend.** Plain ES modules concatenated at request
  time; keep parts in numeric order. Tests that assert on client source use
  `readClientAppSource()` from `ui/client-source.ts`.
- **Barrel modules**: `bot/lib/team.ts` and `bot/lib/runtime-db.ts` only
  re-export submodules. Add behavior in `bot/lib/team/*` or `bot/lib/runtime-db/*`.
- **One type contract**: shared domain shapes live in `teams-app/bot/lib/types.ts`
  (team views, stored execution rows, team settings, schedules, workflow step
  definitions). Submodules re-export from it instead of redeclaring types.
- **Naming**: TypeScript identifiers are `camelCase`; JSON/YAML/SQLite/tool
  fields are `snake_case`; catalog/team ids are kebab-case; runtime step ids are
  positional (`step-1`); workflow display names follow `<App>: <Action>` using
  a real app display name (`HubSpot: Create Ticket`, `GitHub: Vulnerability Check`),
  validated by `bot/lib/workflow-naming.ts`. Full table in `teams-app/AGENTS.md`.
- **Apps are real integrations only.** One product per app; app code, tools,
  workflows, and tests stay inside `catalog/apps/<id>/`. Apps must not import
  another app. Use `docs/adding-skills-apps-workflows.md` for schemas.
- **IDs**: lowercase kebab-case (`^[a-z0-9]+(?:-[a-z0-9]+)*$`); folder name must
  match the yaml `id`. Workflow ids are server-generated UUIDs and never read
  from request bodies.
- **Terminology**: code, API paths, and UI copy say "team" and "member"
  (`ui/routes/team.ts`, `/api/team-settings/*`, `/api/webhooks/team/:teamId/...`,
  `readTeam`, `activeTeamId`, `teamId`; team user role is `team_admin`). Never
  introduce org/employee naming.
- **Agent SDK**: Node only (never Bun); tools created via `@grok/agent-sdk`
  return JSON-shaped values; follow `teams-app/AGENTS.md` for the CLI loop.

## Deeper docs

- `README.md` (repo root) — human quick start, layout, and documentation map.
- `teams-app/AGENTS.md` — coding-agent loop, layout rules, what not to do.
- `teams-app/README.md` — human onboarding, products, commands.
- `teams-app/docs/adding-skills-apps-workflows.md` — catalog/package authoring rules.
- `teams-app/bot/skills/teams/reference-layout.md` — YAML schemas.
- `teams-app/bot/skills/teams/reference-overview.md` — product constraints.
- `teams-app/ui/client/README.md` — client source-part rules.
- `marketplace/README.md` — marketplace package layout and `/marketplace/v1` routes.

# Workforce24 — Teams

Control plane for **Teams**: AI members with skills, workflows, apps, and an
HTTP UI, built on [`@grok/agent-sdk`](https://www.npmjs.com/package/@grok/agent-sdk).
Workforce24 Teams is **cloud-hosted or can run locally** — sign in to the hosted
app or self-host your own instance with Docker Compose.

- **`teams-app/`** — Node 22 + TypeScript Teams application: Agent SDK project
  (`bot/`), HTTP UI + webhooks + scheduler (`ui/`), tests (`test/`), evals
  (`evals/`), and the installed catalog (`catalog/`).
- **`marketplace/`** — installable Apps, Members, and Workflow templates served
  locally at `/marketplace/v1`. It is the source of truth for shipped packages;
  `teams-app/catalog/` is the installed copy.

## Quick start

Requires Docker Desktop and Node 22.13+ for local runs (never Bun). The
`teams-app` container runs as non-root (`${TEAMS_UID:-1000}:${TEAMS_GID:-1000}`)
and mounts only the code/config paths it needs; `.env.local` is passed through
`env_file`, not bind-mounted. Set `TEAMS_UID`/`TEAMS_GID` on Linux hosts whose
user id is not 1000.

Agent stack: Pi is the core member harness, `@cursor/sdk` is the Cursor adapter,
OpenCode (`opencode-ai`) is the native OpenCode harness/provider, and
`@grok/agent-sdk` is the outer Teams agent/evals scaffold — see
[`teams-app/README.md`](teams-app/README.md#agent-stack).

First, initialize the secrets encryption key (required — the server refuses to
start without it, and credentials are never stored in plaintext). See
[`teams-app/.env.example`](teams-app/.env.example) for all supported env vars:

```bash
make secrets-init      # generates TEAMS_SECRETS_KEY in teams-app/.env.local (mode 0600)
```

Also set `TEAMS_UI_USERNAME` and `TEAMS_UI_PASSWORD` in `teams-app/.env.local`:
the portal refuses to start without them and every route requires signing in at
`/login` first (webhooks and `/api/health` stay public with their own auth).

From the repo root:

```bash
make docker-build      # build the teams-app:latest image
make docker-up         # start Teams UI at http://teams.localhost:3924
make docker-verify     # tsc --noEmit + npm test inside the container
make docker-down       # stop the container
```

Or run locally from `teams-app/`:

```bash
cd teams-app
npm run secrets:init   # one-time: generates TEAMS_SECRETS_KEY in .env.local
npm run ui             # http://teams.localhost:3924
npm run verify         # typecheck + tests
```

The UI is the primary surface: manage team settings, members, workflows,
executions, schedules, apps, and the marketplace at `/team/<id>/…`.

### Agents (separate product, separate container)

Workforce24 **Agents** is the standalone, cloud-hosted product for separate AI
agents (Agents is cloud-only — there is no local install). For development it
runs in its own container (`agents-app`) with its own image and compose file,
served at `http://agents.localhost:4190`. It keeps its own host state directory
at `~/.local/state/agents-app` (`AGENTS_STATE_ROOT` / `AGENTS_STATE_HOST_DIR`),
separate from Teams' `~/.local/state/teams-app`. Teams and Agents share team
configuration in mounted host storage (`~/.local/state/teams-app-config`,
`TEAMS_TEAM_ROOT`; Docker `/team-config`), never in the release checkout. In
deployment, Agents is served at `https://agents.workforce24.dev` and Teams at
`https://teams.workforce24.dev`.

```bash
make agents-up         # build + start Agents at http://agents.localhost:4190
make agents-logs       # follow logs
make agents-verify     # tsc --noEmit + npm test in a throwaway container
make agents-down       # stop the Agents container
```

Or directly from `agents-app/`:

```bash
cd agents-app
docker compose up -d --build   # http://agents.localhost:4190
docker compose down
```

Agents reads `teams-app/.env.local` for `TEAMS_SECRETS_KEY` and provider keys;
put Agents-only overrides in `agents-app/.env.local` (see
[`agents-app/.env.example`](agents-app/.env.example)).

## Layout

```text
agents-app/       # standalone Agents product: Dockerfile, compose, HTTP UI
teams-app/
  bot/            # Agent SDK agent (tools, skills, lib domain code)
  ui/             # HTTP server, routes, browser client
  catalog/        # installed apps, members, skills, workflows
  team-seeds/     # shipped seed team templates (seeded into TEAMS_TEAM_ROOT on startup)
  test/           # platform tests
  docs/           # contributor guides
marketplace/      # installable package templates
compliance/       # SOC 2 policies, risk register, control matrix, runbooks
CONTEXT.md        # architecture map for coding agents and local LLMs
```

## Conventions

- **Terminology**: the domain uses **team** and **member** only. Never introduce
  org/employee naming.
- **Naming**: TypeScript identifiers are `camelCase`; JSON/YAML/SQLite/tool
  fields are `snake_case`; catalog ids are kebab-case.
- **Workflow display names**: `<App display name>: <Action>`, using a real app
  display name — for example `HubSpot: Create Ticket`.
- **Secrets**: never commit secrets. They live in
  `<state root>/team/<id>/secrets.json` or per-member runtime state and are
  always encrypted with `TEAMS_SECRETS_KEY` (see [`teams-app/.env.example`](teams-app/.env.example)).
- **IDs**: workflow ids for team-created workflows are server-generated UUIDs
  and never read from request bodies.
- **Frontend**: no build step. Client source parts in `teams-app/ui/client/`
  are concatenated at request time; edit the parts, not a monolith.

## Documentation

| Document | Purpose |
| --- | --- |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Visual high-level architecture across all levels (L0–L5) |
| [`teams-app/README.md`](teams-app/README.md) | Human onboarding, products, commands |
| [`compliance/README.md`](compliance/README.md) | SOC 2 policy suite, risk assessment, control ownership, incident response, and backup/DR program |
| [`CONTEXT.md`](CONTEXT.md) | Architecture map for coding agents and local LLMs |
| [`teams-app/AGENTS.md`](teams-app/AGENTS.md) | Coding-agent loop, layout rules, what not to do |
| [`teams-app/docs/adding-skills-apps-workflows.md`](teams-app/docs/adding-skills-apps-workflows.md) | How to add skills, apps, and workflows |
| [`teams-app/bot/skills/teams/reference-layout.md`](teams-app/bot/skills/teams/reference-layout.md) | Catalog, team, and runtime YAML schemas |
| [`teams-app/bot/skills/teams/reference-overview.md`](teams-app/bot/skills/teams/reference-overview.md) | Product overview and constraints |
| [`teams-app/ui/client/README.md`](teams-app/ui/client/README.md) | Browser client source-part rules |
| [`marketplace/README.md`](marketplace/README.md) | Marketplace package layout and `/marketplace/v1` routes |
| [`teams-app/catalog/README.md`](teams-app/catalog/README.md) | Catalog contents and resolution rules |

## Checks

Always finish changes with:

```bash
make docker-verify     # from the repo root
# or, inside teams-app/:
npm run verify         # tsc --noEmit then npm test
```

Additional Agent SDK checks (from `teams-app/`):

```bash
agent-sdk validate --dir .
agent-sdk eval --dir . # needs a Cursor credential for model turns
```

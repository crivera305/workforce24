# Orchestrator (Workforce + Teams)

AI workforce control plane for **Teams**: multi-member agents with skills,
workflows, and a HTTP UI. Built on [`@grok/agent-sdk`](https://www.npmjs.com/package/@grok/agent-sdk).

## Products (mental model)

| Product | Role |
| --- | --- |
| **Teams** | One local team = members + skills + workflows under `team/<id>/` |
| **Workforce** | UI/control plane to manage one or many teams (local or remote) |
| **Marketplace** | Browse and install Apps, Members, and Workflows from repo-root `marketplace/` via `/marketplace/v1` |

**Apps are connections to external products** (HubSpot, Slack, FTP, …). Each first-class app is one drop-in package under `catalog/apps/<id>/` (`app.yaml`, `instructions.md`, `plugin.ts`, `host/`, `tools/`, `ui/`, `test/`, optional `workflows/`). A team enables app ids in `settings.enabled_apps`, then assigns them to members. Only ship catalog apps that have a real integration — no stub apps for products we have not connected. App-specific workflows ship in that package and show up as catalog templates after install. Enabling the app copies those starters onto the team so they can be run immediately.

## Layout

```text
../marketplace/          # installable apps, members, and workflows (local marketplace webservice)
catalog/                 # installed apps, members, and workflows, plus shared skills
team/<id>/               # committed team config (team.yaml, member/<id>/, overrides)
runtime/team/<id>/       # secrets, executions, member/<id>/ runtime (gitignored)
bot/                     # Agent SDK agent (tools + lib)
ui/                      # Workforce UI + webhooks (Slack)
evals/                   # Agent SDK evals
test/                    # platform Node unit tests (app tests live in catalog/apps/<id>/test/)
docs/                    # contributor guides
```

## Run with Docker (recommended)

Works from either the repo root or `orchestrator/`:

```bash
make docker-build   # build the Node 22 container image
make docker-up      # start Workforce UI on http://127.0.0.1:3924 (override with WORKFORCE_UI_PORT)
make docker-bash    # open an interactive bash shell inside the container
make docker-down    # stop and remove the container
```

`team/`, `catalog/`, and gitignored `runtime/` are bind-mounted from your host, while container `node_modules` stays isolated inside Docker. Local LLM URLs on `127.0.0.1` / `localhost` automatically route to `host.docker.internal` inside the container.

## Run locally (two processes)

Node 22.13+ (never Bun).

```bash
# 1) Workforce UI + webhooks (main surface for non-technical setup)
npm run ui
# open http://127.0.0.1:8787  (or the port printed)

# 2) Optional: Agent SDK playground / agent tools
npm run dev
```

| Need | Command / URL |
| --- | --- |
| Workforce UI | `npm run ui` → `/team/<id>/…` |
| Team APIs | `/api/team`, `/api/team/<id>/…` |
| Webhooks | `/api/webhooks/team/<id>/…` |
| Default team | `1` (VisitorHive) |
| Override default | `WORKFORCE_TEAM_ID` (legacy alias: `WORKFORCE_ORG_ID`) |

Runtime state lives in gitignored `runtime/` (excluded from local LLM indexing via
`.ignore` / `.aiderignore`). Set `WORKFORCE_STATE_ROOT` in `.env.local` (loaded by
`npm run ui` / `npm test`) only if you want to relocate it outside the checkout.

Secrets live in `runtime/team/<id>/secrets.json` (never commit). Per-member
app credentials, workspace files, chats, and logs live under
`runtime/team/<id>/member/<memberId>/`.

Slack Socket Mode attaches to **`ui/server.ts`**, not `bot/channels/`.

## Checks

```bash
npm run verify         # tsc --noEmit then npm test (use this before calling work done)
npm run check          # tsc --noEmit only
npm test               # platform tests + catalog/apps/*/test/
agent-sdk validate --dir .
agent-sdk eval --dir . # needs Cursor credential for model turns
```

## Extending the catalog

Follow [`docs/adding-skills-apps-workflows.md`](docs/adding-skills-apps-workflows.md).

Schemas: [`bot/skills/ai-workforce/reference-layout.md`](bot/skills/ai-workforce/reference-layout.md).

Coding-agent notes: [`AGENTS.md`](AGENTS.md). Architecture map for local LLMs: [`../CONTEXT.md`](../CONTEXT.md).

## Seed teams

| Id | Purpose |
| --- | --- |
| `1` | VisitorHive — integrations sandbox (HubSpot / GitHub / Slack) |
| `skin-boutique` | Extra sample team |

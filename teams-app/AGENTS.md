# teams-app

Agent SDK project (`@grok/agent-sdk`). This file is
for coding agents editing the project. The served agent's prompt is
`bot/instructions.md`. Architecture map for local LLMs:
[`../CONTEXT.md`](../CONTEXT.md). Human onboarding: [`README.md`](README.md).

## Loop

```bash
agent-sdk validate --dir .
agent-sdk info --dir . --json
agent-sdk run --dir . --message "..."
agent-sdk eval --dir .
npm run verify        # tsc --noEmit && npm test (run before claiming done)
```

Run the CLI under Node, never Bun. `npm test` alone skips typechecking —
always finish code changes with `npm run verify`.

## Layout

- `bot/instructions.md` is the always-on prompt. Keep it short.
- `bot/tools/<name>.ts` is one platform tool per file. The filename is the tool name. First-class app tools live only in `catalog/apps/<id>/tools/`.
- `bot/lib/` is shared platform code. Never discovered. First-class app clients, chat shortcuts, workflow runners, and credential validators live in `catalog/apps/<id>/`.
- `catalog/` is installed apps, members, and workflows, plus shared skills.
- `../marketplace/` (repo root) is the installable package source — the local stand-in for the remote Marketplace service. `catalog/` is what teams have installed from it. Edit the template under `marketplace/<kind>/<id>/`, then run `npm run marketplace:sync` to update installed catalog copies. Shipped packages present in `catalog/` must stay byte-identical to their `marketplace/` template; `npm run marketplace:check` (and `npm test`) fails on drift. Uninstalling removes the catalog copy, which is allowed; the marketplace template remains available. Put local/team customizations in `team/<id>/` overrides instead of editing catalog copies.
- `team-seeds/<id>/` holds shipped seed team templates (`1`, `skin-boutique`), copied into `TEAMS_TEAM_ROOT` on startup when missing. Live per-team config (`team.yaml`, `member/<memberId>/`, optional overrides) lives at `<team config root>/<id>/` (`TEAMS_TEAM_ROOT`, default `~/.local/state/teams-app-config`; Docker `/team-config`) — never in the checkout.
- Runtime state is per-team secrets, kv, executions, and per-member runtime under `member/<memberId>/`. It lives outside the checkout at `~/.local/state/teams-app` by default (`TEAMS_STATE_ROOT` overrides it; Docker: `/state`, local: `TEAMS_STATE_ROOT` in `.env.local`). Never preview or expose credential files (`secrets.json`, `github.json`, `ftp.json`, `elevenlabs.json`, `apps/*.json`). Credentials are always encrypted with `TEAMS_SECRETS_KEY` / `TEAMS_SECRETS_KEY_FILE` via `bot/lib/secrets-store.ts`; there is no plaintext fallback, so fresh checkouts run `npm run secrets:init` first (env vars are documented in `.env.example`). Non-envelope secret files are rejected and wrong keys fail closed on read.
- `evals/` is filesystem evals (`evals/evals.config.ts` required).
  Not `bot/evals/`. That path is ignored.
- `test/` is platform Node unit tests. App package tests live in `catalog/apps/<id>/test/` and run with `npm test`.
- Teams UI: `npm run ui` → `/team/<id>/…` and `/api/team/<id>/…`.

Default team id is `1`. Override with `TEAMS_TEAM_ID`.

## Data shapes and naming conventions

One source of truth for domain types: [`bot/lib/types.ts`](bot/lib/types.ts).
Modules such as `team-settings.ts`, `schedules.ts`, `app-plugin.ts`, and
`workflow-steps.ts` re-export from it for compatibility. Add or change shared
domain shapes there, not in a route or component.

| Surface | Convention | Examples |
| --- | --- | --- |
| TypeScript code (variables, functions, locals) | `camelCase` | `activeTeamId`, `listMembers`, `runWorkflow` |
| Wire / persisted payloads (JSON API, YAML, SQLite columns, tool inputs) | `snake_case` | `member_id`, `workflow_id`, `created_at`, `team_id`, `config_ref` |
| Workflow step `type` values | dotted `namespace.name` | `ai.run`, `workflow.exit` |
| Workflow display names (`workflow.yaml` `name`) | `<App display name>: <Action>` | `HubSpot: Create Ticket`, `GitHub: Vulnerability Check` |
| Catalog ids (apps, skills, members, workflows) | kebab-case, directory name = id | `visitorhive`, `send-slack-message` |
| Team ids | kebab-case (default `1`) | `1`, `acme-support` |
| Server-generated ids | UUID / prefixed | workflow UUID, `EX-00001`, schedule `sch_...` |
| Runtime step ids | positional, not authored | `step-1`, `step-2` |
| UI client source | ordered parts `NN-name.js` / `NN-name.css` | `ui/client/app/14-admin.js` |
| Catalog app package folders | fixed names | `app.yaml`, `instructions.md`, `plugin.ts`, `host/`, `ui/`, `tools/` |

Canonical terms are **team** and **member** (e.g. `TeamRecord`,
`/api/team-settings/*`, `activeTeamId`, role `team_admin`). Do not introduce
org/employee naming.

Workflow display names are validated by `assertWorkflowName`
(`bot/lib/workflow-naming.ts`) on create and update. Use `"<App>: <Action>"`
with an existing app display name, and quote names containing a colon in YAML.

## Extending the catalog

Before adding or changing a skill, app, or workflow, follow
[`docs/adding-skills-apps-workflows.md`](docs/adding-skills-apps-workflows.md).
Apps are external product connections under `catalog/apps/<id>/` (`app.yaml`, `plugin.ts`, `host/`, `ui/`, `tools/`), enabled
via team `settings.enabled_apps` and assigned on members as `apps: []`. App
plugins declare their contributions through the validated `defineAppPlugin(...)`
contract in `bot/lib/app-plugin.ts`; do not invent new host hooks for one app. Skills
(procedures / SkillMD) live under `catalog/skills/` and use `skills: []` /
`enabled_skills`. Only add catalog apps when the integration exists. Do not
invent files off the schemas in `bot/skills/teams/reference-layout.md`.

## Do not

- Grow host TypeScript for formatting, classification, or reply composition.
  That stays in instructions/skills. Host code owns auth, idempotency,
  evidence seeding, and side-effect gates.
- Add npm deps on a first cut. Stick to what `@grok/agent-sdk` already ships.
- Point `serve` at a parent folder during bring-up. It mounts every sibling.

## Pointers

- Package loop: `node_modules/@grok/agent-sdk/AGENTS.md`
- Skills: `node_modules/@grok/agent-sdk/skills/` (`create-agent`, `deploy`, `evals`, `hillclimb`, `debug`)
- Docs: `npx @grok/agent-sdk docs`
- LLM docs index: `node_modules/@grok/agent-sdk/dist/docs/llms.txt`

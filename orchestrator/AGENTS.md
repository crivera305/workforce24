# orchestrator

Agent SDK project (`@grok/agent-sdk`). This file is
for coding agents editing the project. The served agent's prompt is
`bot/instructions.md`. Human onboarding: [`README.md`](README.md).

## Loop

```bash
agent-sdk validate --dir .
agent-sdk info --dir . --json
agent-sdk run --dir . --message "..."
agent-sdk eval --dir .
npm run check
npm test
```

Run the CLI under Node, never Bun.

## Layout

- `bot/instructions.md` is the always-on prompt. Keep it short.
- `bot/tools/<name>.ts` is one platform tool per file. The filename is the tool name. First-class app tools live only in `catalog/apps/<id>/tools/`.
- `bot/lib/` is shared platform code. Never discovered. First-class app clients, chat shortcuts, workflow runners, and credential validators live in `catalog/apps/<id>/`.
- `catalog/` is installed apps, members, and workflows, plus shared skills.
- `team/<id>/` is per-team config (`team.yaml`, `member/<memberId>/`, optional overrides).
- `runtime/team/<id>/` is per-team secrets, kv, executions, and per-member runtime under `member/<memberId>/` (gitignored; excluded from local LLM indexing). Set `WORKFORCE_STATE_ROOT` in `.env.local` only to relocate it outside the checkout.
- `evals/` is filesystem evals (`evals/evals.config.ts` required).
  Not `bot/evals/`. That path is ignored.
- `test/` is platform Node unit tests. App package tests live in `catalog/apps/<id>/test/` and run with `npm test`.
- Workforce UI: `npm run ui` → `/team/<id>/…` and `/api/team/<id>/…`.

Default team id is `1`. Override with `WORKFORCE_TEAM_ID` (legacy: `WORKFORCE_ORG_ID`).

## Extending the catalog

Before adding or changing a skill, app, or workflow, follow
[`docs/adding-skills-apps-workflows.md`](docs/adding-skills-apps-workflows.md).
Apps are external product connections under `catalog/apps/<id>/` (`app.yaml`, `host/`, `ui/`), enabled
via team `settings.enabled_apps` and assigned on members as `apps: []`. Skills
(procedures / SkillMD) live under `catalog/skills/` and use `skills: []` /
`enabled_skills`. Only add catalog apps when the integration exists. Do not
invent files off the schemas in `bot/skills/ai-workforce/reference-layout.md`.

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

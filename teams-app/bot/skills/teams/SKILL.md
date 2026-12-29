---
description: >-
  Use for Teams architecture, team/runtime filesystem layouts,
  member/skill/workflow separation, and platform tool contracts.
---

# Teams

## Philosophy

Members are workers. Skills define expertise. Knowledge provides information.
Tools provide capabilities. Permissions define authority. Workflows organize work.
Executions record work in progress and history. Git versions the team.
PostgreSQL remembers operations (Phase 2).

## Layering (do not blur)

| Layer | Authority | v1 location |
| --- | --- | --- |
| Team definitions | Mounted host storage (`TEAMS_TEAM_ROOT`) | `<team config root>/<id>/` |
| Runtime executions / tasks / events | Files + `ctx.host.kv` indexes | `<state root>/team/<id>/` + kv |
| Artifacts / workspaces | Filesystem | under each execution |
| Postgres operational DB | Phase 2 target | not wired in v1 |

Never store secrets in Git. Never invent team files off the schemas in
[reference-layout.md](reference-layout.md).

## Separation rules

- Skills are reusable packages; do not auto-assign on member create.
- Knowledge, tools, and permissions are configured independently.
- Delegating work does not transfer permissions.
- Workflow definitions stay separate from executions.
- Workflow display names follow `<App>: <Action>` using an app display name
  (see [reference-layout.md](reference-layout.md)).
- Events are append-only.

## Execution terminology

- **Execution** — one complete run (`EX-#####`)
- **Task** — work assigned to a member (`TASK-###`)
- **Attempt** — one try at a task
- **Event** — immutable record under the execution
- **Delegation** — task with `delegate_to` / requesting member linkage
- **Artifact** — produced file under the execution workspace
- **Checkpoint** — resumable state snapshot (`state.yaml`)

## Platform tool contracts

| Tool | Effect | Responsibility |
| --- | --- | --- |
| `list_members` | read | Scan `team/<id>/member/*/member.yaml` |
| `create_member` | write | Write member dir (optional catalog template) |
| `list_workflows` | read | Team workflows; catalog templates also come from `catalog/workflows/` and `catalog/apps/<id>/workflows/` |
| `start_execution` | write | Allocate execution + per-team kv index |
| `list_executions` | read | From kv + `<state root>/team/<id>/executions/` |
| `assign_task` | write | Create task; optional `delegate_to` |
| `list_tasks` | read | Filter by execution / member / status |
| `record_event` | idempotent | Append-only event file |

Skills resolve `team/<id>/skills/<id>` first, then `catalog/skills/<id>`.
The UI scopes every team API under `/api/team/<teamId>/…` and paths under
`/team/<teamId>/…`.

## Additional resources

- [reference-overview.md](reference-overview.md) — product overview
- [reference-layout.md](reference-layout.md) — catalog/, team/, and state-directory schemas
- [docs/adding-skills-apps-workflows.md](../../../docs/adding-skills-apps-workflows.md) — how to add skills, apps, and workflows

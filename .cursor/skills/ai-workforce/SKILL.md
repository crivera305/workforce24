---
name: ai-workforce
description: >-
  Builds and maintains the AI Workforce platform: filesystem-first org
  definitions, orchestrator tools, employees, skills, workflows, and
  executions. Use when working on AI workforce, AI employees, orchestrator,
  org filesystem layout, runtime executions, delegations, or agent24/orchestrator.
disable-model-invocation: true
---

# AI Workforce

## Philosophy

Employees are workers. Skills define expertise. Knowledge provides information.
Tools provide capabilities. Permissions define authority. Workflows organize work.
Executions record work in progress and history. Git versions the organization.
PostgreSQL remembers operations (Phase 2).

## Layering (do not blur)

| Layer | Authority | v1 location |
| --- | --- | --- |
| Organizational definitions | Filesystem + Git | `orchestrator/org/` |
| Runtime executions / tasks / events | Files + `ctx.host.kv` indexes | `orchestrator/runtime/` + kv |
| Artifacts / workspaces | Filesystem | under each execution |
| Postgres operational DB | Phase 2 target | not wired in v1 |

Never store secrets in Git. Never invent org files off the schemas in
[reference-layout.md](reference-layout.md).

## Separation rules

- Skills are reusable packages; do not auto-assign on employee create.
- Knowledge, tools, and permissions are configured independently.
- Delegating work does not transfer permissions.
- Workflow definitions stay separate from executions.
- Events are append-only.

## Execution terminology

- **Execution** — one complete run (`EX-#####`)
- **Task** — work assigned to an employee (`TASK-###`)
- **Attempt** — one try at a task
- **Event** — immutable record under the execution
- **Delegation** — task with `delegate_to` / requesting employee linkage
- **Artifact** — produced file under the execution workspace
- **Checkpoint** — resumable state snapshot (`state.yaml`)

## Orchestrator tool contracts

Prefer these server tools in `orchestrator/bot/tools/`:

| Tool | Effect | Responsibility |
| --- | --- | --- |
| `list_employees` | read | Scan `org/employees/*/employee.yaml` |
| `create_employee` | write | Write employee dir; refuse unknown fields |
| `list_workflows` | read | Scan `org/workflows/*/workflow.yaml` |
| `start_execution` | write | Allocate execution + kv index |
| `list_executions` | read | From kv + `runtime/executions/` |
| `assign_task` | write | Create task; optional `delegate_to` |
| `list_tasks` | read | Filter by execution / employee / status |
| `record_event` | idempotent | Append-only event file |

Code owns schema validation and atomic writes. Model owns conversational
orchestration and replies.

## Workforce UI

- Local management UI: `orchestrator/ui/` on `http://127.0.0.1:3924`
- Open via Cursor `/agent` (`.cursor/commands/agent.md`) or `npm --prefix orchestrator run ui:open`
- API wraps the same `org/` + `runtime/` helpers as orchestrator tools

## When editing this platform

1. Read [reference-layout.md](reference-layout.md) before creating files.
2. Read [reference-overview.md](reference-overview.md) for product scope.
3. Keep tools thin; put shared FS/kv helpers in `orchestrator/bot/lib/`.
4. Do not add Postgres, Slack, or employee worker subagents unless asked.

## Additional resources

- [reference-overview.md](reference-overview.md) — product overview
- [reference-layout.md](reference-layout.md) — org/ and runtime/ schemas

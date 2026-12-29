# Catalog, team, and runtime file layout

`catalog/` is under this Agent SDK project. Team configuration lives outside
the checkout in mounted host storage: `TEAMS_TEAM_ROOT` (default
`~/.local/state/teams-app-config`; Docker `/team-config`). Shipped seed
templates live in `teams-app/team-seeds/` and are copied into the team root on
startup when missing. Runtime state lives in the state directory
(`~/.local/state/teams-app/team/` by default).

## Shared catalog (main repo)

Reusable definitions every team can reference. Teams do not copy these
on use; a team can override a catalog item by placing one with the same id
under `team/<id>/`.

```text
catalog/
  apps/
    <app-id>/
      app.yaml                # required version field, e.g. 1.0.0
      instructions.md
      plugin.ts             # registers chat, member tools, workflow steps, secrets
      host/                 # API client, chat, workflow, credentials
      tools/                # Agent SDK tools for this app
      ui/                   # routes.ts + index.js (+ optional styles.css)
      workflows/            # optional app-specific workflow templates
        <workflow-id>/
          workflow.yaml
      test/                 # package tests (`*.test.ts`)
  skills/
    <skill-id>/
      skill.yaml
      instructions.md
  workflows/
    <workflow-id>/
      workflow.yaml
      instructions.md          # optional
```

Installed member packages live in `catalog/members/<template-id>/`
and are copied into a team when creating a member with
`template: <template-id>`. If Marketplace is unavailable, already installed
catalog member packages stay available. Skills and workflows resolve by id:
team override first, then catalog. Catalog workflow templates come from
`catalog/workflows/` and from installed app packages
(`catalog/apps/<app-id>/workflows/`).

Installable templates live in repo-root `marketplace/`:
`apps/<app-id>/`, `members/<member-id>/`, and `workflows/<workflow-id>/`.
Teams browse those sets in Marketplace. Apps install into `catalog/apps/`.
Members install into `catalog/members/`. Workflows install into
`catalog/workflows/`. Installed packages can be disabled or deleted from
Marketplace. Member packages are not offered as zip downloads. The local
marketplace webservice is `GET /marketplace/v1`.

## Team tree

```text
<team config root>/          # TEAMS_TEAM_ROOT (default ~/.local/state/teams-app-config)
  <team-id>/
    team.yaml
    member/
      <member-id>/
        member.yaml
        instructions.md
        permissions.yaml
        assigned-apps/
          <app-id>.yaml
        assigned-skills/
          <skill-id>.yaml
    skills/                     # optional team overrides of catalog skills
    workflows/                  # team workflows, including starters copied from enabled apps
    workflow-starters.yaml      # dismissed app starter ids so deleted copies stay gone
    schedules.yaml              # schedule configuration (member, workflow, cadence, input, enabled)
    policies/                   # policy-as-code team configuration
      governance.yaml           # approval requirements for app writes
      retention.yaml            # per-team data retention days
      pii-redaction.yaml        # execution-trail PII redaction policy
```

The team blueprint is self-contained: export/import zips and team-scoped
backups include `policies/` along with the rest of the team directory. Legacy
encrypted runtime policy files under the state root are migrated automatically.

### team.yaml

```yaml
id: "1"
name: Demo Team
description: Seed team for the Teams app
settings:
  default_provider: cursor
  enabled_providers:
    - cursor
    - openai
    - anthropic
```

The directory name is the team id. `id` in the yaml should match it.

### member.yaml

```yaml
id: support-specialist
name: Support Specialist
description: Triages and resolves customer intake
# Default reply language: en, es, fr, … or a cross-language mix like es-en (Spanglish)
language: en
provider: cursor
model: auto
delegation:
  autonomous: true
skills:
  - zendesk-support
  - slack
```

### permissions.yaml

```yaml
members: []
knowledge: []
tools: []
workflows:
  - intake
```

### skill.yaml

```yaml
id: zendesk-support
name: Zendesk Support
description: Work inbound Zendesk Support tickets end-to-end
software:
  - Zendesk Support
  - Zendesk Guide
tools:
  - zendesk.tickets
  - zendesk.macros
procedures:
  - triage-new-ticket-queue
  - apply-priority-and-tags
```

### workflow.yaml

```yaml
id: intake
name: 'HubSpot: Ticket Intake'
description: Receive and triage an inbound request
members:
  - support-specialist
inputs:                        # optional: values a run must supply
  - key: ticket_id             # referenced as {{input.ticket_id}}
    label: HubSpot ticket ID
    required: true
    placeholder: "27460501123"
steps:
  - name: Fetch ticket
    type: hubspot.get_ticket
    config:
      ticket_id: "{{input.ticket_id}}"   # required field, filled
      # No steps[].id — order is identity; templates use {{steps.1…}}
```

**Control flow.** Any executable step may set `when` (soft skip unless truthy) and
`on_error` (`fail` default, `continue`, or `retry` with `retry_attempts` 0–10 and
`retry_delay_ms` 0–60000). Bounded loops wrap body steps between `workflow.foreach`
(`items` JSON array/template, `max_iterations` 1–100 default 25, optional `item_var`)
and `workflow.end_foreach`; inside use `{{item}}`, `{{loop.index}}`, `{{loop.first}}`,
`{{loop.last}}`, `{{loop.length}}`. No arbitrary scripting.

**Naming.** Workflow display names must follow `"<App>: <Action>"` using an app
display name — for example `HubSpot: Create Ticket` or `GitHub: Vulnerability Check`.
Catalog workflow ids stay kebab-case and are independent of the name (team-created
workflow ids are generated UUIDs). Quote names containing a colon in YAML.

**Requirements gate runs.** A workflow cannot run until:

1. every required field of every step has a non-blank value, and
2. every required run input is supplied — both the `inputs` entries marked
   `required` and any `{{input.<key>}}` a step references.

`POST /api/workflows/:id/run` returns `400` with a `blocked` array while
anything is missing, and no execution is allocated. Each step is also checked
on its own, so `Test this step` refuses a step with a blank required field.

### assigned skill stub (`assigned-skills/<skill-id>.yaml`)

Skill assignment is separate from feature permissions. A member can have
`zendesk-support` while only some of that skill's tools/procedures are enabled.

```yaml
skill_id: zendesk-support
permissions:
  tools:
    - zendesk.tickets
    - zendesk.macros
  procedures:
    - triage-new-ticket-queue
    - apply-priority-and-tags
```

## Runtime tree (per team, state directory)

```text
<state root>/team/
  <team-id>/
    secrets.json
    runtime.db
    schedules-state.json        # encrypted schedule run state (next/last run)
    member/
      <member-id>/
        workspace/              # generated files, clones, scratch
        chats/
          chat-<id>.json
        logs.ndjson
        github.json             # optional per-member app secret
        ftp.json                # optional per-member app secret
    executions/
      EX-00001/
        execution.yaml
        state.yaml
        events/
          000001-execution-started.yaml
        tasks/
          TASK-001/
            task.yaml
```

### execution.yaml

```yaml
id: EX-00001
workflow_id: intake
status: running
created_at: 2026-12-08T21:00:00.000Z
config_ref: catalog/workflows/intake/workflow.yaml
```

`config_ref` points at the definition the team actually used (catalog or
`team/<id>/workflows/...` override).

### state.yaml

```yaml
status: running
current_task: null
updated_at: 2026-12-08T21:00:00.000Z
```

### task.yaml

```yaml
id: TASK-001
execution_id: EX-00001
member_id: support-specialist
title: Triage inbound request
status: pending
delegate_to: null
requested_by: null
created_at: 2026-12-08T21:00:00.000Z
```

### event file

```yaml
id: 000001
type: execution-started
execution_id: EX-00001
at: 2026-12-08T21:00:00.000Z
payload: {}
```

## KV index keys (per team)

| Key | Value |
| --- | --- |
| `executions:index` | `{ ids: string[] }` |
| `execution:<id>` | summary object mirroring execution.yaml + status |
| `execution:<id>:tasks` | `{ ids: string[] }` |
| `counters:execution` | `{ next: number }` |
| `counters:task:<executionId>` | `{ next: number }` |
| `event:<executionId>:<eventId>` | marker for idempotent `record_event` |

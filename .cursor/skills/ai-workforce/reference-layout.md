# Org and runtime file layout

Roots live under the Agent SDK project: `orchestrator/org/` and
`orchestrator/runtime/`.

## Organization tree

```text
org/
  organization.yaml
  employees/
    <employee-id>/
      employee.yaml
      instructions.md
      permissions.yaml
      assigned-skills/
        <skill-id>.yaml
  skills/
    <skill-id>/
      skill.yaml
      instructions.md
  workflows/
    <workflow-id>/
      workflow.yaml
      instructions.md          # optional
      tasks/
        <task-key>.yaml
  knowledge/                  # optional in v1
  tools/                      # optional in v1
  policies/                   # optional in v1
```

### organization.yaml

```yaml
id: demo
name: Demo Organization
description: Seed org for the AI Workforce orchestrator
```

### employee.yaml

```yaml
id: support-specialist
name: Support Specialist
description: Triages and resolves customer intake
role: customer-support
model: auto
delegation:
  autonomous: true
skills:
  - triage
```

### permissions.yaml

```yaml
employees: []
knowledge: []
tools: []
workflows:
  - intake
```

### skill.yaml

```yaml
id: triage
name: Triage
description: Classify and prioritize inbound requests
```

### workflow.yaml

```yaml
id: intake
name: Intake
description: Receive and triage an inbound request
employees:
  - support-specialist
```

### workflow task file (`tasks/<task-key>.yaml`)

```yaml
key: triage-request
title: Triage inbound request
employee: support-specialist
skill: triage
```

### assigned skill stub (`assigned-skills/<skill-id>.yaml`)

```yaml
skill_id: triage
```

## Runtime tree

```text
runtime/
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
config_ref: org/workflows/intake/workflow.yaml
```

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
employee_id: support-specialist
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

## KV index keys (deployment-wide)

| Key | Value |
| --- | --- |
| `executions:index` | `{ ids: string[] }` |
| `execution:<id>` | summary object mirroring execution.yaml + status |
| `execution:<id>:tasks` | `{ ids: string[] }` |
| `counters:execution` | `{ next: number }` |
| `counters:task:<executionId>` | `{ next: number }` |
| `event:<executionId>:<eventId>` | marker for idempotent `record_event` |

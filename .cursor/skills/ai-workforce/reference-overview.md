# AI Workforce — Product Overview

## Vision

- AI-powered workforce platform: create, manage, and deploy AI employees.
- Employees have responsibilities, expertise, permissions, and access.
- Employees work independently and collaborate via delegation.
- Full visibility into activity, execution history, collaboration, and cost.
- Extensible: orgs create their own employees, skills, workflows, and capabilities.
- Scope is company-wide (support, ops, HR, finance, compliance, engineering).

## AI Employees

- Configurable identity, role, instructions, model, delegation policy.
- Assigned skills, knowledge sources, tools, permissions.
- Created manually or with AI assistance; skills not auto-assigned.
- Concurrent work; autonomous delegation when policy allows.
- Departments are not a core entity.

## Skills

- Reusable expertise packages separate from employees.
- May include instructions, docs, examples, conventions, optional tool requirements.
- No skill levels, XP, or proficiency progression.
- Custom skills without a required platform catalog.

## Knowledge, tools, permissions

- Knowledge managed independently; retrieve relevant slices, not entire bases.
- Tools (GitHub, Jira, Slack, email, DBs, APIs) granted per employee.
- Permissions enforced at execution time; not transferred on delegation.
- Auditable authorized and denied actions; human approval when required.

## Workflows

- Reusable definitions: sequential, parallel, conditional, dependencies.
- Human approvals, retries, failure recovery.
- Multiple employees per workflow; employees in multiple workflows.
- Definitions distinct from executions.

## Collaboration

- Recognize when another employee's expertise is needed.
- Trackable delegated tasks with context, artifacts, and completion criteria.
- Preserve requester / receiver / task relationships; track success, duration, cost.

## Execution engine

- Triggers: users, employees, workflows, schedules, external events.
- Concurrent isolated executions; checkpoints and resumability.
- Idempotency where possible; timeouts, retries, cancellation.

## Observability

- Active and historical executions; employee activity; event feed.
- Timelines, traces, interactions, usage, tokens, costs.
- Append-only events with IDs, timestamps, correlation IDs.

## External deployments (later)

- Same employee to website chat, internal assistants, Slack, etc.
- Deployment-specific permissions; workflows for complex processes.

## Architectural principles

- Filesystem + Git: authoritative organizational definitions.
- PostgreSQL (Phase 2): authoritative operational runtime state.
- v1 runtime: filesystem workspaces + `ctx.host.kv` indexes.
- Caches/indexes derived and rebuildable, never authoritative over definitions.
- Organizations independently cloneable and recoverable.

## Core product philosophy

Employees are workers. Skills define expertise. Knowledge provides information.
Tools provide capabilities. Permissions define authority. Workflows organize work.
Executions record work in progress and history. Git versions the organization.
PostgreSQL remembers its operations.

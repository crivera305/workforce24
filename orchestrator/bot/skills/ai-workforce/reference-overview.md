# AI Workforce — Product Overview

## Vision

- AI-powered workforce platform: create, manage, and deploy AI members.
- Members have responsibilities, expertise, permissions, and access.
- Members work independently and collaborate via delegation.
- Full visibility into activity, execution history, collaboration, and cost.
- Extensible: orgs create their own members, skills, workflows, and capabilities.
- Multi-org: each organization has its own members, settings, secrets, and
  runtime. Skills and workflows are shared from the main-repo catalog and can
  be overridden per org.
- Scope is company-wide (support, ops, HR, finance, compliance, engineering).

## AI Members

- Configurable identity, instructions, model provider, model, delegation policy.
- Member chat providers: Cursor SDK, standard OpenAI API, or Anthropic API.
- Team Settings configures enabled providers, defaults, base URLs, and API keys.
- Assigned skills, knowledge sources, tools, permissions.
- Created manually or with AI assistance; skills not auto-assigned.
- Concurrent work; autonomous delegation when policy allows.
- Departments are not a core entity.

## Skills

- Reusable expertise packages separate from members.
- Prefer software-specific skills (Zendesk, Intercom, Slack, Jira, etc.), not generic verbs.
- Include product names, tools, procedures, docs, examples, and conventions.
- Assignment does not grant every feature: each assigned skill has its own
  permissions allowlist for tools and procedures.
- No skill levels, XP, or proficiency progression.
- Custom skills without a required platform catalog.

## Knowledge, tools, permissions

- Knowledge managed independently; retrieve relevant slices, not entire bases.
- Tools (GitHub, Jira, Slack, email, DBs, APIs) granted per member.
- Permissions enforced at execution time; not transferred on delegation.
- Auditable authorized and denied actions; human approval when required.

## Workflows

- Reusable definitions: sequential, parallel, conditional, dependencies.
- Human approvals, retries, failure recovery.
- Multiple members per workflow; members in multiple workflows.
- Definitions distinct from executions.

## Collaboration

- Recognize when another member's expertise is needed.
- Trackable delegated tasks with context, artifacts, and completion criteria.
- Preserve requester / receiver / task relationships; track success, duration, cost.

## Execution engine

- Triggers: users, members, workflows, schedules, external events.
- Concurrent isolated executions; checkpoints and resumability.
- Idempotency where possible; timeouts, retries, cancellation.

## Observability

- Active and historical executions; member activity; event feed.
- Timelines, traces, interactions, usage, tokens, costs.
- Append-only events with IDs, timestamps, correlation IDs.

## External deployments (later)

- Same member to website chat, internal assistants, Slack, etc.
- Deployment-specific permissions; workflows for complex processes.

## Architectural principles

- Filesystem + Git: authoritative organizational definitions.
- PostgreSQL (Phase 2): authoritative operational runtime state.
- v1 runtime: filesystem workspaces + `ctx.host.kv` indexes.
- Caches/indexes derived and rebuildable, never authoritative over definitions.
- Organizations independently cloneable and recoverable.

## Core product philosophy

Members are workers. Skills define expertise. Knowledge provides information.
Tools provide capabilities. Permissions define authority. Workflows organize work.
Executions record work in progress and history. Git versions the team.
PostgreSQL remembers its operations.

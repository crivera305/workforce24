# Data Map / Record of Processing

This data map inventories customer and personal data stores, their purpose,
classification, protection, retention, and ownership. Review at least annually
and when systems, data flows, or subprocessors change.

## Data subjects

- **Customer portal users** — account holders and team administrators/members.
- **Customer members (AI agent profiles)** — configured agent identities and
  their workspaces/chats (may include personal data of end users/customers).
- **Data subjects referenced in customer content** — individuals appearing in
  chats, logs, knowledge documents, memories, or workflow data.

## Data stores and flows

| Data category | Examples | Store / location | Purpose | Classification | Protection | Retention / disposal | Owner |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Portal accounts | username, name, email, password hash, MFA secrets/codes, role | `<state root>/auth/users.json` (encrypted) | Authenticate and authorize portal users | Confidential — Customer | scrypt password hashes; encrypted envelope; 0600/0700 | Account lifetime + deletion on offboarding/request | Engineering Lead |
| Portal sessions | session IDs/metadata | `<state root>/auth/sessions.json` (encrypted) | Session management | Confidential — Customer | encrypted envelope; server-side TTL/idle timeout | 12h TTL / 30m idle / revoked | Engineering Lead |
| Credentials/secrets | team secrets, app credentials, webhook secrets | `<state root>/team/<id>/secrets.json` and app credential files (encrypted) | Integrations and webhook auth | Confidential — Customer | AES-256-GCM, fail-closed, 0600 | Until rotated/deleted | Security Owner |
| Customer data encryption/derived key | master key in env/key file | `TEAMS_SECRETS_KEY` / `TEAMS_SECRETS_KEY_FILE` | Encrypt/decrypt secrets and customer data at rest | Confidential — Internal | env/secret manager, outside state root; backed up separately | Rotated on schedule/incident | Security Owner |
| Member chat transcripts | messages, titles, attachments | `<state root>/team/<id>/member/<member>/chats/*.json` (encrypted); workspace attachments (host-disk encryption) | Provide agent chat | Confidential — Customer | AES-256-GCM envelopes; workspace within sandbox | Chats default 90 days (configurable); DSAR erasure | Engineering Lead |
| Harness session files | `chats/*.pi.jsonl` | member runtime dir | Agent session state | Confidential — Customer | Host/EBS full-disk encryption (documented boundary) | Deleted with runtime dir/DSAR/member removal | Engineering Lead |
| AI turns / analytics | token/cost usage, titles | `runtime.db` (`ai_turns`, `chat_summaries`, `usage_*`) | Billing/analytics/usage reporting | Confidential — Customer | Field envelopes; retention purge | Usage analytics default 180 days; AI turns erased on DSAR | Engineering Lead |
| Workflow executions | execution/event/task records and payloads | `runtime.db` + `executions/**/*.yaml` | Execute and audit workflows | Confidential — Customer | Field/file envelopes | Default 90 days; DSAR erasure | Engineering Lead |
| Member activity logs | action/source/message/details | `logs.ndjson` (per-line field envelopes) | Member troubleshooting/activity history | Confidential — Customer | Encrypted per line, 0600 | Default 30 days; DSAR erasure | Operations Lead |
| Memories | team/member knowledge notes | `memory/*.json` (encrypted) | Agent long-term memory | Confidential — Customer | Encrypted envelope | Until deleted/erased | Engineering Lead |
| Knowledge base | uploaded docs, extracted text, manifests | `knowledge/**` (encrypted) | Agent retrieval/RAG | Confidential — Customer | Encrypted file envelope; manifest checksums | Until deleted/erased | Engineering Lead |
| Builder sessions | builder agent state | `builder-sessions/*.json` (encrypted) | Workflow/builder assistant | Confidential — Customer | Encrypted envelope | Default 30 days | Engineering Lead |
| Schedules | schedule configuration | `<team config root>/<id>/schedules.yaml` (`TEAMS_TEAM_ROOT` mounted storage; Docker `/team-config`) | Scheduled automation setup | Confidential — Internal | Host access controls; no embedded literal secrets | Until deleted / backup retention | Engineering Lead |
| Schedule runtime state | next/last run execution state | `<state root>/team/<id>/schedules-state.json` (encrypted) | Scheduled automation runtime | Confidential — Customer | Encrypted envelope | Deleted on member DSAR/removal | Engineering Lead |
| Runtime KV | app/agent state | `runtime.db` (`kv`) | Application state | Confidential — Customer | Field envelope | DSAR/member deletion | Engineering Lead |
| Workspace files | agent-created scratchpads, uploads | `member/<member>/workspace/` | Agent file work | Confidential — Customer | Host/EBS full-disk encryption; sandboxed path confinement | Deleted on DSAR/member removal | Engineering Lead |
| Privacy audit log | DSAR, retention, migration, backup, key-rotation operations | `<state root>/data-protection/audit.ndjson` (encrypted) | Prove privacy/security operations | Confidential — Internal | Field envelopes, append-only, 0600 | Retained for audit/legal purposes | Privacy Owner |
| Centralized security event log | Auth, RBAC, webhook, backup, key-management, retention events with actor/IP/context | `<state root>/security/events.ndjson` (encrypted) | Detect, investigate, and evidence security events | Confidential — Internal / Customer (redacted) | Field envelopes, HMAC hash-chained, 0600; `TEAMS_SECURITY_ALERT_WEBHOOK` routing for high/critical | Default 180 days (`TEAMS_SECURITY_EVENT_RETENTION_DAYS`); pruning re-chains | Security Owner |
| Backups | encrypted archive of state root + SQLite snapshots + config snapshot | Backup store/offsite | Disaster recovery | Confidential — Customer | AES-256-GCM archive; restricted access; archive `0600` | Retention count/days per BC/DR policy | Operations Lead |
| Application/security logs | structured request/error/security events | stdout/stderr + log platform | Operate and secure service | Confidential — Internal / Customer (redacted) | Secret redaction; access-controlled platform | Platform retention (≥ 90 days recommended) | Operations Lead |
| Team configuration | team/member/workflow YAML, schedules, permissions | `TEAMS_TEAM_ROOT` mounted storage (default `~/.local/state/teams-app-config`; Docker `/team-config`) | Product configuration | Confidential — Internal | Host/mount access controls; no embedded literal secrets | Until deleted / backup retention | Engineering Lead |
| Team policy-as-code | governance, retention, and PII redaction policies | `<team config root>/<id>/policies/{governance,retention,pii-redaction}.yaml` (`TEAMS_TEAM_ROOT` mounted storage) | Policy configuration | Confidential — Internal | Host/mount access controls; no embedded literal secrets | Until deleted / backup retention | Engineering Lead |

## External data flows / subprocessors

- **AI model providers** configured per team receive member prompts, tool
  context, and relevant workspace data for model calls. Subprocessors and
  terms are tracked in [`subprocessor-register.md`](subprocessor-register.md).
- **App integrations** enabled by customers (Slack, HubSpot, GitHub, ElevenLabs,
  Twilio, FTP, etc.) receive data only for customer-configured actions.
- **Observability** exports metrics/traces/error events (redacted) to the
  configured platform.
- **Backups** are written to the configured backup path and should be replicated
  offsite with encryption and restricted access.

## Data-subject rights

- Member data export/erasure: `/api/team/<id>/data-protection/dsar/export` and
  `/dsar/erase` (see [`teams-app/docs/data-protection.md`](../teams-app/docs/data-protection.md)).
- Portal account data: account update/delete via `/api/auth/users`.
- Register requests in [`dsar-register.md`](dsar-register.md).

## Review log

| Date | Reviewer | Changes |
| --- | --- | --- |
| 2026-12-24 | Security Owner | Initial data map created from repository architecture |
| 2026-12-24 | Security Owner | Added centralized encrypted hash-chained security event log and key-rotation audit coverage |

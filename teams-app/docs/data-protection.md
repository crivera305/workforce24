# Data protection: encryption at rest, retention, and DSAR

This guide covers the customer-data confidentiality and privacy controls
(SOC 2 Confidentiality C1 and Privacy P1–P8):

- application-level encryption at rest for app-managed customer data
- in-place migration of legacy plaintext state
- per-team retention policy with automated purge
- per-team PII redaction for the execution trail
- member data-subject export and erasure (DSAR)
- an encrypted append-only audit trail for privacy operations

## Encryption at rest

All app-managed customer data is written as AES-256-GCM envelopes using a
domain-separated data key derived with HMAC-SHA256 from the master key
(`TEAMS_SECRETS_KEY` / `TEAMS_SECRETS_KEY_FILE`). This is the same key material
used for credentials (`bot/lib/secrets-store.ts`) with a different derivation
context (`teams-app:data-at-rest:v1`) and AAD, so credential envelopes and data
envelopes can never be confused.

Two envelope formats exist (`bot/lib/data-crypto.ts`):

- **Binary file envelope** (`TMDATA01` magic + 12-byte IV + 16-byte GCM tag +
  ciphertext) for every encrypted state file.
- **Text field envelope** (`teams-data:v1:<key_id>:<base64>`) for SQLite text
  columns and NDJSON log lines.

Encrypted stores:

| Store | Location | Module |
| --- | --- | --- |
| KV values | `runtime.db` → `kv.value` | `bot/lib/runtime-db/kv.ts` |
| Execution events, task titles | `runtime.db` → `execution_events.payload_json`, `tasks.title` | `bot/lib/runtime-db/store.ts`, `maintenance.ts` |
| Chat summaries, AI turns | `runtime.db` → `chat_summaries.title`, `ai_turns.chat_title` | `bot/lib/runtime-db/chat-summaries.ts`, `ai-turns.ts` |
| Usage analytics | `runtime.db` → `usage_searches.query`, `usage_search_hits.target_name`, `usage_references.target_name` | `bot/lib/resource-usage.ts` |
| Chats | `chats/*.json` | `bot/lib/member-chat-store.ts` |
| Executions / events / tasks | `executions/**/*.yaml` | `bot/lib/yaml.ts`, `runtime.ts` |
| Member activity logs | `logs.ndjson` (per line) | `bot/lib/member-logs.ts` |
| Memories | `memory/*.json` | `bot/lib/memory.ts` |
| Knowledge-base files, text indexes, manifests | `knowledge/**` | `bot/lib/knowledge-base.ts` |
| Builder sessions | `builder-sessions/*.json` | `bot/lib/builder-agent.ts` |
| Schedule runtime state | `schedules-state.json` | `bot/lib/schedules.ts` |

Schedule configuration (timing, workflow/member references, input, enabled) is
shareable team config under `team/<teamId>/schedules.yaml` and is protected by
the config secret guard and host/checkout access controls. Only per-run
execution state (`next_run_at`, `last_run_at`, `last_execution_id`,
`last_status`) is encrypted runtime state. Legacy runtime `schedules.json` is
migrated into these two files on startup or first read.

Governance, retention, and PII redaction policies are also shareable team
configuration under `<team config root>/<teamId>/policies/{governance,retention,pii-redaction}.yaml`
(protected by the config secret guard and host/mount access controls). They
are `{ version: 1, policy: { ... } }` YAML documents and travel with the team
blueprint. Legacy encrypted JSON policy files under
`<state root>/data-protection/teams/<teamId>/` are migrated into these files on
startup or first read, then removed. The team config root is
`TEAMS_TEAM_ROOT` (default `~/.local/state/teams-app-config`; Docker
`/team-config`), always outside the release checkout.

Read helpers accept legacy plaintext so existing state keeps working. On UI
server startup, `encryptLegacyStateAtRest()` (`bot/lib/state-encryption.ts`)
migrates legacy plaintext files, log lines, and SQLite fields in place and is
idempotent. Legacy migration preserves file `mtime` so knowledge-manifest
freshness checks stay valid.

### Host disk encryption boundary

Two classes of files are intentionally left outside the application envelope
and rely on host/EBS volume encryption (FileVault/LUKS or encrypted block
storage):

- agent-created workspace scratchpads (`workspace/`)
- agent harness session files (`chats/*.pi.jsonl`)

Keep host disk encryption enabled for every deployment. The loss or rotation of
`TEAMS_SECRETS_KEY` makes all app-managed encrypted data unreadable; back the
key up separately from the state directory.

## Retention policy and purge

Retention is configured per team. Effective values are environment defaults
overlaid with the team's committed policy at
`team/<teamId>/policies/retention.yaml` (saved by a `team_admin`). Defaults can
be overridden with environment variables:

| Category | Default | Env var |
| --- | --- | --- |
| Chat transcripts + summaries | 90 days | `TEAMS_RETENTION_CHATS_DAYS` |
| Executions, events, tasks | 90 days | `TEAMS_RETENTION_EXECUTIONS_DAYS` |
| Member activity logs | 30 days | `TEAMS_RETENTION_LOGS_DAYS` |
| Builder sessions | 30 days | `TEAMS_RETENTION_BUILDER_SESSIONS_DAYS` |
| Knowledge/memory usage analytics | 180 days | `TEAMS_RETENTION_USAGE_DAYS` |

Set a category to `0` to keep it indefinitely. Duration must be a whole number
of days between 0 and 3650.

Memories, knowledge-base documents, and member workspaces are durable customer
assets; they are kept until an operator deletes them or a DSAR erasure runs.

The UI server runs `runRetentionPurge()` for every team on a schedule
(`TEAMS_RETENTION_INTERVAL_MS`, default one hour, minimum one minute). Purges
can also be previewed or run manually through the admin API. Dry runs report
the affected counts without deleting anything.

## PII redaction in the execution trail

PII redaction is configured per team and **disabled by default**. When enabled,
execution trail payloads are redacted **before they are persisted** to the
encrypted execution events (step outputs, logs, `execution-started` input,
webhook events, and runtime-DB event index) as well as approval display fields
(`title`, `message`, and `comment`). Internal encrypted state needed to resume
or retry a run (approval resume snapshots, the stored original run input in KV)
is left verbatim so approval resume and retry-from-failed-step keep working.

The policy lives at `<team config root>/<teamId>/policies/pii-redaction.yaml`
in the team blueprint (`TEAMS_TEAM_ROOT`, default
`~/.local/state/teams-app-config`). Legacy encrypted
`<state root>/data-protection/teams/<teamId>/pii-redaction.json` files are
migrated on startup or first read:

```yaml
version: 1
policy:
  enabled: true
  placeholder: "[REDACTED]"
  detectors:
    - email
    - phone
    - ssn
    - credit_card
  custom_patterns:
    - name: Account ID
      pattern: '\bACCT-\d{6}\b'
      flags: i
```

- `detectors` selects built-in detectors: `email`, `phone` (US-style numbers
  with separators), `ssn` (`###-##-####`), and `credit_card` (13–19 digits with
  optional spaces/dashes, Luhn-checked).
- `custom_patterns` adds up to 25 regular expressions (`name`, `pattern` up to
  200 chars, optional `flags` from `i`/`m`/`s`). Invalid regexes are rejected on
  save and skipped on load.
- `placeholder` is the replacement text (1–40 chars, single line; default
  `[REDACTED]`).
- Partial `PUT` updates merge over the stored policy.

Redaction applies to events recorded after the policy is saved; existing
historical events are not rewritten.

## DSAR workflow

Member data (`member_id`) is the customer-data subject unit. Portal user
accounts (name, username, email, MFA state) are managed separately through the
account-admin API (`/api/auth/users`).

### Export (Art. 15 / CCPA right to know)

`POST /api/team/<teamId>/data-protection/dsar/export` with body:

```json
{ "member_id": "support-agent" }
```

Returns a downloadable JSON document
(`teams-app/member-dsar-export`, version 1) containing the member profile
(without host filesystem paths), chats, logs, member memories, knowledge-base
documents and extracted text, owned/participating executions and events, tasks,
AI turns, and schedules.

### Erasure (Art. 17 / CCPA right to delete)

`POST /api/team/<teamId>/data-protection/dsar/erase` with body:

```json
{ "member_id": "support-agent", "confirm": "support-agent", "delete_config": true }
```

`confirm` must exactly match `member_id`. Erasure removes the member's runtime
directory (workspace, chats, logs, memories, knowledge, attachments), all
runtime SQLite rows attributable to the member (executions, events, tasks,
chats, AI turns, usage analytics), schedules, team memories authored by the
member, execution directories, and (unless `delete_config: false`) the member
configuration definition. Other members' data is untouched. The complete
erasure must happen within one request; no background leftovers are queued.

## Admin API

All endpoints are `team_admin`-only (members receive `403`) and team-scoped:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/team/<id>/data-protection/status` | Encryption metadata (algorithm, key fingerprint, store list), retention policy, last purge, recent audit |
| `GET` | `/api/team/<id>/data-protection/retention` | Current policy, env defaults, last purge summary |
| `PUT` | `/api/team/<id>/data-protection/retention` | Update policy fields; validates before writing |
| `POST` | `/api/team/<id>/data-protection/retention/run` | Run purge (`{ "dry_run": true }` to preview) |
| `GET` | `/api/team/<id>/data-protection/pii-redaction` | Current PII redaction policy and available built-in detectors |
| `PUT` | `/api/team/<id>/data-protection/pii-redaction` | Update policy fields; validates before writing and records a `pii.policy_updated` audit entry |
| `GET` | `/api/team/<id>/data-protection/audit?limit=50` | Team-scoped privacy audit entries |
| `POST` | `/api/team/<id>/data-protection/dsar/export` | Export member data |
| `POST` | `/api/team/<id>/data-protection/dsar/erase` | Erase member data |

## Privacy audit trail

DSAR exports/erases, retention policy changes, retention purges, PII redaction
policy changes, legacy encryption migrations, and backup/restore/drill
operations append entries to
`<state root>/data-protection/audit.ndjson`. Each line is an encrypted text
field envelope (`teams-data:v1:...`) with mode `0600` in a `0700` directory.
Entries record timestamp, action, actor (when initiated through the API),
team, subject, and operation details. Team audit queries only return entries
for that team plus deployment-wide entries.

## Tests

`test/data-protection.test.ts` covers envelope round trips and tamper
rejection, legacy migration idempotency and the workspace host-disk boundary,
per-team policy validation/persistence, dry-run and real retention purges,
member DSAR export/erasure with control-member isolation, RBAC denial for
members, and the authenticated UI endpoints.

`test/pii-redaction.test.ts` covers built-in and custom detector behavior,
policy validation/encryption, redaction of persisted execution events and
runtime-DB rows, preservation of internal retry/resume state (approval resume
still completes after redaction), and the admin API endpoints.

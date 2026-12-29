# Governance-by-default

Teams ships its governance controls on every install — encryption at rest,
portal accounts with TOTP MFA and passkeys, team RBAC, per-member app/tool
allowlists, data retention, PII redaction, append-only audit trails, and
policy-as-code for app writes. Nothing is gated behind an enterprise tier.

> **Honest status:** these are controls, not certifications. Workforce24 Teams
> maintains a SOC 2 control program and HIPAA readiness program (see the Super
> Admin compliance pages) but is **not** SOC 2 certified or HIPAA certified.
> The evidence report states this explicitly and is not an attestation.

## Policy-as-code: approval before app writes

Per-team policy is versionable team configuration stored at
`team/<teamId>/policies/governance.yaml` (`TEAMS_TEAM_ROOT` overrides the
`team/` root), so it travels with the team blueprint (export/import, clone,
Git):

```yaml
version: 1
policy:
  require_approval_for_app_writes: true
  approval_apps:
    - hubspot
    - slack
    - http
```

Legacy encrypted policy files at
`<state root>/data-protection/teams/<teamId>/governance-policy.json` are
migrated into the YAML file on startup or first read, then removed.

- `require_approval_for_app_writes` — when `true`, workflow runs are refused
  unless every gated write step is preceded by an **unconditional**
  `approval.request` step (`when`-conditional approvals do not satisfy policy,
  and approvals after the write do not count).
- `approval_apps` — restrict the rule to specific app ids. An empty list or
  `["*"]` covers every app. Use `"http"` for `http.request` steps with
  non-`GET`/`HEAD`/`OPTIONS` (or templated) methods.

Write steps are classified from `<app>.<verb>_...` workflow step types using
write verbs (`create`, `update`, `delete`, `send`, `upload`, `comment`,
`commit`, `push`, `make`, `outbound`, `add`, `set`, ...). Read steps
(`get_`, `list_`, `search_`, `download_`) are not gated. For
`workflow.foreach`, gated writes inside the loop require an approval step
before the loop opener because approvals inside loops are unsupported.

Enforcement happens before any step executes:

- `runWorkflowSteps` returns `ok: false` with structured `blocked` issues and a
  failed step result; manual runs through `POST /api/workflows/<id>/run` return
  `409 { code: "governance_approval_required", error, blocked }` before an
  execution is created. Scheduler, webhook, retry, and approval-resume paths all
  pass through the same check.
- `POST /api/workflows/<id>/steps/<stepId>/test` refuses to execute a gated
  write step directly unless an approval gate appears earlier in the workflow.

## Configuration audit log

Team configuration changes append encrypted lines to
`<state root>/data-protection/teams/<teamId>/config-audit.ndjson` (one
`teams-data:v1:...` envelope per line, mode `0600`, directory `0700`). Each
entry records timestamp, action, entity, actor, changed fields, and sanitized
before/after snapshots.

Recorded actions include:

- `workflow.created`, `workflow.updated`, `workflow.deleted`,
  `workflow.duplicated`
- `member.created`, `member.updated`, `member.deleted`, `member.duplicated`,
  `member.permissions_updated`, `member.app_*`, `member.skill_*`
- `team_user.created`, `team_user.updated`, `team_user.removed`
- `team.settings_updated`, `team.secrets_updated` (key names only — values are
  never recorded), `team.webhook_secret_*`
- `governance.policy_updated`, `retention.policy_updated`,
  `pii.policy_updated`

## One-click evidence report

`GET /api/team/<teamId>/governance/report` returns a downloadable JSON
evidence report (`content-disposition: attachment; filename="governance-evidence-<team>-<date>.json"`)
built from live workspace state:

- `access_control` — RBAC policy flag, team users, portal accounts with role,
  MFA, and passkey counts, and whether admin MFA is required
- `encryption` — state encryption algorithm, key fingerprint, encrypted stores,
  and the host-disk boundary
- `secrets` — configured secret **key names** only (`values_included: false`)
- `data_protection` — retention policy, last purge, and PII redaction policy
- `policy_as_code` — current governance policy
- `workflows` — total workflows, approval-gated count, write-step counts, and
  per-workflow summaries
- `approvals` — pending approval count
- `audit_trail` — config audit count and recent changes, data-protection audit
  count, security-event hash-chain verification, and alert routing status
- `disclaimer` / `certifications` — explicit "not certified" statement

## Admin API

All endpoints are `team_admin`-only (members receive `403`) and team-scoped:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/team/<id>/governance` | Current policy, recent configuration changes, total count |
| `GET` | `/api/team/<id>/governance/policy` | Current policy-as-code |
| `PUT` | `/api/team/<id>/governance/policy` | Validate and save policy; records governance, data-protection audit, and security events |
| `GET` | `/api/team/<id>/governance/config-audit?limit=50` | Encrypted configuration audit trail, newest first |
| `GET` | `/api/team/<id>/governance/report` | Downloadable governance evidence report |

### UI

Team settings → **Governance** (`/team/<id>/settings` → Governance tab) lets
team admins toggle "Require an approval step before app writes in workflows",
set approval-gated apps, download the evidence report, and review recent
configuration changes.

## Tests

`test/governance.test.ts` covers policy validation/encryption, write-step
classification, approval-gate enforcement including conditional approvals and
loops, runtime blocking and approved-run resume against a local HTTP server,
direct step-test blocking, RBAC denial, configuration audit actions and secret
redaction, and the evidence report contents/headers.

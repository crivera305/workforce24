# Security Operations Guide

Operator guide for the security controls implemented in the Teams control
plane. Compliance policies, runbooks, and evidence templates live in
[`../../compliance/`](../../compliance/README.md).

## 1. Authentication and access control

- Portal accounts use scrypt password hashes, server-side sessions with absolute
  TTL (default 12h) and sliding idle timeout (default 30m), immediate revocation
  on logout/password change/MFA reset/disable/delete, optional TOTP MFA, and
  WebAuthn passkeys (Face ID / Touch ID / Windows Hello / security keys).
- Passkeys are phishing-resistant MFA: the private key never leaves the
  authenticator, only the public key is stored in the encrypted account store,
  and user verification is required on every assertion. Users can enroll or
  remove passkeys in **Users & permissions → Your sign-in & passkeys** or via
  `GET /api/auth/passkeys`, `POST /api/auth/passkeys/options`,
  `POST /api/auth/passkeys/verify`, and `DELETE /api/auth/passkeys/:id`
  (password confirmation required; admin `mfa/reset` also removes passkeys).
- Login flows: "Sign in with a passkey" on `/login` uses discoverable
  credentials (username-less); after a correct password, accounts with a
  registered passkey (and no TOTP) must complete a passkey assertion, and
  accounts with both can use TOTP or a passkey. Challenges are single-use and
  expire after 5 minutes. Relying-party defaults derive from the request host;
  pin `TEAMS_WEBAUTHN_RP_ID`, `TEAMS_WEBAUTHN_ORIGIN` (comma-separated), and
  `TEAMS_WEBAUTHN_RP_NAME` for production. WebAuthn requires HTTPS (or
  localhost).
- RBAC is deny-by-default: `team_admin` has full workspace administration;
  `member` has read access plus an explicit allow-list of runtime actions.
- **SOC 2 governance actions are managed from the UI.** On the Super Admin SOC 2
  readiness page (`/admin/compliance/soc2`), the **What still needs to be done** items are
  actionable without editing repository files: record per-policy management
  sign-off (approver, date, signed-record link), assign owners to security
  roles, record risk-register acceptance, review subprocessor due diligence,
  work through and publish the privacy notice checklist, record operational
  task evidence, and run a restore drill against the latest encrypted backup.
  Records are stored encrypted at rest in `<state root>/compliance-records.json`
  (mode 0600) and override the repository baseline in the readiness view. The
  codebase files under `compliance/` remain the versioned baseline/policy text.
  API: `GET /api/soc2`, `PATCH /api/soc2/records`, `POST /api/soc2/backups/drill`
  (Super Admin only).
- Admin MFA enforcement can be toggled under **Compliance settings** on the
  Super Admin SOC 2 readiness page (`/admin/compliance/soc2`), or set
  `TEAMS_REQUIRE_MFA_FOR_ADMINS=1` as the environment default; to reject admin
  password logins without MFA after admins enroll TOTP or a passkey (or use
  OIDC SSO). UI-saved settings are stored encrypted at rest in
  `<state root>/platform-settings.json`, override the env defaults, and apply
  without a restart.
  Break-glass: `TEAMS_MFA_ENROLLMENT_BREAK_GLASS=1` allows one enrollment login
  and logs `auth.mfa_enrollment_break_glass_used` as a high-severity event;
  remove it immediately after enrollment.
- OIDC SSO is configured with the `TEAMS_OIDC_*` variables (see `.env.example`).
  SCIM provisioning is not implemented; joiner/mover/leaver lifecycle is managed
  through the admin API plus the offboarding checklist and access review.
- Generate a quarterly review packet:

  ```bash
  npm run access:review -- --format markdown --output /tmp/access-review.md
  npm run access:review -- --format json
  ```

  The report lists accounts, roles, MFA status, disabled state, last login, and
  active sessions with automated checks (including admins without MFA). Record
  the completed review under **What still needs to be done → Run quarterly
  access reviews** on the Super Admin SOC 2 page (`/admin/compliance/soc2`), or keep the
  baseline narrative log in `compliance/evidence/access-review-log.md` updated.

## 2. Centralized security events and alerting

Security-relevant structured logs (`auth.*`, `rbac.*`, `webhook.*`, `backup.*`,
`security.*`, privacy actions) are mirrored by a logger observer into an
encrypted, HMAC hash-chained log at `<state root>/security/events.ndjson`:

- File/directory permissions are `0600`/`0700`; each line is a
  `teams-data:v1` envelope containing the JSON event.
- Each event includes `seq`, `prev_hash`, and a keyed HMAC `hash`. Verification
  detects modification, reordering, truncation, or insertion.
- Retention defaults to 180 days (`TEAMS_SECURITY_EVENT_RETENTION_DAYS`);
  pruning re-chains the retained window and records an event.
- High-severity events (`high`/`critical`) can be POSTed to a webhook
  (Slack-compatible `text` plus structured fields). Configure the webhook URL
  and minimum severity under **Compliance settings** on the Super Admin SOC 2
  page (`PATCH /api/soc2/settings`), or use `TEAMS_SECURITY_ALERT_WEBHOOK` and
  `TEAMS_SECURITY_ALERT_MIN_SEVERITY` as defaults; saved UI values apply
  immediately without a restart.
- Inspect or verify via the admin-only API:

  ```bash
  GET /api/team/<teamId>/data-protection/security/events?limit=100&severity=high
  GET /api/team/<teamId>/data-protection/security/verify
  POST /api/team/<teamId>/data-protection/security/retention/run
  ```

  Responses include `verification` (`ok`, `count`, `errors`, `last_hash`),
  `alert_routing` status, and `retention_days`. The data-protection status
  endpoint also includes a `security_events` summary.

Example event sources and severities:

| Event | Default severity | Meaning |
| --- | --- | --- |
| `auth.login_failed`, `auth.mfa_failed`, `auth.forbidden` | medium | Failed auth / RBAC denial |
| `auth.mfa_required` | medium | Admin password login blocked until MFA enrolled |
| `auth.mfa_enrollment_break_glass_used`, `auth.bootstrap_reset` | high | Break-glass/privileged auth action |
| `webhook.auth_failed`, `webhook.rejected` | high | Rejected/unauthorized webhook |
| `backup.failed` | high | Scheduled backup failed |
| `security.tamper_detected` | critical | Event-log chain tampering/corruption |
| `security.retention_pruned`, `security.alert_delivery_failed` | info/medium | Maintenance/delivery failure |

Prometheus rules for availability, error rate, latency, backup failure/staleness,
security events, and alert delivery failures are in
[`../ops/alert-rules.yml`](../ops/alert-rules.yml); thresholds and processing
integrity definitions are in
[`../../compliance/slo-and-alerting.md`](../../compliance/slo-and-alerting.md).
Metrics exported at `/api/metrics` include `teams_backup_runs_total`,
`teams_backup_last_success_timestamp_seconds`, `teams_security_events_total`,
and `teams_security_alert_deliveries_total`.

## 3. Master key rotation

Stop the service, keep the old key configured, and generate a new 32-byte key:

```bash
npm run key:rotate -- --dry-run --new-key "<new base64/hex key>"
npm run key:rotate -- --new-key "<new base64/hex key>" --backup-dir /backups
```

Rotation re-encrypts every app-managed encrypted unit under the state root:
`TMDATA01` files, secrets JSON envelopes, encrypted NDJSON/audit lines, and
encrypted SQLite TEXT columns. It takes a pre-rotation backup, validates before
writing, verifies all state decrypts with the new key, appends an
`encryption.key_rotated` audit entry, and takes a fresh post-rotation backup. It
is resumable/idempotent. Existing `.tmbak` archives still require the old key;
retain the old key until they expire, then destroy it. Full procedure:
[`../../compliance/runbooks/key-rotation.md`](../../compliance/runbooks/key-rotation.md).

## 4. Change and supply-chain gates

```bash
npm run verify        # tsc --noEmit + full test suite
npm run scan:secrets  # high-confidence tracked-file secret scan
npm run scan:deps     # npm audit (fails on high/critical)
npm run scan          # secret + dependency scans
```

The hosted CI workflow `.github/workflows/verify.yml` runs `npm ci`, secret
scan, dependency audit, and `npm run verify` on pushes/PRs. Dependabot is
configured weekly for npm and GitHub Actions. Enable branch protection to require
the `verify` job and an independent review before merge. Record releases in
`compliance/evidence/release-log.md`.

## 5. Monthly security log review

Use `compliance/templates/log-review.md` monthly to review the security event
store, alert deliveries, data-protection audit trail, backups, and metrics; store
findings and actions per the compliance evidence calendar.

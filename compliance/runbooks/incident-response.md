# Incident Response Runbook

Operational companion to the
[Incident Response Policy](../policies/incident-response-policy.md).

## 1. Contacts and channels

Maintain the current on-call roster, security contact, management escalation,
and legal/privacy counsel contact in the controlled contacts document. Every
contact must have a primary and alternate path (phone + chat/email). Keep a
copy accessible from outside production infrastructure.

- **Report an incident:** on-call/security channel (and direct message to the
  Security Owner for S1/S2). Do not post customer data or secrets in general
  channels.
- **War room:** dedicated incident channel or bridge, named with the incident ID.
- **Status updates:** at least every 60 minutes for S1, every 4 hours for S2.

## 2. First 15 minutes (any severity)

1. **Stop and preserve evidence.** Do not wipe logs, delete files, or rebuild
   the host before capturing evidence. If live evidence is at risk of loss,
   snapshot the disk/volume and copy relevant logs first.
2. **Open an incident record** in [`../incident-register.md`](../incident-register.md)
   and create a timeline from [`../templates/incident-timeline.md`](../templates/incident-timeline.md)
   with UTC timestamps.
3. **Assign severity** using the table below and name an Incident Commander.
4. **Notify** Management for S1/S2 (S1 within 1 hour). Engage the Privacy
   Owner if personal data may be involved.
5. **Initial triage questions:**
   - What systems/teams/data are affected?
   - Is customer data or a credential/key exposed?
   - Is the activity ongoing?
   - What is the attack vector (portal account, webhook, plugin, host, vendor,
     dependency)?
   - What is the blast radius across teams/tenants?

### Severity quick reference

| Severity | Examples | Response | Management | Escalation |
| --- | --- | --- | --- | --- |
| S1 Critical | Customer data exfiltration; master key exposed; active host compromise | Immediate | ≤ 1 hour | Incident Commander + Executive Sponsor |
| S2 High | Admin account takeover; exposed webhook secret; actively exploited vuln | ≤ 1 hour | ≤ 4 hours | Incident Commander |
| S3 Medium | Repeated auth failures; suspicious plugin; lost encrypted device | ≤ 4 business hours | As needed | Security Owner |
| S4 Low | Isolated phishing report; non-prod misconfig | ≤ 1 business day | No | Ticket owner |

## 3. Investigate and contain

### Portal/authentication compromise (S1/S2)

- Disable the affected portal user (`/api/auth/users/:id`) or force logout
  (`POST /api/auth/users/:id/revoke` / logout-all) and reset password/MFA.
- Review auth/RBAC logs, session records, and recent admin actions.
- Rotate affected secrets (`/api/team-settings/secrets`, webhook secret) and
  related app credentials.
- Preserve logs; export relevant audit/incident evidence.

### Master key or secrets exposure

- Treat as S1. Rotate `TEAMS_SECRETS_KEY` and all credentials; re-encrypt
  encrypted state and credentials under the new key (follow the secrets-store
  migration procedure — back up first).
- Rotate every team `WEBHOOK_SECRET`, provider signing secret, and app
  credential that may have been exposed.
- Review access logs for unauthorized reads/usage.

### Webhook abuse or authentication failure

- Rotate the team webhook secret/provider signing secret.
- Confirm fail-closed behavior: requests without valid auth must return 401.
- Review webhook request logs and downstream executions/app actions; pause
  affected workflows/members if needed.

### Host compromise or malicious plugin

- Isolate the host/container from the network while preserving a disk
  snapshot.
- Rebuild from a trusted image and restore data from a verified backup taken
  before compromise (see [DR runbook](dr-runbook.md)).
- Audit installed catalog/marketplace plugins and workflow definitions.
- Rotate all credentials present on the host.

### Data exposure / lost device / third-party breach

- Identify data categories, record counts, and affected teams/data subjects.
- For lost devices, confirm full-disk encryption and remote wipe; revoke
  sessions/tokens.
- For a subprocessor incident, obtain their incident report and timeline,
  assess impact on our data, and follow breach notification.

### Denial of service / availability

- Identify bottleneck or abusive traffic; apply rate limits/blocking;
  scale/restart; preserve logs.
- Confirm data integrity after recovery.

## 4. Eradicate and recover

- Patch or remove the root cause; verify with tests/scans.
- Rotate any credential that could have been exposed (assume compromise).
- Restore lost or corrupted state from the latest verified encrypted backup and
  verify SQLite integrity and customer data samples.
- Confirm `/api/health`, logs, and metrics are normal; monitor for recurrence.

## 5. Breach notification decision matrix

The Privacy Owner + Incident Commander + legal counsel complete this within
24 hours of confirming a personal data incident.

| Question | If yes |
| --- | --- |
| Is personal data (customer member data, portal accounts, logs with personal data) affected? | Assess risk to individuals; engage Privacy Owner/legal |
| Risk to rights and freedoms likely (GDPR) or statutory thresholds met (US state law)? | Supervisory authority within 72 hours of awareness where required; affected individuals without undue delay if high risk |
| Contractual customer notification required? | Notify affected customers within contract SLA (default target ≤ 72 hours of confirmation, sooner if contracted) |
| Regulator/other authority notification required? | Notify via required portal/channel and retain confirmation |
| Law enforcement needed? | Preserve evidence; report per legal counsel advice |

Use [`../templates/breach-notification-customer.md`](../templates/breach-notification-customer.md)
for customer notices. Record every decision (including "no notification
required" with rationale) in the incident record.

### Notification timelines

- **GDPR:** supervisory authority within **72 hours** of becoming aware
  (Art. 33); data subjects without undue delay if high risk (Art. 34).
- **CCPA/CPRA and US state laws:** notify affected residents/regulators as
  required by applicable state law.
- **Customer contracts:** default target within **72 hours** of confirmation
  unless the contract requires faster.

## 6. Post-incident review

Within **5 business days** of resolution, complete
[`../templates/post-incident-review.md`](../templates/post-incident-review.md):

- Timeline, root cause, impact (data, customers, duration), detection and
  response effectiveness.
- Corrective actions with owners, due dates, and tracking (risk register /
  tickets).
- Policy, runbook, control, or test updates needed.

Share lessons with the team (blameless) and update the
[`../evidence-calendar.md`](../evidence-calendar.md) / risk register as needed.

## 7. Evidence checklist

- [ ] Incident record (register + timeline)
- [ ] Severity and Incident Commander assignment
- [ ] Logs, metrics, Sentry events, relevant execution records
- [ ] Session/user admin/secret rotation records
- [ ] Backup/restore or snapshot records
- [ ] Notification decisions and copies of notices
- [ ] Post-incident review and tracked actions

# Monthly Security Log and Alert Review Record

Complete at least monthly by the Security Owner (or delegate). Review
authentication/RBAC/webhook/backup/security events, alerts, and data-protection
audit activity.

- **Review period:** ____________________
- **Reviewer:** ____________________
- **Date completed:** ____________________
- **Evidence sources:**
  - Central security event store: `GET /api/team/<id>/data-protection/security/events`
    (includes chain verification, alert status, retention days)
  - Application logs / Sentry / OTLP dashboards
  - Alertmanager notifications/acknowledgements
  - `GET /api/team/<id>/data-protection/audit` and audit file
  - Access review / incident register / DSAR register
  - Metrics: `/api/metrics` (auth/RBAC/5xx/backup/security event counters)

## Summary checklist

- [ ] Security event chain verification returned `ok: true` (no tampering/corruption).
- [ ] High/critical events triaged; alert deliveries succeeded or failures investigated.
- [ ] Failed-login / MFA / RBAC denial spikes reviewed for brute force/abuse.
- [ ] Webhook authentication failures/unconfigured warnings reviewed and resolved.
- [ ] Backup created/verified/drill events reviewed; no stale or failed backups unexplained.
- [ ] Data-protection audit events (DSAR, retention, encryption, key rotation) reviewed.
- [ ] Open incidents/actions from prior review tracked to closure.
- [ ] Capacity/error-budget trends reviewed against [SLOs](../slo-and-alerting.md).

## Findings and metrics

| Metric / signal | Value / trend | Threshold breached? | Assessment |
| --- | --- | --- | --- |
| High/critical security events | | | |
| Failed login / MFA failures | | | |
| RBAC denials | | | |
| Webhook rejections | | | |
| Backup status / last success | | | |
| 5xx rate / p95 latency | | | |
| DSAR SLA status | | | |

## Actions and follow-ups

| # | Finding | Severity | Owner | Due date | Ticket / incident |
| --- | --- | --- | --- | --- | --- |
| 1 | | | | | |

**Reviewer sign-off:** ____________________ **Date:** __________

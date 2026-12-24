# Service Level Objectives, Processing-Integrity Thresholds, and Alerting

This document defines measurable availability, performance, and
processing-integrity thresholds for the Teams control plane (A1, PI1), how they
are monitored, and how alerts are routed and reviewed. It complements the
[Monitoring & Logging Policy](policies/monitoring-logging-policy.md) and
[Business Continuity & DR Policy](policies/business-continuity-dr-policy.md).

**Owner:** Security Owner / Engineering Lead · **Approver:** Management ·
**Effective:** 2026-12-24 · **Review cadence:** quarterly thresholds, annual
policy review.

## 1. Availability SLOs

| SLI | Definition | Target (hosted) | Measurement | Alert |
| --- | --- | --- | --- | --- |
| Portal/API availability | Successful non-5xx responses + health probe availability, monthly | 99.5% (allow ~3h 39m downtime/month) | Prometheus `up{job="teams-ui"}` + `teams_http_requests_total`; external synthetic `/api/health` probe recommended | `TeamsUiDown` (>2m), `TeamsHigh5xxRate` (>2% 5xx for 5m) |
| API latency | p95 duration across HTTP routes | < 1.5s (excluding long-running streaming/SSE routes) | `teams_http_request_duration_seconds` histogram | `TeamsApiLatencyP95High` (>1.5s for 10m) |
| Process stability | Crash/restart count per 15 minutes | ≤ 1 unplanned restart | `teams_process_start_time_seconds` | `TeamsProcessRestartLoop` (>2 restarts/15m) |
| Recovery objectives | RPO ≤ 24h (or configured backup interval); RTO ≤ 4h | 100% of scheduled backups verified | Backup scheduler + monthly `backup:verify` / `backup:drill` evidence | `TeamsBackupFailed`, `TeamsBackupStale` (>26h since success) |

**Self-hosted deployments:** operators must scrape
`http://<host>:<port>/api/metrics` (bearer token via
`TEAMS_METRICS_BEARER_TOKEN` when configured) and load
[`teams-app/ops/alert-rules.yml`](../teams-app/ops/alert-rules.yml) into their
Prometheus/Alertmanager. The target SLO may be adjusted contractually, but the
thresholds and routing below are the baseline.

## 2. Processing-Integrity Thresholds (PI1)

| Check | Threshold / pass condition | Frequency | Evidence |
| --- | --- | --- | --- |
| Workflow execution failure rate | Failed terminal executions < 10% of terminal executions over 15 minutes | Continuous metric; reviewed monthly | `TeamsExecutionFailureRateHigh`; execution records |
| Backup archive integrity | 100% of manifest entries decrypt and match SHA-256; SQLite `PRAGMA integrity_check` = `ok` | Every backup creation + monthly drill | `npm run backup:verify`, `npm run backup:drill`; [restore test log](evidence/restore-test-log.md) |
| SQLite runtime database integrity | Integrity check passes on restore and on DR drills | Monthly/quarterly | Restore drill output |
| Retention purge execution | Hourly purge completes without team errors; overdue counts alerted via logs | Hourly | `/api/data-protection/status`; audit trail |
| Privacy DSAR response | Acknowledge ≤ 5 business days; complete ≤ 30 days | Per request | [DSAR register](dsar-register.md) |
| Security event log chain | Chain verification returns `ok: true`; tamper/corruption is an incident | Daily/at review, on alert | `GET /api/team/<id>/data-protection/security/events`; verification summary |
| Input/output validation | API schemas reject invalid payloads (4xx); no silent data corruption | Per change (tests) | `npm run verify` |

## 3. Security Monitoring and Alert Routing

- **Central event store:** security-relevant structured logs (`auth.*`,
  `rbac.*`, `webhook.*`, `backup.*`, `security.*`, privacy actions) are mirrored
  by the logger bridge into the encrypted, HMAC hash-chained log at
  `<state root>/security/events.ndjson` (`bot/lib/security-events.ts`).
- **Tamper evidence:** every event carries sequence, previous hash, and keyed
  HMAC; verification detects modification, reordering, truncation, or
  corruption. Retention defaults to 180 days
  (`TEAMS_SECURITY_EVENT_RETENTION_DAYS`) and pruning re-chains retained events.
- **Alert routing:** set `TEAMS_SECURITY_ALERT_WEBHOOK` to an on-call/chat
  incident channel and `TEAMS_SECURITY_ALERT_MIN_SEVERITY` (default `high`).
  Events at/above the threshold are POSTed as JSON (`text` plus structured
  fields). Recorded events are counted by `teams_security_events_total{severity}`;
  delivery failures are logged to stderr and counted by
  `teams_security_alert_deliveries_total{status="failed"}`.
- **Metric alerting:** [`teams-app/ops/alert-rules.yml`](../teams-app/ops/alert-rules.yml)
  defines Prometheus rules for availability, error rate, latency, restarts,
  workflow failures, backup failure/staleness, high-severity security events,
  and alert delivery failures.
- **Escalation:** alerts page the on-call operator/Incident Commander and are
  triaged under the [incident-response runbook](runbooks/incident-response.md).
  Security events are reviewed at least monthly using
  [`templates/log-review.md`](templates/log-review.md).

## 4. Error Budget and Response

- When monthly availability error budget is exhausted, prioritize reliability
  fixes and defer non-critical changes; record the decision in the risk register
  or exceptions register.
- Threshold breaches not caused by a customer-visible incident are reviewed at
  the next monthly log/metric review and tracked as corrective actions.
- Any suspected tampering with the security event chain, missing backups,
  detectable integrity failure, or alert-routing outage is handled as a security
  incident (S2 or higher unless scoped otherwise).

## 5. Evidence

Alert rule configuration is versioned in git; alert firings/acknowledgements,
monthly log review records, backup verify/drill output, and incident records
are retained per the [evidence calendar](evidence-calendar.md).

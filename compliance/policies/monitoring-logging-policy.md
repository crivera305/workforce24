---
title: Monitoring & Logging Policy
owner: Security Owner
approver: Management
version: 1.0
effective_date: 2026-12-24
last_reviewed: 2026-12-24
next_review: 2027-12-24
review_cadence: annual
---

# Monitoring & Logging Policy

## 1. Purpose

Define requirements for security and operational logging, monitoring,
alerting, log protection, and periodic review.

## 2. Scope

Production services, authentication and authorization events, administrative
actions, webhook requests, workflow executions, privacy operations, and
infrastructure.

## 3. Logging Requirements

- **Structured logs.** JSON logs to stdout/stderr include timestamp, level,
  service, message, request/trace/span IDs, team ID, and user ID.
- **Security events.** Login success/failure, MFA events, password changes,
  session revocation, user administration, RBAC denials, webhook authentication
  failures/configuration warnings, backup outcomes, and data-protection
  operations emit structured events. These are mirrored into the centralized
  encrypted, HMAC hash-chained security event log
  (`<state root>/security/events.ndjson`, 180-day default retention) with
  verification via `/api/team/<id>/data-protection/security/verify` and
  documented in `teams-app/docs/security-operations.md`.
- **Privacy audit trail.** DSAR export/erasure, retention changes/purges, and
  encryption migrations append to the encrypted append-only audit log at
  `<state root>/data-protection/audit.ndjson`.
- **Redaction.** Sensitive keys (authorization, cookies, passwords, tokens, API
  keys) are redacted; known secrets are scrubbed from error messages and
  stacks.
- **Time sync.** Hosts use NTP/chrony so timestamps are consistent.

## 4. Log Protection and Retention

- Logs are written to access-controlled destinations; privacy audit logs are
  encrypted at rest with mode `0600` and append-only.
- Application logs follow the retention schedule in the
  [Asset & Data Classification Policy](asset-data-classification-policy.md) and
  configured platform retention (minimum 90 days for security/audit logs unless
  a contractual requirement specifies longer).
- Log access is limited to authorized operators.

## 5. Monitoring and Alerting

- Health checks (`/api/health`), metrics (`/api/metrics`), structured errors,
  and tracing (OTLP/Sentry) are enabled in production.
- Alerts are configured for: service unavailability, elevated error rates,
  failed/stale backup jobs, high-severity security events, security alert
  delivery failures, and unusual webhook rejections. Thresholds and SLOs are
  defined in the [SLO and alerting standard](../slo-and-alerting.md) with
  Prometheus rules in `teams-app/ops/alert-rules.yml`.
- High-severity security events route to `TEAMS_SECURITY_ALERT_WEBHOOK`
  (on-call/chat channel) based on `TEAMS_SECURITY_ALERT_MIN_SEVERITY`.
- Alerts route to an on-call channel with acknowledged ownership; alert
  configuration is reviewed at least quarterly.

## 6. Review

- Security/audit logs, access events, and alert trends are reviewed at least
  monthly by the Security Owner; anomalies are investigated as incidents.
  Use [`../templates/log-review.md`](../templates/log-review.md) to record the
  review, and retain evidence per the
  [evidence calendar](../evidence-calendar.md).

---
title: Incident Response Policy
owner: Security Owner
approver: Management
version: 1.0
effective_date: 2026-12-24
last_reviewed: 2026-12-24
next_review: 2027-12-24
review_cadence: annual
---

# Incident Response Policy

## 1. Purpose

Establish how Workforce24 detects, triages, contains, eradicates, recovers from,
and learns from security incidents and personal data breaches, and how it meets
notification obligations.

## 2. Scope

Any actual or suspected compromise of confidentiality, integrity, or
availability of Workforce24 systems or customer data, including credential
compromise, unauthorized access, data exfiltration, malware, denial of
service, lost devices, and vendor/AI-provider incidents affecting customer
data.

## 3. Severity Levels

| Severity | Definition | Examples | Initial response |
| --- | --- | --- | --- |
| **S1 — Critical** | Confirmed or likely compromise of customer data, production keys, or broad service availability | Data exfiltration, master key leak, active host compromise | Immediate; Incident Commander engaged; Management notified within 1 hour |
| **S2 — High** | Limited unauthorized access or significant security control failure | Compromised portal admin account (MFA bypass), exposed webhook secret, significant vuln actively exploited | Within 1 hour; Incident Commander engaged |
| **S3 — Medium** | Suspicious activity or localized control failure with no confirmed data impact | Repeated failed logins, suspicious plugin behavior, lost encrypted device | Within 4 business hours |
| **S4 — Low** | Minor policy violation or low-impact event | Isolated phishing report, misconfigured non-production setting | Within 1 business day |

## 4. Roles

- **Incident Commander** — coordinates response, owns decisions and timeline.
- **Technical Lead** — investigates, contains, eradicates, and restores systems.
- **Scribe** — records timeline, evidence, decisions, and communications.
- **Communications Lead** — customer/status communications and regulatory notices
  with the Privacy Owner and legal counsel.
- **Executive Sponsor** — Management; approves major actions and external
  notifications.

For small incidents one person may hold multiple roles; the Incident Commander
must be named in the incident record.

## 5. Lifecycle

1. **Preparation** — maintain this policy, the
   [incident-response runbook](../runbooks/incident-response.md), contact
   roster, templates, logging/alerting, and backups; run tabletop exercises at
   least annually.
2. **Detection and Reporting** — detection through logs, metrics, Sentry,
   alerts, user reports, vendor notices, and audits. Anyone can report via the
   on-call/security channel. Reporters must not investigate or alter evidence.
3. **Triage and Classification** — validate, assign severity, engage Incident
   Commander, open an incident record in
   [`../incident-register.md`](../incident-register.md).
4. **Containment** — short-term containment (disable accounts, revoke
   sessions/secrets, isolate hosts, block traffic) followed by longer-term
   containment while preserving evidence.
5. **Eradication** — remove root cause, patch vulnerabilities, rotate
   credentials/keys, rebuild compromised systems.
6. **Recovery** — restore from backups if needed, verify integrity and
   availability, monitor for reinfection, and close containment.
7. **Notification** — follow the breach-notification decision matrix in the
   [runbook](../runbooks/incident-response.md) and
   [breach notification procedure](../runbooks/breach-notification.md).
8. **Post-Incident Review** — complete within 5 business days of resolution:
   root cause, impact, timeline, what worked/didn't, and corrective actions
   with owners and due dates (template:
   [`templates/post-incident-review.md`](../templates/post-incident-review.md)).
9. **Closure** — Incident Commander confirms actions complete or tracked in
   the risk register; incident record updated.

## 6. Breach Notification

Personal data breaches are assessed for risk to affected individuals and
reported without undue delay where required, including:

- **GDPR:** supervisory authority within 72 hours of awareness where required;
  affected data subjects without undue delay when high risk.
- **US state/CCPA-CPRA:** notice to affected residents/regulators as required
  by applicable state law.
- **Contracts:** customer notification within contractual timelines (default
  target: within 72 hours of confirmation, or sooner when contract requires).

All notification decisions, approvals, and copies of notices are recorded in
the incident record.

## 7. Evidence and Confidentiality

Evidence (logs, snapshots, timelines, messages) is collected, preserved, and
access-restricted. Incident records may contain confidential information and
are shared only with authorized personnel, advisors, and regulators as
required.

## 8. Testing and Review

An incident-response tabletop exercise is conducted at least annually; see
[`../tabletop/README.md`](../tabletop/README.md). This policy and the
runbook are reviewed after every S1/S2 incident and at least annually.

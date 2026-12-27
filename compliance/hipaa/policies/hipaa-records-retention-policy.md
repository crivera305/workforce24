---
title: HIPAA Records Retention Policy
owner: Security Owner
approver: Management
version: 1.0
effective_date: 2026-12-26
last_reviewed: 2026-12-26
next_review: 2027-12-26
review_cadence: annual
---

# HIPAA Records Retention Policy

## 1. Purpose

Establish minimum retention periods for HIPAA compliance documentation, audit
evidence, and ePHI records, implementing 45 CFR 164.316(b)(2) and 164.530(j),
which require retention for **six years** from the date of creation or the date
last in effect, whichever is later.

## 2. Scope

Applies to all HIPAA policies, procedures, approvals, risk analyses, BAAs,
training records, evaluations, breach logs, incident records, individual rights
requests, security event logs, backups, and supporting evidence.

## 3. Retention schedule

| Record category | Minimum retention | Owner | Storage |
| --- | --- | --- | --- |
| HIPAA policies, procedures, and approvals | 6 years from creation or last effective date | Security Owner / Privacy Owner | Git history plus controlled evidence store |
| Risk analyses, management plans, and annual evaluations | 6 years | Security Owner | Controlled evidence store |
| BAAs and customer BAAs | 6 years after termination or last effective date | BAA / Contract Owner | Controlled evidence store; [BAA register](../baa-register.md) |
| Workforce training and attestation records | 6 years after creation or separation | Workforce Training Coordinator | Controlled evidence store |
| Security event/audit logs | At least 6 years | Security Owner | Set `TEAMS_SECURITY_EVENT_RETENTION_DAYS=2190` or ship to a six-year archive |
| Breach risk assessments, determinations, and notification records | 6 years after discovery or last effective date | Privacy Owner | [breach log](../evidence/breach-log.md) and controlled evidence store |
| Individual rights requests and accounting of disclosures | 6 years | Privacy Owner | [DSAR register](../../dsar-register.md) and privacy audit trail |
| ePHI in customer content and backups | Per customer contract/BAA and the [data map](../../data-map.md); six-year minimum where required | Engineering Lead / Operations Lead | Encrypted state root and backups |

## 4. Configuration and verification

The application's default security event retention is 180 days. For HIPAA
readiness, configure `TEAMS_SECURITY_EVENT_RETENTION_DAYS` to at least 2190
(six years) or forward the encrypted event log to a write-once archive with a
six-year policy. The Super Admin HIPAA readiness page runs a live check and
reports the effective retention. Verify archive integrity and retention
quarterly as scheduled in
[the HIPAA evidence calendar](../evidence-calendar.md).

## 5. Disposal

At the end of the retention period, dispose of records and ePHI securely
(secure deletion of encrypted data and keys, certified destruction of media
where applicable) and document the disposition. Do not dispose of records that
are subject to a legal hold, audit, investigation, or open breach assessment.

## 6. Roles and exceptions

The Security Owner maintains this policy; Management approves it; the Privacy
Officer owns PHI-specific retention decisions. Exceptions require Management
approval and are recorded in [`../../exceptions.md`](../../exceptions.md).

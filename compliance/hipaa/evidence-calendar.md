# HIPAA Evidence Calendar

Recurring HIPAA evidence collection schedule. Record each completed item (date,
reviewer, location/link, exceptions) in the evidence index or attach the
artifact to the Super Admin HIPAA readiness page. HIPAA documentation and
evidence must be retained for **six years** from creation or the date last in
effect (45 CFR 164.316(b)(2), 164.530(j)). This supplements the general
[evidence calendar](../evidence-calendar.md); where both apply, follow the
longer retention period.

## Continuous / per-event

| Control | Evidence | Where it comes from |
| --- | --- | --- |
| HIP-10–HIP-15 | Auth, RBAC, session, encryption, backup automated tests; structured auth/RBAC/security events | `npm run verify`; central security event log; `/api/data-protection/status` |
| HIP-06 | Executed BAA and renewal date for each counterparty | `compliance/hipaa/baa-register.md`; UI BAA records |
| HIP-30, HIP-31 | Breach risk assessment, notifications sent, and determination | `compliance/hipaa/evidence/breach-log.md`; `compliance/hipaa/templates/breach-risk-assessment.md` |
| HIP-41 | Individual rights requests, deadlines, and outcomes | `compliance/dsar-register.md`; privacy audit trail |
| HIP-21 | Incident register updates and post-incident reviews | `compliance/incident-register.md`; `compliance/hipaa/breach-response.md` |

## Monthly

| Task | Control | Owner | Evidence location |
| --- | --- | --- | --- |
| Backup verification and restore drill | HIP-15 | Operations Lead | `compliance/evidence/restore-test-log.md`; UI restore drill record |
| Security event/log and alert trend review; verify event hash chain | HIP-13 | Security Officer | `compliance/templates/log-review.md` completion |
| Review open security incidents for potential ePHI involvement | HIP-21, HIP-30 | Privacy Officer / Breach Response Lead | `compliance/hipaa/evidence/breach-log.md` |

## Quarterly

| Task | Control | Owner | Evidence location |
| --- | --- | --- | --- |
| Access review of portal users, infrastructure, and source code | HIP-10 | Security Officer | `compliance/evidence/access-review-log.md`; UI access review record |
| HIPAA rights and retention compliance review (request counts, deadlines, purge runs) | HIP-41, HIP-50 | Privacy Officer | `compliance/dsar-register.md`; review notes |
| Device/physical safeguard attestation review | HIP-20 | Operations Lead | Attestation list; hosting provider attestation |

## Annual / on change

| Task | Control | Owner | Evidence location |
| --- | --- | --- | --- |
| HIPAA policy review and management approval | HIP-01, HIP-02 | Security Officer / Privacy Officer | `compliance/hipaa/approvals.md`; UI HIPAA approvals |
| Full HIPAA risk analysis and management plan review | HIP-04 | Security Officer | `compliance/hipaa/risk-analysis.md`; UI HIPAA risk analysis record |
| Workforce HIPAA training and policy attestation | HIP-05 | Workforce Training Coordinator | `compliance/evidence/hr-training-log.md`; UI HIPAA training record |
| BAA register review and renewal check | HIP-06 | BAA / Contract Owner | `compliance/hipaa/baa-register.md`; UI BAA records |
| Breach notification tabletop exercise | HIP-30, HIP-31 | Breach Response Lead | UI tabletop record; `compliance/hipaa/templates/breach-risk-assessment.md` |
| Technical and non-technical HIPAA evaluation | HIP-22 | Security Officer | UI HIPAA evaluation record |
| Disaster recovery / restore into clean environment | HIP-15 | Operations Lead | DR test record; `compliance/evidence/restore-test-log.md` |

## Six-year retention review

| Task | Control | Owner | Evidence location |
| --- | --- | --- | --- |
| Confirm security event and evidence retention settings meet six years and archives are intact | HIP-50 | Security Officer | `TEAMS_SECURITY_EVENT_RETENTION_DAYS`; live readiness check; archive inventory |

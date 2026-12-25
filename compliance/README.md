# Workforce24 Compliance Program — SOC 2 Readiness

This directory holds Workforce24's governance, risk, and compliance artifacts for
the Teams control plane and hosted service. It maps controls to the AICPA
Trust Services Criteria (Security CC1–CC9; Availability A1; Confidentiality
C1; Processing Integrity PI1; Privacy P1–P8).

> **Status:** these policies, procedures, and control records are adopted in
> the repository to close the governance P0 gaps. Operating a SOC 2 program
> still requires management approval signatures, named personnel for each
> owner role, scheduled execution (backups, alerting, access reviews,
> training, tabletop, penetration test), and evidence collected across the
> audit period. Nothing in this directory is an audit opinion or a claim of
> SOC 2 certification.

## Document control

- **Owner:** Security Owner (see [roles and responsibilities](roles-and-responsibilities.md))
- **Approver:** Management (see [approvals](approvals.md))
- **Effective date:** 2026-12-24
- **Review cadence:** annual and upon material change

## Index

### Policies (`policies/`)

| Policy | Focus |
| --- | --- |
| [Information Security](policies/information-security-policy.md) | Program governance, policy hierarchy, exceptions, review |
| [Access Control](policies/access-control-policy.md) | Accounts, MFA/SSO, RBAC, sessions, access reviews, key custody |
| [Acceptable Use](policies/acceptable-use-policy.md) | Acceptable use of systems, devices, accounts, and data |
| [Asset & Data Classification](policies/asset-data-classification-policy.md) | Classification, encryption, retention/disposal |
| [Risk Management](policies/risk-management-policy.md) | Assessment methodology, scoring, treatment, cadence |
| [Change Management](policies/change-management-policy.md) | Review, CI testing, releases, emergency changes |
| [Secure Development](policies/secure-development-policy.md) | SDLC, vulnerability/patch management, pentest |
| [Monitoring & Logging](policies/monitoring-logging-policy.md) | Logging, audit trail, alerting, review |
| [Incident Response](policies/incident-response-policy.md) | Severity, roles, lifecycle, breach notification |
| [Business Continuity & DR](policies/business-continuity-dr-policy.md) | RPO/RTO, backups, restore testing, DR |
| [Privacy](policies/privacy-policy.md) | Privacy principles, DSARs, retention, subprocessors |
| [Vendor Management](policies/vendor-management-policy.md) | Due diligence, DPAs, subprocessor register |
| [Human Resources Security](policies/human-resources-security-policy.md) | Hire, training, attestations, offboarding |

### Governance records

- [Roles and responsibilities](roles-and-responsibilities.md) — control owners and RACI
- [Risk assessment](risk-assessment.md) and [risk register](risk-register.json)
- [Controls registry](controls.json) and [control matrix](control-matrix.md)
- [Evidence calendar](evidence-calendar.md)
- [Approvals](approvals.md) and [exceptions](exceptions.md)
- [Data map](data-map.md) and [subprocessor register](subprocessor-register.md)
- [Customer privacy notice (draft)](privacy-notice.md)
- [SLOs, processing-integrity thresholds, and alerting](slo-and-alerting.md)
- [Incident register](incident-register.md) and [DSAR register](dsar-register.md)
- Operational evidence logs:
  [restore test log](evidence/restore-test-log.md),
  [key custody log](evidence/key-custody-log.md),
  [access review log](evidence/access-review-log.md),
  [release log](evidence/release-log.md),
  [HR & training log](evidence/hr-training-log.md)

### Runbooks (`runbooks/`)

- [Incident response](runbooks/incident-response.md)
- [Breach notification](runbooks/breach-notification.md)
- [Backup and restore](runbooks/backup-and-restore.md)
- [Disaster recovery](runbooks/dr-runbook.md)
- [Master key rotation](runbooks/key-rotation.md)

### Templates and exercises

- [Templates](templates/) — incident timeline, post-incident review, customer
  breach notice, access review, vendor review, HR onboarding/offboarding,
  training attestation, monthly log review
- [Tabletop exercises](tabletop/README.md) — annual program and ready-to-run
  Q1 2027 scenario
- [Restore test log](evidence/restore-test-log.md)
- Operations guide for implemented controls: [`teams-app/docs/security-operations.md`](../teams-app/docs/security-operations.md)

## Human actions still required

The repository now contains the documentation, control implementation, and
operating tooling (including centralized security events/alerting, key rotation,
CI/secret/dependency scans, access-review export, SLO/alert rules, and privacy
notice draft), but compliance requires humans to execute, approve, and evidence
the program:

1. Management approval signatures in [approvals.md](approvals.md) and named
   individuals for each role in
   [roles-and-responsibilities.md](roles-and-responsibilities.md) with an
   accessible out-of-band contact roster.
2. Set production environment controls: enroll admin MFA then set
   `TEAMS_REQUIRE_MFA_FOR_ADMINS=1`; configure `TEAMS_SECURITY_ALERT_WEBHOOK`
   and load `teams-app/ops/alert-rules.yml` with an on-call notification channel;
   schedule and store encrypted backups offsite; enable hosted CI branch
   protection requiring the `verify` gate and independent review.
3. Run the first key rotation with `npm run key:rotate -- --dry-run` then apply,
   record key fingerprints and recovery-copy custody in
   [the key custody log](evidence/key-custody-log.md), and destroy retired keys
   after old backups expire.
4. Publish the [customer privacy notice](privacy-notice.md) after legal review
   and placeholder completion; complete the
   [subprocessor register](subprocessor-register.md) with actual production
   vendors, executable DPAs, transfer safeguards, and attestations.
5. Collect personnel onboarding/offboarding packets, policy attestations, and
   annual training records in the [HR & training log](evidence/hr-training-log.md);
   run the first incident-response tabletop.
6. Book the annual external penetration test (and container image scanning in
   the build pipeline); track remediation to closure.
7. Execute and record quarterly access reviews with `npm run access:review`
   ([access review log](evidence/access-review-log.md)), monthly log/alert
   reviews ([log review template](templates/log-review.md)), and monthly
   backup verify/drill evidence ([restore test log](evidence/restore-test-log.md)).
8. Operate the evidence cycle across the observation/audit period and engage an
   independent CPA firm for the SOC 2 Type II examination.

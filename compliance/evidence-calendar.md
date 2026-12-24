# Evidence Calendar

Recurring evidence collection schedule. Record each completed item (date,
reviewer, location/link, exceptions) in the evidence index or attach the
artifact to the compliance record for the period. Evidence must be retained for
at least the audit period plus one year (longer where contracts require).

## Continuous / per-event

| Control | Evidence | Where it comes from |
| --- | --- | --- |
| ACC-01–ACC-04 | Auth, session, RBAC automated tests; structured auth/RBAC events | `npm run verify`; app logs; central security events |
| OPS-01 | Encryption status/migration, data-protection tests, key rotation events | `/api/data-protection/status`; `test/data-protection.test.ts`; `test/key-rotation.test.ts` |
| OPS-02 | Tamper-evident security event log, alert delivery status, Prometheus rules | `GET /api/team/<id>/data-protection/security/events`; `teams-app/ops/alert-rules.yml` |
| OPS-04 | Backup job success logs, archive checksums, backup/security metrics | `scripts/backup.ts` output; backup store; `/api/metrics` |
| CHG-01, CHG-02 | PR review approvals, CI verify/scan results, release records | `.github/workflows/verify.yml`; git host PRs/CI; `evidence/release-log.md` |
| DATA-01 | Retention purge audit entries | `<state root>/data-protection/audit.ndjson`; `GET /api/team/<id>/data-protection/audit` |
| DATA-02 | DSAR export/erasure audit entries; completed requests | DSAR audit; `compliance/dsar-register.md` |
| OPS-03 | Incident register updates and post-incident reviews | `compliance/incident-register.md`; templates |
| OPS-05 | Vulnerability remediation tickets and patch verification; CI secret/dependency scan outcomes | Issue tracker; CI runs (`npm run scan`) |

## Weekly

| Task | Control | Owner |
| --- | --- | --- |
| Dependency vulnerability scan (`npm run scan:deps` / Dependabot) and triage | OPS-05 | Engineering Lead |
| Secret scanning (`npm run scan:secrets` / CI) alert review | OPS-05 | Engineering Lead |

## Monthly

| Task | Control | Owner | Evidence location |
| --- | --- | --- | --- |
| Backup verification (`npm run backup:verify`) and restore drill (`npm run backup:drill`) | OPS-04 | Operations Lead | `evidence/restore-test-log.md` |
| Security event/log and alert trend review; verify event hash chain | OPS-02 | Security Owner | `templates/log-review.md` completion |
| Access to backups/secrets confirmed restricted | ACC-06, OPS-04 | Security Owner | Access review notes |
| Container image scan | OPS-05 | Engineering Lead | Scan report |
| Alert rule/threshold effectiveness check | OPS-02 | Security Owner | `slo-and-alerting.md` review notes |

## Quarterly

| Task | Control | Owner | Evidence location |
| --- | --- | --- | --- |
| Access review of portal users, infra, source code, vendors using `npm run access:review` | ACC-05 | Security Owner | `evidence/access-review-log.md`; `templates/access-review.md` |
| Risk register review and update | GOV-04 | Security Owner | Risk review notes; `risk-register.json` |
| Capacity and dependency availability review | BCP-01 | Operations Lead | Review notes |
| Remote access/device security attestation | ACC-05, GOV-03 | Operations Lead | Attestation list |
| DSAR/retention compliance review (SLA, counts) | DATA-01, DATA-02 | Privacy Owner | Review notes; `dsar-register.md` |
| Restore test into clean environment | OPS-04 | Operations Lead | `evidence/restore-test-log.md` |
| SLO/alert threshold and capacity review | A1, PI1 | Engineering Lead | `slo-and-alerting.md` review notes |

## Annual / on change

| Task | Control | Owner | Evidence location |
| --- | --- | --- | --- |
| Policy review and management approval | GOV-01 | Security Owner | `approvals.md` |
| Full risk assessment | GOV-04 | Security Owner | `risk-assessment.md` |
| Security & privacy awareness training and policy attestation | GOV-03, DATA-03 | Operations Lead | `evidence/hr-training-log.md`; templates |
| Vendor/subprocessor due diligence and DPA review | GOV-05 | Security Owner | `subprocessor-register.md`; `templates/vendor-review.md` |
| Incident response tabletop exercise | OPS-03 | Security Owner | `tabletop/` exercise record |
| DR exercise / restore into clean environment | OPS-04 | Operations Lead | DR test record; `evidence/restore-test-log.md` |
| External penetration test + remediation tracking | OPS-05 | Engineering Lead | Pentest report; remediation tickets |
| Key rotation (`npm run key:rotate`), recovery test, and old-key destruction | ACC-06 | Security Owner | `runbooks/key-rotation.md`; `evidence/key-custody-log.md` |
| Environment inventory and config/secret scan | CHG-03 | Operations Lead | Inventory review |
| Privacy notice, subprocessor list, and data map review | DATA-03 | Privacy Owner | `data-map.md`; `privacy-notice.md`; published notice archive |
| Offboarding/access revocation audit and onboarding records completeness | GOV-03, ACC-05 | Operations Lead | `evidence/hr-training-log.md` |

## Evidence storage rules

- Store evidence in an access-controlled system with timestamps and integrity
  protection; do not store secrets or unnecessary personal data in evidence.
- Evidence artifacts from this repository (controls, policies, tests) are
  versioned in git; operational evidence (logs, tickets, approvals, scans)
  lives in the referenced systems and is referenced from the evidence index.
- Missing/late evidence is logged as an exception or incident as appropriate.

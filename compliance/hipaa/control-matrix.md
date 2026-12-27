# HIPAA Control Matrix

Machine-readable source of truth: [`controls.json`](controls.json). This table
is a summary; update `controls.json` first and keep this matrix in sync.

| Control | Title | 45 CFR area | Shared SOC 2 controls | Owner | Cadence | Automated |
| --- | --- | --- | --- | --- | --- | --- |
| HIP-01 | HIPAA program governance and policy set | 164.316 | GOV-01, GOV-06 | Security Owner | Annual and upon material change | yes |
| HIP-02 | Policy approvals and annual review | 164.316 | GOV-01 | Security Owner | Annual and per policy change | yes |
| HIP-03 | HIPAA roles, Security Officer, and Privacy Officer | 164.308 | GOV-02 | Security Owner | Annual and on personnel change | yes |
| HIP-04 | HIPAA risk analysis and risk management | 164.308 | GOV-04 | Security Owner | Annual and upon change | no |
| HIP-05 | Workforce training, authorization, and sanctions | 164.308 | GOV-03 | Operations Lead | On hire and annually | no |
| HIP-06 | Business associate agreements | 164.314 | GOV-05 | Security Owner | Before onboarding and annually | no |
| HIP-10 | Unique user identification and least-privilege access | 164.312 | ACC-01, ACC-03 | Engineering Lead | Continuous and quarterly | yes |
| HIP-11 | Authentication and multi-factor authentication | 164.312 | ACC-02 | Engineering Lead | Continuous and quarterly | yes |
| HIP-12 | Encryption at rest and transmission security | 164.312 | OPS-01, ACC-06 | Engineering Lead | Continuous | yes |
| HIP-13 | Audit controls and tamper-evident logging | 164.312 | OPS-02 | Operations Lead | Continuous and monthly | yes |
| HIP-14 | Automatic logoff and session management | 164.312 | ACC-04 | Engineering Lead | Continuous | yes |
| HIP-15 | Integrity controls and contingency backups | 164.312, 164.310 | OPS-04, DATA-04, BCP-01 | Operations Lead | Daily backups, monthly drills | yes |
| HIP-20 | Physical and device safeguards | 164.310 | OPS-01, GOV-05 | Operations Lead | Annual vendor review | yes |
| HIP-21 | Security incident procedures | 164.308 | OPS-03 | Security Owner | Annual tabletop and per incident | yes |
| HIP-22 | Annual HIPAA evaluation | 164.308 | GOV-04, OPS-05 | Security Owner | Annual | no |
| HIP-30 | Breach risk assessment and individual notification | 164.400–414 | OPS-03 | Privacy Owner | Per incident and annual tabletop | no |
| HIP-31 | HHS and media breach notifications | 164.400–414 | OPS-03, BCP-02 | Privacy Owner | Per breach and annual tabletop | no |
| HIP-40 | Notice of Privacy Practices | 164.520 | DATA-03 | Privacy Owner | Annual and upon material change | no |
| HIP-41 | Individual rights: access, amendment, accounting of disclosures | 164.524–528 | DATA-02 | Privacy Owner | Per request and quarterly | no |
| HIP-50 | Six-year documentation and audit evidence retention | 164.316 | DATA-01 | Security Owner | Continuous and quarterly | yes |
| HIP-51 | Evidence calendar and document control | 164.316 | GOV-05 | Security Owner | Monthly, quarterly, annual | no |

## Shared control reuse

The technical safeguards (HIP-10 through HIP-15) reuse the implemented controls,
live environment checks, encrypted backups, hash-chained security events, and
session management from the SOC 2 program. See
[`../control-matrix.md`](../control-matrix.md) for the underlying Trust Services
Criteria mapping and [`../data-map.md`](../data-map.md) for the ePHI data flow
inventory.

## Exception and risk linkage

- Exceptions to controls are recorded in [`../exceptions.md`](../exceptions.md).
- Significant gaps are recorded in [`../risk-register.json`](../risk-register.json)
  and in [`risk-analysis.md`](risk-analysis.md).
- Missing or failing control evidence is tracked through the
  [HIPAA evidence calendar](evidence-calendar.md).

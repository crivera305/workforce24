# Control Matrix

Machine-readable source of truth: [`controls.json`](controls.json). This table
is a summary; update `controls.json` first and keep this matrix in sync.

| Control | Title | TSC criteria | Owner | Cadence | Automated |
| --- | --- | --- | --- | --- | --- |
| GOV-01 | Information security governance and policy set | CC1, CC2, CC5 | Security Owner | Annual | no |
| GOV-02 | Roles, responsibilities, and control ownership | CC1, CC5 | Security Owner | Annual and on change | yes |
| GOV-03 | Human resources security lifecycle | CC1 | Operations Lead | On hire/exit and annual | no |
| GOV-04 | Risk assessment and treatment | CC3, CC9 | Security Owner | Annual and quarterly | yes |
| GOV-05 | Vendor and subprocessor risk management | CC9, P6 | Security Owner | Annual and on vendor change | no |
| GOV-06 | Policy exceptions and review | CC1, CC5 | Security Owner | Annual and per exception | no |
| ACC-01 | Unique identity and authentication | CC6 | Engineering Lead | Continuous | yes |
| ACC-02 | Multi-factor authentication and SSO | CC6 | Engineering Lead | Quarterly | yes |
| ACC-03 | Role-based least-privilege authorization | CC6, PI1 | Engineering Lead | Continuous | yes |
| ACC-04 | Session management and revocation | CC6 | Engineering Lead | Continuous | yes |
| ACC-05 | Access reviews and termination | CC6, CC9 | Security Owner | Quarterly and on termination | no |
| ACC-06 | Secrets and key custody | CC6, C1 | Security Owner | Annual and on incident | yes |
| OPS-01 | Customer data encryption at rest and in transit | C1, P4, P8 | Engineering Lead | Continuous | yes |
| OPS-02 | Logging, monitoring, and alerting | CC4, CC7 | Operations Lead | Continuous and monthly review | yes |
| OPS-03 | Incident response and breach notification | CC7, CC9, P8 | Security Owner | Annual tabletop and per incident | no |
| OPS-04 | Backups, restore testing, and disaster recovery | A1, CC9 | Operations Lead | Daily backups, monthly drill, quarterly test | yes |
| OPS-05 | Vulnerability and patch management | CC4, CC7 | Engineering Lead | Weekly scans, annual pentest | yes |
| CHG-01 | Change management and code review | CC8 | Engineering Lead | Per change | yes |
| CHG-02 | Secure SDLC and automated testing | CC8, PI1 | Engineering Lead | Per change | yes |
| CHG-03 | Environment separation and configuration security | CC8, CC6 | Operations Lead | Annual and per change | yes |
| DATA-01 | Data classification, retention, and disposal | C1, P4, P5 | Security Owner | Continuous and quarterly review | yes |
| DATA-02 | Data-subject access and erasure (DSAR) | P1, P2, P5, P6, P7 | Privacy Owner | Per request and quarterly review | yes |
| DATA-03 | Privacy notice, choice, and consent | P1, P2, P3, P6 | Privacy Owner | Annual and on change | no |
| DATA-04 | Processing integrity and data quality | PI1, P7 | Engineering Lead | Continuous | yes |
| BCP-01 | Availability, capacity, and resilience | A1 | Operations Lead | Continuous and quarterly review | yes |
| BCP-02 | Security and incident communications | CC2, CC7 | Communications Lead | Per incident and annual review | no |

## Criteria coverage

All in-scope Trust Services Criteria are covered by at least one control:
CC1–CC9, A1, C1, PI1, and P1–P8 (validated by `teams-app/test/compliance.test.ts`).

## Exception and risk linkage

- Exceptions to controls are recorded in [`exceptions.md`](exceptions.md).
- Significant control gaps/risks are recorded in
  [`risk-register.json`](risk-register.json) with linked control IDs.
- Missing or failing control evidence is tracked through the
  [evidence calendar](evidence-calendar.md) and incident/risk processes.

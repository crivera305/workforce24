# Roles and Responsibilities

Control ownership is defined by role so it survives personnel changes. Named
individuals and out-of-band contact details must be maintained in the
controlled contacts document (not committed to git).

## Role definitions

| Role | Accountability | Assigned to |
| --- | --- | --- |
| **Management / Executive Sponsor** | Approves policies, risk acceptance, budget, audit engagement; owns final accountability | _To be named_ |
| **Security Owner** | Owns the security program, policy set, risk register, vendor register, evidence calendar, access reviews, incident process | _To be named_ |
| **Privacy Owner** | Owns privacy program, privacy notice, DSAR compliance, breach notification decisions, subprocessor data protection | _To be named_ |
| **Engineering Lead** | Owns secure development, change management, authentication/authorization controls, encryption, vulnerability management, pentest remediation | _To be named_ |
| **Operations Lead** | Owns infrastructure, backups/restore testing, DR, monitoring/alerting, availability/capacity, HR lifecycle | _To be named_ |
| **Communications Lead** | Owns customer/regulator communications and status updates during incidents | _To be named_ |
| **Incident Commander** | On-call role coordinating incident response, decisions, and timeline for an incident | Rotating on-call |
| **All personnel / contractors** | Follow policies, complete training/attestations, report incidents and risks promptly | All |

## Control ownership (RACI)

- **R** = Responsible (operates the control and produces evidence)
- **A** = Accountable (ultimately answerable; approves exceptions/residual risk)
- **C** = Consulted
- **I** = Informed

| Control area | Control IDs | R | A | C | I |
| --- | --- | --- | --- | --- | --- |
| Governance, policy set, exceptions | GOV-01, GOV-02, GOV-06 | Security Owner | Management | Engineering Lead | All personnel |
| HR security lifecycle | GOV-03 | Operations Lead | Security Owner | Management | All personnel |
| Risk assessment & treatment | GOV-04 | Security Owner | Management | Engineering Lead, Privacy Owner | All personnel |
| Vendor & subprocessor management | GOV-05 | Security Owner | Management | Privacy Owner, Engineering Lead | All personnel |
| Identity, MFA/SSO, RBAC, sessions | ACC-01–ACC-04 | Engineering Lead | Security Owner | Operations Lead | All personnel |
| Access reviews, terminations | ACC-05 | Security Owner | Management | Operations Lead | All personnel |
| Secrets & key custody | ACC-06 | Security Owner | Management | Engineering Lead, Operations Lead | All personnel |
| Encryption at rest/in transit | OPS-01 | Engineering Lead | Security Owner | Operations Lead | All personnel |
| Logging, monitoring, alerting | OPS-02 | Operations Lead | Security Owner | Engineering Lead | Management |
| Incident response & breach notification | OPS-03, BCP-02 | Security Owner / Incident Commander | Management | Privacy Owner, Communications Lead | All personnel |
| Backups, restore testing, DR | OPS-04, BCP-01 | Operations Lead | Management | Engineering Lead, Security Owner | All personnel |
| Vulnerability & patch management | OPS-05 | Engineering Lead | Security Owner | Operations Lead | Management |
| Change management & secure SDLC | CHG-01–CHG-03 | Engineering Lead | Management | Security Owner | All personnel |
| Data classification, retention, disposal | DATA-01 | Security Owner | Management | Privacy Owner, Engineering Lead | All personnel |
| DSAR & privacy rights | DATA-02 | Privacy Owner | Management | Security Owner, Engineering Lead | All personnel |
| Privacy notice, choice, consent | DATA-03 | Privacy Owner | Management | Engineering Lead | All personnel |
| Processing integrity & data quality | DATA-04 | Engineering Lead | Security Owner | Operations Lead | Management |

## Security contacts and escalation

Maintain the controlled contacts document with:

- Security Owner (primary + alternate phone/chat)
- Privacy Owner (primary + alternate)
- Operations Lead / on-call rota (primary + escalation)
- Communications Lead
- Management / Executive Sponsor
- External legal/privacy counsel (if engaged)
- Cyber insurance carrier incident hotline (if applicable)

The roster must be accessible outside production systems (e.g., printed/offline
copy or password manager) and reviewed quarterly.

## Delegation and vacancies

If a role is vacant, Management assigns an interim owner in writing and records
it in [`approvals.md`](approvals.md). Separation of duties is maintained where
practical (e.g., change author vs. reviewer; backup operator vs. key custodian).

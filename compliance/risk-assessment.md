# Risk Assessment

**Assessment date:** 2026-12-24  
**Assessor / owner:** Security Owner  
**Approver:** Management (see [approvals](approvals.md))  
**Next full review:** 2027-12-24; **next quarterly review:** 2027-03-24

## 1. Scope and method

The assessment covers the Workforce24 Teams control plane (`teams-app/`), runtime
state and backups, source code and supply chain, personnel/processes, and
subprocessors used to deliver the hosted service. Methodology and scoring are
defined in the [Risk Management Policy](policies/risk-management-policy.md):

- Inherent score = Likelihood (1–5) × Impact (1–5)
- Ratings: Low 1–4 · Medium 5–9 · High 10–14 · Critical 15–25
- Treatments: mitigate · transfer · avoid · accept

The machine-readable register with all fields, owners, controls, and actions is
[`risk-register.json`](risk-register.json). This summary reflects the
repository state at the assessment date; operational actions marked
"In progress" require human execution and evidence.

## 2. Risk summary

| ID | Risk | L | I | Score | Rating | Treatment | Owner | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| RISK-01 | Privileged portal account compromise | 3 | 5 | 15 | Critical | mitigate | Security Owner | In progress |
| RISK-02 | Master encryption key exposure or loss | 2 | 5 | 10 | High | mitigate | Security Owner | In progress |
| RISK-03 | Customer data loss or corruption | 3 | 5 | 15 | Critical | mitigate | Operations Lead | In progress |
| RISK-04 | Security incident handled late or notifications missed | 3 | 5 | 15 | Critical | mitigate | Security Owner | In progress |
| RISK-05 | Vulnerable or malicious dependency/plugin | 3 | 5 | 15 | Critical | mitigate | Engineering Lead | In progress |
| RISK-06 | Insufficient change review or untested release | 2 | 4 | 8 | Medium | mitigate | Engineering Lead | In progress |
| RISK-07 | Stale or excessive access | 2 | 4 | 8 | Medium | mitigate | Security Owner | In progress |
| RISK-08 | Subprocessor data protection failure | 3 | 4 | 12 | High | mitigate | Security Owner | In progress |
| RISK-09 | Incomplete privacy notice, consent, or data map | 3 | 4 | 12 | High | mitigate | Privacy Owner | In progress |
| RISK-10 | Host disk not encrypted for workspace/harness files | 2 | 4 | 8 | Medium | mitigate | Operations Lead | In progress |
| RISK-11 | Webhook spoofing or abuse | 2 | 4 | 8 | Medium | mitigate | Engineering Lead | Mitigated |
| RISK-12 | Prompt injection or unsafe agent tool use | 3 | 4 | 12 | High | mitigate | Engineering Lead | In progress |
| RISK-13 | No centralized alerting for security events | 3 | 3 | 9 | Medium | mitigate | Operations Lead | In progress |
| RISK-14 | Single-node availability limitation | 2 | 4 | 8 | Medium | mitigate | Operations Lead | In progress |
| RISK-15 | Insider data misuse | 2 | 4 | 8 | Medium | mitigate | Security Owner | In progress |
| RISK-16 | Data retention or DSAR obligations missed | 2 | 3 | 6 | Medium | mitigate | Privacy Owner | Mitigated |
| RISK-17 | Insufficient security awareness or policy acknowledgment | 3 | 3 | 9 | Medium | mitigate | Operations Lead | In progress |
| RISK-18 | Unencrypted or unmanaged endpoint/backup media | 2 | 4 | 8 | Medium | mitigate | Operations Lead | In progress |

Counts: **Critical 4 · High 4 · Medium 10 · Low 0** inherent.

> **High/Critical residual acceptance:** Risks with Critical/High residual
> ratings (e.g., RISK-05 supply chain, RISK-01/03/04/08/09/12 while actions are
> open) require Management sign-off of treatment plans and target dates,
> recorded in [`approvals.md`](approvals.md).

## 3. Key risk themes and treatment plans

### Governance and risk (CC1–CC3, CC5)
Gaps in policies, risk process, and ownership are addressed by the policy set,
control registry, risk register, roles/RACI, approvals log, and evidence
calendar in this directory. **Action:** management approval signatures, named
role assignments, quarterly risk review dates.

### Identity and access (CC6)
Technical controls are implemented (per-user scrypt accounts, TOTP MFA, OIDC
SSO, server-side sessions, RBAC). **Actions:** enforce MFA/SSO for production,
complete quarterly access reviews, establish a managed secrets manager and key
rotation/recovery procedure.

### Operations, incident response, and resilience (CC4, CC7, CC9, A1)
Logging, metrics, tracing, and structured security events exist; the incident
response policy, runbook, breach-notification procedure, register, and
templates are in place. Encrypted backup/restore tooling and the DR runbook
are implemented (`bot/lib/backup.ts`, `scripts/backup.ts`,
`scripts/restore-backup.ts`). **Actions:** schedule backups with offsite
storage and alerting, run the monthly restore drill/quarterly restore test,
run an annual tabletop and DR exercise, configure alert routing, and book a
penetration test.

### Supply chain and secure development (CC8)
Change-management and secure-development policies, automated `npm run verify`
gate, and secret scanning exist. **Actions:** enable CI checks and protected
branches on the git host, dependency/image/secret scanning, and external
penetration test.

### Privacy, data protection, and third parties (C1, PI1, P1–P8)
Customer data encryption at rest with legacy migration, per-team retention
policies with automated purge, member DSAR export/erasure, and an encrypted
privacy audit trail are implemented and tested. **Actions:** publish the
customer-facing privacy notice, complete the subprocessor register and DPAs,
publish the data map, and collect DSAR/retention review evidence.

## 4. Privacy impact assessment summary

- **Data categories:** portal user account data (name, username, email,
  password hash, MFA state), member chat transcripts and AI turns, workflow
  inputs/outputs, knowledge-base documents, memories, member activity logs,
  usage analytics, and support communications.
- **Purposes:** provide and secure the service, execute customer-configured
  workflows and agent chats, analytics/usage metering, support, incident
  response, and legal compliance.
- **Lawful bases:** contract/performance of service, legitimate interests
  (security/operations), consent where required, legal obligation.
- **Retention:** per-team configurable retention for chats/executions/logs/
  builder sessions/usage; durable assets until deleted/erased; backups per DR
  policy.
- **Data subject rights:** export and erasure via admin DSAR endpoints;
  correction via profile update APIs; account data via auth admin API.
- **Transfers/subprocessors:** tracked in [`subprocessor-register.md`](subprocessor-register.md);
  DPAs and transfer safeguards required before production use.

## 5. Fraud and change risk

- Fraud/insider scenarios (privileged credential misuse, key exfiltration,
  data copying by operators) are covered by RISK-01, RISK-02, RISK-15, with
  least privilege, quarterly access reviews, encrypted audit trails, and
  key-custody separation.
- Material changes (auth, encryption, webhooks, plugins, AI providers) require
  threat modeling and risk review under the
  [Change Management Policy](policies/change-management-policy.md) and
  [Secure Development Policy](policies/secure-development-policy.md).

## 6. Review log

| Date | Reviewer | Summary | Next review |
| --- | --- | --- | --- |
| 2026-12-24 | Security Owner | Initial repository assessment; 18 risks recorded; treatment plans assigned | 2027-03-24 (quarterly) / 2027-12-24 (annual) |

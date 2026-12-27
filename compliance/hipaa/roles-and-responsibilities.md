# HIPAA Roles and Responsibilities

HIPAA control ownership is defined by role so it survives personnel changes.
Named individuals and out-of-band contact details must be maintained in the
controlled contacts document (not committed to git) and recorded in the Super
Admin HIPAA readiness page (stored encrypted at rest).

## Role definitions

| Role | Accountability | Assigned to |
| --- | --- | --- |
| **HIPAA Security Officer** | Owns HIPAA Security Rule safeguards, the ePHI risk analysis, annual evaluation, and security incident procedures | _To be named_ |
| **HIPAA Privacy Officer** | Owns the Notice of Privacy Practices, individual rights, breach risk assessment decisions, and BAA oversight | _To be named_ |
| **HIPAA Compliance Lead** | Management accountability for the HIPAA program, policy approval, sanctions, and resourcing | _To be named_ |
| **Breach Response Lead** | Coordinates breach risk assessments, notification deadlines, and breach log evidence | _To be named_ |
| **BAA / Contract Owner** | Tracks incoming customer BAAs and subprocessor BAAs, renewals, and evidence | _To be named_ |
| **Workforce Training Coordinator** | Delivers HIPAA training, policy attestations, and onboarding/offboarding evidence | _To be named_ |
| **Engineering Lead** | Implements technical safeguards, encryption, audit controls, and session management | _To be named_ |
| **Operations Lead** | Operates backups, restore drills, monitoring/alerting, and retention infrastructure | _To be named_ |

## Delegation and vacancies

If a role is vacant, the HIPAA Compliance Lead assigns an interim owner in
writing and records it in [`approvals.md`](approvals.md). Separation of duties
is maintained where practical (for example, a BAA is reviewed by someone other
than the person who executed it).

## Security contacts and escalation

Maintain the controlled contacts document with primary and alternate contacts
for the HIPAA Security Officer, HIPAA Privacy Officer, Breach Response Lead,
Operations on-call rota, and legal/privacy counsel. The roster must be
accessible outside production systems and reviewed at least annually.

## Workforce obligations

All personnel and contractors with ePHI access must complete HIPAA training,
follow the [HIPAA Security Rule Policy](policies/hipaa-security-rule-policy.md)
and [HIPAA Privacy Policy](policies/hipaa-privacy-policy.md), report suspected
breaches immediately, and are subject to the sanctions policy.

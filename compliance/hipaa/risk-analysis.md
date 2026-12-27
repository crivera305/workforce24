# HIPAA Risk Analysis and Management Plan

This document supports the 45 CFR 164.308(a)(1)(ii)(A)–(B) requirement for an
accurate and thorough assessment of risks and vulnerabilities to the
confidentiality, integrity, and availability of electronic protected health
information (ePHI) and a risk management plan. Complete and sign this analysis
before processing ePHI in production, then review it annually and whenever the
environment or data flows change.

## Scope of ePHI

Workforce24 acts as a business associate when a covered-entity customer stores
or transmits ePHI through the Service. Based on
[the data map](../data-map.md), ePHI may appear in:

- Member chats, messages, attachments, knowledge-base documents, and memories.
- Workflow execution payloads, task records, and builder sessions.
- Portal account/auth metadata and security/audit logs that reference ePHI
  activity.
- Encrypted backups and runtime SQLite snapshots.
- Data sent to AI model providers and customer-enabled app integrations.

## Methodology

Follow [the risk management policy](../policies/risk-management-policy.md) and
the scored register in [`../risk-register.json`](../risk-register.json).
Likelihood (1–5) × impact (1–5) yields a score and residual rating. HIPAA
risks are tagged with HIPAA control IDs and tracked in the same register where
practical.

## Threat and vulnerability findings

| ID | Threat / vulnerability | Affected ePHI | Likelihood | Impact | Current safeguards | Treatment | Owner |
| --- | --- | --- | --- | --- | --- | --- | --- |
| HIP-R1 | AI model provider lacks a signed BAA before ePHI is sent in prompts or tool context | Prompts, tool context, workspace excerpts | 5 | 5 | Provider allowlist and configurable providers; BAA register drafted | Execute BAAs or restrict ePHI to BAA-eligible/local providers | Security Owner |
| HIP-R2 | Unauthorized portal access to ePHI | Portal data, member chats, files | 3 | 5 | Per-team RBAC, MFA/passkeys, server-side sessions, hash-chained audit log | Enforce admin MFA and operate access reviews | Engineering Lead |
| HIP-R3 | Insufficient audit log retention (default 180 days) | Audit evidence | 3 | 4 | Encrypted hash-chained security event log | Set six-year retention or ship logs to a six-year archive | Security Owner |
| HIP-R4 | Backup loss or corruption | All stored ePHI | 2 | 5 | Encrypted backups and restore drills | Run scheduled offsite backups and monthly restore drills | Operations Lead |
| HIP-R5 | Breach notification missed or late (60-day rule) | Affected individuals' records | 2 | 5 | Incident response runbook and alert routing | Adopt this breach response procedure and run annual tabletop | Privacy Owner |
| HIP-R6 | Subprocessor creates or receives ePHI without a BAA | Data sent to app integrations | 4 | 5 | Subprocessor register; customer-enabled integrations | Complete BAA register and require BAAs before enabling providers | Security Owner |
| HIP-R7 | Individual rights request not fulfilled or logged | PHI covered by access/amendment request | 2 | 4 | DSAR export/erasure tooling and privacy audit trail | Operate HIPAA rights workflow and log outcomes | Privacy Owner |

## Risk management plan

| Action | Linked risks | Owner | Target date | Status |
| --- | --- | --- | --- | --- |
| Execute BAAs with all ePHI-capable subprocessors and put an incoming customer BAA process in place | HIP-R1, HIP-R6 | Security Owner | Before ePHI production use | Pending |
| Configure six-year retention for security events and compliance evidence | HIP-R3 | Security Owner | Before ePHI production use | Pending |
| Approve HIPAA policies, name Security and Privacy Officers, and record risk analysis sign-off | HIP-R2, HIP-R5, HIP-R7 | HIPAA Compliance Lead | Before ePHI production use | Pending |
| Operate backup, restore drill, alert routing, and annual tabletop evidence | HIP-R4, HIP-R5 | Operations Lead | Ongoing | In progress |

## Sign-off

Record completion of this analysis in the Super Admin HIPAA readiness page
(encrypted UI record) with the reviewer, date, and signed evidence link. The
analysis and management plan must be retained for six years per the
[HIPAA Records Retention Policy](policies/hipaa-records-retention-policy.md).

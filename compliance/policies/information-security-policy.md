---
title: Information Security Policy
owner: Security Owner
approver: Management
version: 1.0
effective_date: 2026-12-24
last_reviewed: 2026-12-24
next_review: 2027-12-24
review_cadence: annual
---

# Information Security Policy

## 1. Purpose

This policy establishes Workforce24's information security program for the Teams
control plane and associated hosted services. It defines the objectives,
governance structure, policy hierarchy, exception handling, and review cadence
that support the SOC 2 Trust Services Criteria.

## 2. Scope

Applies to all personnel, contractors, and systems that create, process, store,
or transmit Workforce24 information or customer data, including:

- the `teams-app` control plane (bot, UI, runtime state, backups)
- shipped configuration (`teams-app/catalog/`, `teams-app/team-seeds/`, marketplace) and mounted team configuration (`TEAMS_TEAM_ROOT`)
- hosted infrastructure, endpoints, and SaaS/cloud subservice providers
- source code, CI/CD, and development environments

Customer-owned self-hosted deployments are governed by the customer's own
policies; this policy covers the hosted offering and internal operations.

## 3. Objectives

- Protect confidentiality, integrity, and availability of company and customer data.
- Enforce least privilege, strong authentication, and role-based access control.
- Encrypt customer data at rest and in transit; protect credentials and keys.
- Detect, respond to, and learn from security incidents within defined timelines.
- Maintain recoverable, tested backups and a documented disaster-recovery plan.
- Operate changes through review, automated verification, and release records.
- Identify, assess, and treat risks to the business and to data subjects.
- Comply with contractual, privacy, and regulatory obligations.

## 4. Policy Structure

| Policy | Purpose |
| --- | --- |
| [Access Control](access-control-policy.md) | Accounts, MFA/SSO, RBAC, sessions, access reviews, key custody |
| [Acceptable Use](acceptable-use-policy.md) | Acceptable use of systems and devices |
| [Asset & Data Classification](asset-data-classification-policy.md) | Data classes, handling, encryption, retention/disposal |
| [Risk Management](risk-management-policy.md) | Risk assessment methodology and treatment |
| [Change Management](change-management-policy.md) | Review, testing, approvals, emergency changes |
| [Secure Development](secure-development-policy.md) | SDLC, testing, vulnerability and patch management |
| [Monitoring & Logging](monitoring-logging-policy.md) | Logging, monitoring, alerting, audit review |
| [Incident Response](incident-response-policy.md) | Incident handling and breach notification |
| [Business Continuity & DR](business-continuity-dr-policy.md) | Availability, backups, restore testing, DR |
| [Privacy](privacy-policy.md) | Privacy principles, DSARs, subprocessors |
| [Vendor Management](vendor-management-policy.md) | Due diligence, DPAs, subprocessor register |
| [Human Resources Security](human-resources-security-policy.md) | Hire, training, offboarding |

Supporting artifacts live in [`compliance/`](../README.md): risk register,
control matrix, roles and responsibilities, evidence calendar, runbooks, and
templates.

## 5. Governance and Roles

- **Management** approves policies, owns the risk assessment, and funds controls.
- The **Security Owner** maintains the security program, policies, risk
  register, vendor register, and evidence calendar.
- **Control Owners** (see [roles and responsibilities](../roles-and-responsibilities.md))
  operate and evidence their controls.
- All personnel must follow this policy set and report suspected incidents
  immediately through the [incident-response runbook](../runbooks/incident-response.md).

## 6. Risk Management

Risks are recorded and scored in [`risk-register.json`](../risk-register.json)
and summarized in [`risk-assessment.md`](../risk-assessment.md). The assessment
is refreshed at least annually and whenever material changes occur (new
subprocessors, new data types, major architecture changes, incidents).

## 7. Exceptions

Any deviation from these policies requires a documented exception approved by
the Security Owner (and Management for high-risk exceptions). Exceptions
include the risk, compensating controls, owner, and expiration date, and are
tracked in [`exceptions.md`](../exceptions.md). Exceptions are reviewed at
least annually and cannot be used to bypass legal or contractual obligations.

## 8. Policy Review and Attestation

Policies are reviewed at least annually and upon material change. Personnel
attest to the Information Security, Acceptable Use, and Privacy policies at
onboarding and annually thereafter. Approval records are kept in
[`approvals.md`](../approvals.md).

## 9. Enforcement

Violations may result in corrective action, up to and including termination and
legal action where permitted by law. Suspected violations follow the incident
response process.

## 10. References

- AICPA Trust Services Criteria (Security CC1–CC9; Availability A1;
  Confidentiality C1; Processing Integrity PI1; Privacy P1–P8)
- [Control matrix](../control-matrix.md)
- [Evidence calendar](../evidence-calendar.md)
- [`teams-app/docs/data-protection.md`](../../teams-app/docs/data-protection.md)

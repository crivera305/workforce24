---
title: Risk Management Policy
owner: Security Owner
approver: Management
version: 1.0
effective_date: 2026-12-24
last_reviewed: 2026-12-24
next_review: 2027-12-24
review_cadence: annual
---

# Risk Management Policy

## 1. Purpose

Establish a repeatable process to identify, assess, prioritize, treat, and
monitor risks that could affect security, availability, confidentiality,
processing integrity, privacy, and compliance.

## 2. Scope

Enterprise, operational, technical, third-party, privacy, and compliance risks
affecting the hosted Teams service, source code, and customer data.

## 3. Risk Assessment Methodology

- **Identification.** Risks are gathered from threat modeling, architecture
  reviews, incidents and near misses, vendor reviews, privacy assessments,
  audits/pentests, and business changes.
- **Scoring.** Each risk is scored by inherent likelihood (1–5) and impact
  (1–5). Score = likelihood × impact, mapped to:

  | Score | Rating |
  | --- | --- |
  | 1–4 | Low |
  | 5–9 | Medium |
  | 10–14 | High |
  | 15–25 | Critical |

- **Treatment.** Risks are treated by **mitigate**, **transfer**, **avoid**, or
  **accept** (with documented rationale). Each risk has an owner, target date,
  and linked controls.
- **Residual risk.** After controls, residual risk is recorded and accepted by
  the Security Owner; Critical/High residual risks require Management sign-off.
- **Register.** The risk register lives in [`risk-register.json`](../risk-register.json)
  and is summarized in [`risk-assessment.md`](../risk-assessment.md).

## 4. Cadence

- A full risk assessment is performed at least annually.
- The register is reviewed at least quarterly and after material changes
  (major releases, new subprocessors/AI providers, new data types, incidents,
  penetration tests, or audit findings).
- Risk treatment actions are tracked to completion and verified.

## 5. Fraud and Change Risk

- Fraud and insider-threat scenarios (privileged access misuse, credential
  theft, data exfiltration) are assessed as part of the annual review.
- Material system, vendor, or process changes include a risk review before
  rollout under the [Change Management Policy](change-management-policy.md).

## 6. Acceptance

Management formally accepts residual risks above the agreed threshold and
records the decision in the risk review minutes/approvals.

## 7. Review

This policy is reviewed annually and updated when the risk methodology or
business scope changes.

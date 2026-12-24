---
title: Vendor Management Policy
owner: Security Owner
approver: Management
version: 1.0
effective_date: 2026-12-24
last_reviewed: 2026-12-24
next_review: 2027-12-24
review_cadence: annual
---

# Vendor Management Policy

## 1. Purpose

Manage security, privacy, and availability risks introduced by third-party
vendors and subprocessors, and maintain a current subprocessor register.

## 2. Scope

All vendors that process, store, or transmit company or customer data, or that
provide critical infrastructure (hosting, AI providers, app integrations,
email/communications, monitoring, source control, CI, backup storage).

## 3. Due Diligence Before Engagement

- Identify data categories and sensitivity accessed by the vendor.
- Evaluate security/privacy posture (SOC 2/ISO 27001 reports, security
  documentation, breach history, encryption, access controls, subprocessors).
- Execute a written contract with confidentiality, security, availability, and
  data-processing terms (DPA where personal data is involved, plus transfer
  safeguards).
- Confirm breach-notification obligations and data return/deletion terms.
- Record the review in the subprocessor register and retain evidence.

## 4. Subprocessor Register

The register (`../subprocessor-register.md`) lists at least: vendor, purpose,
data categories, personal data (yes/no), region/location, DPA status, risk
rating, criticality, last review date, and next review date. It is reviewed at
least annually and whenever a vendor is added or materially changed.

## 5. Ongoing Monitoring

- Track vendor security advisories, incidents, and status-page outages.
- Review annual security reports/attestations for critical vendors.
- Re-assess at least annually; out-of-cycle on material change or incident.
- Track vendor risks in the risk register.

## 6. Offboarding

Upon termination: revoke access, require return or deletion of customer data,
confirm deletion, update the register, and update privacy notice/subprocessor
lists where required.

## 7. AI Providers and Marketplace Packages

- AI model providers are treated as subprocessors when they process customer
  content; configured per-team under customer control, with current terms and
  data-use restrictions reviewed.
- Marketplace/catalog plugin packages execute trusted code and undergo code
  review before production install (see
  [Change Management Policy](change-management-policy.md)).

## 8. Review

This policy and the vendor register are reviewed at least annually.

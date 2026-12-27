---
title: HIPAA BAA Policy
owner: Security Owner
approver: Management
version: 1.0
effective_date: 2026-12-26
last_reviewed: 2026-12-26
next_review: 2027-12-26
review_cadence: annual
---

# HIPAA BAA Policy

## 1. Purpose

Ensure Workforce24 executes written Business Associate Agreements (BAAs) before
creating, receiving, maintaining, or transmitting electronic protected health
information (ePHI) as a business associate, and imposes equivalent obligations
on subprocessors.

## 2. Scope

Applies to every subprocessor, vendor, AI model provider, integration,
hosting/observability provider, and covered-entity customer that may handle
ePHI, and to the workforce members who onboard, review, or terminate them.

## 3. Requirements

- **Before ePHI exchange:** No ePHI may be processed with a counterparty until a
  signed BAA is on file. The BAA / Contract Owner verifies execution and
  records the counterparty, signatory, execution date, and evidence link in the
  Super Admin HIPAA readiness page and
  [the BAA register](../baa-register.md).
- **Required terms:** BAAs must satisfy 45 CFR 164.504(e) (or 164.314 as
  applicable), including permitted and required uses/disclosures, safeguards,
  subcontractor flow-down, breach reporting within 60 days of discovery,
  individual rights support, availability of internal practices to HHS, return
  or destruction of PHI at termination, and no unauthorized use.
- **Customer BAAs:** Execute an incoming BAA with each covered-entity customer
  before processing ePHI; review customer-specific terms and escalation paths.
- **Subprocessor flow-down:** Subprocessors must sign an equivalent BAA or
  contract terms before touching ePHI. Keep the
  [BAA register](../baa-register.md) aligned with
  [the subprocessor register](../../subprocessor-register.md).

## 4. Review and renewal

Review the BAA register at least annually and whenever a new provider,
integration, or data flow is introduced. Confirm the BAA covers the actual
production account and services. Record review outcomes and evidence in the
readiness page.

## 5. Termination and offboarding

On termination, revoke access, require return or destruction of ePHI with
written confirmation, update registers and the privacy notice, and record
completion. Retain BAA documentation for six years after termination per
[HIPAA Records Retention Policy](hipaa-records-retention-policy.md).

## 6. Roles and exceptions

The Security Owner maintains this policy; the BAA / Contract Owner operates it;
the HIPAA Privacy Officer reviews customer and breach-related terms. Exceptions
must be approved by Management and recorded in
[`../../exceptions.md`](../../exceptions.md).

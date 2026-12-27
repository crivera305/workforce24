---
title: HIPAA Security Rule Policy
owner: Security Owner
approver: Management
version: 1.0
effective_date: 2026-12-26
last_reviewed: 2026-12-26
next_review: 2027-12-26
review_cadence: annual
---

# HIPAA Security Rule Policy

## 1. Purpose

Establish administrative, physical, and technical safeguards for electronic
protected health information (ePHI) created, received, maintained, or
transmitted by Workforce24 as a business associate, implementing 45 CFR Part
164 Subparts A, C, and E (the HIPAA Security Rule).

## 2. Scope

Applies to all workforce members, contractors, systems, data stores, AI model
providers, app integrations, and subprocessors that process ePHI. The ePHI data
flows are documented in the [data map](../../data-map.md) and the shared
control program is summarized in [the SOC 2 control matrix](../../control-matrix.md).

## 3. Administrative safeguards (164.308)

- **Security management process (164.308(a)(1)):** Conduct and document an
  accurate and thorough risk analysis and risk management plan in
  [risk-analysis.md](../risk-analysis.md). Review annually and upon material
  change. Apply sanctions for policy violations.
- **Assigned security responsibility (164.308(a)(2)):** Management names a HIPAA
  Security Officer and HIPAA Privacy Officer in
  [roles-and-responsibilities.md](../roles-and-responsibilities.md).
- **Workforce security (164.308(a)(3)):** Authorize ePHI access by role,
  maintain unique user accounts, and revoke access on termination or role
  change.
- **Information access management (164.308(a)(4)):** Enforce least-privilege
  per-team RBAC memberships and review access at least quarterly.
- **Awareness and training (164.308(a)(5)):** Deliver HIPAA training on hire and
  annually; require policy attestation; cover malicious software protection and
  password management.
- **Security incident procedures (164.308(a)(6)):** Detect, respond to,
  mitigate, and document security incidents through the
  [incident response policy](../../policies/incident-response-policy.md) and
  [breach response procedure](../breach-response.md).
- **Contingency plan (164.308(a)(7)):** Maintain encrypted backups, tested
  restore/drill procedures, disaster recovery runbooks, and emergency-mode
  operations.
- **Evaluation (164.308(a)(8)):** Perform periodic technical and non-technical
  evaluation of safeguards after environmental or operational changes.
- **Business associate contracts (164.308(b)):** Execute a written BAA before
  exchanging ePHI, per [the HIPAA BAA Policy](hipaa-baa-policy.md).

## 4. Physical safeguards (164.310)

Hosting is provided by a cloud/infrastructure provider under a BAA that
maintains facility access controls, workstation use, and device/media controls.
Operator-managed devices use full-disk encryption and screen locks. Physical
and device controls are reviewed at least annually.

## 5. Technical safeguards (164.312)

- **Access control (164.312(a)):** Unique user identification, least-privilege
  RBAC, documented emergency access, and automatic logoff via server-side
  session TTL and idle timeout.
- **Audit controls (164.312(b)):** Record and inspect activity in information
  systems that contain or use ePHI. Security events are encrypted and
  hash-chained.
- **Integrity (164.312(c)):** Protect ePHI from improper alteration or
  destruction using authenticated encryption, hash-chained logs, and
  verification tests.
- **Person or entity authentication (164.312(d)):** Require scrypt password
  verification or WebAuthn passkeys; enforce MFA for administrators.
- **Transmission security (164.312(e)):** Encrypt ePHI in transit using TLS
  terminated at the reverse proxy and set strict security headers.

## 6. Documentation and retention

Policies, procedures, and required documentation are reviewed at least annually
and retained for six years from creation or the date last in effect per
[HIPAA Records Retention Policy](hipaa-records-retention-policy.md) and
45 CFR 164.316(b)(2).

## 7. Roles and review

The HIPAA Security Officer owns this policy; Management approves it. The policy
is reviewed annually and after any material change to systems, subprocessors,
or regulations.

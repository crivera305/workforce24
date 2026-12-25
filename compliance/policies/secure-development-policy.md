---
title: Secure Development Policy
owner: Engineering Lead
approver: Management
version: 1.0
effective_date: 2026-12-24
last_reviewed: 2026-12-24
next_review: 2027-12-24
review_cadence: annual
---

# Secure Development Policy

## 1. Purpose

Integrate security into the software development lifecycle, vulnerability
management, and penetration testing for the Teams control plane.

## 2. Scope

All source code, dependencies, container images, plugins/apps, and
infrastructure-as-code maintained by Workforce24.

## 3. Secure Development Practices

- **Threat modeling.** New major features and trust-boundary changes (auth,
  webhooks, plugins, sandboxing, data stores, AI integrations) undergo threat
  modeling during design.
- **Secure coding.** Follow least privilege, input validation, output encoding,
  parameterized queries, safe error handling, and secret redaction. Security
  headers and CSP are enforced centrally (`ui/http.ts`).
- **Secrets.** No secrets in source or committed configuration; secret scanning
  is enforced on team export/import, by `npm run scan:secrets` (CI `verify`
  workflow), and during review.
- **Dependencies.** Lockfiles are committed; dependencies are pinned and
  reviewed before addition. Remove unused or vulnerable packages. `npm run
  scan:deps` (`npm audit --audit-level=high`) runs in CI and Dependabot monitors
  weekly updates.
- **Tests.** Changes require automated tests including negative/security cases.
  `npm run verify` (typecheck + tests) is the merge gate.
- **Member sandboxing.** Agent workspace tools enforce path containment and
  shell commands run in bubblewrap/sandbox-exec; plugin isolation caveats are
  documented and reviewed.

## 4. Vulnerability Management

- **Scanning.** Dependency vulnerability scans (`npm run scan:deps` and
  Dependabot) run in CI on every change and weekly; container image scans run on
  build (operator CI/build pipeline); secret scanning (`npm run scan:secrets`)
  runs in CI on every push/PR. External penetration testing remains a
  scheduled human/vendor activity tracked in the evidence calendar.
- **Patch SLAs.** Remediation targets:

  | Severity | Target |
  | --- | --- |
  | Critical | 7 days |
  | High | 30 days |
  | Medium | 90 days |
  | Low | 180 days |

- **Tracking.** Findings are tracked as tickets with owner, severity, target
  date, and remediation evidence. Accepted risks require Security Owner approval
  and are added to the risk register.
- **Penetration testing.** An external penetration test of the production
  service is performed at least annually and after major architecture changes.
  Findings are tracked to closure and retested.

## 5. Code Review and Release

Follow the [Change Management Policy](change-management-policy.md). Security-
sensitive changes require Security Owner review.

## 6. AI and Third-Party Code

- AI-assisted code is reviewed like human-authored code and must pass tests and
  secret scanning.
- Third-party/marketplace packages are reviewed before install; plugin trust
  boundaries are documented in `teams-app/README.md`.

## 7. Evidence

Vulnerability scan reports, pentest reports and remediation tickets, test
results, and release records are retained per the
[evidence calendar](../evidence-calendar.md).

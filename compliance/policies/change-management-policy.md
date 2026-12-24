---
title: Change Management Policy
owner: Engineering Lead
approver: Management
version: 1.0
effective_date: 2026-12-24
last_reviewed: 2026-12-24
next_review: 2027-12-24
review_cadence: annual
---

# Change Management Policy

## 1. Purpose

Ensure changes to production systems, code, configuration, and infrastructure
are authorized, reviewed, tested, documented, and traceable, supporting CC8
and security/processing-integrity criteria.

## 2. Scope

Application code (`teams-app/`), catalog/marketplace packages, infrastructure,
CI/CD pipelines, production configuration, and emergency changes.

## 3. Standard Changes

1. **Request and ticket.** Every change is associated with a tracked issue/PR
   describing purpose, risk, and rollback plan.
2. **Review.** Changes require review by someone other than the author before
   merge. Reviewers check security, data handling, tests, and
   backward-compatibility.
3. **Automated verification and security gates.** CI
   (`.github/workflows/verify.yml`) runs `npm ci`, `npm run scan:secrets`,
   `npm run scan:deps` (fails on high/critical dependency advisories), and
   `npm run verify` (`tsc --noEmit` plus the full test suite) on every push/PR,
   using the PR template checklist. Merges require passing checks and
   protected branch rules where hosted CI is available; Dependabot opens weekly
   dependency/action updates. Local pre-merge evidence is retained in commit/PR
   records.
4. **Release.** Releases are recorded in the
   [release log](../evidence/release-log.md) (commit SHA, date, approver,
   summary, gates, rollback, post-deploy checks). Production deploys use
   immutable, versioned artifacts.
5. **Verification and rollback.** Post-deploy health checks (`/api/health`,
   logs, metrics) are verified. Rollback is to the previous version/commit.

## 4. Emergency Changes

Emergency changes to remediate a security incident or critical outage:

- May be approved by the on-call Incident Commander / Engineering Lead and
  implemented before full peer review.
- Must be documented retrospectively within one business day with a ticket,
  diff, test evidence, and post-incident review.
- Follow the [incident-response runbook](../runbooks/incident-response.md).

## 5. Schema and Data Changes

- Database migrations are forward-compatible and tested on a copy of realistic
  data; destructive changes require a backup taken before execution.
- Customer-data format/encryption changes must preserve legacy read paths or
  ship an idempotent migration (`bot/lib/state-encryption.ts` is the reference
  pattern).

## 6. Configuration and Environment Separation

- Production, staging, and development environments are separated; production
  credentials are not used in development.
- Configuration changes follow the same review path as code; secrets are never
  committed.
- Environment inventory and access are reviewed at least annually.

## 7. Third-Party and Marketplace Packages

- Installing catalog/marketplace apps executes trusted plugin code; packages
  are reviewed and pinned before production rollout (see
  [Vendor Management Policy](vendor-management-policy.md)).
- Sync/drift checks (`npm run marketplace:check`) validate installed catalog
  contents against marketplace sources.

## 8. Compliance and Evidence

Change evidence includes linked tickets/PRs, review approvals, CI results,
release records, and rollback plans, retained per the
[evidence calendar](../evidence-calendar.md).

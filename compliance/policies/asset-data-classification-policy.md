---
title: Asset & Data Classification Policy
owner: Security Owner
approver: Management
version: 1.0
effective_date: 2026-12-24
last_reviewed: 2026-12-24
next_review: 2027-12-24
review_cadence: annual
---

# Asset & Data Classification Policy

## 1. Purpose

Define how information assets are inventoried, classified, handled, protected,
retained, and disposed of, supporting Confidentiality (C1) and Privacy (P1–P8).

## 2. Scope

All company and customer information and the systems, devices, accounts, and
backups that store or process it.

## 3. Data Classification

| Class | Examples | Handling |
| --- | --- | --- |
| **Confidential — Customer** | Agent chat transcripts, member knowledge/memories, logs, workflow inputs/outputs, customer credentials, personal data | Encrypted at rest and in transit; access limited to authorized operators/portal roles; never committed or copied to unapproved services |
| **Confidential — Internal** | Source code, architecture docs, policies, risk register, vendor contracts | Need-to-know access; encrypted at rest; no public disclosure |
| **Internal** | Aggregated metrics, operational notes | Access limited to personnel |
| **Public** | Marketing site, public docs | Approved for public release |

Personal data (for example names, emails, usernames, chat content, logs that
reference individuals) is treated as Confidential — Customer and processed
according to the Privacy Policy.

## 4. Asset Inventory and Ownership

- A data and asset inventory is maintained in [`compliance/data-map.md`](../data-map.md).
- Every in-scope store has a control owner listed in the
  [control matrix](../control-matrix.md) and [roles](../roles-and-responsibilities.md).
- Assets are inventoried at least annually and when new systems or
  subprocessors are added.

## 5. Encryption and Protection

- Customer data is encrypted at rest with AES-256-GCM envelopes using a
  domain-separated key derived from the master key (see
  [`teams-app/docs/data-protection.md`](../../teams-app/docs/data-protection.md)).
- Credentials and portal accounts/sessions are encrypted with the same
  fail-closed envelope scheme; plaintext credential files are rejected.
- Agent-created workspace scratchpads (`workspace/`) and agent harness session
  files (`chats/*.pi.jsonl`) are covered by host/EBS full-disk encryption.
- Data in transit is protected with TLS for external traffic; production
  deployments enforce HTTPS.
- Backups are encrypted with the same app-level envelope before leaving the
  host and are access-controlled.
- Logs redact secrets; stack traces and API errors are sanitized.

## 6. Retention and Disposal

- Per-team retention is configured and enforced by the application
  (`bot/lib/data-retention.ts`): chat transcripts and summaries, executions,
  member logs, builder sessions, and usage analytics are purged on schedule.
- Memories, knowledge-base documents, and member workspaces are durable customer
  assets kept until operator deletion or DSAR erasure.
- Data-subject export and erasure (DSAR) are provided through the admin API and
  recorded in the encrypted privacy audit log.
- Backups are retained per the backup retention schedule and securely deleted
  when expired.
- Media and devices are sanitized or destroyed before disposal.

## 7. Access to Assets

Access follows the [Access Control Policy](access-control-policy.md). Assets
must be returned on termination and access revoked.

## 8. Data Quality and Integrity

Data is validated at API boundaries and database constraints; processing
integrity is monitored through automated tests, execution event records, and
error tracking.

## 9. Review

The inventory, classifications, and retention schedule are reviewed at least
annually and when business processes or subprocessors change.

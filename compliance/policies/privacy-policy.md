---
title: Privacy Policy
owner: Privacy Owner
approver: Management
version: 1.0
effective_date: 2026-12-24
last_reviewed: 2026-12-24
next_review: 2027-12-24
review_cadence: annual
---

# Privacy Policy (Internal Program)

> This is an internal privacy program policy. A customer-facing privacy notice
> must be published from it before launch; see section 4.

## 1. Purpose

Establish how Workforce24 collects, uses, retains, discloses, secures, and deletes
personal data, and how it honors data-subject rights, supporting SOC 2 Privacy
criteria P1–P8 and applicable privacy laws (e.g., GDPR, CCPA/CPRA).

## 2. Scope

Personal data processed in providing and operating the hosted Teams service,
including portal user accounts, member chat content, logs, memories, knowledge
documents, workflow inputs/outputs, and support communications.

## 3. Principles

- **Lawful basis and purpose limitation (P3):** personal data is collected for
  specified operational and contractual purposes and not used incompatibly.
- **Minimization:** collect and retain only what is needed.
- **Accuracy and quality (P7):** data is validated and can be corrected through
  subject requests.
- **Security (P8):** data is protected in line with the
  [Asset & Data Classification Policy](asset-data-classification-policy.md)
  and [Access Control Policy](access-control-policy.md).
- **Accountability:** this program, control matrix, and evidence are maintained
  under the [Information Security Policy](information-security-policy.md).

## 4. Notice and Choice (P1, P2, P6)

- Customers and their users receive notice of the categories of personal data
  processed, purposes, retention, disclosures to subprocessors, and rights.
  A public privacy notice is derived from the
  [customer-facing privacy notice](../privacy-notice.md) (draft pending legal
  review/placeholder completion) and must be published on the website and
  linked from the portal before customer onboarding.
- Where consent is the legal basis, consent is obtained and recorded, and
  withdrawal is supported.
- Customers select which AI providers/apps process their data; those providers
  and their purposes are listed in the subprocessor register.

## 5. Data Subject Rights and DSARs (P5, P6)

- **Access/portability (Art. 15/GDPR, CCPA right to know):**
  `POST /api/team/<id>/data-protection/dsar/export` exports a member's profile
  (without host paths), chats, logs, memories, knowledge text, executions,
  events, tasks, AI turns, and schedules as a structured JSON document.
- **Erasure (Art. 17/GDPR, CCPA right to delete):**
  `POST /api/team/<id>/data-protection/dsar/erase` deletes the member's
  runtime directory, SQLite rows, schedules, authored team memories, and member
  definition (with explicit confirmation).
- **Correction:** supported through member/profile update APIs and verified by
  the data owner.
- **Response SLA:** acknowledge within 5 business days and complete within 30
  days unless a legal extension applies. Requests are logged in
  [`../dsar-register.md`](../dsar-register.md).
- Portal user account data (name, username, email, MFA state) is handled
  through the account-admin API (`/api/auth/users`).
- Every DSAR export and erasure appends an entry to the encrypted appendix
  audit trail (`<state root>/data-protection/audit.ndjson`).

## 6. Retention and Disposal (P4)

Retention is enforced per team by the application (`bot/lib/data-retention.ts`):

| Category | Default retention |
| --- | --- |
| Chats and summaries | 90 days |
| Executions, events, tasks | 90 days |
| Member activity logs | 30 days |
| Builder sessions | 30 days |
| Usage analytics | 180 days |

Durable assets (memories, knowledge documents, workspaces) are kept until
deleted by the operator or erased via DSAR. Backups are retained per the
[Business Continuity & DR Policy](business-continuity-dr-policy.md).

## 7. Subprocessors and Disclosures (P6)

Subprocessors (AI providers, hosting, communications apps) are listed in the
[subprocessor register](../subprocessor-register.md) with purpose, data
categories, location, and DPA status. Disclosures occur only to provide the
service, comply with law, or with consent. Onward transfers use appropriate
safeguards (e.g., SCCs/DPF).

## 8. Privacy Incidents

Personal data breaches follow the
[breach-notification procedure](../runbooks/breach-notification.md) and
[Incident Response Policy](incident-response-policy.md).

## 9. Review and Training

Reviewed annually and on changes to law, subprocessors, or data flows.
Personnel complete privacy awareness training at onboarding and annually.

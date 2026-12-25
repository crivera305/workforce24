# Workforce24 Privacy Notice

> **Publication status: DRAFT — requires legal review, completion of bracketed
> fields, and publication on the public website/portal before customer
> onboarding.** This notice is derived from the internal
> [Privacy Policy](policies/privacy-policy.md) and
> [Data Map](data-map.md). Internal owner: Privacy Owner. Effective date:
> 2026-12-24 (draft).

## 1. Scope and Controller

This notice explains how **[Legal entity name]** ("Workforce24", "we", "us")
processes personal data in connection with the Workforce24 hosted Teams service,
portal, AI members, integrations, and related support (the "Service").

For customer content processed on behalf of a customer organization, the
customer is the controller and Workforce24 acts as a processor under our Data
Processing Agreement, except where we process account and service-operation data
as an independent controller. Contact: **[privacy contact email]** /
**[postal address]**.

## 2. Personal Data We Process

| Category | Examples | Source |
| --- | --- | --- |
| Account and authentication data | Name, username, email, role, password hash (never plaintext), MFA enrollment state and recovery codes, session metadata (IP, user agent, timestamps) | Customer administrators and portal users |
| Customer content | AI member chats, prompts and model responses, uploaded files and knowledge-base documents, memories, workflow inputs/outputs, schedule configuration, agent workspace files | Customer and its users |
| Usage and technical data | Token/cost usage metrics, workflow execution records, feature usage, application/security logs, IP address, request IDs, error diagnostics | Automatically when using the Service |
| Communications | Support requests, incident correspondence, and contact details | You or your organization |

Please do not submit sensitive personal data (such as government identifiers,
health data, or financial account numbers) unless your agreement with us
expressly permits it.

## 3. Purposes and Legal Bases

We process personal data to:

- **Provide and secure the Service** (authenticate users, run AI members and
  workflows, store content, prevent abuse, monitor availability and integrity) —
  performance of a contract and our legitimate interests in operating a secure
  service.
- **Support and improve the Service** (respond to requests, troubleshoot,
  aggregate usage analytics) — contract, legitimate interests, or consent where
  required.
- **Comply with law and enforce agreements** (audit logs, incident response,
  legal requests, billing) — legal obligation and legitimate interests.
- **Communicate** about service, security, and material changes — contract and
  legal obligation.

Where we rely on consent, you may withdraw it at any time without affecting
prior processing. Customers choose which AI model providers and app integrations
are enabled for their workspace; data is sent to those providers only to deliver
the requested feature.

## 4. AI Model Providers and Subprocessors

We use service providers (subprocessors) for AI model inference, hosting,
backups, observability, source control/CI, voice/TTS, and customer-enabled app
integrations (for example Slack, HubSpot, GitHub, ElevenLabs, Twilio, webhooks,
and browser automation). The current list, purposes, data categories, and
locations is maintained in our [Subprocessor Register](subprocessor-register.md)
and is made available to customers on request and published with this notice
before launch.

We do not allow subprocessors to use customer content to train their models
unless the applicable contract expressly permits it; confirm per-provider terms
before enabling a provider in production. We disclose personal data only to
provide the Service, comply with law, protect rights and safety, or with your
direction. Onward international transfers use appropriate safeguards such as
Standard Contractual Clauses or an adequacy mechanism.

## 5. Retention

We retain personal data only as long as needed for the purposes above or as
required by law. Application defaults per workspace (configurable by the
customer within permitted ranges):

| Category | Default retention |
| --- | --- |
| AI member chats and summaries | 90 days |
| Workflow executions, events, and tasks | 90 days |
| Member activity logs | 30 days |
| Builder sessions | 30 days |
| Usage analytics | 180 days |
| Memories, knowledge documents, workspaces | Until customer deletes them or submits an erasure request |
| Portal accounts and sessions | Account lifetime; sessions expire after 12 hours (30 minutes idle) and are revoked on logout/offboarding |
| Security/audit logs | At least 90 days; security event log default 180 days; privacy audit trail retained for audit/legal purposes |
| Backups | Per the backup retention policy configured for the deployment (default 14 archives) |

Customer content is deleted or returned on termination in accordance with the
customer agreement.

## 6. Security

We protect data with measures including AES-256-GCM encryption at rest for
customer data and credentials, TLS in transit where enabled, hashed passwords,
TOTP multi-factor authentication, role-based access control, session expiration
and revocation, encrypted backups with integrity verification, secret redaction
in logs, tamper-evident security event logging, and periodic restore and access
reviews. No method of transmission or storage is completely secure; we notify
affected parties of personal data breaches as required by law and our
[Breach Notification Runbook](runbooks/breach-notification.md).

## 7. Your Rights and Choices

Depending on your jurisdiction (e.g., GDPR, UK GDPR, CCPA/CPRA), you may have
the right to:

- access and receive a copy of your personal data;
- correct inaccurate data;
- delete personal data;
- restrict or object to processing, or withdraw consent;
- data portability;
- opt out of sale/sharing (we do not sell personal data) and non-discrimination;
- lodge a complaint with your supervisory authority.

**How to exercise rights:** Customers can export or erase AI member data
through the portal's data-protection controls or by contacting their workspace
administrator. Portal account data can be updated/deleted by an administrator.
You or your administrator may also contact us at **[privacy contact email]**.
We acknowledge requests within 5 business days and aim to complete them within
30 days, unless a lawful extension applies. We may verify your identity and
authority before acting. Authorized agents may submit requests with proof of
authorization.

## 8. Cookies and Local Storage

The portal uses strictly necessary/authentication cookies and session storage
(for example, a signed `HttpOnly` session cookie and short-lived OIDC/MFA
state/challenge tokens). We do not use advertising cookies or third-party
tracking pixels in the portal. Customer-enabled integrations may set their own
cookies if you visit third-party sites; see those providers' notices.

## 9. Children's Data

The Service is intended for business use and is not directed to children under
16. We do not knowingly collect children's personal data; contact us if you
believe it has been provided.

## 10. Changes and Contact

We will post updates to this notice with a new effective date and notify
customers of material changes through the Service or contract channels.
Questions or requests: **[privacy contact email]**, **[legal entity address]**.

## Publication checklist (internal — remove before publishing)

- [ ] Replace all bracketed placeholders (legal entity, contact, address).
- [ ] Legal review for applicable jurisdictions and lawful bases.
- [ ] Confirm executed DPAs, provider data-use/no-training terms, and transfer
      safeguards; align subprocessor list with production enablement.
- [ ] Remove this internal checklist and publish on website + link in portal.
- [ ] Archive published version/date in evidence per the
      [evidence calendar](evidence-calendar.md).

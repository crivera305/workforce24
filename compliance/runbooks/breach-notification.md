# Personal Data Breach Notification Procedure

Operational procedure supporting the
[Incident Response Policy](../policies/incident-response-policy.md) and
[Privacy Policy](../policies/privacy-policy.md).

## 1. Trigger and assessment

A personal data breach is a confirmed or suspected incident leading to
accidental or unlawful destruction, loss, alteration, unauthorized disclosure
of, or access to personal data (customer member data, portal user data, chat
logs, or supporting logs containing personal data).

On awareness:

1. The Incident Commander notifies the **Privacy Owner** immediately
   (S1/S2) or within one business day (S3/S4).
2. The Privacy Owner completes the breach assessment within **24 hours** of
   confirmation:
   - data categories and approximate number of data subjects/records
   - likely consequences and risk to individuals
   - containment status and whether data was encrypted/inaccessible
   - affected customers/teams and contractual obligations

## 2. Decision matrix

| Obligation | Trigger | Timeline | Owner |
| --- | --- | --- | --- |
| Supervisory authority (GDPR Art. 33) | Risk to rights and freedoms likely, unless unlikely | Within **72 hours** of awareness | Privacy Owner |
| Data subjects (GDPR Art. 34) | High risk to rights and freedoms | Without undue delay | Privacy Owner / Communications |
| US state breach laws / CCPA-CPRA | Statutory definitions/thresholds met (e.g., unencrypted personal info) | Per applicable state law, without unreasonable delay | Privacy Owner / Legal |
| Affected customers | Contract/DPA requirement (default target ≤ 72 hours of confirmation) | Per contract; sooner if required | Communications Lead |
| Law enforcement | Criminal activity / legal advice | As advised by counsel | Executive Sponsor |

All decisions—including a decision that notification is not required—are
documented with rationale in the incident record.

## 3. Content of notices

Customer and regulator notices include, to the extent known:

- date/time and duration of the incident and date of discovery
- description of what happened and root cause (if known)
- categories and approximate volume of data and data subjects affected
- likely consequences and measures taken/proposed to address and mitigate
- contact point for questions and remediation steps for customers
- next update schedule

Do not include unnecessary personal data or confidential details beyond what is
required.

## 4. Communication channels

- **Customers:** account security contact + in-app/email notice, using
  [`../templates/breach-notification-customer.md`](../templates/breach-notification-customer.md).
- **Regulators:** official reporting portal/email per jurisdiction; retain
  submission confirmations and copies.
- **Data subjects:** direct email where required and lawful.
- **Internal:** status updates in the incident channel; Management informed per
  severity table.

## 5. Documentation and record-keeping

Record in the incident register/record:

- the facts of the breach, its effects, and remedial action taken
- the assessment rationale and notification decision
- copies of all notices sent and acknowledgments received
- remediation actions and follow-up with affected parties

## 6. Post-incident

The Privacy Owner reviews root cause with the Incident Commander and ensures
corrective actions are tracked, the privacy notice/subprocessor register is
updated if needed, and lessons are added to training and testing.

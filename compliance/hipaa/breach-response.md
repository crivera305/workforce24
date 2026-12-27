# HIPAA Breach Response Procedure

This procedure implements 45 CFR 164.400–414 (Breach Notification Rule) and
164.308(a)(6) (security incident procedures). It supplements the general
[Incident Response Runbook](../runbooks/incident-response.md) and
[Breach Notification Runbook](../runbooks/breach-notification.md).

## 1. Detect and contain

Follow the general incident response runbook. When an incident may involve
unsecured protected health information (ePHI), immediately notify the Breach
Response Lead, HIPAA Privacy Officer, and HIPAA Security Officer. Preserve
evidence and do not send unauthorized notices without Privacy Officer approval.

## 2. Four-factor breach risk assessment

There is a "breach" when unsecured ePHI is acquired, accessed, used, or
disclosed without authorization, unless we demonstrate a low probability that
the PHI has been compromised. Document the four-factor assessment in
[the breach risk assessment template](templates/breach-risk-assessment.md):

1. **Nature and extent of the PHI involved**, including identifiers and the
   likelihood PHI could be re-identified.
2. **The unauthorized person, or entity, who impermissibly used or received the
   PHI.**
3. **Whether the PHI was actually acquired or viewed.**
4. **The extent to which the risk to the PHI has been mitigated.**

The Privacy Officer signs the final breach determination and records it in
[the breach log](evidence/breach-log.md).

## 3. Notification deadlines and recipients

| Scenario | Recipient | Deadline | Reference |
| --- | --- | --- | --- |
| Any breach affecting affected individuals | Affected individuals (written notice by first-class mail or e-mail if agreed; substitute notice if unavailable) | Without unreasonable delay and no later than **60 days** after discovery | 45 CFR 164.404 |
| Breach affecting **500 or more** individuals | HHS Secretary (contemporaneously with individual notice) | **60 days** after discovery | 45 CFR 164.408 |
| Breach affecting fewer than 500 individuals | HHS Secretary (annual log of breaches) | By March 1 of the following calendar year | 45 CFR 164.408(c) |
| Breach affecting **500 or more residents** of a state or jurisdiction | Prominent media serving the state or jurisdiction | Without unreasonable delay and no later than **60 days** after discovery | 45 CFR 164.406 |
| Breach by a business associate / subprocessor | Notify the covered entity without unreasonable delay and no later than **60 days** after discovery | **60 days** after discovery | 45 CFR 164.410 |

Where a different law requires a shorter deadline (for example state breach
notification laws, GDPR, or contractual notice periods), follow the shortest
applicable deadline.

## 4. Notice content

Individual notice must include, in plain language: a brief description of what
happened including the date of breach and date of discovery; the types of PHI
involved; steps individuals should take to protect themselves; what we are
doing to investigate, mitigate, and protect against further breaches; and
contact procedures including a toll-free telephone number, email address,
website, or postal address. Use
[the customer breach notification template](../templates/breach-notification-customer.md)
as a starting point and have the Privacy Officer approve the final text.

## 5. Documentation and retention

Log every incident and breach assessment in
[the breach log](evidence/breach-log.md), including incidents determined not to
be breaches, the documented risk assessment, all notifications sent (who, when,
method), and remediation. Retain breach documentation for **six years** after
discovery or the date last effective, whichever is later, per the
[HIPAA Records Retention Policy](policies/hipaa-records-retention-policy.md).

## 6. Annual exercise

Run an annual tabletop exercise covering severity classification, the
four-factor risk assessment, notification deadlines, roles, and evidence
capture. Record the outcomes in the Super Admin HIPAA readiness page and the
[HIPAA evidence calendar](evidence-calendar.md).

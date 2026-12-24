# Tabletop Scenario — 2027-Q1: Credential Compromise and Possible Data Access

**Duration:** 75–90 minutes  
**Facilitator:** Security Owner  
**Scribe:** Assigned at start  
**Objective:** Exercise detection, triage, containment, breach assessment, and
customer/regulator notification for a credential compromise involving customer
data.

## Ground rules

- Blameless; focus on process and system improvements.
- Use only the facts provided by the facilitator; ask clarifying questions.
- Do not send real notifications or rotate real credentials during the exercise.
- Record decisions and timestamps in the incident timeline template.

## Initial alert (T+0)

The monitoring channel receives a Se
ntry alert for a spike in `403 RBAC forbidden` events followed by successful
`GET /api/team/1/members` and `POST /api/team/1/team-settings/secrets`
requests from an unfamiliar IP address outside business hours. Logs show the
requests used an active portal session belonging to a `team_admin` account.
The deployment uses HTTPS behind a reverse proxy with `TEAMS_TRUST_PROXY=1`.

The on-call engineer notices the account owner recently reported a phishing
email asking them to "re-authenticate to Teams".

## Inject 1 — Triage (T+15)

- The admin account is in use from two locations simultaneously.
- The attacker viewed the team settings, rotated a webhook secret, and created
  a new portal user with the `member` role.
- No execution logs show unexpected workflow runs yet.
- Customer chats/memories are encrypted at rest; backup jobs completed last
  night and are stored offsite.

**Facilitator questions:**

1. What severity and who is the Incident Commander?
2. What immediate containment steps do you take, in what order?
3. What evidence do you preserve before disabling the account?
4. Do you notify anyone internally? In what timeframe?

## Inject 2 — Scope and data involvement (T+35)

- Session logs show the attacker downloaded a list of team members (names,
  descriptions) and accessed team settings including provider configuration.
- The attacker also called the DSAR export endpoint for one member. The export
  request appears to have returned 200 and completed.
- The session was created after the phishing email; MFA was previously enabled
  on the account, but the attacker enrolled a new TOTP factor after a
  password reset via a phishing link.

**Facilitator questions:**

1. Is this a personal data breach? What data categories are affected?
2. What is the scope of affected teams/members? How do you determine it?
3. Which secrets/keys must be rotated? (consider team secrets, webhook
   secrets, provider keys, proxy config, portal sessions, MFA factors)
4. What containment ensures the attacker loses access without destroying
   evidence?
5. What is your breach-notification decision and timeline? (GDPR 72h? Customer
   contracts? State law?)

## Inject 3 — Escalation and recovery (T+55)

- The attacker created a new API token/provider key before being locked out.
- A backup from last night exists; the current state may be modified.
- The team asks whether to restore from backup, clean the affected accounts, or
  both.
- A customer emails asking whether their data is safe; a regulator portal asks
  for an incident reference.

**Facilitator questions:**

1. What eradication/recovery sequence and verification do you execute?
2. How do you confirm no persistence remains (new users, sessions, webhooks,
   schedules, plugins)?
3. Who drafts and approves customer notifications and regulatory filings?
4. What is your post-incident review plan and evidence checklist?

## Hot-wash discussion

- Detection speed and alert quality: what signals were missing?
- Was the phishing/account-takeover path prevented by existing controls
  (MFA reset flow, session revocation, admin alerting)?
- Were roles, contact roster, templates, and runbook accessible and clear?
- Was DSAR export access appropriately restricted/alerted?
- What changes to policies, runbooks, tests, or controls are needed?
- Capture corrective actions with owner and due date.

## Debrief outputs

- Completed incident timeline (template) and decisions
- Exercise record (`YYYY-QN-tabletop-record.md`)
- Corrective actions tracked in tickets/risk register
- Updates to runbook/policy/controls assigned and closed

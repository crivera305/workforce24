# Incident Response Tabletop Exercises

The [Incident Response Policy](../policies/incident-response-policy.md)
requires an incident-response tabletop at least annually. This folder holds
the exercise plan, scenario, participant record, findings, and tracked
corrective actions.

## Cadence

- **Frequency:** at least annually; repeat after major architecture, provider,
  or data-flow changes, or after a significant incident if needed.
- **Duration:** 60–90 minutes.
- **Participants:** Incident Commander, Security Owner, Engineering Lead,
  Operations Lead, Privacy Owner, Communications Lead, Management sponsor.
  One facilitator and one scribe (can be participants).
- **Owner:** Security Owner.

## Facilitated exercise flow

1. **Setup (5 min):** ground rules (blameless, no real customer data),
   confirm roles and communication channels.
2. **Scenario injection (10 min):** facilitator reads the initial alert and
   facts; participants ask clarifying questions that the facilitator answers
   from the scenario guide.
3. **Inject rounds (40 min):** facilitator introduces escalating facts and asks
   the team to decide on triage/severity, containment, evidence preservation,
   customer/internal communications, and notification decisions.
4. **Hot wash (15 min):** what went well, what was unclear or slow, what
   controls/runbooks/templates need updates.
5. **Follow-up (10 min):** assign corrective actions, owners, due dates; file
   the completed record.

## Scenario library

- [2027-Q1 — Credential compromise and possible data access](2027-Q1-tabletop-scenario.md)

## Exercise record template

Create `YYYY-QN-tabletop-record.md` in this folder with:

- Date/time, facilitator, scribe, participants (roles), scenario used
- Decisions made and timestamps (severity, containment, notifications)
- What went well / what needed improvement
- Corrective actions (owner, due date, ticket/risk ID)
- Artifacts updated (runbook, policy, alerting, templates)
- Management review/sign-off

## Status

| Exercise | Planned date | Facilitator | Status | Record |
| --- | --- | --- | --- | --- |
| 2027-Q1 Credential compromise tabletop | 2027-01-31 (target) | Security Owner | **Planned — requires human participation** | _To be created after exercise_ |

> **Note:** The Q1 2027 scenario is ready to run, but an exercise must actually
> be facilitated with the team and recorded; scheduling and participation are
> human actions. A DR/backup restore exercise is tracked in
> [`../evidence/restore-test-log.md`](../evidence/restore-test-log.md).

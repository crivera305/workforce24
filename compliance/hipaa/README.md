# Web24 HIPAA Readiness Program

This directory contains the HIPAA-specific governance artifacts used by the
Super Admin HIPAA readiness page (`/admin/compliance/hipaa`) and the HIPAA API
(`/api/hipaa`). It reuses the shared SOC 2 technical controls, encrypted UI
records, live environment checks, and platform settings.

> **Disclaimer:** This is an internal readiness program, not a legal opinion or
> an OCR certification. HIPAA has no certification; compliance depends on
> operating safeguards, executing business associate agreements, and retaining
> evidence for six years.

## Program index

- [Control mapping](controls.json) and [control matrix](control-matrix.md) —
  HIPAA controls mapped to 45 CFR Part 164 and cross-referenced to shared SOC 2
  controls.
- [Policy approvals](approvals.md) — management sign-off log for the HIPAA
  policy set.
- [Roles and responsibilities](roles-and-responsibilities.md) — HIPAA Security
  Officer, Privacy Officer, and supporting role owners.
- [HIPAA policies](policies/hipaa-security-rule-policy.md) — Security Rule,
  Privacy, Breach Notification, BAA, and Records Retention policies.
- [Risk analysis](risk-analysis.md) — ePHI risk analysis and management plan
  template.
- [BAA register](baa-register.md) — subprocessor and customer business
  associate agreement tracking.
- [Breach response procedure](breach-response.md) and
  [risk assessment template](templates/breach-risk-assessment.md) — four-factor
  assessment, 60-day individual notice, HHS, and media notification rules.
- [Notice of Privacy Practices](privacy-notice.md) — draft NPP and publication
  checklist.
- [HIPAA evidence calendar](evidence-calendar.md) — recurring evidence cadence
  and six-year retention schedule.
- [Breach log](evidence/breach-log.md) — incident and breach determination
  record.

## Relationship to the SOC 2 program

Most technical safeguards (identity, RBAC, MFA, encryption, audit logging,
session timeouts, encrypted backups, restore drills) are implemented once and
evaluated by shared live checks. HIPAA adds its own policy set, risk analysis,
BAA tracking, breach notification workflow, Notice of Privacy Practices, and
six-year documentation retention requirement. See
[the SOC 2 compliance program](../README.md), the
[shared data map](../data-map.md), and the
[shared subprocessor register](../subprocessor-register.md).

## Recording progress

Super Admins record HIPAA approvals, role assignments, BAA execution, evidence
checklist progress, and task completions on `/admin/compliance/hipaa`. Records
are stored encrypted at rest under the state root; no repository edits are
required. Policies and checklists remain the reference artifacts in this
directory.

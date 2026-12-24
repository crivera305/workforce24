# Release and Change Log

Record production releases and material configuration changes for CC8.1 change
management evidence. Every change must link to an approved ticket/PR with
independent review, CI verification, security scans, rollback notes, and
post-deploy verification.

## Release record template

- **Release/version:** <!-- git tag or deployment ID -->
- **Date (UTC):**
- **Commit SHA / artifact digest:**
- **Author / changer:**
- **Independent reviewer / approver:**
- **Change ticket / PR:**
- **Summary and risk assessment:**
- **Security/privacy/availability impact:**
- **Automated gates:** `npm run verify` (typecheck + tests), `npm run scan`
  (secrets + dependency audit) — link CI run/output.
- **Rollback plan:** previous version/commit and restore procedure if data changed.
- **Post-deploy verification:** `/api/health`, metrics/error check, smoke test.
- **Emergency change?** (Y/N; if Y record retrospective review within 1 business day and link incident.)

## Release log

| Date (UTC) | Version / commit | Summary | Author | Approver | Gates (verify/scan) | Rollback verified | Post-deploy check | Ticket / CI link |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-24 | Repository change set (see git log) | SOC 2 P0/P1 remediation: identity MFA/RBAC/sessions/SSO, fail-closed webhooks, at-rest encryption + retention/DSAR, governance/risk/policy suite, incident response, encrypted backups/DR, centralized security events/alerting, key rotation, CI + secret/dependency scans, SLO/alert rules, access-review tooling | Engineering Lead | _Pending management approval in [approvals.md](../approvals.md)_ | `npm run verify` (122+ test files), `npm run scan` (0 secret findings, high/critical audit gate) | Backup restore drill validated in tests; server rollback = previous commit | _Complete on first production deployment_ | _Attach PR/CI link on merge_ |

## Notes

- Hosted CI gates are defined in `.github/workflows/verify.yml`; enable branch
  protection requiring the `verify` job and independent review before merge.
  Where hosted CI is not used, retain local command output with the PR.
- Production deployments must verify `/api/health` and check logs/metrics after
  rollout; record the check in the table above.

# Disaster Recovery Runbook

Recovery procedures for loss of the production host, state volume corruption,
data deletion/ransomware, key compromise, or extended subservice outage.
Companion to the [Business Continuity & DR Policy](../policies/business-continuity-dr-policy.md)
and [Backup & Restore Runbook](backup-and-restore.md).

## Objectives

- **RPO:** ≤ 24 hours (daily backups; tighten to ≤ 1 hour via more frequent
  scheduled backups if required).
- **RTO:** ≤ 4 hours for single-node recovery from a verified backup.
- Platform dependencies: Node 22 container image, `TEAMS_SECRETS_KEY`, offsite
  backup store, access to repository/version control, and provider credentials.

## Scenario A — Production host or state volume lost

1. **Declare incident.** Open S1/S2 incident; assign Incident Commander and
   Scribe; notify Management, Privacy Owner (if customer data may be exposed),
   and Communications Lead.
2. **Provision replacement host** from the container image/version control at
   the last known-good release (`git checkout <release SHA>` or documented
   image tag).
3. **Retrieve the latest verified backup** from offsite storage and a copy of
   the master key from the separate key location.
4. **Verify before restore:**
   ```bash
   npm run backup:verify -- --archive /recovery/teams-backup-<ts>.tmbak
   ```
5. **Restore runtime state** into an empty `/state` volume:
   ```bash
   npm run backup:restore -- --archive /recovery/teams-backup-<ts>.tmbak --target /state
   ```
   Restore team config from the mounted storage backup (`--restore-config`,
   target `/team-config` in Docker) or re-provision from a template.
6. **Start the service** with `TEAMS_SECRETS_KEY`, `TEAMS_UI_USERNAME`,
   `TEAMS_UI_PASSWORD`, and environment configuration.
7. **Validate:** `/api/health` returns ok; login works; sample team/member/chat
   and execution load; logs contain no decryption errors; `npm run backup:drill`
   passes on the restored host; check retention/scheduler jobs.
8. **Monitor** for 24 hours; verify backup jobs resume and write offsite.
9. **Communicate** per the breach-notification matrix if data exposure/loss
   occurred; update the incident record and schedule post-incident review.

## Scenario B — Corrupted or deleted runtime database

1. Stop the service or put affected teams into maintenance.
2. Preserve the damaged database for investigation (`cp runtime.db
   runtime.db.corrupt-<ts>`).
3. Restore the latest backup (or restore only the affected team snapshot by
   extracting the archive in a temp directory and copying back the encrypted
   `runtime.db` snapshot while the service is stopped).
4. Run `PRAGMA integrity_check` and verify sample data; restart and monitor.
   Note any data created after the last backup will be missing (RPO).

## Scenario C — Accidental deletion or DSAR error

1. Stop automated retention/purge jobs if needed to prevent further loss.
2. Restore the affected team/member files from the latest backup into a
   staging directory, then copy only the required files back while the service
   is stopped, or restore the whole state.
3. Reconcile with the encrypted privacy audit log
   (`<state root>/data-protection/audit.ndjson`) to understand what occurred.
4. Document in an incident record and post-incident review.

## Scenario D — Master key lost or compromised

- **Compromised:** treat as S1. Rotate `TEAMS_SECRETS_KEY`, re-encrypt state
  and credentials with the new key, rotate all team/provider credentials and
  webhook secrets, then follow incident response.
- **Lost:** encrypted state is unrecoverable without the key. Restore the key
  from the separate controlled backup location. If no key copy exists, data
  cannot be recovered; rebuild from the team-config snapshot/seed templates and
  notify affected customers per contract.

## Scenario E — Extended subservice outage (AI/app provider)

1. Confirm the outage via provider status/incident feeds.
2. Notify affected customers if SLA/availability commitments are impacted.
3. Enable fallback providers where configured; pause schedules that depend on
   the unavailable provider.
4. Resume and reconcile failed/pending executions after service restoration;
   document in incident record.

## Post-recovery checklist

- [ ] Service healthy and authenticated access verified
- [ ] Sample customer data and SQLite integrity verified
- [ ] Encrypted backups resumed and offsite copy refreshed
- [ ] Incident register/timeline and notifications completed
- [ ] Post-incident review and tracked corrective actions
- [ ] Restore test log updated and RPO/RTO validated

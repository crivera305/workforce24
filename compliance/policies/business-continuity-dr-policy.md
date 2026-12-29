---
title: Business Continuity & Disaster Recovery Policy
owner: Operations Lead
approver: Management
version: 1.0
effective_date: 2026-12-24
last_reviewed: 2026-12-24
next_review: 2027-12-24
review_cadence: annual
---

# Business Continuity & Disaster Recovery Policy

## 1. Purpose

Define availability commitments, backup requirements, restore testing, and
disaster-recovery procedures for the Teams control plane and customer data.

## 2. Scope

Production infrastructure, runtime state (`<state root>`), SQLite runtime
databases, committed team configuration, secrets/keys, and dependent
subservices.

## 3. Recovery Objectives

| Metric | Target |
| --- | --- |
| **RPO** (maximum acceptable data loss) | 24 hours for scheduled daily backups; 1 hour recommended for higher-tier deployments |
| **RTO** (time to restore service) | 4 hours for single-node restore from latest verified backup |
| **Backup retention** | 14 daily backups minimum (configurable, with offsite copy) |
| **Restore test cadence** | Monthly verification/drill; at least one full restore test per quarter |

## 4. Backups

- **What is backed up:** the full runtime state root, including encrypted
  customer data stores, team secrets (encrypted envelopes), portal
  accounts/sessions, schedules, builder sessions, and a consistent SQLite
  snapshot of every runtime database (`VACUUM INTO`). Team configuration
  mounted at `TEAMS_TEAM_ROOT` (`~/.local/state/teams-app-config`; Docker
  `/team-config`) is included as a config snapshot; the repository ships only
  `teams-app/team-seeds/` starter templates.
- **How:** `scripts/backup.ts` (`npm run backup`) produces a single
  AES-256-GCM encrypted archive (`TMDATA01` envelope) with an internal manifest
  and per-file SHA-256 checksums. Archive files are written atomically with mode
  `0600`.
- **Automation:** backups are scheduled daily via cron/systemd/container job or
  the opt-in `TEAMS_BACKUP_INTERVAL_MS` loop in the UI server when
  `TEAMS_BACKUP_DIR` is configured. Failed backups alert the on-call channel.
- **Storage:** at least one copy is stored outside the production host/volume
  (offsite or separate account) with restricted access and encryption at rest.
  Backups inherit encryption from the application envelope.
- **Key custody:** the master key (`TEAMS_SECRETS_KEY`) is NOT stored inside
  the backup archive. A copy must be kept in a separate access-controlled
  secrets manager/location; otherwise backups cannot be decrypted. Key
  fingerprints are recorded in the restore runbook to verify the right key.
- **Retention:** backup files are pruned to the configured retention count and
  expired copies are securely deleted.

## 5. Restore Testing

- Monthly: run `npm run backup:verify` against the latest archive and a restore
  drill (`npm run backup:drill`) that restores into a temporary directory,
  verifies checksums, and runs `PRAGMA integrity_check` on restored SQLite
  databases.
- Quarterly: perform a documented restore into a clean environment and validate
  application startup, authentication, and a sample of customer data.
- Results are recorded in [`../evidence/restore-test-log.md`](../evidence/restore-test-log.md).
  Failed tests trigger an incident and remediation.

## 6. Disaster Recovery

The [DR runbook](../runbooks/dr-runbook.md) covers:

- loss of the production host or state volume
- corrupted runtime database
- accidental data deletion or ransomware
- loss/rotation of encryption keys
- unavailable AI/app subservice providers

Recovery steps restore code/config from version control, provision a clean
host, restore the latest verified backup, verify key custody, start the
service, validate health and data integrity, and notify customers as required.

## 7. Availability Controls

- Health checks and process supervision/restart policies.
- Monitoring and alerting for service availability and failed backups.
- Capacity and dependency monitoring reviewed at least quarterly.
- Single-node loss is recovered via backup/restore; optional warm standby or
  managed hosting may reduce RTO further.

## 8. Testing and Review

Tabletop DR exercise at least annually; backup configuration, RPO/RTO, and
restore procedure reviewed annually and after material architecture changes.

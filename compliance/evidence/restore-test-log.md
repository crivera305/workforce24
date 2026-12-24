# Restore Test Log

Record every backup verification, restore drill, and full restore test here.
Failed tests must trigger an incident and remediation follow-up.

## Test procedure

```bash
cd teams-app
# monthly verification + drill (restores to a temp directory and checks DB integrity)
npm run backup:verify -- --archive <path>
npm run backup:drill -- --archive <path>

# quarterly full restore into a clean environment
npm run backup:restore -- --archive <path> --target /path/to/empty-state --restore-config --config-target /path/to/team-config
```

See [`../runbooks/backup-and-restore.md`](../runbooks/backup-and-restore.md)
for full commands, offsite storage, and key custody requirements.

## Log

| Date (UTC) | Test type | Archive | Backup created | Verification | Restore result | SQLite integrity | App smoke test | Duration | Runner | Findings / actions |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| _No runs recorded yet_ | | | | | | | | | | |

## Required cadence

| Test | Frequency | Owner |
| --- | --- | --- |
| Backup verification (`backup:verify`) | Monthly | Operations Lead |
| Restore drill (`backup:drill`) | Monthly | Operations Lead |
| Full restore into clean environment + smoke test | Quarterly | Operations Lead |
| DR exercise / tabletop | Annual | Operations Lead / Security Owner |

## Acceptance criteria

- `backup:verify` passes: archive decrypts, manifest and every entry checksum
  match.
- `backup:drill` passes: restored SQLite databases report `ok` from
  `PRAGMA integrity_check`, and restored file count matches manifest.
- Full restore: service starts with the matching `TEAMS_SECRETS_KEY`,
  `/api/health` is ok, sign-in works, sample team/member/chat/execution data
  loads, no decryption errors in logs.
- Recorded duration confirms RTO ≤ 4 hours and backup age confirms RPO target.

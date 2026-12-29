# Backup & Restore Runbook

Operational companion to the
[Business Continuity & DR Policy](../policies/business-continuity-dr-policy.md).

## 0. Objectives

- **RPO:** ≤ 24 hours with daily scheduled backups (set a shorter
  `TEAMS_BACKUP_INTERVAL_MS` or cron cadence where the contract requires it).
- **RTO:** ≤ 4 hours to restore service from the latest verified backup on a
  replacement host using the [DR runbook](dr-runbook.md).

## 1. What is protected

The encrypted backup archive (`*.tmbak`) contains:

- full runtime state root (`<state root>`): encrypted customer data stores,
  team secrets, portal accounts/sessions, schedules, memories, knowledge,
  chats, logs, builder sessions, member workspaces and harness sessions
  (symlinks are skipped and reported in `warnings`) — or, for `--team <id>`
  backups, only `<state root>/team/<id>/` and
  `<state root>/data-protection/teams/<id>/`
- consistent SQLite snapshots of every runtime database discovered under the
  state root (`VACUUM INTO`; WAL/SHM and raw `.db` files are replaced by the
  snapshot)
- team configuration snapshot from mounted storage (`TEAMS_TEAM_ROOT`,
  default `~/.local/state/teams-app-config`; Docker `/team-config`) under
  `team-config/` (team-scoped backups include only `team-config/<id>/`)
- `manifest.json` with `scope` (`instance` | `team`), `team_id` for scoped
  backups, timestamps, entry list/sizes/modes, and per-file SHA-256 checksums

The entire archive is compressed (tar) and encrypted with an AES-256-GCM
`TMDATA01` envelope derived from `TEAMS_SECRETS_KEY` (domain-separated data
key). The archive file is written with mode `0600`.

## 2. Prerequisites and key custody

```bash
cd teams-app
npm run secrets:init   # only if you do not already have TEAMS_SECRETS_KEY
```

- **The master key is not included in backups.** Store a copy of
  `TEAMS_SECRETS_KEY` (or `TEAMS_SECRETS_KEY_FILE`) in a separate
  access-controlled secret manager/location. Without it, backups cannot be
  decrypted. Record the key fingerprint (`key_fingerprint` from
  `/api/data-protection/status`) next to recovery procedures.
- **Rotation:** rotate keys with `npm run key:rotate` following the
  [key rotation runbook](key-rotation.md). Rotation creates a pre-rotation
  old-key backup and a fresh post-rotation new-key backup; older archives still
  require the old key until retired.
- `TEAMS_STATE_ROOT` defaults to `~/.local/state/teams-app` (or `/state` in
  Docker). The backup path must be writable by the service user.
- State root files must be readable; unreadable files are reported in
  `warnings` and listed in the manifest result.

## 3. Create a backup

```bash
# from teams-app/
npm run backup                          # default: <state root>/backups, keep 14
npm run backup -- --output /backups --keep 30 --label nightly
npm run backup -- --team <team-id>      # one team only (runtime state + team config)
# from Docker:
docker compose run --rm teams-app npm run backup -- --output /state/backups
```

Options:

- `--output <dir>` (default `TEAMS_BACKUP_DIR` or `<state root>/backups`)
- `--keep <n>` prune older backups in the output directory after success
  (default 14; 0 disables pruning)
- `--label <name>` optional label included in the filename/manifest
- `--team <id>` back up one team only (its runtime state and team
  configuration; other teams are excluded)
- `--no-config` omit the team configuration snapshot

Team-scoped backups default to the label `team-<id>` and fail if the team is
not present in the state root or team config root.

Output: `teams-backup-<UTC timestamp>[-label].tmbak` with a SHA-256 sidecar
`.sha256` for integrity verification.

### Automated scheduling

Choose one:

1. **Cron / systemd timer (recommended):** run daily, for example:

   ```cron
   15 2 * * * cd /app/teams-app && TEAMS_BACKUP_DIR=/backups npm run backup >> /var/log/teams-backup.log 2>&1
   ```

   Ship `/backups` to offsite/object storage with encryption and restricted
   access. Alert on non-zero exit or missing fresh backup.

2. **Built-in loop:** set `TEAMS_BACKUP_DIR` and optionally
   `TEAMS_BACKUP_INTERVAL_MS` (default 86400000 = 24h, minimum 300000) on the
   UI server. Backups also run on startup when `TEAMS_BACKUP_DIR` is set.

## 4. Verify a backup

```bash
npm run backup:verify -- --archive /backups/teams-backup-20261224T020000Z.tmbak
```

This decrypts the archive with the configured key, validates the tar/manifest,
and recomputes SHA-256 for every entry. It also checks SQLite snapshots for
required headers (full integrity check is done in the restore drill).

## 5. Restore a backup

Stop the Teams UI server first.

```bash
# restore into a fresh/empty state directory
npm run backup:restore -- --archive /backups/teams-backup-20261224T020000Z.tmbak --target /state

# overwrite an existing target (destructive; requires --force)
npm run backup:restore -- --archive /backups/...tmbak --target /state --force

# also restore mounted team config (Docker: TEAMS_TEAM_ROOT=/team-config)
npm run backup:restore -- --archive /backups/...tmbak --target /state \
  --restore-config --config-target /team-config --force

# team-scoped archive into a live multi-team instance (other teams untouched)
npm run backup:restore -- --archive /backups/teams-backup-...-team-<id>.tmbak \
  --target /state --team <id> --restore-config --config-target /team-config
```

Restore validates every entry name (no absolute paths/traversal) and checksum
before writing, preserves file modes, writes atomically, and refuses to write
into a non-empty target unless `--force` is set. `--verify-only` performs
validation without writing.

Team-scoped archives (`scope: "team"`, `team_id: "<id>"`) may restore into a
live state/config root that already contains other teams. The restore only
touches that team's `team/<id>/`, `data-protection/teams/<id>/`, and
`team-config/<id>/` paths; other teams are never modified. If the target team
already has non-empty state or config, the restore is refused unless `--force`
is set (which replaces only that team). Pass `--team <id>` to assert that the
archive belongs to the expected team; a mismatch fails closed.

After restore:

1. Confirm `TEAMS_SECRETS_KEY` matches the key fingerprint in the manifest;
   otherwise decryption of restored data fails closed.
2. Restart the service, verify `/api/health`, sign in, open a sample team,
   member, chat, and execution, and check logs for decryption errors.
3. Run the restore drill (below) if not already part of the restore.

## 6. Restore drill (monthly verification)

```bash
npm run backup:drill                    # latest backup in default/backup dir
npm run backup:drill -- --archive /backups/teams-backup-...tmbak
```

The drill restores the archive into a fresh temporary directory, verifies
entry checksums, runs `PRAGMA integrity_check` on every restored SQLite
database, and cleans up. Record the result in
[`../evidence/restore-test-log.md`](../evidence/restore-test-log.md) with date,
archive name, runner, result, duration, and any findings.

## 7. Backup retention and disposal

- Preserve at least 14 daily backups (`--keep 14`) plus an offsite copy; adjust
  to contractual requirements.
- Expired backups are deleted by the prune step; ensure offsite lifecycle rules
  match.
- Backups contain personal data; access is restricted to authorized operators
  and backup copies inherit the security controls of production.

## 8. Troubleshooting

| Symptom | Cause / action |
| --- | --- |
| `Cannot decrypt data` | Wrong `TEAMS_SECRETS_KEY` or tampered archive; use the key matching the recorded fingerprint |
| `No secrets encryption key configured` | Set `TEAMS_SECRETS_KEY`/`TEAMS_SECRETS_KEY_FILE` |
| `Refusing to restore into non-empty target` | Use an empty directory or pass `--force` after confirming |
| `Refusing to restore team ... over existing state/config` | Team-scoped restore into an existing team requires `--team <id>` and `--force` after confirming |
| `Archive is for team "<x>", not "<y>"` | `--team` does not match the archive's `team_id`; use the matching id |
| Backup missing recent changes | Verify `TEAMS_STATE_ROOT` points at the production state volume; check cron/loop logs |
| Result has `warnings` | Inspect skipped files (e.g., unreadable or symlinks) and fix permissions |

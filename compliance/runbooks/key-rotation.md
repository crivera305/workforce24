# Master Key Rotation Runbook

Rotate the master key (`TEAMS_SECRETS_KEY` / `TEAMS_SECRETS_KEY_FILE`) at least
annually and immediately on suspected compromise. The rotation tool re-encrypts
all app-managed encrypted state under the state root (secrets envelopes,
customer data files, SQLite encrypted columns, encrypted NDJSON/audit lines)
with the new key, verifies every unit decrypts with the new key, and writes a
pre-rotation backup plus a fresh post-rotation backup.

**Controls:** ACC-06, OPS-01, OPS-04 · **Owner:** Security Owner · **Evidence:**
[`../evidence/key-custody-log.md`](../evidence/key-custody-log.md)

## 1. Prerequisites

- Schedule a change record (or declare an incident if rotating for compromise).
- Stop the Teams UI server before rotating; do not run concurrent backups.
- Keep the **old** key available in `TEAMS_SECRETS_KEY` /
  `TEAMS_SECRETS_KEY_FILE` for the command.
- Generate a new 32-byte key outside the state root:
  `openssl rand -base64 32`
- Ensure sufficient disk space for the pre-rotation and post-rotation backup
  archives, and that `TEAMS_BACKUP_DIR` (or `--backup-dir`) points to an
  access-controlled/offsite location.
- Confirm current key fingerprints in `/api/data-protection/status` or
  `npm run key:rotate -- --dry-run`.

## 2. Preflight (no writes)

```bash
cd teams-app
export TEAMS_SECRETS_NEW_KEY="<new base64/hex key>"
npm run key:rotate -- --dry-run
```

The dry run validates every encrypted unit is decryptable with the old or new
key and reports counts (`files_reencrypted`, `sqlite_rows_reencrypted`,
`secret_envelopes`, `field_lines`, `skipped_backups`) plus warnings. Fix any
errors before proceeding. Plaintext workspace/harness files are skipped (they
remain covered by host-disk encryption).

## 3. Apply rotation

```bash
cd teams-app
npm run key:rotate -- --new-key "$TEAMS_SECRETS_NEW_KEY" --backup-dir /backups
```

The command:

1. Creates a pre-rotation `.tmbak` backup encrypted with the old key (unless
   `--no-backup`).
2. Re-encrypts encrypted units atomically and transactionally (resumable if
   interrupted; re-running skips already-rotated units).
3. Verifies all state can be decrypted with the new key (`verified: true`).
4. Appends `encryption.key_rotated` to the encrypted data-protection audit
   trail using the new key.
5. Creates a fresh `post-key-rotation` backup encrypted with the new key and
   prints new key fingerprints and next steps.

If the command fails before `verified: true`, stop and restore the pre-rotation
backup with the old key via
[`backup-and-restore.md`](backup-and-restore.md), or fix the error and re-run
(the operation is resumable while both keys are known). Record the failure and
actions in the incident register if compromise is suspected.

## 4. Cut over and verify

1. Update the secret manager/environment (`TEAMS_SECRETS_KEY` or the secret
   file referenced by `TEAMS_SECRETS_KEY_FILE`, and container secrets) to the
   **new** key. Remove the old key from runtime configuration.
2. Start the server and verify:
   - `GET /api/health` returns ok;
   - sign-in works, existing sessions/credentials decrypt;
   - `/api/team/<id>/data-protection/status` shows the new
     `key_fingerprint`;
   - `npm run backup:verify -- --archive <post-key-rotation archive>` and
     `npm run backup:drill -- --archive <post-key-rotation archive>` pass with
     the new key.
3. Update the recovery copy in the offline/secret-manager key vault so it holds
   the new key; record the new fingerprint in the restore/DR documentation.

## 5. Old key and backup retirement

- Existing `.tmbak` archives (including the pre-rotation backup) are **not**
  rewritten and still require the **old** key. Retain the old key in restricted
  custody only until those archives expire or are replaced by new-key backups
  per retention, then destroy the old key and record destruction.
- Never store keys inside the state root or git checkout.

## 6. Record keeping

Append an entry to
[`../evidence/key-custody-log.md`](../evidence/key-custody-log.md) with date,
operator, old/new key IDs and fingerprints, reason, backup archive paths,
verification results, old-key destruction date, and approver. For suspected
compromise, open an incident and review sessions/credentials for revocation.

## Key custody rules

- Master keys live in a managed secret manager or encrypted vault outside the
  state root; production hosts read them at runtime via environment/secret file.
- Maintain an offline/access-restricted recovery copy with break-glass access
  and audit logging.
- No key material is ever written to logs, tickets, chat, or git.
- Test recovery at least annually (restore drill with the current key).

import { readFileSync } from "node:fs";
import { createBackup } from "../bot/lib/backup.js";
import { appendDataProtectionAudit } from "../bot/lib/data-protection-audit.js";
import { rotateStateKeys } from "../bot/lib/key-rotation.js";
import { parseSecretsKeyMaterial } from "../bot/lib/secrets-store.js";

function usage(): void {
  console.log(`Usage: npm run key:rotate -- [options]

Re-encrypt all app-managed encrypted state under the state root with a new
master key. Stop the UI server before rotating and keep the old key available
until verification succeeds.

Options:
  --new-key <material>       New 32-byte key (base64 or hex). Alternatively set
                             TEAMS_SECRETS_NEW_KEY or TEAMS_SECRETS_NEW_KEY_FILE.
  --dry-run                  Preflight/validate only; do not write any files.
  --backup-dir <dir>         Directory for pre/post-rotation backups
                             (default: TEAMS_BACKUP_DIR or <state root>/backups)
  --no-backup                Do not create the pre-rotation backup (not recommended)
  --no-post-backup           Do not create a fresh post-rotation backup
  -h, --help                 Show this help

The old key is read from the currently configured TEAMS_SECRETS_KEY /
TEAMS_SECRETS_KEY_FILE. After success, update the secret manager/environment to
the new key. Existing .tmbak archives are not rewritten and still require the
old key; retain the old key until those archives expire or are replaced.
`);
}

function argValue(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`Missing value for ${flag}.`);
  return value;
}

const args = process.argv.slice(2);
if (args.includes("-h") || args.includes("--help")) {
  usage();
  process.exit(0);
}

try {
  let rawNewKey = argValue(args, "--new-key") ?? process.env.TEAMS_SECRETS_NEW_KEY;
  let source = "TEAMS_SECRETS_NEW_KEY";
  if (!rawNewKey) {
    const keyFile = argValue(args, "--new-key-file") ?? process.env.TEAMS_SECRETS_NEW_KEY_FILE;
    if (keyFile) {
      rawNewKey = readFileSync(keyFile.trim(), "utf8");
      source = keyFile.trim();
    }
  }
  if (!rawNewKey) {
    throw new Error(
      "New key is required. Pass --new-key <base64|hex>, or set TEAMS_SECRETS_NEW_KEY or TEAMS_SECRETS_NEW_KEY_FILE.",
    );
  }
  const newKey = parseSecretsKeyMaterial(rawNewKey, source);
  const dryRun = args.includes("--dry-run");
  const backupDir = argValue(args, "--backup-dir");
  const rotation = rotateStateKeys({
    newKey,
    dryRun,
    backupDir,
    skipBackup: args.includes("--no-backup"),
  });

  let postBackup: ReturnType<typeof createBackup> | null = null;
  if (!dryRun) {
    // Switch this process to the new key so the audit entry and fresh backup use it.
    process.env.TEAMS_SECRETS_KEY = newKey.toString("base64");
    delete process.env.TEAMS_SECRETS_KEY_FILE;
    try {
      appendDataProtectionAudit({
        action: "encryption.key_rotated",
        subject_type: "encryption_key",
        subject_id: rotation.new_key_id,
        details: {
          old_key_id: rotation.old_key_id,
          new_key_id: rotation.new_key_id,
          old_data_fingerprint: rotation.old_data_fingerprint,
          new_data_fingerprint: rotation.new_data_fingerprint,
          files_reencrypted: rotation.files_reencrypted,
          sqlite_rows_reencrypted: rotation.sqlite_rows_reencrypted,
          secret_envelopes: rotation.secret_envelopes,
          field_lines: rotation.field_lines,
          backup_archive: rotation.backup_archive,
        },
      });
    } catch (err) {
      console.error(
        JSON.stringify({
          warning: `Key rotation completed but audit logging failed: ${err instanceof Error ? err.message : String(err)}`,
        }),
      );
    }
    if (!args.includes("--no-post-backup") && !args.includes("--no-backup")) {
      postBackup = createBackup({
        outputDir: backupDir,
        label: "post-key-rotation",
        keep: 0,
      });
    }
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        rotation,
        post_backup: postBackup
          ? {
              archive_path: postBackup.archive_path,
              sha256: postBackup.sha256,
              key_fingerprint: postBackup.key_fingerprint,
            }
          : null,
        next_steps: dryRun
          ? ["Re-run without --dry-run to apply the rotation."]
          : [
              "Update TEAMS_SECRETS_KEY / TEAMS_SECRETS_KEY_FILE (or the secret manager) to the new key.",
              "Restart the UI server and run npm run backup:verify && npm run backup:drill against a new-key backup.",
              "Retain the old key only until pre-rotation .tmbak archives are replaced/expired, then destroy it.",
            ],
      },
      null,
      2,
    ),
  );
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  console.error(JSON.stringify({ ok: false, error: message }, null, 2));
  process.exit(1);
}

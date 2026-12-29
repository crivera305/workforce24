import {
  listBackups,
  resolveLatestBackup,
  restoreBackup,
  runRestoreDrill,
  verifyBackup,
} from "../bot/lib/backup.js";
import { appendDataProtectionAudit } from "../bot/lib/data-protection-audit.js";

function usage(): void {
  console.log(`Usage: npm run backup:restore -- --archive <file> --target <state-dir> [options]
       npm run backup:verify -- --archive <file>
       npm run backup:drill [--archive <file>] [--backup-dir <dir>]

Options:
  --archive <file>       Backup archive (.tmbak) to verify/restore
  --backup-dir <dir>     Backup directory used for --latest/--drill/list (default: TEAMS_BACKUP_DIR or <state root>/backups)
  --latest               Use the newest archive in the backup directory
  --target <dir>         Target state root for restore
  --restore-config       Also restore the team-config snapshot
  --config-target <dir>  Target config root for --restore-config
  --team <id>            Assert a team-scoped archive belongs to this team id
  --force                Overwrite files in a non-empty target (or existing team clone)
  --verify-only          Verify archive integrity without writing files
  --drill                Restore into a temp directory, check SQLite, then clean up
  --list                 List available backups in the backup directory
  -h, --help             Show this help`);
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
  const backupDir = argValue(args, "--backup-dir");
  if (args.includes("--list")) {
    console.log(JSON.stringify({ ok: true, backups: listBackups(backupDir) }, null, 2));
    process.exit(0);
  }

  let archivePath = argValue(args, "--archive");
  if (!archivePath && (args.includes("--latest") || args.includes("--drill"))) {
    archivePath = resolveLatestBackup(backupDir);
  }
  if (!archivePath) throw new Error("--archive <file> or --latest is required.");

  if (args.includes("--verify-only")) {
    const verified = verifyBackup(archivePath);
    console.log(JSON.stringify({ ok: true, verification: verified }, null, 2));
    process.exit(0);
  }

  if (args.includes("--drill")) {
    const drill = runRestoreDrill({ archivePath });
    try {
      appendDataProtectionAudit({
        action: "backup.drill_completed",
        subject_type: "backup",
        subject_id: drill.archive_path,
        details: {
          ok: drill.ok,
          duration_ms: drill.duration_ms,
          file_count: drill.file_count,
          restored_sqlite: drill.restored_sqlite,
        },
      });
    } catch {
      // Audit logging is best-effort.
    }
    console.log(JSON.stringify({ ok: true, drill }, null, 2));
    process.exit(0);
  }

  const targetStateRoot = argValue(args, "--target");
  if (!targetStateRoot) throw new Error("--target <state-dir> is required for restore.");
  const restoreConfig = args.includes("--restore-config");
  const targetConfigRoot = argValue(args, "--config-target");
  const teamId = argValue(args, "--team");
  const restored = restoreBackup({
    archivePath,
    targetStateRoot,
    restoreConfig,
    targetConfigRoot,
    teamId,
    force: args.includes("--force"),
  });
  try {
    appendDataProtectionAudit({
      action: "backup.restored",
      subject_type: "backup",
      subject_id: restored.archive_path,
      details: {
        target_state_root: restored.target_state_root,
        target_config_root: restored.target_config_root,
        scope: restored.scope,
        team_id: restored.team_id,
        restored_files: restored.restored_files,
        restored_config_files: restored.restored_config_files,
        restored_sqlite: restored.restored_sqlite,
      },
    });
  } catch {
    // Audit logging is best-effort.
  }
  console.log(JSON.stringify({ ok: true, restore: restored }, null, 2));
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  console.error(JSON.stringify({ ok: false, error: message }, null, 2));
  process.exit(1);
}

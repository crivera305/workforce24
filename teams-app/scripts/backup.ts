import { createBackup } from "../bot/lib/backup.js";
import { appendDataProtectionAudit } from "../bot/lib/data-protection-audit.js";

function usage(): void {
  console.log(`Usage: npm run backup -- [options]

Options:
  --output <dir>    Backup output directory (default: TEAMS_BACKUP_DIR or <state root>/backups)
  --keep <n>        Keep newest n backups in the output directory (default: 14; 0 disables pruning)
  --label <name>    Optional label added to the archive filename
  --team <id>       Back up one team only (its runtime state + committed configuration)
  --no-config       Do not include the committed team configuration snapshot
  -h, --help        Show this help`);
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
  const outputDir = argValue(args, "--output");
  const label = argValue(args, "--label");
  const teamId = argValue(args, "--team");
  const keepRaw = argValue(args, "--keep");
  const keep = keepRaw === undefined ? undefined : Number(keepRaw);
  if (keep !== undefined && (!Number.isFinite(keep) || keep < 0)) {
    throw new Error("--keep must be a non-negative number.");
  }
  const result = createBackup({
    outputDir,
    label,
    teamId,
    keep,
    configRoot: args.includes("--no-config") ? null : undefined,
  });
  try {
    appendDataProtectionAudit({
      action: "backup.created",
      subject_type: "backup",
      subject_id: result.archive_path,
      details: {
        created_at: result.created_at,
        scope: result.scope,
        team_id: result.team_id,
        sha256: result.sha256,
        size_bytes: result.size_bytes,
        file_count: result.file_count,
        sqlite_snapshots: result.sqlite_snapshots,
        config_included: result.config_included,
        warnings: result.warnings.length,
        pruned: result.pruned.length,
        key_fingerprint: result.key_fingerprint,
      },
    });
  } catch {
    // Audit logging is best-effort for the CLI; backup already succeeded.
  }
  console.log(JSON.stringify({ ok: true, ...result }, null, 2));
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  console.error(JSON.stringify({ ok: false, error: message }, null, 2));
  process.exit(1);
}

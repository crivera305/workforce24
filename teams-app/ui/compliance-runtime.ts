import { listBackups, runRestoreDrill, type RestoreDrillResult } from "../bot/lib/backup.js";
import {
  ComplianceRecordsStore,
  type ComplianceRecordsSnapshot,
  type ComplianceRecordsUpdateResult,
  type ComplianceTaskRecord,
} from "../bot/lib/compliance-records.js";
import { appendDataProtectionAudit } from "../bot/lib/data-protection-audit.js";
import {
  PlatformSettingsStore,
  type EffectivePlatformSettings,
  type PlatformSettingsUpdateResult,
} from "../bot/lib/platform-settings.js";
import { setSecurityAlertRoutingOverride } from "../bot/lib/security-events.js";
import type { UiAuthConfig } from "./auth.js";
import type {
  BackupLoopStatus,
  BackupRunSummary,
  BackupScheduler,
  BackupSchedulerConfig,
} from "./backup-scheduler.js";

export type ComplianceActor = {
  id?: string | null;
  username?: string | null;
  role?: string | null;
};

export type ComplianceDrillResult = {
  drill: RestoreDrillResult;
  record: ComplianceTaskRecord;
};

export type ComplianceRuntime = {
  store: PlatformSettingsStore;
  getSettings(): EffectivePlatformSettings & { stored: boolean; updated_at: string | null; default_backup_directory: string };
  updateSettings(patch: unknown): PlatformSettingsUpdateResult;
  applyToRuntime(): void;
  configureBackups(): BackupLoopStatus;
  runBackupNow(): BackupRunSummary;
  backupStatus(): BackupLoopStatus;
  getRecords(): ComplianceRecordsSnapshot;
  updateRecords(patch: unknown): ComplianceRecordsUpdateResult;
  runBackupDrill(input?: { actor?: ComplianceActor; taskId?: string }): ComplianceDrillResult;
};

export type ComplianceRuntimeDeps = {
  env?: NodeJS.ProcessEnv;
  stateRootDir?: string;
  authConfig?: UiAuthConfig;
  backupScheduler: BackupScheduler;
  now?: () => Date;
};

export function backupSchedulerConfigFromSettings(
  settings: EffectivePlatformSettings,
): BackupSchedulerConfig {
  return {
    enabled: Boolean(settings.backup_enabled && settings.backup_directory.trim()),
    outputDir: settings.backup_directory.trim(),
    intervalMs: Math.max(300_000, Math.round(settings.backup_interval_hours * 3_600_000)),
    keep: settings.backup_keep,
  };
}

export function createComplianceRuntime(deps: ComplianceRuntimeDeps): ComplianceRuntime {
  const store = new PlatformSettingsStore({
    ...(deps.env ? { env: deps.env } : {}),
    ...(deps.stateRootDir ? { stateRootDir: deps.stateRootDir } : {}),
    ...(deps.now ? { now: deps.now } : {}),
  });
  const recordsStore = new ComplianceRecordsStore({
    ...(deps.stateRootDir ? { stateRootDir: deps.stateRootDir } : {}),
    ...(deps.now ? { now: deps.now } : {}),
  });
  let drillBusy = false;

  const applyToRuntime = (): void => {
    const { settings } = store.load();
    if (deps.authConfig) {
      deps.authConfig.requireMfaForAdmins = settings.admin_mfa_required;
    }
    setSecurityAlertRoutingOverride({
      webhookUrl: settings.security_alert_webhook,
      minSeverity: settings.security_alert_min_severity,
    });
  };

  const configureBackups = (): BackupLoopStatus => {
    const { settings } = store.load();
    return deps.backupScheduler.configure(backupSchedulerConfigFromSettings(settings));
  };

  return {
    store,
    getSettings() {
      const snapshot = store.load();
      return {
        ...snapshot.settings,
        stored: snapshot.stored,
        updated_at: snapshot.updated_at,
        default_backup_directory: snapshot.default_backup_directory,
      };
    },
    updateSettings(patch) {
      const result = store.update(patch);
      applyToRuntime();
      configureBackups();
      return result;
    },
    applyToRuntime,
    configureBackups,
    runBackupNow() {
      return deps.backupScheduler.runNow();
    },
    backupStatus() {
      return deps.backupScheduler.getStatus();
    },
    getRecords() {
      return recordsStore.load();
    },
    updateRecords(patch) {
      return recordsStore.update(patch);
    },
    runBackupDrill(input = {}) {
      if (drillBusy) throw new Error("A restore drill is already running.");
      const { settings } = store.load();
      const backupDir = settings.backup_directory.trim();
      const archives = backupDir ? listBackups(backupDir) : [];
      if (archives.length === 0) {
        throw new Error(
          `No encrypted backup archive is available${backupDir ? ` in ${backupDir}` : ""}. Run a backup first.`,
        );
      }
      drillBusy = true;
      try {
        const drill = runRestoreDrill({ backupDir });
        const nowDate = (deps.now ?? (() => new Date()))();
        const completedAt = nowDate.toISOString().slice(0, 10);
        const sqliteSummary = drill.restored_sqlite.length
          ? drill.restored_sqlite.map((entry) => `${entry.path}=${entry.integrity}`).join(", ")
          : "no SQLite databases";
        const record: ComplianceTaskRecord = {
          status: "done",
          completed_by: input.actor?.username || input.actor?.id || "",
          completed_at: completedAt,
          evidence_link: drill.archive_path,
          notes: `Restore drill passed for ${drill.file_count} file${drill.file_count === 1 ? "" : "s"} in ${drill.duration_ms}ms (${sqliteSummary}).`,
        };
        const taskId = input.taskId && /^[a-z0-9][a-z0-9-]*$/.test(input.taskId)
          ? input.taskId
          : "ops-drill";
        recordsStore.update({ tasks: { [taskId]: record } });
        try {
          appendDataProtectionAudit({
            action: "backup.drill_completed",
            subject_type: "backup",
            subject_id: drill.archive_path,
            ...(input.actor ? { actor: input.actor } : {}),
            details: {
              ok: drill.ok,
              duration_ms: drill.duration_ms,
              file_count: drill.file_count,
              restored_sqlite: drill.restored_sqlite,
              recorded_at: nowDate.toISOString(),
            },
          });
        } catch {
          // Audit logging is best-effort; the drill and record already succeeded.
        }
        return { drill, record };
      } finally {
        drillBusy = false;
      }
    },
  };
}

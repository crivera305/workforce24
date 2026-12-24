import { basename } from "node:path";
import { createBackup } from "../bot/lib/backup.js";
import { appendDataProtectionAudit } from "../bot/lib/data-protection-audit.js";
import { captureError, logger, metrics } from "../bot/lib/observability/index.js";

export type BackupLoopStatus = {
  enabled: boolean;
  output_dir?: string;
  interval_ms?: number;
  keep?: number;
  last_run_at?: string | null;
  last_result?: "success" | "failure" | null;
  last_error?: string | null;
};

export type BackupSchedulerConfig = {
  enabled: boolean;
  outputDir: string;
  intervalMs: number;
  keep: number;
};

export type BackupRunSummary = {
  file_name: string;
  archive_path: string;
  size_bytes: number;
  file_count: number;
  created_at: string;
  sha256: string;
  pruned_count: number;
};

export type BackupScheduler = {
  /** Replace the active schedule. Runs an initial backup when newly enabled or the directory changes. */
  configure(config: BackupSchedulerConfig | null): BackupLoopStatus;
  /** Run a backup immediately (manual trigger). Throws when disabled, busy, or the backup fails. */
  runNow(): BackupRunSummary;
  getStatus(): BackupLoopStatus;
  stop(): void;
};

const MIN_INTERVAL_MS = 300_000;
const INITIAL_DELAY_MS = 1_500;

export function createBackupScheduler(): BackupScheduler {
  let current: BackupSchedulerConfig | null = null;
  let initialTimer: NodeJS.Timeout | null = null;
  let intervalTimer: NodeJS.Timeout | null = null;
  let busy = false;
  let lastRunAt: string | null = null;
  let lastResult: "success" | "failure" | null = null;
  let lastError: string | null = null;

  const clearTimers = (): void => {
    if (initialTimer) {
      clearTimeout(initialTimer);
      initialTimer = null;
    }
    if (intervalTimer) {
      clearInterval(intervalTimer);
      intervalTimer = null;
    }
  };

  const execute = (trigger: "startup" | "interval" | "manual"): BackupRunSummary => {
    if (!current || !current.enabled || !current.outputDir) {
      throw new Error("Encrypted backups are not enabled.");
    }
    if (busy) {
      throw new Error("A backup is already running.");
    }
    busy = true;
    try {
      const result = createBackup({ outputDir: current.outputDir, keep: current.keep });
      lastRunAt = new Date().toISOString();
      lastResult = "success";
      lastError = null;
      metrics.backupRunsTotal.inc({ trigger, status: "success" });
      metrics.backupLastSuccessTimestampSeconds.set(Math.floor(Date.now() / 1000));
      logger.info("Encrypted backup completed", {
        component: "ui.backup",
        event: "backup.completed",
        trigger,
        archive: result.archive_path,
        size_bytes: result.size_bytes,
        file_count: result.file_count,
        sqlite_snapshots: result.sqlite_snapshots.length,
        config_included: result.config_included,
        warnings: result.warnings.length,
        pruned: result.pruned.length,
        sha256: result.sha256,
      });
      try {
        appendDataProtectionAudit({
          action: "backup.created",
          subject_type: "backup",
          subject_id: result.archive_path,
          details: {
            trigger,
            created_at: result.created_at,
            sha256: result.sha256,
            size_bytes: result.size_bytes,
            file_count: result.file_count,
            sqlite_snapshots: result.sqlite_snapshots.length,
            config_included: result.config_included,
            warnings: result.warnings.length,
            pruned: result.pruned.length,
            key_fingerprint: result.key_fingerprint,
          },
        });
      } catch {
        // Audit logging is best-effort here; backup already succeeded.
      }
      return {
        file_name: basename(result.archive_path),
        archive_path: result.archive_path,
        size_bytes: result.size_bytes,
        file_count: result.file_count,
        created_at: result.created_at,
        sha256: result.sha256,
        pruned_count: result.pruned.length,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      metrics.backupRunsTotal.inc({ trigger, status: "failure" });
      captureError(err, {
        component: "ui.backup",
        message: "Encrypted backup failed",
        trigger,
      });
      logger.error("Encrypted backup failed", {
        component: "ui.backup",
        event: "backup.failed",
        trigger,
        error: message,
      });
      if (trigger === "manual") {
        lastRunAt = new Date().toISOString();
        lastResult = "failure";
        lastError = message;
      }
      throw err;
    } finally {
      busy = false;
    }
  };

  const scheduledRun = (trigger: "startup" | "interval"): void => {
    if (busy) {
      logger.warn("Backup skipped because a previous backup is still running", {
        component: "ui.backup",
        trigger,
      });
      return;
    }
    try {
      execute(trigger);
    } catch {
      // Already logged, captured, and counted by execute().
      lastRunAt = new Date().toISOString();
      lastResult = "failure";
    }
  };

  const toStatus = (): BackupLoopStatus => {
    if (!current || !current.enabled || !current.outputDir) {
      return {
        enabled: false,
        last_run_at: lastRunAt,
        last_result: lastResult,
        last_error: lastError,
      };
    }
    return {
      enabled: true,
      output_dir: current.outputDir,
      interval_ms: current.intervalMs,
      keep: current.keep,
      last_run_at: lastRunAt,
      last_result: lastResult,
      last_error: lastError,
    };
  };

  return {
    configure(config) {
      const previous = current;
      clearTimers();
      if (!config || !config.enabled || !config.outputDir) {
        current = config && config.enabled ? config : null;
        return toStatus();
      }
      const intervalMs = Math.max(
        MIN_INTERVAL_MS,
        Number.isFinite(config.intervalMs) ? config.intervalMs : 24 * 60 * 60 * 1000,
      );
      const keep = Number.isFinite(config.keep) && config.keep >= 0 ? Math.floor(config.keep) : 14;
      current = { enabled: true, outputDir: config.outputDir, intervalMs, keep };

      const newlyActive =
        !previous || !previous.enabled || previous.outputDir !== current.outputDir;
      if (newlyActive) {
        initialTimer = setTimeout(() => {
          initialTimer = null;
          scheduledRun("startup");
        }, INITIAL_DELAY_MS);
        initialTimer.unref?.();
      }
      intervalTimer = setInterval(() => scheduledRun("interval"), intervalMs);
      intervalTimer.unref?.();
      return toStatus();
    },
    runNow() {
      return execute("manual");
    },
    getStatus: toStatus,
    stop() {
      clearTimers();
    },
  };
}

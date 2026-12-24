import { existsSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { stateRoot as defaultStateRoot } from "./paths.js";
import { readSecretJson, writeSecretJson } from "./secrets-store.js";
import {
  SECURITY_EVENT_SEVERITIES,
  type SecurityEventSeverity,
} from "./security-events.js";

/**
 * Platform-wide compliance and operations settings managed from the Super
 * Admin UI (SOC 2 readiness page). Stored encrypted at rest as a secret
 * envelope under `<state root>/platform-settings.json`.
 *
 * Environment variables provide the initial defaults; once saved from the UI,
 * the persisted values take precedence so operators can change them without
 * restarting the container or editing env files.
 */

export const PLATFORM_SETTINGS_VERSION = 1;
export const DEFAULT_BACKUP_INTERVAL_HOURS = 24;
export const DEFAULT_BACKUP_KEEP = 14;
export const MIN_BACKUP_INTERVAL_HOURS = 0.1;
export const MAX_BACKUP_INTERVAL_HOURS = 168;
export const MAX_BACKUP_KEEP = 365;
const MAX_WEBHOOK_URL_LENGTH = 2048;
const MAX_BACKUP_DIR_LENGTH = 1024;

export type EffectivePlatformSettings = {
  admin_mfa_required: boolean;
  security_alert_webhook: string;
  security_alert_min_severity: SecurityEventSeverity;
  backup_enabled: boolean;
  backup_directory: string;
  backup_interval_hours: number;
  backup_keep: number;
};

export type StoredPlatformSettings = EffectivePlatformSettings & {
  version: number;
  updated_at: string;
};

export type PlatformSettingsSnapshot = {
  settings: EffectivePlatformSettings;
  stored: boolean;
  updated_at: string | null;
  path: string;
  default_backup_directory: string;
};

export type PlatformSettingsStoreOptions = {
  env?: NodeJS.ProcessEnv;
  stateRootDir?: string;
  path?: string;
  now?: () => Date;
};

export type PlatformSettingsUpdateResult = PlatformSettingsSnapshot & {
  previous: EffectivePlatformSettings;
};

const ALLOWED_SETTING_KEYS = new Set([
  "admin_mfa_required",
  "security_alert_webhook",
  "security_alert_min_severity",
  "backup_enabled",
  "backup_directory",
  "backup_interval_hours",
  "backup_keep",
]);

function truthy(value: unknown): boolean {
  const raw = String(value ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

function isSeverity(value: unknown): value is SecurityEventSeverity {
  return typeof value === "string" && (SECURITY_EVENT_SEVERITIES as string[]).includes(value);
}

function roundHours(value: number): number {
  return Math.round(value * 100) / 100;
}

export function defaultPlatformSettingsPath(stateRootDir: string = defaultStateRoot): string {
  return join(stateRootDir, "platform-settings.json");
}

/** Effective defaults derived from the deployment environment. */
export function platformSettingsDefaults(
  env: NodeJS.ProcessEnv = process.env,
  stateRootDir: string = defaultStateRoot,
): EffectivePlatformSettings {
  const envBackupDir = String(env.TEAMS_BACKUP_DIR ?? "").trim();
  const rawSeverity = String(env.TEAMS_SECURITY_ALERT_MIN_SEVERITY ?? "").trim().toLowerCase();
  const intervalText = String(env.TEAMS_BACKUP_INTERVAL_MS ?? "").trim();
  const intervalRaw = intervalText ? Number(intervalText) : Number.NaN;
  const intervalHours =
    Number.isFinite(intervalRaw) && intervalRaw >= 300_000
      ? Math.min(
          MAX_BACKUP_INTERVAL_HOURS,
          Math.max(MIN_BACKUP_INTERVAL_HOURS, roundHours(intervalRaw / 3_600_000)),
        )
      : DEFAULT_BACKUP_INTERVAL_HOURS;
  const keepText = String(env.TEAMS_BACKUP_KEEP ?? "").trim();
  const keepRaw = keepText ? Number(keepText) : Number.NaN;
  const keep =
    Number.isFinite(keepRaw) && keepRaw >= 0
      ? Math.min(MAX_BACKUP_KEEP, Math.floor(keepRaw))
      : DEFAULT_BACKUP_KEEP;
  return {
    admin_mfa_required: truthy(env.TEAMS_REQUIRE_MFA_FOR_ADMINS),
    security_alert_webhook: String(env.TEAMS_SECURITY_ALERT_WEBHOOK ?? "").trim(),
    security_alert_min_severity: isSeverity(rawSeverity) ? rawSeverity : "high",
    backup_enabled: Boolean(envBackupDir),
    backup_directory: envBackupDir || join(stateRootDir, "backups"),
    backup_interval_hours: intervalHours,
    backup_keep: keep,
  };
}

export function validateWebhookUrl(raw: string): string {
  const url = String(raw ?? "").trim();
  if (!url) return "";
  if (url.length > MAX_WEBHOOK_URL_LENGTH) {
    throw new Error(`security_alert_webhook must be at most ${MAX_WEBHOOK_URL_LENGTH} characters.`);
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("security_alert_webhook must be a valid http:// or https:// URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("security_alert_webhook must use http:// or https://.");
  }
  if (!parsed.hostname) {
    throw new Error("security_alert_webhook must include a hostname.");
  }
  return url;
}

export function validateBackupDirectory(raw: string): string {
  const dir = String(raw ?? "").trim();
  if (!dir) return "";
  if (dir.length > MAX_BACKUP_DIR_LENGTH) {
    throw new Error(`backup_directory must be at most ${MAX_BACKUP_DIR_LENGTH} characters.`);
  }
  if (/[\0\r\n]/.test(dir)) {
    throw new Error("backup_directory contains invalid characters.");
  }
  if (!isAbsolute(dir)) {
    throw new Error("backup_directory must be an absolute path (for example /state/backups).");
  }
  const parts = dir.split("/");
  if (parts.includes("..") || parts.includes(".")) {
    throw new Error("backup_directory must not contain relative path segments.");
  }
  const resolved = resolve(dir);
  if (resolved === "/" || resolved === "") {
    throw new Error("backup_directory cannot be the filesystem root.");
  }
  return resolved;
}

function validateIntervalHours(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (
    !Number.isFinite(parsed) ||
    parsed < MIN_BACKUP_INTERVAL_HOURS ||
    parsed > MAX_BACKUP_INTERVAL_HOURS
  ) {
    throw new Error(
      `backup_interval_hours must be between ${MIN_BACKUP_INTERVAL_HOURS} and ${MAX_BACKUP_INTERVAL_HOURS} hours.`,
    );
  }
  return roundHours(parsed);
}

function validateKeep(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0 || parsed > MAX_BACKUP_KEEP) {
    throw new Error(`backup_keep must be a whole number between 0 and ${MAX_BACKUP_KEEP}.`);
  }
  return parsed;
}

/** Validate a partial settings update and merge it over the current values. */
export function normalizePlatformSettingsPatch(
  patch: unknown,
  base: EffectivePlatformSettings,
): EffectivePlatformSettings {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new Error("Settings must be a JSON object.");
  }
  const obj = patch as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_SETTING_KEYS.has(key)) {
      throw new Error(`Unknown compliance setting "${key}".`);
    }
  }
  const next: EffectivePlatformSettings = { ...base };

  if ("admin_mfa_required" in obj) {
    if (typeof obj.admin_mfa_required !== "boolean") {
      throw new Error("admin_mfa_required must be a boolean.");
    }
    next.admin_mfa_required = obj.admin_mfa_required;
  }

  if ("security_alert_webhook" in obj) {
    const raw = obj.security_alert_webhook;
    if (raw !== null && typeof raw !== "string") {
      throw new Error("security_alert_webhook must be a string (or null to disable).");
    }
    next.security_alert_webhook = validateWebhookUrl(String(raw ?? ""));
  }

  if ("security_alert_min_severity" in obj) {
    const raw = String(obj.security_alert_min_severity ?? "").trim().toLowerCase();
    if (!isSeverity(raw)) {
      throw new Error("security_alert_min_severity must be one of info, medium, high, critical.");
    }
    next.security_alert_min_severity = raw;
  }

  if ("backup_enabled" in obj) {
    if (typeof obj.backup_enabled !== "boolean") {
      throw new Error("backup_enabled must be a boolean.");
    }
    next.backup_enabled = obj.backup_enabled;
  }

  if ("backup_directory" in obj) {
    if (typeof obj.backup_directory !== "string") {
      throw new Error("backup_directory must be a string.");
    }
    next.backup_directory = validateBackupDirectory(obj.backup_directory);
  }

  if ("backup_interval_hours" in obj) {
    next.backup_interval_hours = validateIntervalHours(obj.backup_interval_hours);
  }

  if ("backup_keep" in obj) {
    next.backup_keep = validateKeep(obj.backup_keep);
  }

  if (next.backup_enabled && !next.backup_directory.trim()) {
    throw new Error("backup_directory is required when encrypted backups are enabled.");
  }
  return next;
}

function sanitizeStoredSettings(
  raw: Record<string, unknown>,
  defaults: EffectivePlatformSettings,
): EffectivePlatformSettings {
  const next: EffectivePlatformSettings = { ...defaults };
  if (typeof raw.admin_mfa_required === "boolean") {
    next.admin_mfa_required = raw.admin_mfa_required;
  }
  if (typeof raw.security_alert_webhook === "string") {
    try {
      next.security_alert_webhook = validateWebhookUrl(raw.security_alert_webhook);
    } catch {
      // Ignore an invalid stored value and keep the env default.
    }
  }
  if (isSeverity(raw.security_alert_min_severity)) {
    next.security_alert_min_severity = raw.security_alert_min_severity;
  }
  if (typeof raw.backup_enabled === "boolean") {
    next.backup_enabled = raw.backup_enabled;
  }
  if (typeof raw.backup_directory === "string") {
    try {
      next.backup_directory = validateBackupDirectory(raw.backup_directory);
    } catch {
      // Ignore an invalid stored value and keep the default.
    }
  }
  if (raw.backup_interval_hours !== undefined) {
    try {
      next.backup_interval_hours = validateIntervalHours(raw.backup_interval_hours);
    } catch {
      // Ignore invalid stored value.
    }
  }
  if (raw.backup_keep !== undefined) {
    try {
      next.backup_keep = validateKeep(raw.backup_keep);
    } catch {
      // Ignore invalid stored value.
    }
  }
  if (next.backup_enabled && !next.backup_directory.trim()) {
    next.backup_directory = defaults.backup_directory;
  }
  return next;
}

export class PlatformSettingsStore {
  private readonly opts: PlatformSettingsStoreOptions;

  constructor(opts: PlatformSettingsStoreOptions = {}) {
    this.opts = opts;
  }

  private env(): NodeJS.ProcessEnv {
    return this.opts.env ?? process.env;
  }

  private stateRootDir(): string {
    return this.opts.stateRootDir ?? defaultStateRoot;
  }

  get path(): string {
    return this.opts.path ?? defaultPlatformSettingsPath(this.stateRootDir());
  }

  defaults(): EffectivePlatformSettings {
    return platformSettingsDefaults(this.env(), this.stateRootDir());
  }

  load(): PlatformSettingsSnapshot {
    const defaults = this.defaults();
    const path = this.path;
    if (!existsSync(path)) {
      return {
        settings: defaults,
        stored: false,
        updated_at: null,
        path,
        default_backup_directory: defaults.backup_directory,
      };
    }
    const raw = readSecretJson<Record<string, unknown>>(path);
    const settings = sanitizeStoredSettings(raw, defaults);
    const updatedAt = typeof raw.updated_at === "string" ? raw.updated_at : null;
    return {
      settings,
      stored: true,
      updated_at: updatedAt,
      path,
      default_backup_directory: defaults.backup_directory,
    };
  }

  update(patch: unknown): PlatformSettingsUpdateResult {
    const current = this.load();
    let prepared = patch;
    if (patch && typeof patch === "object" && !Array.isArray(patch)) {
      const obj = { ...(patch as Record<string, unknown>) };
      if (
        obj.backup_enabled === true &&
        !("backup_directory" in obj) &&
        !current.settings.backup_directory.trim()
      ) {
        obj.backup_directory = current.default_backup_directory;
      }
      prepared = obj;
    }
    const next = normalizePlatformSettingsPatch(prepared, current.settings);
    const now = (this.opts.now ?? (() => new Date()))().toISOString();
    const stored: StoredPlatformSettings = {
      version: PLATFORM_SETTINGS_VERSION,
      updated_at: now,
      ...next,
    };
    writeSecretJson(this.path, stored as unknown as Record<string, unknown>);
    return {
      ...current,
      previous: current.settings,
      settings: next,
      stored: true,
      updated_at: now,
    };
  }
}

export function loadPlatformSettings(opts: PlatformSettingsStoreOptions = {}): PlatformSettingsSnapshot {
  return new PlatformSettingsStore(opts).load();
}

/** Resolve the effective on-disk backup directory, including UI-stored overrides. */
export function resolveEffectiveBackupDirectory(opts: {
  env?: NodeJS.ProcessEnv;
  stateRootDir?: string;
  path?: string;
} = {}): string {
  const stateRootDir = opts.stateRootDir ?? defaultStateRoot;
  const snapshot = loadPlatformSettings({ ...opts, stateRootDir });
  return snapshot.settings.backup_directory.trim() || join(stateRootDir, "backups");
}

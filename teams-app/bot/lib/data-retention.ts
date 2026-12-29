import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  readEncryptedJsonFile,
  writeEncryptedJsonFile,
} from "./data-crypto.js";
import {
  appendDataProtectionAudit,
  dataProtectionDir,
  type DataProtectionAuditActor,
} from "./data-protection-audit.js";
import { deleteChat } from "./member-chat-store.js";
import { pruneMemberLogsBefore } from "./member-logs.js";
import {
  currentTeamId,
  listMemberConfigIds,
  memberChatsDir,
  teamPaths,
  withTeam,
} from "./paths.js";
import { deleteExecutionFromDb, deleteUsageBeforeFromDb, getRuntimeDb } from "./runtime-db.js";
import { listTeams } from "./team-settings.js";
import { readStateYamlFile, readYamlFile, writeYamlFile } from "./yaml.js";

/**
 * Data retention policy and automated purge.
 *
 * Defaults (overridable per deployment via env vars and at runtime by an admin
 * through `PUT /api/data-protection/retention`; 0 disables a category):
 * - chat transcripts + summaries: 90 days
 * - execution records/events/tasks: 90 days
 * - member activity logs: 30 days
 * - builder sessions: 30 days
 * - knowledge/memory usage analytics: 180 days
 *
 * Memories, knowledge-base documents, and member workspaces are durable
 * customer assets kept until an operator deletes them or a DSAR erasure runs.
 */

export type RetentionPolicy = {
  chats_days: number;
  executions_days: number;
  logs_days: number;
  builder_sessions_days: number;
  usage_analytics_days: number;
};

const POLICY_KEYS: Array<keyof RetentionPolicy> = [
  "chats_days",
  "executions_days",
  "logs_days",
  "builder_sessions_days",
  "usage_analytics_days",
];

const ENV_KEYS: Record<keyof RetentionPolicy, string> = {
  chats_days: "TEAMS_RETENTION_CHATS_DAYS",
  executions_days: "TEAMS_RETENTION_EXECUTIONS_DAYS",
  logs_days: "TEAMS_RETENTION_LOGS_DAYS",
  builder_sessions_days: "TEAMS_RETENTION_BUILDER_SESSIONS_DAYS",
  usage_analytics_days: "TEAMS_RETENTION_USAGE_DAYS",
};

const DEFAULT_POLICY: RetentionPolicy = {
  chats_days: 90,
  executions_days: 90,
  logs_days: 30,
  builder_sessions_days: 30,
  usage_analytics_days: 180,
};

const MAX_RETENTION_DAYS = 3650;
const DAY_MS = 24 * 60 * 60 * 1000;

function legacyPolicyFilePath(teamId: string): string {
  return join(dataProtectionDir(), "teams", teamId, "retention-policy.json");
}

function lastPurgeFilePath(teamId: string): string {
  return join(dataProtectionDir(), "teams", teamId, "last-purge.json");
}

function parseDays(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_RETENTION_DAYS) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= MAX_RETENTION_DAYS) return parsed;
  }
  return null;
}

/** Environment-driven defaults (invalid or missing values fall back to defaults). */
export function retentionPolicyDefaultsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): RetentionPolicy {
  const policy = { ...DEFAULT_POLICY };
  for (const key of POLICY_KEYS) {
    const parsed = parseDays(env[ENV_KEYS[key]]);
    if (parsed !== null) policy[key] = parsed;
  }
  return policy;
}

/** Validate an admin-provided partial policy update and merge it over `base`. */
export function normalizeRetentionPolicyPatch(
  patch: unknown,
  base: RetentionPolicy,
): RetentionPolicy {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new Error("Retention policy must be an object.");
  }
  const obj = patch as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!(POLICY_KEYS as string[]).includes(key) && key !== "policy") {
      throw new Error(`Unknown retention policy field "${key}".`);
    }
  }
  const updates =
    obj.policy && typeof obj.policy === "object" && !Array.isArray(obj.policy)
      ? (obj.policy as Record<string, unknown>)
      : obj;
  const next: RetentionPolicy = { ...base };
  for (const key of POLICY_KEYS) {
    if (!(key in updates)) continue;
    const parsed = parseDays(updates[key]);
    if (parsed === null) {
      throw new Error(
        `Invalid ${key}: expected a whole number of days between 0 and ${MAX_RETENTION_DAYS} (0 disables).`,
      );
    }
    next[key] = parsed;
  }
  return next;
}

/**
 * Move a legacy encrypted runtime retention policy into `team/<id>/policies/`.
 * Idempotent; preserves a legacy file that cannot be decrypted.
 */
export function migrateLegacyRetentionPolicyForTeam(
  teamId: string = currentTeamId(),
): boolean {
  const legacyPath = legacyPolicyFilePath(teamId);
  if (!existsSync(legacyPath)) return false;
  const configPath = teamPaths(teamId).retentionPolicyPath;
  try {
    if (!existsSync(configPath)) {
      const stored = readEncryptedJsonFile<{ policy?: unknown }>(legacyPath);
      if (stored && typeof stored === "object" && stored.policy) {
        writeYamlFile(configPath, { version: 1, policy: stored.policy });
      }
    }
    rmSync(legacyPath, { force: true });
    return true;
  } catch {
    return false;
  }
}

/** Current effective policy for a team: env defaults overlaid with saved overrides. */
export function loadRetentionPolicy(
  teamId: string = currentTeamId(),
  env: NodeJS.ProcessEnv = process.env,
): RetentionPolicy {
  const base = retentionPolicyDefaultsFromEnv(env);
  migrateLegacyRetentionPolicyForTeam(teamId);
  const path = teamPaths(teamId).retentionPolicyPath;
  if (!existsSync(path)) return base;
  try {
    const stored = readYamlFile<Record<string, unknown> | null>(path);
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return base;
    const rawPolicy =
      stored.policy && typeof stored.policy === "object" && !Array.isArray(stored.policy)
        ? (stored.policy as Record<string, unknown>)
        : stored;
    const next = { ...base };
    for (const key of POLICY_KEYS) {
      const parsed = parseDays(rawPolicy[key]);
      if (parsed !== null) next[key] = parsed;
    }
    return next;
  } catch {
    return base;
  }
}

export function saveRetentionPolicy(
  patch: unknown,
  teamId: string = currentTeamId(),
): RetentionPolicy {
  const next = normalizeRetentionPolicyPatch(patch, loadRetentionPolicy(teamId));
  writeYamlFile(teamPaths(teamId).retentionPolicyPath, {
    version: 1,
    policy: next,
  });
  rmSync(legacyPolicyFilePath(teamId), { force: true });
  return next;
}

export type TeamPurgeCounts = {
  team_id: string;
  chats_deleted: number;
  executions_deleted: number;
  log_entries_deleted: number;
  builder_sessions_deleted: number;
  usage_searches_deleted: number;
  usage_hits_deleted: number;
  usage_references_deleted: number;
  errors: string[];
};

export type RetentionPurgeTotals = Omit<TeamPurgeCounts, "team_id" | "errors">;

export type TeamPurgeResult = TeamPurgeCounts & {
  policy: RetentionPolicy;
  cutoffs: Record<keyof RetentionPolicy, string | null>;
};

export type RetentionPurgeResult = {
  ran_at: string;
  dry_run: boolean;
  teams: TeamPurgeResult[];
  totals: RetentionPurgeTotals;
};

function cutoffFor(days: number, nowMs: number): string | null {
  return days > 0 ? new Date(nowMs - days * DAY_MS).toISOString() : null;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function purgeTeamState(
  teamId: string,
  policy: RetentionPolicy,
  cutoffs: Record<keyof RetentionPolicy, string | null>,
  dryRun: boolean,
): TeamPurgeCounts {
  const counts: TeamPurgeCounts = {
    team_id: teamId,
    chats_deleted: 0,
    executions_deleted: 0,
    log_entries_deleted: 0,
    builder_sessions_deleted: 0,
    usage_searches_deleted: 0,
    usage_hits_deleted: 0,
    usage_references_deleted: 0,
    errors: [],
  };
  const paths = teamPaths(teamId);
  let members: string[] = [];
  try {
    members = listMemberConfigIds(teamId);
  } catch (err) {
    counts.errors.push(`members: ${errorText(err)}`);
  }

  // --- Chats -------------------------------------------------------------
  const chatCutoff = cutoffs.chats_days;
  if (chatCutoff) {
    const cutoffMs = Date.parse(chatCutoff);
    for (const memberId of members) {
      const dir = memberChatsDir(memberId, teamId);
      if (!existsSync(dir)) continue;
      let files: string[] = [];
      try {
        files = readdirSync(dir).filter((f) => f.endsWith(".json"));
      } catch (err) {
        counts.errors.push(`chats ${memberId}: ${errorText(err)}`);
        continue;
      }
      for (const file of files) {
        const chatId = file.slice(0, -".json".length);
        const full = join(dir, file);
        let ts = "";
        try {
          const chat = readEncryptedJsonFile<{ updated_at?: string; created_at?: string }>(full);
          ts = String(chat.updated_at || chat.created_at || "");
          if (!ts) ts = statSync(full).mtime.toISOString();
        } catch (err) {
          counts.errors.push(`chats ${memberId}/${chatId}: ${errorText(err)}`);
          continue;
        }
        const ms = Date.parse(ts);
        if (!Number.isFinite(ms) || ms >= cutoffMs) continue;
        if (dryRun) {
          counts.chats_deleted += 1;
          continue;
        }
        try {
          deleteChat(memberId, chatId);
          counts.chats_deleted += 1;
        } catch (err) {
          counts.errors.push(`chats ${memberId}/${chatId}: ${errorText(err)}`);
        }
      }
    }
  }

  // --- Executions --------------------------------------------------------
  const execCutoff = cutoffs.executions_days;
  if (execCutoff) {
    const cutoffMs = Date.parse(execCutoff);
    const root = paths.executionsRoot;
    let dirs: string[] = [];
    if (existsSync(root)) {
      try {
        dirs = readdirSync(root, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => d.name);
      } catch (err) {
        counts.errors.push(`executions: ${errorText(err)}`);
      }
    }
    for (const executionId of dirs) {
      const dir = join(root, executionId);
      const execFile = join(dir, "execution.yaml");
      if (!existsSync(execFile)) continue;
      let created = "";
      try {
        const execution = readStateYamlFile<{ created_at?: string; updated_at?: string }>(execFile);
        created = String(execution.created_at || execution.updated_at || "");
      } catch (err) {
        counts.errors.push(`executions ${executionId}: ${errorText(err)}`);
        continue;
      }
      const ms = Date.parse(created);
      if (!Number.isFinite(ms) || ms >= cutoffMs) continue;
      if (dryRun) {
        counts.executions_deleted += 1;
        continue;
      }
      try {
        rmSync(dir, { recursive: true, force: true });
        deleteExecutionFromDb(executionId, teamId);
        counts.executions_deleted += 1;
      } catch (err) {
        counts.errors.push(`executions ${executionId}: ${errorText(err)}`);
      }
    }
  }

  // --- Member logs -------------------------------------------------------
  const logCutoff = cutoffs.logs_days;
  if (logCutoff) {
    for (const memberId of members) {
      try {
        counts.log_entries_deleted += pruneMemberLogsBefore(memberId, logCutoff, { dryRun });
      } catch (err) {
        counts.errors.push(`logs ${memberId}: ${errorText(err)}`);
      }
    }
  }

  // --- Builder sessions --------------------------------------------------
  const builderCutoff = cutoffs.builder_sessions_days;
  if (builderCutoff) {
    const cutoffMs = Date.parse(builderCutoff);
    const dir = join(paths.runtimeRoot, "builder-sessions");
    if (existsSync(dir)) {
      let files: string[] = [];
      try {
        files = readdirSync(dir).filter((f) => f.endsWith(".json"));
      } catch (err) {
        counts.errors.push(`builder-sessions: ${errorText(err)}`);
      }
      for (const file of files) {
        const full = join(dir, file);
        let ts = "";
        try {
          const session = readEncryptedJsonFile<{ updated_at?: string; created_at?: string }>(full);
          ts = String(session.updated_at || session.created_at || "");
          if (!ts) ts = statSync(full).mtime.toISOString();
        } catch (err) {
          counts.errors.push(`builder-sessions ${file}: ${errorText(err)}`);
          continue;
        }
        const ms = Date.parse(ts);
        if (!Number.isFinite(ms) || ms >= cutoffMs) continue;
        if (dryRun) {
          counts.builder_sessions_deleted += 1;
          continue;
        }
        try {
          rmSync(full, { force: true });
          counts.builder_sessions_deleted += 1;
        } catch (err) {
          counts.errors.push(`builder-sessions ${file}: ${errorText(err)}`);
        }
      }
    }
  }

  // --- Usage analytics ---------------------------------------------------
  const usageCutoff = cutoffs.usage_analytics_days;
  if (usageCutoff) {
    try {
      if (dryRun) {
        const db = getRuntimeDb(teamId);
        const searches = db
          .prepare("SELECT COUNT(*) AS c FROM usage_searches WHERE at < ?")
          .get(usageCutoff) as { c?: number } | undefined;
        const hits = db
          .prepare(
            `SELECT COUNT(*) AS c FROM usage_search_hits
              WHERE search_id IN (SELECT id FROM usage_searches WHERE at < ?)`,
          )
          .get(usageCutoff) as { c?: number } | undefined;
        const refs = db
          .prepare("SELECT COUNT(*) AS c FROM usage_references WHERE at < ?")
          .get(usageCutoff) as { c?: number } | undefined;
        counts.usage_searches_deleted = Number(searches?.c) || 0;
        counts.usage_hits_deleted = Number(hits?.c) || 0;
        counts.usage_references_deleted = Number(refs?.c) || 0;
      } else {
        const deleted = deleteUsageBeforeFromDb(usageCutoff, teamId);
        counts.usage_searches_deleted = deleted.searches;
        counts.usage_hits_deleted = deleted.hits;
        counts.usage_references_deleted = deleted.references;
      }
    } catch (err) {
      counts.errors.push(`usage: ${errorText(err)}`);
    }
  }

  return counts;
}

function emptyTotals(): RetentionPurgeTotals {
  return {
    chats_deleted: 0,
    executions_deleted: 0,
    log_entries_deleted: 0,
    builder_sessions_deleted: 0,
    usage_searches_deleted: 0,
    usage_hits_deleted: 0,
    usage_references_deleted: 0,
  };
}

/** Run the retention purge for one team or every configured team. */
export function runRetentionPurge(
  opts: {
    teamId?: string;
    now?: number;
    dryRun?: boolean;
    policy?: RetentionPolicy;
    actor?: DataProtectionAuditActor;
  } = {},
): RetentionPurgeResult {
  const nowMs = typeof opts.now === "number" ? opts.now : Date.now();
  const dryRun = Boolean(opts.dryRun);
  const ranAt = new Date(nowMs).toISOString();
  let teamIds: string[];
  if (opts.teamId) {
    teamIds = [opts.teamId];
  } else {
    try {
      teamIds = listTeams().map((team) => team.id);
    } catch {
      teamIds = [];
    }
  }
  const teams: TeamPurgeResult[] = [];
  const totals = emptyTotals();
  for (const teamId of teamIds) {
    let teamResult: TeamPurgeResult;
    try {
      teamResult = withTeam(teamId, () => {
        const policy = opts.policy ?? loadRetentionPolicy(teamId);
        const cutoffs: Record<keyof RetentionPolicy, string | null> = {
          chats_days: cutoffFor(policy.chats_days, nowMs),
          executions_days: cutoffFor(policy.executions_days, nowMs),
          logs_days: cutoffFor(policy.logs_days, nowMs),
          builder_sessions_days: cutoffFor(policy.builder_sessions_days, nowMs),
          usage_analytics_days: cutoffFor(policy.usage_analytics_days, nowMs),
        };
        const counts = purgeTeamState(teamId, policy, cutoffs, dryRun);
        return { ...counts, policy, cutoffs };
      });
    } catch (err) {
      const fallbackPolicy = opts.policy ?? retentionPolicyDefaultsFromEnv();
      teamResult = {
        team_id: teamId,
        chats_deleted: 0,
        executions_deleted: 0,
        log_entries_deleted: 0,
        builder_sessions_deleted: 0,
        usage_searches_deleted: 0,
        usage_hits_deleted: 0,
        usage_references_deleted: 0,
        errors: [errorText(err)],
        policy: fallbackPolicy,
        cutoffs: {
          chats_days: cutoffFor(fallbackPolicy.chats_days, nowMs),
          executions_days: cutoffFor(fallbackPolicy.executions_days, nowMs),
          logs_days: cutoffFor(fallbackPolicy.logs_days, nowMs),
          builder_sessions_days: cutoffFor(fallbackPolicy.builder_sessions_days, nowMs),
          usage_analytics_days: cutoffFor(fallbackPolicy.usage_analytics_days, nowMs),
        },
      };
    }
    teams.push(teamResult);
    totals.chats_deleted += teamResult.chats_deleted;
    totals.executions_deleted += teamResult.executions_deleted;
    totals.log_entries_deleted += teamResult.log_entries_deleted;
    totals.builder_sessions_deleted += teamResult.builder_sessions_deleted;
    totals.usage_searches_deleted += teamResult.usage_searches_deleted;
    totals.usage_hits_deleted += teamResult.usage_hits_deleted;
    totals.usage_references_deleted += teamResult.usage_references_deleted;
  }
  const result: RetentionPurgeResult = {
    ran_at: ranAt,
    dry_run: dryRun,
    teams,
    totals,
  };
  for (const teamResult of teams) {
    const { policy, cutoffs, ...counts } = teamResult;
    if (!dryRun) {
      try {
        writeEncryptedJsonFile(lastPurgeFilePath(teamResult.team_id), {
          ...teamResult,
          ran_at: ranAt,
          dry_run: false,
        });
      } catch {
        // Best-effort persistence of the last-run summary.
      }
      try {
        appendDataProtectionAudit({
          action: "retention.purge",
          actor: opts.actor,
          team_id: teamResult.team_id,
          subject_type: "team",
          subject_id: teamResult.team_id,
          details: {
            policy,
            cutoffs,
            totals: counts,
            error_count: teamResult.errors.length,
          },
        });
      } catch {
        // Audit logging must never block the purge itself.
      }
    }
  }
  return result;
}

export function readLastRetentionPurge(
  teamId: string = currentTeamId(),
): TeamPurgeResult | null {
  const path = lastPurgeFilePath(teamId);
  if (!existsSync(path)) return null;
  try {
    return readEncryptedJsonFile<TeamPurgeResult>(path);
  } catch {
    return null;
  }
}

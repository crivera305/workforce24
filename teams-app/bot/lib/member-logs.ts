import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { encryptField, readField, writePrivateTextFile } from "./data-crypto.js";
import { assertTeamPresent, memberLogsPath, teamPaths } from "./paths.js";

export type MemberLogLevel = "info" | "action" | "error";

export type MemberLogEntry = {
  id: string;
  at: string;
  level: MemberLogLevel;
  source: string;
  message: string;
  details?: Record<string, unknown>;
};

export type ExecutionLogEntry = MemberLogEntry & {
  member_id: string;
};

function logPath(memberId: string): string {
  return memberLogsPath(memberId);
}

function newLogId(): string {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
  const rand = Math.random().toString(36).slice(2, 8);
  return `log-${stamp}-${rand}`;
}

export function appendMemberLog(
  memberId: string,
  input: {
    level?: MemberLogLevel;
    source: string;
    message: string;
    details?: Record<string, unknown>;
  },
): MemberLogEntry {
  assertTeamPresent();
  const path = logPath(memberId);
  mkdirSync(dirname(path), { recursive: true });
  const entry: MemberLogEntry = {
    id: newLogId(),
    at: new Date().toISOString(),
    level: input.level || "info",
    source: input.source,
    message: input.message,
    details: input.details,
  };
  appendFileSync(path, `${encryptField(JSON.stringify(entry))}\n`, "utf8");
  return entry;
}

export function listMemberLogs(
  memberId: string,
  limit = 100,
): MemberLogEntry[] {
  assertTeamPresent();
  const path = logPath(memberId);
  if (!existsSync(path)) return [];
  const lines = readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const capped = Math.max(1, Math.min(500, limit));
  const slice = lines.slice(-capped);
  const entries: MemberLogEntry[] = [];
  for (const line of slice) {
    const parsed = parseLogLine(line);
    if (parsed) entries.push(parsed);
  }
  return entries.reverse();
}

/** Decode one log line: encrypted envelope for new writes, legacy JSON plaintext otherwise. */
function parseLogLine(line: string): MemberLogEntry | null {
  try {
    return JSON.parse(readField(line)) as MemberLogEntry;
  } catch {
    return null;
  }
}

/** Every persisted log entry for a member (decrypted), oldest first. Used by DSAR export. */
export function readAllMemberLogs(memberId: string): MemberLogEntry[] {
  return readAllLogEntries(memberId);
}

/**
 * Retention purge for one member's log: drop entries older than `cutoffIso`
 * and rewrite the file with encrypted lines. Returns the number removed.
 */
export function pruneMemberLogsBefore(
  memberId: string,
  cutoffIso: string,
  opts: { dryRun?: boolean } = {},
): number {
  const path = logPath(memberId);
  if (!existsSync(path)) return 0;
  const rawLines = readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const kept: string[] = [];
  let removed = 0;
  for (const line of rawLines) {
    const entry = parseLogLine(line);
    const at = typeof entry?.at === "string" ? entry.at : "";
    if (entry && at && at < cutoffIso) {
      removed += 1;
      continue;
    }
    kept.push(entry ? encryptField(JSON.stringify(entry)) : line);
  }
  if (removed > 0 && !opts.dryRun) {
    if (kept.length) {
      writePrivateTextFile(path, `${kept.join("\n")}\n`);
    } else {
      rmSync(path, { force: true });
    }
  }
  return removed;
}

function readAllLogEntries(memberId: string): MemberLogEntry[] {
  const path = logPath(memberId);
  if (!existsSync(path)) return [];
  const entries: MemberLogEntry[] = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parsed = parseLogLine(trimmed);
    if (parsed) entries.push(parsed);
  }
  return entries;
}

/**
 * Find member log lines that reference this execution (details.execution_id).
 * Prefer scanning known member ids; otherwise scan every member log file.
 */
function discoverLoggedMemberIds(): string[] {
  const ids = new Set<string>();
  const memberRuntime = join(teamPaths().runtimeRoot, "member");
  if (existsSync(memberRuntime)) {
    for (const ent of readdirSync(memberRuntime, { withFileTypes: true })) {
      if (ent.isDirectory() && existsSync(join(memberRuntime, ent.name, "logs.ndjson"))) {
        ids.add(ent.name);
      }
    }
  }
  return [...ids].sort();
}

export function listLogsForExecution(
  executionId: string,
  opts: { memberIds?: Array<string | null | undefined>; limit?: number } = {},
): ExecutionLogEntry[] {
  assertTeamPresent();
  if (!executionId) return [];

  const allMemberIds = discoverLoggedMemberIds();
  if (!allMemberIds.length) return [];

  const preferred = Array.from(
    new Set(
      (opts.memberIds || [])
        .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
        .map((id) => id.trim()),
    ),
  ).filter((id) => allMemberIds.includes(id));

  const collect = (memberIds: string[]) => {
    const matched: ExecutionLogEntry[] = [];
    for (const memberId of memberIds) {
      for (const entry of readAllLogEntries(memberId)) {
        const details = entry.details || {};
        if (details.execution_id === executionId) {
          matched.push({ ...entry, member_id: memberId });
        }
      }
    }
    return matched;
  };

  let matched = preferred.length > 0 ? collect(preferred) : collect(allMemberIds);
  if (preferred.length > 0 && matched.length === 0) {
    matched = collect(allMemberIds);
  }

  matched.sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));
  const capped = Math.max(1, Math.min(500, opts.limit ?? 200));
  return matched.slice(0, capped);
}

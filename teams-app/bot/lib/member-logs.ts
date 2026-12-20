import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  assertTeamPresent,
  ensureMemberLayout,
  memberLogsPath,
  teamPaths,
} from "./paths.js";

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
  ensureMemberLayout(memberId);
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
  appendFileSync(path, `${JSON.stringify(entry)}\n`, "utf8");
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
    try {
      entries.push(JSON.parse(line) as MemberLogEntry);
    } catch {
      // skip corrupt lines
    }
  }
  return entries.reverse();
}

function readAllLogEntries(memberId: string): MemberLogEntry[] {
  const path = logPath(memberId);
  if (!existsSync(path)) return [];
  const entries: MemberLogEntry[] = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      entries.push(JSON.parse(trimmed) as MemberLogEntry);
    } catch {
      // skip corrupt lines
    }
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
  // Legacy flat logs during migration
  const legacyDir = join(teamPaths().runtimeRoot, "member-logs");
  if (existsSync(legacyDir)) {
    for (const name of readdirSync(legacyDir)) {
      if (name.endsWith(".ndjson")) ids.add(name.replace(/\.ndjson$/, ""));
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

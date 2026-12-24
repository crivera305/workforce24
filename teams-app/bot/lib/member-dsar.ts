import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  listKnowledge,
  readKnowledgeDocument,
  type KnowledgeDocument,
} from "./knowledge-base.js";
import { readAllMemberLogs, type MemberLogEntry } from "./member-logs.js";
import { listChats } from "./member-chat-store.js";
import type { ChatSession } from "./member-chat-types.js";
import { deleteMemory, getMemory, listMemories, type MemoryEntry } from "./memory.js";
import { memberRuntimeRoot, teamPaths, withTeam } from "./paths.js";
import {
  deleteExecutionFromDb,
  deleteMemberDataFromDb,
  listAiTurnsFromDb,
  listExecutionIdsForMemberFromDb,
  queryEventsForExecutionsFromDb,
  queryExecutionsFromDb,
  queryTasksFromDb,
  type MemberDataErasureCounts,
  type StoredAiTurn,
} from "./runtime-db.js";
import {
  deleteSchedulesForMember,
  listMemberSchedules,
  type WorkflowSchedule,
} from "./schedules.js";
import { deleteMember, getMemberDetail } from "./team.js";
import type { EventRecord, TaskRecord } from "./types.js";

/**
 * Member-scoped data-subject access (export) and erasure for DSAR workflows.
 * A member's workspace/runtime data (chats, logs, memories, knowledge, and
 * executions they own or participate in) is the customer-data unit handled here;
 * portal user account data is handled by the account API using the encrypted
 * PortalUserStore/PortalSessionStore.
 */

export type MemberDsarExport = {
  format: "teams-app/member-dsar-export";
  version: 1;
  generated_at: string;
  team_id: string;
  subject: { type: "member"; id: string };
  member: Record<string, unknown>;
  chats: ChatSession[];
  logs: MemberLogEntry[];
  memories: MemoryEntry[];
  knowledge: Array<{ document: KnowledgeDocument; text: string }>;
  executions: ReturnType<typeof queryExecutionsFromDb>["executions"];
  execution_events: Array<EventRecord & { execution_id: string }>;
  tasks: TaskRecord[];
  ai_turns: StoredAiTurn[];
  schedules: WorkflowSchedule[];
};

function exportMemberDataInner(memberId: string, teamId: string): MemberDsarExport {
  const detail = getMemberDetail(memberId);
  // Strip host filesystem paths from the exported profile.
  const { paths: _paths, ...profile } = detail;

  const chats = listChats(memberId);
  const logs = readAllMemberLogs(memberId);

  const memories: MemoryEntry[] = [];
  for (const summary of listMemories({ scope: "member", memberId, teamId }).entries) {
    try {
      memories.push(getMemory({ scope: "member", memberId, id: summary.id, teamId }));
    } catch {
      // Skip unreadable memories; the listing already validated them.
    }
  }

  const knowledge: Array<{ document: KnowledgeDocument; text: string }> = [];
  for (const document of listKnowledge({ scope: "member", memberId, teamId }).documents) {
    try {
      const read = readKnowledgeDocument({
        scope: "member",
        memberId,
        path: document.path,
        teamId,
      });
      knowledge.push({ document: read.document, text: read.text });
    } catch {
      knowledge.push({ document, text: "" });
    }
  }

  const executionIds = listExecutionIdsForMemberFromDb(memberId, teamId);
  const extraIds = new Set<string>(executionIds);
  for (const schedule of listMemberSchedules(memberId)) {
    if (schedule.last_execution_id) extraIds.add(schedule.last_execution_id);
  }
  const allIds = [...extraIds].sort();
  const executions = allIds
    .map((id) => {
      try {
        return queryExecutionsFromDb({ teamId }).executions.find((e) => e.id === id) ?? null;
      } catch {
        return null;
      }
    })
    .filter((e): e is NonNullable<typeof e> => e !== null);
  const executionEvents = queryEventsForExecutionsFromDb(allIds, { teamId });
  const tasks = queryTasksFromDb({ memberId, teamId });
  const aiTurns = listAiTurnsFromDb(memberId, teamId);
  const schedules = listMemberSchedules(memberId);

  return {
    format: "teams-app/member-dsar-export",
    version: 1,
    generated_at: new Date().toISOString(),
    team_id: teamId,
    subject: { type: "member", id: memberId },
    member: profile as unknown as Record<string, unknown>,
    chats,
    logs,
    memories,
    knowledge,
    executions,
    execution_events: executionEvents,
    tasks,
    ai_turns: aiTurns,
    schedules,
  };
}

export function exportMemberData(
  memberId: string,
  opts: { teamId?: string } = {},
): MemberDsarExport {
  const teamId = opts.teamId ?? teamPaths().teamId;
  return withTeam(teamId, () => exportMemberDataInner(memberId, teamId));
}

export type MemberDsarErasureResult = {
  subject: { type: "member"; id: string };
  erased_at: string;
  config_deleted: boolean;
  runtime_dir_deleted: boolean;
  execution_dirs_deleted: number;
  db: MemberDataErasureCounts;
  schedules_deleted: number;
  team_memories_deleted: number;
};

function eraseMemberDataInner(
  memberId: string,
  teamId: string,
  deleteConfig: boolean,
): MemberDsarErasureResult {
  // Validate the member exists before making any destructive change.
  getMemberDetail(memberId);

  const executionIds = new Set<string>(listExecutionIdsForMemberFromDb(memberId, teamId));
  for (const schedule of listMemberSchedules(memberId)) {
    if (schedule.last_execution_id) executionIds.add(schedule.last_execution_id);
  }

  let executionDirsDeleted = 0;
  for (const executionId of executionIds) {
    const dir = join(teamPaths(teamId).executionsRoot, executionId);
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
      executionDirsDeleted += 1;
    }
  }

  const db = deleteMemberDataFromDb(memberId, teamId);
  // Clean up executions that were only linked via a schedule (not in DB rows).
  for (const executionId of executionIds) {
    deleteExecutionFromDb(executionId, teamId);
  }

  const schedulesDeleted = deleteSchedulesForMember(memberId);

  let teamMemoriesDeleted = 0;
  for (const entry of listMemories({ scope: "team", teamId }).entries) {
    if (entry.author_member_id !== memberId) continue;
    try {
      deleteMemory({ scope: "team", id: entry.id, teamId });
      teamMemoriesDeleted += 1;
    } catch {
      // Best-effort: continue erasing the rest of the subject's data.
    }
  }

  const runtimeDir = memberRuntimeRoot(memberId, teamId);
  let runtimeDirDeleted = false;
  if (existsSync(runtimeDir)) {
    rmSync(runtimeDir, { recursive: true, force: true });
    runtimeDirDeleted = true;
  }

  let configDeleted = false;
  if (deleteConfig) {
    deleteMember(memberId, { purgeWorkspace: true });
    configDeleted = true;
  }

  return {
    subject: { type: "member", id: memberId },
    erased_at: new Date().toISOString(),
    config_deleted: configDeleted,
    runtime_dir_deleted: runtimeDirDeleted,
    execution_dirs_deleted: executionDirsDeleted,
    db,
    schedules_deleted: schedulesDeleted,
    team_memories_deleted: teamMemoriesDeleted,
  };
}

export function eraseMemberData(
  memberId: string,
  opts: { teamId?: string; deleteConfig?: boolean } = {},
): MemberDsarErasureResult {
  const teamId = opts.teamId ?? teamPaths().teamId;
  const deleteConfig = opts.deleteConfig !== false;
  return withTeam(teamId, () => eraseMemberDataInner(memberId, teamId, deleteConfig));
}

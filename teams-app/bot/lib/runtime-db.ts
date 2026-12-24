// Public API for the SQLite runtime store.
// Split into focused modules under ./runtime-db/; this file re-exports the
// same surface so existing callers keep importing from "./runtime-db.js".

export type { ChatSummaryRow, ExecutionModelUsage, StoredExecutionSummary } from "./types.js";
export { computeExecutionMetrics, memberIdFromConfigRef } from "./runtime-db/metrics.js";
export { closeTeamRuntimeDb, getRuntimeDb } from "./runtime-db/store.js";
export { runtimeKvGet, runtimeKvPut } from "./runtime-db/kv.js";
export {
  countExecutionsByMemberWorkflowFromDb,
  countExecutionsByWorkflowForMemberFromDb,
  countExecutionsByWorkflowFromDb,
  indexExecutionEvent,
  indexTaskRecord,
  listActiveExecutionIdsFromDb,
  queryEventsForExecutionsFromDb,
  queryExecutionByIdFromDb,
  queryExecutionIdsByEventPayloadContains,
  queryExecutionsFromDb,
  queryRecentEventsForExecutions,
  queryTasksFromDb,
  syncExecutionFromDisk,
} from "./runtime-db/executions.js";
export type { ExecutionQueryOptions } from "./runtime-db/executions.js";
export {
  deleteChatSummaryFromDb,
  listChatSummariesFromDb,
  upsertChatSummaryInDb,
} from "./runtime-db/chat-summaries.js";
export {
  listAiTurnsFromDb,
  markChatTurnsDeletedInDb,
  syncChatTurnsToDb,
} from "./runtime-db/ai-turns.js";
export type { StoredAiTurn } from "./runtime-db/ai-turns.js";
export {
  deleteExecutionFromDb,
  deleteMemberDataFromDb,
  deleteUsageBeforeFromDb,
  encryptLegacyRuntimeDbFields,
  listExecutionIdsForMemberFromDb,
} from "./runtime-db/maintenance.js";
export type { MemberDataErasureCounts } from "./runtime-db/maintenance.js";

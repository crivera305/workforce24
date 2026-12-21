import { listMemberSchedules } from "../schedules.js";
import type { WorkflowDef } from "../types.js";

/**
 * Extra execution ids and sole-workflow ids that attribute runs to a member:
 * schedule-linked executions plus unattributed runs of workflows solely assigned
 * to the member (fallback attribution).
 */
export function memberExecutionScope(
  memberId: string,
  workflows: WorkflowDef[],
): { extraExecutionIds: string[]; soleWorkflowIds: string[] } {
  const extraExecutionIds = listMemberSchedules(memberId)
    .map((s) => s.last_execution_id)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
  const soleWorkflowIds = workflows
    .filter((w) => Array.isArray(w.members) && w.members.length === 1 && w.members[0] === memberId)
    .map((w) => w.id);
  return { extraExecutionIds, soleWorkflowIds };
}

import { listChatSummariesFromDb, queryExecutionsFromDb } from "../runtime-db.js";
import type { MemberLastActivity, MemberSummary, WorkflowDef } from "../types.js";
import { memberExecutionScope } from "./execution-scope.js";
import { linkedWorkflowIds, listMembers } from "./members.js";
import { listWorkflows } from "./workflows.js";

function workflowDisplayName(workflowId: string, workflowById: Map<string, WorkflowDef>): string {
  const workflow = workflowById.get(workflowId);
  if (workflow?.name) return workflow.name;
  return workflowId === "webhook-chat" ? "Webhook Chat" : workflowId;
}

/**
 * Latest thing a member did: the newest workflow execution attributed to the
 * member, or the newest interactive chat when that is more recent.
 */
export function memberLastActivity(
  memberId: string,
  workflows: WorkflowDef[] = listWorkflows(),
): MemberLastActivity | null {
  const workflowById = new Map(workflows.map((w) => [w.id, w]));
  const { extraExecutionIds, soleWorkflowIds } = memberExecutionScope(memberId, workflows);

  const latestExecution = queryExecutionsFromDb({
    memberId,
    extraExecutionIds,
    soleWorkflowIds,
    limit: 1,
  }).executions[0];

  const executionActivity: MemberLastActivity | null = latestExecution
    ? {
        kind: "execution",
        at: latestExecution.created_at,
        execution_id: latestExecution.id,
        workflow_id: latestExecution.workflow_id,
        workflow_name: workflowDisplayName(latestExecution.workflow_id, workflowById),
        status: latestExecution.status,
        chat_id: null,
        chat_title: null,
      }
    : null;

  // Workflow/webhook chats are transcript duplicates of executions already counted above.
  const latestChat = listChatSummariesFromDb(memberId).find(
    (chat) => chat.source !== "workflow" && chat.source !== "webhook",
  );
  const chatActivity: MemberLastActivity | null = latestChat
    ? {
        kind: "chat",
        at: latestChat.updated_at,
        execution_id: null,
        workflow_id: null,
        workflow_name: null,
        status: null,
        chat_id: latestChat.id,
        chat_title: latestChat.title || "Untitled chat",
      }
    : null;

  if (!executionActivity) return chatActivity;
  if (!chatActivity) return executionActivity;
  return Date.parse(chatActivity.at) > Date.parse(executionActivity.at)
    ? chatActivity
    : executionActivity;
}

export function listMemberSummaries(): MemberSummary[] {
  const workflows = listWorkflows();
  return listMembers().map((member) => ({
    ...member,
    workflows_count: linkedWorkflowIds(member.id).length,
    last_activity: memberLastActivity(member.id, workflows),
  }));
}

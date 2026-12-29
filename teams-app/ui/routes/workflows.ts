import {
  dismissAppWorkflowStarter,
  ensureEnabledAppWorkflows,
} from "../../bot/lib/app-workflow-starters.js";
import { getCatalogWorkflow } from "../../bot/lib/catalog.js";
import {
  createWorkflow,
  deleteWorkflow,
  duplicateWorkflow,
  linkedWorkflowIds,
  listMembers,
  listWorkflows,
  readWorkflow,
  updateWorkflow,
  workflowConfigRef,
  workflowExists,
} from "../../bot/lib/team.js";
import {
  countExecutionsByWorkflow,
  finishExecution,
  startExecution,
} from "../../bot/lib/runtime.js";
import { recordWorkflowRunOutcome } from "../../bot/lib/workflow-approvals.js";
import { assistWorkflow } from "../../bot/lib/workflow-assist.js";
import {
  normalizeWorkflowSteps,
  workflowStepTypes,
  runWorkflowSteps,
  testWorkflowStep,
} from "../../bot/lib/workflow-steps.js";
import {
  appendConfigAudit,
  configAuditActor,
  diffFieldKeys,
} from "../../bot/lib/config-audit.js";
import { evaluateWorkflowGovernance } from "../../bot/lib/workflow-governance.js";
import { readBody, safeErrorMessage, sendJson, type RouteContext } from "../http.js";

export async function handleWorkflowRoutes({
  req,
  res,
  pathname,
  kv,
  session,
}: RouteContext): Promise<boolean> {
  if (req.method === "GET" && pathname === "/api/workflows") {
    ensureEnabledAppWorkflows();
    const members = listMembers();
    const workflowsByMember = new Map<string, Set<string>>();
    for (const emp of members) {
      workflowsByMember.set(emp.id, new Set(linkedWorkflowIds(emp.id)));
    }
    const executionCounts = countExecutionsByWorkflow();
    const workflows = listWorkflows().map((w) => {
      const configRef = workflowConfigRef(w.id);
      return {
        ...w,
        source: configRef.startsWith("catalog/") ? "catalog" : "team",
        config_ref: configRef,
        execution_count: executionCounts[w.id] || 0,
        assigned_members: members
          .filter((emp) => workflowsByMember.get(emp.id)?.has(w.id))
          .map((emp) => ({ id: emp.id, name: emp.name })),
      };
    });
    sendJson(res, 200, { workflows });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/workflow-step-types") {
    sendJson(res, 200, { types: workflowStepTypes() });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/workflows") {
    const body = (await readBody(req)) as {
      name?: string;
      description?: string;
      members?: string[];
      inputs?: unknown;
      steps?: unknown;
      template?: string;
    };
    if (!body.name) {
      sendJson(res, 400, { error: "name is required" });
      return true;
    }
    const tpl = body.template ? getCatalogWorkflow(body.template) : null;
    try {
      const workflow = createWorkflow({
        name: body.name,
        description: body.description ?? tpl?.description,
        members: body.members,
        inputs: body.inputs ?? tpl?.inputs ?? [],
        steps: body.steps ?? tpl?.steps ?? [],
      });
      appendConfigAudit({
        action: "workflow.created",
        entity_type: "workflow",
        entity_id: workflow.id,
        actor: configAuditActor(session),
        summary: `Created workflow "${workflow.name}"`,
        after: workflow,
      });
      sendJson(res, 201, { workflow });
    } catch (err) {
      sendJson(res, 400, { error: safeErrorMessage(err) });
    }
    return true;
  }

  const duplicateMatch = pathname.match(
    /^\/api\/workflows\/([a-z0-9]+(?:-[a-z0-9]+)*)\/duplicate$/,
  );
  if (req.method === "POST" && duplicateMatch) {
    const sourceId = duplicateMatch[1];
    try {
      const body = (await readBody(req)) as { name?: string; members?: string[] };
      const workflow = duplicateWorkflow(sourceId, {
        name: body.name,
        members: body.members,
      });
      appendConfigAudit({
        action: "workflow.duplicated",
        entity_type: "workflow",
        entity_id: workflow.id,
        actor: configAuditActor(session),
        summary: `Duplicated workflow "${sourceId}" as "${workflow.name}"`,
        after: { source_id: sourceId, id: workflow.id, name: workflow.name },
      });
      sendJson(res, 201, { workflow });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const status = /Unknown workflow/.test(message) ? 404 : 400;
      sendJson(res, status, { error: safeErrorMessage(err) });
    }
    return true;
  }

  const assistMatch = pathname.match(/^\/api\/workflows\/([a-z0-9]+(?:-[a-z0-9]+)*)\/assist$/);
  if (req.method === "POST" && assistMatch) {
    const workflowId = assistMatch[1];
    if (!workflowExists(workflowId)) {
      sendJson(res, 404, { error: `Unknown workflow "${workflowId}".` });
      return true;
    }
    const body = (await readBody(req)) as {
      message?: string;
      history?: Array<{ role?: string; content?: string }>;
    };
    const history = (body.history ?? [])
      .filter((t) => (t.role === "user" || t.role === "assistant") && typeof t.content === "string")
      .map((t) => ({ role: t.role as "user" | "assistant", content: t.content as string }));
    try {
      const result = await assistWorkflow(workflowId, body.message ?? "", history);
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, { error: safeErrorMessage(err) });
    }
    return true;
  }

  const runMatch = pathname.match(/^\/api\/workflows\/([a-z0-9]+(?:-[a-z0-9]+)*)\/run$/);
  if (req.method === "POST" && runMatch) {
    const workflowId = runMatch[1];
    const body = (await readBody(req)) as {
      input?: Record<string, unknown>;
      through_step_id?: string;
      member_id?: string;
    };
    if (!workflowExists(workflowId)) {
      sendJson(res, 404, { error: `Unknown workflow "${workflowId}".` });
      return true;
    }
    const governanceIssues = evaluateWorkflowGovernance(
      normalizeWorkflowSteps(readWorkflow(workflowId)),
    );
    if (governanceIssues.length) {
      sendJson(res, 409, {
        error: governanceIssues[0].message,
        code: "governance_approval_required",
        blocked: governanceIssues,
      });
      return true;
    }
    const wfForRun = listWorkflows().find((w) => w.id === workflowId);
    const runMemberId =
      typeof body.member_id === "string" && body.member_id.trim()
        ? body.member_id.trim()
        : (wfForRun?.members?.[0] ?? null);
    const started = await startExecution(kv, workflowId, {
      memberId: runMemberId,
      trigger: "manual",
      input: body.input,
    });
    let run: Awaited<ReturnType<typeof runWorkflowSteps>>;
    let outcome: Awaited<ReturnType<typeof recordWorkflowRunOutcome>>;
    try {
      run = await runWorkflowSteps({
        workflowId,
        input: body.input,
        throughStepId: body.through_step_id,
        executionId: started.execution.id,
        executingMemberId: runMemberId,
      });
      outcome = await recordWorkflowRunOutcome(kv, started.execution.id, run, {
        workflowId,
        memberId: runMemberId,
        input: body.input,
      });
    } catch (err) {
      await finishExecution(kv, started.execution.id, "failed");
      throw err;
    }
    sendJson(res, 200, {
      execution: outcome.execution ?? started.execution,
      state: started.state,
      run,
    });
    return true;
  }

  const stepTestMatch = pathname.match(
    /^\/api\/workflows\/([a-z0-9]+(?:-[a-z0-9]+)*)\/steps\/([a-z0-9]+(?:-[a-z0-9]+)*)\/test$/,
  );
  if (req.method === "POST" && stepTestMatch) {
    const workflowId = stepTestMatch[1];
    const stepId = stepTestMatch[2];
    const body = (await readBody(req)) as {
      previous?: unknown;
      prior?: Record<string, unknown>;
      input?: Record<string, unknown>;
      member_id?: string;
    };
    const result = await testWorkflowStep({
      workflowId,
      stepId,
      previous: body.previous,
      prior: body.prior,
      input: body.input,
      executingMemberId:
        typeof body.member_id === "string" && body.member_id.trim() ? body.member_id.trim() : null,
    });
    sendJson(res, 200, { result });
    return true;
  }

  const workflowMatch = pathname.match(/^\/api\/workflows\/([a-z0-9]+(?:-[a-z0-9]+)*)$/);
  if (workflowMatch) {
    const workflowId = workflowMatch[1];
    if (req.method === "GET") {
      if (!workflowExists(workflowId)) {
        sendJson(res, 404, { error: `Unknown workflow "${workflowId}".` });
        return true;
      }
      const workflow = readWorkflow(workflowId);
      const executionCount = countExecutionsByWorkflow()[workflowId] || 0;
      sendJson(res, 200, {
        workflow: { ...workflow, execution_count: executionCount },
        step_types: workflowStepTypes(),
      });
      return true;
    }
    if (req.method === "PATCH") {
      const body = (await readBody(req)) as {
        name?: string;
        description?: string;
        members?: string[];
        inputs?: unknown;
        steps?: unknown;
      };
      try {
        let before: unknown;
        try {
          before = readWorkflow(workflowId);
        } catch {
          before = undefined;
        }
        const workflow = updateWorkflow(workflowId, body);
        appendConfigAudit({
          action: "workflow.updated",
          entity_type: "workflow",
          entity_id: workflowId,
          actor: configAuditActor(session),
          summary: `Updated workflow "${workflow.name}"`,
          changed_fields: diffFieldKeys(before, workflow),
          before,
          after: workflow,
        });
        sendJson(res, 200, { workflow });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        sendJson(res, /Unknown workflow/.test(message) ? 404 : 400, {
          error: safeErrorMessage(err),
        });
      }
      return true;
    }
    if (req.method === "DELETE") {
      try {
        let before: unknown;
        try {
          before = readWorkflow(workflowId);
        } catch {
          before = undefined;
        }
        const deleted = deleteWorkflow(workflowId);
        dismissAppWorkflowStarter(workflowId);
        appendConfigAudit({
          action: "workflow.deleted",
          entity_type: "workflow",
          entity_id: workflowId,
          actor: configAuditActor(session),
          summary: `Deleted workflow "${workflowId}"`,
          before,
        });
        sendJson(res, 200, deleted);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const status = /Unknown workflow|Invalid workflow/.test(message) ? 404 : 400;
        sendJson(res, status, { error: safeErrorMessage(err) });
      }
      return true;
    }
  }

  return false;
}

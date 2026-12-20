import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  annotateLogAnalyticsWithStepCosts,
  expandCumulativeCostsToDeltas,
} from "../../bot/lib/ai-analytics.js";
import { getChat } from "../../bot/lib/member-chat.js";
import { listLogsForExecution } from "../../bot/lib/member-logs.js";
import { getMemberDetail, listMembers, listWorkflows, workflowExists } from "../../bot/lib/team.js";
import { teamPaths } from "../../bot/lib/paths.js";
import {
  assignTask,
  countExecutionsByMemberWorkflow,
  findRetryableFailedStep,
  finishExecution,
  listExecutionEvents,
  listTasksOnDisk,
  memberWorkflowExecutionKey,
  nextExecutionEventId,
  readExecution,
  reconcileActiveExecutions,
  reconcileExecutionStatus,
  recordEvent,
  reopenExecution,
  startExecution,
} from "../../bot/lib/runtime.js";
import { queryExecutionsFromDb, type StoredExecutionSummary } from "../../bot/lib/runtime-db.js";
import { readTeamSchedules } from "../../bot/lib/schedules.js";
import type { JsonObject } from "../../bot/lib/types.js";
import {
  buildStepEventPayload,
  runWorkflowSteps,
  stepEventType,
} from "../../bot/lib/workflow-steps.js";
import { readYamlFile } from "../../bot/lib/yaml.js";
import { parsePaginationParams, readBody, sendJson, type RouteContext } from "../http.js";

/**
 * Attach live workflow and member display names to pre-aggregated SQLite
 * execution summaries using a single read of workflows + members per request.
 */
export function enrichStoredExecutions(
  rows: StoredExecutionSummary[],
  opts?: { workflows?: ReturnType<typeof listWorkflows>; members?: ReturnType<typeof listMembers> },
) {
  if (!rows.length) return [];
  const workflows = opts?.workflows ?? listWorkflows();
  const members = opts?.members ?? listMembers();
  const wfById = new Map(workflows.map((w) => [w.id, w]));
  const memberById = new Map(members.map((m) => [m.id, m]));

  return rows.map((row) => {
    const wf = wfById.get(row.workflow_id);
    const workflowName =
      wf?.name ?? (row.workflow_id === "webhook-chat" ? "Webhook Chat" : row.workflow_id);
    const emp = row.member_id ? memberById.get(row.member_id) : null;
    const totalSteps = row.steps.total || (Array.isArray(wf?.steps) ? wf.steps.length : 0);
    return {
      ...row,
      workflow_name: workflowName,
      member_id: emp?.id ?? row.member_id ?? null,
      member_name: emp?.name ?? null,
      steps: {
        ...row.steps,
        total: totalSteps,
      },
    };
  });
}

export async function handleExecutionRoutes({ req, res, url, pathname, kv }: RouteContext): Promise<boolean> {
  if (req.method === "GET" && pathname === "/api/schedules") {
    const members = listMembers();
    const workflows = listWorkflows();
    const memberName = new Map(members.map((m) => [m.id, m.name || m.id]));
    const workflowName = new Map(workflows.map((w) => [w.id, w.name || w.id]));
    const runCounts = countExecutionsByMemberWorkflow();
    const schedules = readTeamSchedules().map((sch) => ({
      ...sch,
      member_name: memberName.get(sch.member_id) || sch.member_id || null,
      workflow_name: workflowName.get(sch.workflow_id) || sch.workflow_id || null,
      run_count: runCounts[memberWorkflowExecutionKey(sch.member_id, sch.workflow_id)] || 0,
    }));
    sendJson(res, 200, { schedules });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/executions") {
    await reconcileActiveExecutions(kv);
    const { limit, offset } = parsePaginationParams(url);
    const memberId = url.searchParams.get("member_id")?.trim() || undefined;
    const workflowId = url.searchParams.get("workflow_id")?.trim() || undefined;
    const status = url.searchParams.get("status")?.trim() || undefined;
    const { executions: rawExecutions, total } = queryExecutionsFromDb({
      memberId,
      workflowId,
      status,
      limit,
      offset,
    });
    const executions = enrichStoredExecutions(rawExecutions);
    sendJson(res, 200, { executions, total });
    return true;
  }

  const executionDetailMatch = pathname.match(/^\/api\/executions\/(EX-\d+)$/);
  if (req.method === "GET" && executionDetailMatch) {
    const executionId = executionDetailMatch[1];
    await reconcileExecutionStatus(kv, executionId);
    const execution = readExecution(executionId);
    const dir = join(teamPaths().executionsRoot, executionId);
    const statePath = join(dir, "state.yaml");
    const state = existsSync(statePath) ? readYamlFile<Record<string, unknown>>(statePath) : null;
    const eventsDir = join(dir, "events");
    const events = existsSync(eventsDir)
      ? readdirSync(eventsDir)
          .filter((f) => f.endsWith(".yaml"))
          .sort()
          .map((f) => readYamlFile<Record<string, unknown>>(join(eventsDir, f)))
      : [];

    // AI step replies live in chat (source of truth). Resolve Event detail from
    // the linked chat and drop any duplicated summary blob from the response.
    for (const ev of events) {
      const payload = (ev.payload ?? null) as Record<string, unknown> | null;
      if (!payload) continue;
      const chatId = typeof payload.chat_id === "string" ? payload.chat_id.trim() : "";
      const memberId =
        typeof payload.member_id === "string" && payload.member_id.trim()
          ? payload.member_id.trim()
          : null;
      if (!chatId || !memberId) continue;
      try {
        const chat = getChat(memberId, chatId);
        const lastAssistant = [...(chat.messages || [])]
          .reverse()
          .find((m) => m.role === "assistant" && String(m.content || "").trim());
        const full = String(lastAssistant?.content || "").trim();
        if (full) {
          payload.summary = full;
          payload.detail_source = "chat";
          delete payload.reply;
          delete payload.text;
          ev.payload = payload;
        }
      } catch {
        // Chat may have been deleted; keep whatever was stored on the event.
      }
    }

    const tasks = listTasksOnDisk(executionId);
    const wf = listWorkflows().find((w) => w.id === execution.workflow_id);
    const workflowName =
      wf?.name ?? (execution.workflow_id === "webhook-chat" ? "Webhook Chat" : execution.workflow_id);
    const memberIdFromPayload = (payload: Record<string, unknown> | null | undefined) =>
      typeof payload?.member_id === "string" && payload.member_id.trim()
        ? payload.member_id.trim()
        : null;
    const memberIdFromConfigRef = (ref: string | undefined) => {
      if (!ref) return null;
      const match = ref.match(/(?:^|\/)members\/([^/]+)\//);
      return match?.[1] ?? null;
    };
    const memberIdFromSchedule = readTeamSchedules().find(
      (s) => s.last_execution_id === executionId,
    )?.member_id;
    const memberIdFromTask = tasks.find(
      (t) => typeof t.member_id === "string" && t.member_id,
    )?.member_id;
    const resolvedMemberId =
      memberIdFromPayload((events[0]?.payload ?? {}) as Record<string, unknown>) ||
      events
        .map((ev) => memberIdFromPayload((ev.payload ?? {}) as Record<string, unknown>))
        .find(Boolean) ||
      memberIdFromConfigRef(execution.config_ref) ||
      memberIdFromSchedule ||
      memberIdFromTask ||
      wf?.members?.[0] ||
      null;
    const emp = resolvedMemberId ? listMembers().find((e) => e.id === resolvedMemberId) : null;
    const empDetail = emp ? getMemberDetail(emp.id) : null;

    const stepEvents = events.filter(
      (ev) =>
        ev.type === "step-succeeded" ||
        ev.type === "step-failed" ||
        ev.type === "step-skipped",
    );
    const succeededSteps = stepEvents.filter((ev) => ev.type === "step-succeeded").length;
    const failedSteps = stepEvents.filter((ev) => ev.type === "step-failed").length;
    const skippedSteps = stepEvents.filter((ev) => ev.type === "step-skipped").length;
    const totalSteps = stepEvents.length || (Array.isArray(wf?.steps) ? wf.steps.length : 0);

    const appsSet = new Set<string>();
    for (const s of empDetail?.skills ?? []) {
      const label =
        typeof s === "string"
          ? s
          : (s as { name?: string; id?: string })?.name || (s as { id?: string })?.id;
      if (label) appsSet.add(String(label));
    }
    for (const ev of stepEvents) {
      const p = (ev.payload ?? {}) as Record<string, unknown>;
      const stType = String(p.step_type ?? p.type ?? "");
      if (stType && stType !== "ai" && stType !== "prompt" && stType !== "transform") {
        appsSet.add(stType.split(".")[0] || stType);
      }
    }

    let inputTokens = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
    let cacheWriteTokens = 0;
    let reasoningTokens = 0;
    let totalTokens = 0;
    let totalCostUsd = 0;
    let hasCost = false;
    let hasProviderCost = false;
    let hasEstimatedCost = false;
    const costSteps: Array<Record<string, unknown>> = [];
    const rawProviderCosts: Array<number | null> = [];
    const pendingSteps: Array<{
      stepCost: number | null;
      costSource: string;
      row: Record<string, unknown>;
    }> = [];
    for (const ev of events) {
      const p = (ev.payload ?? {}) as Record<string, unknown>;
      const a = (p.analytics ?? null) as Record<string, unknown> | null;
      if (!a) continue;
      const usage =
        a.usage && typeof a.usage === "object" ? (a.usage as Record<string, unknown>) : a;
      const inTok = Number(usage.input_tokens ?? usage.inputTokens ?? 0) || 0;
      const outTok = Number(usage.output_tokens ?? usage.outputTokens ?? 0) || 0;
      const cacheRead = Number(usage.cache_read_tokens ?? usage.cacheReadTokens ?? 0) || 0;
      const cacheWrite = Number(usage.cache_write_tokens ?? usage.cacheWriteTokens ?? 0) || 0;
      const reasoning = Number(usage.reasoning_tokens ?? usage.reasoningTokens ?? 0) || 0;
      const usageTotal = Number(usage.total_tokens ?? usage.totalTokens ?? 0) || 0;
      const stepCostRaw = Number(a.cost_usd ?? a.costUsd ?? NaN);
      const stepCost = Number.isFinite(stepCostRaw) && stepCostRaw >= 0 ? stepCostRaw : null;
      const costSource = String(a.cost_source ?? a.costSource ?? "unavailable");
      inputTokens += inTok;
      outputTokens += outTok;
      cacheReadTokens += cacheRead;
      cacheWriteTokens += cacheWrite;
      reasoningTokens += reasoning;
      totalTokens += usageTotal || inTok + outTok + cacheRead + cacheWrite;
      rawProviderCosts.push(costSource === "provider" ? stepCost : null);
      pendingSteps.push({
        stepCost,
        costSource,
        row: {
          event_id: ev.id ?? null,
          at: ev.at ?? null,
          step_id: p.step_id ?? null,
          step_type: p.step_type ?? p.type ?? null,
          provider: a.provider ?? null,
          model: a.model ?? null,
          duration_ms: Number(a.duration_ms ?? p.duration_ms ?? NaN) || null,
          tokens: {
            input: inTok,
            output: outTok,
            cache_read: cacheRead,
            cache_write: cacheWrite,
            reasoning,
            total: usageTotal || inTok + outTok + cacheRead + cacheWrite,
          },
          cost_usd: stepCost,
          cost_source: costSource,
        },
      });
    }
    const adjustedProviderCosts = expandCumulativeCostsToDeltas(rawProviderCosts);
    pendingSteps.forEach((pending, idx) => {
      const adjusted =
        pending.costSource === "provider" && adjustedProviderCosts[idx] !== null
          ? adjustedProviderCosts[idx]
          : pending.stepCost;
      pending.row.cost_usd = adjusted;
      costSteps.push(pending.row);
      if (adjusted != null) {
        totalCostUsd += adjusted;
        hasCost = true;
        if (pending.costSource === "provider") hasProviderCost = true;
        if (pending.costSource === "estimated") hasEstimatedCost = true;
      }
    });

    const startMs = Date.parse(execution.created_at);
    const endIso = typeof state?.updated_at === "string" ? state.updated_at : execution.created_at;
    const endMs = Date.parse(endIso);
    const durationMs =
      Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs
        ? endMs - startMs
        : null;

    const taskMemberIds = tasks
      .map((t) => (typeof t.member_id === "string" ? t.member_id : null))
      .filter(Boolean);
    const membersById = new Map(listMembers().map((m) => [m.id, m]));
    const logs = annotateLogAnalyticsWithStepCosts(
      listLogsForExecution(executionId, {
        memberIds: [resolvedMemberId, ...taskMemberIds],
        limit: 200,
      }).map((entry) => ({
        ...entry,
        member_name: membersById.get(entry.member_id)?.name ?? null,
      })),
    );

    sendJson(res, 200, {
      execution,
      state,
      events,
      tasks,
      logs,
      analytics: {
        workflow_id: execution.workflow_id,
        workflow_name: workflowName,
        member_id: emp?.id ?? null,
        member_name: emp?.name ?? null,
        duration_ms: durationMs,
        steps: {
          total: totalSteps,
          succeeded: succeededSteps,
          failed: failedSteps,
          skipped: skippedSteps,
        },
        apps: Array.from(appsSet),
        tokens: {
          input: inputTokens,
          output: outputTokens,
          cache_read: cacheReadTokens,
          cache_write: cacheWriteTokens,
          reasoning: reasoningTokens,
          total: totalTokens || inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens,
        },
        cost_usd: hasCost ? Number(totalCostUsd.toFixed(6)) : null,
        cost_source: hasProviderCost
          ? "provider"
          : hasEstimatedCost
            ? "estimated"
            : hasCost
              ? "mixed"
              : "unavailable",
        cost_steps: costSteps,
      },
    });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/executions") {
    const body = (await readBody(req)) as { workflow_id?: string };
    if (!body.workflow_id) {
      sendJson(res, 400, { error: "workflow_id is required" });
      return true;
    }
    const wfForStart = listWorkflows().find((w) => w.id === body.workflow_id);
    const result = await startExecution(kv, body.workflow_id, {
      memberId: wfForStart?.members?.[0] ?? null,
    });
    sendJson(res, 201, result);
    return true;
  }

  const executionRetryMatch = pathname.match(/^\/api\/executions\/(EX-\d+)\/retry-failed-step$/);
  if (req.method === "POST" && executionRetryMatch) {
    const executionId = executionRetryMatch[1];
    await reconcileExecutionStatus(kv, executionId);
    const execution = readExecution(executionId);
    if (String(execution.status).toLowerCase() !== "failed") {
      sendJson(res, 409, { error: `Execution ${executionId} is "${execution.status}", not failed.` });
      return true;
    }
    if (!workflowExists(execution.workflow_id)) {
      sendJson(res, 404, { error: `Unknown workflow "${execution.workflow_id}".` });
      return true;
    }
    const events = listExecutionEvents(executionId);
    const failedStep = findRetryableFailedStep(events);
    if (!failedStep) {
      sendJson(res, 409, { error: `No retryable failed step found on ${executionId}.` });
      return true;
    }
    const startedPayload = (events.find((ev) => ev.type === "execution-started")?.payload ??
      {}) as Record<string, unknown>;
    const memberId =
      typeof startedPayload.member_id === "string" && startedPayload.member_id.trim()
        ? startedPayload.member_id.trim()
        : listWorkflows().find((w) => w.id === execution.workflow_id)?.members?.[0] ?? null;
    const runInput =
      startedPayload.input &&
      typeof startedPayload.input === "object" &&
      !Array.isArray(startedPayload.input)
        ? (startedPayload.input as Record<string, unknown>)
        : {};

    await reopenExecution(kv, executionId);
    const retryEventId = nextExecutionEventId(executionId);
    await recordEvent(kv, {
      execution_id: executionId,
      event_id: retryEventId,
      type: "step-retry",
      payload: {
        step_id: failedStep.step_id,
        step_type: failedStep.step_type,
        index: failedStep.index,
        reason: "manual-retry-failed-step",
        ...(memberId ? { member_id: memberId } : {}),
      },
    });

    let run: Awaited<ReturnType<typeof runWorkflowSteps>>;
    try {
      run = await runWorkflowSteps({
        workflowId: execution.workflow_id,
        input: runInput,
        fromStepId: failedStep.step_id,
        executionId,
        executingMemberId: memberId,
      });
    } catch (err) {
      await finishExecution(kv, executionId, "failed");
      throw err;
    }

    let eventSeq = Number.parseInt(retryEventId, 10) + 1;
    for (const [offset, stepResult] of run.results.entries()) {
      const eventId = String(eventSeq).padStart(6, "0");
      eventSeq += 1;
      await recordEvent(kv, {
        execution_id: executionId,
        event_id: eventId,
        type: stepEventType(stepResult),
        payload: buildStepEventPayload(stepResult, run.from_step_index + offset) as JsonObject,
      });
    }
    const finished = await finishExecution(kv, executionId, run.ok ? "completed" : "failed");
    sendJson(res, 200, {
      ok: run.ok,
      execution: finished ?? { ...execution, status: run.ok ? "completed" : "failed" },
      retried_step_id: failedStep.step_id,
      retried_step_type: failedStep.step_type,
      run,
    });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/tasks") {
    const executionId = url.searchParams.get("execution_id") ?? undefined;
    const memberId = url.searchParams.get("member_id") ?? undefined;
    const status = url.searchParams.get("status") ?? undefined;
    let tasks = listTasksOnDisk(executionId);
    if (memberId) {
      tasks = tasks.filter((t) => t.member_id === memberId || t.delegate_to === memberId);
    }
    if (status) tasks = tasks.filter((t) => t.status === status);
    sendJson(res, 200, { tasks });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/tasks") {
    const body = (await readBody(req)) as {
      execution_id?: string;
      member_id?: string;
      title?: string;
      delegate_to?: string | null;
      requested_by?: string | null;
    };
    if (!body.execution_id || !body.member_id || !body.title) {
      sendJson(res, 400, { error: "execution_id, member_id, and title are required" });
      return true;
    }
    const task = await assignTask(kv, {
      execution_id: body.execution_id,
      member_id: body.member_id,
      title: body.title,
      delegate_to: body.delegate_to,
      requested_by: body.requested_by,
    });
    sendJson(res, 201, { task });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/events") {
    const body = (await readBody(req)) as {
      execution_id?: string;
      event_id?: string;
      type?: string;
      payload?: Record<string, string | number | boolean | null>;
    };
    if (!body.execution_id || !body.event_id || !body.type) {
      sendJson(res, 400, { error: "execution_id, event_id, and type are required" });
      return true;
    }
    const result = await recordEvent(kv, {
      execution_id: body.execution_id,
      event_id: body.event_id,
      type: body.type,
      payload: body.payload,
    });
    sendJson(res, 201, result);
    return true;
  }

  return false;
}

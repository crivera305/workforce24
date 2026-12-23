import { createHash, timingSafeEqual } from "node:crypto";
import { createChat, sendChatMessage } from "../../bot/lib/member-chat.js";
import { linkedWorkflowIds, listMembers, workflowExists } from "../../bot/lib/team.js";
import { teamExists, withTeam } from "../../bot/lib/paths.js";
import {
  finishExecution,
  recordEvent,
  startExecution,
  startWebhookExecution,
} from "../../bot/lib/runtime.js";
import { resolveSecret } from "../../bot/lib/team-settings.js";
import type { JsonObject } from "../../bot/lib/types.js";
import {
  buildStepEventPayload,
  runWorkflowSteps,
  stepEventType,
} from "../../bot/lib/workflow-steps.js";
import {
  readRawBody,
  safeErrorMessage,
  safeLogError,
  sendJson,
  type RouteContext,
} from "../http.js";
import { findIntegrationWebhookAdapter } from "../../bot/lib/app-registry.js";

/** Compare bearer tokens in constant time without leaking length via digesting first. */
function secretMatches(supplied: string, expected: string): boolean {
  if (!supplied || !expected) return false;
  const a = createHash("sha256").update(supplied, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

export async function handleWebhookRoutes({ req, res, url, pathname, kv }: RouteContext): Promise<boolean> {
  const workflowMatch = pathname.match(
    /^\/api\/webhooks\/team\/([^/]+)\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/workflows\/([a-z0-9]+(?:-[a-z0-9]+)*)$/,
  );
  const memberMatch = pathname.match(
    /^\/api\/webhooks\/team\/([^/]+)\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)$/,
  );

  if (req.method !== "POST" || (!workflowMatch && !memberMatch)) {
    return false;
  }

  const targetTeamId = decodeURIComponent((workflowMatch || memberMatch)![1]);
  if (!teamExists(targetTeamId)) {
    sendJson(res, 404, { error: "Not found." });
    return true;
  }

  const rawBody = await readRawBody(req);
  let body: Record<string, unknown> = {};
  if (rawBody.trim()) {
    try {
      const parsed = JSON.parse(rawBody) as unknown;
      body =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : {};
    } catch {
      sendJson(res, 400, { error: "Invalid JSON webhook payload." });
      return true;
    }
  }

  const configuredBearerSecret = withTeam(
    targetTeamId,
    () => resolveSecret("WEBHOOK_SECRET")?.trim() || "",
  );
  const authHeader = String(req.headers["authorization"] || "");
  const bearer = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const bearerValid = Boolean(configuredBearerSecret) && secretMatches(bearer, configuredBearerSecret);

  const adapter = await findIntegrationWebhookAdapter(req, body, Boolean(workflowMatch));
  if (adapter) {
    const auth = adapter.authorize({
      req,
      rawBody,
      body,
      teamId: targetTeamId,
      bearerValid,
      configuredBearerSecret,
    });
    if (!auth.ok) {
      sendJson(res, auth.status, { error: safeErrorMessage(auth.error) });
      return true;
    }
  } else if (configuredBearerSecret && !bearerValid) {
    res.setHeader("WWW-Authenticate", 'Bearer realm="webhook"');
    sendJson(res, 401, {
      error: "Unauthorized webhook request. Send Authorization: Bearer <token>.",
    });
    return true;
  }

  if (workflowMatch) {
    const teamId = decodeURIComponent(workflowMatch[1]);
    const memberId = workflowMatch[2];
    const workflowId = workflowMatch[3];
    const stageOverride = url.searchParams.get("stage")?.trim() || undefined;

    let input: Record<string, unknown>;
    let asyncRequested =
      url.searchParams.get("async") === "1" || url.searchParams.get("async") === "true";
    let responseMeta: Record<string, unknown> | undefined;
    let isDuplicate: (() => Record<string, unknown> | null) | undefined;

    if (adapter) {
      const prepared = adapter.prepareWorkflow({
        req,
        body,
        url,
        teamId: teamId,
        workflowId,
        stageOverride,
      });
      if (prepared.kind === "respond") {
        sendJson(res, prepared.status, prepared.body);
        return true;
      }
      input = prepared.input;
      asyncRequested = asyncRequested || prepared.asyncAck;
      responseMeta = prepared.responseMeta;
      isDuplicate = prepared.isDuplicate;
    } else {
      input =
        body &&
        typeof body.input === "object" &&
        body.input !== null &&
        !Array.isArray(body.input)
          ? { ...(body.input as Record<string, unknown>) }
          : body && typeof body === "object"
            ? { ...body }
            : {};
      if (stageOverride && !input.stage) input.stage = stageOverride;
    }

    return withTeam(teamId, async () => {
      if (
        !listMembers().some((e) => e.id === memberId) ||
        !workflowExists(workflowId) ||
        !linkedWorkflowIds(memberId).includes(workflowId)
      ) {
        // Same generic response for missing and unassigned targets so webhook
        // callers cannot enumerate member or workflow ids.
        sendJson(res, 404, { error: "Not found." });
        return true;
      }

      const dupBody = isDuplicate?.();
      if (dupBody) {
        sendJson(res, 200, dupBody);
        return true;
      }

      const started = await startExecution(kv, workflowId, {
        memberId,
        trigger: "webhook",
        input,
      });

      const executeAndRecord = async () => {
        let run: Awaited<ReturnType<typeof runWorkflowSteps>>;
        try {
          run = await runWorkflowSteps({
            workflowId,
            input,
            executionId: started.execution.id,
            executingMemberId: memberId,
          });
        } catch (err) {
          await finishExecution(kv, started.execution.id, "failed");
          throw err;
        }
        for (const [index, stepResult] of run.results.entries()) {
          const eventId = String(index + 2).padStart(6, "0");
          await recordEvent(kv, {
            execution_id: started.execution.id,
            event_id: eventId,
            type: stepEventType(stepResult),
            payload: buildStepEventPayload(stepResult, index) as JsonObject,
          });
        }
        const finished = await finishExecution(
          kv,
          started.execution.id,
          run.ok ? "completed" : "failed",
        );
        return { run, finished };
      };

      if (asyncRequested) {
        sendJson(res, 200, {
          ok: true,
          accepted: true,
          async: true,
          ...(responseMeta || {}),
          team_id: teamId,
          member_id: memberId,
          workflow_id: workflowId,
          execution: started.execution,
        });
        void withTeam(teamId, executeAndRecord).catch((err) => {
          console.error(
            `[webhook async] workflow=${workflowId} execution=${started.execution.id} failed:`,
            safeLogError(err),
          );
        });
        return true;
      }

      const { run, finished } = await executeAndRecord();
      sendJson(res, run.ok ? 200 : 500, {
        ok: run.ok,
        team_id: teamId,
        member_id: memberId,
        workflow_id: workflowId,
        execution: finished ?? started.execution,
        run,
      });
      return true;
    });
  }

  if (memberMatch) {
    const teamId = decodeURIComponent(memberMatch[1]);
    const memberId = memberMatch[2];
    const memberBody = body as {
      message?: string;
      prompt?: string;
      text?: string;
      chat_id?: string;
    };
    const message = String(memberBody?.message ?? memberBody?.prompt ?? memberBody?.text ?? "").trim();
    if (!message) {
      sendJson(res, 400, { error: "message (or prompt/text) is required." });
      return true;
    }
    return withTeam(teamId, async () => {
      if (!listMembers().some((e) => e.id === memberId)) {
        sendJson(res, 404, { error: "Not found." });
        return true;
      }
      const chatId = memberBody?.chat_id?.trim() || createChat(memberId, { source: "webhook" }).id;
      const started = await startWebhookExecution(kv, { memberId, chatId });
      try {
        const chat = await sendChatMessage(memberId, chatId, message, {
          execution_id: started.execution.id,
          workflow_id: "webhook-chat",
          source: "webhook",
        });
        const lastMsg = [...(chat.messages || [])].reverse().find((m) => m.role === "assistant");
        await recordEvent(kv, {
          execution_id: started.execution.id,
          event_id: "000002",
          type: "webhook-completed",
          payload: { member_id: memberId, chat_id: chat.id },
        });
        const finished = await finishExecution(kv, started.execution.id, "completed");
        sendJson(res, 200, {
          ok: true,
          team_id: teamId,
          member_id: memberId,
          chat_id: chat.id,
          execution: finished ?? started.execution,
          reply: lastMsg?.content ?? "",
          chat,
        });
      } catch (err) {
        const msg = safeErrorMessage(err);
        await recordEvent(kv, {
          execution_id: started.execution.id,
          event_id: "000002",
          type: "webhook-failed",
          payload: { member_id: memberId, chat_id: chatId, error: msg },
        });
        await finishExecution(kv, started.execution.id, "failed");
        throw err;
      }
      return true;
    });
  }

  return false;
}

import { createReadStream } from "node:fs";
import { extname } from "node:path";
import {
  createChat,
  deleteChat,
  getChat,
  getMemberAnalytics,
  listChatSummaries,
  listChats,
  sendChatMessage,
} from "../../bot/lib/member-chat.js";
import { listMemberLogs } from "../../bot/lib/member-logs.js";
import { getMemberToolActivity } from "../../bot/lib/member-tool-activity.js";
import { listSupportedModels, normalizeProvider } from "../../bot/lib/models.js";
import {
  assignMemberApp,
  assignMemberSkill,
  createMember,
  deleteMember,
  deleteMemberWorkspaceFile,
  duplicateMember,
  getMemberDetail,
  listMemberDelegators,
  listMemberSummaries,
  listMemberTemplates,
  listMemberWorkspaceFiles,
  listWorkflows,
  readMemberWorkspaceFile,
  searchApps,
  statMemberWorkspaceFile,
  searchSkills,
  setMemberDelegators,
  unassignMemberApp,
  unassignMemberSkill,
  updateMember,
  updateMemberAppPermissions,
  updateMemberPermissions,
  updateMemberSkillPermissions,
  workflowExists,
} from "../../bot/lib/team.js";
import { memberExecutionScope } from "../../bot/lib/team/execution-scope.js";
import {
  countExecutionsByMemberWorkflow,
  memberWorkflowExecutionKey,
  reconcileActiveExecutions,
} from "../../bot/lib/runtime.js";
import {
  countExecutionsByWorkflowForMemberFromDb,
  queryExecutionsFromDb,
  queryTasksFromDb,
} from "../../bot/lib/runtime-db.js";
import {
  createSchedule,
  deleteSchedule,
  listMemberSchedules,
  updateSchedule,
} from "../../bot/lib/schedules.js";
import { createPromptSchedule, type PromptDeliveryInput } from "../../bot/lib/prompt-schedules.js";
import { publicOriginFromHeaders } from "../../bot/lib/prompt-schedule-links.js";
import { providerCatalog } from "../../bot/lib/team-settings.js";
import {
  MAX_CHAT_ATTACHMENT_BYTES,
  saveChatImageAttachment,
} from "../../bot/lib/chat-attachments.js";
import {
  parsePaginationParams,
  readBody,
  readRawBuffer,
  safeErrorMessage,
  sendJson,
  type RouteContext,
} from "../http.js";
import { executeSchedule } from "../scheduler.js";
import { enrichStoredExecutions } from "./executions.js";
import { appendConfigAudit, configAuditActor } from "../../bot/lib/config-audit.js";

function memberConfigSnapshot(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object") return {};
  const obj = raw as Record<string, unknown>;
  const pick = [
    "id",
    "name",
    "description",
    "category",
    "language",
    "provider",
    "model",
    "autonomous",
    "local_backend",
    "memory_enabled",
    "webhook_enabled",
  ] as const;
  const out: Record<string, unknown> = {};
  for (const key of pick) {
    if (obj[key] !== undefined) out[key] = obj[key];
  }
  return out;
}

export function parseByteRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | null | "invalid" {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match) return "invalid";
  const rawStart = match[1] || "";
  const rawEnd = match[2] || "";
  if (!rawStart && !rawEnd) return "invalid";
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0 || size <= 0) return "invalid";
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(rawStart);
  if (!Number.isFinite(start) || start < 0 || start >= size) return "invalid";
  let end = rawEnd ? Number(rawEnd) : size - 1;
  if (!Number.isFinite(end) || end < start) return "invalid";
  end = Math.min(end, size - 1);
  return { start, end };
}

export async function handleMemberRoutes({
  req,
  res,
  url,
  pathname,
  kv,
  session,
}: RouteContext): Promise<boolean> {
  if (req.method === "GET" && pathname === "/api/members") {
    sendJson(res, 200, {
      members: listMemberSummaries(),
    });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/member-templates") {
    sendJson(res, 200, { templates: listMemberTemplates() });
    return true;
  }

  const chatAttachmentMatch = pathname.match(
    /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/chats\/attachments$/,
  );
  if (req.method === "POST" && chatAttachmentMatch) {
    const memberId = chatAttachmentMatch[1];
    try {
      getMemberDetail(memberId);
      const filename =
        url.searchParams.get("filename") ||
        String(req.headers["x-filename"] || "") ||
        "image";
      const buffer = await readRawBuffer(req, MAX_CHAT_ATTACHMENT_BYTES + 1);
      const attachment = saveChatImageAttachment(memberId, {
        filename,
        buffer,
      });
      sendJson(res, 201, { attachment });
    } catch (err) {
      const message = safeErrorMessage(err);
      sendJson(res, /too large/i.test(message) ? 413 : 400, { error: message });
    }
    return true;
  }

  const chatMessageMatch = pathname.match(
    /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/chats\/([^/]+)\/messages$/,
  );
  if (req.method === "POST" && chatMessageMatch) {
    const memberId = chatMessageMatch[1];
    const chatId = chatMessageMatch[2];
    const body = (await readBody(req)) as {
      message?: string;
      attachments?: Array<{ path?: string; name?: string } | string>;
    };
    const wantsStream =
      url.searchParams.get("stream") === "1" ||
      String(req.headers.accept || "").includes("text/event-stream");
    if (wantsStream) {
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      });
      const writeEvent = (eventName: string, payload: unknown) => {
        if (res.writableEnded || res.destroyed) return;
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
      };
      const keepalive = setInterval(() => {
        if (!res.writableEnded && !res.destroyed) {
          res.write(": keepalive\n\n");
        }
      }, 15_000);
      const cleanup = () => clearInterval(keepalive);
      req.on("close", cleanup);
      try {
        const chat = await sendChatMessage(memberId, chatId, body.message ?? "", {
          attachments: body.attachments,
          origin: publicOriginFromHeaders(req.headers),
          onEvent: (ev: { type: string }) => writeEvent(ev.type, ev),
        });
        writeEvent("done", { chat });
      } catch (err) {
        writeEvent("error", {
          error: safeErrorMessage(err),
        });
      } finally {
        cleanup();
        if (!res.writableEnded) res.end();
      }
      return true;
    }
    const chat = await sendChatMessage(memberId, chatId, body.message ?? "", {
      attachments: body.attachments,
      origin: publicOriginFromHeaders(req.headers),
    });
    sendJson(res, 201, { chat });
    return true;
  }

  const chatMatch = pathname.match(
    /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/chats\/([^/]+)$/,
  );
  if (req.method === "GET" && chatMatch) {
    sendJson(res, 200, { chat: getChat(chatMatch[1], chatMatch[2]) });
    return true;
  }
  if (req.method === "DELETE" && chatMatch) {
    sendJson(res, 200, deleteChat(chatMatch[1], chatMatch[2]));
    return true;
  }

  const chatsMatch = pathname.match(/^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/chats$/);
  if (req.method === "GET" && chatsMatch) {
    sendJson(res, 200, { chats: listChats(chatsMatch[1]) });
    return true;
  }
  if (req.method === "POST" && chatsMatch) {
    sendJson(res, 201, { chat: createChat(chatsMatch[1]) });
    return true;
  }

  const duplicateMatch = pathname.match(/^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/duplicate$/);
  if (req.method === "POST" && duplicateMatch) {
    const sourceId = duplicateMatch[1];
    const body = (await readBody(req)) as { id?: string; name?: string };
    const member = await duplicateMember(sourceId, { id: body.id, name: body.name });
    appendConfigAudit({
      action: "member.duplicated",
      entity_type: "member",
      entity_id: member.id,
      actor: configAuditActor(session),
      summary: `Duplicated member "${sourceId}" as "${member.name || member.id}"`,
      after: memberConfigSnapshot(member),
    });
    sendJson(res, 201, { member });
    return true;
  }

  const schedulesMatch = pathname.match(/^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/schedules$/);
  if (req.method === "GET" && schedulesMatch) {
    const memberId = schedulesMatch[1];
    getMemberDetail(memberId);
    const runCounts = countExecutionsByMemberWorkflow();
    const schedules = listMemberSchedules(memberId).map((sch) => ({
      ...sch,
      run_count: runCounts[memberWorkflowExecutionKey(sch.member_id, sch.workflow_id)] || 0,
    }));
    sendJson(res, 200, { schedules });
    return true;
  }
  if (req.method === "POST" && schedulesMatch) {
    const memberId = schedulesMatch[1];
    getMemberDetail(memberId);
    const body = (await readBody(req)) as {
      workflow_id?: string;
      prompt?: string;
      prompt_title?: string;
      name?: string;
      mode?: "once" | "recurring";
      run_at?: string;
      interval_minutes?: number;
      days_of_week?: number[] | null;
      time_of_day?: string | null;
      timezone_offset_minutes?: number | null;
      next_run_at?: string | null;
      input?: Record<string, unknown>;
      delivery?: { type?: string; channel?: string; who?: string };
    };
    const workflowId = typeof body.workflow_id === "string" ? body.workflow_id.trim() : "";
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!workflowId && !prompt) {
      sendJson(res, 400, { error: "workflow_id or prompt is required." });
      return true;
    }
    if (workflowId && !workflowExists(workflowId)) {
      sendJson(res, 404, { error: `Unknown workflow "${workflowId}".` });
      return true;
    }
    try {
      if (!workflowId) {
        // Prompt schedules generate an ai.run workflow with a delivery step and point the schedule at it.
        const created = createPromptSchedule({
          member_id: memberId,
          prompt,
          prompt_title: body.prompt_title,
          name: body.name,
          mode: body.mode === "recurring" ? "recurring" : "once",
          run_at: body.run_at ?? null,
          interval_minutes: body.interval_minutes ?? null,
          days_of_week: body.days_of_week ?? null,
          time_of_day: body.time_of_day ?? null,
          timezone_offset_minutes: body.timezone_offset_minutes ?? null,
          next_run_at: body.next_run_at ?? null,
          input: body.input ?? {},
          delivery: body.delivery as PromptDeliveryInput | undefined,
        });
        sendJson(res, 201, created);
        return true;
      }
      const schedule = createSchedule({
        member_id: memberId,
        workflow_id: workflowId,
        name: body.name,
        mode: body.mode === "recurring" ? "recurring" : "once",
        run_at: body.run_at ?? null,
        interval_minutes: body.interval_minutes ?? null,
        days_of_week: body.days_of_week ?? null,
        time_of_day: body.time_of_day ?? null,
        timezone_offset_minutes: body.timezone_offset_minutes ?? null,
        next_run_at: body.next_run_at ?? null,
        input: body.input ?? {},
      });
      sendJson(res, 201, { schedule });
    } catch (err) {
      sendJson(res, 400, { error: safeErrorMessage(err) });
    }
    return true;
  }

  const scheduleRunMatch = pathname.match(
    /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/schedules\/(sch_[a-z0-9]+)\/run$/,
  );
  if (req.method === "POST" && scheduleRunMatch) {
    const memberId = scheduleRunMatch[1];
    const scheduleId = scheduleRunMatch[2];
    getMemberDetail(memberId);
    const sch = listMemberSchedules(memberId).find((s) => s.id === scheduleId);
    if (!sch) {
      sendJson(res, 404, { error: `Schedule "${scheduleId}" not found.` });
      return true;
    }
    const result = await executeSchedule(kv, sch);
    sendJson(res, result.ok ? 200 : 500, result);
    return true;
  }

  const scheduleItemMatch = pathname.match(
    /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/schedules\/(sch_[a-z0-9]+)$/,
  );
  if (req.method === "PATCH" && scheduleItemMatch) {
    const memberId = scheduleItemMatch[1];
    const scheduleId = scheduleItemMatch[2];
    getMemberDetail(memberId);
    const existing = listMemberSchedules(memberId).find((s) => s.id === scheduleId);
    if (!existing) {
      sendJson(res, 404, { error: `Schedule "${scheduleId}" not found.` });
      return true;
    }
    const body = (await readBody(req)) as {
      enabled?: boolean;
      name?: string;
      workflow_id?: string;
      mode?: "once" | "recurring";
      run_at?: string | null;
      interval_minutes?: number | null;
      days_of_week?: number[] | null;
      time_of_day?: string | null;
      timezone_offset_minutes?: number | null;
      next_run_at?: string | null;
      input?: Record<string, unknown>;
    };
    if (typeof body.workflow_id === "string" && body.workflow_id.trim()) {
      if (!workflowExists(body.workflow_id.trim())) {
        sendJson(res, 404, { error: `Unknown workflow "${body.workflow_id}".` });
        return true;
      }
    }
    try {
      const updated = updateSchedule(scheduleId, {
        ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
        ...(typeof body.name === "string" ? { name: body.name } : {}),
        ...(typeof body.workflow_id === "string" ? { workflow_id: body.workflow_id } : {}),
        ...(body.mode === "once" || body.mode === "recurring" ? { mode: body.mode } : {}),
        ...(body.run_at !== undefined ? { run_at: body.run_at } : {}),
        ...(body.interval_minutes !== undefined ? { interval_minutes: body.interval_minutes } : {}),
        ...(body.days_of_week !== undefined ? { days_of_week: body.days_of_week } : {}),
        ...(body.time_of_day !== undefined ? { time_of_day: body.time_of_day } : {}),
        ...(body.timezone_offset_minutes !== undefined
          ? { timezone_offset_minutes: body.timezone_offset_minutes }
          : {}),
        ...(body.next_run_at !== undefined ? { next_run_at: body.next_run_at } : {}),
        ...(body.input && typeof body.input === "object" && !Array.isArray(body.input)
          ? { input: body.input }
          : {}),
      });
      if (!updated) {
        sendJson(res, 404, { error: `Schedule "${scheduleId}" not found.` });
        return true;
      }
      sendJson(res, 200, { schedule: updated });
    } catch (err) {
      sendJson(res, 400, { error: safeErrorMessage(err) });
    }
    return true;
  }
  if (req.method === "DELETE" && scheduleItemMatch) {
    const scheduleId = scheduleItemMatch[2];
    const removed = deleteSchedule(scheduleId);
    if (!removed) {
      sendJson(res, 404, { error: `Schedule "${scheduleId}" not found.` });
      return true;
    }
    sendJson(res, 200, { deleted: true });
    return true;
  }

  const workspaceMatch = pathname.match(/^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/workspace$/);
  if (req.method === "GET" && workspaceMatch) {
    const memberId = workspaceMatch[1];
    const limit = Number(url.searchParams.get("limit") || "1000");
    const query = url.searchParams.get("q") || "";
    sendJson(res, 200, {
      member_id: memberId,
      ...listMemberWorkspaceFiles(memberId, Number.isFinite(limit) ? limit : 1000, query),
    });
    return true;
  }

  const workspaceFileMatch = pathname.match(
    /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/workspace\/file$/,
  );
  if (req.method === "GET" && workspaceFileMatch) {
    const memberId = workspaceFileMatch[1];
    const filePath = url.searchParams.get("path") || "";
    if (url.searchParams.get("raw") === "1") {
      const result = statMemberWorkspaceFile(memberId, filePath);
      const ext = extname(result.path).toLowerCase();
      const mimeMap: Record<string, string> = {
        ".pdf": "application/pdf",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".gif": "image/gif",
        ".webp": "image/webp",
        ".svg": "image/svg+xml",
        ".mp4": "video/mp4",
        ".m4v": "video/x-m4v",
        ".webm": "video/webm",
        ".mov": "video/quicktime",
        ".html": "text/html; charset=utf-8",
        ".htm": "text/html; charset=utf-8",
      };
      const contentType = mimeMap[ext] || "application/octet-stream";
      // Raw workspace files are intentionally framed by the preview iframe, so
      // allow same-origin framing. HTML previews get a CSP sandbox (opaque
      // origin) so direct navigation cannot run scripts with portal cookies.
      res.setHeader("x-frame-options", "SAMEORIGIN");
      res.setHeader(
        "content-security-policy",
        contentType.toLowerCase().startsWith("text/html")
          ? "sandbox allow-scripts allow-forms allow-popups allow-modals; frame-ancestors 'self'"
          : "frame-ancestors 'self'",
      );
      const rangeHeader =
        typeof req.headers.range === "string" ? req.headers.range : undefined;
      const range = parseByteRange(rangeHeader, result.size);
      if (range === "invalid") {
        res.writeHead(416, {
          "content-range": `bytes */${result.size}`,
          "accept-ranges": "bytes",
        });
        res.end();
        return true;
      }
      if (range) {
        res.writeHead(206, {
          "content-type": contentType,
          "content-disposition": "inline",
          "content-length": String(range.end - range.start + 1),
          "content-range": `bytes ${range.start}-${range.end}/${result.size}`,
          "accept-ranges": "bytes",
          "cache-control": "no-store",
        });
        const stream = createReadStream(result.full, {
          start: range.start,
          end: range.end,
        });
        stream.on("error", () => res.destroy());
        stream.pipe(res);
        return true;
      }
      res.writeHead(200, {
        "content-type": contentType,
        "content-disposition": "inline",
        "content-length": String(result.size),
        "accept-ranges": "bytes",
        "cache-control": "no-store",
      });
      if (result.size === 0) {
        res.end();
        return true;
      }
      const stream = createReadStream(result.full);
      stream.on("error", () => res.destroy());
      stream.pipe(res);
      return true;
    }
    sendJson(res, 200, readMemberWorkspaceFile(memberId, filePath));
    return true;
  }
  if (req.method === "DELETE" && workspaceFileMatch) {
    const memberId = workspaceFileMatch[1];
    const filePath = url.searchParams.get("path") || "";
    sendJson(res, 200, deleteMemberWorkspaceFile(memberId, filePath));
    return true;
  }

  const logsMatch = pathname.match(/^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/logs$/);
  if (req.method === "GET" && logsMatch) {
    const memberId = logsMatch[1];
    getMemberDetail(memberId);
    const limit = Number(url.searchParams.get("limit") || "100");
    sendJson(res, 200, {
      member_id: memberId,
      logs: listMemberLogs(memberId, Number.isFinite(limit) ? limit : 100),
    });
    return true;
  }

  const toolsMatch = pathname.match(/^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/tools$/);
  if (req.method === "GET" && toolsMatch) {
    const memberId = toolsMatch[1];
    try {
      sendJson(res, 200, getMemberToolActivity(memberId));
    } catch (err) {
      sendJson(res, 400, { error: safeErrorMessage(err) });
    }
    return true;
  }

  const analyticsMatch = pathname.match(/^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/analytics$/);
  if (req.method === "GET" && analyticsMatch) {
    const memberId = analyticsMatch[1];
    getMemberDetail(memberId);
    sendJson(res, 200, { analytics: getMemberAnalytics(memberId) });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/models") {
    const provider = normalizeProvider(url.searchParams.get("provider"));
    const enabled = providerCatalog().map((p) => p.id);
    if (!enabled.includes(provider)) {
      sendJson(res, 400, { error: `Provider "${provider}" is disabled in Team Settings.` });
      return true;
    }
    const forceRefresh = url.searchParams.get("refresh") === "1";
    const result = await listSupportedModels(provider, { forceRefresh });
    sendJson(res, 200, { ...result, providers: providerCatalog() });
    return true;
  }

  const memberMatch = pathname.match(/^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)$/);
  if (req.method === "PATCH" && memberMatch) {
    const memberId = memberMatch[1];
    const body = (await readBody(req)) as {
      name?: string;
      description?: string;
      category?: string;
      language?: string;
      provider?: string;
      model?: string;
      autonomous?: boolean;
      local_backend?: string;
      agents_md?: string;
      instructions?: string;
      memory_enabled?: boolean;
      webhook_enabled?: boolean;
      voice?: Record<string, unknown>;
    };
    let before: unknown;
    try {
      before = getMemberDetail(memberId).member ?? null;
    } catch {
      before = undefined;
    }
    const member = await updateMember(memberId, body);
    appendConfigAudit({
      action: "member.updated",
      entity_type: "member",
      entity_id: memberId,
      actor: configAuditActor(session),
      summary: `Updated member "${member.name || memberId}"`,
      changed_fields: Object.keys(body)
        .filter((key) => (body as Record<string, unknown>)[key] !== undefined)
        .sort(),
      before: memberConfigSnapshot(before),
      after: memberConfigSnapshot(member),
    });
    sendJson(res, 200, { member });
    return true;
  }

  if (req.method === "DELETE" && memberMatch) {
    const memberId = memberMatch[1];
    const purge = url.searchParams.get("purge_workspace") === "true";
    let before: unknown;
    try {
      before = getMemberDetail(memberId).member ?? null;
    } catch {
      before = undefined;
    }
    const deleted = deleteMember(memberId, { purgeWorkspace: purge });
    appendConfigAudit({
      action: "member.deleted",
      entity_type: "member",
      entity_id: memberId,
      actor: configAuditActor(session),
      summary: `Deleted member "${(before as { name?: string } | null)?.name || memberId}"`,
      before: memberConfigSnapshot(before),
    });
    sendJson(res, 200, deleted);
    return true;
  }

  const executionsMatch = pathname.match(
    /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/executions$/,
  );
  if (req.method === "GET" && executionsMatch) {
    const memberId = executionsMatch[1];
    getMemberDetail(memberId);
    await reconcileActiveExecutions(kv);
    const workflows = listWorkflows();
    const { extraExecutionIds: scheduleExecutionIds, soleWorkflowIds } = memberExecutionScope(
      memberId,
      workflows,
    );
    const { limit, offset } = parsePaginationParams(url);
    const workflowId = url.searchParams.get("workflow_id")?.trim() || undefined;
    const status = url.searchParams.get("status")?.trim() || undefined;
    const { executions: rawExecutions, total } = queryExecutionsFromDb({
      memberId,
      extraExecutionIds: scheduleExecutionIds,
      soleWorkflowIds,
      workflowId,
      status,
      limit,
      offset,
    });
    const executions = enrichStoredExecutions(rawExecutions, { workflows });
    sendJson(res, 200, { executions, total });
    return true;
  }

  if (req.method === "GET" && memberMatch) {
    const memberId = memberMatch[1];
    const detail = getMemberDetail(memberId);
    const includeExecutions = url.searchParams.get("executions") !== "0";
    const tasks = queryTasksFromDb({ memberId });
    const workflows = listWorkflows();
    const { extraExecutionIds: scheduleExecutionIds, soleWorkflowIds } = memberExecutionScope(
      memberId,
      workflows,
    );

    const memberExecutionCounts = countExecutionsByWorkflowForMemberFromDb(memberId, {
      extraExecutionIds: scheduleExecutionIds,
      soleWorkflowIds,
    });

    let executions: ReturnType<typeof enrichStoredExecutions> = [];
    let executionsTotal = Object.values(memberExecutionCounts).reduce((a, b) => a + b, 0);
    if (includeExecutions) {
      await reconcileActiveExecutions(kv);
      const result = queryExecutionsFromDb({
        memberId,
        extraExecutionIds: scheduleExecutionIds,
        soleWorkflowIds,
      });
      executionsTotal = result.total;
      executions = enrichStoredExecutions(result.executions, { workflows });
    }

    sendJson(res, 200, {
      ...detail,
      workflows: detail.workflows.map((w) => ({
        ...w,
        execution_count: memberExecutionCounts[w.id] || 0,
      })),
      tasks,
      executions,
      executions_total: executionsTotal,
      chats: listChatSummaries(memberId),
    });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/members") {
    const body = (await readBody(req)) as {
      id?: string;
      name?: string;
      description?: string;
      category?: string;
      language?: string;
      provider?: string;
      model?: string;
      autonomous?: boolean;
      apps?: string[];
      skills?: string[];
      memory_enabled?: boolean;
      webhook_enabled?: boolean;
      template?: string;
      app_permissions?: Record<string, { tools?: string[]; procedures?: string[] }>;
    };
    if (!body.id || (!body.template && (!body.name || !body.description))) {
      sendJson(res, 400, {
        error: "id is required; name and description are required unless a template is given",
      });
      return true;
    }
    const member = await createMember({
      id: body.id,
      name: body.name ?? "",
      description: body.description ?? "",
      category: body.category,
      language: body.language,
      provider: body.provider,
      model: body.model ?? "auto",
      autonomous: body.autonomous,
      apps: body.apps,
      skills: body.skills,
      app_permissions: body.app_permissions,
      memory_enabled: body.memory_enabled,
      webhook_enabled: body.webhook_enabled,
      template: body.template,
    });
    appendConfigAudit({
      action: "member.created",
      entity_type: "member",
      entity_id: member.id,
      actor: configAuditActor(session),
      summary: `Created member "${member.name || member.id}"`,
      after: {
        ...memberConfigSnapshot(member),
        ...(Array.isArray(body.apps) ? { apps: body.apps } : {}),
        ...(Array.isArray(body.skills) ? { skills: body.skills } : {}),
      },
    });
    sendJson(res, 201, { member });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/apps") {
    const q = url.searchParams.get("q") ?? "";
    sendJson(res, 200, { apps: searchApps(q), query: q });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/skills") {
    const q = url.searchParams.get("q") ?? "";
    sendJson(res, 200, { skills: searchSkills(q), query: q });
    return true;
  }

  const permissionsMatch = pathname.match(
    /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/permissions$/,
  );
  if (req.method === "PATCH" && permissionsMatch) {
    const memberId = permissionsMatch[1];
    const body = (await readBody(req)) as {
      members?: string[];
      delegated_by?: string[];
      knowledge?: string[];
      tools?: string[];
      workflows?: string[];
    };
    const { delegated_by, ...patch } = body;
    const permissions = updateMemberPermissions(memberId, patch);
    const delegatedBy =
      delegated_by !== undefined
        ? setMemberDelegators(memberId, delegated_by)
        : listMemberDelegators(memberId);
    appendConfigAudit({
      action: "member.permissions_updated",
      entity_type: "member",
      entity_id: memberId,
      actor: configAuditActor(session),
      summary: `Updated permissions for member "${memberId}"`,
      changed_fields: [
        ...Object.keys(patch).filter((key) => (patch as Record<string, unknown>)[key] !== undefined),
        ...(delegated_by !== undefined ? ["delegated_by"] : []),
      ].sort(),
      after: { permissions, delegated_by: delegatedBy },
    });
    sendJson(res, 200, { permissions, delegated_by: delegatedBy });
    return true;
  }

  // Note: integration-specific GET/PUT /api/members/:id/apps/<appId> routes run earlier
  // in dispatchIntegrationTeamRoutes; POST/PATCH/DELETE here manage assignments & permissions.
  const memberAppsMatch = pathname.match(
    /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/apps(?:\/([a-z0-9]+(?:-[a-z0-9]+)*))?$/,
  );
  if (memberAppsMatch) {
    const memberId = memberAppsMatch[1];
    const appId = memberAppsMatch[2];

    if (req.method === "POST" && !appId) {
      const body = (await readBody(req)) as {
        app_id?: string;
        skill_id?: string;
        permissions?: { tools?: string[]; procedures?: string[] };
      };
      const id = body.app_id || body.skill_id;
      if (!id) {
        sendJson(res, 400, { error: "app_id is required" });
        return true;
      }
      const assigned = assignMemberApp(memberId, id, body.permissions);
      appendConfigAudit({
        action: "member.app_assigned",
        entity_type: "member",
        entity_id: memberId,
        actor: configAuditActor(session),
        summary: `Assigned app "${id}" to member "${memberId}"`,
        after: { app_id: id, permissions: body.permissions ?? null },
      });
      sendJson(res, 201, assigned);
      return true;
    }

    if (req.method === "PATCH" && appId) {
      const body = (await readBody(req)) as {
        permissions?: { tools?: string[]; procedures?: string[] };
      };
      if (!body.permissions) {
        sendJson(res, 400, { error: "permissions is required" });
        return true;
      }
      const app = updateMemberAppPermissions(memberId, appId, body.permissions);
      appendConfigAudit({
        action: "member.app_permissions_updated",
        entity_type: "member",
        entity_id: memberId,
        actor: configAuditActor(session),
        summary: `Updated app "${appId}" permissions for member "${memberId}"`,
        after: { app_id: appId, permissions: body.permissions },
      });
      sendJson(res, 200, { app });
      return true;
    }

    if (req.method === "DELETE" && appId) {
      const member = unassignMemberApp(memberId, appId);
      appendConfigAudit({
        action: "member.app_unassigned",
        entity_type: "member",
        entity_id: memberId,
        actor: configAuditActor(session),
        summary: `Unassigned app "${appId}" from member "${memberId}"`,
        before: { app_id: appId },
      });
      sendJson(res, 200, { member });
      return true;
    }
  }

  const memberSkillsMatch = pathname.match(
    /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/skills(?:\/([a-z0-9]+(?:-[a-z0-9]+)*))?$/,
  );
  if (memberSkillsMatch) {
    const memberId = memberSkillsMatch[1];
    const skillId = memberSkillsMatch[2];

    if (req.method === "POST" && !skillId) {
      const body = (await readBody(req)) as {
        skill_id?: string;
        permissions?: { tools?: string[]; procedures?: string[] };
      };
      if (!body.skill_id) {
        sendJson(res, 400, { error: "skill_id is required" });
        return true;
      }
      const assignedSkill = assignMemberSkill(memberId, body.skill_id, body.permissions);
      appendConfigAudit({
        action: "member.skill_assigned",
        entity_type: "member",
        entity_id: memberId,
        actor: configAuditActor(session),
        summary: `Assigned skill "${body.skill_id}" to member "${memberId}"`,
        after: { skill_id: body.skill_id, permissions: body.permissions ?? null },
      });
      sendJson(res, 201, assignedSkill);
      return true;
    }

    if (req.method === "PATCH" && skillId) {
      const body = (await readBody(req)) as {
        permissions?: { tools?: string[]; procedures?: string[] };
      };
      if (!body.permissions) {
        sendJson(res, 400, { error: "permissions is required" });
        return true;
      }
      const skill = updateMemberSkillPermissions(memberId, skillId, body.permissions);
      appendConfigAudit({
        action: "member.skill_permissions_updated",
        entity_type: "member",
        entity_id: memberId,
        actor: configAuditActor(session),
        summary: `Updated skill "${skillId}" permissions for member "${memberId}"`,
        after: { skill_id: skillId, permissions: body.permissions },
      });
      sendJson(res, 200, { skill });
      return true;
    }

    if (req.method === "DELETE" && skillId) {
      const member = unassignMemberSkill(memberId, skillId);
      appendConfigAudit({
        action: "member.skill_unassigned",
        entity_type: "member",
        entity_id: memberId,
        actor: configAuditActor(session),
        summary: `Unassigned skill "${skillId}" from member "${memberId}"`,
        before: { skill_id: skillId },
      });
      sendJson(res, 200, { member });
      return true;
    }
  }

  return false;
}

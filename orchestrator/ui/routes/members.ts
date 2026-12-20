import { extname } from "node:path";
import {
  createChat,
  getChat,
  getMemberAnalytics,
  listChatSummaries,
  listChats,
  sendChatMessage,
} from "../../bot/lib/member-chat.js";
import { listMemberLogs } from "../../bot/lib/member-logs.js";
import { listSupportedModels, normalizeProvider } from "../../bot/lib/models.js";
import {
  assignMemberApp,
  assignMemberSkill,
  createMember,
  deleteMember,
  deleteMemberWorkspaceFile,
  duplicateMember,
  getMemberDetail,
  linkedWorkflowIds,
  listMemberDelegators,
  listMemberTemplates,
  listMemberWorkspaceFiles,
  listMembers,
  listWorkflows,
  readMemberWorkspaceFile,
  readMemberWorkspaceFileBytes,
  searchApps,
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
import { providerCatalog } from "../../bot/lib/team-settings.js";
import { parsePaginationParams, readBody, sendJson, type RouteContext } from "../http.js";
import { executeSchedule } from "../scheduler.js";
import { enrichStoredExecutions } from "./executions.js";

export async function handleMemberRoutes({ req, res, url, pathname, kv }: RouteContext): Promise<boolean> {
  if (req.method === "GET" && pathname === "/api/members") {
    sendJson(res, 200, {
      members: listMembers().map((e) => ({ ...e, workflows_count: linkedWorkflowIds(e.id).length })),
    });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/member-templates") {
    sendJson(res, 200, { templates: listMemberTemplates() });
    return true;
  }

  const chatMessageMatch = pathname.match(
    /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/chats\/([^/]+)\/messages$/,
  );
  if (req.method === "POST" && chatMessageMatch) {
    const memberId = chatMessageMatch[1];
    const chatId = chatMessageMatch[2];
    const body = (await readBody(req)) as { message?: string };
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
          onEvent: (ev: { type: string }) => writeEvent(ev.type, ev),
        });
        writeEvent("done", { chat });
      } catch (err) {
        writeEvent("error", {
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        cleanup();
        if (!res.writableEnded) res.end();
      }
      return true;
    }
    const chat = await sendChatMessage(memberId, chatId, body.message ?? "");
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
      name?: string;
      mode?: "once" | "recurring";
      run_at?: string;
      interval_minutes?: number;
      next_run_at?: string | null;
      input?: Record<string, unknown>;
    };
    if (!body.workflow_id) {
      sendJson(res, 400, { error: "workflow_id is required." });
      return true;
    }
    if (!workflowExists(body.workflow_id)) {
      sendJson(res, 404, { error: `Unknown workflow "${body.workflow_id}".` });
      return true;
    }
    try {
      const schedule = createSchedule({
        member_id: memberId,
        workflow_id: body.workflow_id,
        name: body.name,
        mode: body.mode === "recurring" ? "recurring" : "once",
        run_at: body.run_at ?? null,
        interval_minutes: body.interval_minutes ?? null,
        next_run_at: body.next_run_at ?? null,
        input: body.input ?? {},
      });
      sendJson(res, 201, { schedule });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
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
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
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
      const result = readMemberWorkspaceFileBytes(memberId, filePath);
      const ext = extname(result.path).toLowerCase();
      const mimeMap: Record<string, string> = {
        ".pdf": "application/pdf",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".gif": "image/gif",
        ".webp": "image/webp",
        ".svg": "image/svg+xml",
        ".html": "text/html; charset=utf-8",
        ".htm": "text/html; charset=utf-8",
      };
      res.writeHead(200, {
        "content-type": mimeMap[ext] || "application/octet-stream",
        "content-disposition": "inline",
        "content-length": String(result.bytes.length),
        "cache-control": "no-store",
      });
      res.end(result.bytes);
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
      provider?: string;
      model?: string;
      autonomous?: boolean;
      local_backend?: string;
      agents_md?: string;
      instructions?: string;
    };
    const member = await updateMember(memberId, body);
    sendJson(res, 200, { member });
    return true;
  }

  if (req.method === "DELETE" && memberMatch) {
    const memberId = memberMatch[1];
    const purge = url.searchParams.get("purge_workspace") === "true";
    sendJson(res, 200, deleteMember(memberId, { purgeWorkspace: purge }));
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
    const scheduleExecutionIds = listMemberSchedules(memberId)
      .map((s) => s.last_execution_id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
    const soleWorkflowIds = workflows
      .filter((w) => Array.isArray(w.members) && w.members.length === 1 && w.members[0] === memberId)
      .map((w) => w.id);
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
    const scheduleExecutionIds = listMemberSchedules(memberId)
      .map((s) => s.last_execution_id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
    const workflows = listWorkflows();
    const soleWorkflowIds = workflows
      .filter((w) => Array.isArray(w.members) && w.members.length === 1 && w.members[0] === memberId)
      .map((w) => w.id);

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
      provider?: string;
      model?: string;
      autonomous?: boolean;
      apps?: string[];
      skills?: string[];
      template?: string;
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
      provider: body.provider,
      model: body.model ?? "auto",
      autonomous: body.autonomous,
      apps: body.apps,
      skills: body.skills,
      template: body.template,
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
      sendJson(res, 201, assignMemberApp(memberId, id, body.permissions));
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
      sendJson(res, 200, { app });
      return true;
    }

    if (req.method === "DELETE" && appId) {
      const member = unassignMemberApp(memberId, appId);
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
      sendJson(res, 201, assignMemberSkill(memberId, body.skill_id, body.permissions));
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
      sendJson(res, 200, { skill });
      return true;
    }

    if (req.method === "DELETE" && skillId) {
      const member = unassignMemberSkill(memberId, skillId);
      sendJson(res, 200, { member });
      return true;
    }
  }

  return false;
}

import {
  createCatalogApp,
  createCatalogMemberTemplate,
  createCatalogSkill,
  createCatalogWorkflow,
  deleteCatalogApp,
  deleteCatalogMemberTemplate,
  deleteCatalogSkill,
  deleteCatalogWorkflow,
  getCatalogApp,
  getCatalogMemberTemplate,
  getCatalogSkill,
  getCatalogWorkflow,
  listCatalogApps,
  listCatalogMemberTemplates,
  listCatalogSkills,
  listCatalogSummary,
  listCatalogWorkflows,
  readCatalogAppInstructions,
  readCatalogMemberInstructions,
  readCatalogSkillInstructions,
  updateCatalogApp,
  updateCatalogMemberTemplate,
  updateCatalogSkill,
  updateCatalogWorkflow,
} from "../../bot/lib/catalog.js";
import { normalizeWorkflowStepsInput } from "../../bot/lib/team.js";
import { DEFAULT_TEAM_ID } from "../../bot/lib/paths.js";
import { SkillMdError, importSkillMd, searchSkillMd } from "../../bot/lib/skillmd.js";
import {
  createTeam,
  deleteTeam,
  getTeam,
  listTeams,
  updateTeamRecord,
} from "../../bot/lib/team-settings.js";
import { assistWorkflow } from "../../bot/lib/workflow-assist.js";
import { workflowStepTypes } from "../../bot/lib/workflow-steps.js";
import { readBody, safeErrorMessage, sendJson, type RouteContext } from "../http.js";

export async function handleCatalogAndTeamRoutes({
  req,
  res,
  url,
  pathname,
  session,
}: RouteContext): Promise<boolean> {
  if (req.method === "GET" && pathname === "/api/team") {
    // Team isolation: non-super users only ever see teams they belong to.
    const allTeams = listTeams();
    const accessible = session?.superAdmin
      ? allTeams
      : allTeams.filter((team) =>
          session?.teams.some((membership) => membership.team_id === team.id),
        );
    const defaultTeam = accessible.some((team) => team.id === DEFAULT_TEAM_ID)
      ? DEFAULT_TEAM_ID
      : accessible[0]?.id ?? null;
    sendJson(res, 200, { teams: accessible, default: defaultTeam });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/catalog") {
    sendJson(res, 200, listCatalogSummary());
    return true;
  }

  if (req.method === "GET" && pathname === "/api/catalog/apps") {
    sendJson(res, 200, { apps: listCatalogApps() });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/catalog/apps") {
    const body = (await readBody(req)) as {
      id?: string;
      name?: string;
      description?: string;
      software?: string[];
      tools?: string[];
      procedures?: string[];
      instructions?: string;
    };
    if (!body.id || !body.name) {
      sendJson(res, 400, { error: "id and name are required" });
      return true;
    }
    const app = createCatalogApp(body as { id: string; name: string });
    sendJson(res, 201, { app });
    return true;
  }

  const catalogAppMatch = pathname.match(/^\/api\/catalog\/apps\/([a-z0-9]+(?:-[a-z0-9]+)*)$/);
  if (catalogAppMatch) {
    const appId = catalogAppMatch[1];
    if (req.method === "GET") {
      const app = getCatalogApp(appId);
      if (!app) {
        sendJson(res, 404, { error: `Unknown app "${appId}"` });
        return true;
      }
      sendJson(res, 200, { app, instructions: readCatalogAppInstructions(appId) });
      return true;
    }
    if (req.method === "PATCH") {
      const body = (await readBody(req)) as {
        name?: string;
        description?: string;
        software?: string[];
        tools?: string[];
        procedures?: string[];
        instructions?: string;
      };
      const app = updateCatalogApp(appId, body);
      sendJson(res, 200, { app });
      return true;
    }
    if (req.method === "DELETE") {
      sendJson(res, 200, deleteCatalogApp(appId));
      return true;
    }
  }

  if (req.method === "GET" && pathname === "/api/catalog/members") {
    sendJson(res, 200, { members: listCatalogMemberTemplates() });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/catalog/members") {
    const body = (await readBody(req)) as {
      id?: string;
      name?: string;
      description?: string;
      provider?: string;
      model?: string;
      skills?: string[];
      autonomous?: boolean;
      instructions?: string;
    };
    if (!body.id || !body.name) {
      sendJson(res, 400, { error: "id and name are required" });
      return true;
    }
    const member = createCatalogMemberTemplate(body as { id: string; name: string });
    sendJson(res, 201, { member });
    return true;
  }

  const catalogMemberMatch = pathname.match(
    /^\/api\/catalog\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)$/,
  );
  if (catalogMemberMatch) {
    const memberId = catalogMemberMatch[1];
    if (req.method === "GET") {
      const member = getCatalogMemberTemplate(memberId);
      if (!member) {
        sendJson(res, 404, { error: `Unknown member template "${memberId}".` });
        return true;
      }
      sendJson(res, 200, {
        member,
        instructions: readCatalogMemberInstructions(member.id),
      });
      return true;
    }
    if (req.method === "PATCH") {
      const body = (await readBody(req)) as {
        name?: string;
        description?: string;
        provider?: string;
        model?: string;
        skills?: string[];
        autonomous?: boolean;
        instructions?: string;
      };
      const member = updateCatalogMemberTemplate(memberId, body);
      sendJson(res, 200, { member });
      return true;
    }
    if (req.method === "DELETE") {
      sendJson(res, 200, deleteCatalogMemberTemplate(memberId));
      return true;
    }
  }

  if (req.method === "GET" && pathname === "/api/catalog/workflows") {
    sendJson(res, 200, { workflows: listCatalogWorkflows() });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/catalog/workflows") {
    const body = (await readBody(req)) as {
      id?: string;
      name?: string;
      description?: string;
      inputs?: unknown;
      steps?: unknown;
    };
    if (!body.id || !body.name) {
      sendJson(res, 400, { error: "id and name are required" });
      return true;
    }
    const steps = body.steps !== undefined ? normalizeWorkflowStepsInput(body.steps, true) : [];
    try {
      const workflow = createCatalogWorkflow({
        id: body.id,
        name: body.name,
        description: body.description,
        inputs: body.inputs,
        steps,
      });
      sendJson(res, 201, { workflow });
    } catch (err) {
      sendJson(res, 400, { error: safeErrorMessage(err) });
    }
    return true;
  }

  const catalogWorkflowMatch = pathname.match(
    /^\/api\/catalog\/workflows\/([a-z0-9]+(?:-[a-z0-9]+)*)$/,
  );
  if (catalogWorkflowMatch) {
    const workflowId = catalogWorkflowMatch[1];
    if (req.method === "GET") {
      const workflow = getCatalogWorkflow(workflowId);
      if (!workflow) {
        sendJson(res, 404, { error: `Unknown workflow template "${workflowId}".` });
        return true;
      }
      sendJson(res, 200, { workflow, step_types: workflowStepTypes() });
      return true;
    }
    if (req.method === "PATCH") {
      const body = (await readBody(req)) as {
        name?: string;
        description?: string;
        inputs?: unknown;
        steps?: unknown;
      };
      const steps =
        body.steps !== undefined ? normalizeWorkflowStepsInput(body.steps, true) : undefined;
      try {
        const workflow = updateCatalogWorkflow(workflowId, {
          name: body.name,
          description: body.description,
          inputs: body.inputs,
          steps,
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
      sendJson(res, 200, deleteCatalogWorkflow(workflowId));
      return true;
    }
  }

  const catalogWorkflowAssistMatch = pathname.match(
    /^\/api\/catalog\/workflows\/([a-z0-9]+(?:-[a-z0-9]+)*)\/assist$/,
  );
  if (req.method === "POST" && catalogWorkflowAssistMatch) {
    const workflowId = catalogWorkflowAssistMatch[1];
    if (!getCatalogWorkflow(workflowId)) {
      sendJson(res, 404, { error: `Unknown workflow template "${workflowId}".` });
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
      const result = await assistWorkflow(workflowId, body.message ?? "", history, "catalog");
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, { error: safeErrorMessage(err) });
    }
    return true;
  }

  if (req.method === "GET" && pathname === "/api/catalog/skills") {
    sendJson(res, 200, { skills: listCatalogSkills() });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/catalog/skills") {
    const body = (await readBody(req)) as {
      id?: string;
      name?: string;
      description?: string;
      software?: string[];
      tools?: string[];
      procedures?: string[];
      instructions?: string;
    };
    if (!body.id || !body.name) {
      sendJson(res, 400, { error: "id and name are required" });
      return true;
    }
    const skill = createCatalogSkill(body as { id: string; name: string });
    sendJson(res, 201, { skill });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/catalog/skillmd/search") {
    const q = url.searchParams.get("q") ?? "";
    try {
      const results = await searchSkillMd(q, { limit: 10 });
      sendJson(res, 200, { results, query: q.trim() });
    } catch (err) {
      if (!(err instanceof SkillMdError)) throw err;
      sendJson(res, err.status, { error: safeErrorMessage(err), code: err.code });
    }
    return true;
  }

  if (req.method === "POST" && pathname === "/api/catalog/skillmd/import") {
    const body = (await readBody(req)) as { slug?: string };
    if (!body.slug) {
      sendJson(res, 400, { error: "slug is required (owner/name)." });
      return true;
    }
    try {
      const result = await importSkillMd(body.slug);
      sendJson(res, 201, result);
    } catch (err) {
      if (!(err instanceof SkillMdError)) throw err;
      sendJson(res, err.status, { error: safeErrorMessage(err), code: err.code });
    }
    return true;
  }

  const catalogSkillMatch = pathname.match(/^\/api\/catalog\/skills\/([a-z0-9]+(?:-[a-z0-9]+)*)$/);
  if (catalogSkillMatch) {
    const skillId = catalogSkillMatch[1];
    if (req.method === "GET") {
      const skill = getCatalogSkill(skillId);
      if (!skill) {
        sendJson(res, 404, { error: `Unknown skill "${skillId}".` });
        return true;
      }
      sendJson(res, 200, {
        skill,
        instructions: readCatalogSkillInstructions(skill.id),
      });
      return true;
    }
    if (req.method === "PATCH") {
      const body = (await readBody(req)) as {
        name?: string;
        description?: string;
        software?: string[];
        tools?: string[];
        procedures?: string[];
        instructions?: string;
      };
      const skill = updateCatalogSkill(skillId, body);
      sendJson(res, 200, { skill });
      return true;
    }
    if (req.method === "DELETE") {
      sendJson(res, 200, deleteCatalogSkill(skillId));
      return true;
    }
  }

  if (req.method === "POST" && pathname === "/api/team") {
    if (!session?.superAdmin) {
      sendJson(res, 403, {
        error: "Only a platform administrator can create teams.",
        code: "forbidden",
      });
      return true;
    }
    const body = (await readBody(req)) as { id?: string; name?: string; description?: string };
    if (!body.id || !body.name) {
      sendJson(res, 400, { error: "id and name are required" });
      return true;
    }
    const team = createTeam({
      id: body.id,
      name: body.name,
      description: body.description,
    });
    sendJson(res, 201, { team });
    return true;
  }

  // Platform team record routes (no subpath): GET/PATCH/DELETE /api/team/:id
  const teamRecordMatch = pathname.match(/^\/api\/team\/([^/]+)$/);
  if (teamRecordMatch) {
    const teamId = decodeURIComponent(teamRecordMatch[1]);
    if (req.method === "GET") {
      sendJson(res, 200, { team: getTeam(teamId) });
      return true;
    }
    if (req.method === "PATCH") {
      const body = (await readBody(req)) as { name?: string; description?: string };
      const team = updateTeamRecord(teamId, body);
      sendJson(res, 200, { team });
      return true;
    }
    if (req.method === "DELETE") {
      if (!session?.superAdmin) {
        sendJson(res, 403, {
          error: "Only a platform administrator can delete teams.",
          code: "forbidden",
        });
        return true;
      }
      sendJson(res, 200, deleteTeam(teamId));
      return true;
    }
  }

  return false;
}

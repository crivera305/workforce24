import {
  checkWorkforceTeamHealth,
  createWorkforceTeam,
  deleteWorkforceTeam,
  getWorkforceTeam,
  listWorkforceTeams,
  toPublicTeam,
  updateWorkforceTeam,
} from "../../bot/lib/workforce-teams.js";
import { readBody, sendJson, type RouteContext } from "../http.js";

export async function handleWorkforceRoutes({ req, res, url, pathname }: RouteContext): Promise<boolean> {
  if (req.method === "GET" && pathname === "/api/workforce/teams") {
    const check = url.searchParams.get("check") === "1";
    const teams = listWorkforceTeams();
    if (!check) {
      sendJson(res, 200, { teams: teams.map(toPublicTeam) });
      return true;
    }
    const enriched = await Promise.all(
      teams.map(async (team) => ({
        ...toPublicTeam(team),
        health: await checkWorkforceTeamHealth(team),
      })),
    );
    sendJson(res, 200, { teams: enriched });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/workforce/teams") {
    const body = ((await readBody(req)) || {}) as Record<string, unknown>;
    const team = createWorkforceTeam({
      name: typeof body.name === "string" ? body.name : undefined,
      description: typeof body.description === "string" ? body.description : undefined,
      kind: body.kind === "remote" ? "remote" : "local",
      team_id: typeof body.team_id === "string" ? body.team_id : undefined,
      url: typeof body.url === "string" ? body.url : undefined,
      bearer_token: typeof body.bearer_token === "string" ? body.bearer_token : undefined,
    });
    const health = await checkWorkforceTeamHealth(team);
    sendJson(res, 201, { team: { ...toPublicTeam(team), health } });
    return true;
  }

  const healthMatch = pathname.match(/^\/api\/workforce\/teams\/([^/]+)\/health$/);
  if (req.method === "POST" && healthMatch) {
    const team = getWorkforceTeam(decodeURIComponent(healthMatch[1]));
    if (!team) {
      sendJson(res, 404, { error: "Connected team not found." });
      return true;
    }
    const health = await checkWorkforceTeamHealth(team);
    sendJson(res, 200, { id: team.id, health });
    return true;
  }

  const itemMatch = pathname.match(/^\/api\/workforce\/teams\/([^/]+)$/);
  if (itemMatch) {
    const teamId = decodeURIComponent(itemMatch[1]);
    if (req.method === "PATCH") {
      const body = ((await readBody(req)) || {}) as Record<string, unknown>;
      const updated = updateWorkforceTeam(teamId, {
        name: typeof body.name === "string" ? body.name : undefined,
        description: typeof body.description === "string" ? body.description : undefined,
        url: typeof body.url === "string" ? body.url : undefined,
        bearer_token: typeof body.bearer_token === "string" ? body.bearer_token : undefined,
      });
      const health = await checkWorkforceTeamHealth(updated);
      sendJson(res, 200, { team: { ...toPublicTeam(updated), health } });
      return true;
    }
    if (req.method === "DELETE") {
      const removed = deleteWorkforceTeam(teamId);
      if (!removed) {
        sendJson(res, 404, { error: "Connected team not found." });
        return true;
      }
      sendJson(res, 200, { ok: true, id: teamId });
      return true;
    }
  }

  return false;
}

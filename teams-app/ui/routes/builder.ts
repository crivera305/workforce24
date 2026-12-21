import {
  createBuilderSession,
  deleteBuilderSession,
  getBuilderSession,
  listBuilderSessions,
  sendBuilderMessage,
} from "../../bot/lib/builder-agent.js";
import { readBody, sendJson, type RouteContext } from "../http.js";

export async function handleBuilderRoutes({ req, res, pathname }: RouteContext): Promise<boolean> {
  // In-app Teams Builder sessions (interview -> config -> self-test)
  if (req.method === "GET" && pathname === "/api/builder/sessions") {
    sendJson(res, 200, { sessions: listBuilderSessions() });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/builder/sessions") {
    const body = (await readBody(req)) as { title?: string; provider?: string };
    try {
      const session = createBuilderSession(body);
      sendJson(res, 201, { session });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  const builderSessionMatch = pathname.match(/^\/api\/builder\/sessions\/([a-z0-9-]+)$/i);
  if (builderSessionMatch) {
    const sessionId = builderSessionMatch[1];
    if (req.method === "GET") {
      try {
        const session = getBuilderSession(sessionId);
        sendJson(res, 200, { session });
      } catch (err) {
        sendJson(res, 404, { error: err instanceof Error ? err.message : String(err) });
      }
      return true;
    }
    if (req.method === "DELETE") {
      try {
        sendJson(res, 200, deleteBuilderSession(sessionId));
      } catch (err) {
        sendJson(res, 404, { error: err instanceof Error ? err.message : String(err) });
      }
      return true;
    }
  }

  const builderMessageMatch = pathname.match(/^\/api\/builder\/sessions\/([a-z0-9-]+)\/message$/i);
  if (req.method === "POST" && builderMessageMatch) {
    const sessionId = builderMessageMatch[1];
    const body = (await readBody(req)) as { message?: string; provider?: string };
    try {
      const result = await sendBuilderMessage({
        sessionId,
        message: body.message ?? "",
        provider: body.provider,
      });
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  return false;
}

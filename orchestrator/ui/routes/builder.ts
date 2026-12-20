import { getAppCredentialStatus, saveAppCredentials } from "../../bot/lib/app-credentials.js";
import {
  createBuilderSession,
  deleteBuilderSession,
  getBuilderSession,
  listBuilderSessions,
  notifyBuilderCredentialsSaved,
  sendBuilderMessage,
} from "../../bot/lib/builder-agent.js";
import {
  listDeclarativeApps,
  readDeclarativeApp,
  saveTeamDeclarativeApp,
  testDeclarativeAppConnection,
} from "../../bot/lib/declarative-app.js";
import { readBody, sendJson, type RouteContext } from "../http.js";

export async function handleBuilderRoutes({ req, res, url, pathname }: RouteContext): Promise<boolean> {
  // Declarative integrations (shareable config under team/<id>/apps/ vs credentials under runtime/team/<id>/)
  if (req.method === "GET" && pathname === "/api/declarative-apps") {
    const apps = listDeclarativeApps().map((app) => ({
      ...app,
      credential_status: getAppCredentialStatus(app.id, app.integration.credentials),
    }));
    sendJson(res, 200, { apps });
    return true;
  }

  const declarativeAppSpecMatch = pathname.match(
    /^\/api\/apps\/([a-z0-9]+(?:-[a-z0-9]+)*)\/spec$/,
  );
  if (declarativeAppSpecMatch) {
    const appId = declarativeAppSpecMatch[1];
    if (req.method === "GET") {
      const app = readDeclarativeApp(appId);
      if (!app) {
        sendJson(res, 404, { error: `No declarative integration spec found for app "${appId}".` });
        return true;
      }
      sendJson(res, 200, {
        app,
        credential_status: getAppCredentialStatus(app.id, app.integration.credentials),
      });
      return true;
    }
    if (req.method === "PUT") {
      const body = (await readBody(req)) as {
        name?: string;
        description?: string;
        software?: string[];
        procedures?: string[];
        instructions?: string;
        integration?: unknown;
        enable_for_team?: boolean;
      };
      try {
        const saved = saveTeamDeclarativeApp({
          id: appId,
          name: body.name ?? appId,
          description: body.description,
          software: body.software,
          procedures: body.procedures,
          instructions: body.instructions,
          integration: body.integration,
          enableForTeam: body.enable_for_team !== false,
        });
        sendJson(res, 200, {
          app: saved,
          credential_status: getAppCredentialStatus(saved.id, saved.integration.credentials),
        });
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
      }
      return true;
    }
  }

  const runtimeAppCredsMatch = pathname.match(
    /^\/api\/runtime\/apps\/([a-z0-9]+(?:-[a-z0-9]+)*)\/credentials$/,
  );
  if (runtimeAppCredsMatch) {
    const appId = runtimeAppCredsMatch[1];
    const app = readDeclarativeApp(appId);
    if (!app) {
      sendJson(res, 404, { error: `Unknown declarative app "${appId}".` });
      return true;
    }
    if (req.method === "GET") {
      const memberId = url.searchParams.get("member_id")?.trim() || null;
      sendJson(res, 200, getAppCredentialStatus(app.id, app.integration.credentials, memberId));
      return true;
    }
    if (req.method === "PUT") {
      const body = (await readBody(req)) as {
        values?: Record<string, string>;
        scope?: "team" | "member";
        member_id?: string | null;
      };
      try {
        saveAppCredentials({
          appId: app.id,
          values: body.values ?? {},
          scope: body.scope === "member" ? "member" : "team",
          memberId: body.member_id ?? null,
        });
        sendJson(
          res,
          200,
          getAppCredentialStatus(
            app.id,
            app.integration.credentials,
            body.scope === "member" ? (body.member_id ?? null) : null,
          ),
        );
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
      }
      return true;
    }
  }

  const runtimeAppTestMatch = pathname.match(
    /^\/api\/runtime\/apps\/([a-z0-9]+(?:-[a-z0-9]+)*)\/test$/,
  );
  if (req.method === "POST" && runtimeAppTestMatch) {
    const appId = runtimeAppTestMatch[1];
    const body = (await readBody(req)) as {
      action?: string;
      params?: Record<string, unknown>;
      member_id?: string | null;
    };
    try {
      const result = await testDeclarativeAppConnection({
        appId,
        action: body.action,
        params: body.params,
        memberId: body.member_id ?? null,
      });
      sendJson(res, result.ok ? 200 : 400, result);
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  // In-app Workforce Builder sessions (interview -> config -> runtime credentials -> self-test)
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
        const pendingApp = session.pending_credentials
          ? readDeclarativeApp(session.pending_credentials.app_id)
          : null;
        sendJson(res, 200, {
          session,
          pending_credentials_status: pendingApp
            ? getAppCredentialStatus(
                pendingApp.id,
                pendingApp.integration.credentials,
                session.pending_credentials?.member_id ?? null,
              )
            : null,
        });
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
      const pendingApp = result.session.pending_credentials
        ? readDeclarativeApp(result.session.pending_credentials.app_id)
        : null;
      sendJson(res, 200, {
        ...result,
        pending_credentials_status: pendingApp
          ? getAppCredentialStatus(
              pendingApp.id,
              pendingApp.integration.credentials,
              result.session.pending_credentials?.member_id ?? null,
            )
          : null,
      });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  const builderCredsSavedMatch = pathname.match(
    /^\/api\/builder\/sessions\/([a-z0-9-]+)\/credentials-saved$/i,
  );
  if (req.method === "POST" && builderCredsSavedMatch) {
    const sessionId = builderCredsSavedMatch[1];
    const body = (await readBody(req)) as {
      app_id?: string;
      member_id?: string | null;
      auto_continue?: boolean;
    };
    if (!body.app_id) {
      sendJson(res, 400, { error: "app_id is required" });
      return true;
    }
    try {
      const result = await notifyBuilderCredentialsSaved({
        sessionId,
        appId: body.app_id,
        memberId: body.member_id ?? null,
        autoContinue: Boolean(body.auto_continue),
      });
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  return false;
}

import {
  createBuilderSession,
  deleteBuilderSession,
  getBuilderSession,
  listBuilderSessions,
  sendBuilderMessage,
  setBuilderBrowserMetadata,
} from "../../bot/lib/builder-agent.js";
import {
  BUILDER_BROWSER_VIEWPORT,
  beginBuilderBrowserHandoff,
  closeBuilderBrowser,
  getBuilderBrowserState,
  restoreBuilderBrowserAwaiting,
  sendBuilderBrowserInput,
  subscribeBuilderBrowser,
} from "../../bot/lib/builder-browser.js";
import { currentTeamId } from "../../bot/lib/paths.js";
import { readBody, safeErrorMessage, sendJson, type RouteContext } from "../http.js";

const BROWSER_HANDOFF_MESSAGE =
  "I'm logged in — take over and continue the task on the current page.";

export async function handleBuilderRoutes({ req, res, pathname }: RouteContext): Promise<boolean> {
  // In-app Teams Builder sessions (interview -> config -> self-test)
  if (req.method === "GET" && pathname === "/api/builder/sessions") {
    sendJson(res, 200, { sessions: listBuilderSessions() });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/builder/sessions") {
    const body = (await readBody(req)) as { title?: string; provider?: string; context?: unknown };
    try {
      const session = createBuilderSession({
        title: body.title,
        provider: body.provider,
        context: body.context,
      });
      sendJson(res, 201, { session });
    } catch (err) {
      sendJson(res, 400, { error: safeErrorMessage(err) });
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
        sendJson(res, 404, { error: safeErrorMessage(err) });
      }
      return true;
    }
    if (req.method === "DELETE") {
      try {
        sendJson(res, 200, deleteBuilderSession(sessionId));
      } catch (err) {
        sendJson(res, 404, { error: safeErrorMessage(err) });
      }
      return true;
    }
  }

  const builderMessageMatch = pathname.match(/^\/api\/builder\/sessions\/([a-z0-9-]+)\/message$/i);
  if (req.method === "POST" && builderMessageMatch) {
    const sessionId = builderMessageMatch[1];
    const body = (await readBody(req)) as { message?: string; provider?: string; context?: unknown };
    try {
      const result = await sendBuilderMessage({
        sessionId,
        message: body.message ?? "",
        provider: body.provider,
        context: body.context,
      });
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, { error: safeErrorMessage(err) });
    }
    return true;
  }

  const builderBrowserMatch = pathname.match(
    /^\/api\/builder\/sessions\/([a-z0-9-]+)\/browser\/(stream|input|handoff|close)$/i,
  );
  if (builderBrowserMatch) {
    const sessionId = builderBrowserMatch[1];
    const action = builderBrowserMatch[2].toLowerCase();
    const teamId = currentTeamId();

    if (action === "stream") {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: "method_not_allowed" });
        return true;
      }
      let session;
      try {
        session = getBuilderSession(sessionId);
      } catch (err) {
        sendJson(res, 404, { error: safeErrorMessage(err) });
        return true;
      }
      const liveState = getBuilderBrowserState(teamId, sessionId);
      if (!liveState) {
        const meta = session.browser;
        if (!meta) {
          sendJson(res, 404, { error: "No browser session is open for this Builder session." });
          return true;
        }
        // The in-memory browser is gone (for example after a server restart).
        // Emit a single expired state event and close instead of hammering SSE.
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
          "x-accel-buffering": "no",
        });
        res.write(
          `event: state\ndata: ${JSON.stringify({
            type: "state",
            state: {
              status: meta.status,
              url: meta.url,
              title: meta.title,
              handoff: meta.handoff ?? null,
              viewport: {
                width: BUILDER_BROWSER_VIEWPORT.width,
                height: BUILDER_BROWSER_VIEWPORT.height,
              },
              live: false,
            },
          })}\n\n`,
        );
        res.end();
        return true;
      }

      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      });
      if (typeof res.flushHeaders === "function") res.flushHeaders();
      const writeEvent = (eventName: string, payload: unknown) => {
        if (res.writableEnded || res.destroyed) return;
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
      };
      const keepalive = setInterval(() => {
        if (!res.writableEnded && !res.destroyed) {
          res.write(": keepalive\n\n");
        }
      }, 15_000);
      keepalive.unref?.();
      let unsubscribe: () => void = () => undefined;
      let cleanedUp = false;
      const cleanup = () => {
        if (cleanedUp) return;
        cleanedUp = true;
        clearInterval(keepalive);
        unsubscribe();
      };
      req.on("close", cleanup);
      res.on("close", cleanup);
      try {
        unsubscribe = subscribeBuilderBrowser(teamId, sessionId, (event) => {
          if (event.type === "state") {
            writeEvent("state", event.state);
          } else if (event.type === "frame") {
            writeEvent("frame", {
              data: event.data,
              mimeType: event.mimeType,
              width: event.width,
              height: event.height,
            });
          } else if (event.type === "closed") {
            writeEvent("closed", {});
            cleanup();
            if (!res.writableEnded) res.end();
          }
        });
      } catch (err) {
        writeEvent("error", { error: safeErrorMessage(err) });
        cleanup();
        if (!res.writableEnded) res.end();
      }
      return true;
    }

    if (action === "input") {
      if (req.method !== "POST") {
        sendJson(res, 405, { error: "method_not_allowed" });
        return true;
      }
      try {
        getBuilderSession(sessionId);
      } catch (err) {
        sendJson(res, 404, { error: safeErrorMessage(err) });
        return true;
      }
      let body: unknown;
      try {
        body = await readBody(req);
      } catch {
        sendJson(res, 400, { error: "Invalid JSON body." });
        return true;
      }
      try {
        const result = await sendBuilderBrowserInput(teamId, sessionId, body);
        sendJson(res, 200, result);
      } catch (err) {
        const message = safeErrorMessage(err);
        const status =
          /expired|only accepted|not open|No live browser|waiting for|already working/i.test(message)
            ? 409
            : 400;
        sendJson(res, status, { error: message });
      }
      return true;
    }

    if (action === "handoff") {
      if (req.method !== "POST") {
        sendJson(res, 405, { error: "method_not_allowed" });
        return true;
      }
      let session;
      try {
        session = getBuilderSession(sessionId);
      } catch (err) {
        sendJson(res, 404, { error: safeErrorMessage(err) });
        return true;
      }
      const body = (await readBody(req).catch(() => ({}))) as { provider?: string };
      const previousHandoff = session.browser?.handoff ?? null;
      let claimed;
      try {
        claimed = beginBuilderBrowserHandoff(teamId, sessionId);
      } catch (err) {
        sendJson(res, 409, { error: safeErrorMessage(err) });
        return true;
      }
      try {
        setBuilderBrowserMetadata(sessionId, {
          status: claimed.status,
          url: claimed.url,
          title: claimed.title,
          ...(claimed.handoff ? { handoff: claimed.handoff } : {}),
        });
        const result = await sendBuilderMessage({
          sessionId,
          message: BROWSER_HANDOFF_MESSAGE,
          provider: body.provider,
        });
        sendJson(res, 200, result);
      } catch (err) {
        // Turn failed before a new handoff replaced the previous one: restore the
        // awaiting state so the user can retry the takeover click.
        if (previousHandoff) {
          try {
            const current = getBuilderBrowserState(teamId, sessionId);
            if (current?.status === "open") {
              const restored = restoreBuilderBrowserAwaiting(teamId, sessionId, previousHandoff);
              if (restored) {
                setBuilderBrowserMetadata(sessionId, {
                  status: restored.status,
                  url: restored.url,
                  title: restored.title,
                  ...(restored.handoff ? { handoff: restored.handoff } : {}),
                });
              }
            }
          } catch {
            // Best-effort restore only.
          }
        }
        sendJson(res, 400, { error: safeErrorMessage(err) });
      }
      return true;
    }

    if (action === "close") {
      if (req.method !== "POST") {
        sendJson(res, 405, { error: "method_not_allowed" });
        return true;
      }
      try {
        getBuilderSession(sessionId);
      } catch (err) {
        sendJson(res, 404, { error: safeErrorMessage(err) });
        return true;
      }
      try {
        const result = await closeBuilderBrowser(teamId, sessionId);
        try {
          setBuilderBrowserMetadata(sessionId, null);
        } catch {
          // Session file may already be gone.
        }
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 400, { error: safeErrorMessage(err) });
      }
      return true;
    }
  }

  return false;
}

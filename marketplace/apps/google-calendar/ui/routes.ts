import type { IncomingMessage } from "node:http";
import type { AppRouteContext } from "../../../../bot/lib/app-plugin.js";
import { currentTeamId } from "../../../../bot/lib/paths.js";
import {
  readBody,
  requestIsHttps,
  sendJson,
  trustProxyEnabled,
} from "../../../../ui/http.js";
import {
  formatGoogleCalendarError,
  validateComposioApiKey,
} from "../host/credentials.js";
import {
  disconnectGoogleCalendar,
  getGoogleCalendarConnectionStatus,
  isGoogleCalendarConfigured,
  startGoogleCalendarConnect,
} from "../host/google-calendar.js";

function errorText(err: unknown): string {
  return formatGoogleCalendarError(err);
}

/** Build the Composio callback URL from TEAMS_PUBLIC_URL or the request origin. */
function googleCalendarCallbackUrl(
  req: IncomingMessage,
  teamId: string,
): string | undefined {
  const configured = process.env.TEAMS_PUBLIC_URL?.trim().replace(/\/+$/, "");
  let origin = configured || "";
  if (!origin) {
    const forwardedHost = trustProxyEnabled()
      ? String(req.headers["x-forwarded-host"] || "").split(",")[0].trim()
      : "";
    const host =
      forwardedHost || String(req.headers.host || "").split(",")[0].trim();
    if (!host) return undefined;
    origin = `${requestIsHttps(req) ? "https" : "http"}://${host}`;
  }
  return `${origin}/team/${encodeURIComponent(teamId)}/settings`;
}

export async function handleTeamRoute({
  req,
  res,
  pathname,
}: AppRouteContext): Promise<boolean> {
  if (
    req.method === "POST" &&
    pathname === "/api/team-settings/secrets/google-calendar/validate"
  ) {
    const body = (await readBody(req)) as { COMPOSIO_API_KEY?: string };
    const result = await validateComposioApiKey(body?.COMPOSIO_API_KEY);
    sendJson(res, result.ok ? 200 : 400, result);
    return true;
  }

  if (req.method === "GET" && pathname === "/api/google-calendar/status") {
    try {
      const status = await getGoogleCalendarConnectionStatus();
      sendJson(res, 200, { ok: true, ...status });
    } catch (err) {
      sendJson(res, 200, {
        ok: false,
        configured: isGoogleCalendarConfigured(),
        connected: false,
        status: null,
        account_id: null,
        alias: null,
        connected_at: null,
        updated_at: null,
        error: errorText(err),
      });
    }
    return true;
  }

  if (req.method === "POST" && pathname === "/api/google-calendar/connect") {
    try {
      const result = await startGoogleCalendarConnect(
        googleCalendarCallbackUrl(req, currentTeamId()),
      );
      sendJson(res, 200, { ok: true, ...result });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: errorText(err) });
    }
    return true;
  }

  if (req.method === "POST" && pathname === "/api/google-calendar/disconnect") {
    try {
      const result = await disconnectGoogleCalendar();
      sendJson(res, 200, { ok: true, ...result });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: errorText(err) });
    }
    return true;
  }

  return false;
}

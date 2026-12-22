import type { AppRouteContext } from "../../../../bot/lib/app-plugin.js";
import { readBody, safeErrorMessage, sendJson } from "../../../../ui/http.js";
import { validateBrowserCdp } from "../host/credentials.js";
import { DEFAULT_CDP_ENDPOINT } from "../host/cdp.js";

export async function handleTeamRoute({ req, res, pathname }: AppRouteContext): Promise<boolean> {
    if (
      req.method === "POST" &&
      pathname === "/api/team-settings/secrets/browser/validate"
    ) {
      try {
        const body = (await readBody(req)) as { BROWSER_CDP_URL?: string };
        const result = await validateBrowserCdp(body.BROWSER_CDP_URL);
        sendJson(res, result.ok ? 200 : 400, result);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: safeErrorMessage(err) });
      }
      return true;
    }

    if (req.method === "GET" && pathname === "/api/browser/status") {
      try {
        const result = await validateBrowserCdp();
        sendJson(res, 200, {
          ...result,
          default_endpoint: DEFAULT_CDP_ENDPOINT,
        });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: safeErrorMessage(err) });
      }
      return true;
    }

    return false;
}

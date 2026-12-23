import type { AppRouteContext } from "../../../../bot/lib/app-plugin.js";
import { readBody, safeErrorMessage, sendJson } from "../../../../ui/http.js";
import { validateRunwayCredentials } from "../host/credentials.js";

type ValidateBody = {
  RUNWAYML_API_SECRET?: unknown;
  api_key?: unknown;
};

export async function handleTeamRoute({
  req,
  res,
  pathname,
}: AppRouteContext): Promise<boolean> {
  if (
    req.method === "POST" &&
    pathname === "/api/team-settings/secrets/runway/validate"
  ) {
    try {
      const body = (await readBody(req)) as ValidateBody;
      const apiKey =
        typeof body.RUNWAYML_API_SECRET === "string"
          ? body.RUNWAYML_API_SECRET
          : typeof body.api_key === "string"
            ? body.api_key
            : undefined;
      const result = await validateRunwayCredentials(apiKey);
      sendJson(res, result.ok ? 200 : 400, result);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: safeErrorMessage(err) });
    }
    return true;
  }
  return false;
}

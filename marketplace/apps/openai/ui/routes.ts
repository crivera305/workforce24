import type { AppRouteContext } from "../../../../bot/lib/app-plugin.js";
import { readBody, safeErrorMessage, sendJson } from "../../../../ui/http.js";
import { validateOpenAICredentials } from "../host/credentials.js";

type ValidateBody = {
  OPENAI_API_KEY?: unknown;
  api_key?: unknown;
  OPENAI_BASE_URL?: unknown;
  base_url?: unknown;
};

export async function handleTeamRoute({
  req,
  res,
  pathname,
}: AppRouteContext): Promise<boolean> {
  if (
    req.method === "POST" &&
    pathname === "/api/team-settings/secrets/openai/validate"
  ) {
    try {
      const body = (await readBody(req)) as ValidateBody;
      const apiKey =
        typeof body.OPENAI_API_KEY === "string"
          ? body.OPENAI_API_KEY
          : typeof body.api_key === "string"
            ? body.api_key
            : undefined;
      const baseUrl =
        typeof body.OPENAI_BASE_URL === "string"
          ? body.OPENAI_BASE_URL
          : typeof body.base_url === "string"
            ? body.base_url
            : undefined;
      const result = await validateOpenAICredentials(apiKey, baseUrl);
      sendJson(res, result.ok ? 200 : 400, result);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: safeErrorMessage(err) });
    }
    return true;
  }
  return false;
}

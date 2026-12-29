import { readJsonSafe } from "./safe-json.js";
import { getProviderBaseUrl, resolveSecret } from "./team-settings.js";

export type ExternalProviderCredentialCheck = {
  ok: boolean;
  base_url: string;
  models?: string[];
  error?: string;
};

/**
 * Validate DeepSeek credentials against the provider's /models endpoint
 * without saving anything. Falls back to the team's saved key when `apiKey`
 * is omitted or blank.
 */
/**
 * Validate OpenCode gateway credentials against the provider's /models
 * endpoint without saving anything. Free gateway models work without a key,
 * so a blank key falls back to the saved secret or the "public" bearer token.
 */
export async function verifyOpenCodeCredentials(args: {
  apiKey?: string;
  baseUrl?: string;
}): Promise<ExternalProviderCredentialCheck> {
  const baseUrl = (args.baseUrl?.trim() || getProviderBaseUrl("opencode")).replace(/\/$/, "");
  const apiKey = (
    args.apiKey?.trim() ||
    resolveSecret("OPENCODE_API_KEY") ||
    "public"
  ).trim();
  if (!baseUrl) {
    return { ok: false, base_url: baseUrl, error: "OpenCode base URL is required." };
  }
  try {
    const res = await fetch(`${baseUrl}/models`, {
      headers: { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(6000),
    });
    const data = await readJsonSafe<{
      data?: Array<{ id?: string }>;
      error?: { message?: string } | string;
      message?: string;
    }>(res, "OpenCode credentials check");
    if (!res.ok) {
      const msg =
        typeof data.error === "string" ? data.error : data.error?.message || data.message;
      return {
        ok: false,
        base_url: baseUrl,
        error: msg || `OpenCode responded with HTTP ${res.status} at ${baseUrl}/models`,
      };
    }
    const models = (Array.isArray(data.data) ? data.data : [])
      .map((model) => String(model?.id || "").trim())
      .filter(Boolean);
    return { ok: true, base_url: baseUrl, models };
  } catch (err) {
    return {
      ok: false,
      base_url: baseUrl,
      error: `Could not reach OpenCode at ${baseUrl}/models (${err instanceof Error ? err.message : String(err)})`,
    };
  }
}

export async function verifyDeepSeekCredentials(args: {
  apiKey?: string;
  baseUrl?: string;
}): Promise<ExternalProviderCredentialCheck> {
  const baseUrl = (args.baseUrl?.trim() || getProviderBaseUrl("deepseek")).replace(/\/$/, "");
  const apiKey = (args.apiKey?.trim() || resolveSecret("DEEPSEEK_API_KEY") || "").trim();
  if (!baseUrl) {
    return { ok: false, base_url: baseUrl, error: "DeepSeek base URL is required." };
  }
  if (!apiKey) {
    return { ok: false, base_url: baseUrl, error: "DeepSeek API key is required." };
  }
  try {
    const res = await fetch(`${baseUrl}/models`, {
      headers: { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(6000),
    });
    const data = await readJsonSafe<{
      data?: Array<{ id?: string }>;
      error?: { message?: string } | string;
      message?: string;
    }>(res, "DeepSeek credentials check");
    if (!res.ok) {
      const msg =
        typeof data.error === "string" ? data.error : data.error?.message || data.message;
      return {
        ok: false,
        base_url: baseUrl,
        error: msg || `DeepSeek responded with HTTP ${res.status} at ${baseUrl}/models`,
      };
    }
    const models = (Array.isArray(data.data) ? data.data : [])
      .map((model) => String(model?.id || "").trim())
      .filter(Boolean);
    return { ok: true, base_url: baseUrl, models };
  } catch (err) {
    return {
      ok: false,
      base_url: baseUrl,
      error: `Could not reach DeepSeek at ${baseUrl}/models (${err instanceof Error ? err.message : String(err)})`,
    };
  }
}

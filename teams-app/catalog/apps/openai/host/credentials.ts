import { errorMessage, readJsonSafe } from "../../../../bot/lib/safe-json.js";
import { resolveSecret } from "../../../../bot/lib/team-settings.js";
import {
  extractOpenAIErrorMessage,
  redactApiKey,
  resolveOpenAIBaseUrl,
} from "./openai.js";

export type OpenAIValidation = {
  ok: boolean;
  error: string | null;
  models_count: number | null;
  source: "input" | "saved";
  base_url: string | null;
};

/**
 * Validate a pasted OpenAI API key (or the saved team secret when blank) with
 * `GET ${baseUrl}/models`. Never echoes the key.
 */
export async function validateOpenAICredentials(
  apiKeyCandidate?: string | null,
  baseUrlCandidate?: string | null,
): Promise<OpenAIValidation> {
  const trimmedKey = typeof apiKeyCandidate === "string" ? apiKeyCandidate.trim() : "";
  const apiKey = trimmedKey || resolveSecret("OPENAI_API_KEY");
  const source: "input" | "saved" = trimmedKey ? "input" : "saved";

  if (!apiKey) {
    return {
      ok: false,
      error: "Paste an OpenAI API key in Team Settings → Apps → OpenAI first.",
      models_count: null,
      source,
      base_url: null,
    };
  }

  let baseUrl: string;
  try {
    baseUrl = resolveOpenAIBaseUrl(baseUrlCandidate);
  } catch (err) {
    return {
      ok: false,
      error: errorMessage(err),
      models_count: null,
      source,
      base_url: null,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const res = await fetch(`${baseUrl}/models`, {
      method: "GET",
      headers: {
        authorization: `Bearer ${apiKey}`,
        accept: "application/json",
      },
      signal: controller.signal,
    });
    const data = await readJsonSafe<{ data?: unknown[] }>(res, "OpenAI models");
    if (!res.ok) {
      return {
        ok: false,
        error: redactApiKey(extractOpenAIErrorMessage(data, res.status), apiKey),
        models_count: null,
        source,
        base_url: baseUrl,
      };
    }
    const models = Array.isArray(data.data) ? data.data : [];
    return {
      ok: true,
      error: null,
      models_count: models.length,
      source,
      base_url: baseUrl,
    };
  } catch (err) {
    return {
      ok: false,
      error: controller.signal.aborted
        ? "OpenAI credential check timed out."
        : `Could not reach OpenAI: ${redactApiKey(errorMessage(err), apiKey)}`,
      models_count: null,
      source,
      base_url: baseUrl,
    };
  } finally {
    clearTimeout(timer);
  }
}

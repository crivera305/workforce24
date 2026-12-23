import { resolveSecret } from "../../../../bot/lib/team-settings.js";

const VALIDATE_TIMEOUT_MS = 15_000;
const API_VERSION = "2024-11-06";

function apiBaseUrl(): string {
  const configured = process.env.RUNWAY_API_BASE_URL?.trim();
  return (configured || "https://api.dev.runwayml.com").replace(/\/+$/, "");
}

function keyErrorReason(status: number): string {
  if (status === 401 || status === 403) return "Runway rejected the API key.";
  return `Runway returned HTTP ${status} while checking the key.`;
}

function extractErrorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object") return fallback;
  const record = payload as Record<string, unknown>;
  const err = record.error;
  if (typeof err === "string" && err.trim()) return err.trim();
  if (err && typeof err === "object") {
    const nested = err as Record<string, unknown>;
    if (typeof nested.message === "string" && nested.message.trim()) return nested.message.trim();
  }
  if (typeof record.message === "string" && record.message.trim()) return record.message.trim();
  return fallback;
}

/**
 * Validate a Runway Dev API secret via GET /v1/organization.
 * Accepts a submitted key (unsaved) or falls back to the saved RUNWAYML_API_SECRET.
 */
export async function validateRunwayCredentials(
  submittedKey?: string,
): Promise<Record<string, unknown>> {
  const explicit = typeof submittedKey === "string" ? submittedKey.trim() : "";
  let apiKey = explicit;
  let source: "saved" | "input" = "input";
  if (!apiKey) {
    const saved = resolveSecret("RUNWAYML_API_SECRET");
    apiKey = typeof saved === "string" ? saved.trim() : "";
    if (!apiKey) return { ok: false, error: "Enter a Runway API key before testing." };
    source = "saved";
  }

  try {
    const response = await fetch(`${apiBaseUrl()}/v1/organization`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "X-Runway-Version": API_VERSION,
      },
      signal: AbortSignal.timeout(VALIDATE_TIMEOUT_MS),
    });
    const payload = (await response.json().catch(() => undefined)) as unknown;
    if (!response.ok) {
      const detail = extractErrorMessage(payload, keyErrorReason(response.status)).split(apiKey).join("[REDACTED]");
      return { ok: false, error: detail };
    }
    const record =
      payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const tier = record.tier && typeof record.tier === "object"
      ? (record.tier as Record<string, unknown>)
      : undefined;
    return {
      ok: true,
      message: "Runway API key validated.",
      source,
      credit_balance: typeof record.creditBalance === "number" ? record.creditBalance : null,
      tier: tier && typeof tier.maxMonthlyCreditSpend === "number"
        ? { maxMonthlyCreditSpend: tier.maxMonthlyCreditSpend }
        : null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `Could not reach Runway: ${message}` };
  }
}

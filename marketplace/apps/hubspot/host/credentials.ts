import { readJsonSafe } from "../../../../bot/lib/safe-json.js";
import { resolveSecret } from "../../../../bot/lib/team-settings.js";

export type HubSpotTokenValidation = {
  ok: boolean;
  error: string | null;
  portal_id: string | null;
  hub_domain: string | null;
  source: "input" | "saved";
};

/** Validate a pasted HubSpot private-app token, or the saved team secret when blank. */
export async function validateHubSpotAccessToken(
  candidate?: string | null,
): Promise<HubSpotTokenValidation> {
  const trimmed = typeof candidate === "string" ? candidate.trim() : "";
  const token = trimmed || resolveSecret("HUBSPOT_ACCESS_TOKEN");
  const source: "input" | "saved" = trimmed ? "input" : "saved";
  if (!token) {
    return {
      ok: false,
      error: "Paste a HubSpot private app access token or save one first.",
      portal_id: null,
      hub_domain: null,
      source,
    };
  }

  const res = await fetch("https://api.hubapi.com/account-info/v3/details", {
    method: "GET",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json",
    },
  });
  const data = await readJsonSafe<{
    portalId?: number | string;
    uiDomain?: string;
    accountType?: string;
    message?: string;
    category?: string;
  }>(res, "HubSpot account info");

  if (!res.ok) {
    return {
      ok: false,
      error: data.message || data.category || `HTTP ${res.status}`,
      portal_id: null,
      hub_domain: null,
      source,
    };
  }

  return {
    ok: true,
    error: null,
    portal_id: data.portalId != null ? String(data.portalId) : null,
    hub_domain: data.uiDomain ?? null,
    source,
  };
}

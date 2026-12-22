import { getCdpVersion, resolveCdpEndpoint, type CdpEndpointSource } from "./cdp.js";

export type BrowserCdpValidationResult = {
  ok: boolean;
  error: string | null;
  endpoint: string;
  source: CdpEndpointSource;
  browser: string | null;
  protocol_version: string | null;
  built_in: boolean;
};

function isBuiltInEndpoint(endpoint: string, source: CdpEndpointSource): boolean {
  if (source === "default") return true;
  return /^https?:\/\/browser:\d+$/i.test(endpoint);
}

/** Validate a pasted or saved CDP endpoint by calling `GET /json/version`. */
export async function validateBrowserCdp(
  candidate?: string | null,
): Promise<BrowserCdpValidationResult> {
  let resolved: { endpoint: string; source: CdpEndpointSource };
  try {
    resolved = resolveCdpEndpoint(candidate);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      endpoint: String(candidate ?? "").trim(),
      source: "input",
      browser: null,
      protocol_version: null,
      built_in: false,
    };
  }
  const { endpoint, source } = resolved;
  try {
    const version = await getCdpVersion(endpoint);
    return {
      ok: true,
      error: null,
      endpoint,
      source,
      browser: version.browser,
      protocol_version: version.protocol_version,
      built_in: isBuiltInEndpoint(endpoint, source),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      endpoint,
      source,
      browser: null,
      protocol_version: null,
      built_in: isBuiltInEndpoint(endpoint, source),
    };
  }
}

import type { IncomingMessage } from "node:http";

/**
 * Cross-product links (Workforce24 main site, Agents, Teams) resolve to local
 * hostnames for local/loopback requests and to the deployed domains everywhere
 * else. Explicit env overrides win over the hostname-based default.
 */

export type SiteMode = "local" | "production";

export type SiteLinks = {
  mode: SiteMode;
  workforce: string;
  agents: string;
  teams: string;
  workforceHost: string;
  agentsHost: string;
  teamsHost: string;
};

export const LOCAL_SITE_URLS = {
  workforce: "http://workforce.localhost",
  agents: "http://agents.localhost",
  teams: "http://teams.localhost",
} as const;

export const PRODUCTION_SITE_URLS = {
  workforce: "https://workforce24.dev",
  agents: "https://agents.workforce24.dev",
  teams: "https://teams.workforce24.dev",
} as const;

export function isLocalHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host) return false;
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host.endsWith(".localhost")
  );
}

export function hostnameFromHostHeader(rawHost: string | string[] | undefined): string {
  const first = Array.isArray(rawHost) ? rawHost[0] : rawHost;
  const raw = String(first ?? "").split(",")[0]?.trim().toLowerCase() ?? "";
  if (!raw) return "";
  if (raw.startsWith("[")) {
    const end = raw.indexOf("]");
    return end > 0 ? raw.slice(1, end) : raw;
  }
  return raw.replace(/:\d+$/, "").replace(/\.$/, "");
}

export function siteModeForHostname(
  hostname: string,
  env: NodeJS.ProcessEnv = process.env,
): SiteMode {
  const explicit = String(env.WORKFORCE24_ENV ?? "").trim().toLowerCase();
  if (explicit === "local" || explicit === "development" || explicit === "dev") return "local";
  if (explicit === "production" || explicit === "prod") return "production";
  if (!hostname) return env.NODE_ENV === "production" ? "production" : "local";
  return isLocalHostname(hostname) ? "local" : "production";
}

function normalizeUrl(value: string | undefined, fallback: string): string {
  const trimmed = String(value ?? "").trim();
  return (trimmed || fallback).replace(/\/+$/, "");
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url.replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  }
}

export function resolveSiteLinksForHostname(
  hostname: string,
  env: NodeJS.ProcessEnv = process.env,
): SiteLinks {
  const mode = siteModeForHostname(hostname, env);
  const defaults = mode === "local" ? LOCAL_SITE_URLS : PRODUCTION_SITE_URLS;
  const workforce = normalizeUrl(env.WORKFORCE24_SITE_URL, defaults.workforce);
  const agents = normalizeUrl(env.AGENTS_PUBLIC_URL, defaults.agents);
  const teams = normalizeUrl(env.TEAMS_CLOUD_URL, defaults.teams);
  return {
    mode,
    workforce,
    agents,
    teams,
    workforceHost: hostOf(workforce),
    agentsHost: hostOf(agents),
    teamsHost: hostOf(teams),
  };
}

export function resolveSiteLinksForRequest(
  req: IncomingMessage,
  env: NodeJS.ProcessEnv = process.env,
): SiteLinks {
  const hostname =
    hostnameFromHostHeader(req.headers["x-forwarded-host"]) ||
    hostnameFromHostHeader(req.headers.host);
  return resolveSiteLinksForHostname(hostname, env);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Fill the cross-product URL placeholders used by static HTML pages:
 * {{WORKFORCE_URL}}, {{AGENTS_URL}}, {{TEAMS_URL}}, and their *_HOST forms.
 */
export function applySiteLinks(content: string, links: SiteLinks): string {
  if (!content.includes("{{")) return content;
  const replacements: Record<string, string> = {
    "{{WORKFORCE_URL}}": escapeHtml(links.workforce),
    "{{AGENTS_URL}}": escapeHtml(links.agents),
    "{{TEAMS_URL}}": escapeHtml(links.teams),
    "{{WORKFORCE_HOST}}": escapeHtml(links.workforceHost),
    "{{AGENTS_HOST}}": escapeHtml(links.agentsHost),
    "{{TEAMS_HOST}}": escapeHtml(links.teamsHost),
  };
  let out = content;
  for (const [token, value] of Object.entries(replacements)) {
    if (out.includes(token)) out = out.replaceAll(token, value);
  }
  return out;
}

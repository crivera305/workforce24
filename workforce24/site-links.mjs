/**
 * Cross-product links (Workforce24 main site, Agents, Teams).
 *
 * Local/loopback requests link to the local *.localhost references; deployed
 * requests link to the *.workforce24.dev domains. Shared by server.mjs and the
 * browser chooser (chooser.js). Keep this module free of Node/browser APIs.
 */

export const LOCAL_SITE_URLS = {
  workforce: "http://workforce.localhost",
  agents: "http://agents.localhost",
  teams: "http://teams.localhost",
};

export const PRODUCTION_SITE_URLS = {
  workforce: "https://workforce24.dev",
  agents: "https://agents.workforce24.dev",
  teams: "https://teams.workforce24.dev",
};

export function isLocalHostname(hostname) {
  const host = String(hostname ?? "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (!host) return false;
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host.endsWith(".localhost")
  );
}

export function hostnameFromHostHeader(rawHost) {
  const first = Array.isArray(rawHost) ? rawHost[0] : rawHost;
  const raw = String(first ?? "").split(",")[0]?.trim().toLowerCase() ?? "";
  if (!raw) return "";
  if (raw.startsWith("[")) {
    const end = raw.indexOf("]");
    return end > 0 ? raw.slice(1, end) : raw;
  }
  return raw.replace(/:\d+$/, "").replace(/\.$/, "");
}

export function siteModeForHostname(hostname, env = {}) {
  const explicit = String(env.WORKFORCE24_ENV ?? "").trim().toLowerCase();
  if (explicit === "local" || explicit === "development" || explicit === "dev") return "local";
  if (explicit === "production" || explicit === "prod") return "production";
  if (!hostname) return env.NODE_ENV === "production" ? "production" : "local";
  return isLocalHostname(hostname) ? "local" : "production";
}

function normalizeUrl(value, fallback) {
  const trimmed = String(value ?? "").trim();
  return (trimmed || fallback).replace(/\/+$/, "");
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return String(url).replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  }
}

export function resolveSiteLinksForHostname(hostname, env = {}) {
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

/**
 * Resolve cross-product links in HTML for the given request/environment.
 * Works with {{TOKEN}} placeholders and the canonical production links in the
 * static Workforce24 pages, so the same files work locally and when deployed.
 */
export function applySiteLinks(content, links, options = {}) {
  const siteOrigin = String(options.siteOrigin || links.workforce).replace(/\/+$/, "");
  let out = String(content);
  const tokens = {
    "{{WORKFORCE_URL}}": links.workforce,
    "{{AGENTS_URL}}": links.agents,
    "{{TEAMS_URL}}": links.teams,
    "{{WORKFORCE_HOST}}": links.workforceHost,
    "{{AGENTS_HOST}}": links.agentsHost,
    "{{TEAMS_HOST}}": links.teamsHost,
  };
  for (const [token, value] of Object.entries(tokens)) {
    if (out.includes(token)) out = out.replaceAll(token, value);
  }
  return out
    .replaceAll('href="https://agents.workforce24.dev"', `href="${links.agents}"`)
    .replaceAll('href="https://teams.workforce24.dev"', `href="${links.teams}"`)
    .replaceAll(
      "curl -fsSL https://workforce24.dev/install.sh | sh",
      `curl -fsSL ${siteOrigin}/install.sh | sh`,
    )
    .replaceAll(
      "workforce24.dev / team / operations",
      `${links.workforceHost} / team / operations`,
    )
    // Canonical, og:url, and og:image also follow the active origin so local
    // previews do not point metadata at the deployed site.
    .replaceAll("https://workforce24.dev", siteOrigin);
}

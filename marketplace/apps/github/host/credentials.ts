import { resolveSecret } from "../../../../bot/lib/team-settings.js";

export type GitHubTokenValidation = {
  ok: boolean;
  error: string | null;
  login: string | null;
  name: string | null;
  repo: string | null;
  repo_ok: boolean | null;
  source: "input" | "saved";
};

/** Validate a pasted GitHub token (or a fallback already stored), and optionally check repo access. */
export async function validateGitHubToken(
  candidate?: string | null,
  repoCandidate?: string | null,
  fallback: { token?: string; repo?: string } = {},
): Promise<GitHubTokenValidation> {
  const trimmed = typeof candidate === "string" ? candidate.trim() : "";
  const token = trimmed || (fallback.token ?? "").trim() || resolveSecret("GITHUB_TOKEN");
  const source: "input" | "saved" = trimmed ? "input" : "saved";
  if (!token) {
    return {
      ok: false,
      error: "Paste a GitHub personal access token or save one first.",
      login: null,
      name: null,
      repo: null,
      repo_ok: null,
      source,
    };
  }

  const headers = {
    authorization: `Bearer ${token}`,
    accept: "application/vnd.github+json",
    "user-agent": "ai-workforce-orchestrator",
  };

  const userRes = await fetch("https://api.github.com/user", { headers });
  const userData = (await userRes.json().catch(() => ({}))) as {
    login?: string;
    name?: string;
    message?: string;
  };
  if (!userRes.ok) {
    return {
      ok: false,
      error: userData.message || `HTTP ${userRes.status}`,
      login: null,
      name: null,
      repo: null,
      repo_ok: null,
      source,
    };
  }

  const repoTrimmed =
    (typeof repoCandidate === "string" ? repoCandidate.trim() : "") ||
    (fallback.repo ?? "").trim() ||
    resolveSecret("GITHUB_REPO") ||
    "";
  if (repoTrimmed) {
    if (!/^[^/\s]+\/[^/\s]+$/.test(repoTrimmed)) {
      return {
        ok: false,
        error: `Default repository must be in owner/repo format (got "${repoTrimmed}").`,
        login: userData.login ?? null,
        name: userData.name ?? null,
        repo: repoTrimmed,
        repo_ok: false,
        source,
      };
    }
    const repoRes = await fetch(`https://api.github.com/repos/${repoTrimmed}`, { headers });
    if (!repoRes.ok) {
      const repoErr = (await repoRes.json().catch(() => ({}))) as { message?: string };
      return {
        ok: false,
        error: `Token is valid for @${userData.login}, but repo "${repoTrimmed}" returned ${repoErr.message || `HTTP ${repoRes.status}`}.`,
        login: userData.login ?? null,
        name: userData.name ?? null,
        repo: repoTrimmed,
        repo_ok: false,
        source,
      };
    }
  }

  return {
    ok: true,
    error: null,
    login: userData.login ?? null,
    name: userData.name ?? null,
    repo: repoTrimmed || null,
    repo_ok: repoTrimmed ? true : null,
    source,
  };
}

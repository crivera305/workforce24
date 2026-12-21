import { execFile } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { githubCloneUrl, requireMemberGitHubToken, resolveMemberGitHubRepo } from "./github-app.js";
import { ensureMemberWorkspace, memberWorkspaceDir } from "../../../../bot/lib/paths.js";
import { errorMessage } from "../../../../bot/lib/safe-json.js";

const execFileAsync = promisify(execFile);

const GITHUB_API = "https://api.github.com";
const MAX_FILE_BYTES = 100_000;

export type GitHubCommitSummary = {
  sha: string;
  short_sha: string;
  message: string;
  author: string;
  date: string | null;
  url: string;
};

export type GitHubCommitDetail = GitHubCommitSummary & {
  files: Array<{
    filename: string;
    status: string;
    additions: number;
    deletions: number;
  }>;
};

export type GitHubPullRequestSummary = {
  number: number;
  title: string;
  state: string;
  draft: boolean;
  merged?: boolean;
  merged_at?: string | null;
  created_at?: string | null;
  labels?: string[];
  author: string;
  head: string;
  base: string;
  updated_at: string | null;
  url: string;
};

export type GitHubPullRequestDetail = GitHubPullRequestSummary & {
  body: string;
  mergeable_state: string | null;
  changed_files: number;
  additions: number;
  deletions: number;
  files: Array<{ filename: string; status: string; additions: number; deletions: number }>;
};

export type GitHubCodeSearchHit = {
  path: string;
  name: string;
  repository: string;
  url: string;
  sha: string;
};

export type GitHubIssueSummary = {
  number: number;
  title: string;
  state: string;
  author: string;
  labels: string[];
  updated_at: string | null;
  url: string;
};

export function resolveGitHubRepo(override?: string | null, memberId?: string): string {
  const candidate = resolveMemberGitHubRepo(memberId, override);
  if (!candidate) {
    throw new Error(
      "No GitHub repository specified. Set a default repository (owner/repo) on this member under Apps → GitHub, or pass a repo.",
    );
  }
  if (!/^[^/\s]+\/[^/\s]+$/.test(candidate)) {
    throw new Error(`Invalid GitHub repository "${candidate}". Expected "owner/repo".`);
  }
  return candidate;
}

async function githubFetch<T>(
  path: string,
  init: { method?: string; body?: unknown; memberId?: string } = {},
): Promise<T> {
  const token = requireMemberGitHubToken(init.memberId);
  const url = path.startsWith("http") ? path : `${GITHUB_API}${path}`;
  const res = await fetch(url, {
    method: init.method ?? "GET",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "user-agent": "teams-app",
      ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });

  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = { message: text.slice(0, 300) };
    }
  }

  if (!res.ok) {
    const msg = typeof data.message === "string" ? data.message : `HTTP ${res.status}`;
    if (res.status === 401) {
      throw new Error(`GitHub authentication failed (${msg}). Re-check this member's GitHub token under Apps → GitHub.`);
    }
    if (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0") {
      throw new Error("GitHub API rate limit exceeded. Try again shortly.");
    }
    if (res.status === 404) {
      throw new Error(`GitHub resource not found (${msg}). Check repo name and token permissions.`);
    }
    throw new Error(`GitHub API error (${res.status}): ${msg}`);
  }

  return data as T;
}

export async function listGitHubCommits(args: {
  repo?: string | null;
  branch?: string | null;
  limit?: number;
  memberId?: string;
} = {}): Promise<{ repo: string; branch: string | null; commits: GitHubCommitSummary[] }> {
  const repo = resolveGitHubRepo(args.repo, args.memberId);
  const perPage = Math.max(1, Math.min(50, args.limit ?? 10));
  const params = new URLSearchParams({ per_page: String(perPage) });
  const branch = (args.branch ?? "").trim() || null;
  if (branch) params.set("sha", branch);

  const rows = await githubFetch<
    Array<{
      sha: string;
      html_url: string;
      commit?: {
        message?: string;
        author?: { name?: string; date?: string };
      };
      author?: { login?: string };
    }>
  >(`/repos/${repo}/commits?${params.toString()}`, { memberId: args.memberId });

  const commits: GitHubCommitSummary[] = (Array.isArray(rows) ? rows : []).map((c) => ({
    sha: c.sha,
    short_sha: c.sha.slice(0, 7),
    message: String(c.commit?.message || "").split("\n")[0].trim(),
    author: c.author?.login || c.commit?.author?.name || "unknown",
    date: c.commit?.author?.date ?? null,
    url: c.html_url,
  }));

  return { repo, branch, commits };
}

export async function getGitHubCommit(
  sha: string,
  opts: { repo?: string | null; memberId?: string } = {},
): Promise<GitHubCommitDetail> {
  const repo = resolveGitHubRepo(opts.repo, opts.memberId);
  const c = await githubFetch<{
    sha: string;
    html_url: string;
    commit?: { message?: string; author?: { name?: string; date?: string } };
    author?: { login?: string };
    files?: Array<{
      filename: string;
      status: string;
      additions?: number;
      deletions?: number;
    }>;
  }>(`/repos/${repo}/commits/${encodeURIComponent(sha.trim())}`, { memberId: opts.memberId });

  return {
    sha: c.sha,
    short_sha: c.sha.slice(0, 7),
    message: String(c.commit?.message || "").trim(),
    author: c.author?.login || c.commit?.author?.name || "unknown",
    date: c.commit?.author?.date ?? null,
    url: c.html_url,
    files: (c.files ?? []).slice(0, 50).map((f) => ({
      filename: f.filename,
      status: f.status,
      additions: f.additions ?? 0,
      deletions: f.deletions ?? 0,
    })),
  };
}

export async function listGitHubPullRequests(args: {
  repo?: string | null;
  state?: "open" | "closed" | "all";
  limit?: number;
  memberId?: string;
} = {}): Promise<{ repo: string; state: string; pull_requests: GitHubPullRequestSummary[] }> {
  const repo = resolveGitHubRepo(args.repo, args.memberId);
  const state = args.state === "closed" || args.state === "all" ? args.state : "open";
  const perPage = Math.max(1, Math.min(50, args.limit ?? 15));
  const params = new URLSearchParams({
    state,
    sort: "updated",
    direction: "desc",
    per_page: String(perPage),
  });

  const rows = await githubFetch<
    Array<{
      number: number;
      title: string;
      state: string;
      draft?: boolean;
      merged_at?: string | null;
      created_at?: string | null;
      labels?: Array<{ name?: string }>;
      html_url: string;
      updated_at?: string;
      user?: { login?: string };
      head?: { ref?: string };
      base?: { ref?: string };
    }>
  >(`/repos/${repo}/pulls?${params.toString()}`, { memberId: args.memberId });

  const pull_requests: GitHubPullRequestSummary[] = (Array.isArray(rows) ? rows : []).map(
    (pr) => ({
      number: pr.number,
      title: pr.title,
      state: pr.state,
      draft: Boolean(pr.draft),
      merged: Boolean(pr.merged_at),
      merged_at: pr.merged_at ?? null,
      created_at: pr.created_at ?? null,
      labels: (pr.labels ?? []).map((l) => l.name ?? "").filter(Boolean),
      author: pr.user?.login ?? "unknown",
      head: pr.head?.ref ?? "",
      base: pr.base?.ref ?? "",
      updated_at: pr.updated_at ?? null,
      url: pr.html_url,
    }),
  );

  return { repo, state, pull_requests };
}

export async function getGitHubPullRequest(
  number: number,
  opts: { repo?: string | null; memberId?: string } = {},
): Promise<GitHubPullRequestDetail> {
  const repo = resolveGitHubRepo(opts.repo, opts.memberId);
  const [pr, files] = await Promise.all([
    githubFetch<{
      number: number;
      title: string;
      body?: string | null;
      state: string;
      draft?: boolean;
      merged_at?: string | null;
      created_at?: string | null;
      labels?: Array<{ name?: string }>;
      html_url: string;
      updated_at?: string;
      mergeable_state?: string | null;
      changed_files?: number;
      additions?: number;
      deletions?: number;
      user?: { login?: string };
      head?: { ref?: string };
      base?: { ref?: string };
    }>(`/repos/${repo}/pulls/${number}`, { memberId: opts.memberId }),
    githubFetch<
      Array<{ filename: string; status: string; additions?: number; deletions?: number }>
    >(`/repos/${repo}/pulls/${number}/files?per_page=50`, { memberId: opts.memberId }),
  ]);

  return {
    number: pr.number,
    title: pr.title,
    body: String(pr.body ?? "").slice(0, 4000),
    state: pr.state,
    draft: Boolean(pr.draft),
    merged: Boolean(pr.merged_at),
    merged_at: pr.merged_at ?? null,
    created_at: pr.created_at ?? null,
    labels: (pr.labels ?? []).map((l) => l.name ?? "").filter(Boolean),
    author: pr.user?.login ?? "unknown",
    head: pr.head?.ref ?? "",
    base: pr.base?.ref ?? "",
    updated_at: pr.updated_at ?? null,
    url: pr.html_url,
    mergeable_state: pr.mergeable_state ?? null,
    changed_files: pr.changed_files ?? files.length,
    additions: pr.additions ?? 0,
    deletions: pr.deletions ?? 0,
    files: (Array.isArray(files) ? files : []).map((f) => ({
      filename: f.filename,
      status: f.status,
      additions: f.additions ?? 0,
      deletions: f.deletions ?? 0,
    })),
  };
}

export async function searchGitHubCode(
  query: string,
  opts: { repo?: string | null; limit?: number; memberId?: string } = {},
): Promise<{ repo: string; query: string; total_count: number; items: GitHubCodeSearchHit[] }> {
  const repo = resolveGitHubRepo(opts.repo, opts.memberId);
  const trimmed = query.trim();
  if (!trimmed) throw new Error("Search query is required.");
  const perPage = Math.max(1, Math.min(30, opts.limit ?? 10));
  const q = `${trimmed} repo:${repo}`;
  const params = new URLSearchParams({ q, per_page: String(perPage) });

  const res = await githubFetch<{
    total_count?: number;
    items?: Array<{
      path: string;
      name: string;
      sha: string;
      html_url: string;
      repository?: { full_name?: string };
    }>;
  }>(`/search/code?${params.toString()}`, { memberId: opts.memberId });

  const items: GitHubCodeSearchHit[] = (res.items ?? []).map((item) => ({
    path: item.path,
    name: item.name,
    repository: item.repository?.full_name ?? repo,
    url: item.html_url,
    sha: item.sha,
  }));

  return { repo, query: trimmed, total_count: res.total_count ?? items.length, items };
}

export async function getGitHubFile(
  filePath: string,
  opts: { repo?: string | null; ref?: string | null; memberId?: string } = {},
): Promise<{
  repo: string;
  path: string;
  type: "file" | "dir";
  sha: string | null;
  url: string | null;
  content?: string;
  truncated?: boolean;
  entries?: Array<{ name: string; path: string; type: string }>;
}> {
  const repo = resolveGitHubRepo(opts.repo, opts.memberId);
  const cleanPath = filePath.trim().replace(/^\/+/, "");
  const ref = (opts.ref ?? "").trim();
  const qs = ref ? `?ref=${encodeURIComponent(ref)}` : "";
  const encodedPath = cleanPath
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");

  const data = await githubFetch<
    | {
        type: string;
        path: string;
        sha?: string;
        html_url?: string;
        content?: string;
        encoding?: string;
        size?: number;
      }
    | Array<{ name: string; path: string; type: string }>
  >(`/repos/${repo}/contents/${encodedPath}${qs}`, { memberId: opts.memberId });

  if (Array.isArray(data)) {
    return {
      repo,
      path: cleanPath || "/",
      type: "dir",
      sha: null,
      url: `https://github.com/${repo}/tree/${ref || "HEAD"}/${cleanPath}`,
      entries: data.map((e) => ({ name: e.name, path: e.path, type: e.type })),
    };
  }

  let decoded = "";
  let truncated = false;
  if (data.content && data.encoding === "base64") {
    const buf = Buffer.from(data.content.replace(/\n/g, ""), "base64");
    if (buf.byteLength > MAX_FILE_BYTES) {
      decoded = buf.subarray(0, MAX_FILE_BYTES).toString("utf8");
      truncated = true;
    } else {
      decoded = buf.toString("utf8");
    }
  }

  return {
    repo,
    path: data.path ?? cleanPath,
    type: "file",
    sha: data.sha ?? null,
    url: data.html_url ?? null,
    content: decoded,
    truncated,
  };
}

export async function listGitHubIssues(args: {
  repo?: string | null;
  state?: "open" | "closed" | "all";
  limit?: number;
  memberId?: string;
} = {}): Promise<{ repo: string; state: string; issues: GitHubIssueSummary[] }> {
  const repo = resolveGitHubRepo(args.repo, args.memberId);
  const state = args.state === "closed" || args.state === "all" ? args.state : "open";
  const perPage = Math.max(1, Math.min(50, args.limit ?? 15));
  const params = new URLSearchParams({
    state,
    sort: "updated",
    direction: "desc",
    per_page: String(perPage),
  });

  const rows = await githubFetch<
    Array<{
      number: number;
      title: string;
      state: string;
      html_url: string;
      updated_at?: string;
      pull_request?: unknown;
      user?: { login?: string };
      labels?: Array<{ name?: string }>;
    }>
  >(`/repos/${repo}/issues?${params.toString()}`, { memberId: args.memberId });

  const issues: GitHubIssueSummary[] = (Array.isArray(rows) ? rows : [])
    .filter((row) => !row.pull_request)
    .map((row) => ({
      number: row.number,
      title: row.title,
      state: row.state,
      author: row.user?.login ?? "unknown",
      labels: (row.labels ?? []).map((l) => l.name ?? "").filter(Boolean),
      updated_at: row.updated_at ?? null,
      url: row.html_url,
    }));

  return { repo, state, issues };
}

export async function createGitHubBranch(args: {
  repo?: string | null;
  branch: string;
  fromBranch?: string | null;
  memberId?: string;
}): Promise<{ repo: string; branch: string; from_branch: string; sha: string; url: string }> {
  const repo = resolveGitHubRepo(args.repo, args.memberId);
  const branch = args.branch.trim();
  if (!branch) throw new Error("Branch name is required.");

  let fromBranch = (args.fromBranch ?? "").trim();
  if (!fromBranch) {
    const repoInfo = await githubFetch<{ default_branch?: string }>(`/repos/${repo}`, {
      memberId: args.memberId,
    });
    fromBranch = repoInfo.default_branch || "main";
  }

  const refInfo = await githubFetch<{ object?: { sha?: string } }>(
    `/repos/${repo}/git/ref/heads/${encodeURIComponent(fromBranch)}`,
    { memberId: args.memberId },
  );
  const sha = refInfo.object?.sha;
  if (!sha) throw new Error(`Could not resolve head SHA for branch "${fromBranch}".`);

  await githubFetch(`/repos/${repo}/git/refs`, {
    method: "POST",
    body: { ref: `refs/heads/${branch}`, sha },
    memberId: args.memberId,
  });

  return {
    repo,
    branch,
    from_branch: fromBranch,
    sha,
    url: `https://github.com/${repo}/tree/${encodeURIComponent(branch)}`,
  };
}

export async function upsertGitHubFile(args: {
  repo?: string | null;
  path: string;
  content: string;
  message: string;
  branch: string;
  memberId?: string;
}): Promise<{ repo: string; path: string; branch: string; commit_sha: string | null; url: string | null }> {
  const repo = resolveGitHubRepo(args.repo, args.memberId);
  const cleanPath = args.path.trim().replace(/^\/+/, "");
  if (!cleanPath) throw new Error("File path is required.");
  const message = args.message.trim();
  if (!message) throw new Error("Commit message is required.");
  const branch = args.branch.trim();
  if (!branch) throw new Error("Branch is required.");

  let existingSha: string | undefined;
  try {
    const existing = await getGitHubFile(cleanPath, { repo, ref: branch, memberId: args.memberId });
    if (existing.type === "file" && existing.sha) existingSha = existing.sha;
  } catch {
    // New file — no existing sha.
  }

  const encodedPath = cleanPath
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");

  const res = await githubFetch<{
    commit?: { sha?: string; html_url?: string };
    content?: { html_url?: string };
  }>(`/repos/${repo}/contents/${encodedPath}`, {
    method: "PUT",
    body: {
      message,
      content: Buffer.from(args.content, "utf8").toString("base64"),
      branch,
      ...(existingSha ? { sha: existingSha } : {}),
    },
    memberId: args.memberId,
  });

  return {
    repo,
    path: cleanPath,
    branch,
    commit_sha: res.commit?.sha ?? null,
    url: res.content?.html_url ?? res.commit?.html_url ?? null,
  };
}

export async function createGitHubPullRequest(args: {
  repo?: string | null;
  title: string;
  head: string;
  base?: string | null;
  body?: string | null;
  draft?: boolean;
  memberId?: string;
}): Promise<GitHubPullRequestSummary> {
  const repo = resolveGitHubRepo(args.repo, args.memberId);
  const title = args.title.trim();
  const head = args.head.trim();
  if (!title) throw new Error("Pull request title is required.");
  if (!head) throw new Error("Head branch is required.");

  let base = (args.base ?? "").trim();
  if (!base) {
    const repoInfo = await githubFetch<{ default_branch?: string }>(`/repos/${repo}`, {
      memberId: args.memberId,
    });
    base = repoInfo.default_branch || "main";
  }

  const pr = await githubFetch<{
    number: number;
    title: string;
    state: string;
    draft?: boolean;
    html_url: string;
    updated_at?: string;
    user?: { login?: string };
    head?: { ref?: string };
    base?: { ref?: string };
  }>(`/repos/${repo}/pulls`, {
    method: "POST",
    body: {
      title,
      head,
      base,
      body: args.body ?? "",
      draft: Boolean(args.draft),
    },
    memberId: args.memberId,
  });

  return {
    number: pr.number,
    title: pr.title,
    state: pr.state,
    draft: Boolean(pr.draft),
    author: pr.user?.login ?? "unknown",
    head: pr.head?.ref ?? head,
    base: pr.base?.ref ?? base,
    updated_at: pr.updated_at ?? null,
    url: pr.html_url,
  };
}

export async function commentGitHubIssueOrPr(args: {
  repo?: string | null;
  number: number;
  body: string;
  memberId?: string;
}): Promise<{ repo: string; number: number; comment_id: number; url: string }> {
  const repo = resolveGitHubRepo(args.repo, args.memberId);
  const body = args.body.trim();
  if (!body) throw new Error("Comment body is required.");
  if (!Number.isFinite(args.number) || args.number <= 0) {
    throw new Error("A valid issue or PR number is required.");
  }

  const res = await githubFetch<{ id: number; html_url: string }>(
    `/repos/${repo}/issues/${args.number}/comments`,
    { method: "POST", body: { body }, memberId: args.memberId },
  );

  return {
    repo,
    number: args.number,
    comment_id: res.id,
    url: res.html_url,
  };
}

export function formatGitHubCommits(
  repo: string,
  commits: GitHubCommitSummary[],
  branch?: string | null,
): string {
  if (!commits.length) {
    return `No commits found in ${repo}${branch ? ` (${branch})` : ""}.`;
  }
  const header = `Recent commits in ${repo}${branch ? ` (${branch})` : ""} (${commits.length}):`;
  const lines = commits.map((c) => {
    const when = c.date ? c.date.slice(0, 10) : "";
    return `- \`${c.short_sha}\` ${c.message} — @${c.author}${when ? ` (${when})` : ""} · ${c.url}`;
  });
  return [header, ...lines].join("\n");
}

export function formatGitHubPullRequests(
  repo: string,
  prs: GitHubPullRequestSummary[],
  state = "open",
): string {
  if (!prs.length) return `No ${state} pull requests in ${repo}.`;
  const header = `Pull requests in ${repo} (${state}, ${prs.length}):`;
  const lines = prs.map(
    (pr) =>
      `- #${pr.number} ${pr.title}${pr.draft ? " [draft]" : ""} (${pr.head} → ${pr.base}, @${pr.author}) · ${pr.url}`,
  );
  return [header, ...lines].join("\n");
}

export function formatGitHubCodeSearch(
  repo: string,
  query: string,
  hits: GitHubCodeSearchHit[],
  total: number,
): string {
  if (!hits.length) return `No code matches for "${query}" in ${repo}.`;
  const header = `Code search for "${query}" in ${repo} (${total} total, showing ${hits.length}):`;
  const lines = hits.map((h) => `- \`${h.path}\` · ${h.url}`);
  return [header, ...lines].join("\n");
}

export function formatGitHubIssues(
  repo: string,
  issues: GitHubIssueSummary[],
  state = "open",
): string {
  if (!issues.length) return `No ${state} issues in ${repo}.`;
  const header = `Issues in ${repo} (${state}, ${issues.length}):`;
  const lines = issues.map((i) => {
    const labels = i.labels.length ? ` [${i.labels.join(", ")}]` : "";
    return `- #${i.number} ${i.title}${labels} (@${i.author}) · ${i.url}`;
  });
  return [header, ...lines].join("\n");
}

export type GitHubDependabotAlert = {
  number: number;
  state: string;
  severity: string;
  package_name: string;
  ecosystem: string;
  manifest_path: string;
  summary: string;
  cve_id: string | null;
  ghsa_id: string | null;
  url: string;
  created_at: string;
};

export async function listGitHubDependabotAlerts(args: {
  repo?: string;
  state?: string;
  severity?: string;
  limit?: number;
  memberId?: string;
}): Promise<{ repo: string; alerts: GitHubDependabotAlert[] }> {
  const repo = resolveGitHubRepo(args.repo, args.memberId);
  const perPage = Math.max(1, Math.min(100, args.limit ?? 20));
  const params = new URLSearchParams({ per_page: String(perPage) });
  const state = (args.state || "open").trim().toLowerCase();
  if (state && state !== "all") params.set("state", state);
  const severity = (args.severity || "").trim().toLowerCase();
  if (severity && severity !== "all") params.set("severity", severity);

  const raw = await githubFetch<
    Array<{
      number?: number;
      state?: string;
      html_url?: string;
      created_at?: string;
      dependency?: {
        package?: { name?: string; ecosystem?: string };
        manifest_path?: string;
      };
      security_advisory?: {
        severity?: string;
        summary?: string;
        cve_id?: string | null;
        ghsa_id?: string | null;
      };
      security_vulnerability?: {
        severity?: string;
      };
    }>
  >(`/repos/${repo}/dependabot/alerts?${params.toString()}`, { memberId: args.memberId });

  const alerts: GitHubDependabotAlert[] = (Array.isArray(raw) ? raw : []).map((a) => ({
    number: Number(a.number ?? 0),
    state: a.state || "open",
    severity: (a.security_advisory?.severity || a.security_vulnerability?.severity || "unknown").toLowerCase(),
    package_name: a.dependency?.package?.name || "unknown",
    ecosystem: a.dependency?.package?.ecosystem || "",
    manifest_path: a.dependency?.manifest_path || "",
    summary: a.security_advisory?.summary || "(no summary)",
    cve_id: a.security_advisory?.cve_id ?? null,
    ghsa_id: a.security_advisory?.ghsa_id ?? null,
    url: a.html_url || `https://github.com/${repo}/security/dependabot/${a.number ?? ""}`,
    created_at: a.created_at || "",
  }));
  return { repo, alerts };
}

export function formatGitHubDependabotAlerts(
  repo: string,
  alerts: GitHubDependabotAlert[],
  state = "open",
): string {
  if (!alerts.length) return `No ${state} Dependabot alerts in ${repo}.`;
  const header = `Dependabot alerts in ${repo} (${state}, ${alerts.length}):`;
  const lines = alerts.map((a) => {
    const id = a.cve_id || a.ghsa_id || `#${a.number}`;
    const pkg = a.ecosystem ? `${a.package_name} (${a.ecosystem})` : a.package_name;
    return `- [${a.severity.toUpperCase()}] #${a.number} ${pkg} — ${a.summary} (${id}) · ${a.url}`;
  });
  return [header, ...lines].join("\n");
}

type WorkspaceRepoResolved = {
  repo: string;
  dest: string;
  memberId: string;
};

function assertPathInsideMemberWorkspace(memberId: string, dest: string): string {
  const workspace = resolve(ensureMemberWorkspace(memberId));
  const resolved = resolve(dest);
  const prefix = workspace.endsWith(sep) ? workspace : workspace + sep;
  if (resolved !== workspace && !resolved.startsWith(prefix)) {
    throw new Error(`Checkout path must be inside the member workspace (${workspace}).`);
  }
  return resolved;
}

function resolveWorkspaceRepoCheckout(args: {
  repo?: string | null;
  memberId?: string;
  path?: string | null;
}): WorkspaceRepoResolved {
  const memberId = String(args.memberId ?? "").trim();
  if (!memberId) {
    throw new Error("A member is required to commit or push a local workspace repository.");
  }
  const repo = resolveGitHubRepo(args.repo, memberId);
  const explicit = String(args.path ?? "").trim();
  const dest = explicit
    ? assertPathInsideMemberWorkspace(memberId, explicit)
    : join(ensureMemberWorkspace(memberId), repo.split("/")[1] || "");
  if (!existsSync(join(dest, ".git"))) {
    throw new Error(
      explicit
        ? `No git checkout at ${dest}.`
        : `No local git checkout for ${repo} at ${dest}. Clone the repository into the member workspace first.`,
    );
  }
  return { repo, dest, memberId };
}

function sanitizeTicketId(ticket: string): string {
  const t = String(ticket || "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(t)) {
    throw new Error(
      `Invalid ticket id "${ticket}". Use letters, digits, dots, underscores, or hyphens (max 64).`,
    );
  }
  return t;
}

/** Lowercase slug for branch/dir segments; empty input becomes "work". */
export function slugifyWorktreeSlug(raw: string): string {
  const s = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return s || "work";
}

async function withWorkspaceRepoLock<T>(repoDir: string, fn: () => Promise<T>): Promise<T> {
  const gitPath = join(repoDir, ".git");
  // Prefer the shared .git dir (main checkout). Worktrees use a .git *file* pointing at …/worktrees/<name>.
  let lockParent = gitPath;
  if (existsSync(gitPath)) {
    try {
      const st = readFileSync(gitPath, "utf8");
      if (st.trim().startsWith("gitdir:")) {
        const linked = st.trim().slice("gitdir:".length).trim();
        const abs = resolve(repoDir, linked);
        lockParent = abs.includes(`${sep}worktrees${sep}`)
          ? abs.split(`${sep}worktrees${sep}`)[0]!
          : dirname(abs);
      }
    } catch {
      // .git is a directory (normal main checkout) — lock inside it.
      lockParent = gitPath;
    }
  }
  if (!existsSync(lockParent)) mkdirSync(lockParent, { recursive: true });
  const lockPath = join(lockParent, "teams-worktree.lock");
  const started = Date.now();
  let fd: number | null = null;
  while (Date.now() - started < 120_000) {
    try {
      fd = openSync(lockPath, "wx");
      writeFileSync(fd, `${process.pid}\n`);
      break;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") throw err;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  if (fd == null) {
    throw new Error(`Timed out waiting for worktree lock on ${repoDir}.`);
  }
  try {
    return await fn();
  } finally {
    try {
      closeSync(fd);
    } catch {
      // ignore
    }
    try {
      unlinkSync(lockPath);
    } catch {
      // ignore
    }
  }
}

function parseWorktreePorcelain(stdout: string): Array<{ path: string; branch: string | null }> {
  const entries: Array<{ path: string; branch: string | null }> = [];
  let path: string | null = null;
  let branch: string | null = null;
  for (const line of stdout.split("\n")) {
    if (line.startsWith("worktree ")) {
      if (path) entries.push({ path, branch });
      path = line.slice("worktree ".length).trim();
      branch = null;
    } else if (line.startsWith("branch ")) {
      const ref = line.slice("branch ".length).trim();
      branch = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : ref;
    } else if (line === "") {
      if (path) entries.push({ path, branch });
      path = null;
      branch = null;
    }
  }
  if (path) entries.push({ path, branch });
  return entries;
}

/**
 * Clone (or fast-forward pull) a GitHub repository into the member workspace.
 * Destination is `<workspace>/<repoName>` unless `path` is set (must stay inside the workspace).
 */
export async function cloneWorkspaceRepo(args: {
  repo?: string | null;
  memberId?: string;
  path?: string | null;
}): Promise<{
  repo: string;
  path: string;
  action: "cloned" | "pulled";
  head: string;
  text: string;
}> {
  const memberId = String(args.memberId ?? "").trim();
  if (!memberId) {
    throw new Error("A member is required to clone a repository into the workspace.");
  }
  const repo = resolveGitHubRepo(args.repo, memberId);
  const repoName = repo.split("/")[1];
  if (!repoName) throw new Error(`Invalid repository "${repo}".`);

  const workspace = ensureMemberWorkspace(memberId);
  const explicit = String(args.path ?? "").trim();
  const dest = explicit
    ? assertPathInsideMemberWorkspace(memberId, explicit)
    : join(workspace, repoName);

  const url = githubCloneUrl(repo, memberId);
  let action: "cloned" | "pulled";

  if (existsSync(join(dest, ".git"))) {
    await gitInRepo(dest, ["pull", "--ff-only"], { timeout: 300_000 });
    action = "pulled";
  } else if (existsSync(dest)) {
    throw new Error(
      `${dest} already exists and is not a git checkout. Remove it or pass a different path.`,
    );
  } else {
    mkdirSync(dirname(dest), { recursive: true });
    try {
      await execFileAsync("git", ["clone", url, dest], {
        timeout: 300_000,
        maxBuffer: 10 * 1024 * 1024,
      });
    } catch (err) {
      const e = err as { stderr?: string | Buffer; stdout?: string | Buffer; message?: string };
      const detail = String(e.stderr || e.stdout || e.message || err)
        .trim()
        .split("\n")[0];
      throw new Error(detail || `git clone failed for ${repo}`);
    }
    action = "cloned";
  }

  const headOut = await gitInRepo(dest, ["log", "-1", "--oneline"]);
  const head = headOut.stdout.trim();
  const verb = action === "cloned" ? "Cloned" : "Updated";
  const text = `${verb} \`${repo}\` to \`${dest}\`. HEAD: \`${head}\``;
  return { repo, path: dest, action, head, text };
}

/**
 * Create (or reuse) a git worktree for a ticket under the member workspace.
 * Main checkout stays on the base branch (default master); ticket work happens in the worktree.
 */
export async function createWorkspaceWorktree(args: {
  repo?: string | null;
  memberId?: string;
  ticket: string;
  slug?: string | null;
  base?: string | null;
}): Promise<{
  repo: string;
  ticket: string;
  slug: string;
  branch: string;
  path: string;
  main_path: string;
  main_branch: string;
  reused: boolean;
  text: string;
}> {
  const memberId = String(args.memberId ?? "").trim();
  if (!memberId) {
    throw new Error("A member is required to create a workspace worktree.");
  }
  const ticket = sanitizeTicketId(args.ticket);
  const slug = slugifyWorktreeSlug(String(args.slug ?? "work"));
  const repo = resolveGitHubRepo(args.repo, memberId);
  const repoName = repo.split("/")[1];
  if (!repoName) throw new Error(`Invalid repository "${repo}".`);

  const workspace = ensureMemberWorkspace(memberId);
  const mainPath = join(workspace, repoName);
  if (!existsSync(join(mainPath, ".git"))) {
    throw new Error(
      `No local git checkout for ${repo} at ${mainPath}. Clone the repository into the member workspace first.`,
    );
  }

  const branch = `${ticket}/${slug}`;
  const worktreesRoot = join(workspace, `${repoName}-worktrees`);
  const worktreePath = join(worktreesRoot, `${ticket}-${slug}`);
  const remote = "origin";
  const baseRef = String(args.base ?? "").trim() || `${remote}/master`;

  return withWorkspaceRepoLock(mainPath, async () => {
    const mainBefore = (await gitInRepo(mainPath, ["rev-parse", "--abbrev-ref", "HEAD"])).stdout.trim();
    if (!mainBefore || mainBefore === "HEAD") {
      throw new Error(`Main checkout at ${mainPath} is detached — check out master before creating worktrees.`);
    }

    const listOut = await gitInRepo(mainPath, ["worktree", "list", "--porcelain"]);
    const existing = parseWorktreePorcelain(listOut.stdout).find((e) => e.branch === branch);
    if (existing?.path) {
      const path = existing.path;
      const mainAfter = (await gitInRepo(mainPath, ["rev-parse", "--abbrev-ref", "HEAD"])).stdout.trim();
      if (mainAfter !== mainBefore) {
        throw new Error(
          `Main checkout moved from ${mainBefore} to ${mainAfter} while reusing worktree — aborting.`,
        );
      }
      const text = `Reused worktree for ${branch} at ${path} (main stays on ${mainAfter})`;
      return {
        repo,
        ticket,
        slug,
        branch,
        path,
        main_path: mainPath,
        main_branch: mainAfter,
        reused: true,
        text,
      };
    }

    if (existsSync(worktreePath)) {
      throw new Error(
        `${worktreePath} already exists and is not a worktree for ${branch}. Remove it or pick another slug.`,
      );
    }

    try {
      await gitInRepo(mainPath, ["fetch", "--quiet", remote], { timeout: 300_000 });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`git fetch ${remote} failed: ${msg}`);
    }

    mkdirSync(worktreesRoot, { recursive: true });

    // `git show-ref --verify --quiet` exits non-zero when the ref is absent; that is a normal "false".
    const hasLocal = await gitInRepo(mainPath, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`])
      .then(() => true)
      .catch(() => false);
    const hasRemote = await gitInRepo(mainPath, [
      "show-ref",
      "--verify",
      "--quiet",
      `refs/remotes/${remote}/${branch}`,
    ])
      .then(() => true)
      .catch(() => false);

    if (hasLocal) {
      await gitInRepo(mainPath, ["worktree", "add", worktreePath, branch]);
    } else if (hasRemote) {
      await gitInRepo(mainPath, [
        "worktree",
        "add",
        "--track",
        "-b",
        branch,
        worktreePath,
        `${remote}/${branch}`,
      ]);
    } else {
      await gitInRepo(mainPath, ["rev-parse", "--verify", "--quiet", baseRef]).catch(() => {
        throw new Error(`Base ref "${baseRef}" not found in ${repo}.`);
      });
      await gitInRepo(mainPath, ["worktree", "add", "-b", branch, worktreePath, baseRef]);
    }

    const mainAfter = (await gitInRepo(mainPath, ["rev-parse", "--abbrev-ref", "HEAD"])).stdout.trim();
    if (mainAfter !== mainBefore) {
      throw new Error(
        `Main checkout moved from ${mainBefore} to ${mainAfter} after worktree add — expected it to stay put.`,
      );
    }

    const text = `Created worktree for ${branch} at ${worktreePath} (main stays on ${mainAfter})`;
    return {
      repo,
      ticket,
      slug,
      branch,
      path: worktreePath,
      main_path: mainPath,
      main_branch: mainAfter,
      reused: false,
      text,
    };
  });
}

async function gitInRepo(
  dest: string,
  gitArgs: string[],
  opts: { timeout?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<{ stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync("git", ["-C", dest, ...gitArgs], {
      timeout: opts.timeout ?? 120_000,
      env: opts.env ? { ...process.env, ...opts.env } : process.env,
      maxBuffer: 10 * 1024 * 1024,
    });
    return { stdout: String(stdout ?? ""), stderr: String(stderr ?? "") };
  } catch (err) {
    const e = err as { stderr?: string | Buffer; stdout?: string | Buffer; message?: string };
    const detail = String(e.stderr || e.stdout || e.message || err)
      .trim()
      .split("\n")[0];
    throw new Error(detail || "git command failed");
  }
}

/** Run a display-only git probe for workspace metadata; log and return empty output on failure. */
async function gitInRepoOrEmpty(
  dest: string,
  gitArgs: string[],
  what: string,
): Promise<{ stdout: string; stderr: string }> {
  try {
    return await gitInRepo(dest, gitArgs, { timeout: 10_000 });
  } catch (err) {
    console.warn(`[github] workspace git ${what} failed for ${dest}: ${errorMessage(err)}`);
    return { stdout: "", stderr: "" };
  }
}

async function currentBranchAndSha(dest: string): Promise<{ branch: string; commit_sha: string }> {
  const branchOut = await gitInRepo(dest, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const shaOut = await gitInRepo(dest, ["rev-parse", "HEAD"]);
  const branch = branchOut.stdout.trim();
  const commit_sha = shaOut.stdout.trim();
  if (!branch || branch === "HEAD") {
    throw new Error("Detached HEAD — check out a branch before committing or pushing.");
  }
  if (!/^[0-9a-f]{7,40}$/i.test(commit_sha)) {
    throw new Error("Could not resolve HEAD commit SHA.");
  }
  return { branch, commit_sha };
}

/** Stage all changes and create a local commit in the member's workspace checkout (or worktree path). */
export async function commitWorkspaceRepo(args: {
  repo?: string | null;
  message: string;
  memberId?: string;
  path?: string | null;
}): Promise<{
  repo: string;
  branch: string;
  commit_sha: string;
  short_sha: string;
  path: string;
  text: string;
}> {
  const message = String(args.message ?? "").trim();
  if (!message) throw new Error("Commit message is required.");

  const { repo, dest } = resolveWorkspaceRepoCheckout(args);

  const status = await gitInRepo(dest, ["status", "--porcelain"]);
  if (!status.stdout.trim()) {
    throw new Error(`Nothing to commit in ${repo} (${dest}) — working tree is clean.`);
  }

  await gitInRepo(dest, ["add", "-A"]);
  await gitInRepo(dest, ["commit", "-m", message], {
    env: {
      GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME || "Teams",
      GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL || "teams@localhost",
      GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME || process.env.GIT_AUTHOR_NAME || "Teams",
      GIT_COMMITTER_EMAIL:
        process.env.GIT_COMMITTER_EMAIL || process.env.GIT_AUTHOR_EMAIL || "teams@localhost",
    },
  });

  const { branch, commit_sha } = await currentBranchAndSha(dest);
  const short_sha = commit_sha.slice(0, 8);
  const text = `Committed \`${short_sha}\` on \`${branch}\` in ${repo}: ${message}`;
  return { repo, branch, commit_sha, short_sha, path: dest, text };
}

/** Push the current branch of the member's workspace checkout (or worktree path) to origin. */
export async function pushWorkspaceRepo(args: {
  repo?: string | null;
  memberId?: string;
  path?: string | null;
}): Promise<{
  repo: string;
  branch: string;
  commit_sha: string;
  short_sha: string;
  remote_url: string;
  path: string;
  text: string;
}> {
  const { repo, dest, memberId } = resolveWorkspaceRepoCheckout(args);
  const { branch, commit_sha } = await currentBranchAndSha(dest);
  const short_sha = commit_sha.slice(0, 8);
  const authUrl = githubCloneUrl(repo, memberId);
  const remote_url = `https://github.com/${repo}/tree/${encodeURIComponent(branch)}`;

  await gitInRepo(dest, ["push", "-u", authUrl, `HEAD:refs/heads/${branch}`], {
    timeout: 300_000,
  });

  const text = `Pushed \`${short_sha}\` → \`${branch}\` in ${repo} · ${remote_url}`;
  return { repo, branch, commit_sha, short_sha, remote_url, path: dest, text };
}

export type GitHubAccountOverview = {
  login: string;
  name: string | null;
  avatar_url: string | null;
  html_url: string;
  scopes: string[];
  rate_limit: {
    limit: number | null;
    remaining: number | null;
    reset_at: string | null;
  };
};

export type GitHubRepositoryInfo = {
  full_name: string;
  description: string | null;
  private: boolean;
  visibility: string;
  default_branch: string;
  html_url: string;
  language: string | null;
  open_issues_count: number;
  stargazers_count: number;
  forks_count: number;
  archived: boolean;
  pushed_at: string | null;
  updated_at: string | null;
  permissions: {
    admin: boolean;
    maintain: boolean;
    push: boolean;
    triage: boolean;
    pull: boolean;
  } | null;
};

export type GitHubBranchSummary = {
  name: string;
  sha: string;
  short_sha: string;
  protected: boolean;
};

export type GitHubWorkflowRunSummary = {
  id: number;
  name: string;
  display_title: string;
  event: string;
  status: string;
  conclusion: string | null;
  head_branch: string;
  head_sha: string;
  short_sha: string;
  actor: string;
  run_number: number;
  created_at: string | null;
  updated_at: string | null;
  url: string;
};

export type MemberWorkspaceGitRepo = {
  name: string;
  branch: string;
  head_sha: string;
  short_sha: string;
  head_subject: string;
  head_date: string | null;
  dirty_count: number;
  ahead: number;
  behind: number;
  remote_repo: string | null;
  worktrees: Array<{ name: string; branch: string | null; is_main: boolean }>;
};

export async function getGitHubAccountOverview(
  opts: { memberId?: string } = {},
): Promise<GitHubAccountOverview> {
  const token = requireMemberGitHubToken(opts.memberId);
  const res = await fetch(`${GITHUB_API}/user`, {
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "user-agent": "teams-app",
    },
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = { message: text.slice(0, 300) };
    }
  }
  if (!res.ok) {
    const msg = typeof data.message === "string" ? data.message : `HTTP ${res.status}`;
    if (res.status === 401) {
      throw new Error(`GitHub authentication failed (${msg}). Re-check this member's GitHub token under Apps → GitHub.`);
    }
    throw new Error(`GitHub API error (${res.status}): ${msg}`);
  }

  const scopesHeader = res.headers.get("x-oauth-scopes") || "";
  const scopes = scopesHeader
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const limitNum = Number(res.headers.get("x-ratelimit-limit"));
  const remainingNum = Number(res.headers.get("x-ratelimit-remaining"));
  const resetEpoch = Number(res.headers.get("x-ratelimit-reset"));

  const login = typeof data.login === "string" ? data.login : "unknown";
  return {
    login,
    name: typeof data.name === "string" && data.name.trim() ? data.name.trim() : null,
    avatar_url: typeof data.avatar_url === "string" ? data.avatar_url : null,
    html_url: typeof data.html_url === "string" ? data.html_url : `https://github.com/${login}`,
    scopes,
    rate_limit: {
      limit: Number.isFinite(limitNum) && limitNum > 0 ? limitNum : null,
      remaining: Number.isFinite(remainingNum) ? remainingNum : null,
      reset_at:
        Number.isFinite(resetEpoch) && resetEpoch > 0
          ? new Date(resetEpoch * 1000).toISOString()
          : null,
    },
  };
}

export async function getGitHubRepositoryInfo(
  opts: { repo?: string | null; memberId?: string } = {},
): Promise<GitHubRepositoryInfo> {
  const repo = resolveGitHubRepo(opts.repo, opts.memberId);
  const data = await githubFetch<{
    full_name?: string;
    description?: string | null;
    private?: boolean;
    visibility?: string;
    default_branch?: string;
    html_url?: string;
    language?: string | null;
    open_issues_count?: number;
    stargazers_count?: number;
    forks_count?: number;
    archived?: boolean;
    pushed_at?: string | null;
    updated_at?: string | null;
    permissions?: {
      admin?: boolean;
      maintain?: boolean;
      push?: boolean;
      triage?: boolean;
      pull?: boolean;
    };
  }>(`/repos/${repo}`, { memberId: opts.memberId });

  return {
    full_name: data.full_name || repo,
    description: data.description ?? null,
    private: Boolean(data.private),
    visibility: data.visibility || (data.private ? "private" : "public"),
    default_branch: data.default_branch || "main",
    html_url: data.html_url || `https://github.com/${repo}`,
    language: data.language ?? null,
    open_issues_count: Number(data.open_issues_count ?? 0),
    stargazers_count: Number(data.stargazers_count ?? 0),
    forks_count: Number(data.forks_count ?? 0),
    archived: Boolean(data.archived),
    pushed_at: data.pushed_at ?? null,
    updated_at: data.updated_at ?? null,
    permissions: data.permissions
      ? {
          admin: Boolean(data.permissions.admin),
          maintain: Boolean(data.permissions.maintain),
          push: Boolean(data.permissions.push),
          triage: Boolean(data.permissions.triage),
          pull: Boolean(data.permissions.pull),
        }
      : null,
  };
}

export async function listGitHubBranches(args: {
  repo?: string | null;
  limit?: number;
  memberId?: string;
} = {}): Promise<{ repo: string; branches: GitHubBranchSummary[] }> {
  const repo = resolveGitHubRepo(args.repo, args.memberId);
  const perPage = Math.max(1, Math.min(100, args.limit ?? 50));
  const rows = await githubFetch<
    Array<{
      name?: string;
      protected?: boolean;
      commit?: { sha?: string };
    }>
  >(`/repos/${repo}/branches?per_page=${perPage}`, { memberId: args.memberId });

  const branches: GitHubBranchSummary[] = (Array.isArray(rows) ? rows : [])
    .filter((b) => Boolean(b.name))
    .map((b) => {
      const sha = b.commit?.sha || "";
      return {
        name: b.name || "",
        sha,
        short_sha: sha.slice(0, 7),
        protected: Boolean(b.protected),
      };
    });
  return { repo, branches };
}

export async function listGitHubWorkflowRuns(args: {
  repo?: string | null;
  limit?: number;
  memberId?: string;
} = {}): Promise<{ repo: string; runs: GitHubWorkflowRunSummary[] }> {
  const repo = resolveGitHubRepo(args.repo, args.memberId);
  const perPage = Math.max(1, Math.min(50, args.limit ?? 20));
  const res = await githubFetch<{
    workflow_runs?: Array<{
      id?: number;
      name?: string;
      display_title?: string;
      event?: string;
      status?: string;
      conclusion?: string | null;
      head_branch?: string;
      head_sha?: string;
      run_number?: number;
      created_at?: string;
      updated_at?: string;
      html_url?: string;
      actor?: { login?: string };
    }>;
  }>(`/repos/${repo}/actions/runs?per_page=${perPage}`, { memberId: args.memberId });

  const runs: GitHubWorkflowRunSummary[] = (Array.isArray(res.workflow_runs) ? res.workflow_runs : []).map(
    (r) => {
      const sha = r.head_sha || "";
      return {
        id: Number(r.id ?? 0),
        name: r.name || "Workflow",
        display_title: r.display_title || r.name || "Workflow run",
        event: r.event || "",
        status: r.status || "unknown",
        conclusion: r.conclusion ?? null,
        head_branch: r.head_branch || "",
        head_sha: sha,
        short_sha: sha.slice(0, 7),
        actor: r.actor?.login || "unknown",
        run_number: Number(r.run_number ?? 0),
        created_at: r.created_at ?? null,
        updated_at: r.updated_at ?? null,
        url: r.html_url || `https://github.com/${repo}/actions`,
      };
    },
  );
  return { repo, runs };
}

/** Extract sanitized `owner/repo` from a GitHub remote URL without ever exposing embedded tokens. */
export function sanitizeGitHubRemoteRepo(rawUrl: string): string | null {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return null;
  const match = trimmed.match(/github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i);
  if (!match) return null;
  return match[1] || null;
}

/** Inspect local git checkouts & worktrees inside a member's persistent workspace. */
export async function inspectMemberWorkspaceGitRepos(
  memberId: string,
): Promise<MemberWorkspaceGitRepo[]> {
  const wsDir = memberWorkspaceDir(memberId);
  if (!existsSync(wsDir)) return [];

  let entries;
  try {
    entries = readdirSync(wsDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const results: MemberWorkspaceGitRepo[] = [];
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const repoDir = join(wsDir, ent.name);
    if (!existsSync(join(repoDir, ".git"))) continue;

    try {
      const [branchRes, logRes, statusRes, remoteRes, worktreeRes] = await Promise.all([
        gitInRepoOrEmpty(repoDir, ["rev-parse", "--abbrev-ref", "HEAD"], "branch"),
        gitInRepoOrEmpty(repoDir, ["log", "-1", "--format=%H%x1f%s%x1f%cI"], "latest commit"),
        gitInRepoOrEmpty(repoDir, ["status", "--porcelain=v1", "-b"], "status"),
        gitInRepoOrEmpty(repoDir, ["remote", "get-url", "origin"], "remote"),
        gitInRepoOrEmpty(repoDir, ["worktree", "list", "--porcelain"], "worktree list"),
      ]);

      const [headSha = "", headSubject = "", headDate = ""] = logRes.stdout.trim().split("\x1f");
      const statusLines = statusRes.stdout
        .split("\n")
        .map((l) => l.trimEnd())
        .filter(Boolean);
      let ahead = 0;
      let behind = 0;
      let dirtyCount = 0;
      for (const line of statusLines) {
        if (line.startsWith("##")) {
          const aheadM = line.match(/ahead (\d+)/);
          const behindM = line.match(/behind (\d+)/);
          if (aheadM) ahead = Number(aheadM[1]) || 0;
          if (behindM) behind = Number(behindM[1]) || 0;
        } else {
          dirtyCount += 1;
        }
      }

      const resolvedMain = resolve(repoDir);
      const parsedWorktrees = parseWorktreePorcelain(worktreeRes.stdout).map((w) => ({
        name: basename(w.path) || w.path,
        branch: w.branch,
        is_main: resolve(w.path) === resolvedMain,
      }));

      results.push({
        name: ent.name,
        branch: branchRes.stdout.trim() || "HEAD",
        head_sha: headSha,
        short_sha: headSha.slice(0, 7),
        head_subject: headSubject,
        head_date: headDate || null,
        dirty_count: dirtyCount,
        ahead,
        behind,
        remote_repo: sanitizeGitHubRemoteRepo(remoteRes.stdout),
        worktrees: parsedWorktrees,
      });
    } catch (err) {
      // Skip unreadable directories gracefully, but leave a trace for diagnosis.
      console.warn(`[github] could not inspect workspace repo ${repoDir}: ${errorMessage(err)}`);
    }
  }

  return results;
}

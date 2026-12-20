import { isAppEnabled } from "../../../../bot/lib/team-settings.js";
import {
  getAppPerms,
  hasAnyPerm,
  type MemberAppTool,
  type MemberToolBuildContext,
} from "../../../../bot/lib/app-plugin.js";
import {
  commentGitHubIssueOrPr,
  createGitHubBranch,
  getGitHubFile,
  listGitHubCommits,
  listGitHubIssues,
  listGitHubPullRequests,
  searchGitHubCode,
} from "./github.js";
import { resolveMemberGitHubRepo } from "./github-app.js";

export function buildGithubMemberTools(ctx: MemberToolBuildContext): MemberAppTool[] {
  const tools: MemberAppTool[] = [];
  const secrets = ctx.secrets as Record<string, any>;
  const memberId = ctx.memberId;
  const githubPerms = getAppPerms(ctx.apps, "github");
  if (githubPerms && isAppEnabled("github")) {
    const defaultRepo = resolveMemberGitHubRepo(memberId);
    if (hasAnyPerm(githubPerms, ["github.repos", "github.issues"])) {
      tools.push({
        name: "github_list_issues",
        description: `List GitHub issues${defaultRepo ? ` (default repo: ${defaultRepo})` : ""}.`,
        parameters: {
          type: "object",
          properties: {
            repo: { type: "string", description: "owner/repo (optional when default repo is configured)." },
            state: { type: "string", description: "open, closed, or all (default open)." },
            limit: { type: "number", description: "Max issues (default 20)." },
          },
        },
        execute: async (input) => {
          const res = await listGitHubIssues({
            memberId: ctx.memberId,
            repo: typeof input.repo === "string" ? input.repo : undefined,
            state: (input.state as "open" | "closed" | "all") || "open",
            limit: typeof input.limit === "number" ? input.limit : 20,
          });
          return { ok: true, count: res.issues.length, ...res };
        },
      });
    }
    if (hasAnyPerm(githubPerms, ["github.repos", "github.pulls"])) {
      tools.push({
        name: "github_list_prs",
        description: `List GitHub pull requests${defaultRepo ? ` (default repo: ${defaultRepo})` : ""}.`,
        parameters: {
          type: "object",
          properties: {
            repo: { type: "string" },
            state: { type: "string" },
            limit: { type: "number" },
          },
        },
        execute: async (input) => {
          const res = await listGitHubPullRequests({
            memberId: ctx.memberId,
            repo: typeof input.repo === "string" ? input.repo : undefined,
            state: (input.state as "open" | "closed" | "all") || "open",
            limit: typeof input.limit === "number" ? input.limit : 20,
          });
          return { ok: true, count: res.pull_requests.length, ...res };
        },
      });
    }
    if (hasAnyPerm(githubPerms, ["github.repos"])) {
      tools.push({
        name: "github_list_commits",
        description: "List recent commits on a GitHub repo.",
        parameters: {
          type: "object",
          properties: {
            repo: { type: "string" },
            branch: { type: "string" },
            limit: { type: "number" },
          },
        },
        execute: async (input) => {
          const res = await listGitHubCommits({
            memberId: ctx.memberId,
            repo: typeof input.repo === "string" ? input.repo : undefined,
            branch: typeof input.branch === "string" ? input.branch : undefined,
            limit: typeof input.limit === "number" ? input.limit : 15,
          });
          return { ok: true, count: res.commits.length, ...res };
        },
      });
      tools.push({
        name: "github_search_code",
        description: "Search code in a GitHub repository.",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string" },
            repo: { type: "string" },
            limit: { type: "number" },
          },
          required: ["query"],
        },
        execute: async (input) => {
          const res = await searchGitHubCode(String(input.query || ""), {
            memberId: ctx.memberId,
            repo: typeof input.repo === "string" ? input.repo : undefined,
            limit: typeof input.limit === "number" ? input.limit : 15,
          });
          return { ok: true, count: res.items.length, ...res };
        },
      });
      tools.push({
        name: "github_get_file",
        description: "Read a file from a GitHub repository.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string" },
            repo: { type: "string" },
            ref: { type: "string" },
          },
          required: ["path"],
        },
        execute: async (input) => {
          const file = await getGitHubFile(String(input.path || ""), {
            memberId: ctx.memberId,
            repo: typeof input.repo === "string" ? input.repo : undefined,
            ref: typeof input.ref === "string" ? input.ref : undefined,
          });
          return { ok: true, file };
        },
      });
    }
    if (hasAnyPerm(githubPerms, ["github.issues", "github.pulls"])) {
      tools.push({
        name: "github_comment",
        description: "Post a comment on a GitHub issue or pull request.",
        parameters: {
          type: "object",
          properties: {
            number: { type: "number", description: "Issue or PR number." },
            body: { type: "string", description: "Markdown comment body." },
            repo: { type: "string" },
          },
          required: ["number", "body"],
        },
        execute: async (input) => {
          const res = await commentGitHubIssueOrPr({
            memberId: ctx.memberId,
            number: Number(input.number),
            body: String(input.body || ""),
            repo: typeof input.repo === "string" ? input.repo : undefined,
          });
          return { ok: true, ...res };
        },
      });
    }
    if (hasAnyPerm(githubPerms, ["github.branches", "github.repos"])) {
      tools.push({
        name: "github_create_branch",
        description: "Create a branch in a GitHub repository.",
        parameters: {
          type: "object",
          properties: {
            branch: { type: "string" },
            from: { type: "string" },
            repo: { type: "string" },
          },
          required: ["branch"],
        },
        execute: async (input) => {
          const res = await createGitHubBranch({
            memberId: ctx.memberId,
            branch: String(input.branch || ""),
            fromBranch: typeof input.from === "string" ? input.from : undefined,
            repo: typeof input.repo === "string" ? input.repo : undefined,
          });
          return { ok: true, ...res };
        },
      });
    }
  }

  // ---------------------------------------------------------------------------
  
  return tools;
}

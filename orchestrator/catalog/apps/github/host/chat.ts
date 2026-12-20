import {
  cloneWorkspaceRepo,
  commentGitHubIssueOrPr,
  createGitHubBranch,
  formatGitHubCodeSearch,
  formatGitHubCommits,
  formatGitHubIssues,
  formatGitHubPullRequests,
  getGitHubCommit,
  getGitHubFile,
  getGitHubPullRequest,
  listGitHubCommits,
  listGitHubIssues,
  listGitHubPullRequests,
  searchGitHubCode,
} from "./github.js";
import { resolveMemberGitHubRepo } from "./github-app.js";
import { appendMemberLog } from "../../../../bot/lib/member-logs.js";
import {
  ensureMemberWorkspace,
  memberWorkspaceDir,
} from "../../../../bot/lib/paths.js";
import {
  formatDelegationPrefix,
  logDelegation,
  memberAssignedApp,
  resolveCapabilityActor,
} from "../../../../bot/lib/member-chat-support.js";
import type { HostChatArgs, HostChatHistoryMessage, HostChatResult } from "../../../../bot/lib/app-plugin.js";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

function githubSkillTools(memberId: string): Set<string> | null {
  const app = memberAssignedApp(memberId, "github");
  if (!app) return null;
  const tools = app.assignment?.permissions?.tools || [];
  return new Set(tools);
}

function memberHasGitHubTool(memberId: string, tool: string): boolean {
  const tools = githubSkillTools(memberId);
  return Boolean(tools && tools.has(tool));
}

/** GitHub issue lists must name GitHub so other apps can own generic "issues" wording. */
export function wantsGitHubIssueList(message: string): boolean {
  const text = message.trim();
  if (!text) return false;
  return /\bgithub\s+issues?\b|\b(open|closed|recent|list|show)\s+github\s+issues?\b/i.test(text);
}

function extractInlineRepo(text: string): string | null {
  const m = text.match(/\brepo(?:sitory)?\s+([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\b/i);
  return m ? m[1] : null;
}

/** Find "owner/name" from the message, else the latest GitHub repo mentioned in the chat. */
function resolveRepoForClone(text: string, history: { content: string }[]): string | null {
  const explicit = text.match(/\b([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\b/);
  const urlIn = (s: string) => s.match(/github\.com[/:]([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?(?=[\s)`'"]|$)/);
  const fromText = urlIn(text);
  if (fromText) return fromText[1];
  if (explicit && !/^(https?|www)\./i.test(explicit[1])) {
    const m = explicit[0];
    if (/\.(md|ts|js|json|ya?ml)$/i.test(m)) return null;
    return m.replace(/[.]+$/, "");
  }
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const hit = urlIn(history[i].content) ?? history[i].content.match(/`([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)`/);
    if (hit) return hit[1];
  }
  return null;
}

export async function tryHostRepoClone(
  memberId: string,
  userMessage: string,
  history: { role: string; content: string }[],
): Promise<{ reply: string; agentId: string } | null> {
  const text = userMessage.trim();
  const wantsClone =
    /\b(clone|check\s+out)\b/i.test(text) ||
    (/\bpull\b(?!\s+request)/i.test(text) && /\b(repo|repository|locally|local|clone)\b/i.test(text));
  if (!wantsClone) return null;

  const actor = resolveCapabilityActor(memberId, (id) =>
    memberHasGitHubTool(id, "github.repos") || memberHasGitHubTool(id, "github.pull_requests"),
  );
  const prefix = actor ? formatDelegationPrefix(actor.actorId, actor.delegatedFrom) : "";
  const agentId = "host:repo_clone";
  if (!actor) {
    return {
      reply: "Repository access is not enabled for you or anyone on your Delegation roster, so I can't clone repos.",
      agentId,
    };
  }

  const repo = resolveRepoForClone(text, history);
  if (!repo) {
    return {
      reply: "Which repo should I clone? Send it as `owner/name` or a GitHub URL.",
      agentId,
    };
  }

  try {
    const result = await cloneWorkspaceRepo({ repo, memberId: actor.actorId });
    logDelegation(memberId, actor.actorId, actor.delegatedFrom, `${result.action} ${repo} locally`, {
      repo,
      path: result.path,
    });
    return {
      reply: `${prefix}${result.text}`,
      agentId,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      reply: `Could not clone \`${repo}\`: ${msg.split("\n")[0]}. If the repo is private, run \`gh auth login\` on this machine and try again.`,
      agentId,
    };
  }
}

export async function tryHostGitHubFetch(
  memberId: string,
  userMessage: string,
): Promise<{ reply: string; agentId: string } | null> {
  const text = userMessage.trim();
  const repo = extractInlineRepo(text);

  // 1) Comment on PR or issue: "comment on PR #12: looks good"
  const commentMatch = text.match(
    /\bcomment\s+on\s+(?:pr|pull\s+request|issue)\s*#?(\d+)\s*[:\-]\s*([\s\S]+)$/i,
  );
  if (commentMatch) {
    const actor = resolveCapabilityActor(memberId, (id) =>
      memberHasGitHubTool(id, "github.pull_requests") ||
      memberHasGitHubTool(id, "github.issues"),
    );
    if (!actor) {
      return {
        reply:
          "GitHub PR/issue commenting is not enabled for you or anyone on your Delegation roster. Connect the GitHub app (or allow delegation to Software Engineer).",
        agentId: "host:github_comment",
      };
    }
    try {
      const res = await commentGitHubIssueOrPr({
        repo,
        number: Number(commentMatch[1]),
        body: commentMatch[2].trim(),
        memberId: actor.actorId,
      });
      logDelegation(memberId, actor.actorId, actor.delegatedFrom, `Commented on GitHub #${res.number}`, {
          repo: res.repo,
          number: res.number,
        });
      const prefix = formatDelegationPrefix(actor.actorId, actor.delegatedFrom);
      return {
        reply: `${prefix}Posted comment on #${res.number} in ${res.repo}: ${res.url}`,
        agentId: "host:github_comment",
      };
    } catch (err) {
      return {
        reply: `Could not comment on GitHub #${commentMatch[1]}: ${err instanceof Error ? err.message : String(err)}`,
        agentId: "host:github_comment",
      };
    }
  }

  // 2) Create branch: "create branch fix/foo [from main]"
  const branchMatch = text.match(
    /\bcreate\s+(?:a\s+)?branch\s+`?([A-Za-z0-9._/-]+)`?(?:\s+from\s+`?([A-Za-z0-9._/-]+)`?)?/i,
  );
  if (branchMatch) {
    const actor = resolveCapabilityActor(memberId, (id) =>
      memberHasGitHubTool(id, "github.repos"),
    );
    if (!actor) {
      return {
        reply:
          "GitHub repository access is not enabled for you or anyone on your Delegation roster.",
        agentId: "host:github_create_branch",
      };
    }
    try {
      const res = await createGitHubBranch({
        repo,
        branch: branchMatch[1],
        fromBranch: branchMatch[2] || null,
        memberId: actor.actorId,
      });
      logDelegation(memberId, actor.actorId, actor.delegatedFrom, `Created GitHub branch ${res.branch}`, {
          repo: res.repo,
          branch: res.branch,
        });
      const prefix = formatDelegationPrefix(actor.actorId, actor.delegatedFrom);
      return {
        reply: `${prefix}Created branch \`${res.branch}\` from \`${res.from_branch}\` in ${res.repo}: ${res.url}`,
        agentId: "host:github_create_branch",
      };
    } catch (err) {
      return {
        reply: `Could not create branch: ${err instanceof Error ? err.message : String(err)}`,
        agentId: "host:github_create_branch",
      };
    }
  }

  // 3) Specific PR detail: "PR #12" or "pull request 12"
  const prNumMatch = text.match(/\b(?:pr|pull\s+request)\s*#?(\d+)\b/i);
  if (prNumMatch) {
    const actor = resolveCapabilityActor(memberId, (id) =>
      memberHasGitHubTool(id, "github.pull_requests"),
    );
    if (!actor) {
      return {
        reply:
          "GitHub pull request access is not enabled for you or anyone on your Delegation roster.",
        agentId: "host:github_pr",
      };
    }
    try {
      const pr = await getGitHubPullRequest(Number(prNumMatch[1]), { repo, memberId: actor.actorId });
      logDelegation(memberId, actor.actorId, actor.delegatedFrom, `Fetched GitHub PR #${pr.number}`, {
          number: pr.number,
        });
      const prefix = formatDelegationPrefix(actor.actorId, actor.delegatedFrom);
      const filesText = pr.files
        .slice(0, 15)
        .map((f) => `- \`${f.filename}\` (${f.status}, +${f.additions}/-${f.deletions})`)
        .join("\n");
      return {
        reply: [
          `${prefix}**PR #${pr.number}: ${pr.title}** (${pr.state}${pr.draft ? ", draft" : ""})`,
          `Branch: \`${pr.head}\` → \`${pr.base}\` · Author: @${pr.author} · +${pr.additions}/-${pr.deletions} across ${pr.changed_files} file(s)`,
          `Link: ${pr.url}`,
          pr.body ? `\n${pr.body.slice(0, 800)}` : "",
          filesText ? `\nChanged files:\n${filesText}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
        agentId: "host:github_pr",
      };
    } catch (err) {
      return {
        reply: `Could not fetch PR #${prNumMatch[1]}: ${err instanceof Error ? err.message : String(err)}`,
        agentId: "host:github_pr",
      };
    }
  }

  // 4) List pull requests
  if (/\b(open|closed|all|recent|latest|list|show)?\s*(prs|pull\s+requests)\b/i.test(text)) {
    const actor = resolveCapabilityActor(memberId, (id) =>
      memberHasGitHubTool(id, "github.pull_requests"),
    );
    if (!actor) {
      return {
        reply:
          "GitHub pull request access is not enabled for you or anyone on your Delegation roster.",
        agentId: "host:github_prs",
      };
    }
    const state = /\bclosed\b/i.test(text) ? "closed" : /\ball\b/i.test(text) ? "all" : "open";
    try {
      const res = await listGitHubPullRequests({ repo, state, limit: 15, memberId: actor.actorId });
      logDelegation(memberId, actor.actorId, actor.delegatedFrom, `Listed ${state} GitHub PRs`, {
          repo: res.repo,
          count: res.pull_requests.length,
        });
      const prefix = formatDelegationPrefix(actor.actorId, actor.delegatedFrom);
      return {
        reply: `${prefix}${formatGitHubPullRequests(res.repo, res.pull_requests, res.state)}`,
        agentId: "host:github_prs",
      };
    } catch (err) {
      return {
        reply: `Could not list pull requests: ${err instanceof Error ? err.message : String(err)}`,
        agentId: "host:github_prs",
      };
    }
  }

  // 5) List GitHub issues
  if (wantsGitHubIssueList(text)) {
    const actor = resolveCapabilityActor(memberId, (id) =>
      memberHasGitHubTool(id, "github.issues"),
    );
    if (!actor) {
      return {
        reply:
          "GitHub issues access is not enabled for you or anyone on your Delegation roster.",
        agentId: "host:github_issues",
      };
    }
    const state = /\bclosed\b/i.test(text) ? "closed" : /\ball\b/i.test(text) ? "all" : "open";
    try {
      const res = await listGitHubIssues({ repo, state, limit: 15, memberId: actor.actorId });
      logDelegation(memberId, actor.actorId, actor.delegatedFrom, `Listed ${state} GitHub issues`, {
          repo: res.repo,
          count: res.issues.length,
        });
      const prefix = formatDelegationPrefix(actor.actorId, actor.delegatedFrom);
      return {
        reply: `${prefix}${formatGitHubIssues(res.repo, res.issues, res.state)}`,
        agentId: "host:github_issues",
      };
    } catch (err) {
      return {
        reply: `Could not list GitHub issues: ${err instanceof Error ? err.message : String(err)}`,
        agentId: "host:github_issues",
      };
    }
  }

  // 6) Code search: "search codebase for foo" / "find foo in the codebase"
  const searchMatch =
    text.match(/\bsearch\s+(?:the\s+)?(?:codebase|code|repo|github)\s+for\s+["`']?([^"`'?\n]+)["`']?/i) ||
    text.match(/\bfind\s+["`']?([^"`'?\n]+?)["`']?\s+in\s+(?:the\s+)?(?:codebase|code|repo|github)\b/i);
  if (searchMatch) {
    const actor = resolveCapabilityActor(memberId, (id) =>
      memberHasGitHubTool(id, "github.files") || memberHasGitHubTool(id, "github.repos"),
    );
    if (!actor) {
      return {
        reply:
          "GitHub code search is not enabled for you or anyone on your Delegation roster.",
        agentId: "host:github_search",
      };
    }
    try {
      const res = await searchGitHubCode(searchMatch[1].trim(), { repo, limit: 10, memberId: actor.actorId });
      logDelegation(memberId, actor.actorId, actor.delegatedFrom, `Searched GitHub code for "${res.query}"`, {
          repo: res.repo,
          total: res.total_count,
        });
      const prefix = formatDelegationPrefix(actor.actorId, actor.delegatedFrom);
      return {
        reply: `${prefix}${formatGitHubCodeSearch(res.repo, res.query, res.items, res.total_count)}`,
        agentId: "host:github_search",
      };
    } catch (err) {
      return {
        reply: `Could not search GitHub code: ${err instanceof Error ? err.message : String(err)}`,
        agentId: "host:github_search",
      };
    }
  }

  // 7) Read file or directory: "read file src/index.ts" / "show README.md"
  const fileMatch = text.match(
    /\b(?:read|show|open|view|inspect|cat|list)\s+(?:the\s+)?(?:file|directory|folder|dir|contents?\s+of)\s+`?([A-Za-z0-9._/-]+)`?/i,
  );
  if (fileMatch) {
    const actor = resolveCapabilityActor(memberId, (id) =>
      memberHasGitHubTool(id, "github.files"),
    );
    if (!actor) {
      return {
        reply:
          "GitHub file access is not enabled for you or anyone on your Delegation roster.",
        agentId: "host:github_file",
      };
    }
    try {
      const res = await getGitHubFile(fileMatch[1], { repo, memberId: actor.actorId });
      logDelegation(memberId, actor.actorId, actor.delegatedFrom, `Read GitHub path ${res.path}`, {
          repo: res.repo,
          path: res.path,
        });
      const prefix = formatDelegationPrefix(actor.actorId, actor.delegatedFrom);
      if (res.type === "dir") {
        const listing = (res.entries ?? [])
          .map((e) => `- [${e.type}] \`${e.path}\``)
          .join("\n");
        return {
          reply: `${prefix}Directory \`${res.path}\` in ${res.repo}:\n${listing}`,
          agentId: "host:github_file",
        };
      }
      const body = (res.content ?? "").slice(0, 6000);
      return {
        reply: `${prefix}\`${res.path}\` in ${res.repo}${res.url ? ` (${res.url})` : ""}:\n\`\`\`\n${body}${res.truncated || (res.content ?? "").length > 6000 ? "\n…(truncated)" : ""}\n\`\`\``,
        agentId: "host:github_file",
      };
    } catch (err) {
      return {
        reply: `Could not read \`${fileMatch[1]}\`: ${err instanceof Error ? err.message : String(err)}`,
        agentId: "host:github_file",
      };
    }
  }

  // 8) Recent commits / latest codebase changes
  const wantsCommits =
    /\b(latest|recent|last)\s+(?:\d+\s+)?(changes?|commits?|updates?)\b/i.test(text) &&
    /\b(codebase|code|repo|repository|github|git|commits?)\b/i.test(text);
  const explicitCommits = /\b(list|show|get|what(?:'s| are| were))\b.*\bcommits?\b/i.test(text);
  if (wantsCommits || explicitCommits) {
    const actor = resolveCapabilityActor(memberId, (id) =>
      memberHasGitHubTool(id, "github.repos"),
    );
    if (!actor) {
      return {
        reply:
          "GitHub repository access is not enabled for you or anyone on your Delegation roster. Connect GitHub on Apps or allow delegation to Software Engineer.",
        agentId: "host:github_commits",
      };
    }
    try {
      const countMatch = text.match(/\b(?:last|latest|recent)\s+(\d+)\b/i);
      const limit = countMatch ? Math.max(1, Math.min(30, Number(countMatch[1]) || 10)) : 10;
      const res = await listGitHubCommits({ repo, limit, memberId: actor.actorId });
      let latestDetail = "";
      if (res.commits.length > 0) {
        try {
          const top = await getGitHubCommit(res.commits[0].sha, { repo: res.repo, memberId: actor.actorId });
          if (top.files.length) {
            const topFiles = top.files
              .slice(0, 10)
              .map((f) => `- \`${f.filename}\` (${f.status}, +${f.additions}/-${f.deletions})`)
              .join("\n");
            latestDetail = `\n\nLatest commit (\`${top.short_sha}\`) changed ${top.files.length} file(s):\n${topFiles}`;
          }
        } catch {
          // Non-fatal; still return the commit list.
        }
      }
      logDelegation(memberId, actor.actorId, actor.delegatedFrom, `Listed recent commits in ${res.repo}`, {
          repo: res.repo,
          count: res.commits.length,
        });
      const prefix = formatDelegationPrefix(actor.actorId, actor.delegatedFrom);
      return {
        reply: `${prefix}${formatGitHubCommits(res.repo, res.commits, res.branch)}${latestDetail}`,
        agentId: "host:github_commits",
      };
    } catch (err) {
      return {
        reply: `Could not fetch recent commits: ${err instanceof Error ? err.message : String(err)}`,
        agentId: "host:github_commits",
      };
    }
  }

  return null;
}


export async function tryHostChat(args: HostChatArgs): Promise<HostChatResult | null> {
  return (
    (await tryHostRepoClone(args.memberId, args.message, args.history)) ??
    (await tryHostGitHubFetch(args.memberId, args.message))
  );
}

export function memberContextLines(memberId: string): string[] {
  if (!memberHasGitHubTool(memberId, "github.repos")) return [];
  const repo = resolveMemberGitHubRepo(memberId);
  return [
    `- GitHub is connected${repo ? ` (default repo: ${repo})` : ""}. You can answer questions about recent commits, pull requests, issues, code search, and file contents.`,
  ];
}

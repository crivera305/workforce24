import type { WorkflowStep } from "../../../../bot/lib/types.js";
import type { StepRunContext, WorkflowExecuteHelpers, WorkflowStepTypeDef } from "../../../../bot/lib/app-plugin.js";
import {
  cloneWorkspaceRepo,
  commentGitHubIssueOrPr,
  commitWorkspaceRepo,
  createGitHubBranch,
  createGitHubPullRequest,
  createWorkspaceWorktree,
  formatGitHubCodeSearch,
  formatGitHubCommits,
  formatGitHubDependabotAlerts,
  formatGitHubIssues,
  formatGitHubPullRequests,
  getGitHubFile,
  getGitHubPullRequest,
  listGitHubCommits,
  listGitHubDependabotAlerts,
  listGitHubIssues,
  listGitHubPullRequests,
  pushWorkspaceRepo,
  searchGitHubCode,
} from "./github.js";

export const workflowSteps: WorkflowStepTypeDef[] = [
  {
    type: "github.list_commits",
    label: "GitHub: list commits",
    description: "Fetch recent commits from the configured (or specified) repository.",
    fields: [
      { key: "repo", label: "Repository (optional)", placeholder: "owner/repo (uses member default)" },
      { key: "member", label: "Member (optional)", placeholder: "uses the workflow member" },
      { key: "branch", label: "Branch (optional)", placeholder: "main" },
      { key: "limit", label: "Limit", placeholder: "10", defaultValue: "10" },
    ],
  },
  {
    type: "github.list_prs",
    label: "GitHub: list pull requests",
    description: "List open, closed, or all pull requests in a repository.",
    fields: [
      { key: "repo", label: "Repository (optional)", placeholder: "owner/repo (uses member default)" },
      {
        key: "state",
        label: "State",
        defaultValue: "open",
        options: [
          { value: "open", label: "Open" },
          { value: "closed", label: "Closed" },
          { value: "all", label: "All" },
        ],
      },
      { key: "limit", label: "Limit", placeholder: "15", defaultValue: "15" },
    ],
  },
  {
    type: "github.get_pr",
    label: "GitHub: get pull request",
    description: "Fetch full details for a single pull request by number (title, body, files changed).",
    fields: [
      {
        key: "number",
        label: "PR number",
        placeholder: "{{input.pr_number}} or 123",
        required: true,
      },
      { key: "repo", label: "Repository (optional)", placeholder: "owner/repo (uses member default)" },
      { key: "member", label: "Member (optional)", placeholder: "uses the workflow member" },
    ],
    outputs: [
      { key: "text", label: "PR summary" },
      { key: "number", label: "PR number" },
      { key: "title", label: "Title" },
      { key: "url", label: "PR URL" },
      { key: "head", label: "Head branch" },
      { key: "base", label: "Base branch" },
    ],
  },
  {
    type: "github.list_issues",
    label: "GitHub: list issues",
    description: "List open, closed, or all issues in a repository (pull requests excluded).",
    fields: [
      { key: "repo", label: "Repository (optional)", placeholder: "owner/repo (uses member default)" },
      {
        key: "state",
        label: "State",
        defaultValue: "open",
        options: [
          { value: "open", label: "Open" },
          { value: "closed", label: "Closed" },
          { value: "all", label: "All" },
        ],
      },
      { key: "limit", label: "Limit", placeholder: "15", defaultValue: "15" },
      { key: "member", label: "Member (optional)", placeholder: "uses the workflow member" },
    ],
    outputs: [
      { key: "text", label: "Issues list" },
      { key: "count", label: "Issue count" },
      { key: "issues", label: "Issues JSON" },
    ],
  },
  {
    type: "github.list_dependabot_alerts",
    label: "GitHub: list Dependabot alerts",
    description: "Fetch Dependabot vulnerability alerts from a GitHub repository.",
    fields: [
      { key: "repo", label: "Repository (optional)", placeholder: "owner/repo (uses member default)" },
      {
        key: "state",
        label: "State",
        defaultValue: "open",
        options: [
          { value: "open", label: "Open" },
          { value: "dismissed", label: "Dismissed" },
          { value: "fixed", label: "Fixed" },
          { value: "all", label: "All" },
        ],
      },
      {
        key: "severity",
        label: "Severity",
        options: [
          { value: "low", label: "Low" },
          { value: "medium", label: "Medium" },
          { value: "high", label: "High" },
          { value: "critical", label: "Critical" },
        ],
      },
      { key: "limit", label: "Limit", placeholder: "20", defaultValue: "20" },
    ],
    outputs: [
      { key: "text", label: "Alerts summary" },
      { key: "count", label: "Alert count" },
      { key: "alerts", label: "Alerts JSON" },
    ],
  },
  {
    type: "github.search_code",
    label: "GitHub: search code",
    description: "Search the repository for files matching a query (e.g. {{previous.subject}}).",
    fields: [
      { key: "query", label: "Query", placeholder: "{{previous.subject}}", required: true },
      { key: "repo", label: "Repository (optional)", placeholder: "owner/repo (uses member default)" },
      { key: "limit", label: "Limit", placeholder: "10" },
    ],
  },
  {
    type: "github.get_file",
    label: "GitHub: get file or directory",
    description: "Read a file's contents or list a directory from a repository.",
    fields: [
      { key: "path", label: "Path", placeholder: "README.md", required: true },
      { key: "ref", label: "Branch / ref (optional)", placeholder: "main" },
      { key: "repo", label: "Repository (optional)", placeholder: "owner/repo (uses member default)" },
    ],
  },
  {
    type: "github.create_branch",
    label: "GitHub: create branch",
    description: "Create a new Git branch from the default or specified base branch.",
    fields: [
      { key: "branch", label: "New branch name", placeholder: "fix/ticket-{{input.ticket_id}}", required: true },
      { key: "from_branch", label: "Base branch (optional)", placeholder: "main" },
      { key: "repo", label: "Repository (optional)", placeholder: "owner/repo (uses member default)" },
    ],
    outputs: [
      { key: "text", label: "Summary" },
      { key: "branch", label: "Branch" },
    ],
  },
  {
    type: "github.create_pr",
    label: "GitHub: create pull request",
    description: "Open a pull request from a head branch into a base branch.",
    fields: [
      { key: "title", label: "Title", placeholder: "Fix: {{previous.subject}}", required: true },
      { key: "head", label: "Head branch", placeholder: "fix/ticket-{{input.ticket_id}}", required: true },
      { key: "base", label: "Base branch (optional)", placeholder: "main" },
      { key: "body", label: "Description", placeholder: "{{previous.text}}" },
      { key: "repo", label: "Repository (optional)", placeholder: "owner/repo (uses member default)" },
    ],
    outputs: [
      { key: "text", label: "Summary" },
      { key: "url", label: "PR URL" },
      { key: "number", label: "PR number" },
      { key: "head", label: "Head branch" },
    ],
  },
  {
    type: "github.comment_pr",
    label: "GitHub: comment on PR / issue",
    description: "Post a comment on a pull request or issue by number.",
    fields: [
      { key: "number", label: "PR / Issue number", placeholder: "{{previous.number}}", required: true },
      { key: "body", label: "Comment", placeholder: "{{previous.text}}", required: true },
      { key: "repo", label: "Repository (optional)", placeholder: "owner/repo (uses member default)" },
    ],
    outputs: [
      { key: "text", label: "Summary" },
      { key: "url", label: "Comment URL" },
    ],
  },
  {
    type: "github.commit",
    label: "GitHub: commit",
    description:
      "Stage all changes and create a local git commit in the member’s workspace checkout (or a worktree path).",
    fields: [
      {
        key: "message",
        label: "Commit message",
        placeholder: "{{input.ticket_id}}: implement ticket changes",
        required: true,
      },
      { key: "repo", label: "Repository (optional)", placeholder: "owner/repo (uses member default)" },
      { key: "member", label: "Member (optional)", placeholder: "uses the workflow member" },
      {
        key: "path",
        label: "Checkout / worktree path (optional)",
        placeholder: "{{steps.4.output.path}}",
      },
    ],
  },
  {
    type: "github.push",
    label: "GitHub: push",
    description:
      "Push the current branch of the member’s workspace checkout (or worktree) to GitHub (creates the remote branch if needed).",
    fields: [
      { key: "repo", label: "Repository (optional)", placeholder: "owner/repo (uses member default)" },
      { key: "member", label: "Member (optional)", placeholder: "uses the workflow member" },
      {
        key: "path",
        label: "Checkout / worktree path (optional)",
        placeholder: "{{steps.4.output.path}}",
      },
    ],
  },
  {
    type: "github.clone",
    label: "GitHub: clone to workspace",
    description:
      "Clone a GitHub repository into the member workspace (or fast-forward pull if it already exists). Needed before commit, push, or worktree steps.",
    fields: [
      { key: "repo", label: "Repository (optional)", placeholder: "owner/repo (uses member default)" },
      { key: "member", label: "Member (optional)", placeholder: "uses the workflow member" },
      {
        key: "path",
        label: "Destination path (optional)",
        placeholder: "defaults to workspace/<repo-name>",
      },
    ],
  },
  {
    type: "github.worktree",
    label: "GitHub: worktree",
    description:
      "Create (or reuse) a git worktree for a ticket under the member workspace. Main checkout stays on master; ticket work happens in the worktree so concurrent tickets do not conflict.",
    fields: [
      {
        key: "ticket",
        label: "Ticket id",
        placeholder: "{{steps.1.output.id}}",
        required: true,
      },
      {
        key: "slug",
        label: "Branch slug (optional)",
        placeholder: "fix-or-feat-short-name",
        defaultValue: "work",
      },
      {
        key: "base",
        label: "Base ref (optional)",
        placeholder: "origin/master",
        defaultValue: "origin/master",
      },
      { key: "repo", label: "Repository (optional)", placeholder: "owner/repo (uses member default)" },
      { key: "member", label: "Member (optional)", placeholder: "uses the workflow member" },
    ],
  }
];

export async function executeAppWorkflowStep(
  step: WorkflowStep,
  ctx: StepRunContext,
  helpers: WorkflowExecuteHelpers,
): Promise<unknown | undefined> {
  switch (step.type) {
    case "github.list_commits": {
        const repo = helpers.configString(step, "repo", ctx) || undefined;
        const branch = helpers.configString(step, "branch", ctx) || undefined;
        const limit = Math.max(1, Math.min(50, Number(helpers.configString(step, "limit", ctx) || 10) || 10));
        const memberId = helpers.configString(step, "member", ctx) || ctx.defaultMemberId || undefined;
        const res = await listGitHubCommits({ repo, branch, limit, memberId });
        return {
          repo: res.repo,
          branch: res.branch,
          count: res.commits.length,
          commits: res.commits,
          text: formatGitHubCommits(res.repo, res.commits, res.branch),
        };
    }
    case "github.list_prs": {
        const repo = helpers.configString(step, "repo", ctx) || undefined;
        const stateRaw = helpers.configString(step, "state", ctx).toLowerCase();
        const state = stateRaw === "closed" || stateRaw === "all" ? stateRaw : "open";
        const limit = Math.max(1, Math.min(50, Number(helpers.configString(step, "limit", ctx) || 15) || 15));
        const memberId = helpers.configString(step, "member", ctx) || ctx.defaultMemberId || undefined;
        const res = await listGitHubPullRequests({ repo, state, limit, memberId });
        return {
          repo: res.repo,
          state: res.state,
          count: res.pull_requests.length,
          pull_requests: res.pull_requests,
          text: formatGitHubPullRequests(res.repo, res.pull_requests, res.state),
        };
    }
    case "github.get_pr": {
        const num = Number(helpers.configString(step, "number", ctx));
        if (!Number.isFinite(num) || num <= 0) {
          throw new Error("PR number is required (e.g. {{input.pr_number}} or 123).");
        }
        const repo = helpers.configString(step, "repo", ctx) || undefined;
        const memberId = helpers.configString(step, "member", ctx) || ctx.defaultMemberId || undefined;
        const pr = await getGitHubPullRequest(num, { repo, memberId });
        const fileLines = pr.files
          .slice(0, 30)
          .map((f) => `- ${f.status} \`${f.filename}\` (+${f.additions}/-${f.deletions})`)
          .join("\n");
        const text = [
          `PR #${pr.number}: ${pr.title}${pr.draft ? " [draft]" : ""}`,
          `${pr.head} → ${pr.base} · @${pr.author} · ${pr.state}`,
          `Files: ${pr.changed_files} (+${pr.additions}/-${pr.deletions}) · mergeable: ${pr.mergeable_state ?? "—"}`,
          pr.url,
          pr.body ? `\n${pr.body}` : "",
          fileLines ? `\nChanged files:\n${fileLines}` : "",
        ]
          .filter(Boolean)
          .join("\n");
        return {
          ...pr,
          id: pr.number,
          text,
        };
    }
    case "github.list_issues": {
        const repo = helpers.configString(step, "repo", ctx) || undefined;
        const stateRaw = helpers.configString(step, "state", ctx).toLowerCase();
        const state = stateRaw === "closed" || stateRaw === "all" ? stateRaw : "open";
        const limit = Math.max(1, Math.min(50, Number(helpers.configString(step, "limit", ctx) || 15) || 15));
        const memberId = helpers.configString(step, "member", ctx) || ctx.defaultMemberId || undefined;
        const res = await listGitHubIssues({ repo, state, limit, memberId });
        return {
          repo: res.repo,
          state: res.state,
          count: res.issues.length,
          issues: res.issues,
          text: formatGitHubIssues(res.repo, res.issues, res.state),
        };
    }
    case "github.list_dependabot_alerts": {
        const repo = helpers.configString(step, "repo", ctx) || undefined;
        const state = helpers.configString(step, "state", ctx) || "open";
        const severity = helpers.configString(step, "severity", ctx) || undefined;
        const limit = Math.max(1, Math.min(100, Number(helpers.configString(step, "limit", ctx) || 20) || 20));
        const memberId = helpers.configString(step, "member", ctx) || ctx.defaultMemberId || undefined;
        const res = await listGitHubDependabotAlerts({ repo, state, severity, limit, memberId });
        return {
          repo: res.repo,
          state,
          count: res.alerts.length,
          alerts: res.alerts,
          text: formatGitHubDependabotAlerts(res.repo, res.alerts, state),
        };
    }
    case "github.search_code": {
        const query = helpers.configString(step, "query", ctx);
        const repo = helpers.configString(step, "repo", ctx) || undefined;
        const limit = Math.max(1, Math.min(30, Number(helpers.configString(step, "limit", ctx) || 10) || 10));
        const memberId = helpers.configString(step, "member", ctx) || ctx.defaultMemberId || undefined;
        const res = await searchGitHubCode(query, { repo, limit, memberId });
        return {
          repo: res.repo,
          query: res.query,
          total_count: res.total_count,
          items: res.items,
          text: formatGitHubCodeSearch(res.repo, res.query, res.items, res.total_count),
        };
    }
    case "github.get_file": {
        const path = helpers.configString(step, "path", ctx);
        const ref = helpers.configString(step, "ref", ctx) || undefined;
        const repo = helpers.configString(step, "repo", ctx) || undefined;
        const memberId = helpers.configString(step, "member", ctx) || ctx.defaultMemberId || undefined;
        const res = await getGitHubFile(path, { repo, ref, memberId });
        return {
          ...res,
          text:
            res.type === "file"
              ? `${res.path}${res.url ? ` (${res.url})` : ""}:\n${res.content ?? ""}`
              : `Directory ${res.path} (${res.entries?.length ?? 0} entries):\n${(res.entries ?? [])
                  .map((e) => `- [${e.type}] ${e.path}`)
                  .join("\n")}`,
        };
    }
    case "github.create_branch": {
        const branch = helpers.configString(step, "branch", ctx);
        const fromBranch = helpers.configString(step, "from_branch", ctx) || undefined;
        const repo = helpers.configString(step, "repo", ctx) || undefined;
        const memberId = helpers.configString(step, "member", ctx) || ctx.defaultMemberId || undefined;
        const res = await createGitHubBranch({ repo, branch, fromBranch, memberId });
        return {
          ...res,
          text: `Created branch \`${res.branch}\` from \`${res.from_branch}\` in ${res.repo} · ${res.url}`,
        };
    }
    case "github.create_pr": {
        const title = helpers.configString(step, "title", ctx);
        const head = helpers.configString(step, "head", ctx);
        const base = helpers.configString(step, "base", ctx) || undefined;
        const body = helpers.configString(step, "body", ctx) || undefined;
        const repo = helpers.configString(step, "repo", ctx) || undefined;
        const memberId = helpers.configString(step, "member", ctx) || ctx.defaultMemberId || undefined;
        const pr = await createGitHubPullRequest({ repo, title, head, base, body, memberId });
        return {
          ...pr,
          text: `Opened PR #${pr.number}: ${pr.title} (${pr.head} → ${pr.base}) · ${pr.url}`,
        };
    }
    case "github.comment_pr": {
        const num = Number(helpers.configString(step, "number", ctx));
        const body = helpers.configString(step, "body", ctx);
        const repo = helpers.configString(step, "repo", ctx) || undefined;
        const memberId = helpers.configString(step, "member", ctx) || ctx.defaultMemberId || undefined;
        const res = await commentGitHubIssueOrPr({ repo, number: num, body, memberId });
        return {
          ...res,
          text: `Commented on #${res.number} in ${res.repo} · ${res.url}`,
        };
    }
    case "github.commit": {
        const message = helpers.configString(step, "message", ctx);
        const repo = helpers.configString(step, "repo", ctx) || undefined;
        const memberId = helpers.configString(step, "member", ctx) || ctx.defaultMemberId || undefined;
        const path = helpers.configString(step, "path", ctx) || undefined;
        if (!message) throw new Error("Commit message is required.");
        helpers.log(`Committing in ${path || "workspace checkout"}${repo ? ` (${repo})` : ""}…`);
        return await commitWorkspaceRepo({ repo, message, memberId, path });
    }
    case "github.push": {
        const repo = helpers.configString(step, "repo", ctx) || undefined;
        const memberId = helpers.configString(step, "member", ctx) || ctx.defaultMemberId || undefined;
        const path = helpers.configString(step, "path", ctx) || undefined;
        helpers.log(`Pushing ${path || "workspace checkout"}${repo ? ` (${repo})` : ""}…`);
        return await pushWorkspaceRepo({ repo, memberId, path });
    }
    case "github.clone": {
        const repo = helpers.configString(step, "repo", ctx) || undefined;
        const memberId = helpers.configString(step, "member", ctx) || ctx.defaultMemberId || undefined;
        const path = helpers.configString(step, "path", ctx) || undefined;
        helpers.log(`Cloning ${repo || "member default repo"} into workspace…`);
        return await cloneWorkspaceRepo({ repo, memberId, path });
    }
    case "github.worktree": {
        const ticket = helpers.configString(step, "ticket", ctx);
        const slug = helpers.configString(step, "slug", ctx) || undefined;
        const base = helpers.configString(step, "base", ctx) || undefined;
        const repo = helpers.configString(step, "repo", ctx) || undefined;
        const memberId = helpers.configString(step, "member", ctx) || ctx.defaultMemberId || undefined;
        if (!ticket) throw new Error("Ticket id is required.");
        helpers.log(`Creating worktree for ticket ${ticket}${slug ? ` (${slug})` : ""}…`);
        return await createWorkspaceWorktree({
          ticket,
          slug,
          base,
          repo,
          memberId,
        });
    }
    default:
      return undefined;
  }
}

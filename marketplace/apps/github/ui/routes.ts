import {
  readMemberGitHubPublicSettings,
  resolveMemberGitHubRepo,
  resolveMemberGitHubToken,
  saveMemberGitHubSettings,
} from "../host/github-app.js";
import {
  getGitHubAccountOverview,
  getGitHubCommit,
  getGitHubPullRequest,
  getGitHubRepositoryInfo,
  inspectMemberWorkspaceGitRepos,
  listGitHubBranches,
  listGitHubCommits,
  listGitHubDependabotAlerts,
  listGitHubIssues,
  listGitHubPullRequests,
  listGitHubWorkflowRuns,
  searchGitHubCode,
} from "../host/github.js";
import { getMemberDetail, listMembers, listWorkflows } from "../../../../bot/lib/team.js";
import { resolveSecret } from "../../../../bot/lib/team-settings.js";
import { validateGitHubToken } from "../host/credentials.js";
import { readBody, sendJson } from "../../../../ui/http.js";
import type { IntegrationRoutePlugin } from "../../../../ui/routes/integrations/registry.js";

const githubPlugin: IntegrationRoutePlugin = {
  id: "github",

  async handleTeamRoute({ req, res, url, pathname }) {
    if (req.method === "POST" && pathname === "/api/team-settings/secrets/github/validate") {
      const body = (await readBody(req)) as { GITHUB_TOKEN?: string; GITHUB_REPO?: string };
      const result = await validateGitHubToken(body.GITHUB_TOKEN, body.GITHUB_REPO);
      sendJson(res, result.ok ? 200 : 400, result);
      return true;
    }

    const memberValidateMatch = pathname.match(
      /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/apps\/github\/validate$/,
    );
    if (req.method === "POST" && memberValidateMatch) {
      const memberId = memberValidateMatch[1];
      getMemberDetail(memberId);
      const body = (await readBody(req)) as { token?: string; repo?: string };
      const result = await validateGitHubToken(body.token, body.repo, {
        token: resolveMemberGitHubToken(memberId),
        repo: resolveMemberGitHubRepo(memberId),
      });
      sendJson(res, result.ok ? 200 : 400, result);
      return true;
    }

    const memberMatch = pathname.match(
      /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/apps\/github$/,
    );
    if (req.method === "GET" && memberMatch) {
      const memberId = memberMatch[1];
      getMemberDetail(memberId);
      sendJson(res, 200, readMemberGitHubPublicSettings(memberId));
      return true;
    }
    if (req.method === "PUT" && memberMatch) {
      const memberId = memberMatch[1];
      getMemberDetail(memberId);
      const body = (await readBody(req)) as { token?: string; repo?: string };
      const saved = saveMemberGitHubSettings(memberId, body);
      sendJson(res, 200, saved);
      return true;
    }

    if (req.method === "GET" && pathname === "/api/github/overview") {
      try {
        const allMembers = listMembers();
        const memberRows = await Promise.all(
          allMembers.map(async (m) => {
            const detail = getMemberDetail(m.id);
            const assignedApp = (detail.apps || []).find((a) => a.id === "github") || null;
            const assigned = Boolean(assignedApp);
            const checkouts = await inspectMemberWorkspaceGitRepos(m.id);
            if (!assigned && checkouts.length === 0) return null;
            const publicSettings = readMemberGitHubPublicSettings(m.id);
            const resolvedToken = Boolean(resolveMemberGitHubToken(m.id));
            const resolvedRepo = resolveMemberGitHubRepo(m.id);
            return {
              id: m.id,
              name: m.name,
              provider: m.provider,
              model: m.model,
              assigned,
              configured: resolvedToken,
              token_configured: publicSettings.tokenConfigured,
              repo: resolvedRepo,
              permissions: assignedApp
                ? {
                    tools: assignedApp.assignment?.permissions?.tools ?? [],
                    procedures: assignedApp.assignment?.permissions?.procedures ?? [],
                  }
                : { tools: [], procedures: [] },
              checkouts,
            };
          }),
        );

        const githubMembers = memberRows.filter(
          (m): m is NonNullable<typeof m> => Boolean(m),
        );

        const requestedMemberId = (url.searchParams.get("memberId") || "").trim();
        const requestedRepo = (url.searchParams.get("repo") || "").trim();

        const validRequestedMember = requestedMemberId
          ? githubMembers.find((m) => m.id === requestedMemberId)
          : null;

        const defaultMember =
          validRequestedMember ||
          githubMembers.find((m) => m.assigned && m.configured && m.repo) ||
          githubMembers.find((m) => m.configured && m.repo) ||
          githubMembers.find((m) => m.configured) ||
          githubMembers.find((m) => m.assigned) ||
          null;

        const selectedMemberId = defaultMember?.id ?? null;
        const selectedRepo =
          requestedRepo ||
          (selectedMemberId ? resolveMemberGitHubRepo(selectedMemberId) : "") ||
          (resolveSecret("GITHUB_REPO") ?? "").trim() ||
          null;

        const hasToken = Boolean(resolveMemberGitHubToken(selectedMemberId ?? undefined));

        let account = null;
        let account_error: string | null = null;
        let repository = null;
        let repo_error: string | null = null;
        let branch_error: string | null = null;
        let branches: Array<{ name: string; sha: string; short_sha: string; protected: boolean }> =
          [];

        if (hasToken) {
          const [acctRes, repoRes, branchRes] = await Promise.all([
            getGitHubAccountOverview({ memberId: selectedMemberId ?? undefined }).catch((err) => ({
              __error: err instanceof Error ? err.message : String(err),
            })),
            selectedRepo
              ? getGitHubRepositoryInfo({
                  repo: selectedRepo,
                  memberId: selectedMemberId ?? undefined,
                }).catch((err) => ({
                  __error: err instanceof Error ? err.message : String(err),
                }))
              : Promise.resolve(null),
            selectedRepo
              ? listGitHubBranches({
                  repo: selectedRepo,
                  limit: 50,
                  memberId: selectedMemberId ?? undefined,
                }).catch((err) => ({
                  repo: selectedRepo,
                  branches: [],
                  __error: err instanceof Error ? err.message : String(err),
                }))
              : Promise.resolve({ repo: "", branches: [] }),
          ]);

          if (acctRes && "__error" in acctRes) account_error = acctRes.__error;
          else account = acctRes;

          if (repoRes && "__error" in repoRes) repo_error = repoRes.__error;
          else repository = repoRes;

          if ("__error" in branchRes) {
            branch_error = branchRes.__error;
            console.warn(
              `[github] branch list failed for ${selectedRepo}: ${branchRes.__error}`,
            );
          }
          branches = branchRes.branches || [];
        }

        const githubWorkflows = listWorkflows()
          .filter((w) => (w.steps || []).some((s) => String(s.type || "").startsWith("github.")))
          .map((w) => ({
            id: w.id,
            name: w.name,
            description: w.description || "",
            members: w.members || [],
            github_steps: (w.steps || [])
              .map((s) => String(s.type || ""))
              .filter((t) => t.startsWith("github.")),
          }));

        sendJson(res, 200, {
          members: githubMembers,
          selected: {
            member_id: selectedMemberId,
            repo: selectedRepo,
          },
          team_defaults: {
            token_configured: Boolean((resolveSecret("GITHUB_TOKEN") ?? "").trim()),
            repo: (resolveSecret("GITHUB_REPO") ?? "").trim(),
          },
          has_token: hasToken,
          account,
          account_error,
          repository,
          repo_error,
          branch_error,
          branches,
          github_workflows: githubWorkflows,
        });
      } catch (err) {
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    if (req.method === "GET" && pathname === "/api/github/pulls") {
      try {
        const memberId = (url.searchParams.get("memberId") || "").trim() || undefined;
        const repo = (url.searchParams.get("repo") || "").trim() || undefined;
        const rawState = (url.searchParams.get("state") || "all").trim().toLowerCase();
        const state = rawState === "open" || rawState === "closed" ? rawState : "all";
        const limitParam = Number(url.searchParams.get("limit") || "30");
        const limit = Number.isFinite(limitParam) ? limitParam : 30;
        const result = await listGitHubPullRequests({ repo, state, limit, memberId });
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 200, {
          repo: (url.searchParams.get("repo") || "").trim(),
          state: (url.searchParams.get("state") || "all").trim(),
          pull_requests: [],
          warning: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    const pullDetailMatch = pathname.match(/^\/api\/github\/pulls\/(\d+)$/);
    if (req.method === "GET" && pullDetailMatch) {
      try {
        const number = Number(pullDetailMatch[1]);
        const memberId = (url.searchParams.get("memberId") || "").trim() || undefined;
        const repo = (url.searchParams.get("repo") || "").trim() || undefined;
        const pull_request = await getGitHubPullRequest(number, { repo, memberId });
        sendJson(res, 200, { pull_request });
      } catch (err) {
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    if (req.method === "GET" && pathname === "/api/github/commits") {
      try {
        const memberId = (url.searchParams.get("memberId") || "").trim() || undefined;
        const repo = (url.searchParams.get("repo") || "").trim() || undefined;
        const branch = (url.searchParams.get("branch") || "").trim() || undefined;
        const limitParam = Number(url.searchParams.get("limit") || "30");
        const limit = Number.isFinite(limitParam) ? limitParam : 30;
        const result = await listGitHubCommits({ repo, branch, limit, memberId });
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 200, {
          repo: (url.searchParams.get("repo") || "").trim(),
          branch: (url.searchParams.get("branch") || "").trim() || null,
          commits: [],
          warning: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    const commitDetailMatch = pathname.match(/^\/api\/github\/commits\/([0-9a-fA-F]{7,40})$/);
    if (req.method === "GET" && commitDetailMatch) {
      try {
        const sha = commitDetailMatch[1];
        const memberId = (url.searchParams.get("memberId") || "").trim() || undefined;
        const repo = (url.searchParams.get("repo") || "").trim() || undefined;
        const commit = await getGitHubCommit(sha, { repo, memberId });
        sendJson(res, 200, { commit });
      } catch (err) {
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    if (req.method === "GET" && pathname === "/api/github/issues") {
      try {
        const memberId = (url.searchParams.get("memberId") || "").trim() || undefined;
        const repo = (url.searchParams.get("repo") || "").trim() || undefined;
        const rawState = (url.searchParams.get("state") || "open").trim().toLowerCase();
        const state = rawState === "closed" || rawState === "all" ? rawState : "open";
        const limitParam = Number(url.searchParams.get("limit") || "30");
        const limit = Number.isFinite(limitParam) ? limitParam : 30;
        const result = await listGitHubIssues({ repo, state, limit, memberId });
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 200, {
          repo: (url.searchParams.get("repo") || "").trim(),
          state: (url.searchParams.get("state") || "open").trim(),
          issues: [],
          warning: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    if (req.method === "GET" && pathname === "/api/github/actions") {
      try {
        const memberId = (url.searchParams.get("memberId") || "").trim() || undefined;
        const repo = (url.searchParams.get("repo") || "").trim() || undefined;
        const limitParam = Number(url.searchParams.get("limit") || "25");
        const limit = Number.isFinite(limitParam) ? limitParam : 25;
        const result = await listGitHubWorkflowRuns({ repo, limit, memberId });
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 200, {
          repo: (url.searchParams.get("repo") || "").trim(),
          runs: [],
          warning: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    if (req.method === "GET" && pathname === "/api/github/alerts") {
      try {
        const memberId = (url.searchParams.get("memberId") || "").trim() || undefined;
        const repo = (url.searchParams.get("repo") || "").trim() || undefined;
        const state = (url.searchParams.get("state") || "open").trim() || "open";
        const limitParam = Number(url.searchParams.get("limit") || "30");
        const limit = Number.isFinite(limitParam) ? limitParam : 30;
        const result = await listGitHubDependabotAlerts({ repo, state, limit, memberId });
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 200, {
          repo: (url.searchParams.get("repo") || "").trim(),
          alerts: [],
          warning: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    if (req.method === "GET" && pathname === "/api/github/search") {
      try {
        const memberId = (url.searchParams.get("memberId") || "").trim() || undefined;
        const repo = (url.searchParams.get("repo") || "").trim() || undefined;
        const q = (url.searchParams.get("q") || "").trim();
        const limitParam = Number(url.searchParams.get("limit") || "20");
        const limit = Number.isFinite(limitParam) ? limitParam : 20;
        if (!q) {
          sendJson(res, 200, { repo: repo || "", query: "", total_count: 0, items: [] });
          return true;
        }
        const result = await searchGitHubCode(q, { repo, limit, memberId });
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 200, {
          repo: (url.searchParams.get("repo") || "").trim(),
          query: (url.searchParams.get("q") || "").trim(),
          total_count: 0,
          items: [],
          warning: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    return false;
  },
};

export default githubPlugin;

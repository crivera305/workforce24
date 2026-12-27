import { escapeHtml, formatShortDate as twFormatDate } from "../../core/format.js";

let ctx = null;
let mountEl = null;
let isMounted = false;

const workspaceGitHubState = {
  teamId: null,
  tab: "pulls", // "pulls" | "commits" | "issues" | "actions" | "members"
  loading: false,
  loaded: false,
  lastUpdatedAt: null,
  error: "",
  members: [],
  selectedMemberId: "",
  selectedRepo: "",
  repoOverride: "",
  hasToken: false,
  teamDefaults: { token_configured: false, repo: "" },
  account: null,
  accountError: "",
  repository: null,
  repoError: "",
  branches: [],
  githubWorkflows: [],
  pulls: [],
  pullsWarning: "",
  pullDetails: {},
  pullDetailLoading: {},
  pullDetailError: {},
  selectedPullNumber: null,
  pullFilters: { search: "", state: "all", draftOnly: false },
  commits: [],
  commitsWarning: "",
  commitBranch: "",
  commitDetails: {},
  commitDetailLoading: {},
  commitDetailError: {},
  selectedCommitSha: null,
  commitFilters: { search: "" },
  issues: [],
  issuesWarning: "",
  issuesStateLoaded: "all",
  selectedIssueNumber: null,
  issueFilters: { search: "", state: "open" },
  runs: [],
  runsWarning: "",
  selectedRunId: null,
  runFilters: { search: "", status: "" },
  alerts: [],
  alertsWarning: "",
  searchDrawer: {
    open: false,
    query: "",
    loading: false,
    totalCount: 0,
    items: [],
    warning: "",
  },
};

function resetWorkspaceGitHubState(teamId) {
  workspaceGitHubState.teamId = teamId;
  workspaceGitHubState.tab = "pulls";
  workspaceGitHubState.loading = false;
  workspaceGitHubState.loaded = false;
  workspaceGitHubState.lastUpdatedAt = null;
  workspaceGitHubState.error = "";
  workspaceGitHubState.members = [];
  workspaceGitHubState.selectedMemberId = "";
  workspaceGitHubState.selectedRepo = "";
  workspaceGitHubState.repoOverride = "";
  workspaceGitHubState.hasToken = false;
  workspaceGitHubState.teamDefaults = { token_configured: false, repo: "" };
  workspaceGitHubState.account = null;
  workspaceGitHubState.accountError = "";
  workspaceGitHubState.repository = null;
  workspaceGitHubState.repoError = "";
  workspaceGitHubState.branches = [];
  workspaceGitHubState.githubWorkflows = [];
  workspaceGitHubState.pulls = [];
  workspaceGitHubState.pullsWarning = "";
  workspaceGitHubState.pullDetails = {};
  workspaceGitHubState.pullDetailLoading = {};
  workspaceGitHubState.pullDetailError = {};
  workspaceGitHubState.selectedPullNumber = null;
  workspaceGitHubState.pullFilters = { search: "", state: "all", draftOnly: false };
  workspaceGitHubState.commits = [];
  workspaceGitHubState.commitsWarning = "";
  workspaceGitHubState.commitBranch = "";
  workspaceGitHubState.commitDetails = {};
  workspaceGitHubState.commitDetailLoading = {};
  workspaceGitHubState.commitDetailError = {};
  workspaceGitHubState.selectedCommitSha = null;
  workspaceGitHubState.commitFilters = { search: "" };
  workspaceGitHubState.issues = [];
  workspaceGitHubState.issuesWarning = "";
  workspaceGitHubState.selectedIssueNumber = null;
  workspaceGitHubState.issueFilters = { search: "", state: "open" };
  workspaceGitHubState.runs = [];
  workspaceGitHubState.runsWarning = "";
  workspaceGitHubState.selectedRunId = null;
  workspaceGitHubState.runFilters = { search: "", status: "" };
  workspaceGitHubState.alerts = [];
  workspaceGitHubState.alertsWarning = "";
  workspaceGitHubState.searchDrawer = {
    open: false,
    query: "",
    loading: false,
    totalCount: 0,
    items: [],
    warning: "",
  };
}

function ghContextQuery(extra = {}) {
  const params = new URLSearchParams();
  if (workspaceGitHubState.selectedMemberId) {
    params.set("memberId", workspaceGitHubState.selectedMemberId);
  }
  const repo = workspaceGitHubState.repoOverride || workspaceGitHubState.selectedRepo;
  if (repo) params.set("repo", repo);
  for (const [k, v] of Object.entries(extra)) {
    if (v !== undefined && v !== null && String(v) !== "") {
      params.set(k, String(v));
    }
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

function ghDetailKey(id) {
  return `${workspaceGitHubState.selectedMemberId || "_"}:${workspaceGitHubState.selectedRepo || "_"}:${id}`;
}

function ghPrTone(pr) {
  if (pr?.merged) return "running";
  const state = String(pr?.state || "").toLowerCase();
  if (state === "open") return pr?.draft ? "pending" : "running";
  return "pending";
}

function ghPrStatusLabel(pr) {
  if (pr?.merged) return "merged";
  if (pr?.draft && String(pr?.state || "").toLowerCase() === "open") return "draft";
  return String(pr?.state || "open").toLowerCase();
}

function ghRunTone(run) {
  const status = String(run?.status || "").toLowerCase();
  const conclusion = String(run?.conclusion || "").toLowerCase();
  if (status !== "completed") return "pending";
  if (conclusion === "success") return "running";
  if (conclusion === "failure" || conclusion === "timed_out" || conclusion === "action_required") {
    return "failed";
  }
  return "pending";
}

function ghRunStatusLabel(run) {
  const status = String(run?.status || "").toLowerCase();
  if (status !== "completed") return status.replace(/_/g, " ") || "in progress";
  return String(run?.conclusion || "completed").replace(/_/g, " ");
}

function ghAlertSeverityTone(sev) {
  const s = String(sev || "").toLowerCase();
  if (s === "critical" || s === "high") return "failed";
  if (s === "medium" || s === "moderate") return "pending";
  return "running";
}

function workspaceGitHubFilteredPulls() {
  const f = workspaceGitHubState.pullFilters;
  const q = String(f.search || "").trim().toLowerCase();
  return (workspaceGitHubState.pulls || []).filter((pr) => {
    if (f.state === "open" && String(pr.state || "").toLowerCase() !== "open") return false;
    if (f.state === "closed" && String(pr.state || "").toLowerCase() === "open") return false;
    if (f.draftOnly && !pr.draft) return false;
    if (q) {
      const hay = `#${pr.number} ${pr.title || ""} ${pr.author || ""} ${pr.head || ""} ${pr.base || ""} ${(pr.labels || []).join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function workspaceGitHubFilteredCommits() {
  const q = String(workspaceGitHubState.commitFilters.search || "").trim().toLowerCase();
  if (!q) return workspaceGitHubState.commits || [];
  return (workspaceGitHubState.commits || []).filter((c) => {
    const hay = `${c.sha || ""} ${c.short_sha || ""} ${c.message || ""} ${c.author || ""}`.toLowerCase();
    return hay.includes(q);
  });
}

function workspaceGitHubFilteredIssues() {
  const f = workspaceGitHubState.issueFilters;
  const q = String(f.search || "").trim().toLowerCase();
  return (workspaceGitHubState.issues || []).filter((issue) => {
    if (f.state === "open" && String(issue.state || "").toLowerCase() !== "open") return false;
    if (f.state === "closed" && String(issue.state || "").toLowerCase() !== "closed") return false;
    if (q) {
      const hay = `#${issue.number} ${issue.title || ""} ${issue.author || ""} ${(issue.labels || []).join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function workspaceGitHubFilteredRuns() {
  const f = workspaceGitHubState.runFilters;
  const q = String(f.search || "").trim().toLowerCase();
  return (workspaceGitHubState.runs || []).filter((r) => {
    const tone = ghRunTone(r);
    if (f.status === "success" && tone !== "running") return false;
    if (f.status === "failed" && tone !== "failed") return false;
    if (f.status === "running" && String(r.status || "").toLowerCase() === "completed") return false;
    if (q) {
      const hay = `${r.name || ""} ${r.display_title || ""} ${r.head_branch || ""} ${r.short_sha || ""} ${r.actor || ""} ${r.event || ""} ${r.conclusion || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderWorkspaceGitHubSearchDrawerHtml() {
  const d = workspaceGitHubState.searchDrawer;
  if (!d.open) return "";
  const repo = workspaceGitHubState.selectedRepo;
  const resultsHtml = d.loading
    ? `<p class="meta" style="margin: 0.6rem 0 0;">Searching code in <span class="mono">${escapeHtml(repo || "repository")}</span>…</p>`
    : d.warning
      ? `<div class="member-el-call-alert" role="alert" style="margin-top: 0.65rem;"><strong>Search failed</strong><div>${escapeHtml(d.warning)}</div></div>`
      : d.items.length
        ? `<div class="ws-gh-search-results">
            <p class="meta" style="margin: 0.55rem 0 0.4rem; font-size: 0.78rem;">${d.totalCount} match${d.totalCount === 1 ? "" : "es"} in <span class="mono">${escapeHtml(repo || "")}</span> (showing ${d.items.length})</p>
            <div class="ws-gh-files-list">
              ${d.items
                .map(
                  (hit) => `
                    <a class="ws-gh-file-row ws-gh-search-hit" href="${escapeHtml(hit.url)}" target="_blank" rel="noopener noreferrer">
                      <span class="mono" style="font-size: 0.8rem; word-break: break-all;">${escapeHtml(hit.path)}</span>
                      <span class="meta mono" style="font-size: 0.72rem; flex: 0 0 auto;">${escapeHtml((hit.sha || "").slice(0, 7))} ↗</span>
                    </a>
                  `,
                )
                .join("")}
            </div>
          </div>`
        : d.query
          ? `<p class="meta" style="margin: 0.6rem 0 0;">No code matches found for "${escapeHtml(d.query)}".</p>`
          : "";

  return `
    <form class="ws-el-dialer" id="ws-gh-search-form">
      <div class="ws-el-dialer-head">
        <div>
          <strong>Search repository code</strong>
          <p class="meta" style="margin: 0.15rem 0 0; font-size: 0.8rem;">Run a GitHub code search scoped to <span class="mono">${escapeHtml(repo || "the selected repo")}</span>.</p>
        </div>
        <button type="button" class="ghost small" id="ws-gh-search-close">Close</button>
      </div>
      <div style="display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center;">
        <input id="ws-gh-code-query" type="search" value="${escapeHtml(d.query)}" placeholder="Search symbol, function, path, or error message…" style="flex: 1 1 260px;" autocomplete="off" ${!repo || !workspaceGitHubState.hasToken ? "disabled" : ""} />
        <button type="submit" class="primary small"${d.loading || !repo || !workspaceGitHubState.hasToken ? " disabled" : ""}>${d.loading ? "Searching…" : "Search code"}</button>
      </div>
      ${resultsHtml}
    </form>
  `;
}

function renderWorkspaceGitHubPullsTabHtml() {
  const st = workspaceGitHubState;
  const all = st.pulls || [];
  const filtered = workspaceGitHubFilteredPulls();
  if (filtered.length && !filtered.some((p) => p.number === st.selectedPullNumber)) {
    st.selectedPullNumber = filtered[0].number;
  } else if (!filtered.length) {
    st.selectedPullNumber = null;
  }

  const openCount = all.filter((p) => String(p.state || "").toLowerCase() === "open").length;
  const closedCount = all.length - openCount;
  const draftCount = all.filter((p) => p.draft).length;
  const f = st.pullFilters;
  const hasFilters = Boolean(f.search || f.state !== "all" || f.draftOnly);

  const selected = filtered.find((p) => p.number === st.selectedPullNumber) || null;
  const detailKey = selected ? ghDetailKey(selected.number) : "";
  const detail = selected ? st.pullDetails[detailKey] || null : null;
  const detailLoading = selected ? Boolean(st.pullDetailLoading[detailKey]) : false;
  const detailError = selected ? st.pullDetailError[detailKey] || "" : "";

  if (selected && !detail && !detailLoading && !detailError) {
    setTimeout(() => loadWorkspaceGitHubPullDetail(selected.number), 0);
  }

  const queueHtml = !filtered.length
    ? `<div class="ws-el-pane-state"><p class="empty">${
        st.pullsWarning
          ? escapeHtml(st.pullsWarning)
          : all.length
            ? "No pull requests match the active filters."
            : st.selectedRepo
              ? `No pull requests found in ${escapeHtml(st.selectedRepo)}.`
              : "Select a configured member and repository to view pull requests."
      }</p></div>`
    : filtered
        .map((pr) => {
          const tone = ghPrTone(pr);
          const statusLbl = ghPrStatusLabel(pr);
          const isSelected = pr.number === st.selectedPullNumber;
          return `
            <button type="button" class="ws-el-queue-item is-${tone}${isSelected ? " is-selected" : ""}" data-ws-gh-select-pr="${pr.number}" aria-current="${isSelected ? "true" : "false"}">
              <div class="ws-el-queue-top">
                <span class="ws-el-queue-title"><span class="mono" style="color: var(--muted);">#${pr.number}</span> ${escapeHtml(pr.title)}</span>
                <span class="badge ${tone}">${escapeHtml(statusLbl)}</span>
              </div>
              <div class="ws-el-queue-pills">
                <span class="pill mono">${escapeHtml(pr.head || "?")} → ${escapeHtml(pr.base || "?")}</span>
                ${(pr.labels || [])
                  .slice(0, 3)
                  .map((l) => `<span class="pill">${escapeHtml(l)}</span>`)
                  .join("")}
              </div>
              <div class="ws-el-queue-meta">
                <span>@${escapeHtml(pr.author || "unknown")}</span>
                <span>${escapeHtml(twFormatDate(pr.updated_at))}</span>
              </div>
            </button>
          `;
        })
        .join("");

  const inspectorHtml = !selected
    ? `<div class="ws-el-inspector-empty"><p class="meta">Select a pull request to inspect its branch diff, changed files, mergeability, and description.</p></div>`
    : (() => {
        const tone = ghPrTone(selected);
        const statusLbl = ghPrStatusLabel(selected);
        const files = detail?.files || [];
        return `
          <div class="ws-el-inspector-head">
            <div class="ws-el-inspector-title-block">
              <div class="ws-el-inspector-badges">
                <span class="badge ${tone}">${escapeHtml(statusLbl)}</span>
                <span class="pill mono">#${selected.number}</span>
                <span class="pill mono">${escapeHtml(selected.head)} → ${escapeHtml(selected.base)}</span>
                ${detail?.mergeable_state ? `<span class="pill">merge: ${escapeHtml(detail.mergeable_state)}</span>` : ""}
              </div>
              <h3 class="ws-el-inspector-title">${escapeHtml(selected.title)}</h3>
            </div>
            <div class="ws-el-inspector-actions">
              <button type="button" class="ghost small" data-ws-gh-copy="${escapeHtml(`#${selected.number}`)}">Copy #</button>
              <a class="ghost small button-link" href="${escapeHtml(selected.url)}" target="_blank" rel="noopener noreferrer">Open on GitHub ↗</a>
            </div>
          </div>

          <div class="ws-el-details-box" style="border-top: 0; padding-top: 0;">
            <div class="ws-el-facts-grid">
              <div class="ws-el-fact"><span class="meta">Author</span><span>@${escapeHtml(selected.author || "unknown")}</span></div>
              <div class="ws-el-fact"><span class="meta">Updated</span><span>${escapeHtml(twFormatDate(selected.updated_at))}</span></div>
              ${
                detail
                  ? `<div class="ws-el-fact"><span class="meta">Diff stats</span><span class="mono"><span class="ws-gh-add">+${detail.additions}</span> <span class="ws-gh-del">-${detail.deletions}</span> · ${detail.changed_files} file${detail.changed_files === 1 ? "" : "s"}</span></div>`
                  : ""
              }
              ${
                selected.merged_at
                  ? `<div class="ws-el-fact"><span class="meta">Merged</span><span>${escapeHtml(twFormatDate(selected.merged_at))}</span></div>`
                  : ""
              }
            </div>
          </div>

          ${
            detailLoading
              ? `<p class="meta">Loading pull request details &amp; changed files…</p>`
              : detailError
                ? `<div class="member-el-call-alert" role="alert"><strong>Could not load PR details</strong><div>${escapeHtml(detailError)}</div></div>`
                : detail
                  ? `
                    ${
                      detail.body?.trim()
                        ? `<div class="ws-el-analysis-box">
                            <div class="member-el-detail-label">Description</div>
                            <pre class="ws-tw-alert-pre" style="max-height: 200px; margin-top: 0; font-family: inherit; white-space: pre-wrap;">${escapeHtml(detail.body)}</pre>
                          </div>`
                        : ""
                    }
                    <div class="ws-el-details-box">
                      <div class="member-el-detail-label">Changed Files (${files.length}${detail.changed_files > files.length ? ` of ${detail.changed_files}` : ""})</div>
                      ${
                        files.length
                          ? `<div class="ws-gh-files-list">
                              ${files
                                .map(
                                  (file) => `
                                    <div class="ws-gh-file-row">
                                      <span class="mono" style="font-size: 0.79rem; word-break: break-all;">${escapeHtml(file.filename)}</span>
                                      <span class="ws-gh-file-stats">
                                        <span class="pill">${escapeHtml(file.status)}</span>
                                        <span class="mono ws-gh-add">+${file.additions}</span>
                                        <span class="mono ws-gh-del">-${file.deletions}</span>
                                      </span>
                                    </div>
                                  `,
                                )
                                .join("")}
                            </div>`
                          : `<p class="meta">No changed files reported.</p>`
                      }
                    </div>
                  `
                  : ""
          }
        `;
      })();

  return `
    ${st.pullsWarning ? `<div class="member-el-call-alert" role="alert" style="margin-bottom: 0.75rem;"><strong>Pull requests notice</strong><div>${escapeHtml(st.pullsWarning)}</div></div>` : ""}
    <div class="ws-el-quick-bar" role="group" aria-label="Filter pull requests">
      <button type="button" class="ws-el-chip${f.state === "all" && !f.draftOnly ? " is-active" : ""}" data-ws-gh-pr-state="all">All (${all.length})</button>
      <button type="button" class="ws-el-chip${f.state === "open" && !f.draftOnly ? " is-active" : ""}" data-ws-gh-pr-state="open">Open (${openCount})</button>
      <button type="button" class="ws-el-chip${f.state === "closed" && !f.draftOnly ? " is-active" : ""}" data-ws-gh-pr-state="closed">Closed / Merged (${closedCount})</button>
      ${draftCount ? `<span class="ws-el-chip-sep" aria-hidden="true"></span><button type="button" class="ws-el-chip${f.draftOnly ? " is-active" : ""}" data-ws-gh-pr-draft>Drafts (${draftCount})</button>` : ""}
    </div>
    <div class="ws-el-toolbar" style="grid-template-columns: minmax(220px, 1fr) auto;">
      <input id="ws-gh-pr-search" type="search" value="${escapeHtml(f.search)}" placeholder="Search PR #, title, branch, author, label…" aria-label="Search pull requests" />
      <button type="button" class="ghost small" id="ws-gh-pr-clear"${hasFilters ? "" : " disabled"}>Clear</button>
    </div>
    <p class="meta" style="margin: 0 0 0.5rem; font-size: 0.78rem;">Showing ${filtered.length}${filtered.length !== all.length ? ` of ${all.length}` : ""} pull request${filtered.length === 1 ? "" : "s"}</p>
    <div class="ws-el-split">
      <div class="ws-el-queue">${queueHtml}</div>
      <div class="ws-el-inspector">${inspectorHtml}</div>
    </div>
  `;
}

function renderWorkspaceGitHubCommitsTabHtml() {
  const st = workspaceGitHubState;
  const all = st.commits || [];
  const filtered = workspaceGitHubFilteredCommits();
  if (filtered.length && !filtered.some((c) => c.sha === st.selectedCommitSha)) {
    st.selectedCommitSha = filtered[0].sha;
  } else if (!filtered.length) {
    st.selectedCommitSha = null;
  }

  const selected = filtered.find((c) => c.sha === st.selectedCommitSha) || null;
  const detailKey = selected ? ghDetailKey(selected.sha) : "";
  const detail = selected ? st.commitDetails[detailKey] || null : null;
  const detailLoading = selected ? Boolean(st.commitDetailLoading[detailKey]) : false;
  const detailError = selected ? st.commitDetailError[detailKey] || "" : "";

  if (selected && !detail && !detailLoading && !detailError) {
    setTimeout(() => loadWorkspaceGitHubCommitDetail(selected.sha), 0);
  }

  const defaultBranch = st.repository?.default_branch || "";
  const branchOptions = (st.branches || [])
    .map(
      (b) =>
        `<option value="${escapeHtml(b.name)}"${st.commitBranch === b.name ? " selected" : ""}>${escapeHtml(b.name)}${b.protected ? " (protected)" : ""}</option>`,
    )
    .join("");

  const queueHtml = !filtered.length
    ? `<div class="ws-el-pane-state"><p class="empty">${
        st.commitsWarning
          ? escapeHtml(st.commitsWarning)
          : all.length
            ? "No commits match your search."
            : "No commits loaded."
      }</p></div>`
    : filtered
        .map((c) => {
          const isSelected = c.sha === st.selectedCommitSha;
          return `
            <button type="button" class="ws-el-queue-item is-running${isSelected ? " is-selected" : ""}" data-ws-gh-select-commit="${escapeHtml(c.sha)}" aria-current="${isSelected ? "true" : "false"}">
              <div class="ws-el-queue-top">
                <span class="ws-el-queue-title">${escapeHtml(c.message || "(no message)")}</span>
                <span class="pill mono">${escapeHtml(c.short_sha)}</span>
              </div>
              <div class="ws-el-queue-meta">
                <span>@${escapeHtml(c.author || "unknown")}</span>
                <span>${escapeHtml(twFormatDate(c.date))}</span>
              </div>
            </button>
          `;
        })
        .join("");

  const inspectorHtml = !selected
    ? `<div class="ws-el-inspector-empty"><p class="meta">Select a commit to inspect its full message and changed files.</p></div>`
    : (() => {
        const files = detail?.files || [];
        const totalAdd = files.reduce((s, f) => s + (f.additions || 0), 0);
        const totalDel = files.reduce((s, f) => s + (f.deletions || 0), 0);
        return `
          <div class="ws-el-inspector-head">
            <div class="ws-el-inspector-title-block">
              <div class="ws-el-inspector-badges">
                <span class="pill mono">${escapeHtml(selected.short_sha)}</span>
                ${st.commitBranch || defaultBranch ? `<span class="pill mono">${escapeHtml(st.commitBranch || defaultBranch)}</span>` : ""}
              </div>
              <h3 class="ws-el-inspector-title">${escapeHtml(selected.message || "(no message)")}</h3>
            </div>
            <div class="ws-el-inspector-actions">
              <button type="button" class="ghost small" data-ws-gh-copy="${escapeHtml(selected.sha)}">Copy SHA</button>
              <a class="ghost small button-link" href="${escapeHtml(selected.url)}" target="_blank" rel="noopener noreferrer">Open on GitHub ↗</a>
            </div>
          </div>

          <div class="ws-el-details-box" style="border-top: 0; padding-top: 0;">
            <div class="ws-el-facts-grid">
              <div class="ws-el-fact"><span class="meta">Commit SHA</span><span class="mono" style="word-break: break-all;">${escapeHtml(selected.sha)}</span></div>
              <div class="ws-el-fact"><span class="meta">Author</span><span>@${escapeHtml(selected.author || "unknown")}</span></div>
              <div class="ws-el-fact"><span class="meta">Date</span><span>${escapeHtml(twFormatDate(selected.date))}</span></div>
              ${
                detail
                  ? `<div class="ws-el-fact"><span class="meta">Changes</span><span class="mono"><span class="ws-gh-add">+${totalAdd}</span> <span class="ws-gh-del">-${totalDel}</span> · ${files.length} file${files.length === 1 ? "" : "s"}</span></div>`
                  : ""
              }
            </div>
          </div>

          ${
            detailLoading
              ? `<p class="meta">Loading commit diff files…</p>`
              : detailError
                ? `<div class="member-el-call-alert" role="alert"><strong>Could not load commit details</strong><div>${escapeHtml(detailError)}</div></div>`
                : detail
                  ? `
                    ${
                      detail.message && detail.message.includes("\n")
                        ? `<div class="ws-el-analysis-box">
                            <div class="member-el-detail-label">Full Commit Message</div>
                            <pre class="ws-tw-alert-pre" style="max-height: 180px; margin-top: 0;">${escapeHtml(detail.message)}</pre>
                          </div>`
                        : ""
                    }
                    <div class="ws-el-details-box">
                      <div class="member-el-detail-label">Changed Files (${files.length})</div>
                      ${
                        files.length
                          ? `<div class="ws-gh-files-list">
                              ${files
                                .map(
                                  (file) => `
                                    <div class="ws-gh-file-row">
                                      <span class="mono" style="font-size: 0.79rem; word-break: break-all;">${escapeHtml(file.filename)}</span>
                                      <span class="ws-gh-file-stats">
                                        <span class="pill">${escapeHtml(file.status)}</span>
                                        <span class="mono ws-gh-add">+${file.additions}</span>
                                        <span class="mono ws-gh-del">-${file.deletions}</span>
                                      </span>
                                    </div>
                                  `,
                                )
                                .join("")}
                            </div>`
                          : `<p class="meta">No file changes reported.</p>`
                      }
                    </div>
                  `
                  : ""
          }
        `;
      })();

  const hasFilters = Boolean(st.commitFilters.search || st.commitBranch);
  return `
    ${st.commitsWarning ? `<div class="member-el-call-alert" role="alert" style="margin-bottom: 0.75rem;"><strong>Commits notice</strong><div>${escapeHtml(st.commitsWarning)}</div></div>` : ""}
    <div class="ws-el-toolbar" style="margin-top: 0.85rem;">
      <input id="ws-gh-commit-search" type="search" value="${escapeHtml(st.commitFilters.search)}" placeholder="Search commit SHA, message, author…" aria-label="Search commits" />
      <select id="ws-gh-commit-branch" aria-label="Branch">
        <option value="">Default branch${defaultBranch ? ` (${escapeHtml(defaultBranch)})` : ""}</option>
        ${branchOptions}
      </select>
      <button type="button" class="ghost small" id="ws-gh-commit-clear"${hasFilters ? "" : " disabled"}>Clear</button>
    </div>
    <p class="meta" style="margin: 0.45rem 0 0.55rem; font-size: 0.78rem;">Showing ${filtered.length}${filtered.length !== all.length ? ` of ${all.length}` : ""} commit${filtered.length === 1 ? "" : "s"}${st.commitBranch ? ` on ${escapeHtml(st.commitBranch)}` : ""}</p>
    <div class="ws-el-split">
      <div class="ws-el-queue">${queueHtml}</div>
      <div class="ws-el-inspector">${inspectorHtml}</div>
    </div>
  `;
}

function renderWorkspaceGitHubIssuesTabHtml() {
  const st = workspaceGitHubState;
  const all = st.issues || [];
  const filtered = workspaceGitHubFilteredIssues();
  if (filtered.length && !filtered.some((i) => i.number === st.selectedIssueNumber)) {
    st.selectedIssueNumber = filtered[0].number;
  } else if (!filtered.length) {
    st.selectedIssueNumber = null;
  }

  const openCount = all.filter((i) => String(i.state || "").toLowerCase() === "open").length;
  const closedCount = all.length - openCount;
  const f = st.issueFilters;
  const hasFilters = Boolean(f.search || f.state !== "open");
  const selected = filtered.find((i) => i.number === st.selectedIssueNumber) || null;

  const queueHtml = !filtered.length
    ? `<div class="ws-el-pane-state"><p class="empty">${
        st.issuesWarning
          ? escapeHtml(st.issuesWarning)
          : all.length
            ? "No issues match the active filters."
            : "No issues found in this repository."
      }</p></div>`
    : filtered
        .map((issue) => {
          const isOpen = String(issue.state || "").toLowerCase() === "open";
          const isSelected = issue.number === st.selectedIssueNumber;
          return `
            <button type="button" class="ws-el-queue-item is-${isOpen ? "running" : "pending"}${isSelected ? " is-selected" : ""}" data-ws-gh-select-issue="${issue.number}" aria-current="${isSelected ? "true" : "false"}">
              <div class="ws-el-queue-top">
                <span class="ws-el-queue-title"><span class="mono" style="color: var(--muted);">#${issue.number}</span> ${escapeHtml(issue.title)}</span>
                <span class="badge ${isOpen ? "running" : "pending"}">${escapeHtml(issue.state)}</span>
              </div>
              ${
                issue.labels?.length
                  ? `<div class="ws-el-queue-pills">${issue.labels.slice(0, 4).map((l) => `<span class="pill">${escapeHtml(l)}</span>`).join("")}</div>`
                  : ""
              }
              <div class="ws-el-queue-meta">
                <span>@${escapeHtml(issue.author || "unknown")}</span>
                <span>${escapeHtml(twFormatDate(issue.updated_at))}</span>
              </div>
            </button>
          `;
        })
        .join("");

  const inspectorHtml = !selected
    ? `<div class="ws-el-inspector-empty"><p class="meta">Select an issue to inspect labels, author, and jump directly to GitHub.</p></div>`
    : `
      <div class="ws-el-inspector-head">
        <div class="ws-el-inspector-title-block">
          <div class="ws-el-inspector-badges">
            <span class="badge ${String(selected.state || "").toLowerCase() === "open" ? "running" : "pending"}">${escapeHtml(selected.state)}</span>
            <span class="pill mono">#${selected.number}</span>
            ${(selected.labels || []).map((l) => `<span class="pill">${escapeHtml(l)}</span>`).join("")}
          </div>
          <h3 class="ws-el-inspector-title">${escapeHtml(selected.title)}</h3>
        </div>
        <div class="ws-el-inspector-actions">
          <button type="button" class="ghost small" data-ws-gh-copy="${escapeHtml(`#${selected.number}`)}">Copy #</button>
          <a class="ghost small button-link" href="${escapeHtml(selected.url)}" target="_blank" rel="noopener noreferrer">Open on GitHub ↗</a>
        </div>
      </div>
      <div class="ws-el-details-box" style="border-top: 0; padding-top: 0;">
        <div class="ws-el-facts-grid">
          <div class="ws-el-fact"><span class="meta">Issue</span><span class="mono">#${selected.number}</span></div>
          <div class="ws-el-fact"><span class="meta">Author</span><span>@${escapeHtml(selected.author || "unknown")}</span></div>
          <div class="ws-el-fact"><span class="meta">Updated</span><span>${escapeHtml(twFormatDate(selected.updated_at))}</span></div>
          <div class="ws-el-fact"><span class="meta">Labels</span><span>${selected.labels?.length ? escapeHtml(selected.labels.join(", ")) : "None"}</span></div>
        </div>
      </div>
    `;

  return `
    ${st.issuesWarning ? `<div class="member-el-call-alert" role="alert" style="margin-bottom: 0.75rem;"><strong>Issues notice</strong><div>${escapeHtml(st.issuesWarning)}</div></div>` : ""}
    <div class="ws-el-quick-bar" role="group" aria-label="Filter issues">
      <button type="button" class="ws-el-chip${f.state === "open" ? " is-active" : ""}" data-ws-gh-issue-state="open">Open (${openCount})</button>
      <button type="button" class="ws-el-chip${f.state === "closed" ? " is-active" : ""}" data-ws-gh-issue-state="closed">Closed (${closedCount})</button>
      <button type="button" class="ws-el-chip${f.state === "all" ? " is-active" : ""}" data-ws-gh-issue-state="all">All (${all.length})</button>
    </div>
    <div class="ws-el-toolbar" style="grid-template-columns: minmax(220px, 1fr) auto;">
      <input id="ws-gh-issue-search" type="search" value="${escapeHtml(f.search)}" placeholder="Search issue #, title, author, label…" aria-label="Search issues" />
      <button type="button" class="ghost small" id="ws-gh-issue-clear"${hasFilters ? "" : " disabled"}>Clear</button>
    </div>
    <p class="meta" style="margin: 0 0 0.5rem; font-size: 0.78rem;">Showing ${filtered.length}${filtered.length !== all.length ? ` of ${all.length}` : ""} issue${filtered.length === 1 ? "" : "s"}</p>
    <div class="ws-el-split">
      <div class="ws-el-queue">${queueHtml}</div>
      <div class="ws-el-inspector">${inspectorHtml}</div>
    </div>
  `;
}

function renderWorkspaceGitHubActionsTabHtml() {
  const st = workspaceGitHubState;
  const allRuns = st.runs || [];
  const filteredRuns = workspaceGitHubFilteredRuns();
  const okCount = allRuns.filter((r) => ghRunTone(r) === "running").length;
  const failCount = allRuns.filter((r) => ghRunTone(r) === "failed").length;
  const inProgCount = allRuns.filter((r) => String(r.status || "").toLowerCase() !== "completed").length;
  const f = st.runFilters;
  const hasFilters = Boolean(f.search || f.status);

  const runsHtml = !filteredRuns.length
    ? `<p class="empty">${st.runsWarning ? escapeHtml(st.runsWarning) : allRuns.length ? "No workflow runs match the active filters." : "No recent GitHub Actions workflow runs found."}</p>`
    : `<div class="ws-gh-files-list">
        ${filteredRuns
          .map((r) => {
            const tone = ghRunTone(r);
            return `
              <div class="ws-gh-run-row">
                <div style="min-width: 0; flex: 1 1 auto;">
                  <div style="display: flex; align-items: center; gap: 0.45rem; flex-wrap: wrap;">
                    <span class="badge ${tone}">${escapeHtml(ghRunStatusLabel(r))}</span>
                    <strong style="font-size: 0.86rem;">${escapeHtml(r.display_title || r.name)}</strong>
                    <span class="meta" style="font-size: 0.76rem;">#${r.run_number} · ${escapeHtml(r.name)}</span>
                  </div>
                  <div class="meta" style="font-size: 0.76rem; margin-top: 0.25rem; display: flex; gap: 0.5rem; flex-wrap: wrap;">
                    ${r.head_branch ? `<span class="mono">${escapeHtml(r.head_branch)}</span>` : ""}
                    ${r.short_sha ? `<span class="mono">${escapeHtml(r.short_sha)}</span>` : ""}
                    ${r.event ? `<span>${escapeHtml(r.event)}</span>` : ""}
                    <span>@${escapeHtml(r.actor || "unknown")}</span>
                    <span>${escapeHtml(twFormatDate(r.updated_at || r.created_at))}</span>
                  </div>
                </div>
                <a class="ghost small button-link" href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">View run ↗</a>
              </div>
            `;
          })
          .join("")}
      </div>`;

  const alerts = st.alerts || [];
  const alertsHtml = st.alertsWarning
    ? `<p class="meta" style="margin: 0.35rem 0 0;">${escapeHtml(st.alertsWarning)}</p>`
    : !alerts.length
      ? `<p class="meta" style="margin: 0.35rem 0 0;">No open Dependabot security alerts.</p>`
      : `<div class="ws-gh-files-list" style="margin-top: 0.5rem;">
          ${alerts
            .map(
              (a) => `
                <div class="ws-gh-run-row">
                  <div style="min-width: 0; flex: 1 1 auto;">
                    <div style="display: flex; align-items: center; gap: 0.45rem; flex-wrap: wrap;">
                      <span class="badge ${ghAlertSeverityTone(a.severity)}">${escapeHtml(String(a.severity || "unknown").toUpperCase())}</span>
                      <strong style="font-size: 0.85rem;">${escapeHtml(a.package_name)}${a.ecosystem ? ` (${escapeHtml(a.ecosystem)})` : ""}</strong>
                      ${a.cve_id || a.ghsa_id ? `<span class="pill mono">${escapeHtml(a.cve_id || a.ghsa_id)}</span>` : ""}
                    </div>
                    <div class="meta" style="font-size: 0.78rem; margin-top: 0.2rem;">${escapeHtml(a.summary)}</div>
                    ${a.manifest_path ? `<div class="meta mono" style="font-size: 0.73rem; margin-top: 0.15rem;">${escapeHtml(a.manifest_path)}</div>` : ""}
                  </div>
                  <a class="ghost small button-link" href="${escapeHtml(a.url)}" target="_blank" rel="noopener noreferrer">Alert ↗</a>
                </div>
              `,
            )
            .join("")}
        </div>`;

  return `
    <div style="margin-top: 0.85rem;">
      <div class="ws-el-quick-bar" role="group" aria-label="Filter workflow runs" style="margin-top: 0;">
        <button type="button" class="ws-el-chip${!f.status ? " is-active" : ""}" data-ws-gh-run-status="">All runs (${allRuns.length})</button>
        <button type="button" class="ws-el-chip${f.status === "success" ? " is-active" : ""}" data-ws-gh-run-status="success">Passing (${okCount})</button>
        <button type="button" class="ws-el-chip is-danger${f.status === "failed" ? " is-active" : ""}" data-ws-gh-run-status="failed">Failed (${failCount})</button>
        ${inProgCount ? `<button type="button" class="ws-el-chip${f.status === "running" ? " is-active" : ""}" data-ws-gh-run-status="running">In progress (${inProgCount})</button>` : ""}
      </div>
      <div class="ws-el-toolbar" style="grid-template-columns: minmax(220px, 1fr) auto;">
        <input id="ws-gh-run-search" type="search" value="${escapeHtml(f.search)}" placeholder="Search workflow name, branch, SHA, actor…" aria-label="Search GitHub Actions runs" />
        <button type="button" class="ghost small" id="ws-gh-run-clear"${hasFilters ? "" : " disabled"}>Clear</button>
      </div>
      <div style="margin-top: 0.6rem;">${runsHtml}</div>
    </div>

    <div class="ws-tw-account-card" style="margin-top: 1rem;">
      <div class="ws-el-agent-head" style="margin-bottom: 0.35rem;">
        <div>
          <strong>Dependabot Security Alerts (${alerts.length})</strong>
          <div class="meta" style="font-size: 0.76rem;">Open vulnerability advisories reported for <span class="mono">${escapeHtml(st.selectedRepo || "this repository")}</span>.</div>
        </div>
        ${
          st.selectedRepo
            ? `<a class="ghost small button-link" href="https://github.com/${escapeHtml(st.selectedRepo)}/security/dependabot" target="_blank" rel="noopener noreferrer">Security tab ↗</a>`
            : ""
        }
      </div>
      ${alertsHtml}
    </div>
  `;
}

function renderWorkspaceGitHubMembersTabHtml() {
  const st = workspaceGitHubState;
  const members = st.members || [];
  const acct = st.account;
  const repo = st.repository;
  const workflows = st.githubWorkflows || [];

  const membersHtml = !members.length
    ? `<div class="ws-apps-empty"><p class="empty" style="margin-bottom: 0.5rem;">No members have the GitHub app connected yet.</p><p class="meta">Assign GitHub to a member under <strong>Members → Apps → GitHub</strong> to configure their token and repository.</p></div>`
    : `<div class="ws-el-agents-grid">
        ${members
          .map((m) => {
            const isSelected = m.id === st.selectedMemberId;
            const checkouts = m.checkouts || [];
            const perms = m.permissions?.tools || [];
            return `
              <div class="ws-el-agent-card${isSelected ? " is-selected-card" : ""}">
                <div class="ws-el-agent-head">
                  <div style="min-width: 0;">
                    <div style="display: flex; align-items: center; gap: 0.45rem; flex-wrap: wrap;">
                      <strong>${escapeHtml(m.name || m.id)}</strong>
                      <span class="badge ${m.configured ? "running" : "pending"}">${m.configured ? "Token configured" : "Missing token"}</span>
                      ${isSelected ? `<span class="pill ws-el-agent-pill">Inspecting</span>` : ""}
                    </div>
                    <div class="meta" style="font-size: 0.76rem; margin-top: 0.15rem;">${escapeHtml(m.provider || "—")}${m.model ? ` · ${escapeHtml(m.model)}` : ""}</div>
                  </div>
                  <div style="display: flex; gap: 0.35rem; flex-wrap: wrap;">
                    ${
                      !isSelected && m.configured
                        ? `<button type="button" class="primary small" data-ws-gh-switch-member="${escapeHtml(m.id)}">Inspect</button>`
                        : ""
                    }
                    <button type="button" class="ghost small" data-ws-gh-open-workspace="${escapeHtml(m.id)}">Workspace →</button>
                    <button type="button" class="ghost small" data-ws-el-config-member="${escapeHtml(m.id)}">Settings</button>
                  </div>
                </div>
                <div class="ws-el-agent-rows">
                  <div class="ws-el-agent-row">
                    <span class="meta">Default repository</span>
                    <span class="mono" style="font-size: 0.8rem;">${m.repo ? `<a href="https://github.com/${escapeHtml(m.repo)}" target="_blank" rel="noopener noreferrer">${escapeHtml(m.repo)} ↗</a>` : "Not set"}</span>
                  </div>
                  <div class="ws-el-agent-row">
                    <span class="meta">Allowed tools</span>
                    <span style="display: inline-flex; gap: 0.25rem; flex-wrap: wrap; justify-content: flex-end;">
                      ${perms.length ? perms.map((t) => `<span class="pill mono" style="font-size: 0.7rem;">${escapeHtml(t)}</span>`).join("") : `<span class="meta">Default</span>`}
                    </span>
                  </div>
                  <div class="ws-el-agent-row" style="flex-direction: column; align-items: stretch; gap: 0.35rem;">
                    <span class="meta">Local workspace checkouts (${checkouts.length})</span>
                    ${
                      checkouts.length
                        ? checkouts
                            .map((co) => {
                              const extraWorktrees = (co.worktrees || []).filter((w) => !w.is_main);
                              return `
                                <div class="ws-gh-checkout-box">
                                  <div style="display: flex; align-items: center; justify-content: space-between; gap: 0.4rem; flex-wrap: wrap;">
                                    <span class="mono" style="font-weight: 600; font-size: 0.78rem;">${escapeHtml(co.name)}</span>
                                    <span style="display: inline-flex; gap: 0.3rem; flex-wrap: wrap;">
                                      <span class="pill mono" style="font-size: 0.7rem;">${escapeHtml(co.branch)}</span>
                                      <span class="badge ${co.dirty_count > 0 ? "pending" : "running"}">${co.dirty_count > 0 ? `${co.dirty_count} dirty` : "clean"}</span>
                                      ${co.ahead > 0 ? `<span class="pill mono" style="font-size: 0.7rem;">↑${co.ahead}</span>` : ""}
                                      ${co.behind > 0 ? `<span class="pill mono" style="font-size: 0.7rem;">↓${co.behind}</span>` : ""}
                                    </span>
                                  </div>
                                  <div class="meta" style="font-size: 0.74rem; margin-top: 0.2rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
                                    <span class="mono">${escapeHtml(co.short_sha)}</span> ${escapeHtml(co.head_subject || "")}
                                  </div>
                                  ${
                                    extraWorktrees.length
                                      ? `<div class="meta" style="font-size: 0.72rem; margin-top: 0.25rem;">Worktrees: ${extraWorktrees.map((w) => `<span class="mono">${escapeHtml(w.branch || w.name)}</span>`).join(", ")}</div>`
                                      : ""
                                  }
                                </div>
                              `;
                            })
                            .join("")
                        : `<span class="meta" style="font-size: 0.76rem;">No local git repositories cloned yet.</span>`
                    }
                  </div>
                </div>
              </div>
            `;
          })
          .join("")}
      </div>`;

  const rateLimit = acct?.rate_limit;
  const rateText =
    rateLimit?.remaining != null && rateLimit?.limit != null
      ? `${rateLimit.remaining.toLocaleString()} / ${rateLimit.limit.toLocaleString()}${rateLimit.reset_at ? ` · resets ${twFormatDate(rateLimit.reset_at)}` : ""}`
      : "—";

  const accountRepoHtml = `
    <div class="ws-tw-account-card">
      <div class="ws-el-agent-head" style="margin-bottom: 0.65rem;">
        <div>
          <strong>Connection &amp; Repository Details</strong>
          <div class="meta" style="font-size: 0.76rem; margin-top: 0.1rem;">${escapeHtml(repo?.full_name || st.selectedRepo || "No repository selected")}</div>
        </div>
        <div style="display: flex; gap: 0.4rem; flex-wrap: wrap;">
          ${repo?.html_url ? `<a class="ghost small button-link" href="${escapeHtml(repo.html_url)}" target="_blank" rel="noopener noreferrer">Open Repo ↗</a>` : ""}
          ${acct?.html_url ? `<a class="ghost small button-link" href="${escapeHtml(acct.html_url)}" target="_blank" rel="noopener noreferrer">@${escapeHtml(acct.login)} ↗</a>` : ""}
        </div>
      </div>
      <div class="ws-el-facts-grid">
        <div class="ws-el-fact"><span class="meta">Authenticated account</span><span>${acct ? `@${escapeHtml(acct.login)}${acct.name ? ` (${escapeHtml(acct.name)})` : ""}` : st.accountError ? escapeHtml(st.accountError) : "Not authenticated"}</span></div>
        <div class="ws-el-fact"><span class="meta">API rate limit</span><span class="mono">${escapeHtml(rateText)}</span></div>
        <div class="ws-el-fact"><span class="meta">Token scopes</span><span class="mono" style="font-size: 0.76rem;">${acct?.scopes?.length ? escapeHtml(acct.scopes.join(", ")) : "Fine-grained / none listed"}</span></div>
        <div class="ws-el-fact"><span class="meta">Visibility &amp; branch</span><span>${repo ? `<span class="pill">${escapeHtml(repo.visibility)}</span> <span class="pill mono">${escapeHtml(repo.default_branch)}</span>` : "—"}</span></div>
        ${repo?.language ? `<div class="ws-el-fact"><span class="meta">Primary language</span><span>${escapeHtml(repo.language)}</span></div>` : ""}
        ${repo ? `<div class="ws-el-fact"><span class="meta">Last pushed</span><span>${escapeHtml(twFormatDate(repo.pushed_at))}</span></div>` : ""}
        ${repo ? `<div class="ws-el-fact"><span class="meta">Branches loaded</span><span>${(st.branches || []).length}</span></div>` : ""}
        ${repo?.description ? `<div class="ws-el-fact"><span class="meta">Description</span><span>${escapeHtml(repo.description)}</span></div>` : ""}
      </div>
      ${
        workflows.length
          ? `<div class="member-el-detail-label" style="margin-top: 0.85rem;">Team Workflows Using GitHub (${workflows.length})</div>
             <div class="ws-gh-files-list" style="margin-top: 0.4rem;">
               ${workflows
                 .map(
                   (wf) => `
                     <div class="ws-gh-file-row">
                       <div style="min-width: 0;">
                         <strong style="font-size: 0.83rem;">${escapeHtml(wf.name)}</strong>
                         <div class="meta" style="font-size: 0.74rem;">${wf.github_steps.map((s) => escapeHtml(s)).join(" · ")}</div>
                       </div>
                       <button type="button" class="ghost small" data-ws-gh-open-workflow="${escapeHtml(wf.id)}">Open workflow →</button>
                     </div>
                   `,
                 )
                 .join("")}
             </div>`
          : ""
      }
    </div>
  `;

  return `<div style="margin-top: 0.9rem;">${membersHtml}${accountRepoHtml}</div>`;
}

function renderWorkspaceGitHubApp() {
  if (!mountEl) return;
  const st = workspaceGitHubState;
  const pulls = st.pulls || [];
  const commits = st.commits || [];
  const issues = st.issues || [];
  const runs = st.runs || [];
  const alerts = st.alerts || [];
  const members = st.members || [];

  const openPrs = pulls.filter((p) => String(p.state || "").toLowerCase() === "open").length;
  const openIssues = issues.filter((i) => String(i.state || "").toLowerCase() === "open").length;
  const passingRuns = runs.filter((r) => ghRunTone(r) === "running").length;
  const failingRuns = runs.filter((r) => ghRunTone(r) === "failed").length;
  const runRate = runs.length ? Math.round((passingRuns / runs.length) * 100) : null;
  const configuredMembers = members.filter((m) => m.configured).length;
  const totalCheckouts = members.reduce((sum, m) => sum + (m.checkouts?.length || 0), 0);
  const dirtyCheckouts = members.reduce(
    (sum, m) => sum + (m.checkouts || []).filter((co) => co.dirty_count > 0).length,
    0,
  );

  const updatedText = st.lastUpdatedAt
    ? `Updated ${new Date(st.lastUpdatedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" })}`
    : "";

  const memberOptions = members
    .map((m) => {
      const label = `${m.name || m.id}${m.repo ? ` · ${m.repo}` : ""}${m.configured ? "" : " (no token)"}`;
      return `<option value="${escapeHtml(m.id)}"${st.selectedMemberId === m.id ? " selected" : ""}>${escapeHtml(label)}</option>`;
    })
    .join("");

  const githubUrl = st.selectedRepo ? `https://github.com/${st.selectedRepo}` : "https://github.com";

  let tabBody = "";
  if (st.loading && !st.loaded) {
    tabBody = `<p class="meta" style="margin-top: 0.75rem;">Loading GitHub members, repository metadata, pull requests, commits, issues, Actions runs, and workspace checkouts…</p>`;
  } else if (st.tab === "commits") {
    tabBody = renderWorkspaceGitHubCommitsTabHtml();
  } else if (st.tab === "issues") {
    tabBody = renderWorkspaceGitHubIssuesTabHtml();
  } else if (st.tab === "actions") {
    tabBody = renderWorkspaceGitHubActionsTabHtml();
  } else if (st.tab === "members") {
    tabBody = renderWorkspaceGitHubMembersTabHtml();
  } else {
    tabBody = renderWorkspaceGitHubPullsTabHtml();
  }

  const topError = st.error || st.accountError || st.repoError;
  const statusBadge = st.hasToken
    ? st.account
      ? `<span class="badge running">Connected · @${escapeHtml(st.account.login)}</span>`
      : `<span class="badge pending">Configured</span>`
    : `<span class="badge pending">Needs member token</span>`;

  mountEl.innerHTML = `
    <section class="panel ws-gh-panel" aria-labelledby="ws-gh-title">
      <div class="panel-head">
        <div>
          <div class="ws-app-breadcrumb">
            <button type="button" class="link-btn" data-ws-apps-home>← Apps</button>
            <span class="meta">/</span>
            ${statusBadge}
            ${st.selectedRepo ? `<span class="meta mono">· ${escapeHtml(st.selectedRepo)}</span>` : ""}
            ${updatedText ? `<span class="meta">· ${escapeHtml(updatedText)}</span>` : ""}
          </div>
          <h2 id="ws-gh-title" style="margin-top: 0.25rem;">GitHub</h2>
          <p class="meta">Live repository activity, pull requests, commits, issues, Actions runs, security alerts, and local member workspace checkouts.</p>
        </div>
        <div class="actions" style="flex-wrap: wrap;">
          <button type="button" class="primary small" id="ws-gh-search-toggle">${st.searchDrawer.open ? "Hide code search" : "Search code"}</button>
          <a class="ghost small button-link" href="${escapeHtml(githubUrl)}" target="_blank" rel="noopener noreferrer">Open on GitHub ↗</a>
        </div>
      </div>

      ${
        members.length
          ? `<div class="ws-gh-context-bar">
              <label class="ws-gh-context-field">
                <span class="meta">Member connection</span>
                <select id="ws-gh-member-select" aria-label="Select GitHub member connection">
                  ${memberOptions}
                </select>
              </label>
              <form class="ws-gh-repo-form" id="ws-gh-repo-form">
                <label class="ws-gh-context-field" style="flex: 1 1 200px;">
                  <span class="meta">Repository (owner/repo)</span>
                  <input id="ws-gh-repo-input" type="text" value="${escapeHtml(st.repoOverride || st.selectedRepo || "")}" placeholder="owner/repo" autocomplete="off" />
                </label>
                <button type="submit" class="ghost small" style="align-self: flex-end;">Switch repo</button>
              </form>
            </div>`
          : ""
      }

      ${renderWorkspaceGitHubSearchDrawerHtml()}

      ${topError ? `<div class="member-el-call-alert" role="alert" style="margin-bottom: 0.85rem;"><strong>GitHub connection notice</strong><div>${escapeHtml(topError)}</div></div>` : ""}

      <div class="emp-analytics-kpis emp-exec-kpis" style="margin-bottom: 1rem;">
        <button type="button" class="emp-kpi ws-el-kpi-btn${st.tab === "pulls" ? " is-active" : ""}" data-ws-gh-tab="pulls">
          <span class="meta">Pull requests</span>
          <strong>${openPrs}</strong>
          <span class="meta">${pulls.length ? `${openPrs} open · ${pulls.length} recent loaded` : "No pull requests loaded"}</span>
        </button>
        <button type="button" class="emp-kpi ws-el-kpi-btn${st.tab === "commits" ? " is-active" : ""}" data-ws-gh-tab="commits">
          <span class="meta">Recent commits</span>
          <strong>${commits.length}</strong>
          <span class="meta">${st.commitBranch || st.repository?.default_branch ? `Branch: ${escapeHtml(st.commitBranch || st.repository.default_branch)}` : "Latest repository history"}</span>
        </button>
        <button type="button" class="emp-kpi ws-el-kpi-btn${st.tab === "actions" ? " is-active" : ""}" data-ws-gh-tab="actions">
          <span class="meta">Actions &amp; alerts</span>
          <strong${failingRuns > 0 || alerts.length > 0 ? ' style="color: #b42318;"' : ""}>${runs.length}</strong>
          <span class="meta">${runRate != null ? `${runRate}% passing` : "No runs"} · ${alerts.length} alert${alerts.length === 1 ? "" : "s"}</span>
          ${
            runRate != null
              ? `<div class="ws-el-health-bar" style="margin-top: 0.35rem;">
                  <span class="is-ok" style="width: ${runRate}%;"></span>
                  ${failingRuns > 0 ? `<span class="is-fail" style="width: ${100 - runRate}%;"></span>` : ""}
                </div>`
              : ""
          }
        </button>
        <button type="button" class="emp-kpi ws-el-kpi-btn${st.tab === "members" ? " is-active" : ""}" data-ws-gh-tab="members">
          <span class="meta">Members &amp; workspaces</span>
          <strong>${configuredMembers}/${members.length}</strong>
          <span class="meta">${totalCheckouts} checkout${totalCheckouts === 1 ? "" : "s"}${dirtyCheckouts ? ` (${dirtyCheckouts} dirty)` : ""} · ${openIssues} open issue${openIssues === 1 ? "" : "s"}</span>
        </button>
      </div>

      <div class="wh-tabs" role="tablist" aria-label="GitHub views">
        <button type="button" role="tab" class="wh-tab${st.tab === "pulls" ? " is-active" : ""}" aria-selected="${st.tab === "pulls" ? "true" : "false"}" data-ws-gh-tab="pulls">Pull Requests (${pulls.length})</button>
        <button type="button" role="tab" class="wh-tab${st.tab === "commits" ? " is-active" : ""}" aria-selected="${st.tab === "commits" ? "true" : "false"}" data-ws-gh-tab="commits">Commits (${commits.length})</button>
        <button type="button" role="tab" class="wh-tab${st.tab === "issues" ? " is-active" : ""}" aria-selected="${st.tab === "issues" ? "true" : "false"}" data-ws-gh-tab="issues">Issues (${issues.length})</button>
        <button type="button" role="tab" class="wh-tab${st.tab === "actions" ? " is-active" : ""}" aria-selected="${st.tab === "actions" ? "true" : "false"}" data-ws-gh-tab="actions">Actions &amp; Security (${runs.length + alerts.length})</button>
        <button type="button" role="tab" class="wh-tab${st.tab === "members" ? " is-active" : ""}" aria-selected="${st.tab === "members" ? "true" : "false"}" data-ws-gh-tab="members">Members &amp; Workspaces (${members.length})</button>
      </div>

      ${tabBody}
    </section>
  `;
}

async function loadWorkspaceGitHubApp({ force = false, silent = false } = {}) {
  const st = workspaceGitHubState;
  if (st.teamId !== ctx.getTeamId()) {
    resetWorkspaceGitHubState(ctx.getTeamId());
  }
  if (st.loading) return;
  if (st.loaded && !force) {
    renderWorkspaceGitHubApp();
    return;
  }
  st.loading = true;
  st.error = "";
  if (!silent) renderWorkspaceGitHubApp();

  try {
    const overview = await ctx.api(`/api/github/overview${ghContextQuery()}`);
    st.members = Array.isArray(overview.members) ? overview.members : [];
    st.selectedMemberId = overview.selected?.member_id || "";
    st.selectedRepo = overview.selected?.repo || "";
    st.hasToken = Boolean(overview.has_token);
    st.teamDefaults = overview.team_defaults || { token_configured: false, repo: "" };
    st.account = overview.account || null;
    st.accountError = overview.account_error || "";
    st.repository = overview.repository || null;
    st.repoError = overview.repo_error || "";
    st.branches = Array.isArray(overview.branches) ? overview.branches : [];
    st.githubWorkflows = Array.isArray(overview.github_workflows) ? overview.github_workflows : [];

    if (st.hasToken && st.selectedRepo) {
      const [pullsRes, commitsRes, issuesRes, actionsRes, alertsRes] = await Promise.all([
        ctx.api(`/api/github/pulls${ghContextQuery({ state: "all", limit: 30 })}`).catch((err) => ({
          pull_requests: [],
          warning: err.message,
        })),
        ctx.api(`/api/github/commits${ghContextQuery({ branch: st.commitBranch, limit: 30 })}`).catch(
          (err) => ({ commits: [], warning: err.message }),
        ),
        ctx.api(`/api/github/issues${ghContextQuery({ state: "all", limit: 30 })}`).catch((err) => ({
          issues: [],
          warning: err.message,
        })),
        ctx.api(`/api/github/actions${ghContextQuery({ limit: 25 })}`).catch((err) => ({
          runs: [],
          warning: err.message,
        })),
        ctx.api(`/api/github/alerts${ghContextQuery({ state: "open", limit: 30 })}`).catch((err) => ({
          alerts: [],
          warning: err.message,
        })),
      ]);
      st.pulls = Array.isArray(pullsRes.pull_requests) ? pullsRes.pull_requests : [];
      st.pullsWarning = pullsRes.warning || "";
      st.commits = Array.isArray(commitsRes.commits) ? commitsRes.commits : [];
      st.commitsWarning = commitsRes.warning || "";
      st.issues = Array.isArray(issuesRes.issues) ? issuesRes.issues : [];
      st.issuesWarning = issuesRes.warning || "";
      st.runs = Array.isArray(actionsRes.runs) ? actionsRes.runs : [];
      st.runsWarning = actionsRes.warning || "";
      st.alerts = Array.isArray(alertsRes.alerts) ? alertsRes.alerts : [];
      st.alertsWarning = alertsRes.warning || "";
    } else {
      st.pulls = [];
      st.pullsWarning = "";
      st.commits = [];
      st.commitsWarning = "";
      st.issues = [];
      st.issuesWarning = "";
      st.runs = [];
      st.runsWarning = "";
      st.alerts = [];
      st.alertsWarning = "";
      if (!st.hasToken && st.tab !== "members") {
        st.tab = "members";
      }
    }

    st.loaded = true;
    st.lastUpdatedAt = Date.now();
    st.error = "";
  } catch (err) {
    st.error = err.message || "Failed to load GitHub data.";
    st.loaded = true;
  } finally {
    st.loading = false;
    if (isMounted) {
      renderWorkspaceGitHubApp();
    }
  }
}

async function loadWorkspaceGitHubCommitsOnly() {
  const st = workspaceGitHubState;
  if (!st.hasToken || !st.selectedRepo) return;
  try {
    const res = await ctx.api(`/api/github/commits${ghContextQuery({ branch: st.commitBranch, limit: 30 })}`);
    st.commits = Array.isArray(res.commits) ? res.commits : [];
    st.commitsWarning = res.warning || "";
    st.selectedCommitSha = st.commits[0]?.sha || null;
  } catch (err) {
    st.commits = [];
    st.commitsWarning = err.message || "Failed to load commits.";
  }
  if (isMounted) {
    renderWorkspaceGitHubApp();
  }
}

async function loadWorkspaceGitHubPullDetail(number) {
  const st = workspaceGitHubState;
  const key = ghDetailKey(number);
  if (!number || st.pullDetails[key] || st.pullDetailLoading[key]) return;
  st.pullDetailLoading[key] = true;
  delete st.pullDetailError[key];
  if (isMounted && st.tab === "pulls") renderWorkspaceGitHubApp();
  try {
    const data = await ctx.api(`/api/github/pulls/${encodeURIComponent(number)}${ghContextQuery()}`);
    st.pullDetails[key] = data.pull_request || null;
  } catch (err) {
    st.pullDetailError[key] = err.message || "Failed to load pull request details.";
  } finally {
    st.pullDetailLoading[key] = false;
    if (isMounted && st.tab === "pulls") renderWorkspaceGitHubApp();
  }
}

async function loadWorkspaceGitHubCommitDetail(sha) {
  const st = workspaceGitHubState;
  const key = ghDetailKey(sha);
  if (!sha || st.commitDetails[key] || st.commitDetailLoading[key]) return;
  st.commitDetailLoading[key] = true;
  delete st.commitDetailError[key];
  if (isMounted && st.tab === "commits") renderWorkspaceGitHubApp();
  try {
    const data = await ctx.api(`/api/github/commits/${encodeURIComponent(sha)}${ghContextQuery()}`);
    st.commitDetails[key] = data.commit || null;
  } catch (err) {
    st.commitDetailError[key] = err.message || "Failed to load commit details.";
  } finally {
    st.commitDetailLoading[key] = false;
    if (isMounted && st.tab === "commits") renderWorkspaceGitHubApp();
  }
}

async function submitWorkspaceGitHubCodeSearch() {
  const st = workspaceGitHubState;
  const d = st.searchDrawer;
  const q = String(document.getElementById("ws-gh-code-query")?.value || d.query || "").trim();
  d.query = q;
  if (!q) {
    d.items = [];
    d.totalCount = 0;
    d.warning = "";
    renderWorkspaceGitHubApp();
    return;
  }
  d.loading = true;
  d.warning = "";
  renderWorkspaceGitHubApp();
  try {
    const res = await ctx.api(`/api/github/search${ghContextQuery({ q, limit: 20 })}`);
    d.items = Array.isArray(res.items) ? res.items : [];
    d.totalCount = Number(res.total_count ?? d.items.length);
    d.warning = res.warning || "";
  } catch (err) {
    d.items = [];
    d.totalCount = 0;
    d.warning = err.message || "Code search failed.";
  } finally {
    d.loading = false;
    if (isMounted) renderWorkspaceGitHubApp();
  }
}

function mountGitHubWorkspace(container, hostCtx) {
  ctx = hostCtx;
  mountEl = container;
  isMounted = true;
  const ac = new AbortController();
  const { signal } = ac;

  container.addEventListener("click", (e) => {
      if (e.target.closest?.("#ws-gh-search-toggle")) {
    workspaceGitHubState.searchDrawer.open = !workspaceGitHubState.searchDrawer.open;
    renderWorkspaceGitHubApp();
    if (workspaceGitHubState.searchDrawer.open) {
      document.getElementById("ws-gh-code-query")?.focus();
    }
    return;
  }

  if (e.target.closest?.("#ws-gh-search-close")) {
    workspaceGitHubState.searchDrawer.open = false;
    renderWorkspaceGitHubApp();
    return;
  }

  const ghTabBtn = e.target.closest?.("[data-ws-gh-tab]");
  if (ghTabBtn) {
    const nextTab = ghTabBtn.getAttribute("data-ws-gh-tab");
    if (nextTab && workspaceGitHubState.tab !== nextTab) {
      workspaceGitHubState.tab = nextTab;
      renderWorkspaceGitHubApp();
    }
    return;
  }

  const ghPrState = e.target.closest?.("[data-ws-gh-pr-state]");
  if (ghPrState) {
    workspaceGitHubState.pullFilters.state = ghPrState.getAttribute("data-ws-gh-pr-state") || "all";
    workspaceGitHubState.pullFilters.draftOnly = false;
    renderWorkspaceGitHubApp();
    return;
  }

  if (e.target.closest?.("[data-ws-gh-pr-draft]")) {
    workspaceGitHubState.pullFilters.draftOnly = !workspaceGitHubState.pullFilters.draftOnly;
    renderWorkspaceGitHubApp();
    return;
  }

  if (e.target.closest?.("#ws-gh-pr-clear")) {
    workspaceGitHubState.pullFilters = { search: "", state: "all", draftOnly: false };
    renderWorkspaceGitHubApp();
    return;
  }

  const ghSelectPr = e.target.closest?.("[data-ws-gh-select-pr]");
  if (ghSelectPr) {
    const num = Number(ghSelectPr.getAttribute("data-ws-gh-select-pr"));
    if (Number.isFinite(num) && num > 0) {
      workspaceGitHubState.selectedPullNumber = num;
      renderWorkspaceGitHubApp();
      loadWorkspaceGitHubPullDetail(num);
    }
    return;
  }

  const ghSelectCommit = e.target.closest?.("[data-ws-gh-select-commit]");
  if (ghSelectCommit) {
    const sha = ghSelectCommit.getAttribute("data-ws-gh-select-commit");
    if (sha) {
      workspaceGitHubState.selectedCommitSha = sha;
      renderWorkspaceGitHubApp();
      loadWorkspaceGitHubCommitDetail(sha);
    }
    return;
  }

  if (e.target.closest?.("#ws-gh-commit-clear")) {
    const branchChanged = Boolean(workspaceGitHubState.commitBranch);
    workspaceGitHubState.commitFilters = { search: "" };
    workspaceGitHubState.commitBranch = "";
    if (branchChanged) {
      loadWorkspaceGitHubCommitsOnly();
    } else {
      renderWorkspaceGitHubApp();
    }
    return;
  }

  const ghIssueState = e.target.closest?.("[data-ws-gh-issue-state]");
  if (ghIssueState) {
    workspaceGitHubState.issueFilters.state = ghIssueState.getAttribute("data-ws-gh-issue-state") || "open";
    renderWorkspaceGitHubApp();
    return;
  }

  if (e.target.closest?.("#ws-gh-issue-clear")) {
    workspaceGitHubState.issueFilters = { search: "", state: "open" };
    renderWorkspaceGitHubApp();
    return;
  }

  const ghSelectIssue = e.target.closest?.("[data-ws-gh-select-issue]");
  if (ghSelectIssue) {
    const num = Number(ghSelectIssue.getAttribute("data-ws-gh-select-issue"));
    if (Number.isFinite(num) && num > 0) {
      workspaceGitHubState.selectedIssueNumber = num;
      renderWorkspaceGitHubApp();
    }
    return;
  }

  const ghRunStatus = e.target.closest?.("[data-ws-gh-run-status]");
  if (ghRunStatus) {
    workspaceGitHubState.runFilters.status = ghRunStatus.getAttribute("data-ws-gh-run-status") || "";
    renderWorkspaceGitHubApp();
    return;
  }

  if (e.target.closest?.("#ws-gh-run-clear")) {
    workspaceGitHubState.runFilters = { search: "", status: "" };
    renderWorkspaceGitHubApp();
    return;
  }

  const ghSwitchMember = e.target.closest?.("[data-ws-gh-switch-member]");
  if (ghSwitchMember) {
    const memberId = ghSwitchMember.getAttribute("data-ws-gh-switch-member") || "";
    if (memberId) {
      workspaceGitHubState.selectedMemberId = memberId;
      workspaceGitHubState.repoOverride = "";
      workspaceGitHubState.commitBranch = "";
      workspaceGitHubState.selectedPullNumber = null;
      workspaceGitHubState.selectedCommitSha = null;
      workspaceGitHubState.selectedIssueNumber = null;
      loadWorkspaceGitHubApp({ force: true });
    }
    return;
  }

  const ghOpenWorkspace = e.target.closest?.("[data-ws-gh-open-workspace]");
  if (ghOpenWorkspace) {
    const memberId = ghOpenWorkspace.getAttribute("data-ws-gh-open-workspace");
    if (memberId) ctx.navigate(ctx.workspaceHashFor(`/members/${encodeURIComponent(memberId)}/workspace`));
    return;
  }

  const ghOpenWorkflow = e.target.closest?.("[data-ws-gh-open-workflow]");
  if (ghOpenWorkflow) {
    const wfId = ghOpenWorkflow.getAttribute("data-ws-gh-open-workflow");
    if (wfId) ctx.navigate(ctx.workspaceHashFor(`/workflows/${encodeURIComponent(wfId)}`));
    return;
  }

  const ghCopy = e.target.closest?.("[data-ws-gh-copy]");
  if (ghCopy) {
    const val = ghCopy.getAttribute("data-ws-gh-copy");
    if (val) {
      ctx.copyText(val)
        .then(() => ctx.toast(`Copied ${val}`))
        .catch(() => ctx.toast("Could not copy to clipboard", true));
    }
    return;
  }
  }, { signal });

  container.addEventListener("input", (e) => {
    if (e.target?.id === "ws-gh-pr-search") {
      const pos = e.target.selectionStart;
      workspaceGitHubState.pullFilters.search = e.target.value || "";
      renderWorkspaceGitHubApp();
      const el = document.getElementById("ws-gh-pr-search");
      if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch {} }
    } else if (e.target?.id === "ws-gh-commit-search") {
      const pos = e.target.selectionStart;
      workspaceGitHubState.commitFilters.search = e.target.value || "";
      renderWorkspaceGitHubApp();
      const el = document.getElementById("ws-gh-commit-search");
      if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch {} }
    } else if (e.target?.id === "ws-gh-issue-search") {
      const pos = e.target.selectionStart;
      workspaceGitHubState.issueFilters.search = e.target.value || "";
      renderWorkspaceGitHubApp();
      const el = document.getElementById("ws-gh-issue-search");
      if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch {} }
    } else if (e.target?.id === "ws-gh-run-search") {
      const pos = e.target.selectionStart;
      workspaceGitHubState.runFilters.search = e.target.value || "";
      renderWorkspaceGitHubApp();
      const el = document.getElementById("ws-gh-run-search");
      if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch {} }
    } else if (e.target?.id === "ws-gh-code-query") {
      workspaceGitHubState.searchDrawer.query = e.target.value || "";
    }
  }, { signal });

  container.addEventListener("change", (e) => {
    if (e.target?.id === "ws-gh-member-select") {
      workspaceGitHubState.selectedMemberId = e.target.value || "";
      workspaceGitHubState.repoOverride = "";
      workspaceGitHubState.commitBranch = "";
      workspaceGitHubState.selectedPullNumber = null;
      workspaceGitHubState.selectedCommitSha = null;
      workspaceGitHubState.selectedIssueNumber = null;
      loadWorkspaceGitHubApp({ force: true });
    } else if (e.target?.id === "ws-gh-commit-branch") {
      workspaceGitHubState.commitBranch = e.target.value || "";
      loadWorkspaceGitHubCommitsOnly();
    }
  }, { signal });

  container.addEventListener("submit", (e) => {
    if (e.target?.id === "ws-gh-repo-form") {
      e.preventDefault();
      const val = String(document.getElementById("ws-gh-repo-input")?.value || "").trim();
      workspaceGitHubState.repoOverride = val;
      workspaceGitHubState.commitBranch = "";
      workspaceGitHubState.selectedPullNumber = null;
      workspaceGitHubState.selectedCommitSha = null;
      workspaceGitHubState.selectedIssueNumber = null;
      loadWorkspaceGitHubApp({ force: true });
    } else if (e.target?.id === "ws-gh-search-form") {
      e.preventDefault();
      submitWorkspaceGitHubCodeSearch();
    }
  }, { signal });

  loadWorkspaceGitHubApp();

  return {
    unmount() {
      isMounted = false;
      mountEl = null;
      ac.abort();
    },
  };
}

export default {
  id: "github",

  teamSettings: {
    title: "GitHub team defaults",
    introHtml: `<p class="meta">Optional shared GitHub defaults. Each member can set its own token and default repository under <strong>Member → Apps → GitHub</strong>; members without their own values inherit these.</p>`,
    needsCredentials: false,
    isConfigured: () => true,
    statusText: (secrets) =>
      secrets.GITHUB_TOKEN
        ? "Team GitHub token saved. Members without their own token inherit it."
        : "Optional: add a team GitHub token and default repository (owner/repo).",
    fields: [
      {
        key: "GITHUB_TOKEN",
        label: "GITHUB_TOKEN",
        type: "password",
        placeholder: "ghp_… or github_pat_…",
        configuredKey: "GITHUB_TOKEN",
        trim: false,
      },
      {
        key: "GITHUB_REPO",
        label: "Default repository (owner/repo)",
        type: "text",
        placeholder: "owner/repo",
        valueKey: "GITHUB_REPO_VALUE",
      },
    ],
    validateEndpoint: "/api/team-settings/secrets/github/validate",
    validateLabel: "Validate token",
    validatingMessage: "Checking with GitHub…",
    formatValidation: (result) => {
      const who = [
        result.login ? `@${result.login}` : null,
        result.repo ? `repo ${result.repo}` : null,
      ].filter(Boolean).join(" · ");
      return who ? `Valid (${result.source}): ${who}` : `Valid (${result.source})`;
    },
    formatValidationToast: (result) => {
      const who = [
        result.login ? `@${result.login}` : null,
        result.repo ? `repo ${result.repo}` : null,
      ].filter(Boolean).join(" · ");
      return who ? `GitHub token ok — ${who}` : "GitHub token ok";
    },
    docsLink: { label: "Open GitHub tokens", href: "https://github.com/settings/tokens" },
    saveLabel: "Save GitHub defaults",
    toastSaved: "Team GitHub defaults saved",
  },

  memberSettings: {
    title: "GitHub credentials",
    introHtml: `<p class="meta">This member uses its own GitHub token and default repository. Other members can use different credentials.</p>`,
    statusText: (cfg) =>
      cfg?.configured
        ? cfg.repo
          ? `Token saved. Default repository: ${cfg.repo}.`
          : "Token saved. Optionally set a default repository (owner/repo)."
        : "Add a GitHub personal access token (or fine-grained token) for this member.",
    fields: [
      {
        key: "token",
        label: "GITHUB_TOKEN",
        type: "password",
        placeholder: "ghp_… or github_pat_…",
        configuredKey: "tokenConfigured",
      },
      {
        key: "repo",
        label: "Default repository (owner/repo)",
        type: "text",
        placeholder: "owner/repo",
      },
    ],
    validateLabel: "Validate token",
    validatingMessage: "Checking with GitHub…",
    formatValidation: (result) => {
      const who = [
        result.login ? `@${result.login}` : null,
        result.repo ? `repo ${result.repo}` : null,
      ].filter(Boolean).join(" · ");
      return who ? `Valid (${result.source}): ${who}` : `Valid (${result.source})`;
    },
    docsLink: { label: "Open GitHub tokens", href: "https://github.com/settings/tokens" },
    saveLabel: "Save GitHub",
    toastSaved: "Member GitHub settings saved",
  },

  workspaceBadge(detail) {
    const apps = detail?.apps || detail?.skills || [];
    const hasGitHub = apps.some(
      (s) => s?.id === "github" || (s?.software || []).some((name) => /github/i.test(String(name))),
    );
    if (!hasGitHub) return null;
    return {
      label: "GitHub managed",
      title: "The GitHub app is connected to this member",
      className: "workspace-github-badge",
    };
  },

  workspaceApp: {
    name: "GitHub",
    badge: "Code & Repos",
    tagline: "Connected members & repositories, pull requests, commits, issues, Actions runs, security alerts, and local workspace checkouts.",
    iconSvg: `<svg viewBox="0 0 20 20" width="16" height="16" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" clip-rule="evenodd" d="M10 1.667a8.333 8.333 0 00-2.634 16.24c.417.077.568-.181.568-.402 0-.198-.007-.724-.011-1.421-2.318.503-2.807-1.117-2.807-1.117-.379-.963-.926-1.22-.926-1.22-.757-.517.057-.507.057-.507.837.059 1.278.86 1.278.86.744 1.275 1.952.907 2.428.693.076-.539.291-.907.53-1.115-1.85-.21-3.796-.925-3.796-4.119 0-.91.325-1.653.858-2.236-.086-.21-.372-1.058.082-2.206 0 0 .7-.224 2.292.854a7.98 7.98 0 014.174 0c1.591-1.078 2.29-.854 2.29-.854.455 1.148.169 1.996.083 2.206.535.583.857 1.326.857 2.236 0 3.202-1.949 3.906-3.805 4.112.299.257.565.766.565 1.544 0 1.115-.01 2.014-.01 2.288 0 .223.15.483.572.401A8.334 8.334 0 0010 1.667z"/></svg>`,
    mount: mountGitHubWorkspace,
    onTeamChange: resetWorkspaceGitHubState,
  },
};

// 16b-members-quick-view.js — Members page 50% quick-view column: quick links, actions, and recent executions.

let membersQuickView = {
  teamId: "",
  memberId: "",
  detail: null,
  loading: false,
  error: "",
  seq: 0,
};

function isMembersQuickViewSelected(memberId) {
  return Boolean(
    memberId &&
      membersQuickView.memberId === memberId &&
      membersQuickView.teamId === activeTeamId,
  );
}

function membersQuickViewPanelEl() {
  return document.getElementById("members-quick-panel");
}

function membersQuickViewSplitEl() {
  return document.getElementById("members-split");
}

function membersMobilePickerEl() {
  return document.getElementById("members-mobile-select");
}

function syncMembersMobilePicker() {
  const select = membersMobilePickerEl();
  if (!select) return;
  const members = Array.isArray(state.members) ? state.members : [];
  if (!members.length) {
    select.innerHTML = `<option value="">No members yet</option>`;
    select.disabled = true;
    return;
  }
  select.disabled = false;
  const nameCounts = new Map();
  for (const m of members) {
    nameCounts.set(m.name, (nameCounts.get(m.name) || 0) + 1);
  }
  const selectedId = isMembersQuickViewSelected(membersQuickView.memberId)
    ? membersQuickView.memberId
    : "";
  select.innerHTML = [
    `<option value="">Select a member…</option>`,
    ...members.map((m) => {
      const label =
        (nameCounts.get(m.name) || 0) > 1
          ? `${m.name} (${m.provider || "cursor"}/${m.model || "auto"})`
          : m.name;
      return `<option value="${escapeHtml(m.id)}">${escapeHtml(label)}</option>`;
    }),
  ].join("");
  select.value = members.some((m) => m.id === selectedId) ? selectedId : "";
}

function syncMembersQuickViewSelection() {
  if (membersEl) {
    membersEl.querySelectorAll("[data-open-member]").forEach((btn) => {
      const on = isMembersQuickViewSelected(btn.dataset.openMember || "");
      btn.closest(".member-card")?.classList.toggle("is-selected", on);
      btn.setAttribute("aria-expanded", on ? "true" : "false");
    });
  }
  syncMembersMobilePicker();
}

function closeMembersQuickView() {
  membersQuickView = {
    teamId: "",
    memberId: "",
    detail: null,
    loading: false,
    error: "",
    seq: membersQuickView.seq + 1,
  };
  const panel = membersQuickViewPanelEl();
  const split = membersQuickViewSplitEl();
  if (panel) {
    panel.classList.add("hidden");
    panel.innerHTML = "";
    panel.removeAttribute("aria-busy");
  }
  split?.classList.remove("has-quick-panel");
  syncMembersQuickViewSelection();
}

function membersQuickViewLoadingHtml(member) {
  const name = member?.name || "Member";
  const category = member ? memberCategoryForMember(member) : "";
  const desc = member?.description || "";
  const avatar = name.slice(0, 1).toUpperCase();
  return `
    <div class="mqv-head">
      <div class="mqv-head-main">
        <span class="member-avatar mqv-avatar" aria-hidden="true">${escapeHtml(avatar)}</span>
        <div class="mqv-head-copy">
          <div class="mqv-name-row">
            <h3 class="mqv-name">${escapeHtml(name)}</h3>
            ${category ? `<span class="mqv-category">${escapeHtml(category)}</span>` : ""}
          </div>
          ${desc ? `<p class="mqv-desc">${escapeHtml(desc)}</p>` : ""}
        </div>
      </div>
      <button type="button" class="ghost small mqv-close" data-mqv-close aria-label="Close quick view" title="Close">×</button>
    </div>
    <p class="meta mqv-loading">Loading quick links and recent executions…</p>
  `;
}

function membersQuickViewLastActivityText(member) {
  const activity = member?.last_activity;
  if (!activity) return "No activity yet";
  const when = formatRelativeWhen(activity.at);
  const suffix = when ? ` · ${when}` : "";
  if (activity.kind === "execution") {
    const workflow =
      activity.workflow_name || workflowLabel(activity.workflow_id) || "workflow";
    const status = activity.status ? ` (${activity.status})` : "";
    return `Last workflow run: ${workflow}${status}${suffix}`;
  }
  return `Last chat: ${activity.chat_title || "Untitled chat"}${suffix}`;
}

function renderMembersQuickView(detail) {
  const panel = membersQuickViewPanelEl();
  if (!panel) return;
  const e = detail?.member || {};
  const memberId = e.id || membersQuickView.memberId;
  const summary = (state.members || []).find((m) => m.id === memberId) || null;
  const apps = Array.isArray(detail?.apps) ? detail.apps : [];
  const workflows = Array.isArray(detail?.workflows) ? detail.workflows : [];
  const executions = Array.isArray(detail?.executions) ? detail.executions : [];
  const totalRuns = Number.isFinite(Number(detail?.executions_total))
    ? Number(detail.executions_total)
    : executions.length;
  const recentExecutions = [...executions]
    .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
    .slice(0, 5);
  const name = e.name || "Member";
  const category = memberCategoryForMember(e);
  const desc = e.description || "";
  const avatar = name.slice(0, 1).toUpperCase();
  const appNames = apps.map((app) => skillDisplayName(app));
  const appsHtml = appNames.length
    ? `<div class="mqv-chips">${appNames
        .map((label) => `<span class="mqv-chip">${escapeHtml(label)}</span>`)
        .join("")}</div>`
    : `<p class="mqv-empty">No apps connected yet. Open Apps &amp; tools to connect one.</p>`;
  const workflowsHtml = workflows.length
    ? `<div class="mqv-list">${workflows
        .slice(0, 3)
        .map((wf) => {
          const runs = Number(wf.execution_count || 0);
          return `
            <button type="button" class="mqv-row" data-mqv-link="workflows" data-mqv-member="${escapeHtml(memberId)}">
              <span class="mqv-row-main">
                <strong>${escapeHtml(wf.name || wf.id || "Workflow")}</strong>
                <span class="meta">${runs} run${runs === 1 ? "" : "s"}</span>
              </span>
              <span class="mqv-chevron" aria-hidden="true">→</span>
            </button>`;
        })
        .join("")}</div>`
    : `<p class="mqv-empty">No workflows assigned yet.</p>`;
  const executionsHtml = recentExecutions.length
    ? `<div class="mqv-list">${recentExecutions
        .map(
          (ex) => `
            <button type="button" class="mqv-row mqv-exec-row" data-execution-id="${escapeHtml(ex.id)}" title="Open execution ${escapeHtml(ex.id)}">
              <span class="mqv-row-main">
                <span class="mqv-exec-title">
                  <strong>${escapeHtml(execWorkflowLabel(ex))}</strong>
                  <span class="badge ${escapeHtml(ex.status || "")}">${escapeHtml(ex.status || "unknown")}</span>
                </span>
                <span class="meta">${escapeHtml(formatExecWhen(ex.created_at))}${
                  ex.duration_ms != null
                    ? ` · ${escapeHtml(formatExecDuration(ex.duration_ms))}`
                    : ""
                }</span>
              </span>
              <span class="mqv-chevron" aria-hidden="true">→</span>
            </button>`,
        )
        .join("")}</div>`
    : `<p class="mqv-empty">No runs yet. Chat with ${escapeHtml(name)} or run a workflow to see results here.</p>`;
  const quickLinks = [
    { section: "chat", title: "Chat", sub: "Ask a question or pick up a thread" },
    { section: "executions", title: "Executions", sub: `${totalRuns} run${totalRuns === 1 ? "" : "s"} · results & logs` },
    { section: "workflows", title: "Workflows", sub: `${workflows.length} assigned` },
    { section: "apps", title: "Apps & tools", sub: `${apps.length} connected` },
    { section: "workspace", title: "Files", sub: "Shared workspace files" },
    { section: "logs", title: "Activity log", sub: "Recent member activity" },
  ];
  const linksHtml = quickLinks
    .map(
      (link) => `
        <button type="button" class="mqv-link" data-mqv-link="${escapeHtml(link.section)}" data-mqv-member="${escapeHtml(memberId)}">
          <span class="mqv-link-title">${escapeHtml(link.title)}</span>
          <span class="mqv-link-sub">${escapeHtml(link.sub)}</span>
        </button>`,
    )
    .join("");

  panel.innerHTML = `
    <div class="mqv-head">
      <div class="mqv-head-main">
        <span class="member-avatar mqv-avatar" aria-hidden="true">${escapeHtml(avatar)}</span>
        <div class="mqv-head-copy">
          <div class="mqv-name-row">
            <h3 class="mqv-name">${escapeHtml(name)}</h3>
            <span class="mqv-category">${escapeHtml(category)}</span>
          </div>
          ${desc ? `<p class="mqv-desc">${escapeHtml(desc)}</p>` : ""}
        </div>
      </div>
      <button type="button" class="ghost small mqv-close" data-mqv-close aria-label="Close quick view" title="Close">×</button>
    </div>

    <div class="mqv-stats" aria-label="Member at a glance">
      <div class="mqv-stat"><span class="mqv-stat-label">Apps</span><strong>${apps.length}</strong></div>
      <div class="mqv-stat"><span class="mqv-stat-label">Workflows</span><strong>${workflows.length}</strong></div>
      <div class="mqv-stat"><span class="mqv-stat-label">Runs</span><strong>${totalRuns}</strong></div>
    </div>
    <p class="mqv-activity"><span class="mqv-dot" aria-hidden="true"></span><span>${escapeHtml(
      membersQuickViewLastActivityText(summary || e),
    )}</span></p>

    <div class="mqv-actions">
      <button type="button" class="primary mqv-primary" data-mqv-link="chat" data-mqv-member="${escapeHtml(memberId)}">Chat with ${escapeHtml(name)}</button>
      <button type="button" class="ghost" data-mqv-link="workflows" data-mqv-member="${escapeHtml(memberId)}">Run a workflow</button>
      <button type="button" class="ghost" data-mqv-link="settings" data-mqv-member="${escapeHtml(memberId)}">Settings</button>
    </div>

    <div class="mqv-section">
      <div class="mqv-section-head"><h4>Quick links</h4></div>
      <div class="mqv-links">${linksHtml}</div>
    </div>

    <div class="mqv-section">
      <div class="mqv-section-head">
        <h4>Recent executions</h4>
        <button type="button" class="mqv-text-link" data-mqv-link="executions" data-mqv-member="${escapeHtml(memberId)}">View all →</button>
      </div>
      ${executionsHtml}
    </div>

    <div class="mqv-section">
      <div class="mqv-section-head">
        <h4>Workflows</h4>
        <button type="button" class="mqv-text-link" data-mqv-link="workflows" data-mqv-member="${escapeHtml(memberId)}">View all →</button>
      </div>
      ${workflowsHtml}
    </div>

    <div class="mqv-section">
      <div class="mqv-section-head">
        <h4>Apps &amp; tools</h4>
        <button type="button" class="mqv-text-link" data-mqv-link="apps" data-mqv-member="${escapeHtml(memberId)}">Manage →</button>
      </div>
      ${appsHtml}
    </div>
  `;
}

function renderMembersQuickViewError(message) {
  const panel = membersQuickViewPanelEl();
  if (!panel) return;
  panel.innerHTML = `
    <div class="mqv-head">
      <div class="mqv-head-main">
        <div class="mqv-head-copy">
          <h3 class="mqv-name">Couldn’t load member</h3>
        </div>
      </div>
      <button type="button" class="ghost small mqv-close" data-mqv-close aria-label="Close quick view" title="Close">×</button>
    </div>
    <p class="mqv-empty">${escapeHtml(message || "Something went wrong while loading this member.")}</p>
    <div class="mqv-actions">
      <button type="button" class="primary" data-mqv-retry>Try again</button>
    </div>
  `;
}

async function openMembersQuickView(memberId) {
  if (!memberId) return;
  const panel = membersQuickViewPanelEl();
  const split = membersQuickViewSplitEl();
  if (!panel || !split) {
    navigate(teamHash(`${memberBasePath()}/${encodeURIComponent(memberId)}/${activeMemberSection || "chat"}`));
    return;
  }
  const summary = (state.members || []).find((m) => m.id === memberId) || null;
  const seq = membersQuickView.seq + 1;
  membersQuickView = {
    teamId: activeTeamId,
    memberId,
    detail: null,
    loading: true,
    error: "",
    seq,
  };
  split.classList.add("has-quick-panel");
  panel.classList.remove("hidden");
  panel.setAttribute("aria-busy", "true");
  panel.innerHTML = membersQuickViewLoadingHtml(summary);
  syncMembersQuickViewSelection();
  if (window.matchMedia("(max-width: 900px)").matches) {
    panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  try {
    const detail = await api(`/api/members/${encodeURIComponent(memberId)}`);
    if (seq !== membersQuickView.seq || activeTeamId !== membersQuickView.teamId) return;
    membersQuickView = { ...membersQuickView, detail, loading: false };
    panel.removeAttribute("aria-busy");
    renderMembersQuickView(detail);
  } catch (err) {
    if (seq !== membersQuickView.seq) return;
    const message = err instanceof Error ? err.message : String(err);
    membersQuickView = { ...membersQuickView, loading: false, error: message };
    panel.removeAttribute("aria-busy");
    renderMembersQuickViewError(message);
  }
}

document.getElementById("members-quick-panel")?.addEventListener("click", (event) => {
  const closeBtn = event.target.closest?.("[data-mqv-close]");
  if (closeBtn) {
    closeMembersQuickView();
    return;
  }
  const retryBtn = event.target.closest?.("[data-mqv-retry]");
  if (retryBtn) {
    if (membersQuickView.memberId) openMembersQuickView(membersQuickView.memberId);
    return;
  }
  const link = event.target.closest?.("[data-mqv-link]");
  if (!link) return;
  const memberId = membersQuickView.memberId || link.dataset.mqvMember;
  if (!memberId) return;
  const section = String(link.dataset.mqvLink || "chat");
  navigate(teamHash(`${memberBasePath()}/${encodeURIComponent(memberId)}/${section}`));
});

document.getElementById("members-mobile-select")?.addEventListener("change", (event) => {
  const memberId = String(event.target.value || "");
  if (!memberId) {
    closeMembersQuickView();
    return;
  }
  openMembersQuickView(memberId);
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (!membersQuickView.memberId) return;
  if (membersViewEl?.classList.contains("hidden")) return;
  closeMembersQuickView();
});

// 16b-members-quick-view.js — Members page 50% quick-view column: quick links, actions, and recent executions.

let membersQuickView = {
  teamId: "",
  memberId: "",
  detail: null,
  loading: false,
  error: "",
  seq: 0,
  openAppId: "",
};

/** Collapsed quick-view section keys; survives re-renders and member switches. */
const membersQuickViewCollapsed = new Set();

/** Tools this member is allowed to use for an assigned app (permission-gated). */
function membersQuickViewAppTools(app) {
  const declared = Array.isArray(app?.tools) ? app.tools.map(String) : [];
  const permissionTools = app?.assignment?.permissions?.tools;
  if (Array.isArray(permissionTools)) {
    const permissions = app?.assignment?.permissions;
    return declared.length
      ? declared.filter((toolId) => memberCapabilityAllowed(permissions, toolId))
      : [...new Set(permissionTools.map(String))];
  }
  return declared;
}

/** Actions (procedures) this member is allowed to run for an assigned app (permission-gated). */
function membersQuickViewAppActions(app) {
  const declared = Array.isArray(app?.procedures) ? app.procedures.map(String) : [];
  const permissionProcedures = app?.assignment?.permissions?.procedures;
  if (Array.isArray(permissionProcedures)) {
    const permissions = app?.assignment?.permissions;
    return declared.length
      ? declared.filter((procedureId) => memberCapabilityAllowed(permissions, procedureId))
      : [...new Set(permissionProcedures.map(String))];
  }
  return declared;
}

/** Friendly label/description for a tool or action id from the shared slash-action catalog. */
function membersQuickViewActionCatalogEntry(id, kind) {
  const override =
    typeof MEMBER_SLASH_ACTION_OVERRIDES !== "undefined"
      ? MEMBER_SLASH_ACTION_OVERRIDES[String(id || "")]
      : null;
  if (override) {
    return {
      label: override.label || (kind === "tool" ? memberAppsToolsLabelForTool(id) : memberAppsToolsLabelForProcedure(id)),
      description: override.description || "",
      prompt: override.prompt || "",
    };
  }
  return {
    label: kind === "tool" ? memberAppsToolsLabelForTool(id) : memberAppsToolsLabelForProcedure(id),
    description: "",
    prompt: "",
  };
}

/** Expanded tool nodes inside the quick-view app tree (keyed `${appId}:${toolId}`). Tools start collapsed. */
const membersQuickViewExpandedTools = new Set();

/** Pending prompt to prefill once the target member's chat page has rendered. */
let membersQuickViewPendingPrompt = null;

function membersQuickViewRunPendingPrompt(memberId) {
  const pending = membersQuickViewPendingPrompt;
  if (!pending || pending.memberId !== memberId) return;
  membersQuickViewPendingPrompt = null;
  const text = String(pending.prompt || "");
  if (!text.trim()) return;
  requestAnimationFrame(() => {
    const input = document.getElementById("mw-hero-input");
    if (!input) return;
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    if (typeof syncComposerSendReady === "function") {
      syncComposerSendReady(input, document.getElementById("mw-hero-send"));
    }
    input.focus();
    try {
      input.setSelectionRange(text.length, text.length);
    } catch {
      // ignore inputs that cannot hold a selection range
    }
  });
}

function membersQuickViewOpenActionPrompt(memberId, actionId, prompt) {
  if (!memberId) return;
  const text = String(prompt || "");
  if (!text.trim()) return;
  membersQuickViewPendingPrompt = { memberId, prompt: text };
  closeMembersQuickView();
  const target = teamHash(`${memberBasePath()}/${encodeURIComponent(memberId)}/chat`);
  if (currentPath() === target) {
    if (typeof showMember === "function") {
      showMember(memberId, "chat").catch((err) => toast(err.message, true));
    } else {
      membersQuickViewRunPendingPrompt(memberId);
    }
    return;
  }
  navigate(target);
}

function membersQuickViewActionLeafHtml(actionId, appName = "") {
  const meta = membersQuickViewActionCatalogEntry(actionId, "action");
  const fallbackPrompt = appName ? `${meta.label} with ${appName}: ` : `${meta.label}: `;
  const prompt = meta.prompt || fallbackPrompt;
  const memberId = membersQuickView.memberId || "";
  return `<li class="mqv-tree-leaf mqv-action-row" role="treeitem">
    <button type="button" class="mqv-action-btn" data-mqv-action="${escapeHtml(actionId)}" data-mqv-member="${escapeHtml(memberId)}" data-mqv-prompt="${escapeHtml(prompt)}" title="Ask ${escapeHtml(meta.label)} in chat">
      <span class="mqv-action-dot" aria-hidden="true"></span>
      <span class="mqv-action-copy">
        <span class="mqv-action-title">
          <strong>${escapeHtml(meta.label)}</strong>
          <span class="mqv-action-tag">Action</span>
        </span>
        ${meta.description ? `<span class="mqv-action-desc">${escapeHtml(meta.description)}</span>` : ""}
        <code>${escapeHtml(actionId)}</code>
      </span>
      <span class="mqv-action-go" aria-hidden="true">→</span>
    </button>
  </li>`;
}

function membersQuickViewAppToolNodeHtml(args) {
  const { appId, appName, toolId, actions, direct, depth } = args;
  const meta = membersQuickViewActionCatalogEntry(toolId, "tool");
  const nodeKey = `${appId}:${toolId}`;
  const expanded = membersQuickViewExpandedTools.has(nodeKey);
  const hasActions = actions.length > 0;
  const countLabel = `${actions.length} action${actions.length === 1 ? "" : "s"}`;
  const viaTitle = direct ? "" : ' title="Tool unlocked by an enabled action"';
  const copyHtml = `<span class="mqv-tool-copy">
    <strong>${escapeHtml(meta.label)}</strong>
    ${meta.description ? `<span class="mqv-tool-desc">${escapeHtml(meta.description)}</span>` : ""}
    <code>${escapeHtml(toolId)}</code>
  </span>`;
  if (!hasActions) {
    return `<div class="mqv-tree-node is-leaf" data-mqv-tree-tool="${escapeHtml(toolId)}" role="treeitem" aria-level="${depth}">
      <div class="mqv-tree-leaf mqv-tool-row">
        <span class="mqv-tool-dot" aria-hidden="true"></span>
        ${copyHtml}
      </div>
    </div>`;
  }
  return `<div class="mqv-tree-node${expanded ? "" : " is-collapsed"}${direct ? "" : " is-via-action"}" data-mqv-tree-tool="${escapeHtml(toolId)}" role="treeitem" aria-expanded="${expanded ? "true" : "false"}" aria-level="${depth}">
    <button type="button" class="mqv-tree-trigger" data-mqv-tree-toggle="${escapeHtml(nodeKey)}" aria-expanded="${expanded ? "true" : "false"}" aria-controls="${escapeHtml(`mqv-tree-${appId}-${toolId}`)}"${viaTitle}>
      <span class="mqv-tree-chevron" aria-hidden="true">▾</span>
      <span class="mqv-tool-dot" aria-hidden="true"></span>
      ${copyHtml}
      <span class="mqv-tree-count">${countLabel}</span>
    </button>
    <ul class="mqv-tree-children" id="${escapeHtml(`mqv-tree-${appId}-${toolId}`)}" role="group"${expanded ? "" : " hidden"}>${actions.map((actionId) => membersQuickViewActionLeafHtml(actionId, appName)).join("")}</ul>
  </div>`;
}

function membersQuickViewAppTreeHtml(selectedApp, accessibleTools, accessibleActions) {
  const appId = String(selectedApp.id || "");
  const appName = skillDisplayName(selectedApp);
  const declaredTools = Array.isArray(selectedApp.tools) ? selectedApp.tools.map(String) : [];
  const mappedToolIds = accessibleActions
    .map((actionId) =>
      typeof memberAppsToolsToolIdForProcedure === "function"
        ? memberAppsToolsToolIdForProcedure(actionId)
        : "",
    )
    .filter(Boolean);
  const toolIdSet = new Set([...accessibleTools, ...mappedToolIds]);
  const orderedToolIds = [
    ...declaredTools.filter((toolId) => toolIdSet.has(toolId)),
    ...[...toolIdSet].filter((toolId) => !declaredTools.includes(toolId)),
  ];
  const actionsByTool = new Map(orderedToolIds.map((toolId) => [toolId, []]));
  const otherActions = [];
  for (const actionId of accessibleActions) {
    const toolId =
      typeof memberAppsToolsToolForProcedure === "function"
        ? memberAppsToolsToolForProcedure(actionId, orderedToolIds)
        : "";
    if (toolId && actionsByTool.has(toolId)) actionsByTool.get(toolId).push(actionId);
    else otherActions.push(actionId);
  }
  const directTools = new Set(accessibleTools);
  const nodesHtml = orderedToolIds
    .map((toolId) =>
      membersQuickViewAppToolNodeHtml({
        appId,
        appName,
        toolId,
        actions: actionsByTool.get(toolId) || [],
        direct: directTools.has(toolId),
        depth: 1,
      }),
    )
    .join("");
  const otherKey = `${appId}:__other__`;
  const otherExpanded = membersQuickViewExpandedTools.has(otherKey);
  const otherHtml = otherActions.length
    ? `<div class="mqv-tree-node mqv-tree-other${otherExpanded ? "" : " is-collapsed"}" data-mqv-tree-other="true" role="treeitem" aria-expanded="${otherExpanded ? "true" : "false"}" aria-level="1">
        <button type="button" class="mqv-tree-trigger" data-mqv-tree-toggle="${escapeHtml(otherKey)}" aria-expanded="${otherExpanded ? "true" : "false"}">
          <span class="mqv-tree-chevron" aria-hidden="true">▾</span>
          <span class="mqv-tool-dot is-other" aria-hidden="true"></span>
          <span class="mqv-tool-copy">
            <strong>Other actions</strong>
            <span class="mqv-tool-desc">Actions without a directly assigned tool</span>
          </span>
          <span class="mqv-tree-count">${otherActions.length} action${otherActions.length === 1 ? "" : "s"}</span>
        </button>
        <ul class="mqv-tree-children" role="group"${otherExpanded ? "" : " hidden"}>${otherActions.map((actionId) => membersQuickViewActionLeafHtml(actionId, appName)).join("")}</ul>
      </div>`
    : "";
  if (!nodesHtml && !otherHtml) {
    return `<p class="mqv-tool-empty">No tools or actions are enabled for this member.</p>`;
  }
  return `<div class="mqv-app-tree" role="tree" aria-label="${escapeHtml(appName)} tools and actions">${nodesHtml}${otherHtml}</div>`;
}

function membersQuickViewAppsHtml(apps, memberId) {
  if (!apps.length) {
    return `<p class="mqv-empty">No apps connected yet. Open Apps &amp; tools to connect one.</p>`;
  }
  const activeAppId =
    membersQuickView.openAppId && apps.some((app) => app.id === membersQuickView.openAppId)
      ? membersQuickView.openAppId
      : String(apps[0]?.id || "");
  const tabsHtml = apps
    .map((app) => {
      const label = skillDisplayName(app);
      const accessCount = membersQuickViewAppTools(app).length;
      const active = app.id === activeAppId;
      return `<button type="button" role="tab" class="team-settings-tab mqv-app-tab${active ? " is-active" : ""}" data-mqv-app="${escapeHtml(app.id)}" data-mqv-member="${escapeHtml(memberId)}" aria-selected="${active ? "true" : "false"}" aria-controls="mqv-app-panel" title="Show tools and actions for ${escapeHtml(label)}">
        <span class="mqv-app-tab-label">${escapeHtml(label)}</span>
        <span class="mqv-app-tab-count" title="${accessCount} tool${accessCount === 1 ? "" : "s"} accessible">${accessCount}</span>
      </button>`;
    })
    .join("");
  const tabs = `<div class="team-settings-tabbar mqv-app-tabs" role="tablist" aria-label="Apps assigned to this member">${tabsHtml}</div>`;
  const selectedApp = apps.find((app) => app.id === activeAppId) || null;
  if (!selectedApp) {
    return tabs;
  }
  const appName = skillDisplayName(selectedApp);
  const declaredToolCount = Array.isArray(selectedApp.tools) ? selectedApp.tools.length : 0;
  const declaredActionCount = Array.isArray(selectedApp.procedures) ? selectedApp.procedures.length : 0;
  const accessibleTools = membersQuickViewAppTools(selectedApp);
  const accessibleActions = membersQuickViewAppActions(selectedApp);
  return `${tabs}
    <div class="mqv-app-tools" id="mqv-app-panel" role="tabpanel" aria-label="${escapeHtml(appName)} tools and actions" data-mqv-app-tools="${escapeHtml(selectedApp.id)}">
      <div class="mqv-app-tools-head">
        <div>
          <strong>${escapeHtml(appName)} tools &amp; actions</strong>
          <span class="meta">${accessibleTools.length} of ${declaredToolCount || accessibleTools.length} tool${
            (declaredToolCount || accessibleTools.length) === 1 ? "" : "s"
          } · ${accessibleActions.length} of ${declaredActionCount || accessibleActions.length} action${
            (declaredActionCount || accessibleActions.length) === 1 ? "" : "s"
          } accessible to this member</span>
        </div>
        <button type="button" class="mqv-text-link" data-mqv-open-app="${escapeHtml(selectedApp.id)}" data-mqv-member="${escapeHtml(memberId)}">Open dashboard →</button>
      </div>
      ${membersQuickViewAppTreeHtml(selectedApp, accessibleTools, accessibleActions)}
    </div>`;
}

function membersQuickViewSectionHtml(args) {
  const key = String(args.key || "");
  const bodyId = `mqv-section-${key}`;
  const collapsed = membersQuickViewCollapsed.has(key);
  const actionHtml = args.action
    ? `<button type="button" class="mqv-text-link" data-mqv-link="${escapeHtml(args.action.section)}" data-mqv-member="${escapeHtml(args.memberId)}">${escapeHtml(args.action.label)}</button>`
    : "";
  return `
    <div class="mqv-section${collapsed ? " is-collapsed" : ""}" data-mqv-section="${escapeHtml(key)}">
      <div class="mqv-section-head">
        <button type="button" class="mqv-section-toggle" data-mqv-toggle="${escapeHtml(key)}" aria-expanded="${collapsed ? "false" : "true"}" aria-controls="${escapeHtml(bodyId)}">
          <span class="mqv-section-chevron" aria-hidden="true">▾</span>
          <h4>${escapeHtml(args.title)}</h4>
        </button>
        ${actionHtml}
      </div>
      <div class="mqv-section-body" id="${escapeHtml(bodyId)}"${collapsed ? " hidden" : ""}>${args.body}</div>
    </div>`;
}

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
    openAppId: "",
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
        <span class="member-avatar mqv-avatar ${memberToneClass(member)}" aria-hidden="true">${escapeHtml(avatar)}</span>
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
  const rawChats = Array.isArray(detail?.chats) ? detail.chats : [];
  const isExecChat =
    typeof isExecutionChat === "function"
      ? isExecutionChat
      : (chat) =>
          Boolean(chat?.execution_id) ||
          ["workflow", "webhook"].includes(String(chat?.source || "").toLowerCase());
  const recentChats = rawChats
    .filter((chat) => !isExecChat(chat))
    .sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")))
    .slice(0, 5);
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
  const appsHtml = membersQuickViewAppsHtml(apps, memberId);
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
  const chatsHtml = recentChats.length
    ? `<div class="mqv-list">${recentChats
        .map((chat) => {
          const title = chat.title || "Untitled chat";
          const count = Number(chat.message_count);
          const countLabel = Number.isFinite(count) && count > 0
            ? `${count} message${count === 1 ? "" : "s"}`
            : "Conversation";
          const when = formatRelativeWhen(chat.updated_at);
          const meta = when ? `${countLabel} · ${when}` : countLabel;
          return `
            <button type="button" class="mqv-row mqv-chat-row" data-mqv-chat="${escapeHtml(chat.id)}" data-mqv-member="${escapeHtml(memberId)}" title="Open chat: ${escapeHtml(title)}">
              <span class="mqv-row-main">
                <strong class="mqv-chat-title">${escapeHtml(title)}</strong>
                <span class="meta">${escapeHtml(meta)}</span>
              </span>
              <span class="mqv-chevron" aria-hidden="true">→</span>
            </button>`;
        })
        .join("")}</div>`
    : `<p class="mqv-empty">No chats yet. Start a conversation with ${escapeHtml(name)}.</p>`;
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
        <span class="member-avatar mqv-avatar ${memberToneClass(e)}" aria-hidden="true">${escapeHtml(avatar)}</span>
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

    <p class="mqv-activity"><span class="mqv-dot" aria-hidden="true"></span><span>${escapeHtml(
      membersQuickViewLastActivityText(summary || e),
    )}</span></p>

    <div class="mqv-actions">
      <button type="button" class="primary mqv-primary" data-mqv-link="chat" data-mqv-member="${escapeHtml(memberId)}">Chat with ${escapeHtml(name)}</button>
      <button type="button" class="ghost" data-mqv-link="workflows" data-mqv-member="${escapeHtml(memberId)}">Run a workflow</button>
      <button type="button" class="ghost" data-mqv-link="settings" data-mqv-member="${escapeHtml(memberId)}">Settings</button>
    </div>

    ${membersQuickViewSectionHtml({
      key: "quick-links",
      title: "Quick links",
      memberId,
      body: `<div class="mqv-links">${linksHtml}</div>`,
    })}

    ${membersQuickViewSectionHtml({
      key: "recent-chats",
      title: "Recent chats",
      memberId,
      action: { section: "chat", label: "View all →" },
      body: chatsHtml,
    })}

    ${membersQuickViewSectionHtml({
      key: "apps",
      title: "Apps & tools",
      memberId,
      action: { section: "apps", label: "Manage →" },
      body: appsHtml,
    })}

    ${membersQuickViewSectionHtml({
      key: "executions",
      title: "Recent executions",
      memberId,
      action: { section: "executions", label: "View all →" },
      body: executionsHtml,
    })}

    ${membersQuickViewSectionHtml({
      key: "workflows",
      title: "Workflows",
      memberId,
      action: { section: "workflows", label: "View all →" },
      body: workflowsHtml,
    })}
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
  membersQuickViewExpandedTools.clear();
  const seq = membersQuickView.seq + 1;
  membersQuickView = {
    teamId: activeTeamId,
    memberId,
    detail: null,
    loading: true,
    error: "",
    seq,
    openAppId: "",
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
  const toggle = event.target.closest?.("[data-mqv-toggle]");
  if (toggle) {
    const key = String(toggle.dataset.mqvToggle || "");
    const section = toggle.closest(".mqv-section");
    if (!section) return;
    const collapsed = !section.classList.contains("is-collapsed");
    section.classList.toggle("is-collapsed", collapsed);
    toggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
    const body = section.querySelector(".mqv-section-body");
    if (body) body.hidden = collapsed;
    if (collapsed) membersQuickViewCollapsed.add(key);
    else membersQuickViewCollapsed.delete(key);
    return;
  }
  const treeToggle = event.target.closest?.("[data-mqv-tree-toggle]");
  if (treeToggle) {
    const node = treeToggle.closest(".mqv-tree-node");
    if (!node) return;
    const key = String(treeToggle.dataset.mqvTreeToggle || "");
    const expand = node.classList.contains("is-collapsed");
    node.classList.toggle("is-collapsed", !expand);
    node.setAttribute("aria-expanded", expand ? "true" : "false");
    treeToggle.setAttribute("aria-expanded", expand ? "true" : "false");
    const children = node.querySelector(".mqv-tree-children");
    if (children) children.hidden = !expand;
    if (expand) membersQuickViewExpandedTools.add(key);
    else membersQuickViewExpandedTools.delete(key);
    return;
  }
  const actionBtn = event.target.closest?.("[data-mqv-action]");
  if (actionBtn) {
    const memberId = membersQuickView.memberId || actionBtn.dataset.mqvMember || "";
    membersQuickViewOpenActionPrompt(
      memberId,
      String(actionBtn.dataset.mqvAction || ""),
      String(actionBtn.dataset.mqvPrompt || ""),
    );
    return;
  }
  const appBtn = event.target.closest?.("[data-mqv-app]");
  if (appBtn) {
    const appId = String(appBtn.dataset.mqvApp || "");
    if (!appId) return;
    membersQuickView = { ...membersQuickView, openAppId: appId };
    if (membersQuickView.detail) renderMembersQuickView(membersQuickView.detail);
    return;
  }
  const openAppBtn = event.target.closest?.("[data-mqv-open-app]");
  if (openAppBtn) {
    const memberId = membersQuickView.memberId || openAppBtn.dataset.mqvMember;
    const appId = String(openAppBtn.dataset.mqvOpenApp || "");
    if (!memberId || !appId || typeof memberAppsToolsAppPath !== "function") return;
    closeMembersQuickView();
    navigate(teamHash(memberAppsToolsAppPath(memberId, appId)));
    return;
  }
  const chatBtn = event.target.closest?.("[data-mqv-chat]");
  if (chatBtn) {
    const memberId = membersQuickView.memberId || chatBtn.dataset.mqvMember;
    const chatId = String(chatBtn.dataset.mqvChat || "");
    if (!memberId || !chatId) return;
    closeMembersQuickView();
    navigate(teamHash(`${memberBasePath()}/${encodeURIComponent(memberId)}/chat/${encodeURIComponent(chatId)}`));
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
  closeMembersQuickView();
  navigate(teamHash(`${memberBasePath()}/${encodeURIComponent(memberId)}/chat`));
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (!membersQuickView.memberId) return;
  if (membersViewEl?.classList.contains("hidden")) return;
  closeMembersQuickView();
});

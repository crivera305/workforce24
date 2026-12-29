// 28-member-home-dashboard.js — Member Home dashboard mirroring the Agents app Home overview.
// Renders the agent header, task composer starters, stat cards, recent activity, and quick navigation.

function memberHomeDashboardMember() {
  const detail =
    memberDetailCache && memberDetailCache.member?.id === activeMemberId ? memberDetailCache : null;
  if (detail?.member) return detail.member;
  return (state?.members || []).find((m) => m.id === activeMemberId) || null;
}

function memberHomeDashboardPromptCandidates() {
  const pool =
    typeof memberPromptPickerProactivityEligiblePrompts === "function"
      ? memberPromptPickerProactivityEligiblePrompts()
      : typeof MEMBER_PROACTIVITY_PROMPTS !== "undefined"
        ? MEMBER_PROACTIVITY_PROMPTS
        : [];
  if (!Array.isArray(pool) || !pool.length) return [];
  const category =
    typeof memberPromptPickerMemberCategory === "function" ? memberPromptPickerMemberCategory() : "";
  const tailored = category ? pool.filter((item) => item && item.category === category) : [];
  const base = (tailored.length ? tailored : pool).slice();
  base.sort(
    (a, b) =>
      Number(Boolean(b.recommended)) - Number(Boolean(a.recommended)) ||
      String(a.title || "").localeCompare(String(b.title || "")),
  );
  return base.filter((item) => item && item.prompt).slice(0, 3);
}

function memberHomeDashboardStatsHtml(detail, name) {
  const memberId = activeMemberId;
  const apps = Array.isArray(detail?.apps) ? detail.apps : [];
  const sameMember = mwAgentPanelState.memberId === memberId;
  const schedules = sameMember ? mwAgentPanelState.schedules : null;
  const memories = sameMember ? mwAgentPanelState.memories : null;
  const chats = Array.isArray(memberChatsCache) ? memberChatsCache : [];
  const executions = chats.filter((chat) => isExecutionChat(chat)).length;
  const conversations = chats.length - executions;

  const automationValue =
    schedules === null
      ? "—"
      : `${schedules.filter((item) => item.enabled).length}<small> of ${schedules.length}</small>`;
  const automationSub =
    schedules === null
      ? "Checking automations…"
      : schedules.length
        ? "Run on the workspace scheduler"
        : "No automations yet";
  const brainValue = memories === null ? "—" : String(memories.length);
  const brainSub = memories === null ? "Loading Brain memory…" : "Shared with every agent";

  return `
    <button type="button" class="mw-home-stat" data-mw-home-goto="apps">
      <span class="mw-home-stat-label">Apps allowed</span>
      <span class="mw-home-stat-value">${apps.length}</span>
      <span class="mw-home-stat-sub">${apps.length ? "Allowed for this agent" : "Connect apps to unlock actions"}</span>
    </button>
    <button type="button" class="mw-home-stat" data-mw-home-goto="scheduler">
      <span class="mw-home-stat-label">Automations on</span>
      <span class="mw-home-stat-value">${automationValue}</span>
      <span class="mw-home-stat-sub">${automationSub}</span>
    </button>
    <button type="button" class="mw-home-stat" data-mw-home-goto="memory">
      <span class="mw-home-stat-label">Brain items</span>
      <span class="mw-home-stat-value">${brainValue}</span>
      <span class="mw-home-stat-sub">${brainSub}</span>
    </button>
    <button type="button" class="mw-home-stat" data-mw-home-goto="chat">
      <span class="mw-home-stat-label">Conversations</span>
      <span class="mw-home-stat-value">${chats.length}</span>
      <span class="mw-home-stat-sub">${
        chats.length
          ? `${conversations} chat${conversations === 1 ? "" : "s"} · ${executions} execution${executions === 1 ? "" : "s"}`
          : `Start a chat with ${escapeHtml(name)}`
      }</span>
    </button>`;
}

function memberHomeDashboardActivityHtml(name) {
  const chats = Array.isArray(memberChatsCache) ? memberChatsCache : [];
  const recent = chats
    .slice()
    .sort((a, b) => String(b?.updated_at || "").localeCompare(String(a?.updated_at || "")))
    .slice(0, 5);
  if (!recent.length) {
    return `<li class="mw-home-activity-empty">
      <span class="mw-home-act-dot" aria-hidden="true"></span>
      <span>Nothing yet — ask ${escapeHtml(name)} a question or run an automation.<span class="mw-home-act-time">Now</span></span>
    </li>`;
  }
  return recent
    .map((chat) => {
      const id = escapeHtml(chat?.id || "");
      const title = escapeHtml(chat?.title || "Chat");
      const when = escapeHtml(
        (typeof formatRelativeWhen === "function" ? formatRelativeWhen(chat?.updated_at) : "") ||
          (typeof formatDate === "function" ? formatDate(chat?.updated_at) : "") ||
          "Now",
      );
      const isExec = isExecutionChat(chat);
      return `<li>
        <button type="button" class="mw-home-act-item" data-open-chat="${id}">
          <span class="mw-home-act-dot${isExec ? " is-exec" : ""}" aria-hidden="true"></span>
          <span class="mw-home-act-copy">
            <span class="mw-home-act-title">${title}</span>
            <span class="mw-home-act-time">${when}</span>
          </span>
        </button>
      </li>`;
    })
    .join("");
}

function memberHomeRunStatusInfo(status) {
  const map = {
    completed: { label: "Completed", tone: "is-ok" },
    succeeded: { label: "Completed", tone: "is-ok" },
    success: { label: "Completed", tone: "is-ok" },
    failed: { label: "Failed", tone: "is-fail" },
    error: { label: "Failed", tone: "is-fail" },
    running: { label: "Running", tone: "is-active" },
    queued: { label: "Queued", tone: "is-active" },
    pending: { label: "Queued", tone: "is-active" },
    waiting_approval: { label: "Waiting for approval", tone: "is-active" },
    rejected: { label: "Rejected", tone: "is-fail" },
    cancelled: { label: "Cancelled", tone: "" },
    canceled: { label: "Cancelled", tone: "" },
  };
  const key = String(status || "").trim().toLowerCase();
  if (map[key]) return map[key];
  const raw = String(status || "").trim();
  return {
    label: raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : "Unknown",
    tone: "",
  };
}

let memberHomeExecutionsState = {
  memberId: "",
  loading: false,
  loaded: false,
  token: 0,
  executions: [],
};

function memberHomeExecutionsLoading() {
  return Boolean(
    memberHomeExecutionsState.memberId === activeMemberId &&
      memberHomeExecutionsState.loading &&
      !memberHomeExecutionsState.loaded,
  );
}

function memberHomeExecutionSource() {
  if (
    memberHomeExecutionsState.memberId === activeMemberId &&
    memberHomeExecutionsState.loaded &&
    Array.isArray(memberHomeExecutionsState.executions)
  ) {
    return memberHomeExecutionsState.executions;
  }
  if (Array.isArray(memberExecutionsCache) && memberExecutionsCache.length) {
    return memberExecutionsCache;
  }
  const detail =
    memberDetailCache && memberDetailCache.member?.id === activeMemberId ? memberDetailCache : null;
  return Array.isArray(detail?.executions) ? detail.executions : [];
}

async function loadMemberHomeExecutions(memberId = activeMemberId, { force = false } = {}) {
  if (!memberId || typeof api !== "function") return;
  const state = memberHomeExecutionsState;
  const sameMember = state.memberId === memberId;
  if (sameMember && state.loading) return;
  if (sameMember && state.loaded && !force) return;
  if (!sameMember) {
    state.memberId = memberId;
    state.loaded = false;
    state.executions = [];
  }
  const token = ++state.token;
  state.loading = true;
  renderMemberHomeExecutions();
  try {
    const payload = await api(`/api/members/${encodeURIComponent(memberId)}/executions`);
    if (token !== state.token || state.memberId !== memberId || memberId !== activeMemberId) return;
    const items = Array.isArray(payload?.executions) ? payload.executions : [];
    state.executions = items;
    state.loaded = true;
    state.loading = false;
    memberExecutionsCache = items;
    renderMemberHomeExecutions();
  } catch (err) {
    if (token !== state.token || state.memberId !== memberId) return;
    state.executions = Array.isArray(state.executions) ? state.executions : [];
    state.loaded = true;
    state.loading = false;
    console.warn("[member-home] failed to load executions:", err);
    renderMemberHomeExecutions();
  }
}

function memberHomeRecentRuns(executions, limit = 5) {
  const sorted = (Array.isArray(executions) ? executions : [])
    .filter((ex) => ex && ex.id)
    .slice()
    .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  return limit > 0 ? sorted.slice(0, limit) : sorted;
}

function memberHomeScheduleState() {
  const sameMember =
    typeof mwAgentPanelState !== "undefined" && mwAgentPanelState.memberId === activeMemberId;
  if (!sameMember) return { loaded: false, items: [] };
  const items = Array.isArray(mwAgentPanelState.schedules) ? mwAgentPanelState.schedules : null;
  return { loaded: Boolean(items), items: items || [] };
}

function memberHomeUpcomingRuns(schedules, nowMs = Date.now()) {
  return (Array.isArray(schedules) ? schedules : [])
    .filter((sch) => sch && sch.enabled)
    .map((sch) => {
      const nextMs = Date.parse(String(sch.next_run_at || ""));
      if (!Number.isFinite(nextMs)) return null;
      return { schedule: sch, nextMs, overdue: nextMs <= nowMs };
    })
    .filter(Boolean)
    .sort((a, b) => a.nextMs - b.nextMs);
}

function memberHomeExecutionTitle(ex) {
  const name = String(ex?.workflow_name || "").trim();
  if (name) return name;
  const workflowId = String(ex?.workflow_id || "").trim();
  if (workflowId && typeof workflowLabel === "function") {
    const labeled = workflowLabel(workflowId);
    if (labeled) return labeled;
  }
  return workflowId || String(ex?.id || "Workflow");
}

function memberHomeExecutionMeta(ex) {
  const parts = [];
  const when = typeof formatRelativeWhen === "function" ? formatRelativeWhen(ex?.created_at) : "";
  if (when) parts.push(when);
  const duration = typeof formatExecDuration === "function" ? formatExecDuration(ex?.duration_ms) : "";
  if (duration && duration !== "—") parts.push(duration);
  const steps = typeof formatExecSteps === "function" ? formatExecSteps(ex?.steps) : "";
  if (steps && steps !== "—") {
    const [count, ...notes] = steps.split(" · ");
    parts.push(`${count} steps`, ...notes);
  }
  return parts.join(" · ");
}

function memberHomeScheduleTitle(sch) {
  const name = String(sch?.name || "").trim();
  const workflowId = String(sch?.workflow_id || "").trim();
  if (name && name !== workflowId) return name;
  const labeled =
    typeof scheduleWorkflowLabel === "function" ? scheduleWorkflowLabel(sch) : "";
  if (labeled && labeled !== "—") return labeled;
  if (workflowId && typeof workflowLabel === "function") {
    const fallback = workflowLabel(workflowId);
    if (fallback) return fallback;
  }
  return workflowId || name || "Automation";
}

function memberHomeScheduleCadence(sch) {
  if (typeof formatDashScheduleCadence === "function") return formatDashScheduleCadence(sch);
  return sch?.mode === "once" ? "One-time" : "Recurring";
}

function memberHomeRecentRunsHtml(runs) {
  if (!runs.length) {
    return `<p class="mw-home-list-empty">No runs yet. Workflow, automation, and webhook runs will appear here.</p>`;
  }
  return runs
    .map((ex) => {
      const status = memberHomeRunStatusInfo(ex.status);
      const meta = memberHomeExecutionMeta(ex);
      return `<button type="button" class="mw-home-run-item" data-execution-id="${escapeHtml(ex.id)}" title="Open execution ${escapeHtml(ex.id)}">
        <span class="mw-home-run-dot${status.tone ? ` ${status.tone}` : ""}" aria-hidden="true"></span>
        <span class="mw-home-run-copy">
          <span class="mw-home-run-top">
            <strong class="mw-home-run-title">${escapeHtml(memberHomeExecutionTitle(ex))}</strong>
            <span class="mw-home-run-status${status.tone ? ` ${status.tone}` : ""}">${escapeHtml(status.label)}</span>
          </span>
          <span class="mw-home-run-meta">${escapeHtml(meta || ex.id || "")}</span>
        </span>
      </button>`;
    })
    .join("");
}

function memberHomeUpcomingRunsHtml(schedState, upcoming, nowMs) {
  if (!schedState.loaded) {
    return `<p class="mw-home-list-empty">Loading automations…</p>`;
  }
  if (!upcoming.length) {
    const paused = schedState.items.filter((sch) => sch && !sch.enabled).length;
    if (paused) {
      return `<p class="mw-home-list-empty">All ${paused} automation${paused === 1 ? " is" : "s are"} paused. Resume one in Automations to see when it runs next.</p>`;
    }
    return `<p class="mw-home-list-empty">Nothing scheduled yet. Create an automation to see what runs next here.</p>`;
  }
  const visible = upcoming.slice(0, 5);
  const hidden = upcoming.length - visible.length;
  const rows = visible
    .map(({ schedule: sch, nextMs, overdue }) => {
      const timeLabel = overdue ? "Due now" : formatDashRunTime(nextMs, new Date(nowMs));
      const countdown = overdue ? "next check" : formatDashRunCountdown(nextMs, nowMs);
      const cadence = memberHomeScheduleCadence(sch);
      const lastWhen = typeof formatRelativeWhen === "function" ? formatRelativeWhen(sch.last_run_at) : "";
      const lastStatus = sch.last_status ? memberHomeRunStatusInfo(sch.last_status).label.toLowerCase() : "";
      const meta = [cadence, lastWhen ? `last ${lastStatus || "run"} ${lastWhen}` : ""]
        .filter(Boolean)
        .join(" · ");
      return `<button type="button" class="mw-home-next-item${overdue ? " is-overdue" : ""}" data-mw-home-goto="scheduler" title="Open automations">
        <span class="mw-home-next-time">
          <strong>${escapeHtml(timeLabel)}</strong>
          <span class="mw-home-next-countdown">${escapeHtml(countdown)}</span>
        </span>
        <span class="mw-home-next-copy">
          <strong class="mw-home-next-title">${escapeHtml(memberHomeScheduleTitle(sch))}</strong>
          <span class="mw-home-next-meta">${escapeHtml(meta)}</span>
        </span>
      </button>`;
    })
    .join("");
  const more =
    hidden > 0
      ? `<p class="mw-home-list-more">+${hidden} more automation${hidden === 1 ? "" : "s"}</p>`
      : "";
  return rows + more;
}

function renderMemberHomeExecutions() {
  const summaryEl = document.getElementById("mw-home-execs-summary");
  const runsEl = document.getElementById("mw-home-recent-runs");
  const nextEl = document.getElementById("mw-home-next-runs");
  if (!summaryEl && !runsEl && !nextEl) return;

  const executions = memberHomeExecutionSource();
  const loadingRuns = memberHomeExecutionsLoading();
  const recent = memberHomeRecentRuns(executions, 5);
  const schedState = memberHomeScheduleState();
  const nowMs = Date.now();
  const upcoming = memberHomeUpcomingRuns(schedState.items, nowMs);

  if (summaryEl) {
    const parts = [];
    const running = executions.filter((ex) =>
      ["running", "queued", "pending"].includes(String(ex?.status || "").toLowerCase()),
    ).length;
    if (recent[0]) {
      const status = memberHomeRunStatusInfo(recent[0].status);
      const when = typeof formatRelativeWhen === "function" ? formatRelativeWhen(recent[0].created_at) : "";
      parts.push(`Last run ${when || "recently"}${status.label ? ` · ${status.label}` : ""}`);
    } else {
      parts.push(loadingRuns ? "Loading runs…" : "No runs yet");
    }
    if (running) parts.unshift(`${running} running`);
    if (schedState.loaded) {
      if (upcoming[0]) {
        parts.push(
          upcoming[0].overdue
            ? "Next run due now"
            : `Next ${formatDashRunCountdown(upcoming[0].nextMs, nowMs)}`,
        );
      } else {
        const paused = schedState.items.filter((sch) => sch && !sch.enabled).length;
        parts.push(paused ? `${paused} paused` : "No automations scheduled");
      }
    } else {
      parts.push("Loading automations…");
    }
    summaryEl.textContent = parts.join(" · ");
  }

  if (runsEl) {
    runsEl.innerHTML =
      loadingRuns && !recent.length
        ? `<p class="mw-home-list-empty">Loading runs…</p>`
        : memberHomeRecentRunsHtml(recent);
  }
  if (nextEl) nextEl.innerHTML = memberHomeUpcomingRunsHtml(schedState, upcoming, nowMs);
  void loadMemberHomeExecutions(activeMemberId);
}

function renderMemberHomeDashboard() {
  const host = document.getElementById("mw-home-dashboard");
  if (!host) return;
  const member = memberHomeDashboardMember();
  if (!member || !activeMemberId) return;
  const detail =
    memberDetailCache && memberDetailCache.member?.id === activeMemberId ? memberDetailCache : null;
  const name = member.name || "Agent";
  const description = String(member.description || detail?.instructions || "").trim();

  const title = document.getElementById("mw-hero-title");
  if (title) title.innerHTML = `What can ${escapeHtml(name)} <em>help you with?</em>`;
  const sub = document.getElementById("mw-home-sub");
  if (sub) {
    sub.textContent =
      description || `Run a task, review recent work, or jump into ${name}’s apps, Brain, and automations.`;
  }
  const composerLabel = document.getElementById("mw-home-composer-label");
  if (composerLabel) composerLabel.textContent = `Ask ${name}`;
  const input = document.getElementById("mw-hero-input");
  if (input && !input.placeholder.includes(name)) {
    const appNames = (detail?.apps || [])
      .map((app) => (typeof skillDisplayName === "function" ? skillDisplayName(app) : app?.name))
      .filter(Boolean);
    input.placeholder = appNames.length
      ? `Ask ${name} to run a task, use ${appNames.slice(0, 3).join(", ")}, or inspect workspace…`
      : `Ask ${name} to run a task, answer a question, or inspect workspace…`;
  }

  const stats = document.getElementById("mw-home-stats");
  if (stats) stats.innerHTML = memberHomeDashboardStatsHtml(detail, name);
  const activity = document.getElementById("mw-home-activity");
  if (activity) activity.innerHTML = memberHomeDashboardActivityHtml(name);

  const chips = document.getElementById("mw-home-try-chips");
  if (chips) {
    const candidates = memberHomeDashboardPromptCandidates();
    chips.hidden = !candidates.length;
    chips.innerHTML = candidates.length
      ? `<span class="mw-home-try-label">Prompt Library:</span>${candidates
          .map(
            (item) =>
              `<button type="button" class="mw-home-try-chip" data-mw-home-prompt="${escapeHtml(item.prompt)}" title="${escapeHtml(item.prompt)}">${escapeHtml(item.title || item.prompt)}</button>`,
          )
          .join("")}<button type="button" class="mw-home-try-chip mw-home-try-more" data-mw-home-more-prompts>More</button>`
      : "";
  }
  renderMemberHomeExecutions();
}

function memberPromptLibraryModalPool() {
  return typeof memberPromptPickerProactivityEligiblePrompts === "function"
    ? memberPromptPickerProactivityEligiblePrompts()
    : typeof MEMBER_PROACTIVITY_PROMPTS !== "undefined"
      ? MEMBER_PROACTIVITY_PROMPTS
      : [];
}

function memberPromptLibraryModalAppName(appId) {
  return typeof memberPromptPickerAppName === "function"
    ? memberPromptPickerAppName(appId)
    : String(appId || "");
}

function memberPromptLibraryModalPrompts(query = "") {
  const tokens = String(query || "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (!tokens.length) return memberPromptLibraryModalPool().slice();
  return memberPromptLibraryModalPool().filter((item) => {
    const apps = Array.isArray(item?.apps) ? item.apps : [];
    const appNames = apps.map(memberPromptLibraryModalAppName);
    const haystack = [
      item?.title,
      item?.prompt,
      item?.category,
      ...(Array.isArray(item?.tags) ? item.tags : []),
      ...apps,
      ...appNames,
    ]
      .join(" ")
      .toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}

function memberPromptLibraryModalFilters(backdrop) {
  return {
    query: backdrop?.querySelector("#mw-prompt-modal-search")?.value || "",
    category: backdrop?.querySelector("#mw-prompt-modal-category")?.value || "all",
    app: backdrop?.querySelector("#mw-prompt-modal-app")?.value || "all",
    sort: backdrop?.querySelector("#mw-prompt-modal-sort")?.value || "recommended",
  };
}

function memberPromptLibraryModalBadgesHtml(item) {
  const apps = (Array.isArray(item.apps) ? item.apps : [])
    .map(
      (appId) =>
        `<span class="mw-prompt-modal-badge">${escapeHtml(memberPromptLibraryModalAppName(appId))}</span>`,
    )
    .join("");
  return `${item.recommended ? `<span class="mw-prompt-modal-badge is-rec">Recommended</span>` : ""}
    ${item.category ? `<span class="mw-prompt-modal-badge">${escapeHtml(item.category)}</span>` : ""}
    ${apps}`;
}

function memberPromptLibraryModalPreviewItem(options) {
  const preview =
    options && typeof options === "object"
      ? options.preview && typeof options.preview === "object"
        ? options.preview
        : options
      : null;
  if (!preview) return null;
  const promptId = String(preview.promptId || "").trim();
  const promptText = String(preview.prompt || "").trim();
  const title = String(preview.title || "").trim();
  if (!promptId && !promptText) return null;
  const prompts = typeof MEMBER_PROACTIVITY_PROMPTS !== "undefined" ? MEMBER_PROACTIVITY_PROMPTS : [];
  const libraryItem = promptId ? prompts.find((entry) => entry.id === promptId) : null;
  if (libraryItem) return { ...libraryItem, title: title || libraryItem.title };
  if (!promptText) return null;
  return {
    id: promptId,
    title: title || "Prompt",
    prompt: promptText,
    category: "Suggested",
    tags: [],
    apps: [],
  };
}

function memberPromptLibraryModalFeaturedHtml(item) {
  if (!item) return "";
  return `<section class="mw-prompt-modal-featured" data-mw-prompt-modal-featured aria-label="Suggested prompt">
    <p class="mw-prompt-modal-featured-kicker">Suggested prompt</p>
    <div class="mw-prompt-modal-item-head">
      <strong>${escapeHtml(item.title || "Prompt")}</strong>
      <span class="mw-prompt-modal-badges">${memberPromptLibraryModalBadgesHtml(item)}</span>
    </div>
    <p class="mw-prompt-modal-featured-text">${escapeHtml(item.prompt || "")}</p>
    <div class="mw-prompt-modal-featured-actions">
      <button type="button" class="primary" data-mw-prompt-modal-schedule="${escapeHtml(item.id || "")}" data-mw-prompt-modal-title="${escapeHtml(item.title || "Prompt")}" data-mw-prompt-modal-prompt="${escapeHtml(item.prompt || "")}">Schedule automation</button>
      <button type="button" class="ghost" data-mw-prompt-modal-use="${escapeHtml(item.prompt || "")}">Use in chat</button>
    </div>
  </section>`;
}

function memberPromptLibraryModalMatches(backdrop) {
  const { query, category, app, sort } = memberPromptLibraryModalFilters(backdrop);
  const items = memberPromptLibraryModalPrompts(query).filter((item) => {
    if (category !== "all" && item.category !== category) return false;
    if (app !== "all" && !(Array.isArray(item.apps) && item.apps.includes(app))) return false;
    return true;
  });
  if (sort === "title") {
    items.sort((a, b) => String(a.title || "").localeCompare(String(b.title || "")));
  } else if (sort === "category") {
    items.sort(
      (a, b) =>
        String(a.category || "").localeCompare(String(b.category || "")) ||
        String(a.title || "").localeCompare(String(b.title || "")),
    );
  } else {
    items.sort(
      (a, b) =>
        Number(Boolean(b.recommended)) - Number(Boolean(a.recommended)) ||
        String(a.title || "").localeCompare(String(b.title || "")),
    );
  }
  return items;
}

function renderMemberPromptLibraryModalResults(backdrop) {
  const list = backdrop?.querySelector("#mw-prompt-modal-results");
  if (!list) return;
  const filters = memberPromptLibraryModalFilters(backdrop);
  const hasFilters =
    Boolean(String(filters.query || "").trim()) ||
    filters.category !== "all" ||
    filters.app !== "all" ||
    filters.sort !== "recommended";
  const clearBtn = backdrop.querySelector("[data-mw-prompt-modal-clear]");
  if (clearBtn) clearBtn.hidden = !hasFilters;
  const items = memberPromptLibraryModalMatches(backdrop);
  if (!items.length) {
    list.innerHTML = `<div class="mw-prompt-modal-empty">
      <p>No prompts match those filters.</p>
      <button type="button" class="ghost small" data-mw-prompt-modal-clear>Clear filters</button>
    </div>`;
    return;
  }
  const previewId = backdrop?.dataset?.previewPromptId || "";
  const previewPrompt = backdrop?.dataset?.previewPrompt || "";
  const scheduleIcon =
    typeof memberPromptPickerScheduleIcon === "function" ? memberPromptPickerScheduleIcon() : "⏱";
  list.innerHTML = items
    .map((item) => {
      const highlighted =
        (previewId && item.id === previewId) || (previewPrompt && item.prompt === previewPrompt);
      return `<div class="mw-prompt-modal-item-wrap${highlighted ? " is-highlighted" : ""}">
      <button type="button" class="mw-prompt-modal-item" data-mw-home-modal-prompt="${escapeHtml(item.prompt || "")}">
        <span class="mw-prompt-modal-item-head">
          <strong>${escapeHtml(item.title || "Prompt")}</strong>
          <span class="mw-prompt-modal-badges">
            ${memberPromptLibraryModalBadgesHtml(item)}
          </span>
        </span>
        <span class="mw-prompt-modal-item-text">${escapeHtml(item.prompt || "")}</span>
      </button>
      <button type="button" class="mw-prompt-modal-schedule-btn" data-mw-prompt-modal-schedule="${escapeHtml(item.id || "")}" data-mw-prompt-modal-title="${escapeHtml(item.title || "Prompt")}" data-mw-prompt-modal-prompt="${escapeHtml(item.prompt || "")}" title="Automate this prompt" aria-label="Automate ${escapeHtml(item.title || "prompt")}">
        ${scheduleIcon}
      </button>
    </div>`;
    })
    .join("");
}

function openMemberPromptLibraryModal(options = {}) {
  document.getElementById("mw-prompt-modal-backdrop")?.remove();
  const previewItem = memberPromptLibraryModalPreviewItem(options);
  const pool = memberPromptLibraryModalPool();
  const total = pool.length;
  const categories = [];
  const appIds = [];
  for (const item of pool) {
    if (item?.category && !categories.includes(item.category)) categories.push(item.category);
    for (const appId of Array.isArray(item?.apps) ? item.apps : []) {
      if (appId && !appIds.includes(appId)) appIds.push(appId);
    }
  }
  const categoryOptions = [
    `<option value="all">All categories (${escapeHtml(String(total))})</option>`,
    ...categories.map((category) => {
      const count = pool.filter((item) => item.category === category).length;
      return `<option value="${escapeHtml(category)}">${escapeHtml(category)} (${escapeHtml(String(count))})</option>`;
    }),
  ].join("");
  const appOptions = [
    `<option value="all">All apps</option>`,
    ...appIds.map(
      (appId) =>
        `<option value="${escapeHtml(appId)}">${escapeHtml(memberPromptLibraryModalAppName(appId))}</option>`,
    ),
  ].join("");
  const sortOptions = [
    ["recommended", "Recommended"],
    ["title", "Title A–Z"],
    ["category", "Category"],
  ]
    .map(([value, label]) => `<option value="${value}">${label}</option>`)
    .join("");

  const backdrop = document.createElement("div");
  backdrop.id = "mw-prompt-modal-backdrop";
  backdrop.className = "mw-prompt-modal-backdrop";
  if (previewItem) {
    backdrop.dataset.previewPromptId = previewItem.id || "";
    backdrop.dataset.previewPrompt = previewItem.prompt || "";
  }
  backdrop.innerHTML = `
    <div class="mw-prompt-modal" role="dialog" aria-modal="true" aria-labelledby="mw-prompt-modal-title">
      <div class="mw-prompt-modal-head">
        <div>
          <p class="mw-prompt-modal-eyebrow">Prompt Library</p>
          <h2 id="mw-prompt-modal-title">${previewItem ? "Preview &amp; schedule" : "Browse prompts"}</h2>
          <p class="mw-prompt-modal-hint">Pick a prompt to prefill your message, or schedule it as an automation.</p>
        </div>
        <button type="button" class="ghost" data-mw-prompt-modal-close aria-label="Close">Close</button>
      </div>
      ${memberPromptLibraryModalFeaturedHtml(previewItem)}
      <div class="mw-prompt-modal-toolbar">
        <label class="mw-prompt-modal-search-wrap">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input
            type="search"
            id="mw-prompt-modal-search"
            class="mw-prompt-modal-search"
            placeholder="Search prompts, categories, apps…"
            aria-label="Search prompt library"
            autocomplete="off"
          />
        </label>
        <select id="mw-prompt-modal-category" class="mw-prompt-modal-select" aria-label="Filter by category">${categoryOptions}</select>
        <select id="mw-prompt-modal-app" class="mw-prompt-modal-select" aria-label="Filter by app">${appOptions}</select>
        <select id="mw-prompt-modal-sort" class="mw-prompt-modal-select" aria-label="Sort prompts">${sortOptions}</select>
        <button type="button" class="mw-prompt-modal-clear" data-mw-prompt-modal-clear hidden>Clear</button>
      </div>
      <div class="mw-prompt-modal-results" id="mw-prompt-modal-results"></div>
    </div>`;
  document.body.appendChild(backdrop);

  const close = () => {
    window.removeEventListener("keydown", onKey);
    backdrop.remove();
    const input = document.getElementById("mw-hero-input");
    if (input) input.focus();
  };
  const onKey = (event) => {
    if (event.key === "Escape") close();
  };
  window.addEventListener("keydown", onKey);
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) close();
    if (event.target.closest?.("[data-mw-prompt-modal-close]")) close();
    if (event.target.closest?.("[data-mw-prompt-modal-clear]")) {
      const search = backdrop.querySelector("#mw-prompt-modal-search");
      if (search) search.value = "";
      for (const [id, value] of [
        ["#mw-prompt-modal-category", "all"],
        ["#mw-prompt-modal-app", "all"],
        ["#mw-prompt-modal-sort", "recommended"],
      ]) {
        const sel = backdrop.querySelector(id);
        if (sel) sel.value = value;
      }
      renderMemberPromptLibraryModalResults(backdrop);
      search?.focus();
      return;
    }
    const scheduleBtn = event.target.closest?.("[data-mw-prompt-modal-schedule]");
    if (scheduleBtn) {
      const promptId = scheduleBtn.getAttribute("data-mw-prompt-modal-schedule") || "";
      const promptAttr = scheduleBtn.getAttribute("data-mw-prompt-modal-prompt") || "";
      const titleAttr = scheduleBtn.getAttribute("data-mw-prompt-modal-title") || "";
      const prompts = typeof MEMBER_PROACTIVITY_PROMPTS !== "undefined" ? MEMBER_PROACTIVITY_PROMPTS : [];
      const item = promptId ? prompts.find((entry) => entry.id === promptId) : null;
      const prompt = promptAttr || item?.prompt || "";
      const title = titleAttr || item?.title || "Prompt";
      if (!prompt) {
        toast("This prompt has no text to automate.", true);
        return;
      }
      close();
      if (typeof openPromptScheduleModal === "function") {
        openPromptScheduleModal({ promptId, title, prompt });
      } else {
        toast("Automation scheduling is not available right now.", true);
      }
      return;
    }
    const useBtn = event.target.closest?.("[data-mw-prompt-modal-use]");
    if (useBtn) {
      const prompt = useBtn.getAttribute("data-mw-prompt-modal-use") || "";
      if (prompt && typeof fillMemberPromptComposer === "function") fillMemberPromptComposer(prompt);
      close();
      return;
    }
    const promptBtn = event.target.closest?.("[data-mw-home-modal-prompt]");
    if (promptBtn) {
      const prompt = promptBtn.getAttribute("data-mw-home-modal-prompt") || "";
      if (prompt && typeof fillMemberPromptComposer === "function") fillMemberPromptComposer(prompt);
      close();
    }
  });
  const search = backdrop.querySelector("#mw-prompt-modal-search");
  search?.addEventListener("input", () => renderMemberPromptLibraryModalResults(backdrop));
  for (const id of ["#mw-prompt-modal-category", "#mw-prompt-modal-app", "#mw-prompt-modal-sort"]) {
    backdrop.querySelector(id)?.addEventListener("change", () => renderMemberPromptLibraryModalResults(backdrop));
  }
  renderMemberPromptLibraryModalResults(backdrop);
  search?.focus();
}

(() => {
  const host = document.getElementById("mw-home-dashboard");
  if (!host) return;
  host.addEventListener("click", async (event) => {
    const promptBtn = event.target.closest("[data-mw-home-prompt]");
    if (promptBtn) {
      const prompt = promptBtn.getAttribute("data-mw-home-prompt") || "";
      if (prompt && typeof fillMemberPromptComposer === "function") fillMemberPromptComposer(prompt);
      return;
    }
    const morePromptsBtn = event.target.closest("[data-mw-home-more-prompts]");
    if (morePromptsBtn) {
      openMemberPromptLibraryModal();
      return;
    }
    const goto = event.target.closest("[data-mw-home-goto]");
    if (goto && activeMemberId) {
      const dest = goto.getAttribute("data-mw-home-goto") || "";
      if (dest === "chat") {
        memberChatScope = "chat";
        if (typeof syncMemberChatScopeToggle === "function") syncMemberChatScopeToggle();
        if (typeof setMemberChatViewMode === "function") setMemberChatViewMode("home");
        if (typeof renderChatList === "function") renderChatList();
        document.getElementById("mw-home-recent-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      if (dest) {
        navigate(teamHash(`${memberBasePath()}/${encodeURIComponent(activeMemberId)}/${dest}`));
      }
      return;
    }
    const activityBtn = event.target.closest("[data-open-chat]");
    if (activityBtn && activeMemberId) {
      try {
        await openMemberChatThread(activityBtn.getAttribute("data-open-chat") || "");
      } catch (err) {
        toast(err?.message || "Could not open chat", true);
      }
    }
  });
})();

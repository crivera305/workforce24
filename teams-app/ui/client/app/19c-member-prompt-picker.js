// 19c-member-prompt-picker.js — Category-driven prompt picker for the member chat home.
// Types: Apps (browse an app's live actions), Proactivity (searchable/filterable/sortable library),
// Workspace (workspace actions), and Skills (assigned skills).

var memberPromptPickerState = {
  category: null,
  // First render per member opens Proactivity so value is one click away.
  initialized: false,
  appId: "",
  proactivityQuery: "",
  // null = tailor to the active member's category; "all" = full library.
  proactivityCategory: null,
  proactivityApp: "all",
  proactivitySort: "recommended",
};

const MEMBER_PROMPT_APP_LABELS = {
  slack: "Slack",
  hubspot: "HubSpot",
  github: "GitHub",
  notion: "Notion",
  twilio: "Twilio",
  elevenlabs: "ElevenLabs",
  ftp: "FTP",
};

function resetMemberPromptPicker() {
  memberPromptPickerState.category = null;
  memberPromptPickerState.initialized = false;
  memberPromptPickerState.appId = "";
  memberPromptPickerState.proactivityQuery = "";
  memberPromptPickerState.proactivityCategory = null;
  memberPromptPickerState.proactivityApp = "all";
  memberPromptPickerState.proactivitySort = "recommended";
}

function memberPromptPickerMember() {
  const detail = memberPromptPickerDetail();
  if (detail?.member) return detail.member;
  return (state.members || []).find((m) => m.id === activeMemberId) || null;
}

function memberPromptPickerMemberName() {
  const member = memberPromptPickerMember();
  return member?.name || activeMemberName || "this member";
}

function memberPromptPickerMemberCategory() {
  const member = memberPromptPickerMember();
  return memberCategoryForMember(member);
}

function memberPromptPickerAssignedAppIds() {
  return new Set(
    memberPromptPickerApps()
      .map((app) => String(app?.id || app || "").trim())
      .filter(Boolean),
  );
}

/** App ids a proactivity prompt needs before the member can run it. */
function memberPromptPickerProactivityMissingApps(item) {
  const required = Array.isArray(item?.apps)
    ? item.apps.map((appId) => String(appId || "").trim()).filter(Boolean)
    : [];
  if (!required.length) return [];
  const have = memberPromptPickerAssignedAppIds();
  return required.filter((appId) => !have.has(appId));
}

function memberPromptPickerProactivityItemAvailable(item) {
  return memberPromptPickerProactivityMissingApps(item).length === 0;
}

/** Prompts whose required apps are all connected to the active member. */
function memberPromptPickerProactivityEligiblePrompts() {
  return MEMBER_PROACTIVITY_PROMPTS.filter(memberPromptPickerProactivityItemAvailable);
}

function memberPromptPickerProactivityHiddenCount() {
  return MEMBER_PROACTIVITY_PROMPTS.length - memberPromptPickerProactivityEligiblePrompts().length;
}

function memberPromptPickerProactivityCountFor(category) {
  const pool = memberPromptPickerProactivityEligiblePrompts();
  if (!category || category === "all") return pool.length;
  return pool.filter((item) => item.category === category).length;
}

/** Effective category filter: explicit choice, else the member's tailored category. */
function memberPromptPickerProactivityCategory() {
  const explicit = memberPromptPickerState.proactivityCategory;
  if (explicit === "all") return "all";
  if (explicit) return explicit;
  const memberCategory = memberPromptPickerMemberCategory();
  return memberPromptPickerProactivityCountFor(memberCategory) > 0 ? memberCategory : "all";
}

/** Proactive prompt count for the active member's category (falls back to all available). */
function memberPromptPickerTailoredCount() {
  const memberCategory = memberPromptPickerMemberCategory();
  const count = memberPromptPickerProactivityCountFor(memberCategory);
  return count > 0 ? count : memberPromptPickerProactivityEligiblePrompts().length;
}

function memberPromptPickerEligibleCount() {
  try {
    return memberPromptPickerProactivityEligiblePrompts().length;
  } catch {
    return 0;
  }
}

function memberPromptPickerDetail() {
  return memberDetailCache && memberDetailCache.member?.id === activeMemberId
    ? memberDetailCache
    : null;
}

function memberPromptPickerApps() {
  const detail = memberPromptPickerDetail();
  if (detail && Array.isArray(detail.apps)) return detail.apps;
  return Array.isArray(memberCurrentAppsCache) ? memberCurrentAppsCache : [];
}

function memberPromptPickerAppName(appId) {
  const id = String(appId || "");
  const apps = memberPromptPickerApps();
  const fromMember = apps.find((app) => app?.id === id);
  if (fromMember) return skillDisplayName(fromMember) || fromMember.name || id;
  const fromCatalog = (catalogState.apps || []).find((app) => app?.id === id);
  if (fromCatalog) return skillDisplayName(fromCatalog) || fromCatalog.name || id;
  if (MEMBER_PROMPT_APP_LABELS[id]) return MEMBER_PROMPT_APP_LABELS[id];
  return id ? id.charAt(0).toUpperCase() + id.slice(1) : "App";
}

function memberPromptPickerAppMeta(app) {
  const name = skillDisplayName(app) || app?.name || app?.id || "App";
  const mark = String(
    app?.ui?.wizard_mark || app?.ui?.mark || memberSlashInitials(name),
  ).slice(0, 3);
  return {
    name,
    mark,
    color: app?.ui?.color || "#516f90",
    description: String(app?.description || "").replace(/\s+/g, " ").trim(),
  };
}

function memberPromptPickerCleanList(value) {
  return Array.isArray(value)
    ? value.filter((entry) => typeof entry === "string" && entry.trim())
    : [];
}

function memberPromptPickerAppActions(app) {
  const meta = memberPromptPickerAppMeta(app);
  const appId = app?.id || "";
  const perms = app?.assignment?.permissions || {};
  const assignedProcedures = memberPromptPickerCleanList(perms.procedures);
  const assignedTools = memberPromptPickerCleanList(perms.tools);
  const procedures = assignedProcedures.length
    ? assignedProcedures
    : memberPromptPickerCleanList(app?.procedures);
  const tools = assignedTools.length
    ? assignedTools
    : memberPromptPickerCleanList(app?.tools);

  const entries = [];
  for (const id of procedures) entries.push({ id, kind: "procedure" });
  for (const id of tools) entries.push({ id, kind: "tool" });

  const actions = [];
  const seen = new Set();
  const pushAction = (action) => {
    const prompt = String(action.prompt || "");
    if (!prompt.trim()) return;
    const key = `${action.label}|${prompt}`;
    if (seen.has(key)) return;
    seen.add(key);
    actions.push({
      ...action,
      needsInput: /[\s:]$/.test(prompt),
    });
  };

  for (const { id, kind } of entries) {
    const override =
      typeof MEMBER_SLASH_ACTION_OVERRIDES === "object" &&
      MEMBER_SLASH_ACTION_OVERRIDES &&
      MEMBER_SLASH_ACTION_OVERRIDES[id]
        ? MEMBER_SLASH_ACTION_OVERRIDES[id]
        : null;
    const label = override?.label || memberSlashPrettifyActionId(id, appId);
    const description =
      override?.description || `Run the ${kind} "${id}" from ${meta.name}.`;
    const prompt = override?.prompt || `${label} with ${meta.name}`;
    pushAction({
      id,
      kind,
      label,
      description,
      prompt,
    });
  }

  const suggestions = [
    ...(Array.isArray(app?.ui?.chat_suggestions?.primary)
      ? app.ui.chat_suggestions.primary
      : []),
    ...(Array.isArray(app?.ui?.chat_suggestions?.secondary)
      ? app.ui.chat_suggestions.secondary
      : []),
  ];
  suggestions.forEach((prompt, index) => {
    if (typeof prompt !== "string" || !prompt.trim()) return;
    pushAction({
      id: `${appId}.suggestion.${index}`,
      kind: "suggestion",
      label: prompt,
      description: `Suggested prompt for ${meta.name}`,
      prompt,
    });
  });

  if (!actions.length) {
    pushAction({
      id: `${appId}.explore`,
      kind: "suggestion",
      label: `Explore ${meta.name}`,
      description: `Ask what ${meta.name} can do for you.`,
      prompt: `What can you do with ${meta.name}?`,
    });
  }
  return actions;
}

function memberPromptPickerCategories() {
  const categories = [];
  for (const item of memberPromptPickerProactivityEligiblePrompts()) {
    if (item?.category && !categories.includes(item.category)) {
      categories.push(item.category);
    }
  }
  return categories;
}

function memberPromptPickerProactivityAppIds() {
  const ids = [];
  for (const item of memberPromptPickerProactivityEligiblePrompts()) {
    for (const appId of Array.isArray(item?.apps) ? item.apps : []) {
      if (appId && !ids.includes(appId)) ids.push(appId);
    }
  }
  return ids;
}

function memberPromptPickerProactivityList() {
  const query = String(memberPromptPickerState.proactivityQuery || "")
    .trim()
    .toLowerCase();
  const tokens = query.split(/\s+/).filter(Boolean);
  const category = memberPromptPickerProactivityCategory();
  const appId = memberPromptPickerState.proactivityApp || "all";

  const items = memberPromptPickerProactivityEligiblePrompts().filter((item) => {
    if (category !== "all" && item.category !== category) return false;
    if (appId !== "all" && !(Array.isArray(item.apps) && item.apps.includes(appId))) {
      return false;
    }
    if (!tokens.length) return true;
    const haystack = [
      item.title,
      item.prompt,
      item.category,
      ...(Array.isArray(item.tags) ? item.tags : []),
      ...(Array.isArray(item.apps) ? item.apps : []),
      ...(Array.isArray(item.apps) ? item.apps.map(memberPromptPickerAppName) : []),
    ]
      .join(" ")
      .toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });

  const sort = memberPromptPickerState.proactivitySort || "recommended";
  if (sort === "title") {
    items.sort((a, b) => String(a.title).localeCompare(String(b.title)));
  } else if (sort === "category") {
    items.sort(
      (a, b) =>
        String(a.category).localeCompare(String(b.category)) ||
        String(a.title).localeCompare(String(b.title)),
    );
  } else {
    items.sort(
      (a, b) =>
        Number(Boolean(b.recommended)) - Number(Boolean(a.recommended)) ||
        String(a.title).localeCompare(String(b.title)),
    );
  }
  return items;
}

function memberPromptPickerHasProactivityFilters() {
  return Boolean(
    String(memberPromptPickerState.proactivityQuery || "").trim() ||
      memberPromptPickerState.proactivityCategory ||
      (memberPromptPickerState.proactivityApp &&
        memberPromptPickerState.proactivityApp !== "all") ||
      (memberPromptPickerState.proactivitySort &&
        memberPromptPickerState.proactivitySort !== "recommended"),
  );
}

function memberPromptPickerIcon(type) {
  if (type === "apps") {
    return `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>`;
  }
  if (type === "proactivity") {
    return `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`;
  }
  if (type === "skills") {
    return `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/></svg>`;
  }
  return `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`;
}

function memberPromptPickerGoIcon() {
  return `<span class="mw-prompt-card-go" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg></span>`;
}

function memberPromptPickerTypeDefs() {
  const apps = memberPromptPickerApps();
  const detail = memberPromptPickerDetail();
  const skills = Array.isArray(detail?.skills) ? detail.skills : [];
  const defs = [
    {
      id: "apps",
      label: "Apps",
      count: apps.length,
      hint: "Pick an app and see its actions",
    },
    {
      id: "proactivity",
      label: "Proactivity",
      count: memberPromptPickerTailoredCount(),
      hint: `Tailored to ${memberPromptPickerMemberCategory()}`,
    },
    {
      id: "workspace",
      label: "Workspace",
      count: MEMBER_SLASH_WORKSPACE_ACTIONS.length,
      hint: "Inspect and edit files",
    },
  ];
  if (skills.length) {
    defs.push({
      id: "skills",
      label: "Skills",
      count: skills.length,
      hint: "Use an assigned skill",
    });
  }
  return defs;
}

function memberPromptPickerTypeChipHtml(def) {
  const active = memberPromptPickerState.category === def.id;
  return `<button
    type="button"
    class="mw-prompt-type-chip ${active ? "is-active" : ""}"
    data-mw-prompt-type="${escapeHtml(def.id)}"
    role="tab"
    aria-selected="${active ? "true" : "false"}"
    aria-expanded="${active ? "true" : "false"}"
    title="${escapeHtml(def.hint)}"
  >${memberPromptPickerIcon(def.id)}<span>${escapeHtml(def.label)}</span><span class="mw-prompt-type-count">${escapeHtml(String(def.count))}</span></button>`;
}

function memberPromptPickerActionCardHtml(action) {
  const mode = action.needsInput ? "fill" : "send";
  const kindLabel =
    action.kind === "procedure"
      ? "Action"
      : action.kind === "tool"
        ? "Tool"
        : "Suggested";
  return `<button
    type="button"
    class="mw-prompt-card mw-prompt-action-card"
    data-mw-prompt="${escapeHtml(action.prompt)}"
    data-mw-prompt-mode="${mode}"
  >
    <span class="mw-prompt-card-main">
      <span class="mw-prompt-card-head">
        <span class="mw-prompt-card-title">${escapeHtml(action.label)}</span>
        <span class="mw-prompt-card-badges">
          <span class="mw-prompt-badge">${escapeHtml(kindLabel)}</span>
          ${action.needsInput ? `<span class="mw-prompt-badge mw-prompt-badge-input">Needs details</span>` : ""}
        </span>
      </span>
      <span class="mw-prompt-card-text">${escapeHtml(action.description)}</span>
      <span class="mw-prompt-card-tags"><span class="mw-prompt-tag">${escapeHtml(action.prompt.trim())}</span></span>
    </span>
    ${memberPromptPickerGoIcon()}
  </button>`;
}

function memberPromptPickerAppsPanelHtml() {
  const apps = memberPromptPickerApps();
  if (!apps.length) {
    return `<div class="mw-prompt-empty">
      <strong>No apps connected yet</strong>
      <span>Connect an app to see its live actions here.</span>
    </div>`;
  }
  const activeApp = apps.find((app) => app?.id === memberPromptPickerState.appId) || apps[0];
  const activeMeta = memberPromptPickerAppMeta(activeApp);
  const actions = memberPromptPickerAppActions(activeApp);

  const chips = apps
    .map((app) => {
      const meta = memberPromptPickerAppMeta(app);
      const selected = app?.id === activeApp?.id;
      return `<button
        type="button"
        class="mw-prompt-app-chip ${selected ? "is-active" : ""}"
        data-mw-prompt-app="${escapeHtml(app?.id || "")}"
        aria-pressed="${selected ? "true" : "false"}"
        title="${escapeHtml(meta.name)}"
      >
        <span class="mw-prompt-app-mark" style="background:${escapeHtml(meta.color)}">${escapeHtml(meta.mark)}</span>
        <span class="mw-prompt-app-chip-label">${escapeHtml(meta.name)}</span>
      </button>`;
    })
    .join("");

  return `<div class="mw-prompt-panel-head">
      <div>
        <div class="mw-prompt-panel-title">Apps</div>
        <div class="mw-prompt-panel-sub">Choose an app to see the actions it can run.</div>
      </div>
      <span class="mw-prompt-result-count">${escapeHtml(String(apps.length))} connected</span>
    </div>
    <div class="mw-prompt-app-chips" role="tablist" aria-label="Connected apps">${chips}</div>
    <div class="mw-prompt-app-summary">
      <span class="mw-prompt-app-mark mw-prompt-app-mark-lg" style="background:${escapeHtml(activeMeta.color)}">${escapeHtml(activeMeta.mark)}</span>
      <span class="mw-prompt-app-summary-copy">
        <span class="mw-prompt-card-title">${escapeHtml(activeMeta.name)}</span>
        <span class="mw-prompt-card-text">${escapeHtml(activeMeta.description || `Actions available from ${activeMeta.name}.`)}</span>
      </span>
      <span class="mw-prompt-result-count">${escapeHtml(String(actions.length))} actions</span>
    </div>
    <div class="mw-prompt-list mw-prompt-app-actions" aria-label="${escapeHtml(activeMeta.name)} actions">${actions
      .map(memberPromptPickerActionCardHtml)
      .join("")}</div>`;
}

function memberPromptPickerProactivityCardHtml(item) {
  const appBadges = (Array.isArray(item.apps) ? item.apps : [])
    .map(
      (appId) =>
        `<span class="mw-prompt-badge mw-prompt-badge-app">${escapeHtml(memberPromptPickerAppName(appId))}</span>`,
    )
    .join("");
  const tags = (Array.isArray(item.tags) ? item.tags : [])
    .slice(0, 5)
    .map((tag) => `<span class="mw-prompt-tag">#${escapeHtml(tag)}</span>`)
    .join("");
  return `<button
    type="button"
    class="mw-prompt-card mw-prompt-proactivity-card"
    data-mw-prompt="${escapeHtml(item.prompt)}"
    data-mw-prompt-id="${escapeHtml(item.id || "")}"
    data-mw-prompt-mode="send"
  >
    <span class="mw-prompt-card-main">
      <span class="mw-prompt-card-head">
        <span class="mw-prompt-card-title">${escapeHtml(item.title)}</span>
        <span class="mw-prompt-card-badges">
          ${item.recommended ? `<span class="mw-prompt-badge mw-prompt-badge-rec">Recommended</span>` : ""}
          <span class="mw-prompt-badge">${escapeHtml(item.category)}</span>
          ${appBadges}
        </span>
      </span>
      <span class="mw-prompt-card-text">${escapeHtml(item.prompt)}</span>
      ${tags ? `<span class="mw-prompt-card-tags">${tags}</span>` : ""}
    </span>
    ${memberPromptPickerGoIcon()}
  </button>`;
}

function memberPromptPickerProactivityPanelHtml() {
  const categories = memberPromptPickerCategories();
  const appIds = memberPromptPickerProactivityAppIds();
  const state = memberPromptPickerState;
  const memberCategory = memberPromptPickerMemberCategory();
  const memberName = memberPromptPickerMemberName();
  const activeCategory = memberPromptPickerProactivityCategory();
  const total = memberPromptPickerProactivityEligiblePrompts().length;
  const hiddenCount = memberPromptPickerProactivityHiddenCount();
  const memberCategoryCount = memberPromptPickerProactivityCountFor(memberCategory);
  const activeCount = memberPromptPickerProactivityCountFor(activeCategory);
  const isAll = activeCategory === "all";
  const isTailored = !isAll && activeCategory === memberCategory;
  const scopeTarget = isAll ? memberCategory : "all";
  const scopeLead = isAll
    ? `Showing every available category (${total} prompts).`
    : isTailored
      ? `Tailored for ${memberName} · ${memberCategory} (${activeCount} prompts).`
      : `Showing ${activeCategory} prompts (${activeCount}).`;
  const hiddenNote = hiddenCount
    ? `<span class="mw-prompt-tailored-note">${escapeHtml(String(hiddenCount))} hidden — connect the required apps to unlock them.</span>`
    : "";
  const scopeAction =
    isAll && memberCategoryCount === 0
      ? ""
      : `<button type="button" class="mw-prompt-tailored-btn" data-mw-proactivity-scope="${escapeHtml(scopeTarget)}">${
          isAll
            ? `Tailor to ${escapeHtml(memberName)} · ${escapeHtml(memberCategory)}`
            : `Show all ${total}`
        }</button>`;
  const categoryOptions = [
    `<option value="all" ${activeCategory === "all" ? "selected" : ""}>All categories (${escapeHtml(String(total))})</option>`,
    ...categories.map(
      (category) =>
        `<option value="${escapeHtml(category)}" ${
          activeCategory === category ? "selected" : ""
        }>${escapeHtml(category)} (${escapeHtml(String(memberPromptPickerProactivityCountFor(category)))})</option>`,
    ),
  ].join("");
  const appOptions = [
    `<option value="all" ${state.proactivityApp === "all" ? "selected" : ""}>All apps</option>`,
    ...appIds.map(
      (appId) =>
        `<option value="${escapeHtml(appId)}" ${
          state.proactivityApp === appId ? "selected" : ""
        }>${escapeHtml(memberPromptPickerAppName(appId))}</option>`,
    ),
  ].join("");
  const sortOptions = [
    ["recommended", "Recommended"],
    ["title", "Title A–Z"],
    ["category", "Category"],
  ]
    .map(
      ([value, label]) =>
        `<option value="${value}" ${
          state.proactivitySort === value ? "selected" : ""
        }>${label}</option>`,
    )
    .join("");

  return `<div class="mw-prompt-panel-head">
      <div>
        <div class="mw-prompt-panel-title">Proactivity prompts</div>
        <div class="mw-prompt-panel-sub">Matched to ${escapeHtml(memberName)}'s category and connected apps. Search, filter, and click one to run it.</div>
      </div>
      <span class="mw-prompt-result-count" id="mw-proactivity-count"></span>
    </div>
    <div class="mw-prompt-tailored" id="mw-proactivity-tailored">
      <span class="mw-prompt-tailored-copy">
        <span class="mw-prompt-tailored-pill">${escapeHtml(isAll ? "All categories" : activeCategory)}</span>
        <span class="mw-prompt-tailored-text">${escapeHtml(scopeLead)}</span>
        ${hiddenNote}
      </span>
      ${scopeAction}
    </div>
    <div class="mw-prompt-toolbar">
      <label class="mw-prompt-search-wrap">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input
          type="search"
          id="mw-proactivity-search"
          class="mw-prompt-search"
          placeholder="Search titles, prompts, tags, apps…"
          aria-label="Search proactivity prompts"
          autocomplete="off"
          spellcheck="false"
          value="${escapeHtml(state.proactivityQuery)}"
        />
      </label>
      <select id="mw-proactivity-category" class="mw-prompt-select" aria-label="Filter by category">${categoryOptions}</select>
      <select id="mw-proactivity-app" class="mw-prompt-select" aria-label="Filter by app">${appOptions}</select>
      <select id="mw-proactivity-sort" class="mw-prompt-select" aria-label="Sort prompts">${sortOptions}</select>
      <button type="button" class="mw-prompt-clear" id="mw-proactivity-clear" data-mw-prompt-clear ${
        memberPromptPickerHasProactivityFilters() ? "" : "hidden"
      }>Clear</button>
    </div>
    <div class="mw-prompt-list mw-prompt-proactivity-results" id="mw-proactivity-results" aria-live="polite"></div>`;
}

function memberPromptPickerWorkspacePanelHtml() {
  const actions = MEMBER_SLASH_WORKSPACE_ACTIONS.map((item) => ({
    id: item.id,
    kind: "tool",
    label: item.label,
    description: item.description,
    prompt: item.prompt,
    needsInput: /[\s:]$/.test(item.prompt),
  }));
  return `<div class="mw-prompt-panel-head">
      <div>
        <div class="mw-prompt-panel-title">Workspace</div>
        <div class="mw-prompt-panel-sub">Inspect, read, and change files in this member's workspace.</div>
      </div>
      <span class="mw-prompt-result-count">${escapeHtml(String(actions.length))} actions</span>
    </div>
    <div class="mw-prompt-list" aria-label="Workspace actions">${actions
      .map(memberPromptPickerActionCardHtml)
      .join("")}</div>`;
}

function memberPromptPickerSkillsPanelHtml() {
  const detail = memberPromptPickerDetail();
  const skills = Array.isArray(detail?.skills) ? detail.skills : [];
  if (!skills.length) {
    return `<div class="mw-prompt-empty">
      <strong>No skills assigned</strong>
      <span>Assign a skill to this member to see skill prompts here.</span>
    </div>`;
  }
  const actions = skills.map((skill) => {
    const name = skillDisplayName(skill) || skill?.name || skill?.id || "Skill";
    const description = String(skill?.description || "Assigned skill")
      .replace(/\s+/g, " ")
      .trim();
    const prompt = `Use your ${name} skill to `;
    return {
      id: skill?.id || name,
      kind: "procedure",
      label: name,
      description,
      prompt,
      needsInput: true,
    };
  });
  return `<div class="mw-prompt-panel-head">
      <div>
        <div class="mw-prompt-panel-title">Skills</div>
        <div class="mw-prompt-panel-sub">Start a request with one of this member's assigned skills.</div>
      </div>
      <span class="mw-prompt-result-count">${escapeHtml(String(actions.length))} skills</span>
    </div>
    <div class="mw-prompt-list" aria-label="Skills">${actions
      .map(memberPromptPickerActionCardHtml)
      .join("")}</div>`;
}

function renderMemberProactivityResults() {
  const resultsEl = document.getElementById("mw-proactivity-results");
  if (!resultsEl) return;
  const total = memberPromptPickerProactivityEligiblePrompts().length;
  const hiddenCount = memberPromptPickerProactivityHiddenCount();
  const activeCategory = memberPromptPickerProactivityCategory();
  const scopedTotal = memberPromptPickerProactivityCountFor(activeCategory);
  const items = memberPromptPickerProactivityList();
  const countEl = document.getElementById("mw-proactivity-count");
  if (countEl) {
    const scopeLabel = activeCategory === "all" ? "" : `${activeCategory} `;
    countEl.textContent =
      items.length === total
        ? `${total} prompts`
        : items.length === scopedTotal
          ? `${items.length} ${scopeLabel}prompts`
          : `${items.length} of ${scopedTotal} ${scopeLabel}prompts`;
  }
  const clearBtn = document.getElementById("mw-proactivity-clear");
  if (clearBtn) clearBtn.hidden = !memberPromptPickerHasProactivityFilters();

  if (!items.length) {
    const hiddenHint =
      hiddenCount > 0
        ? ` ${hiddenCount} prompt${hiddenCount === 1 ? "" : "s"} require apps that aren't connected yet.`
        : "";
    const emptyHint =
      activeCategory === "all"
        ? `Try a broader search or clear the filters to see all ${total} available prompts.${hiddenHint}`
        : `Try a broader search, show all categories, or clear the ${activeCategory} filter.${hiddenHint}`;
    resultsEl.innerHTML = `<div class="mw-prompt-empty">
      <strong>No prompts match those filters</strong>
      <span>${escapeHtml(emptyHint)}</span>
      <button type="button" class="mw-prompt-clear mw-prompt-empty-clear" data-mw-prompt-clear>Clear filters</button>
    </div>`;
    return;
  }
  resultsEl.innerHTML = items.map(memberPromptPickerProactivityCardHtml).join("");
}

function renderMemberPromptPickerPanel() {
  const panel = document.getElementById("mw-prompt-panel");
  if (!panel) return;
  const category = memberPromptPickerState.category;
  if (!category) {
    panel.hidden = true;
    panel.innerHTML = "";
    return;
  }
  if (category === "proactivity") {
    const appIds = memberPromptPickerProactivityAppIds();
    if (
      memberPromptPickerState.proactivityApp &&
      memberPromptPickerState.proactivityApp !== "all" &&
      !appIds.includes(memberPromptPickerState.proactivityApp)
    ) {
      memberPromptPickerState.proactivityApp = "all";
    }
    const categories = memberPromptPickerCategories();
    if (
      memberPromptPickerState.proactivityCategory &&
      memberPromptPickerState.proactivityCategory !== "all" &&
      !categories.includes(memberPromptPickerState.proactivityCategory)
    ) {
      memberPromptPickerState.proactivityCategory = null;
    }
  }
  panel.hidden = false;
  if (category === "apps") {
    panel.innerHTML = memberPromptPickerAppsPanelHtml();
  } else if (category === "proactivity") {
    panel.innerHTML = memberPromptPickerProactivityPanelHtml();
    renderMemberProactivityResults();
  } else if (category === "workspace") {
    panel.innerHTML = memberPromptPickerWorkspacePanelHtml();
  } else if (category === "skills") {
    panel.innerHTML = memberPromptPickerSkillsPanelHtml();
  } else {
    panel.innerHTML = "";
    panel.hidden = true;
  }
}

function renderMemberPromptPicker() {
  const root = document.getElementById("mw-prompt-picker");
  if (!root) return;
  const apps = memberPromptPickerApps();
  if (apps.length && !apps.some((app) => app?.id === memberPromptPickerState.appId)) {
    memberPromptPickerState.appId = apps[0]?.id || "";
  }
  if (!apps.length) memberPromptPickerState.appId = "";

  const defs = memberPromptPickerTypeDefs();
  if (!memberPromptPickerState.initialized) {
    memberPromptPickerState.initialized = true;
    if (!memberPromptPickerState.category && memberPromptPickerEligibleCount() > 0) {
      memberPromptPickerState.category = "proactivity";
    }
  }
  if (
    memberPromptPickerState.category &&
    !defs.some((def) => def.id === memberPromptPickerState.category)
  ) {
    memberPromptPickerState.category = null;
  }
  const activeDef = defs.find((def) => def.id === memberPromptPickerState.category);

  root.innerHTML = `<div class="mw-prompt-picker-head">
      <span class="mw-prompt-picker-kicker">Prompt library</span>
      <span class="mw-prompt-picker-hint">${
        activeDef
          ? escapeHtml(activeDef.hint)
          : "Choose a type to browse app actions or search proactive ideas."
      }</span>
    </div>
    <div class="mw-prompt-types" role="tablist" aria-label="Prompt types">${defs
      .map(memberPromptPickerTypeChipHtml)
      .join("")}</div>
    <div class="mw-prompt-panel" id="mw-prompt-panel" hidden></div>`;
  renderMemberPromptPickerPanel();
}

function fillMemberHeroPrompt(prompt) {
  const input = document.getElementById("mw-hero-input");
  const text = String(prompt || "");
  if (!input) {
    startChatFromHome(text).catch((err) => toast(err.message, true));
    return;
  }
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  syncComposerSendReady(input, document.getElementById("mw-hero-send"));
  input.focus();
  try {
    input.setSelectionRange(text.length, text.length);
  } catch {
    // ignore inputs that cannot hold a selection range
  }
}

function startMemberPromptFromPicker(prompt) {
  const text = String(prompt || "").trim();
  if (!text) return;
  memberPromptPickerState.category = null;
  renderMemberPromptPicker();
  startChatFromHome(text).catch((err) => toast(err.message, true));
}

function clearMemberPromptFilters() {
  memberPromptPickerState.proactivityQuery = "";
  memberPromptPickerState.proactivityCategory = null;
  memberPromptPickerState.proactivityApp = "all";
  memberPromptPickerState.proactivitySort = "recommended";
  renderMemberPromptPicker();
  document.getElementById("mw-proactivity-search")?.focus();
}

function setMemberProactivityScope(scope) {
  memberPromptPickerState.proactivityCategory =
    !scope || scope === "member" ? null : scope;
  renderMemberPromptPickerPanel();
  document.getElementById("mw-proactivity-search")?.focus();
}

function initMemberPromptPicker() {
  const root = document.getElementById("mw-prompt-picker");
  if (!root) return;

  root.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const typeBtn = target.closest("[data-mw-prompt-type]");
    if (typeBtn) {
      const type = typeBtn.getAttribute("data-mw-prompt-type") || "";
      memberPromptPickerState.category =
        memberPromptPickerState.category === type ? null : type;
      if (memberPromptPickerState.category === "apps") {
        const apps = memberPromptPickerApps();
        if (apps.length && !apps.some((app) => app?.id === memberPromptPickerState.appId)) {
          memberPromptPickerState.appId = apps[0]?.id || "";
        }
      }
      renderMemberPromptPicker();
      if (memberPromptPickerState.category === "proactivity") {
        document.getElementById("mw-proactivity-search")?.focus();
      }
      return;
    }

    const appBtn = target.closest("[data-mw-prompt-app]");
    if (appBtn) {
      memberPromptPickerState.category = "apps";
      memberPromptPickerState.appId = appBtn.getAttribute("data-mw-prompt-app") || "";
      renderMemberPromptPicker();
      return;
    }

    const scopeBtn = target.closest("[data-mw-proactivity-scope]");
    if (scopeBtn) {
      setMemberProactivityScope(scopeBtn.getAttribute("data-mw-proactivity-scope"));
      return;
    }

    if (target.closest("[data-mw-prompt-clear]")) {
      clearMemberPromptFilters();
      return;
    }

    const promptBtn = target.closest("[data-mw-prompt]");
    if (promptBtn) {
      const prompt = promptBtn.getAttribute("data-mw-prompt") || "";
      const promptId = promptBtn.getAttribute("data-mw-prompt-id") || "";
      if (promptId) {
        const item = MEMBER_PROACTIVITY_PROMPTS.find((entry) => entry.id === promptId);
        const missing = item ? memberPromptPickerProactivityMissingApps(item) : [];
        if (missing.length) {
          const names = missing.map(memberPromptPickerAppName).join(", ");
          toast(`Connect ${names} to use this prompt.`, true);
          return;
        }
      }
      const mode = promptBtn.getAttribute("data-mw-prompt-mode");
      if (mode === "fill") fillMemberHeroPrompt(prompt);
      else startMemberPromptFromPicker(prompt);
    }
  });

  root.addEventListener("input", (event) => {
    const target = event.target;
    if (target?.id === "mw-proactivity-search") {
      memberPromptPickerState.proactivityQuery = target.value || "";
      renderMemberProactivityResults();
    }
  });

  root.addEventListener("change", (event) => {
    const target = event.target;
    if (!target || typeof target.id !== "string") return;
    if (target.id === "mw-proactivity-category") {
      memberPromptPickerState.proactivityCategory = target.value || null;
      renderMemberPromptPickerPanel();
      document.getElementById("mw-proactivity-search")?.focus();
    } else if (target.id === "mw-proactivity-app") {
      memberPromptPickerState.proactivityApp = target.value || "all";
      renderMemberProactivityResults();
    } else if (target.id === "mw-proactivity-sort") {
      memberPromptPickerState.proactivitySort = target.value || "recommended";
      renderMemberProactivityResults();
    }
  });

  root.addEventListener("keydown", (event) => {
    const target = event.target;
    if (target?.id !== "mw-proactivity-search") return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (memberPromptPickerState.proactivityQuery) {
        memberPromptPickerState.proactivityQuery = "";
        target.value = "";
        renderMemberProactivityResults();
      } else {
        memberPromptPickerState.category = null;
        renderMemberPromptPicker();
      }
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const first = memberPromptPickerProactivityList()[0];
      if (first) startMemberPromptFromPicker(first.prompt);
    }
  });
}

initMemberPromptPicker();

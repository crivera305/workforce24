// 19c-member-prompt-picker.js — Searchable, filterable proactivity prompt library
// shown in the member chat page's left sidebar (home and active threads).

var memberPromptPickerState = {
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
  twilio: "Twilio",
  elevenlabs: "ElevenLabs",
  ftp: "FTP",
};

function resetMemberPromptPicker() {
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

function memberPromptPickerGoIcon() {
  return `<span class="mw-prompt-card-go" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg></span>`;
}

function memberPromptPickerScheduleIcon() {
  return `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>`;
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
  return `<div class="mw-prompt-card-wrap">
    <button
      type="button"
      class="mw-prompt-card mw-prompt-proactivity-card"
      data-mw-prompt="${escapeHtml(item.prompt)}"
      data-mw-prompt-id="${escapeHtml(item.id || "")}"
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
    </button>
    <button
      type="button"
      class="mw-prompt-schedule-btn"
      data-mw-prompt-schedule="${escapeHtml(item.id || "")}"
      title="Automate this prompt"
      aria-label="Automate ${escapeHtml(item.title || "prompt")}"
    >
      ${memberPromptPickerScheduleIcon()}
    </button>
  </div>`;
}

function memberPromptPickerProactivityPanelHtml() {
  const categories = memberPromptPickerCategories();
  const appIds = memberPromptPickerProactivityAppIds();
  const state = memberPromptPickerState;
  const activeCategory = memberPromptPickerProactivityCategory();
  const total = memberPromptPickerProactivityEligiblePrompts().length;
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

  return `<div class="mw-prompt-toolbar">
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

function renderMemberProactivityResults() {
  const resultsEl = document.getElementById("mw-proactivity-results");
  if (!resultsEl) return;
  const total = memberPromptPickerProactivityEligiblePrompts().length;
  const hiddenCount = memberPromptPickerProactivityHiddenCount();
  const activeCategory = memberPromptPickerProactivityCategory();
  const items = memberPromptPickerProactivityList();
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
  panel.hidden = false;
  panel.innerHTML = memberPromptPickerProactivityPanelHtml();
  renderMemberProactivityResults();
}

function renderMemberPromptPicker() {
  const root = document.getElementById("mw-prompt-picker");
  if (!root) return;
  root.innerHTML = `<div class="mw-prompt-picker-head">
      <span class="mw-prompt-picker-kicker">Prompt library</span>
    </div>
    <div class="mw-prompt-panel" id="mw-prompt-panel"></div>`;
  renderMemberPromptPickerPanel();
}

function memberPromptPickerComposerTarget() {
  const page = document.getElementById("member-chat-page");
  const threadMode = page?.dataset.chatMode === "thread";
  return threadMode
    ? { input: document.getElementById("chat-input"), send: document.getElementById("chat-send") }
    : { input: document.getElementById("mw-hero-input"), send: document.getElementById("mw-hero-send") };
}

function fillMemberPromptComposer(prompt) {
  const text = String(prompt || "").trim();
  if (!text) return;
  const { input, send } = memberPromptPickerComposerTarget();
  if (!input) return;
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  syncComposerSendReady(input, send);
  input.focus();
  try {
    input.setSelectionRange(text.length, text.length);
  } catch {
    // ignore inputs that cannot hold a selection range
  }
}

const PROMPT_SCHEDULE_INTERVALS = [
  ["15", "Every 15 minutes"],
  ["60", "Every hour"],
  ["360", "Every 6 hours"],
  ["1440", "Daily"],
  ["10080", "Weekly"],
];

/** Weekday toggles in Monday-first display order; values match JS `getDay()` (0=Sunday). */
const PROMPT_SCHEDULE_DAYS = [
  { value: 1, label: "M", short: "Mon", full: "Monday" },
  { value: 2, label: "T", short: "Tue", full: "Tuesday" },
  { value: 3, label: "W", short: "Wed", full: "Wednesday" },
  { value: 4, label: "T", short: "Thu", full: "Thursday" },
  { value: 5, label: "F", short: "Fri", full: "Friday" },
  { value: 6, label: "S", short: "Sat", full: "Saturday" },
  { value: 0, label: "S", short: "Sun", full: "Sunday" },
];

const PROMPT_SCHEDULE_DELIVERIES = [
  ["chat", "In-app chat thread"],
  ["slack_channel", "Slack channel"],
  ["slack_dm", "Slack DM"],
];

const PROMPT_SCHEDULE_SLACK_UNAVAILABLE =
  "Connect Slack in Team Settings → Apps to deliver there.";

function promptScheduleDatetimeLocalValue(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function promptScheduleFormatTime(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || "").trim());
  if (!match) return "";
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const suffix = hours >= 12 ? "PM" : "AM";
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

function promptScheduleSelectedDays(backdrop) {
  const selected = [...backdrop.querySelectorAll("[data-prompt-schedule-day]")]
    .filter((btn) => btn.getAttribute("aria-pressed") === "true")
    .map((btn) => Number(btn.getAttribute("data-prompt-schedule-day")))
    .filter((value) => Number.isInteger(value) && value >= 0 && value <= 6);
  return PROMPT_SCHEDULE_DAYS.map((day) => day.value).filter((value) => selected.includes(value));
}

function promptScheduleNormalizeInterval(value, fallback = 60) {
  const minutes = Number(value);
  if (!Number.isFinite(minutes)) return fallback;
  return PROMPT_SCHEDULE_INTERVALS.some(([allowed]) => Number(allowed) === minutes)
    ? Math.trunc(minutes)
    : fallback;
}

function promptScheduleNormalizeTime(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || "").trim());
  if (!match) return "";
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return "";
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return "";
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function promptScheduleNormalizeDays(value) {
  const raw = Array.isArray(value) ? value : String(value || "").split(",");
  const values = raw
    .map((item) => Number(String(item).trim()))
    .filter((item) => Number.isInteger(item) && item >= 0 && item <= 6);
  return PROMPT_SCHEDULE_DAYS.map((day) => day.value).filter((day) => values.includes(day));
}

function promptScheduleNormalizeRunAt(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(raw)) {
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? "" : promptScheduleDatetimeLocalValue(parsed);
  }
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{1,2}):(\d{2})/.exec(raw);
  if (!match) return "";
  const time = promptScheduleNormalizeTime(`${match[2]}:${match[3]}`);
  return time ? `${match[1]}T${time}` : "";
}

function openPromptScheduleModal({
  promptId = "",
  title = "Prompt",
  prompt = "",
  mode = "once",
  runAt = "",
  interval = 60,
  timeOfDay = "09:00",
  daysOfWeek = [],
  delivery = null,
} = {}) {
  if (!activeMemberId) {
    toast("Open a member before creating an automation.", true);
    return;
  }
  const promptText = String(prompt || "").trim();
  if (!promptText) {
    toast("This prompt has no text to automate.", true);
    return;
  }
  document.getElementById("prompt-schedule-backdrop")?.remove();
  const member = memberPromptPickerMember();
  const memberName = member?.name || activeMemberId;
  const safeTitle = String(title || "").trim() || "Prompt";
  const prefillMode = mode === "recurring" ? "recurring" : "once";
  const prefillInterval = promptScheduleNormalizeInterval(interval, 60);
  const prefillTime = promptScheduleNormalizeTime(timeOfDay) || "09:00";
  const prefillDays = promptScheduleNormalizeDays(daysOfWeek);
  const prefillDelivery =
    typeof delivery === "string"
      ? { type: delivery }
      : delivery && typeof delivery === "object"
        ? delivery
        : {};
  const rawPrefillDeliveryType = String(prefillDelivery.type || "").trim();
  const prefillDeliveryType = PROMPT_SCHEDULE_DELIVERIES.some(
    ([value]) => value === rawPrefillDeliveryType,
  )
    ? rawPrefillDeliveryType
    : "chat";
  const prefillDeliveryChannel = String(prefillDelivery.channel || "").trim();
  const prefillDeliveryWho = String(prefillDelivery.who || "").trim();
  const defaultRunAt = promptScheduleDatetimeLocalValue(new Date(Date.now() + 10 * 60_000));
  const prefillRunAt = promptScheduleNormalizeRunAt(runAt) || defaultRunAt;
  const backdrop = document.createElement("div");
  backdrop.id = "prompt-schedule-backdrop";
  backdrop.className = "prompt-schedule-backdrop";
  backdrop.innerHTML = `
    <div class="prompt-schedule-modal" role="dialog" aria-modal="true" aria-labelledby="prompt-schedule-title">
      <div class="prompt-schedule-head">
        <div>
          <h2 id="prompt-schedule-title">New automation</h2>
          <p class="prompt-schedule-hint">Automatically runs this prompt with ${escapeHtml(memberName)} on your schedule.</p>
        </div>
        <button type="button" class="ghost" data-prompt-schedule-cancel aria-label="Close">Close</button>
      </div>
      <form id="prompt-schedule-form" class="prompt-schedule-form" autocomplete="off">
        <label class="prompt-schedule-field">
          <span>Prompt</span>
          <textarea id="prompt-schedule-prompt" rows="4">${escapeHtml(promptText)}</textarea>
        </label>
        <label class="prompt-schedule-field">
          <span>Label (optional)</span>
          <input id="prompt-schedule-name" type="text" value="${escapeHtml(safeTitle)}" placeholder="e.g. Morning backlog sweep" />
        </label>
        <label class="prompt-schedule-field">
          <span>Deliver output to</span>
          <select id="prompt-schedule-delivery">
            ${PROMPT_SCHEDULE_DELIVERIES.map(
              ([value, label]) =>
                `<option value="${value}" ${prefillDeliveryType === value ? "selected" : ""}>${label}</option>`,
            ).join("")}
          </select>
        </label>
        <p class="prompt-schedule-hint prompt-schedule-delivery-note ${prefillDeliveryType === "chat" ? "" : "hidden"}" id="prompt-schedule-delivery-chat-wrap">
          Creates a new visible thread in the member's Chats tab titled with the automation label.
        </p>
        <label class="prompt-schedule-field ${prefillDeliveryType === "slack_channel" ? "" : "hidden"}" id="prompt-schedule-slack-channel-wrap">
          <span>Slack channel</span>
          <select id="prompt-schedule-slack-channel" disabled>
            <option value="" disabled selected>Loading channels…</option>
          </select>
          <span class="prompt-schedule-delivery-note hidden" id="prompt-schedule-slack-channel-hint"></span>
        </label>
        <label class="prompt-schedule-field ${prefillDeliveryType === "slack_dm" ? "" : "hidden"}" id="prompt-schedule-slack-who-wrap">
          <span>Send Slack DM to</span>
          <input id="prompt-schedule-slack-who" type="text" value="${escapeHtml(prefillDeliveryWho)}" placeholder="name, email, or U… user id" />
          <span class="prompt-schedule-delivery-note">We'll resolve this teammate from your Slack workspace.</span>
        </label>
        <div class="prompt-schedule-row">
          <label class="prompt-schedule-field">
            <span>Type</span>
            <select id="prompt-schedule-mode">
              <option value="once" ${prefillMode === "once" ? "selected" : ""}>One-time</option>
              <option value="recurring" ${prefillMode === "recurring" ? "selected" : ""}>Recurring</option>
            </select>
          </label>
          <label class="prompt-schedule-field" id="prompt-schedule-run-at-wrap">
            <span>Run at</span>
            <input id="prompt-schedule-run-at" type="datetime-local" value="${escapeHtml(prefillRunAt)}" />
          </label>
          <label class="prompt-schedule-field hidden" id="prompt-schedule-interval-wrap">
            <span>Frequency</span>
            <select id="prompt-schedule-interval">
              ${PROMPT_SCHEDULE_INTERVALS.map(
                ([value, label]) =>
                  `<option value="${value}" ${Number(value) === prefillInterval ? "selected" : ""}>${label}</option>`,
              ).join("")}
            </select>
          </label>
        </div>
        <div class="prompt-schedule-recurring-grid hidden" id="prompt-schedule-recurring-wrap">
          <label class="prompt-schedule-field" id="prompt-schedule-time-wrap">
            <span id="prompt-schedule-time-label">At time</span>
            <input id="prompt-schedule-time" type="time" value="${escapeHtml(prefillTime)}" />
          </label>
          <div class="prompt-schedule-days" id="prompt-schedule-days-wrap">
            <span class="prompt-schedule-days-label">Days</span>
            <div class="prompt-schedule-days-row" role="group" aria-label="Days of week">
              ${PROMPT_SCHEDULE_DAYS.map(
                (day) =>
                  `<button type="button" class="prompt-schedule-day" data-prompt-schedule-day="${day.value}" aria-pressed="${prefillDays.includes(day.value) ? "true" : "false"}" title="${day.full}" aria-label="${day.full}">${day.label}</button>`,
              ).join("")}
            </div>
          </div>
          <p class="prompt-schedule-days-hint hidden" id="prompt-schedule-days-hint"></p>
        </div>
        <div class="prompt-schedule-actions">
          <button type="button" class="ghost prompt-schedule-preview-btn" data-prompt-schedule-preview>Preview in new chat</button>
          <button type="button" class="ghost" data-prompt-schedule-cancel>Cancel</button>
          <button type="submit" class="primary" id="prompt-schedule-submit">Create automation</button>
        </div>
      </form>
    </div>`;
  document.body.appendChild(backdrop);

  const close = () => {
    window.removeEventListener("keydown", onKey);
    backdrop.remove();
  };
  const onKey = (e) => {
    if (e.key === "Escape") close();
  };
  window.addEventListener("keydown", onKey);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.querySelectorAll("[data-prompt-schedule-cancel]").forEach((btn) => {
    btn.addEventListener("click", close);
  });

  const modeSel = backdrop.querySelector("#prompt-schedule-mode");
  const intervalSel = backdrop.querySelector("#prompt-schedule-interval");
  const timeInput = backdrop.querySelector("#prompt-schedule-time");
  const daysWrap = backdrop.querySelector("#prompt-schedule-days-wrap");
  const daysHint = backdrop.querySelector("#prompt-schedule-days-hint");
  const timeLabel = backdrop.querySelector("#prompt-schedule-time-label");
  const deliverySel = backdrop.querySelector("#prompt-schedule-delivery");
  const deliveryChatWrap = backdrop.querySelector("#prompt-schedule-delivery-chat-wrap");
  const slackChannelWrap = backdrop.querySelector("#prompt-schedule-slack-channel-wrap");
  const slackChannelSel = backdrop.querySelector("#prompt-schedule-slack-channel");
  const slackChannelHint = backdrop.querySelector("#prompt-schedule-slack-channel-hint");
  const slackWhoWrap = backdrop.querySelector("#prompt-schedule-slack-who-wrap");
  const slackWhoInput = backdrop.querySelector("#prompt-schedule-slack-who");

  let slackChannels = [];
  let slackChannelsError = "";
  let slackChannelsLoaded = false;
  let slackChannelsLoading = false;

  const setSlackChannelHint = (message) => {
    if (!slackChannelHint) return;
    const text = String(message || "").trim();
    slackChannelHint.textContent = text;
    slackChannelHint.classList.toggle("hidden", !text);
  };

  const applySlackChannelPrefill = () => {
    if (!slackChannelSel || !prefillDeliveryChannel) return;
    const wanted = prefillDeliveryChannel.toLowerCase();
    const wantedBare = wanted.replace(/^#/, "");
    const match = slackChannels.find((channel) => {
      const value = channel.value.toLowerCase();
      return (
        channel.value === prefillDeliveryChannel ||
        value === wanted ||
        channel.label.toLowerCase() === wanted ||
        value.replace(/^#/, "") === wantedBare ||
        (channel.id && channel.id === prefillDeliveryChannel)
      );
    });
    if (match) slackChannelSel.value = match.value;
  };

  const loadSlackChannels = async () => {
    if (slackChannelsLoaded || slackChannelsLoading) return;
    slackChannelsLoading = true;
    setSlackChannelHint("");
    if (slackChannelSel) {
      slackChannelSel.disabled = true;
      slackChannelSel.innerHTML = `<option value="" disabled selected>Loading channels…</option>`;
    }
    try {
      const payload = await api("/api/slack/channels");
      const rawChannels = Array.isArray(payload?.channels) ? payload.channels : [];
      slackChannels = rawChannels
        .map((channel) => {
          const value = String(
            channel?.value || channel?.label || channel?.name || "",
          ).trim();
          if (!value) return null;
          const label = String(
            channel?.label || channel?.value || channel?.name || value,
          ).trim();
          return {
            value,
            label: label || value,
            id: String(channel?.id || "").trim(),
          };
        })
        .filter(Boolean);
      slackChannelsError = String(payload?.error || "").trim();
    } catch (err) {
      slackChannels = [];
      slackChannelsError = err instanceof Error ? err.message : String(err);
    }
    slackChannelsLoading = false;
    slackChannelsLoaded = true;
    if (!slackChannelSel) return;
    if (slackChannelsError || !slackChannels.length) {
      slackChannelSel.disabled = true;
      slackChannelSel.innerHTML = `<option value="" disabled selected>No Slack channels available</option>`;
      setSlackChannelHint(PROMPT_SCHEDULE_SLACK_UNAVAILABLE);
      return;
    }
    slackChannelSel.innerHTML = [
      `<option value="" disabled selected>Select a Slack channel…</option>`,
      ...slackChannels.map(
        (channel) =>
          `<option value="${escapeHtml(channel.value)}">${escapeHtml(channel.label)}</option>`,
      ),
    ].join("");
    slackChannelSel.disabled = false;
    applySlackChannelPrefill();
  };

  const syncDelivery = () => {
    const type = deliverySel?.value || "chat";
    const isChat = type === "chat";
    const isSlackChannel = type === "slack_channel";
    const isSlackDm = type === "slack_dm";
    deliveryChatWrap?.classList.toggle("hidden", !isChat);
    slackChannelWrap?.classList.toggle("hidden", !isSlackChannel);
    slackWhoWrap?.classList.toggle("hidden", !isSlackDm);
    if (isSlackChannel) loadSlackChannels();
  };

  const updateDaysHint = () => {
    const recurring = modeSel?.value === "recurring";
    const mins = Number(intervalSel?.value || 60);
    const showDays = recurring && mins >= 1440;
    daysWrap?.classList.toggle("hidden", !showDays);
    daysHint?.classList.toggle("hidden", !showDays);
    if (!showDays || !daysHint) return;
    const selected = promptScheduleSelectedDays(backdrop);
    const names = selected
      .map((value) => PROMPT_SCHEDULE_DAYS.find((day) => day.value === value)?.short)
      .filter(Boolean);
    const timeText = promptScheduleFormatTime(timeInput?.value) || "the selected time";
    if (!names.length) {
      daysHint.textContent =
        mins >= 10080
          ? "Pick at least one day to run each week."
          : `Runs every day at ${timeText}.`;
    } else if (names.length === 7) {
      daysHint.textContent = `Runs every day at ${timeText}.`;
    } else {
      daysHint.textContent = `Runs on ${names.join(", ")} at ${timeText}.`;
    }
  };

  const syncMode = () => {
    const recurring = modeSel?.value === "recurring";
    backdrop.querySelector("#prompt-schedule-run-at-wrap")?.classList.toggle("hidden", recurring);
    backdrop.querySelector("#prompt-schedule-interval-wrap")?.classList.toggle("hidden", !recurring);
    backdrop.querySelector("#prompt-schedule-recurring-wrap")?.classList.toggle("hidden", !recurring);
    const mins = Number(intervalSel?.value || 60);
    if (timeLabel) timeLabel.textContent = mins >= 1440 ? "At time" : "Start at";
    updateDaysHint();
  };

  modeSel?.addEventListener("change", syncMode);
  intervalSel?.addEventListener("change", syncMode);
  timeInput?.addEventListener("input", updateDaysHint);
  timeInput?.addEventListener("change", updateDaysHint);
  deliverySel?.addEventListener("change", syncDelivery);

  backdrop.querySelectorAll("[data-prompt-schedule-day]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pressed = btn.getAttribute("aria-pressed") === "true";
      btn.setAttribute("aria-pressed", pressed ? "false" : "true");
      updateDaysHint();
    });
  });
  syncMode();
  syncDelivery();

  backdrop.querySelector("[data-prompt-schedule-preview]")?.addEventListener("click", () => {
    const promptEl = backdrop.querySelector("#prompt-schedule-prompt");
    const promptVal = promptEl?.value?.trim() || "";
    if (!promptVal) {
      toast("Prompt is required.", true);
      promptEl?.focus();
      return;
    }
    if (runPromptPreviewInNewChat(promptVal)) close();
  });

  const form = backdrop.querySelector("#prompt-schedule-form");
  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const promptEl = backdrop.querySelector("#prompt-schedule-prompt");
    const promptVal = promptEl?.value?.trim() || "";
    if (!promptVal) {
      toast("Prompt is required.", true);
      promptEl?.focus();
      return;
    }
    const mode = modeSel?.value === "recurring" ? "recurring" : "once";
    let cadence;
    if (mode === "once") {
      const runAtVal = backdrop.querySelector("#prompt-schedule-run-at")?.value?.trim() || "";
      const runAt = runAtVal ? new Date(runAtVal) : null;
      if (!runAt || Number.isNaN(runAt.getTime())) {
        toast("Pick a run date/time.", true);
        return;
      }
      cadence = { run_at: runAt.toISOString() };
    } else {
      const interval = Number(intervalSel?.value || 60);
      const timeOfDay = timeInput?.value?.trim() || "";
      if (!timeOfDay) {
        toast("Pick a run time.", true);
        timeInput?.focus();
        return;
      }
      const days = interval >= 1440 ? promptScheduleSelectedDays(backdrop) : [];
      if (interval >= 10080 && !days.length) {
        toast("Pick at least one day to repeat on.", true);
        return;
      }
      cadence = {
        interval_minutes: interval,
        time_of_day: timeOfDay,
        days_of_week: days.length ? days : null,
        timezone_offset_minutes: -new Date().getTimezoneOffset(),
      };
    }
    const deliveryType = deliverySel?.value || "chat";
    let delivery;
    if (deliveryType === "slack_channel") {
      if (slackChannelsLoading && !slackChannelsLoaded) {
        toast("Still loading Slack channels. Try again in a moment.", true);
        return;
      }
      if (slackChannelsError || !slackChannels.length) {
        toast(PROMPT_SCHEDULE_SLACK_UNAVAILABLE, true);
        deliverySel?.focus();
        return;
      }
      const channelVal = slackChannelSel?.value?.trim() || "";
      if (!channelVal) {
        toast("Pick a Slack channel to deliver to.", true);
        slackChannelSel?.focus();
        return;
      }
      delivery = { type: "slack_channel", channel: channelVal };
    } else if (deliveryType === "slack_dm") {
      const whoVal = slackWhoInput?.value?.trim() || "";
      if (!whoVal) {
        toast("Enter a Slack recipient (name, email, or user ID).", true);
        slackWhoInput?.focus();
        return;
      }
      delivery = { type: "slack_dm", who: whoVal };
    } else {
      delivery = { type: "chat" };
    }
    const labelVal = backdrop.querySelector("#prompt-schedule-name")?.value?.trim() || safeTitle;
    const submit = backdrop.querySelector("#prompt-schedule-submit");
    if (submit) {
      submit.disabled = true;
      submit.textContent = "Creating…";
    }
    try {
      const created = await api(`/api/members/${encodeURIComponent(activeMemberId)}/schedules`, {
        method: "POST",
        body: JSON.stringify({
          ...(promptId ? { prompt_id: promptId } : {}),
          prompt: promptVal,
          prompt_title: safeTitle,
          name: labelVal,
          mode,
          delivery,
          ...cadence,
        }),
      });
      if (created?.workflow) {
        if (Array.isArray(state.workflows)) {
          state.workflows = [
            ...state.workflows.filter((w) => w.id !== created.workflow.id),
            created.workflow,
          ];
        }
        if (Array.isArray(memberDetailCache?.workflows)) {
          memberDetailCache.workflows = [
            ...memberDetailCache.workflows.filter((w) => w.id !== created.workflow.id),
            created.workflow,
          ];
        }
        if (typeof populateSchedulerWorkflowSelect === "function") {
          populateSchedulerWorkflowSelect(state.workflows || [created.workflow]);
        }
      }
      close();
      toast(`Automation created — ${labelVal}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), true);
      if (submit) {
        submit.disabled = false;
        submit.textContent = "Create automation";
      }
    }
  });
  backdrop.querySelector("#prompt-schedule-prompt")?.focus();
}

const PROMPT_SCHEDULE_LINK_PARAMS = [
  "schedule_prompt",
  "schedule_prompt_id",
  "schedule_title",
  "schedule_label",
  "schedule_mode",
  "schedule_interval",
  "schedule_interval_minutes",
  "schedule_time",
  "schedule_days",
  "schedule_run_at",
];

const PROMPT_PREVIEW_LINK_PARAMS = [
  "preview_prompt",
  "preview_prompt_id",
  "preview_title",
  "preview_label",
];

function promptScheduleLinkTargetFromPath(pathname) {
  const match = /^\/team\/[^/]+\/members\/([^/]+)\/chat(?:\/([^/]+))?\/?$/.exec(String(pathname || ""));
  if (!match) return null;
  try {
    return {
      memberId: decodeURIComponent(match[1]),
      chatId: match[2] ? decodeURIComponent(match[2]) : null,
    };
  } catch {
    return null;
  }
}

function promptScheduleLinkPromptFromParams(params, prefix) {
  const rawPrompt = (params.get(`${prefix}_prompt`) || "").trim();
  const rawPromptId = (params.get(`${prefix}_prompt_id`) || "").trim();
  const libraryItem = rawPromptId
    ? MEMBER_PROACTIVITY_PROMPTS.find((entry) => entry.id === rawPromptId) || null
    : null;
  const prompt = rawPrompt || libraryItem?.prompt || "";
  if (!prompt) return null;
  const title =
    (params.get(`${prefix}_title`) || params.get(`${prefix}_label`) || libraryItem?.title || "").trim() ||
    "Prompt";
  return { promptId: libraryItem?.id || rawPromptId, title, prompt };
}

/** Parse `?schedule_prompt=...` query parameters from a same-origin chat link. */
function promptSchedulePrefillFromUrl(rawUrl) {
  let url;
  try {
    url = new URL(String(rawUrl || ""), window.location.origin);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin) return null;
  const params = url.searchParams;
  if (!PROMPT_SCHEDULE_LINK_PARAMS.some((key) => params.has(key))) return null;
  const promptTarget = promptScheduleLinkPromptFromParams(params, "schedule");
  if (!promptTarget) return null;

  const modeParam = (params.get("schedule_mode") || "").trim().toLowerCase();
  const intervalRaw =
    params.get("schedule_interval") ?? params.get("schedule_interval_minutes") ?? "";
  const timeRaw = params.get("schedule_time") || "";
  const daysRaw = params.get("schedule_days") || "";
  const runAtRaw = params.get("schedule_run_at") || "";
  const mode =
    modeParam === "recurring" || modeParam === "once"
      ? modeParam
      : intervalRaw || timeRaw || daysRaw
        ? "recurring"
        : "once";
  const interval = mode === "recurring" ? promptScheduleNormalizeInterval(intervalRaw, 1440) : 60;

  return {
    url,
    prefill: {
      promptId: promptTarget.promptId,
      title: promptTarget.title,
      prompt: promptTarget.prompt,
      mode,
      interval,
      timeOfDay: promptScheduleNormalizeTime(timeRaw) || "09:00",
      daysOfWeek: promptScheduleNormalizeDays(daysRaw),
      runAt: runAtRaw,
    },
  };
}

/** Parse `?preview_prompt=...` query parameters from a same-origin chat link. */
function promptPreviewFromUrl(rawUrl) {
  let url;
  try {
    url = new URL(String(rawUrl || ""), window.location.origin);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin) return null;
  const params = url.searchParams;
  if (!PROMPT_PREVIEW_LINK_PARAMS.some((key) => params.has(key))) return null;
  const preview = promptScheduleLinkPromptFromParams(params, "preview");
  if (!preview) return null;
  return { url, preview };
}

function promptLinkActionFromUrl(rawUrl) {
  const schedule = promptSchedulePrefillFromUrl(rawUrl);
  if (schedule) return { kind: "schedule", ...schedule };
  const preview = promptPreviewFromUrl(rawUrl);
  if (preview) return { kind: "preview", ...preview };
  return null;
}

function runPromptPreviewInNewChat(prompt) {
  if (!activeMemberId) {
    toast("Open a member before previewing a prompt.", true);
    return false;
  }
  if (chatBusy) {
    toast("Wait for the current reply to finish.", true);
    return false;
  }
  if (typeof startChatFromHome !== "function") {
    toast("Chat is not available right now.", true);
    return false;
  }
  startChatFromHome(prompt).catch((err) => toast(err?.message || "Could not preview prompt", true));
  return true;
}

/** Open the Prompt Library with the linked prompt featured so it can be scheduled. */
function openPromptPreviewLibrary(preview) {
  if (!activeMemberId) {
    toast("Open a member before previewing a prompt.", true);
    return false;
  }
  if (typeof openMemberPromptLibraryModal === "function") {
    openMemberPromptLibraryModal({ preview });
    return true;
  }
  if (preview?.prompt && typeof fillMemberPromptComposer === "function") {
    fillMemberPromptComposer(preview.prompt);
    return true;
  }
  toast("Prompt preview is not available right now.", true);
  return false;
}

function applyPromptScheduleLinkFromLocation(memberId = activeMemberId) {
  if (!memberId || !activeMemberId || activeMemberId !== memberId) return false;
  if (!window.location.search) return false;
  const action = promptLinkActionFromUrl(window.location.href);
  if (!action) return false;
  const target = promptScheduleLinkTargetFromPath(action.url.pathname);
  if (target?.memberId && target.memberId !== memberId) return false;
  const preview = action.kind === "preview" ? action.preview : null;
  const prefill = action.kind === "schedule" ? action.prefill : null;
  history.replaceState(null, "", window.location.pathname);
  if (preview) {
    openPromptPreviewLibrary(preview);
    return true;
  }
  if (prefill) openPromptScheduleModal(prefill);
  return true;
}

function handlePromptScheduleLinkClick(event) {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target instanceof Element ? event.target.closest?.("a[href]") : null;
  if (!link || link.hasAttribute("download")) return;
  const action = promptLinkActionFromUrl(link.getAttribute("href") || "");
  if (!action) return;
  event.preventDefault();
  const target = promptScheduleLinkTargetFromPath(action.url.pathname);
  if (action.kind === "preview") {
    if (activeMemberId && target?.memberId === activeMemberId) {
      openPromptPreviewLibrary(action.preview);
      return;
    }
    navigate(`${action.url.pathname}${action.url.search}`);
    return;
  }
  if (
    activeMemberId &&
    target?.memberId === activeMemberId &&
    action.url.pathname === window.location.pathname
  ) {
    openPromptScheduleModal(action.prefill);
    return;
  }
  navigate(`${action.url.pathname}${action.url.search}`);
}

document.addEventListener("click", handlePromptScheduleLinkClick);

function clearMemberPromptFilters() {
  memberPromptPickerState.proactivityQuery = "";
  memberPromptPickerState.proactivityCategory = null;
  memberPromptPickerState.proactivityApp = "all";
  memberPromptPickerState.proactivitySort = "recommended";
  renderMemberPromptPicker();
  document.getElementById("mw-proactivity-search")?.focus();
}

function initMemberPromptPicker() {
  const root = document.getElementById("mw-prompt-picker");
  if (!root) return;

  root.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    if (target.closest("[data-mw-prompt-clear]")) {
      clearMemberPromptFilters();
      return;
    }

    const scheduleBtn = target.closest("[data-mw-prompt-schedule]");
    if (scheduleBtn) {
      const promptId = scheduleBtn.getAttribute("data-mw-prompt-schedule") || "";
      const item = MEMBER_PROACTIVITY_PROMPTS.find((entry) => entry.id === promptId) || null;
      if (item) {
        const missing = memberPromptPickerProactivityMissingApps(item);
        if (missing.length) {
          const names = missing.map(memberPromptPickerAppName).join(", ");
          toast(`Connect ${names} to use this prompt.`, true);
          return;
        }
      }
      const fallbackCard = scheduleBtn
        .closest(".mw-prompt-card-wrap")
        ?.querySelector("[data-mw-prompt]");
      openPromptScheduleModal({
        promptId,
        title: item?.title || "Prompt",
        prompt: item?.prompt || fallbackCard?.getAttribute("data-mw-prompt") || "",
      });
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
      fillMemberPromptComposer(prompt);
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
        target.blur();
      }
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const first = memberPromptPickerProactivityList()[0];
      if (first) fillMemberPromptComposer(first.prompt);
    }
  });
}

initMemberPromptPicker();

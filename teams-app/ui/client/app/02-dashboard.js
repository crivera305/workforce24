// 02-dashboard.js — Execution contribution heatmap, dashboard, members list, and page helpers. (source lines 788-1246; concatenated in filename order into /app.js)
function setKpi(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

/** Local calendar YYYY-MM-DD (not UTC), matching contribution-cell days. */
function toLocalDateKey(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function startOfLocalDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addLocalDays(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/** Failed/errored workflow runs counted by the error heatmap. */
function isFailedExecution(ex) {
  return String(ex?.status || "").toLowerCase() === "failed";
}

/**
 * Build a GitHub-style contribution calendar for the last ~52 weeks.
 * Weeks start on Sunday; intensity is based on executions that day.
 * Pass `{ include }` to restrict counting to a subset (e.g. failures only).
 */
function buildExecutionContributionData(executions, options = {}) {
  const include = typeof options.include === "function" ? options.include : null;
  const byDay = new Map();
  for (const ex of executions || []) {
    if (include && !include(ex)) continue;
    const key = toLocalDateKey(ex.created_at);
    if (!key) continue;
    const list = byDay.get(key) || [];
    list.push(ex);
    byDay.set(key, list);
  }
  for (const list of byDay.values()) {
    list.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  }

  const today = startOfLocalDay(new Date());
  const end = addLocalDays(today, 6 - today.getDay()); // Saturday of this week
  const start = addLocalDays(end, -(52 * 7 - 1)); // 53 weeks of days, Sunday-aligned

  const days = [];
  for (let cursor = start; cursor <= end; cursor = addLocalDays(cursor, 1)) {
    const key = toLocalDateKey(cursor);
    const items = byDay.get(key) || [];
    days.push({
      date: key,
      count: items.length,
      items,
      dow: cursor.getDay(),
      month: cursor.getMonth(),
      year: cursor.getFullYear(),
      future: cursor > today,
    });
  }

  const activeCounts = days.filter((d) => d.count > 0).map((d) => d.count);
  const max = activeCounts.length ? Math.max(...activeCounts) : 0;
  const levelFor = (count) => {
    if (!count || max <= 0) return 0;
    if (count <= Math.max(1, Math.ceil(max * 0.25))) return 1;
    if (count <= Math.max(2, Math.ceil(max * 0.5))) return 2;
    if (count <= Math.max(3, Math.ceil(max * 0.75))) return 3;
    return 4;
  };

  const weeks = [];
  for (let i = 0; i < days.length; i += 7) {
    weeks.push(days.slice(i, i + 7).map((d) => ({ ...d, level: d.future ? 0 : levelFor(d.count) })));
  }

  const monthLabels = [];
  let lastMonth = -1;
  weeks.forEach((week, weekIndex) => {
    const first = week.find((d) => !d.future) || week[0];
    if (!first) return;
    if (first.month !== lastMonth) {
      monthLabels.push({
        weekIndex,
        label: new Date(first.year, first.month, 1).toLocaleString(undefined, { month: "short" }),
      });
      lastMonth = first.month;
    }
  });

  const total = days.reduce((sum, d) => sum + (d.future ? 0 : d.count), 0);
  return { weeks, monthLabels, total, start: toLocalDateKey(start), end: toLocalDateKey(today) };
}

/** Contribution calendar for failed executions only (error heatmap). */
function buildErrorContributionData(executions) {
  return buildExecutionContributionData(executions, { include: isFailedExecution });
}

function contribKindAttrs(kind) {
  return kind === "errors"
    ? { noun: "failed execution", plural: "failed executions", learn: "How errors are counted" }
    : { noun: "execution", plural: "executions", learn: "How executions are counted" };
}

function formatContribDayLabel(day) {
  return new Date(`${day.date}T12:00:00`).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatContribTooltip(day, kind = "activity") {
  const { noun, plural } = contribKindAttrs(kind);
  if (day.future) return `No ${plural} yet`;
  const when = formatContribDayLabel(day);
  if (!day.count) return `No ${plural} on ${when}`;
  return `${day.count} ${noun}${day.count === 1 ? "" : "s"} on ${when}`;
}

/** Count + date only for the floating day hover tip. */
function formatContribTooltipHtml(day, kind = "activity") {
  const { noun, plural } = contribKindAttrs(kind);
  if (day.future) {
    return `<div class="contrib-tip-title">No ${escapeHtml(plural)} yet</div>`;
  }
  const when = formatContribDayLabel(day);
  if (!day.count) {
    return `<div class="contrib-tip-title">No ${escapeHtml(plural)} on ${escapeHtml(when)}</div>`;
  }
  return `<div class="contrib-tip-title">${day.count} ${escapeHtml(noun)}${day.count === 1 ? "" : "s"} on ${escapeHtml(when)}</div>`;
}

/** Day lookups for hover tips per graph kind; rebuilt whenever the graphs render. */
let contribDaysByGraph = { activity: new Map(), errors: new Map() };
let contribTipHideTimer = 0;

function contribGraphKind(el) {
  return el?.closest?.("[data-contrib-graph]")?.getAttribute("data-contrib-graph") === "errors"
    ? "errors"
    : "activity";
}

function getContribTooltipEl() {
  let tip = document.getElementById("dash-contrib-tooltip");
  if (tip) return tip;
  tip = document.createElement("div");
  tip.id = "dash-contrib-tooltip";
  tip.className = "contrib-tooltip";
  tip.setAttribute("role", "tooltip");
  tip.hidden = true;
  document.body.appendChild(tip);
  return tip;
}

function hideContribTooltip() {
  window.clearTimeout(contribTipHideTimer);
  const tip = document.getElementById("dash-contrib-tooltip");
  if (!tip) return;
  tip.hidden = true;
  tip.classList.remove("is-visible");
  tip.innerHTML = "";
}

function positionContribTooltip(tip, cell) {
  const rect = cell.getBoundingClientRect();
  const tipRect = tip.getBoundingClientRect();
  const pad = 8;
  let left = rect.left + rect.width / 2 - tipRect.width / 2;
  left = Math.max(pad, Math.min(left, window.innerWidth - tipRect.width - pad));
  let top = rect.top - tipRect.height - 10;
  let placement = "above";
  if (top < pad) {
    top = rect.bottom + 10;
    placement = "below";
  }
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
  tip.dataset.placement = placement;
}

function showContribTooltip(cell) {
  window.clearTimeout(contribTipHideTimer);
  const date = cell.getAttribute("data-date");
  if (!date) return;
  const kind = contribGraphKind(cell);
  const day = (contribDaysByGraph[kind] || contribDaysByGraph.activity).get(date);
  if (!day) return;

  const tip = getContribTooltipEl();
  tip.innerHTML = formatContribTooltipHtml(day, kind);
  tip.hidden = false;
  tip.classList.add("is-visible");
  // Measure then place (tip may change size when content updates).
  tip.style.left = "0px";
  tip.style.top = "0px";
  positionContribTooltip(tip, cell);
}

/**
 * The ~53-week grid can be wider than its panel. Default to the latest week
 * (right edge) so recent activity is visible, or center an active day filter.
 * Hidden panels report clientWidth 0; callers re-run this when the panel shows.
 */
function scrollContribScrollToActivity(scroll, selectedDay = workspaceExecFilters.day) {
  if (!scroll || scroll.clientWidth <= 0) return;
  const selected = selectedDay ? scroll.querySelector(".contrib-cell.is-selected") : null;
  if (selected) {
    const cellRect = selected.getBoundingClientRect();
    const scrollRect = scroll.getBoundingClientRect();
    scroll.scrollLeft += cellRect.left - scrollRect.left - (scroll.clientWidth - cellRect.width) / 2;
  } else {
    scroll.scrollLeft = scroll.scrollWidth;
  }
}

function syncVisibleContribScrolls() {
  document.querySelectorAll("[data-contrib-graph] .contrib-scroll").forEach((scroll) => {
    scrollContribScrollToActivity(scroll);
  });
}

function buildContributionGraphMarkup({ weeks, monthLabels, kind = "activity", selectedDay = "" }) {
  const { learn } = contribKindAttrs(kind);
  const monthRow = monthLabels
    .map(
      (m) =>
        `<span class="contrib-month" style="grid-column: ${m.weekIndex + 2}">${escapeHtml(m.label)}</span>`,
    )
    .join("");

  const weekCols = weeks
    .map((week) => {
      const cells = week
        .map((day) => {
          const selected = selectedDay && day.date === selectedDay ? " is-selected" : "";
          return `
          <button
            type="button"
            class="contrib-cell level-${day.level}${day.future ? " is-future" : ""}${selected}"
            data-date="${escapeHtml(day.date)}"
            data-count="${day.count}"
            aria-label="${escapeHtml(formatContribTooltip(day, kind))}"
            ${selected ? 'aria-pressed="true"' : ""}
          ></button>`;
        })
        .join("");
      return `<div class="contrib-week">${cells}</div>`;
    })
    .join("");

  return `
    <div class="contrib-scroll">
      <div class="contrib-months" style="--contrib-weeks: ${weeks.length};">${monthRow}</div>
      <div class="contrib-body">
        <div class="contrib-dow" aria-hidden="true">
          <span></span><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span>
        </div>
        <div class="contrib-weeks">${weekCols}</div>
      </div>
    </div>
    <div class="contrib-footer">
      <button type="button" class="contrib-link contrib-learn">${escapeHtml(learn)}</button>
      <div class="contrib-legend" aria-hidden="true">
        <span>Less</span>
        <span class="contrib-cell level-0"></span>
        <span class="contrib-cell level-1"></span>
        <span class="contrib-cell level-2"></span>
        <span class="contrib-cell level-3"></span>
        <span class="contrib-cell level-4"></span>
        <span>More</span>
      </div>
    </div>`;
}

function renderExecutionContributionGraph(executions) {
  const hosts = document.querySelectorAll("[data-contrib-graph]");
  if (!hosts.length) return;

  hideContribTooltip();
  const selectedDay = workspaceExecFilters.day || "";
  const datasets = {
    activity: buildExecutionContributionData(executions),
    errors: buildErrorContributionData(executions),
  };

  contribDaysByGraph = { activity: new Map(), errors: new Map() };
  for (const [kind, data] of Object.entries(datasets)) {
    for (const week of data.weeks) {
      for (const day of week) {
        contribDaysByGraph[kind].set(day.date, day);
      }
    }
  }

  hosts.forEach((host) => {
    const kind = host.getAttribute("data-contrib-graph") === "errors" ? "errors" : "activity";
    const data = datasets[kind];
    host.innerHTML = buildContributionGraphMarkup({
      weeks: data.weeks,
      monthLabels: data.monthLabels,
      kind,
      selectedDay,
    });
    const panel = host.closest(".contrib-panel");
    panel?.querySelectorAll("[data-contrib-total]").forEach((el) => {
      el.textContent = String(data.total);
    });
    host.querySelectorAll(".contrib-scroll").forEach((scroll) => {
      scrollContribScrollToActivity(scroll, selectedDay);
    });
  });
}

function formatRelativeWhen(iso) {
  const ms = Date.parse(String(iso || ""));
  if (!Number.isFinite(ms)) return "";
  const diff = Math.max(0, Date.now() - ms);
  if (diff < 60_000) return "just now";
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function memberAppLabels(member) {
  const apps = Array.isArray(member?.apps) ? member.apps : [];
  return apps.map((id) => {
    const app =
      (catalogState.apps || []).find((item) => item.id === id) ||
      (catalogState.skills || []).find((item) => item.id === id);
    return app ? skillDisplayName(app) : id;
  });
}

function memberActivitySummary(member) {
  const activity = member?.last_activity;
  if (!activity) return null;
  const when = formatRelativeWhen(activity.at);
  if (activity.kind === "execution") {
    const workflow =
      activity.workflow_name || workflowLabel(activity.workflow_id) || activity.execution_id || "Execution";
    return {
      at: activity.at || "",
      when,
      status: activity.status || "",
      label: `${activity.execution_id || "Execution"} · ${workflow}`,
    };
  }
  return {
    at: activity.at || "",
    when,
    status: "",
    label: `Chat · ${activity.chat_title || "Untitled chat"}`,
  };
}

function memberActivityText(member) {
  const summary = memberActivitySummary(member);
  if (!summary) return "no activity yet";
  const parts = [summary.label];
  if (summary.status) parts.push(summary.status);
  if (summary.when) parts.push(summary.when);
  return parts.join(" · ");
}

/** Enabled schedules with a parseable next run, soonest first. */
function dashActiveSchedules(schedules) {
  const list = Array.isArray(schedules) ? schedules : state.schedules || [];
  return list
    .filter((sch) => sch && sch.enabled)
    .map((sch) => {
      const nextMs = Date.parse(String(sch.next_run_at || ""));
      return Number.isFinite(nextMs) ? { ...sch, nextMs } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.nextMs - b.nextMs);
}

function formatDashRunTime(ms, now = new Date()) {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const dayKey = toLocalDateKey(d);
  if (dayKey === toLocalDateKey(now)) return time;
  if (dayKey === toLocalDateKey(addLocalDays(startOfLocalDay(now), 1))) return `Tomorrow ${time}`;
  const date = d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
  return `${date}, ${time}`;
}

function formatDashRunCountdown(ms, nowMs = Date.now()) {
  const diff = ms - nowMs;
  if (diff <= 30_000) return "due now";
  if (diff < 60_000) return "in <1m";
  const minutes = Math.round(diff / 60_000);
  if (minutes < 60) return `in ${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const extraMins = minutes % 60;
  if (hours < 24) return extraMins ? `in ${hours}h ${extraMins}m` : `in ${hours}h`;
  const days = Math.floor(hours / 24);
  const extraHours = hours % 24;
  return extraHours ? `in ${days}d ${extraHours}h` : `in ${days}d`;
}

function formatDashScheduleCadence(sch) {
  if (sch.mode === "once") return "One-time";
  const mins = Math.max(1, Math.round(Number(sch.interval_minutes) || 60));
  let base;
  if (mins === 1440) base = "Daily";
  else if (mins === 10080) base = "Weekly";
  else if (mins % 60 === 0) base = `Every ${mins / 60}h`;
  else base = `Every ${mins}m`;
  const timeText = sch.time_of_day && typeof formatScheduleClockTime === "function"
    ? formatScheduleClockTime(sch.time_of_day) || String(sch.time_of_day)
    : "";
  return timeText ? `${base} at ${timeText}` : base;
}

/**
 * Project remaining runs for the local calendar day from active schedules.
 * Recurring schedules repeat every interval_minutes; overdue runs fire on the
 * next scheduler tick, so they are projected at "now" and flagged overdue.
 */
function dashRunsLeftToday(activeSchedules, now = new Date(), maxOccurrences = 24) {
  const nowMs = now.getTime();
  const dayStartMs = startOfLocalDay(now).getTime();
  const dayEndMs = addLocalDays(startOfLocalDay(now), 1).getTime();
  const runs = [];
  for (const sch of activeSchedules || []) {
    const intervalMinutes =
      sch.mode === "recurring" ? Math.max(1, Math.round(Number(sch.interval_minutes) || 60)) : null;
    const intervalMs = intervalMinutes ? intervalMinutes * 60_000 : null;
    const overdue = sch.nextMs < nowMs;
    let at = overdue ? nowMs : sch.nextMs;
    let guard = 0;
    while (at < dayEndMs && guard < maxOccurrences) {
      if (at >= dayStartMs) {
        runs.push({ schedule: sch, atMs: at, overdue: overdue && guard === 0, intervalMinutes });
      }
      if (!intervalMs) break;
      at += intervalMs;
      guard += 1;
    }
  }
  return runs.sort((a, b) => a.atMs - b.atMs);
}

function dashGroupRunsBySchedule(runs) {
  const groups = new Map();
  for (const run of runs || []) {
    const key = run.schedule?.id || run.schedule?.workflow_id || String(run.schedule?.name || "");
    const existing = groups.get(key);
    if (existing) {
      existing.runs.push(run);
      existing.lastAtMs = run.atMs;
    } else {
      groups.set(key, {
        schedule: run.schedule,
        runs: [run],
        firstAtMs: run.atMs,
        lastAtMs: run.atMs,
        overdue: Boolean(run.overdue),
      });
    }
  }
  return [...groups.values()];
}

function renderDashUpcomingRow(run, nowMs, extraMeta = "") {
  const sch = run.schedule;
  const workflowTitle = sch.workflow_name || workflowLabel(sch.workflow_id) || sch.workflow_id || "Workflow";
  const memberId = sch.member_id ? String(sch.member_id) : "";
  const memberName = sch.member_name || sch.member_id || "";
  const cadence = formatDashScheduleCadence(sch);
  const timeLabel = run.overdue ? "Due now" : formatDashRunTime(run.atMs, new Date(nowMs));
  const countdown = run.overdue ? "next check" : formatDashRunCountdown(run.atMs, nowMs);
  const meta = [memberName, cadence, extraMeta].filter(Boolean).join(" · ");
  return `
    <button type="button" class="dash-upcoming-row" data-dash-open-schedule="${escapeHtml(sch.id || "")}" data-dash-schedule-member="${escapeHtml(memberId)}" title="${escapeHtml(`${workflowTitle} · ${sch.next_run_at || ""}`)}">
      <span class="dash-upcoming-time">
        <strong>${escapeHtml(timeLabel)}</strong>
        <span class="meta">${escapeHtml(countdown)}</span>
      </span>
      <span class="dash-upcoming-body">
        <strong class="dash-upcoming-title">${escapeHtml(workflowTitle)}</strong>
        <span class="meta dash-upcoming-meta">${escapeHtml(meta)}</span>
      </span>
    </button>`;
}

function renderDashUpcoming() {
  const summaryEl = document.getElementById("dash-upcoming-summary");
  const nextEl = document.getElementById("dash-next-runs");
  const todayEl = document.getElementById("dash-today-runs");
  const countEl = document.getElementById("dash-today-count");
  if (!summaryEl && !nextEl && !todayEl) return;

  const all = Array.isArray(state.schedules) ? state.schedules : [];
  const active = dashActiveSchedules(all);
  const paused = all.filter((sch) => sch && !sch.enabled).length;
  const now = new Date();
  const nowMs = now.getTime();
  const todayRuns = dashRunsLeftToday(active, now);
  const nextRun = active[0];
  const titleOf = (sch) => sch.workflow_name || workflowLabel(sch.workflow_id) || sch.workflow_id || "Workflow";

  if (summaryEl) {
    if (!all.length) {
      summaryEl.textContent = "No automations yet.";
    } else if (!nextRun) {
      summaryEl.textContent = `All ${paused} automation${paused === 1 ? " is" : "s are"} paused — nothing is scheduled to run.`;
    } else {
      const parts = [
        `Next: ${titleOf(nextRun)} ${formatDashRunCountdown(nextRun.nextMs, nowMs)}`,
        todayRuns.length
          ? `${todayRuns.length} run${todayRuns.length === 1 ? "" : "s"} left today`
          : "no runs left today",
      ];
      if (paused) parts.push(`${paused} paused`);
      summaryEl.textContent = parts.join(" · ");
    }
  }

  if (nextEl) {
    if (!active.length) {
      nextEl.innerHTML = all.length
        ? `<p class="empty dash-upcoming-empty">All automations are paused.</p>`
        : `<p class="empty dash-upcoming-empty">No automations yet. Add one from a member's Automations.</p>`;
    } else {
      const visible = active.slice(0, 5);
      const hidden = active.length - visible.length;
      nextEl.innerHTML =
        visible
          .map((sch) => {
            const overdue = sch.nextMs < nowMs;
            return renderDashUpcomingRow(
              { schedule: sch, atMs: overdue ? nowMs : sch.nextMs, overdue },
              nowMs,
            );
          })
          .join("") +
        (hidden > 0
          ? `<p class="meta dash-upcoming-more">+${hidden} more automation${hidden === 1 ? "" : "s"}</p>`
          : "");
    }
  }

  if (todayEl) {
    if (countEl) countEl.textContent = todayRuns.length ? `${todayRuns.length} left` : "";
    const todayGroups = dashGroupRunsBySchedule(todayRuns);
    if (!todayGroups.length) {
      todayEl.innerHTML = `<p class="empty dash-upcoming-empty">${
        active.length ? "Nothing else is scheduled to run today." : "Nothing scheduled today."
      }</p>`;
    } else {
      const visible = todayGroups.slice(0, 8);
      const hidden = todayGroups.length - visible.length;
      todayEl.innerHTML =
        visible
          .map((group) => {
            const runCount = group.runs.length;
            const extraMeta =
              runCount > 1
                ? `${runCount} runs today · last ${formatDashRunTime(group.lastAtMs, new Date(nowMs))}`
                : "";
            return renderDashUpcomingRow(
              { schedule: group.schedule, atMs: group.firstAtMs, overdue: group.overdue },
              nowMs,
              extraMeta,
            );
          })
          .join("") +
        (hidden > 0
          ? `<p class="meta dash-upcoming-more">+${hidden} more automation${hidden === 1 ? "" : "s"} today</p>`
          : "");
    }
  }
}

function renderDashboard() {
  const members = state.members || [];
  const workflows = state.workflows || [];
  const executions = state.executions || [];
  const users = state.users || [];
  const providers = state.enabledProviders || [];
  const apps = state.enabledApps || [];
  const running = executions.filter((ex) => ["running", "queued", "pending"].includes(ex.status)).length;
  const autonomous = members.filter((e) => e.delegation?.autonomous).length;
  const admins = users.filter((u) => u.role === "team_admin").length;
  setKpi("kpi-members-value", members.length);
  setKpi("kpi-members-sub", `${autonomous} autonomous`);
  const assignedWorkflows = workflows.filter((w) => (w.assigned_members || []).length > 0);
  setKpi("kpi-workflows-value", workflows.length);
  setKpi("kpi-workflows-sub", `${assignedWorkflows.length} assigned to members`);
  setKpi("kpi-executions-value", executions.length);
  setKpi("kpi-executions-sub", `${running} running`);
  setKpi("kpi-providers-value", providers.length);
  setKpi("kpi-providers-sub", providers.join(", ") || "none enabled");
  setKpi("kpi-apps-value", apps.length);
  setKpi("kpi-apps-sub", apps.length ? "Connectable by members" : "Add an app to get started");
  setKpi("kpi-users-value", users.length);
  setKpi("kpi-users-sub", `${admins} admin${admins === 1 ? "" : "s"}`);

  renderDashUpcoming();
  renderExecutionContributionGraph(executions);

  const teamEl = document.getElementById("dash-members");
  if (teamEl) {
    teamEl.innerHTML = members.length
      ? members
          .slice(0, 6)
          .map((e) => {
            const activity = memberActivitySummary(e);
            const workflowCount = Number.isFinite(Number(e.workflows_count))
              ? Number(e.workflows_count)
              : (state.workflows || []).filter((w) => (w.members || []).includes(e.id)).length;
            const apps = memberAppLabels(e);
            const appsLabel = apps.length ? apps.join(", ") : "None";
            return `
        <button type="button" class="dash-person" data-dash-open-member="${escapeHtml(e.id)}">
          <span class="member-avatar ${memberToneClass(e)}" aria-hidden="true">${escapeHtml((e.name || "E").slice(0, 1).toUpperCase())}</span>
          <span class="dash-person-text">
            <strong>${escapeHtml(e.name)}</strong>
            ${
              activity
                ? `<span class="dash-person-meta dash-person-last">
                    <span class="dash-person-truncate" title="${escapeHtml(activity.at)}">Last: ${escapeHtml(activity.label)}</span>
                    ${activity.status ? `<span class="badge ${escapeHtml(activity.status)}">${escapeHtml(activity.status)}</span>` : ""}
                    ${activity.when ? `<span class="dash-person-when" title="${escapeHtml(activity.at)}">${escapeHtml(activity.when)}</span>` : ""}
                  </span>`
                : `<span class="dash-person-meta">No activity yet</span>`
            }
            <span class="dash-person-meta dash-person-stats">
              <span>${workflowCount} workflow${workflowCount === 1 ? "" : "s"}</span>
              <span aria-hidden="true">·</span>
              <span class="dash-person-truncate" title="${escapeHtml(appsLabel)}">${apps.length} app${apps.length === 1 ? "" : "s"}: ${escapeHtml(appsLabel)}</span>
            </span>
          </span>
        </button>`;
          })
          .join("")
      : `<p class="empty">No members yet.</p>`;
  }

  renderDashExecutions(executions);
}

let dashExecTab = "latest";

function dashExecutionsByWorkflow(executions) {
  const groups = new Map();
  for (const ex of executions) {
    const id = String(ex.workflow_id || "unknown");
    const current = groups.get(id);
    if (!current) {
      groups.set(id, { workflow_id: id, latest: ex, count: 1 });
      continue;
    }
    current.count += 1;
    if (String(ex.created_at || "").localeCompare(String(current.latest.created_at || "")) > 0) {
      current.latest = ex;
    }
  }
  return [...groups.values()].sort((a, b) =>
    String(b.latest.created_at || "").localeCompare(String(a.latest.created_at || "")),
  );
}

function syncDashExecTabs() {
  document.querySelectorAll("[data-dash-exec-tab]").forEach((btn) => {
    const active = btn.getAttribute("data-dash-exec-tab") === dashExecTab;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
}

function renderDashExecutions(executions = state.executions || []) {
  const execEl = document.getElementById("dash-executions");
  if (!execEl) return;
  syncDashExecTabs();
  const recent = [...executions].sort((a, b) =>
    String(b.created_at || "").localeCompare(String(a.created_at || "")),
  );
  if (!recent.length) {
    execEl.innerHTML = `<p class="empty">No executions yet. Start a workflow to create one.</p>`;
    return;
  }
  if (dashExecTab === "workflow") {
    execEl.innerHTML = dashExecutionsByWorkflow(recent)
      .map((group) => {
        const ex = group.latest;
        const runs = `${group.count} run${group.count === 1 ? "" : "s"}`;
        return `
        <div class="dash-exec exec-clickable" role="button" tabindex="0" data-execution-id="${escapeHtml(ex.id)}" data-workflow-id="${escapeHtml(group.workflow_id)}">
          <div class="item-title">
            <strong>${escapeHtml(execWorkflowLabel(ex))}</strong>
            <span class="badge ${escapeHtml(ex.status)}">${escapeHtml(ex.status)}</span>
          </div>
          <span class="meta">${escapeHtml(runs)} · latest ${escapeHtml(ex.id)} · ${escapeHtml(ex.created_at)}</span>
        </div>`;
      })
      .join("");
    return;
  }
  execEl.innerHTML = recent
    .slice(0, 6)
    .map(
      (ex) => `
        <div class="dash-exec exec-clickable" role="button" tabindex="0" data-execution-id="${escapeHtml(ex.id)}">
          <div class="item-title">
            <strong>${escapeHtml(ex.id)}</strong>
            <span class="badge ${escapeHtml(ex.status)}">${escapeHtml(ex.status)}</span>
          </div>
          <span class="meta">workflow ${escapeHtml(workflowLabel(ex.workflow_id))} · ${escapeHtml(ex.created_at)}</span>
        </div>`,
    )
    .join("");
}

function setWorkspaceNavActive(id, activeAppId = null) {
  document.querySelectorAll("#hs-workspace-nav .hs-nav-item").forEach((a) => {
    if (a.dataset.workspaceAppNav) {
      a.classList.toggle("active", Boolean(activeAppId) && a.dataset.workspaceAppNav === activeAppId);
    } else {
      a.classList.toggle("active", a.id === id);
    }
  });
}

function showMembersPage() {
  hideAllViews();
  if (typeof closeMembersQuickView === "function") closeMembersQuickView();
  membersViewEl.classList.remove("hidden");
  delete membersViewEl.dataset.mode;
  stopMemberLogsPolling();
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  activeWorkflowId = null;
  const intro = document.getElementById("members-intro");
  if (intro) {
    intro.textContent =
      "AI members for this team — click a member to preview quick links, actions, and recent executions.";
  }
  setChromeMode("team");
  setWorkspaceNavActive("hs-nav-members");
  populateMemberFilters();
  renderMembers();
  document.title = `Members · ${document.getElementById("team-name").textContent || "Team"} · Team`;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    if (!ok) throw new Error("copy failed");
  }
}

function workflowStepApps(workflow) {
  const apps = new Set();
  for (const step of Array.isArray(workflow?.steps) ? workflow.steps : []) {
    const type = String(step?.type || "");
    if (!type || type === "set_value" || type === "workflow.exit") continue;
    if (type === "ai.run") {
      apps.add("AI");
      continue;
    }
    apps.add((type.split(".")[0] || type).toUpperCase());
  }
  return [...apps];
}


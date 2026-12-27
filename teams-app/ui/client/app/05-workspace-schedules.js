// 05-workspace-schedules.js — Workspace schedules page (filters, sorting, rendering). (source lines 2052-2275; concatenated in filename order into /app.js)
function scheduleMemberLabel(sch) {
  return sch.member_name || sch.member_id || "—";
}

function workspaceScheduleMatchesFilters(sch) {
  const statusFilter = workspaceSchFilters.status;
  if (statusFilter === "active" && !sch.enabled) return false;
  if (statusFilter === "paused" && sch.enabled) return false;
  const memberFilter = workspaceSchFilters.member;
  if (memberFilter && String(sch.member_id || "") !== memberFilter) return false;
  const q = workspaceSchFilters.search.trim().toLowerCase();
  if (!q) return true;
  const hay = [
    sch.id,
    sch.name,
    sch.workflow_id,
    sch.workflow_name,
    sch.member_id,
    sch.member_name,
    sch.mode,
    sch.next_run_at,
    sch.last_execution_id,
    sch.last_status,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

function sortWorkspaceSchedules(list) {
  const sorted = [...list];
  const key = workspaceSchFilters.sort || "next_asc";
  const byStr = (a, b, getter, dir = 1) =>
    String(getter(a) || "").localeCompare(String(getter(b) || ""), undefined, { sensitivity: "base" }) * dir;
  const nextMs = (sch) => {
    const t = Date.parse(sch.next_run_at || "");
    return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
  };
  switch (key) {
    case "next_desc":
      return sorted.sort((a, b) => nextMs(b) - nextMs(a));
    case "name_asc":
      return sorted.sort((a, b) => byStr(a, b, (x) => x.name || x.workflow_id, 1));
    case "member_asc":
      return sorted.sort((a, b) => byStr(a, b, scheduleMemberLabel, 1) || byStr(a, b, (x) => x.name || x.id, 1));
    case "next_asc":
    default:
      return sorted.sort((a, b) => nextMs(a) - nextMs(b));
  }
}

function syncWorkspaceScheduleFilters(list) {
  const memberSel = document.getElementById("ws-sch-member");
  if (memberSel) {
    const current = workspaceSchFilters.member;
    const members = [...new Map(
      list
        .filter((sch) => sch.member_id)
        .map((sch) => [sch.member_id, scheduleMemberLabel(sch)]),
    ).entries()].sort((a, b) => a[1].localeCompare(b[1], undefined, { sensitivity: "base" }));
    memberSel.innerHTML =
      `<option value="">All members</option>` +
      members
        .map(
          ([id, name]) =>
            `<option value="${escapeHtml(id)}" ${id === current ? "selected" : ""}>${escapeHtml(name)}</option>`,
        )
        .join("");
  }
  const statusSel = document.getElementById("ws-sch-status");
  if (statusSel) statusSel.value = workspaceSchFilters.status;
  const sortSel = document.getElementById("ws-sch-sort");
  if (sortSel) sortSel.value = workspaceSchFilters.sort;
  const searchEl = document.getElementById("ws-sch-search");
  if (searchEl && searchEl.value !== workspaceSchFilters.search) searchEl.value = workspaceSchFilters.search;
}

function renderWorkspaceSchedules(schedules) {
  const host = document.getElementById("workspace-schedules");
  const countEl = document.getElementById("ws-sch-count");
  const kpisEl = document.getElementById("ws-sch-kpis");
  if (!host) return;
  const list = Array.isArray(schedules) ? schedules : [];
  syncWorkspaceScheduleFilters(list);
  const filtered = sortWorkspaceSchedules(list.filter(workspaceScheduleMatchesFilters));
  if (kpisEl) {
    kpisEl.hidden = false;
    kpisEl.innerHTML = automationKpiCardsHtml(list);
  }
  if (countEl) {
    countEl.textContent = `Showing ${filtered.length} of ${list.length} automation${list.length === 1 ? "" : "s"}`;
  }
  if (!filtered.length) {
    host.innerHTML = `<p class="empty">${list.length ? "No automations match these filters." : "No automations yet."}</p>`;
    return;
  }
  const page = sliceTablePage("ws-sch", filtered);
  host.innerHTML = `
    <div class="table-pagination-block">
    <div class="emp-exec-table-wrap">
      <table class="emp-exec-table">
        <thead>
          <tr>
            <th scope="col">Automation</th>
            <th scope="col">Status</th>
            <th scope="col">Member</th>
            <th scope="col">Cadence</th>
            <th scope="col">Workflow</th>
            <th scope="col">Next run</th>
            <th scope="col">Last run</th>
            <th scope="col">Runs</th>
            <th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${page.rows
            .map((sch) => {
              const memberHref = sch.member_id
                ? teamHash(`/members/${encodeURIComponent(sch.member_id)}/scheduler`)
                : "";
              return `
            <tr>
              ${automationNameCellHtml(sch)}
              ${automationStatusCellHtml(sch)}
              <td>
                ${
                  memberHref
                    ? `<a href="${escapeHtml(memberHref)}" data-ws-sch-member="${escapeHtml(sch.member_id)}">${escapeHtml(scheduleMemberLabel(sch))}</a>`
                    : escapeHtml(scheduleMemberLabel(sch))
                }
              </td>
              ${automationCadenceCellHtml(sch)}
              ${automationWorkflowCellHtml(sch)}
              <td>
                ${automationNextRunInputHtml(
                  sch,
                  `data-ws-sch-next-run="${escapeHtml(sch.id)}" data-ws-sch-member="${escapeHtml(sch.member_id || "")}"`,
                )}
              </td>
              ${automationLastRunCellHtml(sch)}
              ${automationRunsCellHtml(sch)}
              <td>
                <button type="button" class="ghost small" data-ws-sch-open="${escapeHtml(sch.member_id || "")}" data-ws-sch-id="${escapeHtml(sch.id)}">Open</button>
                <button type="button" class="ghost small" data-ws-sch-run="${escapeHtml(sch.id)}" data-ws-sch-member="${escapeHtml(sch.member_id || "")}">Run now</button>
                <button type="button" class="ghost small" data-ws-sch-toggle="${escapeHtml(sch.id)}" data-ws-sch-member="${escapeHtml(sch.member_id || "")}" data-ws-sch-enabled="${sch.enabled ? "1" : "0"}">${sch.enabled ? "Pause" : "Resume"}</button>
              </td>
            </tr>          `;
            })
            .join("")}
        </tbody>
      </table>
    </div>
    ${renderTablePagerHtml({ id: "ws-sch", ...page })}
    </div>`;
}

registerTableRenderer("ws-sch", () => renderWorkspaceSchedules(workspaceSchedulesCache));

async function loadWorkspaceSchedules() {
  const host = document.getElementById("workspace-schedules");
  if (host) host.innerHTML = `<p class="meta">Loading automations…</p>`;
  const payload = await api("/api/schedules");
  workspaceSchedulesCache = Array.isArray(payload.schedules) ? payload.schedules : [];
  renderWorkspaceSchedules(workspaceSchedulesCache);
}

function showSchedulesPage() {
  hideAllViews();
  schedulesViewEl?.classList.remove("hidden");
  stopMemberLogsPolling();
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  activeWorkflowId = null;
  setChromeMode("team");
  setWorkspaceNavActive("hs-nav-schedules");
  document.title = `Automations · ${document.getElementById("team-name").textContent || "Team"} · Team`;
  loadWorkspaceSchedules().catch((err) => {
    toast(err.message, true);
    const host = document.getElementById("workspace-schedules");
    if (host) host.innerHTML = `<p class="empty">Could not load automations.</p>`;
  });
}

// ---------------------------------------------------------------------------
// Workspace Apps (enabled + configured apps that provide a Workspace UI)
// ---------------------------------------------------------------------------

let workspaceAppsNavExpanded = false;


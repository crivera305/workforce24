// 22-workforce.js — Enterprise Workforce connected Teams registry, dashboard, and connection modal. (source lines 15146-15378; concatenated in filename order into /app.js)
// ---------------------------------------------------------------------------
// Enterprise Workforce — Connected Teams Registry
// ---------------------------------------------------------------------------
var workforceTeamsState = [];

function renderWorkforceTeams() {
  const listEl = document.getElementById("wf-teams-list");
  const dashSummaryEl = document.getElementById("wf-dash-teams-summary");
  const statsEl = document.getElementById("wf-enterprise-stats");
  if (!listEl && !dashSummaryEl) return;

  const total = workforceTeamsState.length;
  const online = workforceTeamsState.filter((t) => t.health?.ok).length;
  const totalMembers = workforceTeamsState.reduce((sum, t) => sum + (t.health?.members || 0), 0);
  const totalWorkflows = workforceTeamsState.reduce((sum, t) => sum + (t.health?.workflows || 0), 0);

  if (statsEl) {
    statsEl.innerHTML = `
      <div class="wf-enterprise-stat"><strong>${total}</strong><span>Connected Teams</span></div>
      <div class="wf-enterprise-stat"><strong>${online}/${total}</strong><span>Online</span></div>
      <div class="wf-enterprise-stat"><strong>${totalMembers}</strong><span>Members</span></div>
      <div class="wf-enterprise-stat"><strong>${totalWorkflows}</strong><span>Workflows</span></div>
    `;
  }

  const cardsHtml = !total
    ? `<div class="empty">No Teams connected yet. Open the Teams tab to connect a local team or a remote Team server.</div>`
    : workforceTeamsState
        .map((team) => {
          const initials = (team.name || "TM").slice(0, 2).toUpperCase();
          const health = team.health;
          const statusBadge = !health
            ? `<span class="wf-team-badge">Checking…</span>`
            : health.ok
              ? `<span class="wf-team-badge is-online">● Online · ${health.latency_ms}ms</span>`
              : `<span class="wf-team-badge is-offline">● Offline${health.error ? ` (${escapeHtml(health.error)})` : ""}</span>`;
          const kindBadge = `<span class="wf-team-badge">${team.kind === "remote" ? "Remote" : "Local"}</span>`;
          const subline =
            team.kind === "local"
              ? `Team ID: ${escapeHtml(team.team_id || "")}${
                  health?.ok && typeof health.members === "number"
                    ? ` · ${health.members} member${health.members === 1 ? "" : "s"} · ${health.workflows} workflow${health.workflows === 1 ? "" : "s"}`
                    : ""
                }`
              : `${escapeHtml(team.url || "")}${team.has_token ? " · Bearer auth" : ""}`;
          const openHref =
            team.kind === "local"
              ? `${IS_WORKFORCE_HOST ? siblingPortalOrigin("team") : ""}/team/${encodeURIComponent(team.team_id || "")}`
              : escapeHtml(team.url || "#");
          const openAttrs =
            team.kind === "remote" || IS_WORKFORCE_HOST
              ? `target="_blank" rel="noopener noreferrer"`
              : "";

          return `
            <div class="wf-team-card" data-wf-team-id="${escapeHtml(team.id)}">
              <div class="wf-team-card-main">
                <div class="team-avatar">${escapeHtml(initials)}</div>
                <div class="wf-team-card-info">
                  <div class="wf-team-card-title">
                    <strong>${escapeHtml(team.name)}</strong>
                    ${kindBadge}
                    ${statusBadge}
                  </div>
                  <p class="meta" style="margin:0.2rem 0 0">${team.description ? `${escapeHtml(team.description)} · ` : ""}${subline}</p>
                </div>
              </div>
              <div class="wf-team-card-actions">
                <a class="ghost" href="${openHref}" ${openAttrs}>Open Team →</a>
                <button type="button" class="ghost" data-wf-team-check="${escapeHtml(team.id)}">Check</button>
                <button type="button" class="ghost danger" data-wf-team-delete="${escapeHtml(team.id)}">Disconnect</button>
              </div>
            </div>
          `;
        })
        .join("");

  if (listEl) listEl.innerHTML = cardsHtml;
  if (dashSummaryEl) dashSummaryEl.innerHTML = cardsHtml;
}

async function loadWorkforceTeams(check = true) {
  const res = await api(`/api/workforce/teams${check ? "?check=1" : ""}`);
  workforceTeamsState = Array.isArray(res.teams) ? res.teams : [];
  renderWorkforceTeams();
}

function populateWorkforceLocalTeamSelect() {
  const select = document.getElementById("wf-team-id");
  if (!select) return;
  select.innerHTML = teamList
    .map((o) => `<option value="${escapeHtml(o.id)}">${escapeHtml(o.name)} (${escapeHtml(o.id)})</option>`)
    .join("");
}

async function showWorkforce(section = "dashboard") {
  hideAllViews();
  workforceView?.classList.remove("hidden");
  setChromeMode("workforce");
  stopMemberLogsPolling();
  activeTeamId = null;
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;

  const isTeams = section === "teams";
  document.getElementById("wf-dashboard-panel")?.classList.toggle("hidden", isTeams);
  document.getElementById("wf-teams-panel")?.classList.toggle("hidden", !isTeams);
  document.querySelectorAll("#hs-workforce-nav [data-workforce-page]").forEach((el) => {
    el.classList.toggle("active", el.getAttribute("data-workforce-page") === section);
  });

  const topbarTeam = document.getElementById("topbar-team-name");
  if (topbarTeam) topbarTeam.textContent = "Workforce";
  const teamNameEl = document.getElementById("team-name");
  if (teamNameEl) teamNameEl.textContent = isTeams ? "Connected Teams" : "Enterprise Workforce";
  const teamDescEl = document.getElementById("team-description");
  if (teamDescEl) {
    teamDescEl.textContent = isTeams
      ? "Connect and manage local teams or remote Team servers."
      : "Live overview across all connected Teams.";
  }
  document.title = `${isTeams ? "Teams" : "Dashboard"} · Enterprise Workforce`;
  await loadTeams();
  populateWorkforceLocalTeamSelect();
  await loadWorkforceTeams(true);
}

document.getElementById("wf-dash-refresh")?.addEventListener("click", async () => {
  try {
    await loadWorkforceTeams(true);
    toast("Refreshed Team health.");
  } catch (err) {
    toast(err.message || "Health check failed.", true);
  }
});

document.getElementById("wf-team-kind")?.addEventListener("change", (event) => {
  const isRemote = event.target.value === "remote";
  document.getElementById("wf-team-local-wrap")?.classList.toggle("hidden", isRemote);
  document.getElementById("wf-team-url-wrap")?.classList.toggle("hidden", !isRemote);
  document.getElementById("wf-team-token-wrap")?.classList.toggle("hidden", !isRemote);
});

document.getElementById("wf-teams-refresh")?.addEventListener("click", async () => {
  try {
    await loadWorkforceTeams(true);
    toast("Checked health for all connected Teams.");
  } catch (err) {
    toast(err.message || "Health check failed.", true);
  }
});

function closeConnectTeamModal() {
  document.getElementById("wf-connect-team-modal")?.classList.add("hidden");
}

document.getElementById("wf-open-connect-team-modal")?.addEventListener("click", () => {
  populateWorkforceLocalTeamSelect();
  document.getElementById("wf-connect-team-modal")?.classList.remove("hidden");
});

document.getElementById("wf-close-connect-team-modal")?.addEventListener("click", closeConnectTeamModal);
document.getElementById("wf-cancel-connect-team-modal")?.addEventListener("click", closeConnectTeamModal);
document.getElementById("wf-connect-team-modal")?.addEventListener("click", (event) => {
  if (event.target.id === "wf-connect-team-modal") closeConnectTeamModal();
});

document.getElementById("wf-connect-team-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const kind = document.getElementById("wf-team-kind")?.value || "local";
  const team_id = document.getElementById("wf-team-id")?.value || "";
  const url = document.getElementById("wf-team-url")?.value?.trim() || "";
  const bearer_token = document.getElementById("wf-team-token")?.value?.trim() || "";
  const name = document.getElementById("wf-team-name")?.value?.trim() || "";
  const description = document.getElementById("wf-team-description")?.value?.trim() || "";
  try {
    await api("/api/workforce/teams", {
      method: "POST",
      body: JSON.stringify({ kind, team_id, url, bearer_token, name, description }),
    });
    event.target.reset();
    document.getElementById("wf-team-local-wrap")?.classList.remove("hidden");
    document.getElementById("wf-team-url-wrap")?.classList.add("hidden");
    document.getElementById("wf-team-token-wrap")?.classList.add("hidden");
    closeConnectTeamModal();
    toast("Team connected.");
    await loadWorkforceTeams(true);
  } catch (err) {
    toast(err.message || "Failed to connect Team.", true);
  }
});

document.getElementById("wf-teams-list")?.addEventListener("click", async (event) => {
  const checkBtn = event.target.closest("[data-wf-team-check]");
  if (checkBtn) {
    const id = checkBtn.getAttribute("data-wf-team-check");
    checkBtn.disabled = true;
    try {
      const res = await api(`/api/workforce/teams/${encodeURIComponent(id)}/health`, { method: "POST" });
      workforceTeamsState = workforceTeamsState.map((t) =>
        t.id === id ? { ...t, health: res.health } : t,
      );
      renderWorkforceTeams();
      toast(res.health?.ok ? "Team is online." : `Team offline: ${res.health?.error || "unreachable"}`, !res.health?.ok);
    } catch (err) {
      toast(err.message || "Health check failed.", true);
    } finally {
      checkBtn.disabled = false;
    }
    return;
  }

  const delBtn = event.target.closest("[data-wf-team-delete]");
  if (delBtn) {
    const id = delBtn.getAttribute("data-wf-team-delete");
    const team = workforceTeamsState.find((t) => t.id === id);
    const confirmed = await openConfirmModal({
      title: "Disconnect Team?",
      message: `Remove "${team?.name || id}" from Enterprise Workforce? The underlying team and data will not be deleted.`,
      confirmLabel: "Disconnect",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api(`/api/workforce/teams/${encodeURIComponent(id)}`, { method: "DELETE" });
      toast("Team disconnected.");
      await loadWorkforceTeams(true);
    } catch (err) {
      toast(err.message || "Failed to disconnect Team.", true);
    }
  }
});

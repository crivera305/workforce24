// 13d-team-apps-and-marketplace.js — Team enabled apps/skills, marketplace listing/install/upload, and team import/export.
function renderTeamEnabledApps(enabledIds, secrets = teamSecretsSnapshot, enabledSkillIds = [...teamEnabledSkills]) {
  const box = document.getElementById("team-enabled-apps");
  if (!box) return;
  const enabled = new Set(enabledIds || []);
  const enabledSkills = new Set(enabledSkillIds || []);
  teamEnabledApps = enabled;
  teamEnabledSkills = enabledSkills;
  teamSecretsSnapshot = secrets || {};
  renderWorkspaceAppsNav();
  const skills = [...(catalogState.apps || [])].sort((a, b) =>
    skillDisplayName(a).localeCompare(skillDisplayName(b)),
  );
  const skillmdSkills = [...(catalogState.skills || [])]
    .filter((s) => Boolean(s.source))
    .sort((a, b) => skillDisplayName(a).localeCompare(skillDisplayName(b)));
  const skillsBox = document.getElementById("team-enabled-skills");
  if (skillsBox) {
    if (!skillmdSkills.length) {
      skillsBox.innerHTML = `<p class="empty settings-empty">No SkillMD skills imported yet. Import them from Super Admin → Skills.</p>`;
    } else {
      const onSkills = skillmdSkills.filter((s) => enabledSkills.has(s.id));
      const offSkills = skillmdSkills.filter((s) => !enabledSkills.has(s.id));
      skillsBox.innerHTML = [...onSkills, ...offSkills]
        .map((skill) => {
          const on = enabledSkills.has(skill.id);
          const label = skillDisplayName(skill);
          return `
          <article class="provider-card settings-app-card ${on ? "is-on" : ""}" data-team-skill-id="${escapeHtml(skill.id)}">
            <div class="provider-card-head">
              <div class="provider-copy">
                <div class="provider-title-row">
                  <strong class="provider-name">${escapeHtml(label)}</strong>
                  <span class="provider-status ${on ? "is-ready" : "is-off"}"><span class="provider-status-dot" aria-hidden="true"></span>${on ? "Ready" : "Off"}</span>
                  <span class="meta mono">${escapeHtml(skill.source.slug)}</span>
                </div>
                <p class="provider-blurb">${escapeHtml(skill.description || "")}</p>
              </div>
              <div class="provider-card-actions">
                <label class="skill-toggle" title="${on ? "Disable for team" : "Enable for team"}">
                  <input type="checkbox" data-toggle-team-skill="${escapeHtml(skill.id)}" ${on ? "checked" : ""} aria-label="${escapeHtml(label)}" />
                  <span class="skill-toggle-track" aria-hidden="true"></span>
                </label>
              </div>
            </div>
          </article>`;
        })
        .join("");
    }
  }
  if (!skills.length) {
    box.innerHTML = `<p class="empty settings-empty">No apps in the catalog yet. Add them from the shared library.</p>`;
    return;
  }
  const onApps = [];
  const offApps = [];
  for (const skill of skills) {
    if (enabled.has(skill.id)) onApps.push(skill);
    else offApps.push(skill);
  }
  box.innerHTML = [...onApps, ...offApps]
    .map((skill) => {
      const on = enabled.has(skill.id);
      const label = skillDisplayName(skill);
      const configured = teamAppConfigured(skill.id, teamSecretsSnapshot);
      const needsCredentials = teamAppNeedsCredentials(skill.id);
      const needsSetup = on && needsCredentials && !configured;
      // Apps that need credentials but have none open their configuration
      // panel immediately so the fields are visible without hunting for the gear.
      const settingsOpen = on && (openTeamAppSettingsIds.has(skill.id) || needsSetup);
      const healthClass = teamAppHealthClass(skill.id, on, configured);
      const attention = on ? teamAppAttentionBadge(skill.id, on, configured) : null;
      const statusClass = !on || attention ? (on ? "is-setup" : "is-off") : needsSetup ? "is-setup" : "is-ready";
      const statusLabel = !on ? "Off" : attention ? "Needs attention" : needsSetup ? "Needs setup" : "Ready";
      const closedLabel = needsSetup ? "Set up" : "Configure";
      const configBtn = on
        ? `<button
            type="button"
            class="provider-config-btn settings-app-config-btn ${settingsOpen ? "is-active" : ""}"
            data-open-team-app-settings="${escapeHtml(skill.id)}"
            data-label-closed="${closedLabel}"
            aria-label="${settingsOpen ? "Close" : closedLabel} ${escapeHtml(label)} settings"
            aria-expanded="${settingsOpen ? "true" : "false"}"
          ><span class="provider-config-label">${settingsOpen ? "Done" : closedLabel}</span><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path fill="currentColor" d="M2.47 4.47a.75.75 0 0 1 1.06 0L6 6.94l2.47-2.47a.75.75 0 1 1 1.06 1.06l-3 3a.75.75 0 0 1-1.06 0l-3-3a.75.75 0 0 1 0-1.06Z"/></svg></button>`
        : "";
      return `
      <article class="provider-card settings-app-card ${on ? "is-on" : ""} ${healthClass} ${
        settingsOpen ? "is-config-open" : ""
      }" data-team-app-id="${escapeHtml(skill.id)}">
        <div class="provider-card-head">
          <div class="provider-copy">
            <div class="provider-title-row">
              <strong class="provider-name">${escapeHtml(label)}</strong>
              <span class="provider-status ${statusClass}"><span class="provider-status-dot" aria-hidden="true"></span>${statusLabel}</span>
            </div>
            <p class="provider-blurb">${escapeHtml(skill.description || "")}</p>
          </div>
          <div class="provider-card-actions">
            ${configBtn}
            <label class="skill-toggle" title="${on ? "Turn off" : "Turn on"}">
              <input
                type="checkbox"
                data-toggle-team-app="${escapeHtml(skill.id)}"
                ${on ? "checked" : ""}
                aria-label="${escapeHtml(label)}"
              />
              <span class="skill-toggle-track" aria-hidden="true"></span>
            </label>
          </div>
        </div>
        ${
          on
            ? `<div class="app-settings-panel settings-app-config ${settingsOpen ? "is-open" : ""}" data-team-app-settings="${escapeHtml(skill.id)}" ${
                settingsOpen ? "" : "hidden"
              }>${renderTeamAppConfigHtml(skill, teamSecretsSnapshot)}</div>`
            : ""
        }
      </article>`;
    })
    .join("");
  afterRenderTeamApps(box);
}

async function setTeamAppEnabled(skillId, enabled) {
  const next = new Set(teamEnabledApps);
  if (enabled) next.add(skillId);
  else {
    next.delete(skillId);
    openTeamAppSettingsIds.delete(skillId);
  }
  const payload = await api("/api/team-settings", {
    method: "PATCH",
    body: JSON.stringify({ settings: { enabled_apps: [...next] } }),
  });
  if (enabled) openTeamAppSettingsIds.add(skillId);
  teamSecretsSnapshot = payload.secrets || teamSecretsSnapshot;
  teamEnabledApps = new Set(payload.team?.settings?.enabled_apps || [...next]);
  teamEnabledSkills = new Set(payload.team?.settings?.enabled_skills || [...teamEnabledSkills]);
  renderTeamEnabledApps([...teamEnabledApps], teamSecretsSnapshot, [...teamEnabledSkills]);
  const skill = (catalogState.apps || []).find((s) => s.id === skillId) || { id: skillId };
  toast(`${enabled ? "Enabled" : "Disabled"} ${skillDisplayName(skill)}`);
  await refresh();
}

let marketplaceAppsCache = [];

function marketplaceMatches(app, query) {
  if (!query) return true;
  return [app.id, app.name, app.description, app.package, ...(app.software || []), ...(app.tools || [])]
    .join(" ")
    .toLowerCase()
    .includes(query);
}

function renderMarketplaceList(apps = marketplaceAppsCache) {
  const root = document.getElementById("team-marketplace-list");
  if (!root) return;
  const query = String(document.getElementById("team-marketplace-search")?.value || "")
    .trim()
    .toLowerCase();
  const visible = apps.filter((app) => !app.installed && marketplaceMatches(app, query));
  if (!visible.length) {
    root.innerHTML = `<p class="empty">${
      query ? "No apps match that search." : "No apps available to install. Upload a zip to install one."
    }</p>`;
    return;
  }
  root.innerHTML = visible
    .map((app) => {
      const version = app.available_version || app.installed_version || "";
      return `<article class="item" data-marketplace-app="${escapeHtml(app.id)}">
        <div class="item-title">
          <strong>${escapeHtml(app.name || app.id)}</strong>
          <span class="badge pending">available</span>
          ${version ? `<span class="meta mono">${escapeHtml(version)}</span>` : ""}
        </div>
        <p class="desc">${escapeHtml(app.description || "")}</p>
        <p class="meta mono">${escapeHtml(app.package || `${app.id}.zip`)}</p>
        <div class="row-actions">
          <button type="button" class="primary" data-marketplace-install="${escapeHtml(app.id)}">Install</button>
          <a class="ghost" href="/api/team/${encodeURIComponent(activeTeamId)}/marketplace/apps/${encodeURIComponent(app.id)}/zip">Download zip</a>
        </div>
      </article>`;
    })
    .join("");
}

async function renderMarketplace() {
  const payload = await api("/api/marketplace/apps");
  marketplaceAppsCache = payload.apps || [];
  renderMarketplaceList(marketplaceAppsCache);
}

async function waitForUiRestart() {
  for (let i = 0; i < 40; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      if (res.ok) {
        window.location.reload();
        return;
      }
    } catch {
      // UI is restarting after a package update.
    }
  }
  throw new Error("The app was installed. Refresh the page to finish loading it.");
}

async function finishMarketplaceInstall(payload, label) {
  toast(`${payload.action === "updated" ? "Updated" : "Installed"} ${label}. Disable or delete it from Marketplace or Installed Apps.`);
  if (payload.restart) {
    await waitForUiRestart();
    return;
  }
  await loadCatalog({ force: true });
  if (
    workspaceAppsViewEl &&
    !workspaceAppsViewEl.classList.contains("hidden") &&
    !getActiveWorkspaceAppId()
  ) {
    await renderWorkspaceAppsOverview(workspaceAppsOverviewTab);
    return;
  }
  if (workspaceMarketplaceViewEl && !workspaceMarketplaceViewEl.classList.contains("hidden")) {
    await renderWorkspaceMarketplace(marketplaceBrowseTab, marketplaceBrowseState);
    return;
  }
  await renderMarketplace();
}

async function installMarketplaceApp(id) {
  const payload = await api(`/api/marketplace/apps/${encodeURIComponent(id)}/install`, {
    method: "POST",
    body: "{}",
  });
  await finishMarketplaceInstall(payload, id);
}

const teamImportState = {
  zip: null,
  summary: null,
};

function renderTeamImportPreview(summary) {
  const box = document.getElementById("team-import-preview");
  const nameEl = document.getElementById("team-import-preview-name");
  const metaEl = document.getElementById("team-import-preview-meta");
  const detailEl = document.getElementById("team-import-preview-detail");
  const idInput = document.getElementById("team-import-team-id");
  const overwriteEl = document.getElementById("team-import-overwrite");
  if (!box || !nameEl || !metaEl || !detailEl || !idInput || !overwriteEl) return;
  if (!summary) {
    box.classList.add("hidden");
    return;
  }
  nameEl.textContent = summary.name ? `· ${summary.name}` : "";
  metaEl.textContent = `${summary.file_count} file${summary.file_count === 1 ? "" : "s"}`;
  const memberCount = (summary.members || []).length;
  const workflowCount = (summary.workflows || []).length;
  detailEl.textContent = `Team id "${summary.team_id}" · ${memberCount} member${memberCount === 1 ? "" : "s"} · ${workflowCount} workflow${workflowCount === 1 ? "" : "s"}${summary.exists ? " · this team id already exists" : ""}.`;
  idInput.value = summary.team_id || "";
  overwriteEl.checked = false;
  box.classList.remove("hidden");
}

async function inspectTeamImportFile(file) {
  if (!file) return;
  const statusEl = document.getElementById("team-export-status");
  if (statusEl) statusEl.textContent = "Inspecting zip…";
  const res = await fetch(
    `/api/team/${encodeURIComponent(activeTeamId)}/team-settings/import/inspect`,
    {
      method: "POST",
      headers: { "content-type": "application/zip" },
      body: file,
    },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    teamImportState.zip = null;
    teamImportState.summary = null;
    renderTeamImportPreview(null);
    if (statusEl) statusEl.textContent = "";
    throw new Error(data.error || `Could not inspect zip (${res.status})`);
  }
  teamImportState.zip = file;
  teamImportState.summary = data;
  renderTeamImportPreview(data);
  if (statusEl) statusEl.textContent = `Ready to import "${file.name}".`;
}

async function exportCurrentTeamZip() {
  const statusEl = document.getElementById("team-export-status");
  const btn = document.getElementById("team-export-btn");
  if (btn) btn.disabled = true;
  if (statusEl) statusEl.textContent = "Building export…";
  try {
    const res = await fetch(
      `/api/team/${encodeURIComponent(activeTeamId)}/team-settings/export`,
    );
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Export failed (${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `team-${activeTeamId}.zip`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (statusEl) statusEl.textContent = "Export downloaded.";
    toast("Team exported");
  } catch (err) {
    if (statusEl) statusEl.textContent = "";
    toast(err.message, true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function confirmTeamImport() {
  if (!teamImportState.zip) {
    toast("Choose a team zip first", true);
    return;
  }
  const idInput = document.getElementById("team-import-team-id");
  const overwriteEl = document.getElementById("team-import-overwrite");
  const btn = document.getElementById("team-import-confirm-btn");
  const statusEl = document.getElementById("team-export-status");
  const teamId = (idInput?.value || "").trim();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(teamId)) {
    toast("Team id must be lowercase letters, numbers, and hyphens", true);
    return;
  }
  if (btn) btn.disabled = true;
  try {
    const params = new URLSearchParams({ team_id: teamId });
    if (overwriteEl?.checked) params.set("overwrite", "1");
    const res = await fetch(
      `/api/team/${encodeURIComponent(activeTeamId)}/team-settings/import?${params.toString()}`,
      {
        method: "POST",
        headers: { "content-type": "application/zip" },
        body: teamImportState.zip,
      },
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Import failed (${res.status})`);
    const result = data.result || {};
    teamImportState.zip = null;
    teamImportState.summary = null;
    renderTeamImportPreview(null);
    if (statusEl) statusEl.textContent = "";
    toast(
      result.action === "replaced"
        ? `Replaced team "${result.team_id}"`
        : `Imported team "${result.team_id}"`,
    );
    if (result.team_id === activeTeamId) {
      window.location.reload();
      return;
    }
    window.location.href = `/team/${encodeURIComponent(result.team_id)}/files`;
  } catch (err) {
    toast(err.message, true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function uploadMarketplaceZip(file) {
  if (!file) return;
  const res = await fetch(`/api/team/${encodeURIComponent(activeTeamId)}/marketplace/upload`, {
    method: "POST",
    headers: { "content-type": "application/zip" },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
  await finishMarketplaceInstall(data, `${data.id} from ${file.name}`);
}

async function setTeamSkillEnabled(skillId, enabled) {
  const next = new Set(teamEnabledSkills);
  if (enabled) next.add(skillId);
  else next.delete(skillId);
  const payload = await api("/api/team-settings", {
    method: "PATCH",
    body: JSON.stringify({ settings: { enabled_skills: [...next] } }),
  });
  teamSecretsSnapshot = payload.secrets || teamSecretsSnapshot;
  teamEnabledSkills = new Set(payload.team?.settings?.enabled_skills || [...next]);
  teamEnabledApps = new Set(payload.team?.settings?.enabled_apps || [...teamEnabledApps]);
  renderTeamEnabledApps([...teamEnabledApps], teamSecretsSnapshot, [...teamEnabledSkills]);
  const skill = (catalogState.skills || []).find((s) => s.id === skillId) || { id: skillId };
  toast(`${enabled ? "Enabled" : "Disabled"} ${skillDisplayName(skill)}`);
  await refresh();
}



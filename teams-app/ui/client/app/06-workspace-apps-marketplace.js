// 06-workspace-apps-marketplace.js — Workspace apps overview, installed apps table, and marketplace browse/install. (source lines 2276-2713; concatenated in filename order into /app.js)
function enabledConfiguredWorkspaceApps() {
  return listWorkspaceApps().filter(
    (app) => teamEnabledApps.has(app.id) && teamAppConfigured(app.id, teamSecretsSnapshot),
  );
}

function setWorkspaceAppsNavExpanded(expanded) {
  workspaceAppsNavExpanded = Boolean(expanded);
  const parent = document.getElementById("hs-nav-apps");
  const sublist = document.getElementById("hs-workspace-apps-subnav");
  if (parent) {
    parent.setAttribute("aria-expanded", workspaceAppsNavExpanded ? "true" : "false");
    parent.classList.toggle("is-expanded", workspaceAppsNavExpanded);
  }
  if (sublist) {
    sublist.classList.toggle("hidden", !workspaceAppsNavExpanded);
  }
}

function renderWorkspaceAppsNav() {
  const sublist = document.getElementById("hs-workspace-apps-subnav");
  const countEl = document.getElementById("hs-nav-apps-count");
  const apps = enabledConfiguredWorkspaceApps();
  const activeAppId = getActiveWorkspaceAppId();

  if (countEl) {
    if (apps.length > 0) {
      countEl.textContent = String(apps.length);
      countEl.classList.remove("hidden");
    } else {
      countEl.textContent = "";
      countEl.classList.add("hidden");
    }
  }

  if (!sublist) return;
  if (!apps.length) {
    sublist.innerHTML = `<span class="hs-nav-subempty">No configured apps with a UI</span>`;
  } else {
    sublist.innerHTML = apps
      .map(
        (app) => `<a href="#" class="hs-nav-item hs-nav-subitem${activeAppId === app.id ? " active" : ""}" data-workspace-app-nav="${escapeHtml(app.id)}">
          ${app.iconSvg}
          <span>${escapeHtml(app.name)}</span>
        </a>`,
      )
      .join("");
  }
  setWorkspaceAppsNavExpanded(workspaceAppsNavExpanded);
}

let workspaceAppsOverviewTab = "installed";

function packageEnableToggleHtml({ id, kind, enabled, label, toggleAttr }) {
  const on = Boolean(enabled);
  const attr = toggleAttr === "ws-app" ? "data-toggle-ws-app" : "data-toggle-marketplace-package";
  return `<label class="skill-toggle" title="${on ? "Turn off" : "Turn on"}">
              <input
                type="checkbox"
                ${attr}="${escapeHtml(id)}"
                data-marketplace-kind="${escapeHtml(kind || "app")}"
                ${on ? "checked" : ""}
                aria-label="${escapeHtml(label || id)}"
              />
              <span class="skill-toggle-track" aria-hidden="true"></span>
            </label>`;
}

async function onPackageEnableToggle(toggle) {
  const marketplaceId = toggle.getAttribute("data-toggle-marketplace-package");
  const appId = toggle.getAttribute("data-toggle-ws-app");
  const id = marketplaceId || appId;
  if (!id) return;
  const kind = appId ? "app" : toggle.getAttribute("data-marketplace-kind") || "app";
  const enabled = toggle.checked;
  toggle.disabled = true;
  try {
    await setMarketplaceBrowsePackageState(kind, id, enabled ? "enable" : "disable");
  } catch (err) {
    toggle.checked = !enabled;
    toast(err.message, true);
  } finally {
    toggle.disabled = false;
  }
}

function installedAppTeamStatus(appId) {
  const enabled = teamEnabledApps.has(appId);
  const configured = teamAppConfigured(appId, teamSecretsSnapshot);
  const canOpen = enabledConfiguredWorkspaceApps().some((app) => app.id === appId);
  if (!enabled) return { team: "Off", status: "Installed", canOpen: false };
  if (!configured) return { team: "On", status: "Needs setup", canOpen: false };
  return { team: "On", status: canOpen ? "Connected" : "Ready", canOpen };
}

function renderInstalledAppsTable(apps) {
  const installed = apps.filter((app) => app.installed);
  if (!installed.length) {
    return `<div class="ws-apps-empty">
      <p class="empty" style="margin-bottom: 0.75rem;">No apps installed yet.</p>
      <p class="meta" style="margin-bottom: 0.9rem;">Open Apps for Install to add a marketplace package.</p>
      <button type="button" class="primary" data-ws-apps-add>Add App</button>
    </div>`;
  }
  const filtered = installed.filter((app) =>
    matchesTableQuery("ws-installed-apps", [
      app.name,
      app.id,
      app.description,
      app.installed_version,
      app.available_version,
    ]),
  );
  const page = sliceTablePage("ws-installed-apps", filtered);
  const tableHtml = filtered.length
    ? `<div class="emp-exec-table-wrap">
    <table class="emp-exec-table ws-installed-apps-table">
      <thead>
        <tr>
          <th>App</th>
          <th>Description</th>
          <th>Version</th>
          <th>Team</th>
          <th>Status</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        ${page.rows
          .map((app) => {
            const state = installedAppTeamStatus(app.id);
            const version = app.installed_version || app.available_version || "—";
            const enabled = app.enabled !== false && teamEnabledApps.has(app.id);
            return `<tr data-ws-installed-app="${escapeHtml(app.id)}">
              <td>
                <strong>${escapeHtml(app.name || app.id)}</strong>
                <div class="meta mono">${escapeHtml(app.id)}</div>
              </td>
              <td>${escapeHtml(app.description || "")}</td>
              <td class="mono">${escapeHtml(version)}</td>
              <td>${escapeHtml(enabled ? state.team : "Off")}</td>
              <td>${escapeHtml(enabled ? state.status : "Disabled")}</td>
              <td>
                <div class="row-actions">
                  ${
                    state.canOpen
                      ? `<button type="button" class="ghost small" data-ws-open-app="${escapeHtml(app.id)}">Open</button>`
                      : ""
                  }
                  <button type="button" class="ghost small" data-ws-apps-configure>Configure</button>
                  ${packageEnableToggleHtml({
                    id: app.id,
                    kind: "app",
                    enabled,
                    label: app.name || app.id,
                    toggleAttr: "ws-app",
                  })}
                  <button type="button" class="ghost small" data-ws-delete-app="${escapeHtml(app.id)}">Delete</button>
                </div>
              </td>
            </tr>`;
          })
          .join("")}
      </tbody>
    </table>
  </div>
  ${renderTablePagerHtml({ id: "ws-installed-apps", ...page })}`
    : `<p class="empty">No installed apps match your filter.</p>`;
  return `<div class="table-pagination-block">
    ${renderTableSearchHtml("ws-installed-apps", "Search installed apps…")}
    ${tableHtml}
  </div>`;
}

registerTableRenderer("ws-installed-apps", () => {
  const host = document.getElementById("ws-apps-tab-installed");
  if (host) host.innerHTML = renderInstalledAppsTable(marketplaceAppsCache);
});

async function renderWorkspaceAppsOverview(tab = workspaceAppsOverviewTab) {
  if (!workspaceAppsRootEl) return;
  workspaceAppsOverviewTab = tab === "install" ? "install" : "installed";
  try {
    const payload = await api("/api/marketplace/apps");
    marketplaceAppsCache = payload.apps || [];
  } catch (err) {
    toast(err.message || "Could not load apps.", true);
  }
  const installedActive = workspaceAppsOverviewTab === "installed";
  workspaceAppsRootEl.innerHTML = `
    <section class="panel" aria-labelledby="workspace-apps-title">
      <div class="panel-head">
        <div>
          <h2 id="workspace-apps-title">Apps</h2>
          <p class="meta">Installed catalog apps and marketplace packages for this team.</p>
        </div>
        <div class="panel-head-actions">
          <button type="button" class="ghost small" data-ws-apps-configure>Configure apps</button>
          <button type="button" class="primary" data-ws-apps-add>Add App</button>
        </div>
      </div>
      <div class="wh-tabs" role="tablist" aria-label="Apps">
        <button type="button" class="wh-tab${installedActive ? " is-active" : ""}" role="tab" data-ws-apps-tab="installed" aria-selected="${installedActive ? "true" : "false"}" aria-controls="ws-apps-tab-installed">Installed Apps</button>
        <button type="button" class="wh-tab${installedActive ? "" : " is-active"}" role="tab" data-ws-apps-tab="install" aria-selected="${installedActive ? "false" : "true"}" aria-controls="ws-apps-tab-install">Apps for Install</button>
      </div>
      <div id="ws-apps-tab-installed" role="tabpanel"${installedActive ? "" : " hidden"}>
        ${renderInstalledAppsTable(marketplaceAppsCache)}
      </div>
      <div id="ws-apps-tab-install" role="tabpanel"${installedActive ? " hidden" : ""}>
        <p class="meta team-apps-intro">Search app packages and install them with one click. Disable or delete an installed package from Installed Apps. Save secrets in Settings when an app needs credentials.</p>
        <div class="toolbar" style="display:flex;flex-wrap:wrap;gap:10px;margin-bottom:14px;align-items:center">
          <input class="compact-search" id="team-marketplace-search" type="search" placeholder="Search apps" aria-label="Search marketplace apps" />
          <label class="ghost" for="team-marketplace-zip" style="cursor:pointer">Upload zip</label>
          <input class="hidden" id="team-marketplace-zip" type="file" accept=".zip,application/zip" />
        </div>
        <div id="team-marketplace-list" class="stack"></div>
      </div>
    </section>
  `;
  if (!installedActive) renderMarketplaceList(marketplaceAppsCache);
}

async function showWorkspaceAppsPage(appId = null, tab = "installed") {
  hideAllViews();
  workspaceAppsViewEl?.classList.remove("hidden");
  stopMemberLogsPolling();
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  activeWorkflowId = null;
  setChromeMode("team");

  const allWorkspaceApps = listWorkspaceApps();
  const available = enabledConfiguredWorkspaceApps();
  const requested = appId ? allWorkspaceApps.find((a) => a.id === appId) : null;
  const isAvailable = requested && available.some((a) => a.id === requested.id);

  workspaceAppsNavExpanded = true;
  if (requested && isAvailable) {
    mountWorkspaceApp(requested.id, workspaceAppsRootEl);
    renderWorkspaceAppsNav();
    setWorkspaceNavActive("hs-nav-apps", requested.id);
    const teamName = document.getElementById("team-name").textContent || "Team";
    document.title = `${requested.name} · Apps · ${teamName} · Team`;
    return;
  }

  unmountWorkspaceApp();
  renderWorkspaceAppsNav();
  setWorkspaceNavActive("hs-nav-apps", null);
  const teamName = document.getElementById("team-name").textContent || "Team";
  document.title = `Apps · ${teamName} · Team`;

  if (requested && !isAvailable && workspaceAppsRootEl) {
    workspaceAppsRootEl.innerHTML = `
      <section class="panel">
        <div class="panel-head">
          <div>
            <h2>${escapeHtml(requested.name)}</h2>
            <p class="meta">Enable and configure this app in Settings before using its operational view.</p>
          </div>
          <button type="button" class="primary" data-ws-apps-configure-app="${escapeHtml(requested.id)}">Set up ${escapeHtml(requested.name)}</button>
          <button type="button" class="ghost" data-ws-apps-configure>Configure apps</button>
        </div>
      </section>
    `;
    return;
  }

  await renderWorkspaceAppsOverview(tab);
}

let marketplaceBrowseTab = "apps";
let marketplaceBrowseState = "installed";
let marketplaceBrowseCache = { apps: [], members: [], workflows: [] };

function marketplaceBrowseHash(tab = marketplaceBrowseTab, state = marketplaceBrowseState) {
  const category = tab === "members" || tab === "workflows" ? tab : "apps";
  const base = category === "apps" ? "/marketplace" : `/marketplace/${category}`;
  return workspaceHashFor(state === "install" ? `${base}/install` : base);
}

function marketplaceBrowseItems(tab = marketplaceBrowseTab) {
  const items =
    tab === "members"
      ? marketplaceBrowseCache.members || []
      : tab === "workflows"
        ? marketplaceBrowseCache.workflows || []
        : marketplaceBrowseCache.apps || [];
  const wantInstalled = marketplaceBrowseState !== "install";
  return items.filter((item) => Boolean(item.installed) === wantInstalled);
}

function marketplaceBrowseMatches(item, query) {
  if (!query) return true;
  return [item.id, item.name, item.description, item.package, ...(item.software || []), ...(item.apps || []), ...(item.skills || [])]
    .join(" ")
    .toLowerCase()
    .includes(query);
}

function renderMarketplaceBrowseList() {
  const root = document.getElementById("ws-marketplace-list");
  if (!root) return;
  const query = String(document.getElementById("ws-marketplace-search")?.value || "")
    .trim()
    .toLowerCase();
  const items = marketplaceBrowseItems().filter((item) => marketplaceBrowseMatches(item, query));
  if (!items.length) {
    const empty =
      query
        ? "No marketplace items match that search."
        : marketplaceBrowseState === "install"
          ? `No ${marketplaceBrowseTab} available to install.`
          : `No installed ${marketplaceBrowseTab} yet.`;
    root.innerHTML = `<p class="empty">${empty}</p>`;
    return;
  }
  const kind = marketplaceBrowseTab === "members" ? "member" : marketplaceBrowseTab === "workflows" ? "workflow" : "app";
  root.innerHTML = items
    .map((item) => {
      const version = item.available_version || item.version || item.installed_version || "";
      const installed = Boolean(item.installed);
      const enabled = item.enabled !== false;
      const downloadSet = kind === "workflow" ? "workflows" : "apps";
      const status = !installed ? "available" : enabled ? "installed" : "disabled";
      const download =
        kind === "member"
          ? ""
          : `<a class="ghost" href="/marketplace/v1/${downloadSet}/${encodeURIComponent(item.id)}/zip">Download zip</a>`;
      return `<article class="item" data-marketplace-item="${escapeHtml(item.id)}" data-marketplace-kind="${kind}">
        <div class="item-title">
          <strong>${escapeHtml(item.name || item.id)}</strong>
          <span class="badge ${installed && enabled ? "ok" : "pending"}">${status}</span>
          ${version ? `<span class="meta mono">${escapeHtml(version)}</span>` : ""}
        </div>
        <p class="desc">${escapeHtml(item.description || "")}</p>
        <p class="meta mono">${escapeHtml(item.package || `${item.id}.zip`)}</p>
        <div class="row-actions">
          ${
            installed
              ? `${packageEnableToggleHtml({
                  id: item.id,
                  kind,
                  enabled,
                  label: item.name || item.id,
                })}
          <button type="button" class="ghost" data-marketplace-browse-delete="${escapeHtml(item.id)}" data-marketplace-kind="${kind}">Delete</button>`
              : `<button type="button" class="primary" data-marketplace-browse-install="${escapeHtml(item.id)}" data-marketplace-kind="${kind}">Install</button>`
          }
          ${download}
        </div>
      </article>`;
    })
    .join("");
}

async function renderWorkspaceMarketplace(tab = marketplaceBrowseTab, state = marketplaceBrowseState) {
  if (!workspaceMarketplaceRootEl) return;
  marketplaceBrowseTab = tab === "members" || tab === "workflows" ? tab : "apps";
  marketplaceBrowseState = state === "install" ? "install" : "installed";
  try {
    const payload = await api("/api/marketplace");
    marketplaceBrowseCache = {
      apps: payload.apps || [],
      members: payload.members || [],
      workflows: payload.workflows || [],
    };
  } catch (err) {
    toast(err.message || "Could not load the marketplace.", true);
  }
  const installedActive = marketplaceBrowseState !== "install";
  workspaceMarketplaceRootEl.innerHTML = `
    <section class="panel" aria-labelledby="workspace-marketplace-title">
      <div class="panel-head">
        <div>
          <h2 id="workspace-marketplace-title">Marketplace</h2>
          <p class="meta">Install packages from Marketplace for this team, then disable or delete them when you no longer need them.</p>
        </div>
      </div>
      <div class="wh-tabs" role="tablist" aria-label="Marketplace sets">
        <button type="button" class="wh-tab${marketplaceBrowseTab === "apps" ? " is-active" : ""}" role="tab" data-ws-marketplace-tab="apps" aria-selected="${marketplaceBrowseTab === "apps" ? "true" : "false"}">Apps</button>
        <button type="button" class="wh-tab${marketplaceBrowseTab === "members" ? " is-active" : ""}" role="tab" data-ws-marketplace-tab="members" aria-selected="${marketplaceBrowseTab === "members" ? "true" : "false"}">Members</button>
        <button type="button" class="wh-tab${marketplaceBrowseTab === "workflows" ? " is-active" : ""}" role="tab" data-ws-marketplace-tab="workflows" aria-selected="${marketplaceBrowseTab === "workflows" ? "true" : "false"}">Workflows</button>
      </div>
      <div class="wh-tabs" role="tablist" aria-label="Marketplace install state">
        <button type="button" class="wh-tab${installedActive ? " is-active" : ""}" role="tab" data-ws-marketplace-state="installed" aria-selected="${installedActive ? "true" : "false"}">Installed</button>
        <button type="button" class="wh-tab${installedActive ? "" : " is-active"}" role="tab" data-ws-marketplace-state="install" aria-selected="${installedActive ? "false" : "true"}">Available for Install</button>
      </div>
      <div class="toolbar" style="display:flex;flex-wrap:wrap;gap:10px;margin:14px 0;align-items:center">
        <input class="compact-search" id="ws-marketplace-search" type="search" placeholder="Search ${installedActive ? "installed" : "available"} ${marketplaceBrowseTab}" aria-label="Search marketplace ${marketplaceBrowseTab}" />
      </div>
      <div id="ws-marketplace-list" class="stack"></div>
    </section>
  `;
  renderMarketplaceBrowseList();
}

async function showWorkspaceMarketplacePage(tab = "apps", state = "installed") {
  hideAllViews();
  workspaceMarketplaceViewEl?.classList.remove("hidden");
  stopMemberLogsPolling();
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  activeWorkflowId = null;
  setChromeMode("team");
  setWorkspaceNavActive("hs-nav-marketplace");
  const teamName = document.getElementById("team-name")?.textContent || "Team";
  document.title = `Marketplace · ${teamName} · Team`;
  await renderWorkspaceMarketplace(tab, state);
}

async function installMarketplaceBrowseItem(kind, id) {
  if (kind === "member") {
    await api(`/api/marketplace/members/${encodeURIComponent(id)}/install`, { method: "POST", body: "{}" });
    toast(`Installed ${id}. It is now available as a member template.`);
  } else if (kind === "workflow") {
    await api(`/api/marketplace/workflows/${encodeURIComponent(id)}/install`, { method: "POST", body: "{}" });
    toast(`Installed ${id}. It is now available as a workflow template.`);
  } else {
    await installMarketplaceApp(id);
  }
  if (workspaceMarketplaceViewEl && !workspaceMarketplaceViewEl.classList.contains("hidden")) {
    navigate(marketplaceBrowseHash(marketplaceBrowseTab, "installed"));
  }
}

async function setMarketplaceBrowsePackageState(kind, id, action) {
  const set = kind === "workflow" ? "workflows" : kind === "member" ? "members" : "apps";
  if (action === "delete" && !confirm(`Delete ${id}? This removes the installed package.`)) return;
  const path =
    action === "disable"
      ? `/api/marketplace/${set}/${encodeURIComponent(id)}/disable`
      : action === "enable"
        ? `/api/marketplace/${set}/${encodeURIComponent(id)}/enable`
        : `/api/marketplace/${set}/${encodeURIComponent(id)}/delete`;
  await api(path, { method: "POST", body: "{}" });
  if (kind === "app") {
    if (action === "disable") teamEnabledApps.delete(id);
    if (action === "enable") teamEnabledApps.add(id);
    if (action === "delete") teamEnabledApps.delete(id);
    await loadCatalog({ force: true });
  }
  toast(`${action === "delete" ? "Deleted" : action === "disable" ? "Disabled" : "Enabled"} ${id}.`);
  if (workspaceMarketplaceViewEl && !workspaceMarketplaceViewEl.classList.contains("hidden")) {
    await renderWorkspaceMarketplace(marketplaceBrowseTab, marketplaceBrowseState);
  }
  if (workspaceAppsViewEl && !workspaceAppsViewEl.classList.contains("hidden") && !getActiveWorkspaceAppId()) {
    await renderWorkspaceAppsOverview(workspaceAppsOverviewTab);
  }
}

const CORE_WORKFLOW_ICON = {
  set_value: { label: "fx", cls: "is-set", color: "" },
  "workflow.exit": { label: "⎋", cls: "is-exit", color: "" },
  "workflow.foreach": { label: "↻", cls: "is-set", color: "" },
  "workflow.end_foreach": { label: "↩", cls: "is-exit", color: "" },
  "http.request": { label: "HTTP", cls: "is-set", color: "" },
  "approval.request": { label: "✓", cls: "is-set", color: "" },
  "ai.run": { label: "AI", cls: "is-set", color: "" },
};


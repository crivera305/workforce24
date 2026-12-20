// 13-providers-and-team-settings.js — Cursor login polling, team providers/apps/skills, marketplace, users, team settings, onboarding. (source lines 7935-9248; concatenated in filename order into /app.js)
let cursorLoginPollTimer = null;

function setCursorLoginUi(status) {
  const panel = document.querySelector('[data-team-provider-config="cursor"]');
  if (!panel) return;
  const statusEl = panel.querySelector("[data-cursor-login-status]");
  const urlWrap = panel.querySelector("[data-cursor-login-url-wrap]");
  const urlEl = panel.querySelector("[data-cursor-login-url]");
  const loginBtn = panel.querySelector("[data-cursor-login]");
  const importBtn = panel.querySelector("[data-cursor-import]");
  const keyInput = panel.querySelector("[data-team-cursor-key]");
  const badge = panel.querySelector("[data-cursor-secret-status]");
  if (!statusEl) return;

  if (status?.configured) {
    if (badge) {
      badge.textContent = "configured";
      badge.classList.add("running");
      badge.classList.remove("pending");
    }
    if (keyInput) keyInput.placeholder = "•••••••• (configured)";
  }

  if (status?.status === "pending") {
    statusEl.textContent = status.email
      ? `Waiting for Cursor login (${status.email})…`
      : "Waiting for Cursor login in your browser…";
    if (loginBtn) loginBtn.disabled = true;
    if (importBtn) importBtn.disabled = true;
  } else if (status?.status === "completed" || status?.configured) {
    statusEl.textContent = status.email
      ? `Connected as ${status.email}. API key saved.`
      : "Cursor API key saved.";
    if (loginBtn) loginBtn.disabled = false;
    if (importBtn) importBtn.disabled = false;
  } else if (status?.status === "failed") {
    statusEl.textContent = status.error || "Cursor login failed.";
    if (loginBtn) loginBtn.disabled = false;
    if (importBtn) importBtn.disabled = false;
  } else {
    statusEl.textContent = status?.configured
      ? "Cursor API key is configured."
      : "Sign in with Cursor to mint and store an API key.";
    if (loginBtn) loginBtn.disabled = false;
    if (importBtn) importBtn.disabled = false;
  }

  if (status?.loginUrl && urlWrap && urlEl) {
    urlWrap.classList.remove("hidden");
    urlEl.href = status.loginUrl;
  } else if (urlWrap && urlEl) {
    urlWrap.classList.add("hidden");
    urlEl.removeAttribute("href");
  }
}

function stopCursorLoginPoll() {
  if (cursorLoginPollTimer) {
    clearTimeout(cursorLoginPollTimer);
    cursorLoginPollTimer = null;
  }
}

async function pollCursorLogin() {
  stopCursorLoginPoll();
  try {
    const status = await api("/api/team-settings/cursor-login");
    setCursorLoginUi(status);
    if (status.status === "pending") {
      cursorLoginPollTimer = setTimeout(() => {
        pollCursorLogin().catch((err) => toast(err.message, true));
      }, 1500);
      return;
    }
    if (status.status === "completed" || status.configured) {
      const team = await api("/api/team-settings");
      renderTeamSettings(team);
      setCursorLoginUi(status);
      toast("Cursor API key saved");
    } else if (status.status === "failed") {
      toast(status.error || "Cursor login failed", true);
    }
  } catch (err) {
    toast(err.message, true);
  }
}

/** Hydrated from `/api/team-settings` (`all_providers`, sourced from `bot/lib/providers.ts`). */
let allTeamProviders = [];

function syncProviderRegistry(payload) {
  if (Array.isArray(payload?.all_providers) && payload.all_providers.length) {
    allTeamProviders = payload.all_providers;
  }
}

function providerConfigured(providerId, secrets = teamSecretsSnapshot, settings = teamSettingsSnapshot) {
  const provider = findProviderEntry(providerId);
  if (!provider) return false;
  if (provider.requires_secret === false) {
    const baseUrl = settings?.[providerId]?.base_url || provider.default_base_url || "";
    return Boolean(String(baseUrl).trim());
  }
  return Boolean(secrets?.[provider.secret]);
}

function configuredTeamProviders(secrets = teamSecretsSnapshot, settings = teamSettingsSnapshot) {
  return allTeamProviders.filter((provider) => providerConfigured(provider.id, secrets, settings));
}

function usableTeamProviders(secrets = teamSecretsSnapshot, settings = teamSettingsSnapshot) {
  return allTeamProviders.filter(
    (provider) => teamEnabledProviders.has(provider.id) && providerConfigured(provider.id, secrets, settings),
  );
}

function teamProviderConfigHtml(provider, secrets = teamSecretsSnapshot, settings = teamSettingsSnapshot) {
  if (provider.id === "cursor") {
    const configured = Boolean(secrets.CURSOR_API_KEY);
    return `
      <div class="team-app-config" data-team-provider-config="cursor">
        <div class="item-title">
          <strong>Cursor credentials</strong>
          <span class="badge ${configured ? "running" : "pending"}" data-cursor-secret-status>
            ${configured ? "configured" : "missing"}
          </span>
        </div>
        <p class="meta" data-cursor-login-status>
          ${configured ? "Cursor API key is configured." : "Sign in with Cursor to mint and store an API key."}
        </p>
        <div class="skill-actions">
          <button type="button" class="primary" data-cursor-login>Log in with Cursor</button>
          <button type="button" class="ghost" data-cursor-import>Use signed-in account</button>
        </div>
        <p class="meta hidden" data-cursor-login-url-wrap>
          Browser should open. If not,
          <a data-cursor-login-url href="#" target="_blank" rel="noreferrer">open the Cursor login page</a>.
        </p>
        <label>Or paste CURSOR_API_KEY
          <input data-team-cursor-key type="password" placeholder="${configured ? "•••••••• (configured)" : "sk-…"}" autocomplete="off" />
        </label>
        <div class="form-actions">
          <button type="button" class="primary" data-save-team-provider-config="cursor">Save Cursor</button>
        </div>
      </div>`;
  }
  if (provider.id === "openai") {
    const configured = Boolean(secrets.OPENAI_API_KEY);
    const base = settings.openai?.base_url || "https://api.openai.com/v1";
    return `
      <div class="team-app-config" data-team-provider-config="openai">
        <div class="item-title">
          <strong>OpenAI credentials</strong>
          <span class="badge ${configured ? "running" : "pending"}">${configured ? "configured" : "missing"}</span>
        </div>
        <label>OPENAI_API_KEY
          <input data-team-openai-key type="password" placeholder="${configured ? "•••••••• (configured)" : "sk-…"}" autocomplete="off" />
        </label>
        <label>OpenAI base URL
          <input data-team-openai-base type="text" value="${escapeHtml(base)}" placeholder="https://api.openai.com/v1" />
        </label>
        <p class="meta">Leave the key blank to keep the current value. Enter <span class="mono">-</span> to clear it.</p>
        <div class="form-actions">
          <button type="button" class="primary" data-save-team-provider-config="openai">Save OpenAI</button>
        </div>
      </div>`;
  }
  if (provider.id === "anthropic") {
    const configured = Boolean(secrets.ANTHROPIC_API_KEY);
    const base = settings.anthropic?.base_url || "https://api.anthropic.com";
    return `
      <div class="team-app-config" data-team-provider-config="anthropic">
        <div class="item-title">
          <strong>Anthropic credentials</strong>
          <span class="badge ${configured ? "running" : "pending"}">${configured ? "configured" : "missing"}</span>
        </div>
        <label>ANTHROPIC_API_KEY
          <input data-team-anthropic-key type="password" placeholder="${configured ? "•••••••• (configured)" : "sk-ant-…"}" autocomplete="off" />
        </label>
        <label>Anthropic base URL
          <input data-team-anthropic-base type="text" value="${escapeHtml(base)}" placeholder="https://api.anthropic.com" />
        </label>
        <p class="meta">Leave the key blank to keep the current value. Enter <span class="mono">-</span> to clear it.</p>
        <div class="form-actions">
          <button type="button" class="primary" data-save-team-provider-config="anthropic">Save Anthropic</button>
        </div>
      </div>`;
  }
  if (provider.id === "local") {
    const base = settings.local?.base_url || "http://127.0.0.1:11434/v1";
    const defaultModel = settings.local?.default_model || "";
    const splashBase = settings.local?.splash?.base_url || "http://127.0.0.1:8000/v1";
    const splashDefaultModel =
      settings.local?.splash?.default_model || "incoai/Qwen3.6-35B-A3B-Splash";
    const keyConfigured = Boolean(secrets.LOCAL_API_KEY);
    const normalizedBase = base.trim().replace(/\/$/, "");
    const presets = [
      { id: "ollama", label: "Ollama (localhost:11434)", url: "http://127.0.0.1:11434/v1" },
      { id: "lmstudio", label: "LM Studio (localhost:1234)", url: "http://127.0.0.1:1234/v1" },
      { id: "vllm", label: "vLLM (localhost:8000)", url: "http://127.0.0.1:8000/v1" },
      { id: "llamacpp", label: "llama.cpp (localhost:8080)", url: "http://127.0.0.1:8080/v1" },
    ];
    const matchedPreset = presets.find((p) => p.url === normalizedBase)?.id || "custom";
    const presetOptions = [
      ...presets.map(
        (p) => `<option value="${p.id}" data-url="${p.url}"${matchedPreset === p.id ? " selected" : ""}>${p.label}</option>`,
      ),
      `<option value="custom"${matchedPreset === "custom" ? " selected" : ""}>Custom</option>`,
    ].join("");
  const normalizedSplash = splashBase.trim().replace(/\/$/, "");
  const splashPresets = [
      { id: "splash-cli", label: "splash serve (localhost:8000)", url: "http://127.0.0.1:8000/v1" },
      { id: "lmstudio-bionic", label: "LM Studio Bionic + Splash (1234)", url: "http://127.0.0.1:1234/v1" },
    ];
    const matchedSplash =
      splashPresets.find((p) => p.url === normalizedSplash)?.id || "splash-custom";
    const splashPresetOptions = [
      ...splashPresets.map(
        (p) =>
          `<option value="${p.id}" data-url="${p.url}"${matchedSplash === p.id ? " selected" : ""}>${p.label}</option>`,
      ),
      `<option value="splash-custom"${matchedSplash === "splash-custom" ? " selected" : ""}>Custom</option>`,
    ].join("");
    return `
      <div class="team-app-config" data-team-provider-config="local">
        <div class="item-title">
          <strong>Local model servers</strong>
          <span class="badge running">ready</span>
        </div>
        <p class="meta"><strong>Primary</strong> — GGUF / MLX models in classic LM Studio, Ollama, or vLLM.</p>
        <label>Local platform
          <select data-team-local-platform>
            ${presetOptions}
          </select>
        </label>
        <label>Base URL (OpenAI-compatible)
          <input data-team-local-base type="text" value="${escapeHtml(base)}" placeholder="http://127.0.0.1:1234/v1" />
        </label>
        <label>Default model (optional)
          <input data-team-local-default-model type="text" value="${escapeHtml(defaultModel)}" placeholder="e.g. qwen3.5-2b" />
        </label>
        <p class="meta hidden" data-team-local-test-status></p>
        <div class="form-actions">
          <button type="button" data-test-team-local data-local-backend="lmstudio">Test primary</button>
        </div>
        <hr />
        <p class="meta"><strong>Splash</strong> — Inco <span class="mono">Qwen3.6-35B-A3B-Splash</span> (LM Studio Bionic or <span class="mono">splash serve</span>).</p>
        <label>Splash platform
          <select data-team-local-splash-platform>
            ${splashPresetOptions}
          </select>
        </label>
        <label>Splash base URL
          <input data-team-local-splash-base type="text" value="${escapeHtml(splashBase)}" placeholder="http://127.0.0.1:8000/v1" />
        </label>
        <label>Splash default model (optional)
          <input data-team-local-splash-default-model type="text" value="${escapeHtml(splashDefaultModel)}" placeholder="incoai/Qwen3.6-35B-A3B-Splash" />
        </label>
        <p class="meta hidden" data-team-local-splash-test-status></p>
        <label>LOCAL_API_KEY (optional, both servers)
          <input data-team-local-key type="password" placeholder="${keyConfigured ? "•••••••• (configured)" : "Optional bearer token"}" autocomplete="off" />
        </label>
        <p class="meta">Members pick a Splash model in the Model dropdown; routing follows the model id. Leave key blank to keep current value; enter <span class="mono">-</span> to clear.</p>
        <div class="form-actions">
          <button type="button" data-test-team-local data-local-backend="splash">Test Splash</button>
          <button type="button" class="primary" data-save-team-provider-config="local">Save Local</button>
        </div>
      </div>`;
  }
  return `<div class="team-app-config"><p class="meta">No configuration for this provider.</p></div>`;
}

function renderTeamProviders(settings = {}, secrets = teamSecretsSnapshot) {
  const box = document.getElementById("team-providers-list");
  if (!box) return;
  teamSettingsSnapshot = settings || {};
  teamSecretsSnapshot = secrets || {};
  teamEnabledProviders = new Set(settings.enabled_providers || []);
  const on = [];
  const off = [];
  for (const provider of allTeamProviders) {
    if (teamEnabledProviders.has(provider.id)) on.push(provider);
    else off.push(provider);
  }
  box.innerHTML = [...on, ...off]
    .map((provider) => {
      const enabled = teamEnabledProviders.has(provider.id);
      const configured = providerConfigured(provider.id, teamSecretsSnapshot);
      const settingsOpen = enabled && openTeamProviderSettingsIds.has(provider.id);
      const settingsBtn = enabled
        ? `<button
            type="button"
            class="app-settings-btn ${settingsOpen ? "is-active" : ""}"
            data-open-team-provider-settings="${escapeHtml(provider.id)}"
            aria-label="Configure ${escapeHtml(provider.label)}"
            aria-expanded="${settingsOpen ? "true" : "false"}"
            title="Configure ${escapeHtml(provider.label)}"
          >${appSettingsIconSvg()}</button>`
        : "";
      return `
      <article class="skill-toggle-row ${enabled ? "is-on" : ""} ${settingsOpen ? "is-config-open" : ""}" data-team-provider-id="${escapeHtml(provider.id)}">
        <div class="skill-toggle-main">
          <div class="skill-toggle-copy">
            <div class="item-title">
              <strong>${escapeHtml(provider.label)}</strong>
              ${enabled ? `<span class="badge">on</span>` : ""}
              ${enabled && configured ? `<span class="badge running">configured</span>` : ""}
              ${enabled && !configured ? `<span class="badge pending">needs setup</span>` : ""}
            </div>
            <p class="desc">${escapeHtml(provider.blurb)}</p>
          </div>
          <div class="skill-toggle-controls">
            ${settingsBtn}
            <label class="skill-toggle" title="${enabled ? "Turn off" : "Turn on"}">
              <input
                type="checkbox"
                data-toggle-team-provider="${escapeHtml(provider.id)}"
                ${enabled ? "checked" : ""}
                aria-label="${escapeHtml(provider.label)}"
              />
              <span class="skill-toggle-track" aria-hidden="true"></span>
            </label>
          </div>
        </div>
        ${
          enabled
            ? `<div class="app-settings-panel ${settingsOpen ? "is-open" : ""}" data-team-provider-settings="${escapeHtml(provider.id)}" ${
                settingsOpen ? "" : "hidden"
              }>${teamProviderConfigHtml(provider, teamSecretsSnapshot, teamSettingsSnapshot)}</div>`
            : ""
        }
      </article>`;
    })
    .join("");
  syncTeamDefaultProvider(settings.default_provider);
  if (openTeamProviderSettingsIds.has("cursor")) {
    setCursorLoginUi({
      status: secrets.CURSOR_API_KEY ? "completed" : "idle",
      configured: Boolean(secrets.CURSOR_API_KEY),
    });
  }
}

async function setTeamProviderEnabled(providerId, enabled) {
  const next = new Set(teamEnabledProviders);
  if (enabled) next.add(providerId);
  else {
    next.delete(providerId);
    openTeamProviderSettingsIds.delete(providerId);
  }
  const usable = allTeamProviders.filter((p) => next.has(p.id) && providerConfigured(p.id));
  let defaultProvider = teamSettingsSnapshot.default_provider || "cursor";
  if (!usable.some((p) => p.id === defaultProvider)) {
    defaultProvider = usable[0]?.id || [...next][0] || "cursor";
  }
  const payload = await api("/api/team-settings", {
    method: "PATCH",
    body: JSON.stringify({
      settings: {
        enabled_providers: [...next],
        default_provider: defaultProvider,
      },
    }),
  });
  if (enabled) openTeamProviderSettingsIds.add(providerId);
  teamSecretsSnapshot = payload.secrets || teamSecretsSnapshot;
  teamSettingsSnapshot = payload.team?.settings || teamSettingsSnapshot;
  teamEnabledProviders = new Set(payload.team?.settings?.enabled_providers || [...next]);
  renderTeamProviders(payload.team?.settings || {}, teamSecretsSnapshot);
  const provider = allTeamProviders.find((p) => p.id === providerId) || { id: providerId, label: providerId };
  toast(`${enabled ? "Enabled" : "Disabled"} ${provider.label}`);
  await refresh();
}

function syncTeamDefaultProvider(preferred) {
  const select = document.getElementById("team-default-provider");
  const label = document.getElementById("team-default-provider-label");
  const single = document.getElementById("team-default-provider-single");
  const singleName = document.getElementById("team-default-provider-single-name");
  const hidden = document.getElementById("team-default-provider-hidden");
  if (!select || !label || !single || !singleName || !hidden) return;

  const enabled = usableTeamProviders();
  const preferredId = preferred || select.value || hidden.value || "cursor";
  const selected =
    enabled.find((provider) => provider.id === preferredId)?.id || enabled[0]?.id || "cursor";

  if (enabled.length <= 1) {
    const only = enabled[0] || allTeamProviders[0] || { id: "", label: "" };
    label.classList.add("hidden");
    select.disabled = true;
    select.removeAttribute("required");
    select.name = "";
    hidden.disabled = false;
    hidden.name = "default_provider";
    hidden.value = only.id;
    single.classList.remove("hidden");
    singleName.textContent = only.label;
    return;
  }

  fillProviderSelect(select, enabled, selected);
  label.classList.remove("hidden");
  select.disabled = false;
  select.setAttribute("required", "required");
  select.name = "default_provider";
  hidden.disabled = true;
  hidden.name = "";
  hidden.value = selected;
  single.classList.add("hidden");
}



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
      skillsBox.innerHTML = `<p class="empty">No SkillMD skills imported yet. Import them from Super Admin → Skills.</p>`;
    } else {
      const onSkills = skillmdSkills.filter((s) => enabledSkills.has(s.id));
      const offSkills = skillmdSkills.filter((s) => !enabledSkills.has(s.id));
      skillsBox.innerHTML = [...onSkills, ...offSkills]
        .map((skill) => {
          const on = enabledSkills.has(skill.id);
          const label = skillDisplayName(skill);
          return `
          <article class="skill-toggle-row ${on ? "is-on" : ""}" data-team-skill-id="${escapeHtml(skill.id)}">
            <div class="skill-toggle-main">
              <div class="skill-toggle-copy">
                <div class="item-title">
                  <strong>${escapeHtml(label)}</strong>
                  <span class="meta mono">${escapeHtml(skill.source.slug)}</span>
                  ${on ? `<span class="badge running">on</span>` : ""}
                </div>
                <p class="meta">${escapeHtml(skill.description || "")}</p>
              </div>
              <div class="skill-toggle-controls">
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
    box.innerHTML = `<p class="empty">No apps in the catalog yet. Add them from the shared library.</p>`;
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
      const settingsOpen = on && openTeamAppSettingsIds.has(skill.id);
      const configured = teamAppConfigured(skill.id, teamSecretsSnapshot);
      const healthClass = teamAppHealthClass(skill.id, on, configured);
      const attentionBadge = teamAppAttentionBadge(skill.id, on, configured);
      const settingsBtn = on
        ? `<button
            type="button"
            class="app-settings-btn ${settingsOpen ? "is-active" : ""} ${
              healthClass === "is-health-attention" ? "is-attention" : ""
            }"
            data-open-team-app-settings="${escapeHtml(skill.id)}"
            aria-label="Configure ${escapeHtml(label)}"
            aria-expanded="${settingsOpen ? "true" : "false"}"
            title="Configure ${escapeHtml(label)}"
          >${appSettingsIconSvg()}</button>`
        : "";
      return `
      <article class="skill-toggle-row ${on ? "is-on" : ""} ${healthClass} ${
        settingsOpen ? "is-config-open" : ""
      }" data-team-app-id="${escapeHtml(skill.id)}">
        <div class="skill-toggle-main">
          <div class="skill-toggle-copy">
            <div class="item-title">
              <strong>${escapeHtml(label)}</strong>
              ${on ? `<span class="badge">on</span>` : ""}
              ${
                attentionBadge
                  ? attentionBadge
                  : on && configured
                    ? `<span class="badge running">configured</span>`
                    : ""
              }
              ${
                on && !configured && teamAppNeedsCredentials(skill.id) && !attentionBadge
                  ? `<span class="badge pending">needs setup</span>`
                  : ""
              }
            </div>
            <p class="desc">${escapeHtml(skill.description || "")}</p>
          </div>
          <div class="skill-toggle-controls">
            ${settingsBtn}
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
            ? `<div class="app-settings-panel ${settingsOpen ? "is-open" : ""}" data-team-app-settings="${escapeHtml(skill.id)}" ${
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


function renderTeamUsers(users = []) {
  const list = document.getElementById("team-users-list");
  if (!list) return;
  if (!users.length) {
    list.innerHTML = `<p class="empty">No users added yet.</p>`;
    return;
  }
  list.innerHTML = users
    .map(
      (u) => `<div class="item team-user-row" data-team-user="${escapeHtml(u.id)}">
        <div class="item-title">
          <strong>${escapeHtml(u.name || u.email)}</strong>
          <span class="meta">${escapeHtml(u.email)}</span>
        </div>
        <div class="row-actions">
          <select data-team-user-role="${escapeHtml(u.id)}" aria-label="Role for ${escapeHtml(u.name || u.email)}">
            <option value="member" ${u.role === "member" ? "selected" : ""}>Workspace Member</option>
            <option value="team_admin" ${u.role === "team_admin" ? "selected" : ""}>Admin</option>
          </select>
          <button type="button" class="ghost" data-remove-team-user="${escapeHtml(u.id)}">Remove</button>
        </div>
      </div>`,
    )
    .join("");
}

function renderTeamSettings(payload) {
  syncProviderRegistry(payload);
  const team = payload.team || {};
  const settings = team.settings || {};
  const secrets = payload.secrets || {};
  const providers = payload.providers || state.providers;
  state.providers = providers;
  state.users = payload.users || [];
  state.enabledProviders = settings.enabled_providers || [];
  state.enabledApps = settings.enabled_apps || [];

  document.getElementById("team-settings-name").value = team.name || "";
  document.getElementById("team-settings-description").value = team.description || "";

  teamSecretsSnapshot = secrets;
  teamSettingsSnapshot = settings;
  renderTeamUsers(payload.users || []);
  renderTeamProviders(settings, secrets);

  const enabledApps = settings.enabled_apps || [];
  const enabledSkills = settings.enabled_skills || [];
  loadCatalog({ force: true })
    .then(() => renderTeamEnabledApps(enabledApps, secrets, enabledSkills))
    .catch((err) => toast(err.message, true));

  fillProviderSelect(document.getElementById("create-provider"), providers, providers[0]?.id || "cursor");
  fillProviderSelect(document.getElementById("settings-provider"), providers, providers[0]?.id || "cursor");
}

// Team settings pages: each page shows only its own panel(s) inside #team-settings-view.
// Settings holds the team profile, AI providers, and apps.
const TEAM_ADMIN_PAGES = {
  users: { panels: ["team-users-panel"], title: "Users & permissions", navId: "hs-nav-users" },
  onboarding: { panels: ["team-onboarding-panel"], title: "Onboarding", navId: "hs-nav-onboarding" },
  settings: {
    panels: ["team-profile-panel", "team-providers-panel", "team-apps-panel"],
    title: "Settings",
    navId: "hs-nav-settings",
  },
  files: { panels: ["team-files-panel"], title: "File system", navId: "hs-nav-files" },
  marketplace: { panels: ["team-marketplace-panel"], title: "Marketplace", navId: "hs-nav-apps" },
};
const TEAM_ADMIN_ALIASES = { profile: "settings", providers: "settings", apps: "settings" };

function updateTeamSettingsNav() {
  const hideOnboarding = isOnboardingDismissed();
  document.querySelectorAll("#hs-workspace-nav [data-team-settings-page]").forEach((link) => {
    const key = link.dataset.teamSettingsPage;
    link.href = workspaceHashFor(`/${key}`);
    if (key === "onboarding") {
      link.classList.toggle("hidden", hideOnboarding);
      link.setAttribute("aria-hidden", hideOnboarding ? "true" : "false");
      if (hideOnboarding) link.setAttribute("tabindex", "-1");
      else link.removeAttribute("tabindex");
    }
  });
}

function onboardingDismissKey(teamId = activeTeamId) {
  return teamId ? `workforce.onboarding.dismissed.${teamId}` : "";
}

function isOnboardingDismissed(teamId = activeTeamId) {
  const key = onboardingDismissKey(teamId);
  if (!key) return false;
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function setOnboardingDismissed(dismissed, teamId = activeTeamId) {
  const key = onboardingDismissKey(teamId);
  if (!key) return;
  try {
    if (dismissed) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch {
    // ignore quota / private mode
  }
}

async function loadOnboardingProgress(payload) {
  const settings = payload.team?.settings || {};
  const secrets = payload.secrets || teamSecretsSnapshot || {};
  const [membersPayload, workflowsPayload, executionsPayload] = await Promise.all([
    api("/api/members"),
    api("/api/workflows"),
    api("/api/executions"),
  ]);
  const members = membersPayload.members || [];
  const workflows = workflowsPayload.workflows || [];
  const executions = executionsPayload.executions || [];
  const providers = settings.enabled_providers || [];
  const apps = settings.enabled_apps || [];

  const providerConfiguredOk = providers.some((id) => providerConfigured(id, secrets, settings));
  // Cursor may use host login without a team secret.
  const connectDone = providers.length > 0 && (providerConfiguredOk || providers.includes("cursor"));
  const membersExist = members.length > 0;
  const trainDone = members.some((m) => (m.skills || []).length > 0 || Boolean((m.description || "").trim()));
  const workflowAssigned = workflows.some((w) => (w.assigned_members || w.members || []).length > 0);
  const goLiveDone = executions.length > 0 || workflowAssigned;

  const steps = [
    {
      title: "Connect",
      summary: "Enable an AI provider and any apps this team needs.",
      done: connectDone,
      links: [{ href: teamHash("/settings"), label: "Open settings" }],
      checks: [
        { done: providers.length > 0, label: "Enable at least one AI provider" },
        { done: connectDone, label: "Provider ready (credentials or Cursor host login)" },
        { done: apps.length > 0, label: "Enable apps your members will use (optional)" },
      ],
    },
    {
      title: "Train",
      summary: "Create a member and give it a role, instructions, and apps.",
      done: membersExist && trainDone,
      links: [{ href: teamHash("/members"), label: "Open members" }],
      checks: [
        { done: membersExist, label: "Create at least one member" },
        { done: trainDone, label: "Add a description or connect apps on a member" },
      ],
    },
    {
      title: "Go live",
      summary: "Attach workflows and run the first execution.",
      done: goLiveDone,
      links: [{ href: teamHash("/workflows"), label: "Open workflows" }],
      checks: [
        { done: workflowAssigned, label: "Assign a workflow to a member" },
        { done: executions.length > 0, label: "Run a workflow once" },
      ],
    },
  ];

  return {
    steps,
    allDone: steps.every((s) => s.done),
    doneCount: steps.filter((s) => s.done).length,
  };
}

const teamFilesState = {
  files: [],
  total: 0,
  truncated: false,
  query: "",
  selectedPath: "",
  selectedContent: "",
  expandedDirs: new Set(),
  root: "",
  relativeRoot: "",
};

const GH_ICON_DIR =
  '<svg class="gh-tree-icon is-dir" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M1.75 1A1.75 1.75 0 000 2.75v10.5C0 14.216.784 15 1.75 15h12.5A1.75 1.75 0 0016 13.25v-8.5A1.75 1.75 0 0014.25 3H7.5a.25.25 0 01-.2-.1l-.9-1.2C6.07 1.26 5.55 1 5 1H1.75z"/></svg>';
const GH_ICON_FILE =
  '<svg class="gh-tree-icon is-file" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M2 1.75C2 .784 2.784 0 3.75 0h6.586c.464 0 .909.184 1.237.513l2.914 2.914c.329.328.513.773.513 1.237v9.586A1.75 1.75 0 0113.25 16h-9.5A1.75 1.75 0 012 14.25Zm1.75-.25a.25.25 0 00-.25.25v12.5c0 .138.112.25.25.25h9.5a.25.25 0 00.25-.25V6h-2.75A1.75 1.75 0 019 4.25V1.5Zm6.75.062V4.25c0 .138.112.25.25.25h2.688l-.011-.013-2.914-2.914-.013-.011Z"/></svg>';
const GH_ICON_CHEVRON =
  '<svg class="gh-tree-chevron-icon" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M4.427 3.427 6.896 5.896a.25.25 0 0 1 0 .354L4.427 8.719A.25.25 0 0 1 4 8.542V3.604a.25.25 0 0 1 .427-.177Z"/></svg>';

function buildTeamFileTree(files) {
  const root = { name: "", path: "", kind: "dir", children: new Map(), file: null };
  for (const file of files) {
    const parts = file.path.split("/").filter(Boolean);
    let node = root;
    parts.forEach((part, index) => {
      const childPath = parts.slice(0, index + 1).join("/");
      const isFile = index === parts.length - 1;
      if (!node.children.has(part)) {
        node.children.set(part, {
          name: part,
          path: childPath,
          kind: isFile ? "file" : "dir",
          children: new Map(),
          file: isFile ? file : null,
        });
      }
      const child = node.children.get(part);
      if (isFile) {
        child.kind = "file";
        child.file = file;
      }
      node = child;
    });
  }
  return root;
}

function sortedTeamTreeChildren(node) {
  return [...node.children.values()].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

function ensureTeamDirsExpandedFor(path) {
  if (!path) return;
  const parts = path.split("/").filter(Boolean);
  let acc = "";
  for (let i = 0; i < parts.length - 1; i += 1) {
    acc = acc ? `${acc}/${parts[i]}` : parts[i];
    teamFilesState.expandedDirs.add(acc);
  }
}

function renderTeamTreeNodes(node, depth = 0) {
  const level = depth + 1;
  return sortedTeamTreeChildren(node)
    .map((child) => {
      if (child.kind === "dir") {
        const open = teamFilesState.expandedDirs.has(child.path);
        return `
          <div class="gh-tree-group" role="group">
            <button type="button" class="gh-tree-item is-dir${open ? " is-open" : ""}" role="treeitem" aria-expanded="${open}" aria-level="${level}" data-team-toggle-dir="${escapeHtml(child.path)}" style="--level:${level}">
              <span class="gh-tree-spacer" aria-hidden="true"></span>
              <span class="gh-tree-toggle" aria-hidden="true">${GH_ICON_CHEVRON}</span>
              <span class="gh-tree-content">
                <span class="gh-tree-visual" aria-hidden="true">${GH_ICON_DIR}</span>
                <span class="gh-tree-label">${escapeHtml(child.name)}</span>
              </span>
            </button>
            ${open ? `<div class="gh-tree-children">${renderTeamTreeNodes(child, depth + 1)}</div>` : ""}
          </div>`;
      }
      const selected = child.path === teamFilesState.selectedPath;
      return `
        <button type="button" class="gh-tree-item is-file${selected ? " is-selected" : ""}" role="treeitem"${selected ? ' aria-current="true"' : ""} aria-selected="${selected}" aria-level="${level}" data-view-team-file="${escapeHtml(child.path)}" style="--level:${level}" title="${escapeHtml(child.path)}">
          <span class="gh-tree-spacer" aria-hidden="true"></span>
          <span class="gh-tree-toggle is-empty" aria-hidden="true"></span>
          <span class="gh-tree-content">
            <span class="gh-tree-visual" aria-hidden="true">${GH_ICON_FILE}</span>
            <span class="gh-tree-label">${escapeHtml(child.name)}</span>
          </span>
        </button>`;
    })
    .join("");
}

function renderTeamFilePathCrumbs(filePath) {
  const el = document.getElementById("team-file-path-crumbs");
  if (!el) return;
  const repo = teamFilesState.relativeRoot || "team";
  if (!filePath) {
    el.innerHTML = `<span class="gh-crumb-current">${escapeHtml(repo)}</span>`;
    return;
  }
  const parts = filePath.split("/").filter(Boolean);
  const bits = [`<span class="gh-crumb-root">${escapeHtml(repo)}</span>`];
  parts.forEach((part, index) => {
    bits.push(`<span class="gh-crumb-sep">/</span>`);
    if (index === parts.length - 1) {
      bits.push(`<strong class="gh-crumb-current">${escapeHtml(part)}</strong>`);
    } else {
      bits.push(`<span class="gh-crumb-seg">${escapeHtml(part)}</span>`);
    }
  });
  el.innerHTML = bits.join("");
}

function renderTeamConfigFilesList() {
  const listEl = document.getElementById("team-files-list");
  const countEl = document.getElementById("team-file-count");
  if (!listEl) return;

  const query = teamFilesState.query.trim().toLowerCase();
  const visible = query
    ? teamFilesState.files.filter((f) => f.path.toLowerCase().includes(query))
    : teamFilesState.files;

  if (countEl) countEl.textContent = String(visible.length);

  if (!visible.length) {
    listEl.innerHTML = query
      ? `<div class="gh-files-empty">No matching files</div>`
      : `<div class="gh-files-empty">No files found</div>`;
    return;
  }

  if (query) {
    for (const f of visible) ensureTeamDirsExpandedFor(f.path);
  }

  listEl.innerHTML = renderTeamTreeNodes(buildTeamFileTree(visible));
}

function showTeamPreviewPlaceholder(message) {
  const previewMeta = document.getElementById("team-file-preview-meta");
  const previewContent = document.getElementById("team-file-preview-content");
  if (previewMeta) previewMeta.textContent = "";
  renderTeamFilePathCrumbs("");
  if (previewContent) {
    previewContent.innerHTML = `<div class="gh-files-empty">${escapeHtml(message || "Select a file to view its contents.")}</div>`;
  }
}

async function loadTeamConfigFiles() {
  const listEl = document.getElementById("team-files-list");
  const pathEl = document.getElementById("team-files-path-display");
  const relativeEl = document.getElementById("team-files-relative-root");
  const searchEl = document.getElementById("team-file-search");
  if (!listEl) return;

  if (searchEl && searchEl.value !== teamFilesState.query) {
    searchEl.value = teamFilesState.query;
  }

  listEl.innerHTML = `<div class="gh-files-empty">Loading files…</div>`;
  showTeamPreviewPlaceholder("Loading…");

  try {
    const res = await api("/api/team-settings/files");
    teamFilesState.files = res.files || [];
    teamFilesState.total = typeof res.total === "number" ? res.total : teamFilesState.files.length;
    teamFilesState.truncated = Boolean(res.truncated);
    teamFilesState.root = res.root || "";
    teamFilesState.relativeRoot = res.relative_root || "";
    if (pathEl) pathEl.textContent = teamFilesState.root;
    if (relativeEl) relativeEl.textContent = teamFilesState.relativeRoot || "team/…";

    // Expand top-level dirs by default for a PR-like first glance.
    if (teamFilesState.expandedDirs.size === 0) {
      for (const f of teamFilesState.files) {
        const slash = f.path.indexOf("/");
        if (slash > 0) teamFilesState.expandedDirs.add(f.path.slice(0, slash));
      }
    }

    renderTeamConfigFilesList();

    if (teamFilesState.selectedPath) {
      const stillThere = teamFilesState.files.some((f) => f.path === teamFilesState.selectedPath);
      if (stillThere) {
        await viewTeamConfigFile(teamFilesState.selectedPath);
      } else {
        teamFilesState.selectedPath = "";
        showTeamPreviewPlaceholder();
      }
    } else {
      showTeamPreviewPlaceholder();
    }
  } catch (err) {
    listEl.innerHTML = `<div class="gh-files-empty" style="color:#cf222e;">Could not load files: ${escapeHtml(err.message)}</div>`;
    showTeamPreviewPlaceholder("Could not load files.");
  }
}

function highlightTeamYamlValue(raw) {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (/^(true|false|null)$/i.test(trimmed)) return `<span class="pl-c1">${escapeHtml(raw)}</span>`;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return `<span class="pl-c1">${escapeHtml(raw)}</span>`;
  return `<span class="pl-s">${escapeHtml(raw)}</span>`;
}

function highlightTeamCodeLine(line, filePath) {
  const ext = (filePath.split(".").pop() || "").toLowerCase();
  if (!line.trim()) return "&nbsp;";

  if (ext === "md") {
    const escaped = escapeHtml(line);
    if (/^#{1,6}\s/.test(line)) return `<span class="pl-mh">${escaped}</span>`;
    if (/^>\s?/.test(line)) return `<span class="pl-c">${escaped}</span>`;
    return escaped.replace(/`([^`]+)`/g, '<span class="pl-s">`$1`</span>');
  }

  if (ext === "yaml" || ext === "yml") {
    if (/^\s*#/.test(line)) return `<span class="pl-c">${escapeHtml(line)}</span>`;
    const listMatch = line.match(/^(\s*-\s+)(.*)$/);
    if (listMatch) {
      const [, bullet, rest] = listMatch;
      const kv = rest.match(/^([^:#]+?)(\s*:)(\s*)(.*)$/);
      if (kv) {
        return `${escapeHtml(bullet)}<span class="pl-ent">${escapeHtml(kv[1])}</span><span class="pl-smi">${escapeHtml(kv[2])}</span>${kv[3]}${highlightTeamYamlValue(kv[4])}`;
      }
      return `${escapeHtml(bullet)}${highlightTeamYamlValue(rest)}`;
    }
    const kv = line.match(/^(\s*)([^:#\s][^:]*)(\s*:)(\s*)(.*)$/);
    if (kv) {
      return `${kv[1]}<span class="pl-ent">${escapeHtml(kv[2])}</span><span class="pl-smi">${escapeHtml(kv[3])}</span>${kv[4]}${highlightTeamYamlValue(kv[5])}`;
    }
    return escapeHtml(line);
  }

  if (ext === "json") {
    return escapeHtml(line)
      .replace(/&quot;([^&]*)&quot;(\s*:)/g, '<span class="pl-ent">&quot;$1&quot;</span><span class="pl-smi">$2</span>')
      .replace(/:\s*&quot;([^&]*)&quot;/g, ': <span class="pl-s">&quot;$1&quot;</span>')
      .replace(/\b(true|false|null|-?\d+(\.\d+)?)\b/g, '<span class="pl-c1">$1</span>');
  }

  if (/^\s*(\/\/|#|\/\*)/.test(line)) return `<span class="pl-c">${escapeHtml(line)}</span>`;
  return escapeHtml(line);
}

function renderTeamBlobContent(content, filePath = "") {
  const previewContent = document.getElementById("team-file-preview-content");
  if (!previewContent) return;
  const text = content || "";
  const lines = text.length ? text.split("\n") : [""];
  const displayLines =
    lines.length > 1 && lines[lines.length - 1] === "" ? lines.slice(0, -1) : lines;
  const rows = displayLines
    .map((line, i) => {
      const n = i + 1;
      return `<div class="gh-code-row" data-line="${n}">
        <a class="gh-line-number" href="#L${n}" id="L${n}" data-line-number="${n}">${n}</a>
        <span class="gh-code-line">${highlightTeamCodeLine(line, filePath)}</span>
      </div>`;
    })
    .join("");
  previewContent.innerHTML = `<div class="gh-code-table" role="presentation">${rows}</div>`;
}

async function viewTeamConfigFile(filePath) {
  const previewMeta = document.getElementById("team-file-preview-meta");
  const previewContent = document.getElementById("team-file-preview-content");
  if (!previewContent) return;

  teamFilesState.selectedPath = filePath;
  ensureTeamDirsExpandedFor(filePath);
  renderTeamConfigFilesList();
  renderTeamFilePathCrumbs(filePath);

  if (previewMeta) previewMeta.textContent = "Loading…";
  previewContent.innerHTML = `<div class="gh-files-empty">Loading…</div>`;

  try {
    const res = await api(`/api/team-settings/files/content?path=${encodeURIComponent(filePath)}`);
    const rawLines = (res.content || "").split("\n");
    const lineCount =
      rawLines.length > 1 && rawLines[rawLines.length - 1] === ""
        ? rawLines.length - 1
        : Math.max(rawLines.length, 1);
    teamFilesState.selectedContent = res.content || "";
    if (previewMeta) {
      previewMeta.textContent = `${lineCount} lines (${lineCount} loc) · ${formatFileSize(res.size)}`;
    }
    renderTeamBlobContent(teamFilesState.selectedContent, filePath);
  } catch (err) {
    teamFilesState.selectedContent = "";
    if (previewMeta) previewMeta.textContent = "Error";
    previewContent.innerHTML = `<div class="gh-files-empty" style="color:#cf222e;">Could not read file: ${escapeHtml(err.message)}</div>`;
  }
}

function toggleTeamDir(dirPath) {
  if (teamFilesState.expandedDirs.has(dirPath)) teamFilesState.expandedDirs.delete(dirPath);
  else teamFilesState.expandedDirs.add(dirPath);
  renderTeamConfigFilesList();
}

function finishOnboardingAndContinue() {
  const hideAgain = Boolean(document.getElementById("onboarding-dont-show")?.checked);
  if (hideAgain) setOnboardingDismissed(true);
  updateTeamSettingsNav();
  navigate(teamHash(""));
}

async function renderTeamOnboardingPanel(payload) {
  const root = document.getElementById("team-onboarding-body");
  if (!root) return;
  root.innerHTML = `<p class="meta">Loading onboarding…</p>`;

  const { steps, allDone, doneCount } = await loadOnboardingProgress(payload);

  const stepHtml = steps
    .map((step, index) => {
      const checks = step.checks
        .map(
          (c) =>
            `<li class="${c.done ? "is-done" : ""}"><span class="badge ${c.done ? "running" : "pending"}">${c.done ? "done" : "todo"}</span> ${escapeHtml(c.label)}</li>`,
        )
        .join("");
      const links = step.links
        .map((l) => `<a class="ghost small" href="${escapeHtml(l.href)}">${escapeHtml(l.label)}</a>`)
        .join(" ");
      return `
        <article class="onboarding-step ${step.done ? "is-complete" : ""}">
          <header class="onboarding-step-head">
            <span class="badge ${step.done ? "running" : "pending"}">${step.done ? "done" : `step ${index + 1}`}</span>
            <h3>${escapeHtml(step.title)}</h3>
          </header>
          <p class="meta">${escapeHtml(step.summary)}</p>
          <ul class="stack onboarding-checks">${checks}</ul>
          <div class="row gap">${links}</div>
        </article>`;
    })
    .join("");

  root.innerHTML = `
    <p class="meta">${doneCount} of ${steps.length} steps complete</p>
    <div class="onboarding-steps">${stepHtml}</div>
    <div class="onboarding-actions">
      <label class="onboarding-dont-show">
        <input type="checkbox" id="onboarding-dont-show"${allDone ? " checked" : ""} />
        Don’t show onboarding again
      </label>
      <button type="button" class="primary" data-onboarding-continue>Continue to Home</button>
    </div>`;
}

async function showTeamSettings(page = "settings", options = {}) {
  const payload = await api("/api/team-settings");
  let requested = TEAM_ADMIN_ALIASES[page] || page || "settings";
  // After "don't show again", onboarding is removed from nav — send deep links to Home.
  if (requested === "onboarding" && isOnboardingDismissed()) {
    history.replaceState(null, "", teamHash(""));
    showHome();
    return;
  }
  const adminPage = TEAM_ADMIN_PAGES[requested] ? requested : "settings";
  renderTeamSettings(payload);
  if (adminPage === "onboarding") {
    await renderTeamOnboardingPanel(payload).catch((err) => toast(err.message, true));
  }
  if (adminPage === "files") {
    await loadTeamConfigFiles().catch((err) => toast(err.message, true));
  }
  if (adminPage === "marketplace") {
    await renderMarketplace().catch((err) => toast(err.message, true));
  }
  hideAllViews();
  teamSettingsView.classList.remove("hidden");
  const visible = new Set(TEAM_ADMIN_PAGES[adminPage].panels);
  for (const info of Object.values(TEAM_ADMIN_PAGES)) {
    for (const id of info.panels) {
      document.getElementById(id)?.classList.toggle("hidden", !visible.has(id));
    }
  }
  setChromeMode("team");
  updateTeamSettingsNav();
  setWorkspaceNavActive(TEAM_ADMIN_PAGES[adminPage].navId);
  const teamName = document.getElementById("team-name")?.textContent || "Team";
  document.title = `${TEAM_ADMIN_PAGES[adminPage].title} · ${teamName} · Team`;
  if (options?.scrollTo) {
    requestAnimationFrame(() => {
      document.querySelector(options.scrollTo)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }
}

let memberDetailLoadToken = 0;

async function showMember(id, section = "chat") {
  const sameMemberOpen =
    activeMemberId === id && !memberView.classList.contains("hidden");
  if (activeMemberId && activeMemberId !== id) {
    memberChatScope = "chat";
    memberChatViewMode = "home";
    memberSidebarSearch = "";
    memberSuggestionSetIdx = 0;
    memberChatsCache = [];
    memberChatMessagesCache = [];
    memberChatExpandedTool = null;
    memberChatLastError = null;
    memberChatLiveTools = [];
    activeChatId = null;
    const searchEl = document.getElementById("mw-sidebar-search");
    if (searchEl) searchEl.value = "";
    const noticeBar = document.getElementById("mw-notice-bar");
    if (noticeBar) noticeBar.classList.remove("hidden");
  } else if (!activeMemberId) {
    memberChatViewMode = "home";
  }
  activeMemberSection = section || "chat";
  const chatPage = document.getElementById("member-chat-page");
  if (chatPage) chatPage.dataset.chatMode = memberChatViewMode;
  if (sameMemberOpen) {
    setActiveMemberSection(activeMemberSection);
  }
  delete memberView.dataset.mode;
  const loadToken = ++memberDetailLoadToken;
  const prefetchedDetail =
    prefetchedMemberDetail &&
    prefetchedMemberDetail.teamId === activeTeamId &&
    prefetchedMemberDetail.memberId === id
      ? prefetchedMemberDetail.promise
      : null;
  prefetchedMemberDetail = null;
  const [detail, workflowList] = await Promise.all([
    prefetchedDetail || api(`/api/members/${encodeURIComponent(id)}?executions=0`),
    state.workflows?.length ? Promise.resolve({ workflows: state.workflows }) : api("/api/workflows"),
    state.members?.length ? Promise.resolve() : loadTeamMembers(),
  ]);
  if (loadToken !== memberDetailLoadToken) return;
  state.workflows = workflowList.workflows || [];
  renderMemberDetail(detail);
  hideAllViews();
  memberView.classList.remove("hidden");
  setChromeMode("team");
  setWorkspaceNavActive("hs-nav-members");
  document.title = `${detail.member.name} · Team`;
}


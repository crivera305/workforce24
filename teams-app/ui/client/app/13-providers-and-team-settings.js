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
      badge.textContent = "Key saved";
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
let teamAvailableHarnesses = ["cursor", "pi"];
/** Runtime disclosures stay open across the re-render a runtime toggle triggers. */
const openTeamProviderRuntimeIds = new Set();

function syncProviderRegistry(payload) {
  if (Array.isArray(payload?.all_providers) && payload.all_providers.length) {
    allTeamProviders = payload.all_providers;
  }
  if (Array.isArray(payload?.available_harnesses)) {
    teamAvailableHarnesses = payload.available_harnesses;
  }
}

function harnessDisplayLabel(harnessId) {
  const labels = {
    cursor: "Cursor Agent",
    pi: "Pi",
  };
  return labels[harnessId] || String(harnessId || "Pi");
}

function teamProviderRuntimeHtml(provider, settings = teamSettingsSnapshot) {
  const runtime = settings?.providers?.[provider.id] || {};
  const apiEnabled = runtime.api_enabled !== false;
  const harnessEnabled = runtime.harness_enabled !== false;
  const selected = runtime.harness || "default";
  const defaultHarness = provider.default_harness || "pi";
  const options =
    Array.isArray(provider.harness_options) && provider.harness_options.length
      ? provider.harness_options
      : ["default", "pi"];
  const optionHtml = options
    .map((opt) => {
      const label =
        opt === "default"
          ? `Default (${harnessDisplayLabel(defaultHarness)})`
          : harnessDisplayLabel(opt);
      return `<option value="${escapeHtml(opt)}"${selected === opt ? " selected" : ""}>${escapeHtml(label)}</option>`;
    })
    .join("");
  const effectiveHarness = selected === "default" ? defaultHarness : selected;
  const available = new Set(teamAvailableHarnesses);
  let note;
  if (!available.has(effectiveHarness)) {
    note = `${harnessDisplayLabel(effectiveHarness)} adapter is not installed yet — runs on Pi until available.`;
  } else if (provider.id === "cursor") {
    note = "Cursor chat runs through the native Cursor Agent harness.";
  } else if (harnessEnabled) {
    note = `Member chat runs on ${harnessDisplayLabel(effectiveHarness)} with workspace tools, sessions, and member apps.`;
  } else {
    note = "Harness is off — this provider cannot run member chat.";
  }
  const runtimeState = `${apiEnabled ? "API on" : "API off"} · ${
    harnessEnabled ? `${harnessDisplayLabel(effectiveHarness)} on` : "Harness off"
  }`;
  return `
    <details class="provider-advanced" data-team-provider-runtime="${escapeHtml(provider.id)}" ${openTeamProviderRuntimeIds.has(provider.id) ? "open" : ""}>
      <summary>
        <span class="provider-advanced-label">Advanced runtime</span>
        <span class="provider-advanced-state">${escapeHtml(runtimeState)}</span>
      </summary>
      <div class="provider-advanced-body">
        <div class="provider-runtime-row">
          <div class="provider-runtime-copy">
            <strong>API</strong>
            <p class="meta">Direct model completions for host tasks like workflow assist, memory reflection, and the Builder.</p>
          </div>
          <label class="skill-toggle" title="${apiEnabled ? "Turn API off" : "Turn API on"}">
            <input type="checkbox" data-toggle-team-provider-api="${escapeHtml(provider.id)}" ${apiEnabled ? "checked" : ""} aria-label="${escapeHtml(provider.label)} API" />
            <span class="skill-toggle-track" aria-hidden="true"></span>
          </label>
        </div>
        <div class="provider-runtime-row">
          <div class="provider-runtime-copy">
            <strong>Harness</strong>
            <p class="meta">Member chat agent runtime with tools, workspace confinement, and sessions.</p>
          </div>
          <label class="skill-toggle" title="${harnessEnabled ? "Turn Harness off" : "Turn Harness on"}">
            <input type="checkbox" data-toggle-team-provider-harness="${escapeHtml(provider.id)}" ${harnessEnabled ? "checked" : ""} aria-label="${escapeHtml(provider.label)} Harness" />
            <span class="skill-toggle-track" aria-hidden="true"></span>
          </label>
        </div>
        <label class="provider-field">Harness
          <select data-provider-harness="${escapeHtml(provider.id)}" ${harnessEnabled ? "" : "disabled"}>
            ${optionHtml}
          </select>
        </label>
        <p class="meta provider-advanced-note">${escapeHtml(note)}</p>
      </div>
    </details>`;
}

async function saveTeamProviderRuntime(providerId, patch) {
  const current = teamSettingsSnapshot?.providers?.[providerId] || {};
  const merged = { ...current, ...patch };
  const payload = await api("/api/team-settings", {
    method: "PATCH",
    body: JSON.stringify({ settings: { providers: { [providerId]: merged } } }),
  });
  syncProviderRegistry(payload);
  openTeamProviderSettingsIds.add(providerId);
  closedTeamProviderSettingsIds.delete(providerId);
  teamSecretsSnapshot = payload.secrets || teamSecretsSnapshot;
  renderTeamProviders(payload.team?.settings || teamSettingsSnapshot, teamSecretsSnapshot);
  toast(`${findProviderEntry(providerId)?.label || providerId} runtime settings updated`);
}

function teamProviderConfigWithRuntimeHtml(provider, secrets = teamSecretsSnapshot, settings = teamSettingsSnapshot) {
  return `${teamProviderConfigHtml(provider, secrets, settings)}${teamProviderRuntimeHtml(provider, settings)}`;
}

function providerEndpointDetailsHtml(providerId, base, defaultBase) {
  const normalized = String(base || "").trim().replace(/\/$/, "");
  const normalizedDefault = String(defaultBase || "").trim().replace(/\/$/, "");
  const isCustom = Boolean(normalized) && normalized !== normalizedDefault;
  return `
    <details class="provider-advanced provider-endpoint-details" ${isCustom ? "open" : ""}>
      <summary>
        <span class="provider-advanced-label">Custom endpoint</span>
        <span class="provider-advanced-state">${isCustom ? escapeHtml(normalized) : "Default"}</span>
      </summary>
      <div class="provider-advanced-body">
        <label class="provider-field">Base URL
          <input data-team-${escapeHtml(providerId)}-base type="text" value="${escapeHtml(base)}" placeholder="${escapeHtml(defaultBase)}" />
        </label>
      </div>
    </details>`;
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

function usableTeamProviders(secrets = teamSecretsSnapshot, settings = teamSettingsSnapshot) {
  return allTeamProviders.filter(
    (provider) => teamEnabledProviders.has(provider.id) && providerConfigured(provider.id, secrets, settings),
  );
}

function teamProviderConfigHtml(provider, secrets = teamSecretsSnapshot, settings = teamSettingsSnapshot) {
  if (provider.id === "cursor") {
    const configured = Boolean(secrets.CURSOR_API_KEY);
    return `
      <div class="team-app-config provider-config-inner" data-team-provider-config="cursor">
        <div class="provider-config-section">
          <div class="provider-config-head">
            <div>
              <h4>Connect Cursor</h4>
              <p class="meta">Sign in to create an API key, or paste one you already have.</p>
            </div>
            <span class="badge ${configured ? "running" : "pending"}" data-cursor-secret-status>
              ${configured ? "Key saved" : "No key"}
            </span>
          </div>
          <p class="meta provider-status-line" data-cursor-login-status>
            ${configured ? "Cursor API key is configured." : "Sign in with Cursor to mint and store an API key."}
          </p>
          <div class="provider-actions">
            <button type="button" class="primary" data-cursor-login>Log in with Cursor</button>
            <button type="button" class="ghost" data-cursor-import>Use signed-in account</button>
          </div>
          <p class="meta hidden" data-cursor-login-url-wrap>
            Browser should open. If not,
            <a data-cursor-login-url href="#" target="_blank" rel="noreferrer">open the Cursor login page</a>.
          </p>
        </div>
        <div class="provider-config-section provider-manual-key">
          <label class="provider-field">Or paste CURSOR_API_KEY
            <input data-team-cursor-key type="password" placeholder="${configured ? "•••••••• (configured)" : "sk-…"}" autocomplete="off" />
          </label>
          <div class="form-actions">
            <button type="button" class="ghost small" data-save-team-provider-config="cursor">Save key</button>
          </div>
        </div>
      </div>`;
  }
  if (provider.id === "openai") {
    const configured = Boolean(secrets.OPENAI_API_KEY);
    const defaultBase = "https://api.openai.com/v1";
    const base = settings.openai?.base_url || defaultBase;
    return `
      <div class="team-app-config provider-config-inner" data-team-provider-config="openai">
        <div class="provider-config-head">
          <div>
            <h4>OpenAI connection</h4>
            <p class="meta">Leave the key blank to keep the current one. Enter <span class="mono">-</span> to clear it.</p>
          </div>
          <span class="badge ${configured ? "running" : "pending"}">${configured ? "Key saved" : "No key"}</span>
        </div>
        <label class="provider-field">OPENAI_API_KEY
          <input data-team-openai-key type="password" placeholder="${configured ? "•••••••• (configured)" : "sk-…"}" autocomplete="off" />
        </label>
        ${providerEndpointDetailsHtml("openai", base, defaultBase)}
        <div class="form-actions provider-config-actions">
          <button type="button" class="primary" data-save-team-provider-config="openai">Save OpenAI</button>
        </div>
      </div>`;
  }
  if (provider.id === "anthropic") {
    const configured = Boolean(secrets.ANTHROPIC_API_KEY);
    const defaultBase = "https://api.anthropic.com";
    const base = settings.anthropic?.base_url || defaultBase;
    return `
      <div class="team-app-config provider-config-inner" data-team-provider-config="anthropic">
        <div class="provider-config-head">
          <div>
            <h4>Anthropic connection</h4>
            <p class="meta">Leave the key blank to keep the current one. Enter <span class="mono">-</span> to clear it.</p>
          </div>
          <span class="badge ${configured ? "running" : "pending"}">${configured ? "Key saved" : "No key"}</span>
        </div>
        <label class="provider-field">ANTHROPIC_API_KEY
          <input data-team-anthropic-key type="password" placeholder="${configured ? "•••••••• (configured)" : "sk-ant-…"}" autocomplete="off" />
        </label>
        ${providerEndpointDetailsHtml("anthropic", base, defaultBase)}
        <div class="form-actions provider-config-actions">
          <button type="button" class="primary" data-save-team-provider-config="anthropic">Save Anthropic</button>
        </div>
      </div>`;
  }
  if (provider.id === "deepseek") {
    const configured = Boolean(secrets.DEEPSEEK_API_KEY);
    const defaultBase = "https://api.deepseek.com/v1";
    const base = settings.deepseek?.base_url || defaultBase;
    return `
      <div class="team-app-config provider-config-inner" data-team-provider-config="deepseek">
        <div class="provider-config-head">
          <div>
            <h4>DeepSeek connection</h4>
            <p class="meta">Leave the key blank to keep the current one. Enter <span class="mono">-</span> to clear it.</p>
          </div>
          <span class="badge ${configured ? "running" : "pending"}">${configured ? "Key saved" : "No key"}</span>
        </div>
        <label class="provider-field">DEEPSEEK_API_KEY
          <input data-team-deepseek-key type="password" placeholder="${configured ? "•••••••• (configured)" : "sk-…"}" autocomplete="off" />
        </label>
        ${providerEndpointDetailsHtml("deepseek", base, defaultBase)}
        <p class="meta hidden provider-status-line" data-team-deepseek-test-status></p>
        <div class="form-actions provider-config-actions">
          <button type="button" class="ghost" data-test-team-deepseek>Validate key</button>
          <button type="button" class="primary" data-save-team-provider-config="deepseek">Save DeepSeek</button>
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
    const isRemoteEndpoint =
      /^https?:\/\//i.test(normalizedBase) &&
      !/^https?:\/\/(?:localhost|127\.0\.0\.1)(?=[:/]|$)/i.test(normalizedBase);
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
      `<option value="custom"${matchedPreset === "custom" ? " selected" : ""}>Remote / custom URL</option>`,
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
      `<option value="splash-custom"${matchedSplash === "splash-custom" ? " selected" : ""}>Remote / custom URL</option>`,
    ].join("");
    return `
      <div class="team-app-config provider-config-inner" data-team-provider-config="local">
        <div class="provider-config-head">
          <div>
            <h4>Local / remote model servers</h4>
            <p class="meta">Two OpenAI-compatible servers reachable from this deployment (localhost, LAN/VPN IP, or public HTTPS tunnel). Members pick a model by name; routing follows the model id.</p>
            ${isRemoteEndpoint ? `<p class="meta">Remote endpoint configured: requests connect directly to <span class="mono">${escapeHtml(normalizedBase)}</span>.</p>` : ""}
          </div>
          <span class="badge running">${isRemoteEndpoint ? "Remote" : "Ready"}</span>
        </div>
        <div class="provider-local-grid">
          <section class="provider-server-block">
            <div class="provider-server-head">
              <h4>Primary</h4>
              <p class="meta">GGUF / MLX models in LM Studio, Ollama, or vLLM — local or remote.</p>
            </div>
            <label class="provider-field">Platform
              <select data-team-local-platform>
                ${presetOptions}
              </select>
            </label>
            <label class="provider-field">Base URL
              <input data-team-local-base type="text" value="${escapeHtml(base)}" placeholder="http://192.168.1.50:1234/v1 or https://your-tunnel.example/v1" />
            </label>
            <label class="provider-field">Default model <span class="meta">optional</span>
              <input data-team-local-default-model type="text" value="${escapeHtml(defaultModel)}" placeholder="e.g. qwen3.5-2b" />
            </label>
            <p class="meta hidden provider-status-line" data-team-local-test-status></p>
            <div class="form-actions">
              <button type="button" class="ghost small" data-test-team-local data-local-backend="lmstudio">Test primary</button>
            </div>
          </section>
          <section class="provider-server-block">
            <div class="provider-server-head">
              <h4>Splash <span class="badge pending">Optional</span></h4>
              <p class="meta">Inco <span class="mono">Qwen3.6-35B-A3B-Splash</span> via LM Studio Bionic or <span class="mono">splash serve</span>.</p>
            </div>
            <label class="provider-field">Platform
              <select data-team-local-splash-platform>
                ${splashPresetOptions}
              </select>
            </label>
            <label class="provider-field">Base URL
              <input data-team-local-splash-base type="text" value="${escapeHtml(splashBase)}" placeholder="http://127.0.0.1:8000/v1 or https://your-tunnel.example/v1" />
            </label>
            <label class="provider-field">Default model <span class="meta">optional</span>
              <input data-team-local-splash-default-model type="text" value="${escapeHtml(splashDefaultModel)}" placeholder="incoai/Qwen3.6-35B-A3B-Splash" />
            </label>
            <p class="meta hidden provider-status-line" data-team-local-splash-test-status></p>
            <div class="form-actions">
              <button type="button" class="ghost small" data-test-team-local data-local-backend="splash">Test Splash</button>
            </div>
          </section>
        </div>
        <div class="provider-config-section">
          <label class="provider-field">LOCAL_API_KEY <span class="meta">optional, both servers</span>
            <input data-team-local-key type="password" placeholder="${keyConfigured ? "•••••••• (configured)" : "Optional bearer token"}" autocomplete="off" />
          </label>
          <p class="meta provider-field-hint">Leave the key blank to keep the current value; enter <span class="mono">-</span> to clear it.</p>
        </div>
        <div class="form-actions provider-config-actions">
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
  const fallbackDefault = on.find((provider) =>
    providerConfigured(provider.id, teamSecretsSnapshot),
  )?.id;
  const defaultId = settings.default_provider || fallbackDefault || "";
  box.innerHTML = [...on, ...off]
    .map((provider) => {
      const enabled = teamEnabledProviders.has(provider.id);
      const configured = providerConfigured(provider.id, teamSecretsSnapshot);
      // Providers that still need credentials open their config panel by default
      // so the API key input is immediately visible.
      const settingsOpen =
        enabled &&
        (openTeamProviderSettingsIds.has(provider.id) ||
          (!configured && !closedTeamProviderSettingsIds.has(provider.id)));
      const isDefault = enabled && configured && provider.id === defaultId;
      const statusClass = !enabled ? "is-off" : configured ? "is-ready" : "is-setup";
      const statusLabel = !enabled ? "Off" : configured ? "Ready" : "Needs setup";
      const settingsLabel = settingsOpen ? "Done" : "Configure";
      const settingsBtn = enabled
        ? `<button
            type="button"
            class="provider-config-btn ${settingsOpen ? "is-active" : ""}"
            data-open-team-provider-settings="${escapeHtml(provider.id)}"
            aria-label="${settingsOpen ? "Close" : "Configure"} ${escapeHtml(provider.label)} settings"
            aria-expanded="${settingsOpen ? "true" : "false"}"
          ><span class="provider-config-label">${settingsLabel}</span><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path fill="currentColor" d="M2.47 4.47a.75.75 0 0 1 1.06 0L6 6.94l2.47-2.47a.75.75 0 1 1 1.06 1.06l-3 3a.75.75 0 0 1-1.06 0l-3-3a.75.75 0 0 1 0-1.06Z"/></svg></button>`
        : "";
      return `
      <article class="provider-card ${enabled ? "is-on" : ""} ${settingsOpen ? "is-config-open" : ""}" data-team-provider-id="${escapeHtml(provider.id)}">
        <div class="provider-card-head">
          <div class="provider-copy">
            <div class="provider-title-row">
              <strong class="provider-name">${escapeHtml(provider.label)}</strong>
              <span class="provider-status ${statusClass}"><span class="provider-status-dot" aria-hidden="true"></span>${statusLabel}</span>
              ${isDefault ? `<span class="provider-default-pill">Default</span>` : ""}
            </div>
            <p class="provider-blurb">${escapeHtml(provider.blurb)}</p>
          </div>
          <div class="provider-card-actions">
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
            ? `<div class="app-settings-panel provider-config ${settingsOpen ? "is-open" : ""}" data-team-provider-settings="${escapeHtml(provider.id)}" ${
                settingsOpen ? "" : "hidden"
              }>${teamProviderConfigWithRuntimeHtml(provider, teamSecretsSnapshot, teamSettingsSnapshot)}</div>`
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
  renderTeamProviderPriority(settings, secrets);
}

function teamProviderPriorityOrder(settings = teamSettingsSnapshot) {
  const enabled = Array.isArray(settings?.enabled_providers)
    ? settings.enabled_providers
    : [...teamEnabledProviders];
  const raw = Array.isArray(settings?.provider_priority) ? settings.provider_priority : [];
  const order = [];
  for (const id of [...raw, ...enabled]) {
    if (enabled.includes(id) && !order.includes(id)) order.push(id);
  }
  return order;
}

function renderTeamProviderPriority(settings = teamSettingsSnapshot, secrets = teamSecretsSnapshot) {
  const box = document.getElementById("team-provider-priority-list");
  if (!box) return;
  const order = teamProviderPriorityOrder(settings);
  if (!order.length) {
    box.innerHTML = `<p class="empty">Enable at least one AI provider to set a fallback priority.</p>`;
    return;
  }
  box.innerHTML = order
    .map((id, index) => {
      const provider = findProviderEntry(id) || { id, label: id };
      const label = provider.label || id;
      return `<article class="team-provider-priority-row" data-priority-provider="${escapeHtml(id)}">
        <div class="team-provider-priority-main">
          <span class="priority-rank">${index + 1}</span>
          <div class="item-title">
            <strong>${escapeHtml(label)}</strong>
          </div>
        </div>
        <div class="row-actions">
          <button type="button" class="ghost" data-move-team-provider="${escapeHtml(id)}" data-move-direction="up" ${
            index === 0 ? "disabled" : ""
          } aria-label="Move ${escapeHtml(label)} up">↑</button>
          <button type="button" class="ghost" data-move-team-provider="${escapeHtml(id)}" data-move-direction="down" ${
            index === order.length - 1 ? "disabled" : ""
          } aria-label="Move ${escapeHtml(label)} down">↓</button>
        </div>
      </article>`;
    })
    .join("");
}

async function moveTeamProviderPriority(providerId, direction) {
  const order = teamProviderPriorityOrder(teamSettingsSnapshot);
  const index = order.indexOf(providerId);
  if (index < 0) return;
  const target = direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= order.length) return;
  const next = [...order];
  [next[index], next[target]] = [next[target], next[index]];
  const payload = await api("/api/team-settings", {
    method: "PATCH",
    body: JSON.stringify({ settings: { provider_priority: next } }),
  });
  teamSecretsSnapshot = payload.secrets || teamSecretsSnapshot;
  teamSettingsSnapshot = payload.team?.settings || teamSettingsSnapshot;
  teamEnabledProviders = new Set(payload.team?.settings?.enabled_providers || [...teamEnabledProviders]);
  renderTeamProviderPriority(payload.team?.settings || teamSettingsSnapshot, teamSecretsSnapshot);
  toast("Updated provider fallback priority");
}

const TEAM_SETTINGS_TABS = ["profile", "ai", "apps"];
const TEAM_AI_SUBTABS = ["providers", "priority"];

function updateTeamSettingsTabUi(adminPage = "settings") {
  const isSettings = adminPage === "settings";
  document.getElementById("team-settings-tabs")?.classList.toggle("hidden", !isSettings);
  document
    .getElementById("team-ai-subtabs")
    ?.classList.toggle("hidden", !isSettings || activeTeamSettingsTab !== "ai");
  document.querySelectorAll("[data-team-settings-tab]").forEach((btn) => {
    const active = btn.dataset.teamSettingsTab === activeTeamSettingsTab;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  document.querySelectorAll("[data-team-ai-subtab]").forEach((btn) => {
    const active = btn.dataset.teamAiSubtab === activeTeamAiSubtab;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  if (!isSettings) return;
  const showProfile = activeTeamSettingsTab === "profile";
  const showProviders = activeTeamSettingsTab === "ai" && activeTeamAiSubtab === "providers";
  const showPriority = activeTeamSettingsTab === "ai" && activeTeamAiSubtab === "priority";
  const showApps = activeTeamSettingsTab === "apps";
  document.getElementById("team-profile-panel")?.classList.toggle("hidden", !showProfile);
  document.getElementById("team-providers-panel")?.classList.toggle("hidden", !showProviders);
  document.getElementById("team-priority-panel")?.classList.toggle("hidden", !showPriority);
  document.getElementById("team-apps-panel")?.classList.toggle("hidden", !showApps);
}

function setTeamSettingsTab(tab, options = {}) {
  if (TEAM_SETTINGS_TABS.includes(tab)) activeTeamSettingsTab = tab;
  if (options.aiSubtab && TEAM_AI_SUBTABS.includes(options.aiSubtab)) {
    activeTeamAiSubtab = options.aiSubtab;
  }
  updateTeamSettingsTabUi("settings");
}

async function setTeamProviderEnabled(providerId, enabled) {
  const next = new Set(teamEnabledProviders);
  if (enabled) next.add(providerId);
  else {
    next.delete(providerId);
    openTeamProviderSettingsIds.delete(providerId);
    closedTeamProviderSettingsIds.delete(providerId);
    openTeamProviderRuntimeIds.delete(providerId);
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
  if (enabled) {
    openTeamProviderSettingsIds.add(providerId);
    closedTeamProviderSettingsIds.delete(providerId);
  }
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
  const saveBtn = document.getElementById("team-default-provider-save");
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
    saveBtn?.classList.add("hidden");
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
  saveBtn?.classList.remove("hidden");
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


function renderTeamUsers(users = []) {
  const list = document.getElementById("team-users-list");
  const countEl = document.getElementById("team-users-count");
  if (countEl) {
    countEl.textContent = users.length ? `${users.length} ${users.length === 1 ? "user" : "users"}` : "";
  }
  if (!list) return;
  if (!users.length) {
    list.innerHTML = `<p class="empty settings-empty">No users added yet. Add the first person above.</p>`;
    return;
  }
  list.innerHTML = users
    .map(
      (u) => `<div class="item team-user-row" data-team-user="${escapeHtml(u.id)}">
        <div class="team-user-copy">
          <strong>${escapeHtml(u.name || u.username || u.email)}${u.disabled ? " (disabled)" : ""}</strong>
          <span class="meta">${escapeHtml(u.username)}${u.email ? ` · ${escapeHtml(u.email)}` : ""}${u.mfa_enabled ? " · MFA enabled" : ""}</span>
        </div>
        <div class="row-actions">
          <select data-team-user-role="${escapeHtml(u.id)}" aria-label="Role for ${escapeHtml(u.name || u.username || u.email)}">
            <option value="member" ${u.role === "member" ? "selected" : ""}>Workspace Member</option>
            <option value="team_admin" ${u.role === "team_admin" ? "selected" : ""}>Admin</option>
          </select>
          <button type="button" class="ghost small" data-toggle-team-user-disabled="${escapeHtml(u.id)}" data-team-user-disabled="${u.disabled ? "true" : "false"}">${u.disabled ? "Enable" : "Disable"}</button>
          <button type="button" class="ghost small danger" data-remove-team-user="${escapeHtml(u.id)}">Remove</button>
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
  onboarding: { panels: ["team-lander-panel", "team-onboarding-panel", "team-lander-more-panel"], title: "Onboarding", navId: "hs-nav-onboarding" },
  settings: {
    panels: ["team-profile-panel", "team-providers-panel", "team-priority-panel", "team-apps-panel"],
    title: "Settings",
    navId: "hs-nav-settings",
  },
  files: { panels: ["team-files-panel", "team-export-panel"], title: "File system", navId: "hs-nav-files" },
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
  const dashOnboarding = document.getElementById("dash-open-onboarding");
  if (dashOnboarding) {
    dashOnboarding.classList.toggle("hidden", hideOnboarding);
    dashOnboarding.setAttribute("aria-hidden", hideOnboarding ? "true" : "false");
    if (hideOnboarding) dashOnboarding.setAttribute("tabindex", "-1");
    else dashOnboarding.removeAttribute("tabindex");
  }
}

function onboardingDismissKey(teamId = activeTeamId) {
  return teamId ? `teams.onboarding.dismissed.${teamId}` : "";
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

const onboardingTotals = { setupDone: 0, setupTotal: 3, tryDone: 0, tryTotal: 4 };

function updateOnboardingTotalProgress() {
  const label = document.getElementById("onboarding-total-label");
  const fill = document.getElementById("onboarding-total-fill");
  const bar = document.getElementById("onboarding-total-bar");
  if (!label || !fill || !bar) return;
  const done = onboardingTotals.setupDone + onboardingTotals.tryDone;
  const total = onboardingTotals.setupTotal + onboardingTotals.tryTotal;
  label.textContent = `${done} of ${total} steps done`;
  const pct = total ? Math.round((done / total) * 100) : 0;
  fill.style.width = `${pct}%`;
  bar.setAttribute("aria-valuemax", String(total));
  bar.setAttribute("aria-valuenow", String(done));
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
  const trainDone = members.some(
    (m) => (m.skills || []).length > 0 || Boolean((m.description || "").trim()),
  );
  const workflowAssigned = workflows.some((w) => (w.assigned_members || w.members || []).length > 0);
  const goLiveDone = executions.length > 0 || workflowAssigned;

  const steps = [
    {
      title: "Connect",
      summary: "Choose the AI and apps your team can use.",
      done: connectDone,
      links: [{ href: teamHash("/settings"), label: "Open settings" }],
      checks: [
        { done: providers.length > 0, label: "Turn on an AI provider" },
        { done: connectDone, label: "Make sure it’s connected" },
        { done: apps.length > 0, label: "Turn on the apps your team uses (optional)" },
      ],
    },
    {
      title: "Train",
      summary: "Add your first teammate and tell them what to do.",
      done: membersExist && trainDone,
      links: [{ href: teamHash("/members"), label: "Open members" }],
      checks: [
        { done: membersExist, label: "Create a teammate" },
        { done: trainDone, label: "Add a short description or connect an app" },
      ],
    },
    {
      title: "Go live",
      summary: "Put a workflow to work and run it once.",
      done: goLiveDone,
      links: [{ href: teamHash("/workflows"), label: "Open workflows" }],
      checks: [
        { done: workflowAssigned, label: "Assign a workflow to a teammate" },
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

function finishOnboardingAndContinue() {
  const hideAgain = Boolean(document.getElementById("onboarding-dont-show")?.checked);
  if (hideAgain) setOnboardingDismissed(true);
  updateTeamSettingsNav();
  navigate(teamHash("/home"));
  if (hideAgain) toast("Onboarding hidden — open it again from the sidebar anytime");
}

async function renderTeamOnboardingPanel(payload) {
  const root = document.getElementById("team-onboarding-body");
  if (!root) return;
  root.innerHTML = `<p class="meta">Loading onboarding…</p>`;

  const { steps, doneCount } = await loadOnboardingProgress(payload);

  const stepHtml = steps
    .map((step, index) => {
      const checks = step.checks
        .map(
          (c) =>
            `<li class="${c.done ? "is-done" : ""}"><span class="onboarding-check-mark" aria-hidden="true">${c.done ? "✓" : ""}</span><span>${escapeHtml(c.label)}</span></li>`,
        )
        .join("");
      const links = step.links
        .map((l) => `<a class="onboarding-step-link" href="${escapeHtml(l.href)}">${escapeHtml(l.label)}</a>`)
        .join(" ");
      return `
        <article class="onboarding-step ${step.done ? "is-complete" : ""}">
          <header class="onboarding-step-head">
            <span class="onboarding-step-num" aria-hidden="true">${index + 1}</span>
            <h3>${escapeHtml(step.title)}${step.done ? `<span class="step-done-mark" aria-label="Done">✓</span>` : ""}</h3>
          </header>
          <p class="meta onboarding-step-summary">${escapeHtml(step.summary)}</p>
          <ul class="onboarding-checks">${checks}</ul>
          <div class="onboarding-step-actions">${links}</div>
        </article>`;
    })
    .join("");

  root.innerHTML = `<div class="onboarding-steps">${stepHtml}</div>`;
  onboardingTotals.setupDone = doneCount;
  onboardingTotals.setupTotal = steps.length;
  updateOnboardingTotalProgress();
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

async function showTeamSettings(page = "settings", options = {}) {
  const payload = await api("/api/team-settings");
  const rawPage = String(page || "settings");
  let requested = TEAM_ADMIN_ALIASES[rawPage] || rawPage || "settings";
  const adminPage = TEAM_ADMIN_PAGES[requested] ? requested : "settings";
  if (adminPage === "settings") {
    if (rawPage === "providers" || rawPage === "ai") {
      activeTeamSettingsTab = "ai";
      activeTeamAiSubtab = "providers";
    } else if (rawPage === "profile") {
      activeTeamSettingsTab = "profile";
    } else if (rawPage === "apps") {
      activeTeamSettingsTab = "apps";
    }
    const scrollTo = String(options?.scrollTo || "");
    if (scrollTo.includes("team-providers-panel")) {
      activeTeamSettingsTab = "ai";
      activeTeamAiSubtab = "providers";
    } else if (scrollTo.includes("team-priority-panel")) {
      activeTeamSettingsTab = "ai";
      activeTeamAiSubtab = "priority";
    } else if (scrollTo.includes("team-apps-panel")) {
      activeTeamSettingsTab = "apps";
    } else if (scrollTo.includes("team-profile-panel")) {
      activeTeamSettingsTab = "profile";
    }
  }
  renderTeamSettings(payload);
  if (adminPage === "onboarding") {
    await renderTeamOnboardingPanel(payload).catch((err) => toast(err.message, true));
    if (typeof renderHappyPathHome === "function") renderHappyPathHome();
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
  updateTeamSettingsTabUi(adminPage);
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

async function showMember(id, section = "chat", chatId = null, appId = "") {
  if (typeof closeMemberSidebarDrawer === "function") closeMemberSidebarDrawer();
  if (
    typeof memberChatPopout !== "undefined" &&
    memberChatPopout.open &&
    memberChatPopout.memberId &&
    memberChatPopout.memberId !== id
  ) {
    closeMemberChatPopout({ restoreDom: true });
  }
  const sameMemberOpen =
    activeMemberId === id && !memberView.classList.contains("hidden");
  if (activeMemberId && activeMemberId !== id) {
    memberDetailCache = null;
    memberChatScope = "chat";
    memberChatViewMode = "home";
    memberSidebarSearch = "";
    if (typeof clearAllChatPendingAttachments === "function") clearAllChatPendingAttachments();
    resetMemberPromptPicker();
    memberChatsCache = [];
    memberChatMessagesCache = [];
    memberChatExpandedTool = null;
    memberChatLastError = null;
    memberChatLiveTools = [];
    activeChatId = null;
    const searchEl = document.getElementById("mw-sidebar-search");
    if (searchEl) searchEl.value = "";
  } else if (!activeMemberId) {
    memberChatViewMode = "home";
  }
  const rawSection = String(section || "chat");
  const settingsTabMatch = rawSection.match(/^settings\/(ai|memory|voice|apps)$/);
  activeMemberSection = rawSection.startsWith("settings") ? "settings" : rawSection || "chat";
  if (activeMemberSection === "apps") {
    const targetAppId = String(appId || "");
    if (memberAppsToolsState.expandedAppId !== targetAppId) {
      memberAppsToolsState.selectedToolId = "";
    }
    memberAppsToolsState.expandedAppId = targetAppId;
  }
  if (activeMemberSection === "instructions") {
    activeMemberSettingsTab = "instructions";
  } else if (activeMemberSection === "settings") {
    activeMemberSettingsTab = settingsTabMatch ? settingsTabMatch[1] : "general";
  } else {
    activeMemberSettingsTab = "general";
  }
  if (activeMemberSection === "chat") {
    if (chatId) {
      activeChatId = chatId;
      memberChatViewMode = "thread";
      if (typeof syncChatPopoutThread === "function") syncChatPopoutThread(id, chatId);
    } else {
      activeChatId = null;
      memberChatViewMode = "home";
    }
  }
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
  if (typeof happyPathRunPendingPrompt === "function") happyPathRunPendingPrompt(id);
  if (typeof membersQuickViewRunPendingPrompt === "function") membersQuickViewRunPendingPrompt(id);
  if (typeof applyPromptScheduleLinkFromLocation === "function") {
    applyPromptScheduleLinkFromLocation(id);
  }
}


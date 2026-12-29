// 13a-team-provider-settings.js — Cursor login polling, team provider runtime/config/priority, and provider enable/default sync.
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
let teamAvailableHarnesses = ["cursor", "pi", "opencode"];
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
    opencode: "OpenCode",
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
  } else if (provider.id === "opencode") {
    note = "OpenCode chat runs through the native OpenCode harness.";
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
  if (provider.id === "opencode") {
    const configured = Boolean(secrets.OPENCODE_API_KEY);
    const defaultBase = "https://opencode.ai/inference/openai/v1";
    const base = settings.opencode?.base_url || defaultBase;
    return `
      <div class="team-app-config provider-config-inner" data-team-provider-config="opencode">
        <div class="provider-config-head">
          <div>
            <h4>OpenCode connection</h4>
            <p class="meta">Uses the bundled opencode-ai CLI and its free gateway models. OPENCODE_API_KEY is optional for paid models; leave blank to keep the current one or enter <span class="mono">-</span> to clear it.</p>
          </div>
          <span class="badge ${configured ? "running" : "pending"}">${configured ? "Key saved" : "Optional key"}</span>
        </div>
        <label class="provider-field">OPENCODE_API_KEY <span class="meta">optional</span>
          <input data-team-opencode-key type="password" placeholder="${configured ? "•••••••• (configured)" : "Optional API key"}" autocomplete="off" />
        </label>
        ${providerEndpointDetailsHtml("opencode", base, defaultBase)}
        <p class="meta hidden provider-status-line" data-team-opencode-test-status></p>
        <div class="form-actions provider-config-actions">
          <button type="button" class="ghost" data-test-team-opencode>Validate endpoint</button>
          <button type="button" class="primary" data-save-team-provider-config="opencode">Save OpenCode</button>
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




// Auto-discovered Integration Plugin Registry
// Loads self-contained integration modules from /api/integrations/manifest
// so adding a new integration never requires editing app.js, index.html, or styles.css.

const loadedStyles = new Set();
const pluginsById = new Map();
const memberDataByAppId = new Map();
let hostCtx = null;
let activeWorkspaceMount = null;
let activeWorkspaceAppId = null;
let statusWidgetInstances = [];
let memberBindAbort = null;
let webhookBindAbort = null;

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function injectStylesheet(href) {
  if (!href || loadedStyles.has(href)) return;
  loadedStyles.add(href);
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  document.head.appendChild(link);
}

export async function initIntegrationRegistry(ctx) {
  hostCtx = ctx;
  try {
    const resp = await fetch("/api/integrations/manifest", { cache: "no-store" });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const res = await resp.json();
    const list = Array.isArray(res?.integrations) ? res.integrations : [];
    for (const item of list) {
      if (item.styles) injectStylesheet(item.styles);
    }
    const loaded = await Promise.allSettled(
      list.map(async (item) => {
        const mod = await import(item.module);
        const plugin = mod?.default;
        if (!plugin || typeof plugin !== "object") return null;
        const id = String(plugin.id || item.id || "").trim();
        if (!id) return null;
        return { ...plugin, id };
      }),
    );
    pluginsById.clear();
    for (const outcome of loaded) {
      if (outcome.status === "fulfilled" && outcome.value) {
        pluginsById.set(outcome.value.id, outcome.value);
      } else if (outcome.status === "rejected") {
        console.error("[integrations] Failed to load plugin:", outcome.reason);
      }
    }
  } catch (err) {
    console.error("[integrations] Failed to load manifest:", err);
  }
  return listIntegrations();
}

export function getIntegration(id) {
  return pluginsById.get(id) || null;
}

export function listIntegrations() {
  return [...pluginsById.values()];
}

export function listWorkspaceApps() {
  return listIntegrations()
    .filter((p) => p.workspaceApp)
    .map((p) => ({
      id: p.id,
      name: p.workspaceApp.name || p.id,
      badge: p.workspaceApp.badge || "",
      tagline: p.workspaceApp.tagline || "",
      iconSvg: p.workspaceApp.iconSvg || "",
      plugin: p,
    }));
}

export function stepIconOverride(stepType) {
  for (const p of pluginsById.values()) {
    if (p.stepIcons && Object.prototype.hasOwnProperty.call(p.stepIcons, stepType)) {
      return p.stepIcons[stepType];
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Team Settings → Apps (teamSettings)
// ---------------------------------------------------------------------------

export function teamAppNeedsCredentials(appId) {
  const cfg = getIntegration(appId)?.teamSettings;
  if (!cfg) return false;
  if (typeof cfg.needsCredentials === "boolean") return cfg.needsCredentials;
  return Array.isArray(cfg.fields) && cfg.fields.length > 0;
}

export function teamAppConfigured(appId, secrets = {}) {
  const cfg = getIntegration(appId)?.teamSettings;
  if (!cfg) return true;
  if (typeof cfg.isConfigured === "function") return Boolean(cfg.isConfigured(secrets, hostCtx));
  if (Array.isArray(cfg.fields) && cfg.fields.length > 0) {
    return cfg.fields
      .filter((f) => f.required !== false)
      .every((f) => Boolean(secrets[f.configuredKey || f.key]));
  }
  return true;
}

export function teamAppHealthClass(appId, on, configured) {
  const cfg = getIntegration(appId)?.teamSettings;
  if (typeof cfg?.healthClass === "function") {
    return cfg.healthClass(on, configured, hostCtx) || "";
  }
  if (!on) return "";
  if (teamAppNeedsCredentials(appId) && !configured) return "is-health-attention";
  return "";
}

export function teamAppAttentionBadge(appId, on, configured) {
  const cfg = getIntegration(appId)?.teamSettings;
  if (typeof cfg?.attentionBadge === "function") {
    return cfg.attentionBadge(on, configured, hostCtx);
  }
  return null;
}

function renderFieldControl(field, values, dataAttr) {
  const key = field.key;
  const label = field.label || key;
  const type = field.type || "text";
  if (type === "select") {
    const rawCurrent = field.valueKey ? values[field.valueKey] : values[key];
    const current = String(rawCurrent || field.defaultValue || "");
    const opts = (field.options || [])
      .map(
        (opt) =>
          `<option value="${esc(opt.value)}" ${current === opt.value ? "selected" : ""}>${esc(opt.label)}</option>`,
      )
      .join("");
    return `<label>${esc(label)}<select ${dataAttr}="${esc(key)}">${opts}</select></label>`;
  }
  const isPassword = type === "password";
  const configured = Boolean(field.configuredKey ? values[field.configuredKey] : values[key]);
  const placeholder = isPassword && configured
    ? field.configuredPlaceholder || "•••••••• (configured)"
    : field.placeholder || "";
  const rawValue = isPassword
    ? ""
    : String(
        field.valueKey
          ? (values[field.valueKey] ?? field.defaultValue ?? "")
          : (values[key] ?? field.defaultValue ?? ""),
      );
  const auto = field.autocomplete || (isPassword ? "off" : "off");
  return `<label>${esc(label)}
    <input ${dataAttr}="${esc(key)}" type="${esc(type)}"${isPassword ? "" : ` value="${esc(rawValue)}"`} placeholder="${esc(placeholder)}" autocomplete="${esc(auto)}" />
  </label>`;
}

function collectFieldValues(panelEl, fields, dataAttr) {
  const values = {};
  for (const field of fields) {
    const el = panelEl?.querySelector(`[${dataAttr}="${CSS.escape(field.key)}"]`);
    const raw = String(el?.value ?? "");
    values[field.key] = field.trim === false ? raw : raw.trim();
  }
  return values;
}

export function renderTeamAppConfigHtml(app, secrets = {}) {
  const cfg = getIntegration(app.id)?.teamSettings;
  const displayName = hostCtx?.skillDisplayName ? hostCtx.skillDisplayName(app) : app.name || app.id;
  if (!cfg) {
    return `
      <div class="team-app-config" data-team-app-config="${esc(app.id)}">
        <p class="meta">No team credentials are required for ${esc(displayName)} yet.</p>
      </div>`;
  }
  if (typeof cfg.render === "function") {
    return cfg.render(app, secrets, hostCtx);
  }
  if (cfg.noticeHtml) {
    return `<div class="team-app-config" data-team-app-config="${esc(app.id)}">${cfg.noticeHtml}</div>`;
  }
  const configured = teamAppConfigured(app.id, secrets);
  const status = typeof cfg.statusText === "function" ? cfg.statusText(secrets, hostCtx) : "";
  const headerHtml = typeof cfg.headerHtml === "function" ? cfg.headerHtml(hostCtx) : "";
  const fieldsHtml = (cfg.fields || [])
    .map((f) => renderFieldControl(f, secrets, "data-team-field"))
    .join("");
  const hasSave = Array.isArray(cfg.fields) && cfg.fields.length > 0;
  const saveBtn = hasSave
    ? `<button type="button" class="primary" data-save-team-app-config="${esc(app.id)}">${esc(cfg.saveLabel || `Save ${displayName}`)}</button>`
    : "";
  const validateBtn = cfg.validateEndpoint && hasSave
    ? `<button type="button" class="ghost" data-team-app-validate="${esc(app.id)}">${esc(cfg.validateLabel || "Validate")}</button>`
    : "";
  const docsLink = cfg.docsLink
    ? `<a class="ghost" href="${esc(cfg.docsLink.href)}" target="_blank" rel="noreferrer">${esc(cfg.docsLink.label)}</a>`
    : "";
  const actionsHtml =
    validateBtn || docsLink || saveBtn
      ? `<div class="form-actions">
        ${validateBtn}
        ${docsLink}
        ${saveBtn}
      </div>`
      : "";

  return `
    <div class="team-app-config" data-team-app-config="${esc(app.id)}">
      ${headerHtml}
      <div class="team-app-config-title">
        <strong>${esc(cfg.title || `${displayName} credentials`)}</strong>
        <span class="provider-status ${configured ? "is-ready" : "is-setup"}" data-team-app-secret-status>
          <span class="provider-status-dot" aria-hidden="true"></span>${configured ? "Configured" : "Missing"}
        </span>
      </div>
      ${cfg.introHtml || ""}
      ${fieldsHtml}
      <p class="meta" data-team-app-status aria-live="polite">${esc(status)}</p>
      ${actionsHtml}
    </div>`;
}

export function afterRenderTeamApps(containerEl) {
  for (const p of pluginsById.values()) {
    if (typeof p.teamSettings?.afterRender === "function") {
      p.teamSettings.afterRender(containerEl, hostCtx);
    }
  }
}

export async function handleTeamAppConfigClick(event, { onSaved }) {
  const validateBtn = event.target.closest?.("[data-team-app-validate]");
  if (validateBtn) {
    const appId = validateBtn.dataset.teamAppValidate;
    const cfg = getIntegration(appId)?.teamSettings;
    if (!cfg?.validateEndpoint) return false;
    const panel = validateBtn.closest("[data-team-app-config]");
    const statusEl = panel?.querySelector("[data-team-app-status]");
    const values = collectFieldValues(panel, cfg.fields || [], "data-team-field");
    const payload = typeof cfg.buildValidatePayload === "function"
      ? cfg.buildValidatePayload(values)
      : values;

    validateBtn.disabled = true;
    if (statusEl) statusEl.textContent = cfg.validatingMessage || "Validating…";
    try {
      const result = await hostCtx.api(cfg.validateEndpoint, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      const msg = typeof cfg.formatValidation === "function"
        ? cfg.formatValidation(result, values, panel)
        : `Valid${result?.source ? ` (${result.source})` : ""}`;
      if (statusEl) statusEl.textContent = msg;
      hostCtx.toast(
        typeof cfg.formatValidationToast === "function"
          ? cfg.formatValidationToast(result, msg)
          : msg,
      );
    } catch (err) {
      if (statusEl) statusEl.textContent = err.message || "Validation failed";
      hostCtx.toast(err.message || "Validation failed", true);
    } finally {
      validateBtn.disabled = false;
    }
    return true;
  }

  const saveBtn = event.target.closest?.("[data-save-team-app-config]");
  if (saveBtn) {
    const appId = saveBtn.dataset.saveTeamAppConfig;
    const cfg = getIntegration(appId)?.teamSettings;
    if (!cfg?.fields?.length) return false;
    const panel = saveBtn.closest("[data-team-app-config]");
    const values = collectFieldValues(panel, cfg.fields, "data-team-field");
    const body = typeof cfg.buildSavePayload === "function"
      ? cfg.buildSavePayload(values)
      : values;

    saveBtn.disabled = true;
    try {
      const secrets = await hostCtx.api("/api/team-settings/secrets", {
        method: "PUT",
        body: JSON.stringify(body),
      });
      await onSaved(appId, secrets, cfg.toastSaved || "App credentials saved");
      if (typeof cfg.onSaved === "function") {
        await cfg.onSaved(hostCtx);
      }
    } catch (err) {
      hostCtx.toast(err.message, true);
    } finally {
      saveBtn.disabled = false;
    }
    return true;
  }

  return false;
}

// ---------------------------------------------------------------------------
// Member Settings → Apps (memberSettings)
// ---------------------------------------------------------------------------

export async function loadMemberIntegrationData(memberId, assignedAppIds) {
  memberDataByAppId.clear();
  if (!memberId) return;
  const tasks = [];
  for (const plugin of pluginsById.values()) {
    const ms = plugin.memberSettings;
    if (!ms || !assignedAppIds.has(plugin.id)) continue;
    tasks.push(
      (async () => {
        try {
          const data = typeof ms.load === "function"
            ? await ms.load(memberId, hostCtx)
            : await hostCtx.api(`/api/members/${encodeURIComponent(memberId)}/apps/${encodeURIComponent(plugin.id)}`);
          memberDataByAppId.set(plugin.id, data);
        } catch {
          memberDataByAppId.set(plugin.id, null);
        }
      })(),
    );
  }
  await Promise.all(tasks);
}

export function getMemberIntegrationData(appId) {
  return memberDataByAppId.get(appId) ?? null;
}

export function setMemberIntegrationData(appId, data) {
  memberDataByAppId.set(appId, data);
}

function renderDeclarativeMemberFieldsHtml(appId, ms, cfg) {
  const data = cfg || {};
  const configured = Boolean(data.configured);
  const status = typeof ms.statusText === "function" ? ms.statusText(data) : "";
  const layout = ms.renderFields
    ? ms.renderFields(data, (f) => renderFieldControl(f, data, "data-member-field"))
    : (ms.fields || []).map((f) => renderFieldControl(f, data, "data-member-field")).join("");
  const validateBtn = ms.validateLabel !== false
    ? `<button type="button" class="ghost small" data-member-app-validate="${esc(appId)}">${esc(ms.validateLabel || "Validate")}</button>`
    : "";
  const docsLink = ms.docsLink
    ? `<a class="ghost small" href="${esc(ms.docsLink.href)}" target="_blank" rel="noreferrer">${esc(ms.docsLink.label)}</a>`
    : "";
  return `
    <div class="skill-perm-block" data-member-app-config="${esc(appId)}">
      <div class="item-title">
        <strong>${esc(ms.title || "Member settings")}</strong>
        <span class="badge ${configured ? "running" : "pending"}" data-member-app-badge>
          ${configured ? "configured" : "not configured"}
        </span>
      </div>
      ${ms.introHtml || ""}
      ${layout}
      <p class="meta" data-member-app-status aria-live="polite">${esc(status)}</p>
      <div class="form-actions">
        ${validateBtn}
        ${docsLink}
        <button type="button" class="primary small" data-member-app-save="${esc(appId)}">${esc(ms.saveLabel || "Save")}</button>
      </div>
    </div>`;
}

export function renderMemberAppSettingsPanel(app, { open, toolChecks, procedureChecks }) {
  const ms = getIntegration(app.id)?.memberSettings;
  const data = memberDataByAppId.get(app.id) ?? null;

  if (ms?.wrapPermissions && typeof ms.render === "function") {
    return `
      <div class="app-settings-panel ${open ? "is-open" : ""}" data-skill-settings="${esc(app.id)}" ${open ? "" : "hidden"}>
        ${ms.render(data, { toolChecks, procedureChecks, ctx: hostCtx })}
      </div>`;
  }

  let extraHtml = "";
  if (typeof ms?.render === "function") {
    extraHtml = ms.render(data, { toolChecks, procedureChecks, ctx: hostCtx });
  } else if (Array.isArray(ms?.fields) && ms.fields.length > 0) {
    extraHtml = renderDeclarativeMemberFieldsHtml(app.id, ms, data);
  }

  return `
    <div class="app-settings-panel ${open ? "is-open" : ""}" data-skill-settings="${esc(app.id)}" ${open ? "" : "hidden"}>
      ${extraHtml}
      <div class="skill-perm-block">
        <div class="skill-perm-title">Enabled tools</div>
        <div class="skill-perm-list">${toolChecks}</div>
      </div>
      <div class="skill-perm-block">
        <div class="skill-perm-title">Enabled procedures</div>
        <div class="skill-perm-list">${procedureChecks}</div>
      </div>
    </div>`;
}

export function bindMemberAppSettings(containerEl, memberId) {
  if (memberBindAbort) {
    memberBindAbort.abort();
    memberBindAbort = null;
  }
  if (!containerEl || !memberId) return;
  memberBindAbort = new AbortController();
  const { signal } = memberBindAbort;

  // Generic integration click handler (validate + save)
  containerEl.addEventListener(
    "click",
    async (event) => {
      const validateBtn = event.target.closest?.("[data-member-app-validate]");
      if (validateBtn) {
        event.stopPropagation();
        const appId = validateBtn.dataset.memberAppValidate;
        const ms = getIntegration(appId)?.memberSettings;
        if (!ms) return;
        const panel = validateBtn.closest("[data-member-app-config]");
        const statusEl = panel?.querySelector("[data-member-app-status]");
        const values = collectFieldValues(panel, ms.fields || [], "data-member-field");
        validateBtn.disabled = true;
        if (statusEl) statusEl.textContent = ms.validatingMessage || "Validating…";
        try {
          const result = await hostCtx.api(
            `/api/members/${encodeURIComponent(memberId)}/apps/${encodeURIComponent(appId)}/validate`,
            { method: "POST", body: JSON.stringify(values) },
          );
          const msg = typeof ms.formatValidation === "function"
            ? ms.formatValidation(result)
            : "Connection OK";
          if (statusEl) statusEl.textContent = msg;
          hostCtx.toast(msg);
        } catch (err) {
          if (statusEl) statusEl.textContent = err.message || "Validation failed";
          hostCtx.toast(err.message || "Validation failed", true);
        } finally {
          validateBtn.disabled = false;
        }
        return;
      }

      const saveBtn = event.target.closest?.("[data-member-app-save]");
      if (saveBtn) {
        event.stopPropagation();
        const appId = saveBtn.dataset.memberAppSave;
        const ms = getIntegration(appId)?.memberSettings;
        if (!ms) return;
        const panel = saveBtn.closest("[data-member-app-config]");
        const statusEl = panel?.querySelector("[data-member-app-status]");
        const values = collectFieldValues(panel, ms.fields || [], "data-member-field");
        saveBtn.disabled = true;
        if (statusEl) statusEl.textContent = "Saving…";
        try {
          const saved = await hostCtx.api(
            `/api/members/${encodeURIComponent(memberId)}/apps/${encodeURIComponent(appId)}`,
            { method: "PUT", body: JSON.stringify(values) },
          );
          memberDataByAppId.set(appId, saved);
          for (const field of ms.fields || []) {
            if (field.type === "password") {
              const input = panel?.querySelector(`[data-member-field="${CSS.escape(field.key)}"]`);
              if (input) {
                input.value = "";
                const isConf = Boolean(field.configuredKey ? saved[field.configuredKey] : saved[field.key]);
                input.placeholder = isConf
                  ? field.configuredPlaceholder || "•••••••• (configured)"
                  : field.placeholder || "";
              }
            }
          }
          const badge = panel?.querySelector("[data-member-app-badge]");
          if (badge) {
            badge.className = `badge ${saved.configured ? "running" : "pending"}`;
            badge.textContent = saved.configured ? "configured" : "not configured";
          }
          if (statusEl) {
            statusEl.textContent = typeof ms.statusText === "function" ? ms.statusText(saved) : "Saved.";
          }
          hostCtx.toast(ms.toastSaved || "Settings saved");
        } catch (err) {
          if (statusEl) statusEl.textContent = err.message || "Save failed";
          hostCtx.toast(err.message || "Could not save settings", true);
        } finally {
          saveBtn.disabled = false;
        }
      }
    },
    { signal },
  );

  // Custom member settings binders (e.g. ElevenLabs 3-tab editor)
  for (const plugin of pluginsById.values()) {
    const ms = plugin.memberSettings;
    if (typeof ms?.bind !== "function") continue;
    const panelEl = containerEl.querySelector(`[data-skill-settings="${CSS.escape(plugin.id)}"]`);
    if (!panelEl) continue;
    ms.bind(panelEl, {
      memberId,
      data: memberDataByAppId.get(plugin.id) ?? null,
      setData: (next) => memberDataByAppId.set(plugin.id, next),
      signal,
      ctx: hostCtx,
    });
  }
}

// ---------------------------------------------------------------------------
// Workspace Apps (Apps → <Integration>)
// ---------------------------------------------------------------------------

export function unmountWorkspaceApp() {
  if (activeWorkspaceMount && typeof activeWorkspaceMount.unmount === "function") {
    try {
      activeWorkspaceMount.unmount();
    } catch (err) {
      console.error("[integrations] workspace unmount error:", err);
    }
  }
  activeWorkspaceMount = null;
  activeWorkspaceAppId = null;
}

export function mountWorkspaceApp(appId, containerEl) {
  unmountWorkspaceApp();
  const plugin = getIntegration(appId);
  if (!plugin?.workspaceApp?.mount || !containerEl) return false;
  activeWorkspaceAppId = appId;
  activeWorkspaceMount = plugin.workspaceApp.mount(containerEl, hostCtx) || null;
  return true;
}

export function getActiveWorkspaceAppId() {
  return activeWorkspaceAppId;
}

export function notifyWorkspaceAppsTeamChange(teamId) {
  for (const plugin of pluginsById.values()) {
    if (typeof plugin.workspaceApp?.onTeamChange === "function") {
      plugin.workspaceApp.onTeamChange(teamId);
    }
  }
}

// ---------------------------------------------------------------------------
// Topbar Status Widgets (e.g. Slack status pill)
// ---------------------------------------------------------------------------

export function mountStatusWidgets(toolbarEl) {
  destroyStatusWidgets();
  if (!toolbarEl) return;
  toolbarEl.innerHTML = "";
  for (const plugin of pluginsById.values()) {
    if (typeof plugin.statusWidget?.mount !== "function") continue;
    const handle = plugin.statusWidget.mount(toolbarEl, hostCtx);
    if (handle) statusWidgetInstances.push({ id: plugin.id, ...handle });
  }
}

export async function refreshStatusWidgets() {
  await Promise.allSettled(
    statusWidgetInstances.map((w) => (typeof w.refresh === "function" ? w.refresh() : null)),
  );
}

export function destroyStatusWidgets() {
  for (const w of statusWidgetInstances) {
    try {
      w.destroy?.();
    } catch {}
  }
  statusWidgetInstances = [];
}

// ---------------------------------------------------------------------------
// Member Workspace Badges (e.g. "GitHub managed")
// ---------------------------------------------------------------------------

export function renderMemberWorkspaceBadges(containerEl, detail) {
  if (!containerEl) return;
  const badges = [];
  for (const plugin of pluginsById.values()) {
    if (typeof plugin.workspaceBadge !== "function") continue;
    const b = plugin.workspaceBadge(detail, hostCtx);
    if (b) badges.push(b);
  }
  containerEl.innerHTML = badges
    .map(
      (b) =>
        `<span class="${esc(b.className || "workspace-app-badge")}" title="${esc(b.title || "")}">${esc(b.label)}</span>`,
    )
    .join("");
  containerEl.classList.toggle("hidden", badges.length === 0);
}

// ---------------------------------------------------------------------------
// Workflow Webhook Extensions (e.g. ElevenLabs Post-Call Webhook)
// ---------------------------------------------------------------------------

export function syncWorkflowWebhookSections(containerEl, { workflow, steps, teamId }) {
  if (webhookBindAbort) {
    webhookBindAbort.abort();
    webhookBindAbort = null;
  }
  if (!containerEl) return;
  containerEl.innerHTML = "";
  webhookBindAbort = new AbortController();
  const { signal } = webhookBindAbort;

  for (const plugin of pluginsById.values()) {
    if (typeof plugin.workflowWebhook?.mount !== "function") continue;
    const slot = document.createElement("div");
    slot.dataset.webhookIntegration = plugin.id;
    const mounted = plugin.workflowWebhook.mount(slot, {
      workflow,
      steps,
      teamId,
      signal,
      ctx: hostCtx,
    });
    if (mounted !== false && slot.innerHTML.trim()) {
      containerEl.appendChild(slot);
    }
  }
}

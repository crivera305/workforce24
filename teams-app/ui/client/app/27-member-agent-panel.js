// 27-member-agent-panel.js — Right-hand Agent details sidebar on the Teams member chat page.
// Mirrors the Agents app context panel (Agent, Apps & permissions, Skills, Shared Brain, Automations).
// Note: mwAgentPanelState lives in 01-core.js so it is initialized before the
// boot-time route can paint a member page.

function mwAgentPanelEl() {
  return document.getElementById("mw-agent-panel");
}

function mwCtxArrowSvg() {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"></path><path d="m13 6 6 6-6 6"></path></svg>`;
}

function mwCtxSettingsSvg() {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"></path></svg>`;
}

function mwCtxAppMarkHtml(app) {
  const label = skillDisplayName(app);
  const mark =
    String(app?.ui?.mark || "").trim() ||
    (typeof memberAppsToolsInitials === "function"
      ? memberAppsToolsInitials(label || app?.id || "App")
      : String(label || app?.id || "A").slice(0, 2).toUpperCase());
  const color =
    typeof memberAppsToolsSafeColor === "function" ? memberAppsToolsSafeColor(app?.ui?.color) : "";
  const hex = /^#[0-9a-f]{6}$/i.exec(color) ? color : "";
  const style = hex ? ` style="color:${hex};background:${hex}1f"` : "";
  return `<span class="mw-ctx-app-mark${style ? "" : " tone-sage"}"${style}>${escapeHtml(mark)}</span>`;
}

function mwAgentPanelAppLabel(appId) {
  const id = String(appId || "");
  const detail = memberDetailCache && memberDetailCache.member?.id === activeMemberId ? memberDetailCache : null;
  const fromMember = (detail?.apps || []).find((app) => app?.id === id);
  if (fromMember) return skillDisplayName(fromMember) || id;
  const fromCatalog = (catalogState?.apps || []).find((app) => app?.id === id);
  if (fromCatalog) return skillDisplayName(fromCatalog) || id;
  return id ? id.charAt(0).toUpperCase() + id.slice(1) : "App";
}

function mwAgentPanelAppRows(detail) {
  const assignedApps = Array.isArray(detail?.apps) ? detail.apps : [];
  const assignedIds = new Set(assignedApps.map((app) => app.id).filter(Boolean));
  const catalogApps = Array.isArray(catalogState?.apps) ? catalogState.apps : [];
  const extraApps = catalogApps.filter(
    (app) =>
      app &&
      app.id &&
      !assignedIds.has(app.id) &&
      teamEnabledApps.has(app.id),
  );
  const rows = [
    ...assignedApps.map((app) => ({ app, allowed: true })),
    ...extraApps.map((app) => ({ app, allowed: false })),
  ];
  if (!rows.length) return "";
  return rows
    .map(({ app, allowed }) => {
      const label = skillDisplayName(app);
      const status = allowed ? "Allowed for this agent" : "Connected · not allowed yet";
      const title = allowed
        ? `Revoke ${label} for this agent`
        : `Allow ${label} for this agent`;
      return `<div class="mw-ctx-app">
        ${mwCtxAppMarkHtml(app)}
        <div class="mw-ctx-app-info">
          <strong>${escapeHtml(label)}</strong>
          <span>${escapeHtml(status)}</span>
        </div>
        <label class="mw-ctx-switch" title="${escapeHtml(title)}">
          <input type="checkbox" data-mw-ctx-app="${escapeHtml(app.id)}" ${allowed ? "checked" : ""} aria-label="Allow ${escapeHtml(label)}" />
          <span aria-hidden="true"></span>
        </label>
        <button type="button" class="mw-ctx-app-config" data-mw-ctx-app-config="${escapeHtml(app.id)}" title="Configure ${escapeHtml(label)}" aria-label="Configure ${escapeHtml(label)}">
          ${mwCtxSettingsSvg()}
        </button>
      </div>`;
    })
    .join("");
}

function mwAgentPanelSkillsHtml(detail) {
  const skills = Array.isArray(detail?.skills) ? detail.skills : [];
  const labels = skills
    .map((skill) => (typeof skillDisplayName === "function" ? skillDisplayName(skill) : skill?.name || skill?.id))
    .map((label) => String(label || "").trim())
    .filter(Boolean);
  const chips = labels.length ? labels : ["General"];
  return chips
    .map((label) => `<span class="mw-ctx-chip">${escapeHtml(label)}</span>`)
    .join("");
}

function mwAgentPanelBrainHtml(memories) {
  if (memories === null) {
    return `<li class="mw-ctx-brain-empty"><span>Loading…</span></li>`;
  }
  if (!memories.length) {
    return `<li class="mw-ctx-brain-empty"><span>No memories yet</span></li>`;
  }
  return memories
    .slice(0, 3)
    .map((entry) => {
      const tags = Array.isArray(entry.tags) ? entry.tags : [];
      const pill = tags[0] || (entry.scope === "team" ? "Shared" : "Private");
      return `<li><span>${escapeHtml(entry.title || "Untitled memory")}</span><span class="mw-ctx-pill">${escapeHtml(pill)}</span></li>`;
    })
    .join("");
}

function mwAgentPanelProviderList(member) {
  const fromOptions =
    typeof mwProviderOptions === "function" ? mwProviderOptions() : [];
  const enabled = (Array.isArray(fromOptions) ? fromOptions : [])
    .filter((provider) => provider && provider.id)
    .map((provider) => ({ id: provider.id, label: provider.label || provider.id }));
  const teamProviders = (Array.isArray(state?.providers) ? state.providers : [])
    .filter((provider) => provider && provider.id)
    .map((provider) => ({ id: provider.id, label: provider.label || provider.id }));
  const list = enabled.length ? enabled : teamProviders;
  const current = member?.provider || "";
  if (current && !list.some((provider) => provider.id === current)) {
    const entry = typeof findProviderEntry === "function" ? findProviderEntry(current) : null;
    return [{ id: current, label: entry?.label || current }, ...list];
  }
  return list.length ? list : [{ id: current || "cursor", label: current || "Cursor" }];
}

function mwAgentPanelModelsFor(provider) {
  if (mwAgentPanelState.modelsProvider === provider && Array.isArray(mwAgentPanelState.models)) {
    return mwAgentPanelState.models;
  }
  return [];
}

function mwAgentPanelModelOptionsHtml(provider, selectedModel) {
  const fallback =
    typeof defaultModelForProvider === "function" ? defaultModelForProvider(provider) : "auto";
  const current = selectedModel || fallback || "auto";
  const models = mwAgentPanelModelsFor(provider).filter(
    (model) => model && model.id && (!model.provider || model.provider === provider),
  );
  if (provider === "local" && !models.length) {
    return current
      ? `<option value="${escapeHtml(current)}" selected>${escapeHtml(current)}</option>`
      : `<option value="">No local models available</option>`;
  }
  const optionHtml = (model) =>
    `<option value="${escapeHtml(model.id)}"${model.id === current ? " selected" : ""}>${escapeHtml(model.label || model.id)}</option>`;
  const pieces = [];
  if (provider === "local" && models.length) {
    const splash = models.filter(
      (model) => typeof isSplashModelOption === "function" && isSplashModelOption(model),
    );
    const primary = models.filter((model) => !splash.includes(model));
    if (splash.length) {
      pieces.push(
        `<optgroup label="Splash (Inco Qwen)">${splash.map(optionHtml).join("")}</optgroup>`,
      );
    }
    if (primary.length) {
      pieces.push(
        `<optgroup label="LM Studio / Ollama">${primary.map(optionHtml).join("")}</optgroup>`,
      );
    }
  } else {
    const list = models.length ? models : [{ id: current, label: current }];
    pieces.push(list.map(optionHtml).join(""));
  }
  if (!models.some((model) => model.id === current)) {
    pieces.push(
      `<option value="${escapeHtml(current)}" selected>${escapeHtml(current)} (current)</option>`,
    );
  }
  return pieces.join("");
}

function mwAgentPanelAiHtml(member) {
  const providers = mwAgentPanelProviderList(member);
  const provider = member.provider || "cursor";
  const model = member.model || "auto";
  const providerOptions = providers
    .map(
      (entry) =>
        `<option value="${escapeHtml(entry.id)}"${entry.id === provider ? " selected" : ""}>${escapeHtml(entry.label || entry.id)}</option>`,
    )
    .join("");
  const modelOptions = mwAgentPanelModelOptionsHtml(provider, model);
  const noLocalModels =
    provider === "local" &&
    mwAgentPanelState.modelsProvider === provider &&
    !mwAgentPanelModelsFor(provider).length;
  return `
    <div class="mw-ctx-section mw-ctx-ai">
      <p class="mw-ctx-eyebrow">AI provider &amp; model</p>
      <label class="mw-ctx-field">
        <span>Provider</span>
        <select class="mw-ctx-select" data-mw-ctx-provider aria-label="AI provider for this agent">${providerOptions}</select>
      </label>
      <label class="mw-ctx-field">
        <span>Model</span>
        <select class="mw-ctx-select" data-mw-ctx-model aria-label="AI model for this agent"${noLocalModels ? " disabled" : ""}>${modelOptions}</select>
      </label>
      <button type="button" class="mw-ctx-link" data-mw-ctx-goto="settings/ai">Open AI settings ${mwCtxArrowSvg()}</button>
    </div>`;
}

async function mwAgentPanelEnsureModels(provider) {
  if (!provider || mwAgentPanelState.modelsLoading) return;
  if (mwAgentPanelState.modelsProvider === provider && Array.isArray(mwAgentPanelState.models)) return;
  const memberId = activeMemberId;
  const loadToken = ++mwAgentPanelState.modelsToken;
  mwAgentPanelState.modelsLoading = true;
  try {
    const models = await loadModelsForProvider(provider);
    if (memberId !== activeMemberId || loadToken !== mwAgentPanelState.modelsToken) return;
    mwAgentPanelState.modelsProvider = provider;
    mwAgentPanelState.models = Array.isArray(models) ? models : [];
  } catch {
    if (memberId !== activeMemberId || loadToken !== mwAgentPanelState.modelsToken) return;
    mwAgentPanelState.modelsProvider = provider;
    mwAgentPanelState.models = [];
  } finally {
    if (memberId === activeMemberId && loadToken === mwAgentPanelState.modelsToken) {
      mwAgentPanelState.modelsLoading = false;
      renderMemberAgentPanel();
    }
  }
}

async function mwAgentPanelSaveAi(patch) {
  const memberId = activeMemberId;
  if (!memberId) return;
  const payload = await api(`/api/members/${encodeURIComponent(memberId)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
  if (memberId !== activeMemberId) return;
  if (patch.provider !== undefined) {
    mwAgentPanelState.models = null;
    mwAgentPanelState.modelsProvider = "";
    mwAgentPanelState.modelsLoading = false;
    mwAgentPanelState.modelsToken += 1;
  }
  const detail =
    memberDetailCache && memberDetailCache.member?.id === memberId ? memberDetailCache : null;
  if (detail && payload?.member) {
    detail.member = { ...detail.member, ...payload.member };
    if (Array.isArray(state.members)) {
      state.members = state.members.map((entry) =>
        entry && entry.id === memberId ? { ...entry, ...payload.member } : entry,
      );
    }
    renderMemberDetail(detail);
  } else {
    await mwAgentPanelReloadDetail(memberId);
  }
}

function renderMemberAgentPanel() {
  const host = mwAgentPanelEl();
  if (!host) return;
  const detail =
    memberDetailCache && memberDetailCache.member?.id === activeMemberId ? memberDetailCache : null;
  const member =
    detail?.member || (Array.isArray(state?.members) ? state.members.find((m) => m.id === activeMemberId) : null);
  if (!member || !activeMemberId) {
    host.innerHTML = "";
    return;
  }
  const memberId = member.id || activeMemberId;
  const name = member.name || "Agent";
  const category = memberCategoryForMember(member);
  const toneClass = memberToneClass(member);
  const initial = (name || "A").trim().slice(0, 1).toUpperCase() || "A";
  const description = String(member.description || detail?.instructions || detail?.agents_md || "").trim();
  const appRows = mwAgentPanelAppRows(detail);
  const aiHtml = mwAgentPanelAiHtml(member);
  const skillsHtml = mwAgentPanelSkillsHtml(detail);
  const sameMember = mwAgentPanelState.memberId === memberId;
  const memories = sameMember ? mwAgentPanelState.memories : null;
  const schedules = sameMember ? mwAgentPanelState.schedules : null;
  const automationText =
    schedules === null
      ? "Checking automations…"
      : schedules.length
        ? `${schedules.length} automation${schedules.length > 1 ? "s" : ""} assigned to ${name}.`
        : "No automations for this agent yet.";

  host.innerHTML = `
    <div class="mw-ctx-section">
      <p class="mw-ctx-eyebrow">Agent</p>
      <div class="mw-ctx-agent">
        <span class="mw-ctx-avatar ${toneClass}">${escapeHtml(initial)}</span>
        <div class="mw-ctx-agent-copy">
          <strong>${escapeHtml(name)}</strong>
          <span>${escapeHtml(category)}</span>
        </div>
      </div>
      ${description ? `<p class="mw-ctx-desc">${escapeHtml(description)}</p>` : ""}
      <button type="button" class="mw-ctx-btn" data-mw-ctx-goto="settings">
        ${mwCtxSettingsSvg()}Edit agent
      </button>
    </div>
    ${aiHtml}
    <div class="mw-ctx-section">
      <p class="mw-ctx-eyebrow">Apps &amp; permissions</p>
      ${appRows || `<p class="mw-ctx-desc">No apps allowed for this agent yet.</p>`}
      <button type="button" class="mw-ctx-link" data-mw-ctx-goto="apps">Manage apps ${mwCtxArrowSvg()}</button>
    </div>
    <div class="mw-ctx-section">
      <p class="mw-ctx-eyebrow">Skills</p>
      <div class="mw-ctx-chips">${skillsHtml}</div>
    </div>
    <div class="mw-ctx-section">
      <p class="mw-ctx-eyebrow">Shared Brain</p>
      <ul class="mw-ctx-brain">${mwAgentPanelBrainHtml(memories)}</ul>
      <button type="button" class="mw-ctx-link" data-mw-ctx-goto="memory">Open Brain ${mwCtxArrowSvg()}</button>
    </div>
    <div class="mw-ctx-section">
      <p class="mw-ctx-eyebrow">Automations</p>
      <p class="mw-ctx-desc">${escapeHtml(automationText)}</p>
      <button type="button" class="mw-ctx-link" data-mw-ctx-goto="scheduler">Open automations ${mwCtxArrowSvg()}</button>
    </div>`;
  if (typeof renderMemberHomeDashboard === "function") renderMemberHomeDashboard();
  if (sameMember) {
    const provider = member.provider || "cursor";
    if (mwAgentPanelState.modelsProvider !== provider) {
      void mwAgentPanelEnsureModels(provider);
    }
  }
}

async function loadMemberAgentPanel(memberId = activeMemberId, { force = true } = {}) {
  if (!memberId) return;
  const sameMember = mwAgentPanelState.memberId === memberId;
  if (!force && sameMember && (mwAgentPanelState.loading || mwAgentPanelState.loaded)) {
    renderMemberAgentPanel();
    return;
  }
  const token = ++mwAgentPanelState.token;
  if (!sameMember) {
    mwAgentPanelState.memberId = memberId;
    mwAgentPanelState.memories = null;
    mwAgentPanelState.schedules = null;
    mwAgentPanelState.models = null;
    mwAgentPanelState.modelsProvider = "";
    mwAgentPanelState.modelsLoading = false;
    mwAgentPanelState.modelsToken += 1;
  }
  mwAgentPanelState.loading = true;
  renderMemberAgentPanel();
  const [memoryRes, scheduleRes] = await Promise.allSettled([
    api("/api/memory?scope=all"),
    api(`/api/members/${encodeURIComponent(memberId)}/schedules`),
  ]);
  if (token !== mwAgentPanelState.token || memberId !== activeMemberId) return;
  mwAgentPanelState.loading = false;
  mwAgentPanelState.loaded = true;
  const entries =
    memoryRes.status === "fulfilled" && Array.isArray(memoryRes.value?.entries)
      ? memoryRes.value.entries
      : [];
  mwAgentPanelState.memories = entries
    .filter(
      (entry) =>
        entry &&
        (entry.scope === "team" ||
          (entry.scope === "member" && (entry.member_id || "") === memberId)),
    )
    .sort((a, b) => (a.scope === "team" ? 0 : 1) - (b.scope === "team" ? 0 : 1));
  mwAgentPanelState.schedules =
    scheduleRes.status === "fulfilled" && Array.isArray(scheduleRes.value?.schedules)
      ? scheduleRes.value.schedules
      : [];
  renderMemberAgentPanel();
}

function mwAgentPanelSyncSchedules(memberId, items) {
  if (!memberId || mwAgentPanelState.memberId !== memberId) return;
  mwAgentPanelState.schedules = Array.isArray(items) ? items : [];
  renderMemberAgentPanel();
}

async function mwAgentPanelReloadDetail(memberId = activeMemberId) {
  if (!memberId) return;
  const heroInput = document.getElementById("mw-hero-input");
  const chatInput = document.getElementById("chat-input");
  const savedHero = heroInput ? heroInput.value : "";
  const savedChat = chatInput ? chatInput.value : "";
  const detail = await api(`/api/members/${encodeURIComponent(memberId)}?executions=0`);
  if (memberId !== activeMemberId) return;
  renderMemberDetail(detail);
  if (heroInput) heroInput.value = savedHero;
  if (chatInput) chatInput.value = savedChat;
  if (typeof syncComposerSendReady === "function") {
    syncComposerSendReady(heroInput, document.getElementById("mw-hero-send"));
    syncComposerSendReady(chatInput, document.getElementById("chat-send"));
  }
}

async function mwAgentPanelSetAppAllowed(appId, enabled) {
  const memberId = activeMemberId;
  if (!memberId || !appId) return;
  if (enabled) {
    await loadCatalog({ force: true });
    const app = (catalogState.apps || []).find((item) => item.id === appId);
    if (!app) throw new Error("App is not in the catalog.");
    await api(`/api/members/${encodeURIComponent(memberId)}/apps`, {
      method: "POST",
      body: JSON.stringify({
        app_id: appId,
        permissions: {
          tools: Array.isArray(app.tools) ? app.tools : [],
          procedures: Array.isArray(app.procedures) ? app.procedures : [],
        },
      }),
    });
  } else {
    await api(`/api/members/${encodeURIComponent(memberId)}/apps/${encodeURIComponent(appId)}`, {
      method: "DELETE",
    });
    await loadCatalog({ force: true });
  }
  await mwAgentPanelReloadDetail(memberId);
}

(() => {
  const host = mwAgentPanelEl();
  if (!host) return;

  host.addEventListener("click", (event) => {
    const configBtn = event.target.closest("[data-mw-ctx-app-config]");
    if (configBtn && activeMemberId) {
      const appId = configBtn.dataset.mwCtxAppConfig || "";
      if (!appId) return;
      if (typeof openMemberAppSettingsFromHeader === "function") {
        openMemberAppSettingsFromHeader(appId);
      } else {
        navigate(teamHash(`${memberBasePath()}/${encodeURIComponent(activeMemberId)}/settings/apps`));
      }
      return;
    }
    const goto = event.target.closest("[data-mw-ctx-goto]");
    if (!goto || !activeMemberId) return;
    const section = goto.dataset.mwCtxGoto;
    if (!section) return;
    if (section === "chat") setMemberChatViewMode("home");
    navigate(teamHash(`${memberBasePath()}/${encodeURIComponent(activeMemberId)}/${section}`));
  });

  host.addEventListener("change", async (event) => {
    const providerSelect = event.target.closest("[data-mw-ctx-provider]");
    if (providerSelect && activeMemberId) {
      const provider = providerSelect.value || "";
      if (!provider) return;
      const label = providerSelect.selectedOptions?.[0]?.textContent || provider;
      providerSelect.disabled = true;
      try {
        await mwAgentPanelSaveAi({ provider });
        toast(`AI provider set to ${label}`);
      } catch (err) {
        toast(err.message || "Could not update AI provider", true);
        renderMemberAgentPanel();
      }
      return;
    }
    const modelSelect = event.target.closest("[data-mw-ctx-model]");
    if (modelSelect && activeMemberId) {
      const model = modelSelect.value || "";
      if (!model) return;
      const label = modelSelect.selectedOptions?.[0]?.textContent || model;
      modelSelect.disabled = true;
      try {
        await mwAgentPanelSaveAi({ model });
        toast(`Model set to ${label}`);
      } catch (err) {
        toast(err.message || "Could not update model", true);
        renderMemberAgentPanel();
      }
      return;
    }
    const toggle = event.target.closest("[data-mw-ctx-app]");
    if (!toggle || !activeMemberId) return;
    const appId = toggle.dataset.mwCtxApp || "";
    const enabled = toggle.checked;
    if (!appId) return;
    toggle.disabled = true;
    try {
      await mwAgentPanelSetAppAllowed(appId, enabled);
      const label = mwAgentPanelAppLabel(appId);
      toast(enabled ? `Allowed ${label}` : `Removed ${label}`);
    } catch (err) {
      toggle.checked = !enabled;
      toast(err.message || "Could not update app permissions", true);
    } finally {
      toggle.disabled = false;
    }
  });
})();

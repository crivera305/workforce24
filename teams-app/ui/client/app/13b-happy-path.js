// 13b-happy-path.js — Home quick start: connect a member to an AI provider and an app, then run a proactive prompt.

const happyPathState = {
  teamId: "",
  memberId: "",
  providerId: "",
  appId: "",
  busy: "",
  memberAppConfig: {},
  configLoading: {},
  configErrors: {},
  pendingPrompt: null,
  promptStarted: false,
};

function happyPathResetForTeam() {
  happyPathState.teamId = activeTeamId || "";
  happyPathState.memberId = "";
  happyPathState.providerId = "";
  happyPathState.appId = "";
  happyPathState.busy = "";
  happyPathState.memberAppConfig = {};
  happyPathState.configLoading = {};
  happyPathState.configErrors = {};
  happyPathState.pendingPrompt = null;
  happyPathState.promptStarted = false;
}

// The onboarding page numbers all seven steps continuously: the three Team
// Settings steps come first, so the four Member Settings steps start at 4.
const HAPPY_PATH_STEP_START = 4;

function happyPathStepNum(offset, extraClass = "") {
  const cls = ["hp-step-num", extraClass].filter(Boolean).join(" ");
  return `<span class="${cls}" aria-hidden="true">${HAPPY_PATH_STEP_START + offset}</span>`;
}

function happyPathDoneMark(done) {
  return done ? `<span class="step-done-mark" aria-label="Done">✓</span>` : "";
}

function happyPathMember() {
  const members = state.members || [];
  return members.find((m) => m.id === happyPathState.memberId) || members[0] || null;
}

function happyPathMemberAppIds(member) {
  const raw = Array.isArray(member?.apps) ? member.apps : [];
  return raw
    .map((app) => (typeof app === "string" ? app : app?.id || app?.app_id || ""))
    .map((id) => String(id || "").trim())
    .filter(Boolean);
}

function happyPathAppLabel(appId) {
  const id = String(appId || "");
  const fromCatalog = (catalogState.apps || []).find((a) => a.id === id);
  if (fromCatalog) return skillDisplayName(fromCatalog) || fromCatalog.name || id;
  const fromProvider = (allTeamProviders || []).find((p) => p.id === id);
  if (fromProvider) return fromProvider.label || id;
  return id ? id.charAt(0).toUpperCase() + id.slice(1) : "App";
}

function happyPathMemberFieldConfig(appId) {
  const cfg = getIntegration(appId);
  const ms = cfg?.memberSettings;
  if (!ms || !Array.isArray(ms.fields) || !ms.fields.length) return null;
  // Team-level apps with their own credential forms are handled by teamSettings.
  if (teamAppNeedsCredentials(appId)) return null;
  return ms;
}

function happyPathProviderReady(providerId) {
  if (!providerId) return false;
  const enabled = (state.enabledProviders || []).includes(providerId) || teamEnabledProviders.has(providerId);
  if (!enabled) return false;
  return providerConfigured(providerId, teamSecretsSnapshot, teamSettingsSnapshot);
}

function happyPathAppState(appId, member) {
  const assigned = happyPathMemberAppIds(member).includes(appId);
  const enabled =
    teamEnabledApps.has(appId) || (state.enabledApps || []).includes(appId);
  const needsTeam = teamAppNeedsCredentials(appId);
  const teamOk = !needsTeam || teamAppConfigured(appId, teamSecretsSnapshot);
  const memberFields = happyPathMemberFieldConfig(appId);
  let memberOk = true;
  if (memberFields && member?.id) {
    const key = `${member.id}:${appId}`;
    const data = happyPathState.memberAppConfig[key];
    memberOk = data ? Boolean(data.configured) : false;
  }
  return {
    assigned,
    enabled,
    needsTeam,
    teamOk,
    memberFields,
    memberOk,
    loaded: memberFields
      ? Object.prototype.hasOwnProperty.call(
          happyPathState.memberAppConfig,
          `${member?.id}:${appId}`,
        )
      : true,
    connected: assigned && enabled && teamOk && memberOk,
  };
}

async function happyPathEnsureMemberConfig(memberId, appId) {
  if (!memberId || !appId) return;
  const fields = happyPathMemberFieldConfig(appId);
  if (!fields) return;
  const key = `${memberId}:${appId}`;
  if (
    Object.prototype.hasOwnProperty.call(happyPathState.memberAppConfig, key) ||
    happyPathState.configLoading[key]
  ) {
    return;
  }
  const teamId = activeTeamId;
  happyPathState.configLoading[key] = true;
  try {
    const data = await api(
      `/api/members/${encodeURIComponent(memberId)}/apps/${encodeURIComponent(appId)}`,
    );
    happyPathState.memberAppConfig[key] = data || { configured: false };
    delete happyPathState.configErrors[key];
  } catch (err) {
    happyPathState.memberAppConfig[key] = { configured: false };
    happyPathState.configErrors[key] = err instanceof Error ? err.message : String(err);
  } finally {
    delete happyPathState.configLoading[key];
    if (activeTeamId === teamId) renderHappyPathHome();
  }
}

function happyPathMemberConfigKey(memberId, appId) {
  return `${memberId}:${appId}`;
}

function happyPathFieldControlHtml(field, data) {
  const key = `data-hp-field="${escapeHtml(field.key)}"`;
  if (field.type === "select") {
    const current = String(
      field.valueKey
        ? data?.[field.valueKey] ?? field.defaultValue ?? ""
        : data?.[field.key] ?? field.defaultValue ?? "",
    );
    const options = (field.options || [])
      .map(
        (opt) =>
          `<option value="${escapeHtml(opt.value)}"${String(opt.value) === current ? " selected" : ""}>${escapeHtml(opt.label)}</option>`,
      )
      .join("");
    return `<label class="hp-field"><span>${escapeHtml(field.label || key)}</span><select ${key}>${options}</select></label>`;
  }
  const isPassword = field.type === "password";
  const configured = Boolean(field.configuredKey ? data?.[field.configuredKey] : data?.[field.key]);
  const placeholder = isPassword && configured
    ? field.placeholder || "•••••••• (configured)"
    : field.placeholder || "";
  const rawValue = isPassword
    ? ""
    : String(
        field.valueKey
          ? data?.[field.valueKey] ?? data?.[field.key] ?? field.defaultValue ?? ""
          : data?.[field.key] ?? field.defaultValue ?? "",
      );
  return `<label class="hp-field"><span>${escapeHtml(field.label || field.key)}</span>
    <input ${key} type="${escapeHtml(field.type || "text")}"${isPassword ? "" : ` value="${escapeHtml(rawValue)}"`} placeholder="${escapeHtml(placeholder)}" autocomplete="${escapeHtml(field.autocomplete || "off")}" />
  </label>`;
}

function happyPathMemberConfigHtml(appId, member) {
  const fields = happyPathMemberFieldConfig(appId);
  if (!fields) return "";
  const key = happyPathMemberConfigKey(member.id, appId);
  const loading = Boolean(happyPathState.configLoading[key]);
  const hasData = Object.prototype.hasOwnProperty.call(happyPathState.memberAppConfig, key);
  const data = happyPathState.memberAppConfig[key] || {};
  if (loading && !hasData) {
    return `<div class="hp-app-config" data-hp-member-config="${escapeHtml(appId)}"><p class="meta">Loading ${escapeHtml(happyPathAppLabel(appId))} connection settings…</p></div>`;
  }
  if (!hasData && !loading) {
    void happyPathEnsureMemberConfig(member.id, appId);
    return `<div class="hp-app-config" data-hp-member-config="${escapeHtml(appId)}"><p class="meta">Loading ${escapeHtml(happyPathAppLabel(appId))} connection settings…</p></div>`;
  }
  const status = typeof fields.statusText === "function" ? fields.statusText(data) : "";
  const error = happyPathState.configErrors[key];
  const saving = happyPathState.busy === `member-app:${appId}`;
  const configured = Boolean(data.configured);
  const fieldsHtml = (fields.fields || [])
    .map((field) => happyPathFieldControlHtml(field, data))
    .join("");
  return `<div class="hp-app-config" data-hp-member-config="${escapeHtml(appId)}">
    <div class="hp-config-head">
      <strong>${escapeHtml(fields.title || `${happyPathAppLabel(appId)} connection`)}</strong>
      <span class="provider-status ${configured ? "is-ready" : "is-setup"}"><span class="provider-status-dot" aria-hidden="true"></span>${configured ? "Configured" : "Missing"}</span>
    </div>
    ${fields.introHtml || ""}
    <div class="hp-fields">${fieldsHtml}</div>
    <p class="meta">${escapeHtml(error || status || "")}</p>
    <div class="form-actions">
      <button type="button" class="primary" data-hp-save-member-app="${escapeHtml(appId)}"${saving ? " disabled" : ""}>${saving ? "Saving…" : escapeHtml(fields.saveLabel || `Save ${happyPathAppLabel(appId)}`)}</button>
    </div>
  </div>`;
}

function happyPathAnyAppConnected(member) {
  const ids = happyPathMemberAppIds(member);
  if (!ids.length) return false;
  return ids.some((appId) => {
    const st = happyPathAppState(appId, member);
    if (!st.assigned || !st.enabled) return false;
    if (!st.teamOk) return false;
    if (!st.memberFields) return true;
    return Boolean(st.loaded && st.memberOk);
  });
}

function happyPathPromptStorageKey() {
  return activeTeamId ? `teams.onboarding.prompted.${activeTeamId}` : "";
}

function happyPathPromptRan(member) {
  if (happyPathState.promptStarted) return true;
  const key = happyPathPromptStorageKey();
  try {
    if (key && localStorage.getItem(key) === "1") return true;
  } catch {
    // ignore storage access errors
  }
  return member?.last_activity?.kind === "chat";
}

function happyPathPromptCandidates(member, appId) {
  const have = new Set(happyPathMemberAppIds(member));
  const pool =
    typeof MEMBER_PROACTIVITY_PROMPTS !== "undefined"
      ? MEMBER_PROACTIVITY_PROMPTS.filter((item) =>
          (Array.isArray(item.apps) ? item.apps : []).every((id) => have.has(id)),
        )
      : [];
  const category = memberCategoryForMember(member);
  const score = (item) => {
    let value = 0;
    const apps = Array.isArray(item.apps) ? item.apps : [];
    if (appId && apps.includes(appId)) value += 8;
    if (item.category === category) value += 4;
    if (item.recommended) value += 2;
    if (!apps.length) value += 1;
    return value;
  };
  return pool
    .slice()
    .sort((a, b) => score(b) - score(a))
    .slice(0, 4);
}

function happyPathProviderOptions() {
  const all = Array.isArray(allTeamProviders) && allTeamProviders.length
    ? allTeamProviders
    : (state.providers || []).map((p) => ({
        id: p.id,
        label: p.label || p.id,
        secret: p.secret || "",
        requires_secret: p.requires_secret !== false,
        default_model: p.default_model || "auto",
      }));
  return all.filter((p) => p && p.id);
}

function happyPathAppCatalog() {
  return [...(catalogState.apps || [])].sort((a, b) =>
    skillDisplayName(a).localeCompare(skillDisplayName(b)),
  );
}

function happyPathEnsureCatalog() {
  if ((catalogState.apps || []).length) return;
  void loadCatalog().then(() => {
    if (activeTeamId === happyPathState.teamId) renderHappyPathHome();
  });
}

function happyPathRenderMemberStep(member) {
  const members = state.members || [];
  if (!members.length) {
    return `<article class="hp-step">
      <header class="hp-step-head">
        ${happyPathStepNum(0)}
        <div><h4>Pick a teammate</h4><p class="meta">Who should do the work?</p></div>
      </header>
      <div class="hp-step-body">
        <p class="meta">It takes about a minute — choose a role, connect an AI, and pick an app.</p>
        <div class="row gap">
          <button type="button" class="primary" data-hp-new-member>Add a teammate</button>
        </div>
      </div>
    </article>`;
  }
  const appCount = member
    ? happyPathMemberAppIds(member).filter((appId) => {
        const st = happyPathAppState(appId, member);
        return st.connected;
      }).length
    : 0;
  const ready = Boolean(member);
  return `<article class="hp-step ${ready ? "is-done" : ""}">
    <header class="hp-step-head">
      ${happyPathStepNum(0)}
      <div><h4>Pick a teammate${happyPathDoneMark(ready)}</h4><p class="meta">Who is doing the work?</p></div>
    </header>
    <div class="hp-step-body">
      <label class="hp-field"><span>Teammate</span>
        <select data-hp-member-select>
          ${members
            .map(
              (m) =>
                `<option value="${escapeHtml(m.id)}"${m.id === member?.id ? " selected" : ""}>${escapeHtml(m.name || m.id)}</option>`,
            )
            .join("")}
        </select>
      </label>
      <p class="meta hp-member-summary">
        ${escapeHtml(member?.name || "No member")} · ${escapeHtml(normalizeMemberCategory(member?.category || "Operations"))}
        · ${appCount} ${appCount === 1 ? "app" : "apps"} connected
      </p>
      <button type="button" class="ghost small" data-hp-new-member>+ New teammate</button>
    </div>
  </article>`;
}

function happyPathRenderProviderStep(member) {
  const providers = happyPathProviderOptions();
  const selectedId = happyPathState.providerId || member?.provider || providers[0]?.id || "";
  const selected = providers.find((p) => p.id === selectedId) || providers[0] || null;
  const memberProvider = member?.provider || "";
  const busy = happyPathState.busy;
  const anyReady = providers.some((p) => happyPathProviderReady(p.id));
  const memberReady = happyPathReadyForMember(member);
  const chips = providers
    .map((p) => {
      const configured = providerConfigured(p.id, teamSecretsSnapshot, teamSettingsSnapshot);
      const enabled = (state.enabledProviders || []).includes(p.id) || teamEnabledProviders.has(p.id);
      const ready = configured && enabled;
      const isSelected = p.id === selectedId;
      const isMemberProvider = p.id === memberProvider;
      return `<button type="button" class="hp-chip ${isSelected ? "is-selected" : ""} ${ready ? "is-ready" : ""}" data-hp-provider="${escapeHtml(p.id)}" aria-pressed="${isSelected}">
        <span class="hp-chip-dot" aria-hidden="true"></span>
        <span class="hp-chip-label">${escapeHtml(p.label || p.id)}</span>
        ${isMemberProvider ? `<span class="hp-chip-tag">Current</span>` : ready ? `<span class="hp-chip-tag">Ready</span>` : ""}
      </button>`;
    })
    .join("");

  let detail = "";
  if (selected) {
    const configured = providerConfigured(selected.id, teamSecretsSnapshot, teamSettingsSnapshot);
    const enabled =
      (state.enabledProviders || []).includes(selected.id) || teamEnabledProviders.has(selected.id);
    const current = member?.provider === selected.id;
    const label = selected.label || selected.id;
    if (selected.requires_secret !== false && !configured) {
      const secret = selected.secret || "API_KEY";
      detail = `<div class="hp-config">
        <p class="meta">${escapeHtml(selected.hint || selected.blurb || `Add your ${label} API key to connect.`)}</p>
        <label class="hp-field"><span>${escapeHtml(secret)}</span>
          <input data-hp-provider-key type="password" placeholder="${escapeHtml(label)} API key" autocomplete="off" />
        </label>
        <div class="form-actions">
          <button type="button" class="primary" data-hp-connect-provider ${busy ? "disabled" : ""}>${busy === `provider:${selected.id}` ? "Connecting…" : `Connect ${escapeHtml(label)}`}</button>
        </div>
      </div>`;
    } else {
      const modelNote = current
        ? `Ready — ${escapeHtml(member?.name || "this teammate")} uses ${escapeHtml(label)} (${escapeHtml(member?.model || "auto")}).`
        : `Ready to use. Assign ${escapeHtml(label)} to ${escapeHtml(member?.name || "this teammate")}.`;
      detail = `<div class="hp-config">
        <p class="meta">${modelNote}</p>
        <div class="form-actions">
          <button type="button" class="primary" data-hp-connect-provider ${current || busy ? "disabled" : ""}>${
            current
              ? "Connected"
              : busy === `provider:${selected.id}`
                ? "Connecting…"
                : `Use ${escapeHtml(label)}`
          }</button>
        </div>
      </div>`;
    }
  }

  return `<article class="hp-step ${memberReady ? "is-done" : ""}">
    <header class="hp-step-head">
      ${happyPathStepNum(1)}
      <div><h4>Connect AI${happyPathDoneMark(memberReady)}</h4><p class="meta">${memberReady ? `Ready — uses ${escapeHtml(happyPathAppLabel(memberProvider))} (${escapeHtml(member?.model || "auto")})` : "Pick a provider and connect it."}</p></div>
    </header>
    <div class="hp-step-body">
      ${anyReady ? "" : `<p class="meta">No AI provider is connected yet. Add a key below to get started.</p>`}
      <div class="hp-chips" role="group" aria-label="AI providers">${chips}</div>
      ${detail}
    </div>
  </article>`;
}

function happyPathReadyForMember(member) {
  if (!member) return false;
  const providerId = member.provider || "";
  if (!providerId) return false;
  return happyPathProviderReady(providerId);
}

function happyPathRenderAppStep(member) {
  const apps = happyPathAppCatalog();
  const selectedId = happyPathState.appId || "";
  const selected = apps.find((a) => a.id === selectedId) || null;
  const memberAppIds = happyPathMemberAppIds(member);
  const selectedState = selected ? happyPathAppState(selected.id, member) : null;
  const busy = happyPathState.busy;
  if (!selected && member && memberAppIds.length) {
    const first = apps.find((a) => a.id === memberAppIds[0]);
    if (first) happyPathState.appId = first.id;
  }
  const effectiveSelected = selected || apps.find((a) => a.id === happyPathState.appId) || null;
  const effectiveState = effectiveSelected
    ? happyPathAppState(effectiveSelected.id, member)
    : null;

  const chips = apps
    .map((app) => {
      const st = happyPathAppState(app.id, member);
      const isSelected = app.id === effectiveSelected?.id;
      return `<button type="button" class="hp-chip hp-app-chip ${isSelected ? "is-selected" : ""} ${st.connected ? "is-ready" : ""}" data-hp-app="${escapeHtml(app.id)}" aria-pressed="${isSelected}">
        <span class="hp-app-mark"${app.ui?.color ? ` style="background:${escapeHtml(app.ui.color)}"` : ""}>${escapeHtml(String(app.ui?.wizard_mark || app.ui?.mark || skillDisplayName(app).slice(0, 2)).slice(0, 3))}</span>
        <span class="hp-chip-label">${escapeHtml(skillDisplayName(app))}</span>
        ${st.connected ? `<span class="hp-chip-tag">Connected</span>` : ""}
      </button>`;
    })
    .join("");

  let detail = `<p class="meta">Pick an app above to connect it to ${escapeHtml(member?.name || "this member")}.</p>`;
  if (effectiveSelected && member) {
    const st = effectiveState;
    const label = skillDisplayName(effectiveSelected);
    const connecting = busy === `app:${effectiveSelected.id}`;
    if (st.connected) {
      detail = `<div class="hp-config hp-config-done">
        <p class="meta">${escapeHtml(label)} is connected for ${escapeHtml(member.name)}. Proactive prompts using ${escapeHtml(label)} are unlocked below.</p>
      </div>`;
    } else if (st.needsTeam && !st.teamOk) {
      detail = `<div class="hp-config">
        <p class="meta">Add ${escapeHtml(label)} credentials to connect it to ${escapeHtml(member.name)}.</p>
        ${renderTeamAppConfigHtml(effectiveSelected, teamSecretsSnapshot)}
      </div>`;
    } else if (st.memberFields) {
      detail = happyPathMemberConfigHtml(effectiveSelected.id, member);
    } else if (!st.connected) {
      detail = `<div class="hp-config">
        <p class="meta">${escapeHtml(label)} is ready. Connect it to ${escapeHtml(member.name)} to unlock its proactive prompts.</p>
        <div class="form-actions"><button type="button" class="primary" data-hp-connect-app="${escapeHtml(effectiveSelected.id)}">${connecting ? "Connecting…" : `Connect ${escapeHtml(label)}`}</button></div>
      </div>`;
    } else {
      detail = `<div class="hp-config"><p class="meta">${escapeHtml(label)} is connected for ${escapeHtml(member.name)}.</p></div>`;
    }
  }

  return `<article class="hp-step ${effectiveState?.connected ? "is-done" : ""}">
    <header class="hp-step-head">
      ${happyPathStepNum(2)}
      <div><h4>Connect an app${happyPathDoneMark(Boolean(effectiveState?.connected))}</h4><p class="meta">${effectiveState?.connected ? `${escapeHtml(skillDisplayName(effectiveSelected))} connected` : "Where should they work?"}</p></div>
    </header>
    <div class="hp-step-body">
      <div class="hp-chips hp-app-chips" role="group" aria-label="Apps">${chips}</div>
      ${detail}
    </div>
  </article>`;
}

function happyPathRenderValueStep(member, memberAiReady, appReady, promptRan) {
  const ready = Boolean(member && memberAiReady && appReady);
  const completed = Boolean(ready && promptRan);
  const appId = happyPathState.appId || "";
  const candidates = ready ? happyPathPromptCandidates(member, appId) : [];
  const category = normalizeMemberCategory(member?.category || "Operations");
  let body = "";
  if (!ready) {
    const missing = [];
    if (!member) missing.push("pick a teammate");
    else if (!memberAiReady) missing.push("connect their AI");
    if (!appReady) missing.push("connect an app");
    body = `<p class="meta">Finish the setup first: ${escapeHtml(missing.join(" and "))}. Then tailored prompts appear here, ready to run in one click.</p>`;
  } else if (!candidates.length) {
    body = `<p class="meta">No proactive prompts match the connected apps yet. Try another app above, or open the member’s chat to explore the full library.</p>`;
  } else {
    const cards = candidates
      .map(
        (item) => `<button type="button" class="hp-prompt-card" data-hp-prompt-id="${escapeHtml(item.id || "")}">
          <span class="hp-prompt-card-head">
            <strong>${escapeHtml(item.title)}</strong>
            <span class="hp-prompt-badges">
              ${item.recommended ? `<span class="hp-badge hp-badge-rec">Recommended</span>` : ""}
              <span class="hp-badge">${escapeHtml(item.category || category)}</span>
              ${(Array.isArray(item.apps) ? item.apps : [])
                .map((id) => `<span class="hp-badge hp-badge-app">${escapeHtml(happyPathAppLabel(id))}</span>`)
                .join("")}
            </span>
          </span>
          <span class="hp-prompt-card-text">${escapeHtml(item.prompt)}</span>
          <span class="hp-prompt-card-go" aria-hidden="true">Run in chat →</span>
        </button>`,
      )
      .join("");
    body = `${
      completed
        ? `<p class="meta hp-complete">✓ You’re all set — ${escapeHtml(member.name)} is ready to work.</p>`
        : ""
    }<p class="meta">Tailored to ${escapeHtml(member.name)} · ${escapeHtml(category)} and the apps you connected. Click a prompt to run it in chat.</p>
      <div class="hp-prompt-list">${cards}</div>`;
  }
  const valueMeta = completed
    ? "Done — you ran a proactive prompt and saw it work."
    : ready
      ? "Click a prompt to see it work — no workflow or schedule needed."
      : "Available once AI and an app are connected.";
  return `<article class="hp-step hp-value-step ${ready ? "is-ready" : ""}">
    <header class="hp-step-head">
      ${happyPathStepNum(3, "hp-step-star")}
      <div>
        <h4>Run a proactive prompt${happyPathDoneMark(completed)}</h4>
        <p class="meta">${valueMeta}</p>
      </div>
      ${
        member
          ? `<button type="button" class="ghost small" data-hp-open-chat>Open chat</button>`
          : ""
      }
    </header>
    <div class="hp-step-body">${body}</div>
  </article>`;
}

function renderHappyPathHome() {
  const root = document.getElementById("happy-path-home");
  if (!root) return;
  if (happyPathState.teamId !== (activeTeamId || "")) {
    happyPathResetForTeam();
  }
  root.classList.remove("hidden");
  const members = state.members || [];
  if (!members.some((m) => m.id === happyPathState.memberId)) {
    const previous = happyPathState.memberId;
    happyPathState.memberId = members[0]?.id || "";
    if (previous !== happyPathState.memberId) {
      happyPathState.providerId = "";
      happyPathState.appId = "";
    }
  }
  const member = happyPathMember();
  if (member) {
    if (!happyPathState.providerId) {
      happyPathState.providerId = member.provider || teamSettingsSnapshot?.default_provider || "";
    }
    const apps = happyPathMemberAppIds(member);
    if (!happyPathState.appId && apps.length) {
      const firstCatalogApp = apps.find((id) => (catalogState.apps || []).some((a) => a.id === id));
      happyPathState.appId = firstCatalogApp || apps[0];
    }
  }
  happyPathEnsureCatalog();

  const memberAiReady = happyPathReadyForMember(member);
  const appReady = member ? happyPathAnyAppConnected(member) : false;
  const promptDone = Boolean(member && memberAiReady && appReady && happyPathPromptRan(member));
  if (member && happyPathState.appId) {
    void happyPathEnsureMemberConfig(member.id, happyPathState.appId);
  }

  const stepResults = [Boolean(member), memberAiReady, appReady, promptDone];
  const doneCount = stepResults.filter(Boolean).length;
  if (typeof onboardingTotals !== "undefined") {
    onboardingTotals.tryDone = doneCount;
    onboardingTotals.tryTotal = stepResults.length;
    if (typeof updateOnboardingTotalProgress === "function") updateOnboardingTotalProgress();
  }

  root.innerHTML = `<div class="hp-card">
    <div class="hp-grid">
      ${happyPathRenderMemberStep(member)}
      ${happyPathRenderProviderStep(member)}
      ${happyPathRenderAppStep(member)}
    </div>
    ${happyPathRenderValueStep(member, memberAiReady, appReady, promptDone)}
  </div>`;
  afterRenderTeamApps(root);
}

function happyPathHandleTeamAppConfigEvent(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return false;
  if (!target.closest("[data-team-app-validate]") && !target.closest("[data-save-team-app-config]")) {
    return false;
  }
  void handleTeamAppConfigClick(event, {
    onSaved: async (appId, result, message) => {
      const status = result?.configured || result?.secrets || null;
      if (status) teamSecretsSnapshot = status;
      const member = happyPathMember();
      if (member && appId) {
        try {
          await happyPathAssignApp(member, appId);
        } catch {
          // refresh below retries the member state
        }
      }
      toast(message || `${happyPathAppLabel(appId)} connected`);
      await refresh();
    },
  });
  return true;
}

async function happyPathConnectProvider() {
  const member = happyPathMember();
  const providerId = happyPathState.providerId;
  if (!member || !providerId || happyPathState.busy) return;
  const entry = happyPathProviderOptions().find((p) => p.id === providerId) || {
    id: providerId,
    label: providerId,
    requires_secret: true,
    secret: "",
    default_model: "auto",
  };
  happyPathState.busy = `provider:${providerId}`;
  renderHappyPathHome();
  try {
    let model = defaultModelForProvider(providerId);
    if (entry.requires_secret !== false) {
      if (!providerConfigured(providerId, teamSecretsSnapshot, teamSettingsSnapshot)) {
        const input = document.querySelector("[data-hp-provider-key]");
        const key = String(input?.value || "").trim();
        if (!key) {
          toast(`Enter your ${entry.label || providerId} API key`, true);
          return;
        }
        const secretName = entry.secret;
        if (!secretName) throw new Error(`No secret name configured for ${entry.label || providerId}.`);
        const saved = await api("/api/team-settings/secrets", {
          method: "PUT",
          body: JSON.stringify({ [secretName]: key }),
        });
        const status = saved?.configured || { ...(teamSecretsSnapshot || {}), [secretName]: true };
        teamSecretsSnapshot = status;
        if (!providerConfigured(providerId, teamSecretsSnapshot, teamSettingsSnapshot)) {
          throw new Error(`${entry.label || providerId} still looks unconfigured after saving the key.`);
        }
      }
    } else if (providerId === "local" && !model) {
      const data = await api("/api/models?provider=local");
      model = data.models?.[0]?.id || "";
      if (!model) {
        throw new Error("No local models are available. Start a local model server or connect another provider.");
      }
    }
    if (!model) model = entry.default_model || "auto";
    const nextEnabled = new Set(teamEnabledProviders);
    nextEnabled.add(providerId);
    const currentDefault = teamSettingsSnapshot?.default_provider;
    const defaultProvider =
      currentDefault && nextEnabled.has(currentDefault) ? currentDefault : providerId;
    const payload = await api("/api/team-settings", {
      method: "PATCH",
      body: JSON.stringify({
        settings: {
          enabled_providers: [...nextEnabled],
          default_provider: defaultProvider,
        },
      }),
    });
    syncProviderRegistry(payload);
    teamSettingsSnapshot = payload.team?.settings || teamSettingsSnapshot;
    teamSecretsSnapshot = payload.secrets || teamSecretsSnapshot;
    teamEnabledProviders = new Set(payload.team?.settings?.enabled_providers || [...nextEnabled]);
    state.enabledProviders = payload.team?.settings?.enabled_providers || [...nextEnabled];
    if (payload.team?.settings?.enabled_apps) {
      state.enabledApps = payload.team.settings.enabled_apps;
      teamEnabledApps = new Set(payload.team.settings.enabled_apps);
    }
    await api(`/api/members/${encodeURIComponent(member.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ provider: providerId, model }),
    });
    happyPathState.providerId = providerId;
    toast(`${member.name} now uses ${entry.label || providerId} (${model})`);
    await refresh();
  } catch (err) {
    toast(err.message || "Could not connect the AI provider", true);
  } finally {
    happyPathState.busy = "";
    renderHappyPathHome();
  }
}

async function happyPathSelectApp(appId) {
  const member = happyPathMember();
  if (!member || !appId) return;
  happyPathState.appId = appId;
  renderHappyPathHome();
  await happyPathEnsureMemberConfig(member.id, appId);
}

async function happyPathAssignApp(member, appId) {
  const assigned = happyPathMemberAppIds(member).includes(appId);
  const enabled = teamEnabledApps.has(appId) || (state.enabledApps || []).includes(appId);
  if (assigned && enabled) return;
  if (!enabled) {
    const next = new Set(teamEnabledApps);
    next.add(appId);
    const payload = await api("/api/team-settings", {
      method: "PATCH",
      body: JSON.stringify({ settings: { enabled_apps: [...next] } }),
    });
    teamEnabledApps = new Set(payload.team?.settings?.enabled_apps || [...next]);
    teamSecretsSnapshot = payload.secrets || teamSecretsSnapshot;
    teamSettingsSnapshot = payload.team?.settings || teamSettingsSnapshot;
    state.enabledApps = payload.team?.settings?.enabled_apps || [...next];
    syncProviderRegistry(payload);
  }
  if (!assigned) {
    await loadCatalog();
    const item = (catalogState.apps || []).find((a) => a.id === appId) || {
      id: appId,
      tools: [],
      procedures: [],
    };
    await api(`/api/members/${encodeURIComponent(member.id)}/apps`, {
      method: "POST",
      body: JSON.stringify({
        app_id: appId,
        permissions: {
          tools: item.tools || [],
          procedures: item.procedures || [],
        },
      }),
    });
  }
}

async function happyPathConnectApp(appId) {
  const member = happyPathMember();
  if (!member || !appId || happyPathState.busy) return;
  const previousApp = happyPathState.appId;
  happyPathState.appId = appId;
  happyPathState.busy = `app:${appId}`;
  renderHappyPathHome();
  try {
    await happyPathAssignApp(member, appId);
    const key = happyPathMemberConfigKey(member.id, appId);
    delete happyPathState.memberAppConfig[key];
    delete happyPathState.configErrors[key];
    toast(`${happyPathAppLabel(appId)} connected to ${member.name}`);
    await refresh();
    await happyPathEnsureMemberConfig(member.id, appId);
  } catch (err) {
    happyPathState.appId = previousApp;
    toast(err.message || "Could not connect the app", true);
  } finally {
    happyPathState.busy = "";
    renderHappyPathHome();
  }
}

async function happyPathSaveMemberApp(appId) {
  const member = happyPathMember();
  if (!member || !appId || happyPathState.busy) return;
  const fieldsCfg = happyPathMemberFieldConfig(appId);
  if (!fieldsCfg) return;
  const card = document.querySelector(`[data-hp-member-config="${CSS.escape(appId)}"]`);
  const values = {};
  for (const field of fieldsCfg.fields || []) {
    const el = card?.querySelector(`[data-hp-field="${CSS.escape(field.key)}"]`);
    if (!el) continue;
    let raw = String(el.value ?? "");
    if (field.type === "password") {
      if (!raw.trim()) continue;
    } else if (field.trim !== false) {
      raw = raw.trim();
    }
    values[field.key] = raw;
  }
  happyPathState.busy = `member-app:${appId}`;
  renderHappyPathHome();
  try {
    const saved = await api(
      `/api/members/${encodeURIComponent(member.id)}/apps/${encodeURIComponent(appId)}`,
      {
        method: "PUT",
        body: JSON.stringify(values),
      },
    );
    happyPathState.memberAppConfig[happyPathMemberConfigKey(member.id, appId)] = saved;
    delete happyPathState.configErrors[happyPathMemberConfigKey(member.id, appId)];
    if (saved?.configured) {
      await happyPathAssignApp(member, appId);
      await refresh();
      toast(`${happyPathAppLabel(appId)} connected for ${member.name}`);
    } else {
      toast(`Saved ${happyPathAppLabel(appId)} settings — check the fields and try again`, true);
    }
  } catch (err) {
    toast(err.message || "Could not save app credentials", true);
  } finally {
    happyPathState.busy = "";
    renderHappyPathHome();
  }
}

function happyPathRunPrompt(item) {
  const member = happyPathMember();
  if (!member || !item) return;
  happyPathState.promptStarted = true;
  const key = happyPathPromptStorageKey();
  try {
    if (key) localStorage.setItem(key, "1");
  } catch {
    // ignore storage access errors
  }
  happyPathState.pendingPrompt = { memberId: member.id, prompt: item.prompt };
  resetMemberPromptPicker();
  navigate(teamHash(`/members/${encodeURIComponent(member.id)}/chat`));
}

function happyPathRunPendingPrompt(memberId) {
  const pending = happyPathState.pendingPrompt;
  if (!pending || pending.memberId !== memberId) return;
  happyPathState.pendingPrompt = null;
  resetMemberPromptPicker();
  requestAnimationFrame(() => {
    startChatFromHome(pending.prompt).catch((err) => toast(err.message, true));
  });
}

function happyPathHandleClick(event) {
  if (happyPathHandleTeamAppConfigEvent(event)) return;
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  if (target.closest("[data-hp-new-member]")) {
    openMemberWizard();
    return;
  }
  const providerBtn = target.closest("[data-hp-provider]");
  if (providerBtn) {
    happyPathState.providerId = providerBtn.getAttribute("data-hp-provider") || "";
    renderHappyPathHome();
    return;
  }
  if (target.closest("[data-hp-connect-provider]")) {
    void happyPathConnectProvider();
    return;
  }
  const connectAppBtn = target.closest("[data-hp-connect-app]");
  if (connectAppBtn) {
    const id = connectAppBtn.getAttribute("data-hp-connect-app") || "";
    if (id) void happyPathConnectApp(id);
    return;
  }
  const appBtn = target.closest("[data-hp-app]");
  if (appBtn) {
    const id = appBtn.getAttribute("data-hp-app") || "";
    if (id) void happyPathSelectApp(id);
    return;
  }
  const saveMemberAppBtn = target.closest("[data-hp-save-member-app]");
  if (saveMemberAppBtn) {
    void happyPathSaveMemberApp(saveMemberAppBtn.getAttribute("data-hp-save-member-app") || "");
    return;
  }
  const promptBtn = target.closest("[data-hp-prompt-id]");
  if (promptBtn) {
    const id = promptBtn.getAttribute("data-hp-prompt-id") || "";
    const item =
      typeof MEMBER_PROACTIVITY_PROMPTS !== "undefined"
        ? MEMBER_PROACTIVITY_PROMPTS.find((entry) => entry.id === id)
        : null;
    if (item) happyPathRunPrompt(item);
    return;
  }
  if (target.closest("[data-hp-open-chat]")) {
    const member = happyPathMember();
    if (!member) return;
    resetMemberPromptPicker();
    navigate(teamHash(`/members/${encodeURIComponent(member.id)}/chat`));
  }
}

function initHappyPathHome() {
  const root = document.getElementById("happy-path-home");
  if (!root) return;
  root.addEventListener("click", happyPathHandleClick);
  root.addEventListener("change", (event) => {
    const select = event.target instanceof Element ? event.target.closest("[data-hp-member-select]") : null;
    if (!select) return;
    happyPathState.memberId = select.value || "";
    happyPathState.providerId = "";
    happyPathState.appId = "";
    renderHappyPathHome();
  });
  root.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest("[data-hp-provider-key]")) {
      event.preventDefault();
      void happyPathConnectProvider();
    }
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initHappyPathHome, { once: true });
} else {
  initHappyPathHome();
}

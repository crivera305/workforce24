// 15-refresh-and-admin-bindings.js — App refresh/health, skill markdown search, and event bindings for admin/wizard/team settings. (source lines 10049-11033; concatenated in filename order into /app.js)
async function refresh() {
  if (!teamRouteFromHash()) {
    await refreshAdmin();
    return;
  }
  await refreshTeam();
}

async function checkHealth() {
  if (!healthEl) return;
  try {
    await api("/api/health");
    healthEl.textContent = "online";
    healthEl.classList.add("ok");
    healthEl.classList.remove("bad");
  } catch {
    healthEl.textContent = "offline";
    healthEl.classList.add("bad");
    healthEl.classList.remove("ok");
  }
}

document.getElementById("team-user-add-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const fd = new FormData(event.target);
  try {
    const payload = await api("/api/team-settings/users", {
      method: "POST",
      body: JSON.stringify({
        name: String(fd.get("name") || "").trim(),
        email: String(fd.get("email") || "").trim(),
        role: String(fd.get("role") || "member"),
      }),
    });
    event.target.reset();
    renderTeamUsers(payload.users || []);
    toast(`Added ${payload.user.email}`);
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("team-users-list")?.addEventListener("change", async (event) => {
  const select = event.target.closest("[data-team-user-role]");
  if (!select) return;
  const userId = select.dataset.teamUserRole;
  select.disabled = true;
  try {
    const payload = await api(`/api/team-settings/users/${encodeURIComponent(userId)}`, {
      method: "PATCH",
      body: JSON.stringify({ role: select.value }),
    });
    renderTeamUsers(payload.users || []);
    toast("User role updated");
  } catch (err) {
    toast(err.message, true);
    await showTeamSettings("users");
  } finally {
    select.disabled = false;
  }
});

document.getElementById("team-users-list")?.addEventListener("click", async (event) => {
  const btn = event.target.closest("[data-remove-team-user]");
  if (!btn) return;
  const userId = btn.dataset.removeTeamUser;
  btn.disabled = true;
  try {
    const payload = await api(`/api/team-settings/users/${encodeURIComponent(userId)}`, {
      method: "DELETE",
    });
    renderTeamUsers(payload.users || []);
    toast("User removed");
  } catch (err) {
    toast(err.message, true);
    btn.disabled = false;
  }
});

document.getElementById("admin-home-btn")?.addEventListener("click", () => {
  navigate("/admin");
});

document.getElementById("admin-view").addEventListener("click", (event) => {
  const link = event.target.closest("[data-admin-link]");
  if (!link) return;
  const section = link.dataset.adminLink;
  navigate(section === "home" ? "/admin" : `/admin/${section}`);
});

document.getElementById("back-home").addEventListener("click", () => {
  navigate(teamHash(memberBasePath()));
});


document.getElementById("new-team-btn").addEventListener("click", () => {
  const form = document.getElementById("new-team-form");
  const opening = form.classList.contains("hidden");
  resetTeamForm();
  form.classList.toggle("hidden", !opening);
  if (opening) document.getElementById("new-team-name").focus();
});

document.getElementById("cancel-new-team").addEventListener("click", () => {
  document.getElementById("new-team-form").classList.add("hidden");
  resetTeamForm();
});

document.getElementById("new-team-name").addEventListener("input", (event) => {
  const idEl = document.getElementById("new-team-id");
  if (idEl.disabled || idEl.dataset.touched === "1") return;
  idEl.value = event.target.value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
});

document.getElementById("new-team-id").addEventListener("input", (event) => {
  event.target.dataset.touched = "1";
});

document.getElementById("new-team-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const fd = new FormData(form);
  const editingId = String(fd.get("editing_id") || "").trim();
  const id = String(fd.get("id") || editingId || "").trim();
  const payload = {
    name: String(fd.get("name") || "").trim(),
    description: String(fd.get("description") || "").trim(),
  };
  try {
    if (editingId) {
      await api(`/api/team/${encodeURIComponent(editingId)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      toast("Team updated");
      form.classList.add("hidden");
      resetTeamForm();
      await refreshAdmin("home");
      return;
    }
    await api("/api/team", {
      method: "POST",
      body: JSON.stringify({ id, ...payload }),
    });
    form.classList.add("hidden");
    resetTeamForm();
    toast(`Created ${id}`);
    navigate(`/team/${encodeURIComponent(id)}`);
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("admin-teams").addEventListener("click", async (event) => {
  const openBtn = event.target.closest("[data-open-team]");
  if (openBtn) {
    navigate(`/team/${encodeURIComponent(openBtn.dataset.openTeam)}`);
    return;
  }
  const editBtn = event.target.closest("[data-edit-team]");
  if (editBtn) {
    const team = teamList.find((item) => item.id === editBtn.dataset.editTeam);
    if (team) openTeamEditor(team);
    return;
  }
  const deleteBtn = event.target.closest("[data-delete-team]");
  if (!deleteBtn) return;
  const teamId = deleteBtn.dataset.deleteTeam;
  if (!confirm(`Delete team "${teamId}"? This removes its config, chats, and executions.`)) {
    return;
  }
  try {
    await api(`/api/team/${encodeURIComponent(teamId)}`, { method: "DELETE" });
    toast(`Deleted ${teamId}`);
    await refreshAdmin("home");
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("new-member-template-btn").addEventListener("click", () => {
  const form = document.getElementById("member-template-form");
  const opening = form.classList.contains("hidden");
  resetMemberTemplateForm();
  form.classList.toggle("hidden", !opening);
  if (opening) form.elements.name.focus();
});

document.getElementById("cancel-member-template-form").addEventListener("click", () => {
  document.getElementById("member-template-form").classList.add("hidden");
  resetMemberTemplateForm();
});

document.getElementById("member-template-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const fd = new FormData(form);
  const editingId = String(fd.get("editing_id") || "").trim();
  const name = String(fd.get("name") || "").trim();
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const id = editingId || slug || `template-${Date.now()}`;
  const payload = {
    name,
    description: String(fd.get("description") || "").trim(),
    instructions: String(fd.get("instructions") || ""),
    skills: [],
  };
  try {
    if (editingId) {
      await api(`/api/catalog/members/${encodeURIComponent(editingId)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      toast("Template updated");
    } else {
      await api("/api/catalog/members", {
        method: "POST",
        body: JSON.stringify({ id, ...payload }),
      });
      toast(`Created ${id}`);
    }
    form.classList.add("hidden");
    resetMemberTemplateForm();
    await refreshAdmin("members");
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("admin-members").addEventListener("click", async (event) => {
  const editBtn = event.target.closest("[data-edit-member-template]");
  if (editBtn) {
    const member = (catalogState.member_templates || []).find(
      (item) => item.id === editBtn.dataset.editMemberTemplate,
    );
    if (member) openMemberTemplateEditor(member);
    return;
  }
  const deleteBtn = event.target.closest("[data-delete-member-template]");
  if (!deleteBtn) return;
  const id = deleteBtn.dataset.deleteMemberTemplate;
  if (!confirm(`Delete member template "${id}"?`)) return;
  try {
    await api(`/api/catalog/members/${encodeURIComponent(id)}`, { method: "DELETE" });
    toast(`Deleted ${id}`);
    await refreshAdmin("members");
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("new-skill-btn").addEventListener("click", () => {
  const form = document.getElementById("skill-form");
  const opening = form.classList.contains("hidden");
  resetSkillForm();
  form.classList.toggle("hidden", !opening);
  if (opening) form.elements.name.focus();
});

document.getElementById("cancel-skill-form").addEventListener("click", () => {
  document.getElementById("skill-form").classList.add("hidden");
  resetSkillForm();
});

document.getElementById("skill-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const fd = new FormData(form);
  const editingId = String(fd.get("editing_id") || "").trim();
  const id = String(fd.get("id") || editingId || "").trim();
  const payload = {
    name: String(fd.get("name") || "").trim(),
    description: String(fd.get("description") || "").trim(),
    software: parseCsv(fd.get("software")),
    tools: parseCsv(fd.get("tools")),
    procedures: parseCsv(fd.get("procedures")),
  };
  try {
    if (editingId) {
      await api(`/api/catalog/apps/${encodeURIComponent(editingId)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      toast("App updated");
    } else {
      await api("/api/catalog/apps", {
        method: "POST",
        body: JSON.stringify({ id, ...payload }),
      });
      toast(`Created ${id}`);
    }
    form.classList.add("hidden");
    resetSkillForm();
    await refreshAdmin("apps");
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("admin-skills").addEventListener("click", async (event) => {
  const editBtn = event.target.closest("[data-edit-skill]");
  if (editBtn) {
    const skill = (catalogState.apps || []).find((item) => item.id === editBtn.dataset.editSkill);
    if (skill) openSkillEditor(skill);
    return;
  }
  const deleteBtn = event.target.closest("[data-delete-skill]");
  if (!deleteBtn) return;
  const id = deleteBtn.dataset.deleteSkill;
  if (!confirm(`Delete app "${id}"?`)) return;
  try {
    await api(`/api/catalog/apps/${encodeURIComponent(id)}`, { method: "DELETE" });
    toast(`Deleted ${id}`);
    await refreshAdmin("apps");
  } catch (err) {
    toast(err.message, true);
  }
});


document.getElementById("skillmd-search-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const q = String(new FormData(event.currentTarget).get("q") || "").trim();
  if (q) await runSkillMdSearch(q);
});

document.getElementById("skillmd-clear")?.addEventListener("click", () => {
  const input = document.getElementById("skillmd-query");
  if (input) input.value = "";
  const box = document.getElementById("skillmd-results");
  if (box) box.innerHTML = "";
});

document.getElementById("admin-skills-filter")?.addEventListener("input", () => {
  renderAdminSkills();
});

document.getElementById("team-apps-marketplace-link")?.addEventListener("click", (event) => {
  event.preventDefault();
  navigate(workspaceHashFor("/apps/install"));
});

document.getElementById("admin-skillmd-filter")?.addEventListener("input", () => {
  renderAdminSkills();
});

document.getElementById("admin-skillmd-list")?.addEventListener("click", async (event) => {
  const btn = event.target.closest("[data-delete-skillmd]");
  if (!btn) return;
  const id = btn.dataset.deleteSkillmd;
  if (!confirm(`Remove skill "${id}"?`)) return;
  try {
    await api(`/api/catalog/skills/${encodeURIComponent(id)}`, { method: "DELETE" });
    toast(`Removed ${id}`);
    await refreshAdmin("skills");
  } catch (err) {
    toast(err.message, true);
  }
});

async function runSkillMdSearch(q) {
  const box = document.getElementById("skillmd-results");
  box.innerHTML = `<p class="meta">Searching SkillMD…</p>`;
  try {
    const limit = Number(document.getElementById("skillmd-limit")?.value || 10);
    const verifiedOnly = Boolean(document.getElementById("skillmd-verified-only")?.checked);
    const payload = await api(`/api/catalog/skillmd/search?q=${encodeURIComponent(q)}&limit=${encodeURIComponent(limit)}`);
    const results = (payload.results || []).filter((r) => !verifiedOnly || r.verified);
    renderSkillMdResults(results);
  } catch (err) {
    box.innerHTML = `<p class="empty">${escapeHtml(err.message)}</p>`;
  }
}

function renderSkillMdResults(results) {
  const box = document.getElementById("skillmd-results");
  if (!results.length) {
    box.innerHTML = `<p class="empty">No SkillMD skills matched that search.</p>`;
    return;
  }
  box.innerHTML = results
    .map(
      (skill) => `
      <article class="item admin-dense-row">
        <div class="admin-dense-main">
          <div class="item-title">
            <strong>${escapeHtml(skill.title)}</strong>
            <span class="meta mono">${escapeHtml(skill.slug)}</span>
            ${skill.verified ? `<span class="badge running">verified</span>` : ""}
            ${skill.category ? `<span class="badge">${escapeHtml(skill.category)}</span>` : ""}
            ${skill.imported_as ? `<span class="badge">imported</span>` : ""}
          </div>
          <p class="meta">${escapeHtml(skill.description || "No description")}</p>
        </div>
        <div class="crud-actions">
          ${
            skill.imported_as
              ? `<span class="meta mono">${escapeHtml(skill.imported_as)}</span>`
              : `<button type="button" class="primary compact-btn" data-skillmd-import="${escapeHtml(skill.slug)}">Import</button>`
          }
        </div>
      </article>`,
    )
    .join("");
}

document.getElementById("skillmd-results").addEventListener("click", async (event) => {
  const btn = event.target.closest("[data-skillmd-import]");
  if (!btn) return;
  const slug = btn.dataset.skillmdImport;
  btn.disabled = true;
  btn.textContent = "Importing…";
  try {
    const result = await api("/api/catalog/skillmd/import", {
      method: "POST",
      body: JSON.stringify({ slug }),
    });
    toast(`Imported ${result.skill.name} (${result.source.license})`);
    await refreshAdmin("skills");
    await runSkillMdSearch(document.getElementById("skillmd-query").value.trim());
  } catch (err) {
    toast(err.message, true);
    btn.disabled = false;
    btn.textContent = "Import";
  }
});

document.getElementById("team-enabled-skills")?.addEventListener("change", async (event) => {
  const toggle = event.target.closest("[data-toggle-team-skill]");
  if (!toggle) return;
  const skillId = toggle.dataset.toggleTeamSkill;
  const enabled = toggle.checked;
  toggle.disabled = true;
  try {
    await setTeamSkillEnabled(skillId, enabled);
  } catch (err) {
    toggle.checked = !enabled;
    toast(err.message, true);
  } finally {
    toggle.disabled = false;
  }
});

document.getElementById("detail-skillmd-skills")?.addEventListener("change", async (event) => {
  const toggle = event.target.closest("[data-toggle-skill]");
  if (!toggle) return;
  const skillId = toggle.dataset.toggleSkill;
  const enabled = toggle.checked;
  toggle.disabled = true;
  try {
    await setMemberSkillEnabled(skillId, enabled);
  } catch (err) {
    toggle.checked = !enabled;
    toast(err.message, true);
  } finally {
    toggle.disabled = false;
  }
});

document.getElementById("team-enabled-apps").addEventListener("click", async (event) => {
  const settingsBtn = event.target.closest("[data-open-team-app-settings]");
  if (settingsBtn) {
    event.preventDefault();
    const skillId = settingsBtn.dataset.openTeamAppSettings;
    const card = settingsBtn.closest("[data-team-app-id]");
    const panel = card?.querySelector(`[data-team-app-settings="${skillId}"]`);
    if (!panel) return;
    const opening = !panel.classList.contains("is-open");
    panel.classList.toggle("is-open", opening);
    panel.toggleAttribute("hidden", !opening);
    settingsBtn.classList.toggle("is-active", opening);
    settingsBtn.setAttribute("aria-expanded", opening ? "true" : "false");
    card?.classList.toggle("is-config-open", opening);
    if (opening) openTeamAppSettingsIds.add(skillId);
    else openTeamAppSettingsIds.delete(skillId);
    return;
  }

  await handleTeamAppConfigClick(event, {
    onSaved: async (skillId, secrets, toastLabel) => {
      const teamPayload = await api("/api/team-settings");
      teamSecretsSnapshot = secrets.configured || teamPayload.secrets || {};
      openTeamAppSettingsIds.add(skillId);
      renderTeamEnabledApps(
        teamPayload.team?.settings?.enabled_apps || [...teamEnabledApps],
        teamSecretsSnapshot,
        teamPayload.team?.settings?.enabled_skills || [...teamEnabledSkills],
      );
      toast(toastLabel);
      await refresh();
    },
  });
});

document.getElementById("team-enabled-apps").addEventListener("change", async (event) => {
  const toggle = event.target.closest("[data-toggle-team-app]");
  if (!toggle || teamAppToggleBusy) return;
  const skillId = toggle.dataset.toggleTeamApp;
  const enabled = toggle.checked;
  teamAppToggleBusy = true;
  toggle.disabled = true;
  try {
    await setTeamAppEnabled(skillId, enabled);
  } catch (err) {
    toggle.checked = !enabled;
    toast(err.message, true);
  } finally {
    teamAppToggleBusy = false;
    toggle.disabled = false;
  }
});

document.getElementById("team-profile-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const fd = new FormData(event.currentTarget);
  const usable = usableTeamProviders();
  if (!usable.length) {
    toast("Enable and configure at least one provider first", true);
    return;
  }
  const defaultProvider = String(fd.get("default_provider") || usable[0].id);
  if (!usable.some((p) => p.id === defaultProvider)) {
    toast("Default provider must be enabled and configured", true);
    return;
  }
  try {
    const payload = await api("/api/team-settings", {
      method: "PATCH",
      body: JSON.stringify({
        name: String(fd.get("name") || "").trim(),
        description: String(fd.get("description") || "").trim(),
        settings: {
          default_provider: defaultProvider,
        },
      }),
    });
    renderTeamSettings(payload);
    toast("Team settings saved");
    await refresh();
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("team-providers-list").addEventListener("click", async (event) => {
  const testLocalBtn = event.target.closest("[data-test-team-local]");
  if (testLocalBtn) {
    event.preventDefault();
    const panel = testLocalBtn.closest("[data-team-provider-config='local']");
    const backend = testLocalBtn.dataset.localBackend === "splash" ? "splash" : "lmstudio";
    const baseUrl =
      backend === "splash"
        ? String(panel?.querySelector("[data-team-local-splash-base]")?.value || "").trim()
        : String(panel?.querySelector("[data-team-local-base]")?.value || "").trim();
    const apiKey = String(panel?.querySelector("[data-team-local-key]")?.value || "");
    const statusEl =
      backend === "splash"
        ? panel?.querySelector("[data-team-local-splash-test-status]")
        : panel?.querySelector("[data-team-local-test-status]");
    testLocalBtn.disabled = true;
    if (statusEl) {
      statusEl.classList.remove("hidden");
      statusEl.textContent = "Testing connection…";
    }
    try {
      const result = await api("/api/team-settings/providers/local/test", {
        method: "POST",
        body: JSON.stringify({ base_url: baseUrl, api_key: apiKey, backend }),
      });
      if (result.ok) {
        const preview = (result.models || []).slice(0, 4).join(", ");
        const more = result.count > 4 ? ` (+${result.count - 4} more)` : "";
        const msg = result.count
          ? `Connected — ${result.count} model${result.count === 1 ? "" : "s"} available: ${preview}${more}`
          : "Connected, but no models are currently loaded on this server.";
        if (statusEl) statusEl.textContent = msg;
        toast(result.count ? `Connected (${result.count} models found)` : "Connected (0 models loaded)");
      } else {
        if (statusEl) statusEl.textContent = result.error || "Connection failed.";
        toast(result.error || "Connection failed", true);
      }
    } catch (err) {
      if (statusEl) statusEl.textContent = err.message;
      toast(err.message, true);
    } finally {
      testLocalBtn.disabled = false;
    }
    return;
  }

  const settingsBtn = event.target.closest("[data-open-team-provider-settings]");
  if (settingsBtn) {
    event.preventDefault();
    const providerId = settingsBtn.dataset.openTeamProviderSettings;
    const card = settingsBtn.closest("[data-team-provider-id]");
    const panel = card?.querySelector(`[data-team-provider-settings="${providerId}"]`);
    if (!panel) return;
    const opening = !panel.classList.contains("is-open");
    panel.classList.toggle("is-open", opening);
    panel.toggleAttribute("hidden", !opening);
    settingsBtn.classList.toggle("is-active", opening);
    settingsBtn.setAttribute("aria-expanded", opening ? "true" : "false");
    card?.classList.toggle("is-config-open", opening);
    if (opening) openTeamProviderSettingsIds.add(providerId);
    else openTeamProviderSettingsIds.delete(providerId);
    if (opening && providerId === "cursor") {
      setCursorLoginUi({
        status: teamSecretsSnapshot.CURSOR_API_KEY ? "completed" : "idle",
        configured: Boolean(teamSecretsSnapshot.CURSOR_API_KEY),
      });
    }
    return;
  }

  if (event.target.closest("[data-cursor-login]")) {
    stopCursorLoginPoll();
    setCursorLoginUi({ status: "pending", configured: false });
    toast("Opening Cursor login…");
    try {
      const status = await api("/api/team-settings/cursor-login", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setCursorLoginUi(status);
      if (status.status === "completed" || status.configured) {
        const team = await api("/api/team-settings");
        openTeamProviderSettingsIds.add("cursor");
        renderTeamSettings(team);
        setCursorLoginUi(status);
        toast("Cursor API key saved");
        return;
      }
      if (status.loginUrl) {
        window.open(status.loginUrl, "_blank", "noopener,noreferrer");
      }
      await pollCursorLogin();
    } catch (err) {
      setCursorLoginUi({ status: "failed", error: err.message, configured: false });
      toast(err.message, true);
    }
    return;
  }

  if (event.target.closest("[data-cursor-import]")) {
    stopCursorLoginPoll();
    try {
      const status = await api("/api/team-settings/cursor-login", {
        method: "POST",
        body: JSON.stringify({ mode: "import" }),
      });
      if (!status.imported && !status.configured) {
        toast("No signed-in Cursor account found on this machine", true);
        setCursorLoginUi(status);
        return;
      }
      const team = await api("/api/team-settings");
      openTeamProviderSettingsIds.add("cursor");
      renderTeamSettings(team);
      setCursorLoginUi({ ...status, status: "completed" });
      toast("Imported Cursor login into team secrets");
    } catch (err) {
      toast(err.message, true);
    }
    return;
  }

  const saveBtn = event.target.closest("[data-save-team-provider-config]");
  if (!saveBtn) return;
  const providerId = saveBtn.dataset.saveTeamProviderConfig;
  const panel = saveBtn.closest("[data-team-provider-config]");
  saveBtn.disabled = true;
  try {
    let secretsBody = {};
    let settingsBody = {};
    let toastLabel = "Provider credentials saved";
    if (providerId === "cursor") {
      secretsBody = { CURSOR_API_KEY: String(panel?.querySelector("[data-team-cursor-key]")?.value || "") };
      toastLabel = "Cursor credentials saved";
    } else if (providerId === "openai") {
      secretsBody = { OPENAI_API_KEY: String(panel?.querySelector("[data-team-openai-key]")?.value || "") };
      settingsBody = {
        openai: { base_url: String(panel?.querySelector("[data-team-openai-base]")?.value || "").trim() },
      };
      toastLabel = "OpenAI credentials saved";
    } else if (providerId === "anthropic") {
      secretsBody = { ANTHROPIC_API_KEY: String(panel?.querySelector("[data-team-anthropic-key]")?.value || "") };
      settingsBody = {
        anthropic: { base_url: String(panel?.querySelector("[data-team-anthropic-base]")?.value || "").trim() },
      };
      toastLabel = "Anthropic credentials saved";
    } else if (providerId === "local") {
      secretsBody = { LOCAL_API_KEY: String(panel?.querySelector("[data-team-local-key]")?.value || "") };
      settingsBody = {
        local: {
          base_url: String(panel?.querySelector("[data-team-local-base]")?.value || "").trim(),
          default_model: String(panel?.querySelector("[data-team-local-default-model]")?.value || "").trim(),
          splash: {
            base_url: String(panel?.querySelector("[data-team-local-splash-base]")?.value || "").trim(),
            default_model: String(
              panel?.querySelector("[data-team-local-splash-default-model]")?.value || "",
            ).trim(),
          },
        },
      };
      toastLabel = "Local provider settings saved";
    } else {
      return;
    }
    if (Object.keys(settingsBody).length) {
      await api("/api/team-settings", {
        method: "PATCH",
        body: JSON.stringify({ settings: settingsBody }),
      });
    }
    const secrets = await api("/api/team-settings/secrets", {
      method: "PUT",
      body: JSON.stringify(secretsBody),
    });
    const teamPayload = await api("/api/team-settings");
    openTeamProviderSettingsIds.add(providerId);
    renderTeamSettings({ ...teamPayload, secrets: secrets.configured || teamPayload.secrets });
    toast(toastLabel);
    await refresh();
  } catch (err) {
    toast(err.message, true);
  } finally {
    saveBtn.disabled = false;
  }
});

document.getElementById("team-providers-list").addEventListener("input", (event) => {
  const baseInput = event.target.closest("[data-team-local-base]");
  if (baseInput) {
    const panel = baseInput.closest("[data-team-provider-config='local']");
    const platformSelect = panel?.querySelector("[data-team-local-platform]");
    if (platformSelect) {
      const normalized = baseInput.value.trim().replace(/\/$/, "");
      const match = [...platformSelect.options].find((opt) => opt.dataset?.url === normalized);
      platformSelect.value = match ? match.value : "custom";
    }
    return;
  }
  const splashBaseInput = event.target.closest("[data-team-local-splash-base]");
  if (splashBaseInput) {
    const panel = splashBaseInput.closest("[data-team-provider-config='local']");
    const platformSelect = panel?.querySelector("[data-team-local-splash-platform]");
    if (platformSelect) {
      const normalized = splashBaseInput.value.trim().replace(/\/$/, "");
      const match = [...platformSelect.options].find((opt) => opt.dataset?.url === normalized);
      platformSelect.value = match ? match.value : "splash-custom";
    }
  }
});

document.getElementById("team-providers-list").addEventListener("change", async (event) => {
  const platformSelect = event.target.closest("[data-team-local-platform]");
  if (platformSelect) {
    const panel = platformSelect.closest("[data-team-provider-config='local']");
    const baseInput = panel?.querySelector("[data-team-local-base]");
    const selectedOption = platformSelect.options[platformSelect.selectedIndex];
    const presetUrl = selectedOption?.dataset?.url;
    if (baseInput && presetUrl) {
      baseInput.value = presetUrl;
    }
    return;
  }

  const splashPlatformSelect = event.target.closest("[data-team-local-splash-platform]");
  if (splashPlatformSelect) {
    const panel = splashPlatformSelect.closest("[data-team-provider-config='local']");
    const baseInput = panel?.querySelector("[data-team-local-splash-base]");
    const selectedOption = splashPlatformSelect.options[splashPlatformSelect.selectedIndex];
    const presetUrl = selectedOption?.dataset?.url;
    if (baseInput && presetUrl) {
      baseInput.value = presetUrl;
    }
    return;
  }

  const toggle = event.target.closest("[data-toggle-team-provider]");
  if (!toggle || teamProviderToggleBusy) return;
  const providerId = toggle.dataset.toggleTeamProvider;
  const enabled = toggle.checked;
  teamProviderToggleBusy = true;
  toggle.disabled = true;
  try {
    await setTeamProviderEnabled(providerId, enabled);
  } catch (err) {
    toggle.checked = !enabled;
    toast(err.message, true);
  } finally {
    teamProviderToggleBusy = false;
    toggle.disabled = false;
  }
});

document.getElementById("toggle-member-form")?.addEventListener("click", () => {
  openMemberWizard();
});
document.getElementById("cancel-member-form")?.addEventListener("click", () => {
  closeMemberWizard();
});
document.getElementById("back-from-new-member")?.addEventListener("click", () => {
  closeMemberWizard();
});

document.getElementById("toggle-task-form")?.addEventListener("click", () => {
  syncTaskSelects();
  taskForm?.classList.remove("hidden");
});
document.getElementById("cancel-task-form")?.addEventListener("click", () => {
  taskForm?.classList.add("hidden");
  taskForm?.reset();
});

mwEls.roleGrid?.addEventListener("click", (event) => {
  const groupBtn = event.target.closest("[data-mw-role-group]");
  if (groupBtn) {
    memberWizardState.roleGroupId = groupBtn.dataset.mwRoleGroup || null;
    memberWizardState.roleChosen = false;
    memberWizardState.roleId = "";
    // Custom group only has blank — select it immediately.
    if (memberWizardState.roleGroupId === "custom") {
      memberWizardState.roleChosen = true;
      memberWizardState.roleId = "";
      applyMemberWizardRoleDefaults("");
    }
    renderMemberWizard();
    return;
  }
  const btn = event.target.closest("[data-mw-role]");
  if (!btn) return;
  memberWizardState.roleChosen = true;
  memberWizardState.roleId = btn.dataset.mwRole || "";
  applyMemberWizardRoleDefaults(memberWizardState.roleId);
  renderMemberWizard();
});

mwEls.roleGroupBar?.addEventListener("click", (event) => {
  if (!event.target.closest("[data-mw-change-group]")) return;
  memberWizardState.roleGroupId = null;
  memberWizardState.roleChosen = false;
  memberWizardState.roleId = "";
  renderMemberWizard();
});

mwEls.name?.addEventListener("input", () => {
  memberWizardState.name = mwEls.name.value;
  memberWizardState.nameFromRole = false;
  updateMemberWizardNav();
});

mwEls.description?.addEventListener("input", () => {
  memberWizardState.description = mwEls.description.value;
  memberWizardState.descriptionFromRole = false;
  updateMemberWizardNav();
});

mwEls.appGrid?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-mw-app]");
  if (!btn) return;
  const id = btn.dataset.mwApp;
  if (memberWizardState.apps.has(id)) memberWizardState.apps.delete(id);
  else memberWizardState.apps.add(id);
  renderMemberWizardApps();
});

mwEls.selectedSkills?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-mw-remove-skill]");
  if (!btn) return;
  memberWizardState.skills.delete(btn.dataset.mwRemoveSkill);
  renderMemberWizardSkills();
});

mwEls.skillSearch?.addEventListener("input", () => {
  renderMemberWizardSkillSuggestions(mwEls.skillSearch.value);
});

mwEls.skillSearch?.addEventListener("keydown", (event) => {
  const options = [
    ...mwEls.skillSuggestions.querySelectorAll(
      ".member-wizard-skill-suggestion[data-mw-add-skill], .member-wizard-skill-suggestion[data-mw-create-skill]",
    ),
  ];
  if (!options.length) {
    if (event.key === "Enter" && mwEls.skillSearch.value.trim().length >= 2) {
      event.preventDefault();
      void createAndAddMemberWizardSkill(mwEls.skillSearch.value);
    }
    return;
  }
  const activeIndex = options.findIndex((el) => el.classList.contains("is-active"));
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const next =
      event.key === "ArrowDown"
        ? (activeIndex + 1) % options.length
        : (activeIndex - 1 + options.length) % options.length;
    options.forEach((el, i) => el.classList.toggle("is-active", i === next));
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    const active = options[activeIndex >= 0 ? activeIndex : 0];
    if (active?.dataset.mwAddSkill) {
      void addMemberWizardSkill(active.dataset.mwAddSkill);
    } else if (active?.dataset.mwCreateSkill) {
      void createAndAddMemberWizardSkill(active.dataset.mwCreateSkill);
    }
    return;
  }
  if (event.key === "Escape") {
    renderMemberWizardSkillSuggestions("");
  }
});

mwEls.skillSuggestions?.addEventListener("click", (event) => {
  const createBtn = event.target.closest("[data-mw-create-skill]");
  if (createBtn) {
    void createAndAddMemberWizardSkill(createBtn.dataset.mwCreateSkill);
    return;
  }
  const btn = event.target.closest("[data-mw-add-skill]");
  if (!btn) return;
  void addMemberWizardSkill(btn.dataset.mwAddSkill);
});

document.addEventListener("click", (event) => {
  if (!mwEls.skillSearch || !mwEls.skillSuggestions) return;
  if (!mwEls.skillSearch.contains(event.target) && !mwEls.skillSuggestions.contains(event.target)) {
    mwEls.skillSuggestions.hidden = true;
    mwEls.skillSearch.setAttribute("aria-expanded", "false");
  }
});

mwEls.workflowFilterChips?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-mw-filter-app]");
  if (!btn) return;
  memberWizardState.workflowAppFilter = btn.dataset.mwFilterApp || null;
  renderMemberWizardWorkflows();
});

mwEls.workflowGrid?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-mw-workflow]");
  if (!btn) return;
  const id = btn.dataset.mwWorkflow;
  if (memberWizardState.workflows.has(id)) memberWizardState.workflows.delete(id);
  else memberWizardState.workflows.add(id);
  renderMemberWizardWorkflows();
});

mwEls.back?.addEventListener("click", () => goMemberWizard(-1));
mwEls.next?.addEventListener("click", () => goMemberWizard(1));

taskForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const fd = new FormData(taskForm);
  const delegate = String(fd.get("delegate_to") || "");
  try {
    await api("/api/tasks", {
      method: "POST",
      body: JSON.stringify({
        execution_id: fd.get("execution_id"),
        member_id: fd.get("member_id"),
        title: fd.get("title"),
        delegate_to: delegate || null,
        requested_by: delegate ? fd.get("member_id") : null,
      }),
    });
    taskForm.reset();
    taskForm.classList.add("hidden");
    toast("Task assigned");
    await refresh();
  } catch (err) {
    toast(err.message, true);
  }
});


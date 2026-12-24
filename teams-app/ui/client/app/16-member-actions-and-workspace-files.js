// 16-member-actions-and-workspace-files.js — Duplicate member, instruction editor, workspace file browser/preview, and delete dialogs. (source lines 11034-11875; concatenated in filename order into /app.js)
async function duplicateMemberById(sourceId) {
  const created = await api(`/api/members/${encodeURIComponent(sourceId)}/duplicate`, {
    method: "POST",
    body: "{}",
  });
  toast(`Duplicated as ${created.member.name}`);
  await refresh();
  navigate(teamHash(`${memberBasePath()}/${created.member.id}/settings`));
}

membersEl.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-open-member]");
  if (!btn) return;
  openMembersQuickView(btn.dataset.openMember);
});

document.getElementById("duplicate-member-btn").addEventListener("click", () => {
  if (!activeMemberId) return;
  duplicateMemberById(activeMemberId).catch((err) => toast(err.message, true));
});

document.getElementById("emp-exec-search")?.addEventListener("input", (event) => {
  memberExecFilters.search = String(event.target.value || "");
  renderMemberExecutions(memberExecutionsCache);
});

document.getElementById("emp-exec-status")?.addEventListener("change", (event) => {
  memberExecFilters.status = String(event.target.value || "");
  renderMemberExecutions(memberExecutionsCache);
});

document.getElementById("emp-exec-sort")?.addEventListener("change", (event) => {
  memberExecFilters.sort = String(event.target.value || "created_desc");
  renderMemberExecutions(memberExecutionsCache);
});

document.getElementById("emp-exec-clear")?.addEventListener("click", () => {
  memberExecFilters.search = "";
  memberExecFilters.status = "";
  memberExecFilters.sort = "created_desc";
  renderMemberExecutions(memberExecutionsCache);
});

document.getElementById("detail-executions")?.addEventListener("click", (event) => {
  const th = event.target.closest?.("[data-exec-sort-col]");
  if (!th) return;
  const col = th.getAttribute("data-exec-sort-col");
  const map = {
    created: memberExecFilters.sort === "created_desc" ? "created_asc" : "created_desc",
    updated: "updated_desc",
    duration: memberExecFilters.sort === "duration_desc" ? "duration_asc" : "duration_desc",
    cost: memberExecFilters.sort === "cost_desc" ? "cost_asc" : "cost_desc",
    status: "status",
    workflow: "workflow",
  };
  if (!map[col]) return;
  memberExecFilters.sort = map[col];
  renderMemberExecutions(memberExecutionsCache);
});

document.getElementById("member-logs-type-filter")?.addEventListener("change", (event) => {
  const value = String(event.target.value || "all");
  memberLogsTypeFilter = [
    "all",
    "from-members",
    "own",
    "action",
    "info",
    "error",
  ].includes(value)
    ? value
    : "all";
  renderMemberLogs(memberLogsCache, { force: true });
});

document.getElementById("member-logs-search")?.addEventListener("input", (event) => {
  memberLogsSearch = String(event.target.value || "");
  renderMemberLogs(memberLogsCache, { force: true });
});

document.getElementById("member-logs-clear")?.addEventListener("click", () => {
  memberLogsSearch = "";
  memberLogsTypeFilter = "all";
  renderMemberLogs(memberLogsCache, { force: true });
});

document.getElementById("detail-logs")?.addEventListener("click", async (event) => {
  const toggle = event.target.closest?.("[data-log-toggle]");
  if (toggle) {
    const id = toggle.getAttribute("data-log-toggle");
    if (!id) return;
    if (memberLogsExpandedIds.has(id)) memberLogsExpandedIds.delete(id);
    else memberLogsExpandedIds.add(id);
    renderMemberLogs(memberLogsCache, { force: true });
    return;
  }
  const chatBtn = event.target.closest?.("[data-open-log-chat]");
  if (chatBtn && activeMemberId) {
    const chatId = chatBtn.getAttribute("data-open-log-chat");
    if (!chatId) return;
    try {
      await openMemberChatThread(chatId);
    } catch (err) {
      toast(err.message, true);
    }
  }
});

document.getElementById("detail-section-select").addEventListener("change", (event) => {
  if (!activeMemberId) return;
  const target = event.target.value;
  if (target === "chat") setMemberChatViewMode("home");
  navigate(teamHash(`${memberBasePath()}/${activeMemberId}/${target}`));
});

// On narrow screens the member sidebar becomes an off-canvas drawer toggled
// with `mobile-open`; on desktop it keeps the existing `collapsed` behavior.
var memberSidebarMobileQuery = window.matchMedia("(max-width: 900px)");

function isMemberSidebarDrawerMode() {
  return Boolean(memberSidebarMobileQuery?.matches);
}

function setMemberSidebarDrawerOpen(open, options = {}) {
  const sidebar = document.getElementById("mw-sidebar");
  const backdrop = document.getElementById("mw-sidebar-backdrop");
  const toggle = document.getElementById("mw-sidebar-toggle");
  if (!sidebar) return;
  const drawerMode = isMemberSidebarDrawerMode();
  const isOpen = drawerMode && Boolean(open);
  sidebar.classList.toggle("mobile-open", isOpen);
  backdrop?.classList.toggle("is-open", isOpen);
  if (drawerMode) {
    sidebar.setAttribute("aria-hidden", String(!isOpen));
  } else {
    sidebar.removeAttribute("aria-hidden");
  }
  toggle?.setAttribute(
    "aria-expanded",
    String(drawerMode ? isOpen : !sidebar.classList.contains("collapsed")),
  );
  document.body.classList.toggle("mw-sidebar-drawer-open", isOpen);
  if (isOpen && options.focusSearch) {
    setTimeout(() => document.getElementById("mw-sidebar-search")?.focus(), 60);
  }
}

function closeMemberSidebarDrawer() {
  if (!isMemberSidebarDrawerMode()) return;
  const sidebar = document.getElementById("mw-sidebar");
  if (sidebar?.classList.contains("mobile-open")) setMemberSidebarDrawerOpen(false);
}

function syncMemberSidebarForViewport() {
  const sidebar = document.getElementById("mw-sidebar");
  if (!sidebar) return;
  if (isMemberSidebarDrawerMode()) {
    sidebar.classList.remove("collapsed");
    setMemberSidebarDrawerOpen(false);
  } else {
    sidebar.classList.remove("mobile-open");
    sidebar.removeAttribute("aria-hidden");
    document.getElementById("mw-sidebar-backdrop")?.classList.remove("is-open");
    document.body.classList.remove("mw-sidebar-drawer-open");
    document
      .getElementById("mw-sidebar-toggle")
      ?.setAttribute("aria-expanded", String(!sidebar.classList.contains("collapsed")));
  }
}

memberSidebarMobileQuery.addEventListener?.("change", syncMemberSidebarForViewport);
syncMemberSidebarForViewport();

document.getElementById("mw-sidebar")?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-section-link]");
  if (!btn || !activeMemberId) return;
  const section = btn.dataset.sectionLink;
  if (section === "chat") {
    setMemberChatViewMode("home");
  }
  navigate(teamHash(`${memberBasePath()}/${activeMemberId}/${section}`));
  closeMemberSidebarDrawer();
});

document.getElementById("mw-sidebar-toggle")?.addEventListener("click", () => {
  const sidebar = document.getElementById("mw-sidebar");
  if (!sidebar) return;
  if (isMemberSidebarDrawerMode()) {
    setMemberSidebarDrawerOpen(!sidebar.classList.contains("mobile-open"));
  } else {
    sidebar.classList.toggle("collapsed");
    document
      .getElementById("mw-sidebar-toggle")
      ?.setAttribute("aria-expanded", String(!sidebar.classList.contains("collapsed")));
  }
});

document.getElementById("mw-sidebar-close")?.addEventListener("click", () => {
  setMemberSidebarDrawerOpen(false);
  document.getElementById("mw-sidebar-toggle")?.focus();
});

document.getElementById("mw-sidebar-backdrop")?.addEventListener("click", () => {
  setMemberSidebarDrawerOpen(false);
  document.getElementById("mw-sidebar-toggle")?.focus();
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !isMemberSidebarDrawerMode()) return;
  const sidebar = document.getElementById("mw-sidebar");
  if (!sidebar?.classList.contains("mobile-open")) return;
  event.preventDefault();
  setMemberSidebarDrawerOpen(false);
  document.getElementById("mw-sidebar-toggle")?.focus();
});

document.getElementById("mw-more-toggle")?.addEventListener("click", () => {
  const panel = document.getElementById("mw-more-panel");
  const toggle = document.getElementById("mw-more-toggle");
  if (!panel || !toggle) return;
  const isOpen = panel.classList.toggle("open");
  toggle.setAttribute("aria-expanded", String(isOpen));
});

document.getElementById("mw-sidebar-search")?.addEventListener("input", (event) => {
  memberSidebarSearch = event.target.value || "";
  renderChatList();
});

document.addEventListener("keydown", (event) => {
  if (
    (event.metaKey || event.ctrlKey) &&
    event.key.toLowerCase() === "k" &&
    !memberView.classList.contains("hidden")
  ) {
    event.preventDefault();
    if (isMemberSidebarDrawerMode()) {
      setMemberSidebarDrawerOpen(true, { focusSearch: true });
    } else {
      document.getElementById("mw-sidebar")?.classList.remove("collapsed");
      document.getElementById("mw-sidebar-search")?.focus();
    }
  }
});

document.getElementById("mw-topbar-new-chat-btn")?.addEventListener("click", () => {
  if (!activeMemberId) return;
  setMemberChatViewMode("home");
  if (activeMemberSection !== "chat") {
    navigate(teamHash(`${memberBasePath()}/${activeMemberId}/chat`));
  } else {
    syncMemberChatUrl(null);
  }
  setTimeout(() => document.getElementById("mw-hero-input")?.focus(), 40);
});

document.getElementById("mw-topbar-history-btn")?.addEventListener("click", () => {
  if (!activeMemberId) return;
  setMemberChatViewMode("home");
  if (activeMemberSection !== "chat") {
    navigate(teamHash(`${memberBasePath()}/${activeMemberId}/chat`));
  } else {
    syncMemberChatUrl(null);
  }
  setTimeout(() => {
    document.getElementById("mw-home-recent-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, 40);
});

document.getElementById("mw-topbar-settings-btn")?.addEventListener("click", () => {
  if (!activeMemberId) return;
  navigate(teamHash(`${memberBasePath()}/${activeMemberId}/settings`));
});

document.getElementById("mw-runtime-card")?.addEventListener("click", () => {
  if (!activeMemberId) return;
  const target = isTeamAdmin() ? "settings" : "workspace";
  navigate(teamHash(`${memberBasePath()}/${activeMemberId}/${target}`));
  closeMemberSidebarDrawer();
});

document.getElementById("mw-hero-apps-chip")?.addEventListener("click", () => {
  if (!activeMemberId) return;
  navigate(teamHash(`${memberBasePath()}/${activeMemberId}/${isTeamAdmin() ? "apps" : "workspace"}`));
});

document.getElementById("mw-hero-model-chip")?.addEventListener("click", () => {
  if (!activeMemberId) return;
  navigate(teamHash(`${memberBasePath()}/${activeMemberId}/settings`));
});

document.getElementById("mw-callout-manage-apps")?.addEventListener("click", () => {
  if (!activeMemberId) return;
  navigate(teamHash(`${memberBasePath()}/${activeMemberId}/settings/apps`));
});

wireChatComposerAttachments("hero");

document.getElementById("mw-hero-input")?.addEventListener("input", () => {
  syncComposerSendReady(document.getElementById("mw-hero-input"), document.getElementById("mw-hero-send"));
});

document.getElementById("mw-hero-input")?.addEventListener("keydown", (event) => {
  if (handleMemberSlashMenuKeydown(event)) return;
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    document.getElementById("mw-hero-form")?.requestSubmit();
  }
});

document.getElementById("mw-hero-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (typeof memberDictationCancel === "function") memberDictationCancel();
  if (!activeMemberId || chatBusy) return;
  const input = document.getElementById("mw-hero-input");
  const raw = input?.value || "";
  const pending = chatPendingAttachments.hero.slice();
  if (!raw.trim() && !pending.length) {
    input?.focus();
    return;
  }
  if (pending.length) {
    try {
      await readyChatPendingAttachments("hero");
    } catch (err) {
      toast(err?.message || "Image upload failed", true);
      return;
    }
  }
  if (input) input.value = "";
  syncComposerSendReady(input, document.getElementById("mw-hero-send"));
  await startChatFromHome(raw, pending);
});

document.getElementById("mw-home-recent-list")?.addEventListener("click", async (event) => {
  if (event.target.closest("[data-delete-chat]")) {
    await handleMemberChatListClick(event);
    return;
  }
  const btn = event.target.closest("[data-open-chat]");
  if (!btn || !activeMemberId) return;
  try {
    await openMemberChatThread(btn.dataset.openChat);
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("create-provider")?.addEventListener("change", async (event) => {
  const provider = event.target.value || "cursor";
  try {
    await loadModelsForProvider(provider);
    fillModelSelect(document.getElementById("create-model"), defaultModelForProvider(provider), provider);
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("settings-provider").addEventListener("change", async (event) => {
  const provider = event.target.value || "cursor";
  const hint = document.getElementById("settings-provider-hint");
  if (hint) hint.textContent = providerHint(provider);
  try {
    await loadModelsForProvider(provider);
    fillModelSelect(document.getElementById("settings-model"), defaultModelForProvider(provider), provider);
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("member-settings-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!activeMemberId) return;
  const form = event.currentTarget;
  const saveBtns = Array.from(form.querySelectorAll(".member-settings-save"));
  const fd = new FormData(form);
  saveBtns.forEach((btn) => {
    btn.disabled = true;
    btn.textContent = "Saving…";
  });
  try {
    await api(`/api/members/${encodeURIComponent(activeMemberId)}`, {
      method: "PATCH",
      body: JSON.stringify({
        name: String(fd.get("name") || "").trim(),
        category: normalizeMemberCategory(fd.get("category"), "Operations"),
        language: normalizeMemberLanguage(fd.get("language")),
        provider: String(fd.get("provider") || "cursor").trim(),
        model: String(fd.get("model") || "auto").trim(),
        description: String(fd.get("description") || "").trim(),
        // Autonomous delegation is disabled for now; keep it off on every save.
        autonomous: false,
        memory_enabled: document.getElementById("settings-memory-enabled")?.checked !== false,
        voice: memberVoiceFormConfig(),
      }),
    });
    toast("Settings saved");
    await showMember(activeMemberId, memberSettingsTabPath(activeMemberSettingsTab));
    await refresh();
  } catch (err) {
    toast(err.message, true);
  } finally {
    saveBtns.forEach((btn) => {
      btn.disabled = false;
      btn.textContent = "Save settings";
    });
  }
});

const MEMBER_SETTINGS_TABS = ["general", "instructions", "apps", "ai", "memory", "voice"];

function normalizeMemberSettingsTab(tab) {
  return MEMBER_SETTINGS_TABS.includes(tab) ? tab : "general";
}

function memberSettingsTabPath(tab) {
  const active = normalizeMemberSettingsTab(tab);
  if (active === "instructions") return "instructions";
  if (active === "apps") return "settings/apps";
  if (active === "ai") return "settings/ai";
  if (active === "memory") return "settings/memory";
  if (active === "voice") return "settings/voice";
  return "settings";
}

function syncMemberSettingsTab(tab) {
  const active = normalizeMemberSettingsTab(tab);
  activeMemberSettingsTab = active;
  document.querySelectorAll("[data-member-settings-tab]").forEach((btn) => {
    const on = btn.getAttribute("data-member-settings-tab") === active;
    btn.classList.toggle("is-active", on);
    btn.setAttribute("aria-selected", on ? "true" : "false");
  });
  document.querySelectorAll("[data-member-settings-panel]").forEach((el) => {
    el.classList.toggle("hidden", el.getAttribute("data-member-settings-panel") !== active);
  });
}

document.querySelectorAll("[data-member-settings-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (!activeMemberId) return;
    const active = normalizeMemberSettingsTab(btn.getAttribute("data-member-settings-tab"));
    syncMemberSettingsTab(active);
    if (active === "apps") {
      renderMemberSkillToggles().catch((err) => toast(err.message, true));
    }
    navigate(teamHash(`${memberBasePath()}/${activeMemberId}/${memberSettingsTabPath(active)}`));
  });
});

function syncMemberInstructionEditor() {
  const isAgents = memberActiveInstructionFile === "agents_md";
  document.querySelectorAll("[data-instr-file]").forEach((btn) => {
    const active = btn.getAttribute("data-instr-file") === memberActiveInstructionFile;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  const field = document.getElementById("detail-instructions");
  if (field) {
    field.value = isAgents
      ? memberInstructionDocs.agents_md || ""
      : memberInstructionDocs.instructions || "";
  }
  const pathEl = document.getElementById("detail-instructions-path");
  if (pathEl) {
    pathEl.textContent = isAgents
      ? memberInstructionDocs.paths.agents_md
      : memberInstructionDocs.paths.instructions;
  }
  const saveBtn = document.getElementById("instructions-save");
  if (saveBtn) {
    saveBtn.textContent = isAgents ? "Save AGENTS.md" : "Save instructions.md";
  }
  const summaryEl = document.getElementById("detail-instructions-guidance-summary");
  if (summaryEl) {
    const pCount = memberInstructionDocs.policies.length;
    const rCount = memberInstructionDocs.rules.length;
    summaryEl.textContent =
      pCount || rCount
        ? `Loaded automatically: ${pCount} ${pCount === 1 ? "policy" : "policies"} · ${rCount} ${rCount === 1 ? "rule" : "rules"}`
        : "Drop *.md files in policies/ or rules/ to load them automatically";
  }
}

document.querySelectorAll("[data-instr-file]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const next = btn.getAttribute("data-instr-file") === "instructions" ? "instructions" : "agents_md";
    if (next === memberActiveInstructionFile) return;
    const field = document.getElementById("detail-instructions");
    if (field) {
      if (memberActiveInstructionFile === "agents_md") {
        memberInstructionDocs.agents_md = field.value;
      } else {
        memberInstructionDocs.instructions = field.value;
      }
    }
    memberActiveInstructionFile = next;
    syncMemberInstructionEditor();
  });
});

document.getElementById("member-instructions-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!activeMemberId) return;
  const saveBtn = document.getElementById("instructions-save");
  const field = document.getElementById("detail-instructions");
  const isAgents = memberActiveInstructionFile === "agents_md";
  const content = String(field?.value ?? "");
  saveBtn.disabled = true;
  saveBtn.textContent = "Saving…";
  try {
    await api(`/api/members/${encodeURIComponent(activeMemberId)}`, {
      method: "PATCH",
      body: JSON.stringify(isAgents ? { agents_md: content } : { instructions: content }),
    });
    toast(isAgents ? "AGENTS.md saved" : "instructions.md saved");
    await showMember(activeMemberId, "instructions");
  } catch (err) {
    toast(err.message, true);
  } finally {
    saveBtn.disabled = false;
    syncMemberInstructionEditor();
  }
});

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return d.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

const workspaceState = {
  memberId: null,
  files: [],
  total: 0,
  truncated: false,
  serverFiltered: false,
  query: "",
  searchTimer: null,
  selectedPath: "",
  selectedContent: "",
  /** "code" | "preview" — preview is for HTML files. */
  viewMode: "code",
  expandedDirs: new Set(),
  root: "",
  relativeRoot: "workspace",
};

function isWorkspaceHtmlFile(filePath) {
  return /\.html?$/i.test(String(filePath || ""));
}

function workspaceFileRawUrl(filePath) {
  return `/api/team/${encodeURIComponent(activeTeamId)}/members/${encodeURIComponent(activeMemberId)}/workspace/file?path=${encodeURIComponent(filePath)}&raw=1`;
}

function syncWorkspaceBlobTabs() {
  const codeTab = document.getElementById("workspace-blob-tab-code");
  const previewTab = document.getElementById("workspace-blob-tab-preview");
  const canPreview = Boolean(workspaceState.selectedPath) && isWorkspaceHtmlFile(workspaceState.selectedPath);
  if (!canPreview && workspaceState.viewMode === "preview") {
    workspaceState.viewMode = "code";
  }
  if (previewTab) {
    previewTab.hidden = !canPreview;
    previewTab.disabled = !canPreview;
  }
  const mode = workspaceState.viewMode === "preview" && canPreview ? "preview" : "code";
  workspaceState.viewMode = mode;
  codeTab?.classList.toggle("is-active", mode === "code");
  previewTab?.classList.toggle("is-active", mode === "preview");
  codeTab?.setAttribute("aria-selected", mode === "code" ? "true" : "false");
  previewTab?.setAttribute("aria-selected", mode === "preview" ? "true" : "false");
}

function applyWorkspaceFileView() {
  const previewContent = document.getElementById("workspace-preview-content");
  const previewMedia = document.getElementById("workspace-preview-media");
  if (!previewContent || !previewMedia) return;
  syncWorkspaceBlobTabs();
  const path = workspaceState.selectedPath;
  const showPreview = workspaceState.viewMode === "preview" && isWorkspaceHtmlFile(path);
  if (showPreview) {
    previewContent.classList.add("hidden");
    previewMedia.classList.remove("hidden");
    previewMedia.innerHTML = `<iframe
      src="${escapeHtml(workspaceFileRawUrl(path))}"
      title="Preview ${escapeHtml(path)}"
      class="workspace-preview-frame workspace-html-preview"
      sandbox="allow-scripts allow-forms allow-popups allow-modals"
    ></iframe>`;
    return;
  }
  previewMedia.innerHTML = "";
  previewMedia.classList.add("hidden");
  previewContent.classList.remove("hidden");
  if (workspaceState.selectedContent != null && path) {
    renderWorkspaceBlobContent(workspaceState.selectedContent, path);
  }
}

function setWorkspaceViewMode(mode) {
  const next = mode === "preview" ? "preview" : "code";
  if (!isWorkspaceHtmlFile(workspaceState.selectedPath) && next === "preview") return;
  workspaceState.viewMode = next;
  applyWorkspaceFileView();
}

function ensureWorkspaceDirsExpandedFor(path) {
  if (!path) return;
  const parts = path.split("/").filter(Boolean);
  let acc = "";
  for (let i = 0; i < parts.length - 1; i += 1) {
    acc = acc ? `${acc}/${parts[i]}` : parts[i];
    workspaceState.expandedDirs.add(acc);
  }
}

function renderWorkspaceTreeNodes(node, depth = 0) {
  const level = depth + 1;
  return sortedTeamTreeChildren(node)
    .map((child) => {
      if (child.kind === "dir") {
        const open = workspaceState.expandedDirs.has(child.path);
        return `
          <div class="gh-tree-group" role="group">
            <button type="button" class="gh-tree-item is-dir${open ? " is-open" : ""}" role="treeitem" aria-expanded="${open}" aria-level="${level}" data-workspace-toggle-dir="${escapeHtml(child.path)}" style="--level:${level}">
              <span class="gh-tree-spacer" aria-hidden="true"></span>
              <span class="gh-tree-toggle" aria-hidden="true">${GH_ICON_CHEVRON}</span>
              <span class="gh-tree-content">
                <span class="gh-tree-visual" aria-hidden="true">${GH_ICON_DIR}</span>
                <span class="gh-tree-label">${escapeHtml(child.name)}</span>
              </span>
            </button>
            ${open ? `<div class="gh-tree-children">${renderWorkspaceTreeNodes(child, depth + 1)}</div>` : ""}
          </div>`;
      }
      const selected = child.path === workspaceState.selectedPath;
      return `
        <button type="button" class="gh-tree-item is-file${selected ? " is-selected" : ""}" role="treeitem"${selected ? ' aria-current="true"' : ""} aria-selected="${selected}" aria-level="${level}" data-view-workspace-file="${escapeHtml(child.path)}" style="--level:${level}" title="${escapeHtml(child.path)}">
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

function renderWorkspaceFilePathCrumbs(filePath) {
  const el = document.getElementById("workspace-file-path-crumbs");
  if (!el) return;
  const repo = workspaceState.relativeRoot || "workspace";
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

function showWorkspacePreviewPlaceholder(message) {
  const previewCard = document.getElementById("workspace-file-preview-card");
  const previewMeta = document.getElementById("workspace-preview-meta");
  const previewContent = document.getElementById("workspace-preview-content");
  const previewMedia = document.getElementById("workspace-preview-media");
  const deleteBtn = document.getElementById("workspace-file-delete-btn");
  workspaceState.selectedPath = "";
  workspaceState.selectedContent = "";
  workspaceState.viewMode = "code";
  previewCard?.classList.remove("hidden");
  if (previewMeta) previewMeta.textContent = "";
  if (deleteBtn) deleteBtn.disabled = true;
  renderWorkspaceFilePathCrumbs("");
  syncWorkspaceBlobTabs();
  if (previewMedia) {
    previewMedia.innerHTML = "";
    previewMedia.classList.add("hidden");
  }
  if (previewContent) {
    previewContent.classList.remove("hidden");
    previewContent.innerHTML = `<div class="gh-files-empty">${escapeHtml(message || "Select a file to view its contents.")}</div>`;
  }
}

function renderWorkspaceBlobContent(content, filePath = "") {
  const previewContent = document.getElementById("workspace-preview-content");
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

function renderWorkspaceFilesList() {
  const listEl = document.getElementById("workspace-files-list");
  const countEl = document.getElementById("workspace-file-count");
  if (!listEl) return;

  const query = workspaceState.query.trim().toLowerCase();
  const visibleFiles =
    query && !workspaceState.truncated
      ? workspaceState.files.filter((f) => f.path.toLowerCase().includes(query))
      : workspaceState.files;

  if (countEl) countEl.textContent = String(visibleFiles.length);

  if (!visibleFiles.length) {
    listEl.innerHTML = query
      ? `<div class="gh-files-empty">No matching files</div>`
      : `<div class="gh-files-empty">No files in this workspace yet.</div>`;
    return;
  }

  if (query) {
    for (const f of visibleFiles) ensureWorkspaceDirsExpandedFor(f.path);
  }

  listEl.innerHTML = renderWorkspaceTreeNodes(buildTeamFileTree(visibleFiles));
}

function toggleWorkspaceDir(dirPath) {
  if (workspaceState.expandedDirs.has(dirPath)) workspaceState.expandedDirs.delete(dirPath);
  else workspaceState.expandedDirs.add(dirPath);
  renderWorkspaceFilesList();
}

async function loadMemberWorkspace(queryOverride) {
  if (!activeMemberId) return;
  const listEl = document.getElementById("workspace-files-list");
  const pathEl = document.getElementById("workspace-path-display");
  const relativeEl = document.getElementById("workspace-relative-root");
  const searchEl = document.getElementById("workspace-file-search");
  if (!listEl) return;

  if (workspaceState.memberId !== activeMemberId) {
    workspaceState.memberId = activeMemberId;
    workspaceState.query = "";
    workspaceState.selectedPath = "";
    workspaceState.selectedContent = "";
    workspaceState.expandedDirs = new Set();
    if (searchEl) searchEl.value = "";
  }
  if (typeof queryOverride === "string") {
    workspaceState.query = queryOverride;
  }

  listEl.innerHTML = `<div class="gh-files-empty">Loading files…</div>`;
  if (!workspaceState.selectedPath) showWorkspacePreviewPlaceholder("Loading…");

  try {
    const qs = workspaceState.query.trim()
      ? `?q=${encodeURIComponent(workspaceState.query.trim())}`
      : "";
    const res = await api(`/api/members/${encodeURIComponent(activeMemberId)}/workspace${qs}`);
    workspaceState.root = res.workspace || "";
    workspaceState.relativeRoot = "workspace";
    if (pathEl) pathEl.textContent = workspaceState.root;
    if (relativeEl) relativeEl.textContent = workspaceState.relativeRoot;
    workspaceState.files = res.files || [];
    workspaceState.total = typeof res.total === "number" ? res.total : workspaceState.files.length;
    workspaceState.truncated = Boolean(res.truncated);
    workspaceState.serverFiltered = Boolean(workspaceState.query.trim());

    if (workspaceState.expandedDirs.size === 0) {
      for (const f of workspaceState.files) {
        const slash = f.path.indexOf("/");
        if (slash > 0) workspaceState.expandedDirs.add(f.path.slice(0, slash));
      }
    }

    renderWorkspaceFilesList();

    if (workspaceState.selectedPath) {
      const stillThere = workspaceState.files.some((f) => f.path === workspaceState.selectedPath);
      if (stillThere) {
        await viewWorkspaceFile(workspaceState.selectedPath);
      } else {
        showWorkspacePreviewPlaceholder();
      }
    } else {
      showWorkspacePreviewPlaceholder();
    }
  } catch (err) {
    listEl.innerHTML = `<div class="gh-files-empty" style="color:#cf222e;">Could not load workspace: ${escapeHtml(err.message)}</div>`;
    showWorkspacePreviewPlaceholder("Could not load workspace.");
  }
}

async function viewWorkspaceFile(filePath) {
  if (!activeMemberId) return;
  const previewCard = document.getElementById("workspace-file-preview-card");
  const previewMeta = document.getElementById("workspace-preview-meta");
  const previewContent = document.getElementById("workspace-preview-content");
  const previewMedia = document.getElementById("workspace-preview-media");
  const deleteBtn = document.getElementById("workspace-file-delete-btn");
  if (!previewContent) return;

  const previousPath = workspaceState.selectedPath;
  workspaceState.selectedPath = filePath;
  // HTML opens in Preview by default; switching files keeps the user's last mode when both are HTML.
  if (isWorkspaceHtmlFile(filePath)) {
    if (!isWorkspaceHtmlFile(previousPath)) workspaceState.viewMode = "preview";
  } else {
    workspaceState.viewMode = "code";
  }
  ensureWorkspaceDirsExpandedFor(filePath);
  renderWorkspaceFilesList();
  renderWorkspaceFilePathCrumbs(filePath);
  syncWorkspaceBlobTabs();
  previewCard?.classList.remove("hidden");
  if (deleteBtn) deleteBtn.disabled = false;
  if (previewMeta) previewMeta.textContent = "Loading…";
  if (previewMedia) {
    previewMedia.innerHTML = "";
    previewMedia.classList.add("hidden");
  }
  previewContent.classList.remove("hidden");
  previewContent.innerHTML = `<div class="gh-files-empty">Loading…</div>`;

  const rawUrl = workspaceFileRawUrl(filePath);
  const isPdf = /\.pdf$/i.test(filePath);
  const isImage = /\.(png|jpe?g|gif|webp|svg)$/i.test(filePath);
  const isVideo = /\.(mp4|m4v|webm|mov)$/i.test(filePath);

  if (isPdf || isImage || isVideo) {
    workspaceState.selectedContent = "";
    workspaceState.viewMode = "code";
    syncWorkspaceBlobTabs();
    previewContent.classList.add("hidden");
    if (previewMedia) {
      previewMedia.classList.remove("hidden");
      if (previewMeta) {
        previewMeta.textContent = isPdf ? "PDF document" : isVideo ? "Video" : "Image";
      }
      previewMedia.innerHTML = isPdf
        ? `<iframe src="${escapeHtml(rawUrl)}" title="${escapeHtml(filePath)}" class="workspace-preview-frame"></iframe>`
        : isVideo
          ? `<video src="${escapeHtml(rawUrl)}" controls playsinline preload="metadata" class="workspace-preview-video" aria-label="${escapeHtml(filePath)}"></video>`
          : `<img src="${escapeHtml(rawUrl)}" alt="${escapeHtml(filePath)}" class="workspace-preview-image" />`;
    }
    return;
  }

  try {
    const res = await api(
      `/api/members/${encodeURIComponent(activeMemberId)}/workspace/file?path=${encodeURIComponent(filePath)}`,
    );
    const rawLines = (res.content || "").split("\n");
    const lineCount =
      rawLines.length > 1 && rawLines[rawLines.length - 1] === ""
        ? rawLines.length - 1
        : Math.max(rawLines.length, 1);
    workspaceState.selectedContent = res.content || "";
    if (previewMeta) {
      previewMeta.textContent = `${lineCount} lines (${lineCount} loc) · ${formatFileSize(res.size)}`;
    }
    applyWorkspaceFileView();
  } catch (err) {
    workspaceState.selectedContent = "";
    if (previewMeta) previewMeta.textContent = "Error";
    syncWorkspaceBlobTabs();
    previewMedia?.classList.add("hidden");
    previewContent.classList.remove("hidden");
    previewContent.innerHTML = `<div class="gh-files-empty" style="color:#cf222e;">Could not read file: ${escapeHtml(err.message)}</div>`;
  }
}

function openConfirmModal({ title, message, confirmLabel = "Confirm", danger = false }) {
  return new Promise((resolve) => {
    document.getElementById("confirm-modal-backdrop")?.remove();
    const backdrop = document.createElement("div");
    backdrop.id = "confirm-modal-backdrop";
    backdrop.className = "exec-modal-backdrop";
    backdrop.innerHTML = `
      <div class="exec-modal" role="dialog" aria-modal="true" aria-labelledby="confirm-modal-title" style="max-width:440px;">
        <div class="exec-modal-head">
          <h2 id="confirm-modal-title">${escapeHtml(title)}</h2>
          <button type="button" class="ghost" data-confirm-cancel>Close</button>
        </div>
        <p class="meta" style="margin:12px 0 20px;line-height:1.5;">${escapeHtml(message)}</p>
        <div class="form-actions" style="justify-content:flex-end;">
          <button type="button" class="ghost" data-confirm-cancel>Cancel</button>
          <button type="button" class="${danger ? "danger" : "primary"}" data-confirm-ok>${escapeHtml(confirmLabel)}</button>
        </div>
      </div>
    `;
    const finish = (accepted) => {
      window.removeEventListener("keydown", onKey);
      backdrop.remove();
      resolve(accepted);
    };
    const onKey = (e) => {
      if (e.key === "Escape") finish(false);
    };
    window.addEventListener("keydown", onKey);
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) finish(false);
    });
    backdrop.querySelectorAll("[data-confirm-cancel]").forEach((btn) => {
      btn.addEventListener("click", () => finish(false));
    });
    backdrop.querySelector("[data-confirm-ok]")?.addEventListener("click", () => finish(true));
    document.body.appendChild(backdrop);
    backdrop.querySelector("[data-confirm-ok]")?.focus();
  });
}

async function deleteWorkspaceFile(filePath) {
  if (!activeMemberId) return;
  const confirmed = await openConfirmModal({
    title: "Delete workspace file",
    message: `Are you sure you want to permanently delete "${filePath}" from this member's workspace?`,
    confirmLabel: "Delete file",
    danger: true,
  });
  if (!confirmed) return;
  try {
    await api(
      `/api/members/${encodeURIComponent(activeMemberId)}/workspace/file?path=${encodeURIComponent(filePath)}`,
      { method: "DELETE" },
    );
    toast(`Deleted ${filePath}`);
    if (workspaceState.selectedPath === filePath) {
      showWorkspacePreviewPlaceholder();
    }
    await loadMemberWorkspace();
  } catch (err) {
    toast(`Failed to delete file: ${err.message}`, true);
  }
}


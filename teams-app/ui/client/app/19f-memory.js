// 19f-memory.js — Team Memory workspace: two tiers (team + member), search, view, delete, and promote member memories to Team Memory.
const memState = {
  teamId: null,
  scope: "all",
  memberId: "",
  search: "",
  tab: "memories",
  listing: null,
  loading: false,
  selection: new Map(),
  usage: null,
  usageLoading: false,
  usageError: "",
  usageToken: 0,
  loadToken: 0,
  searchTimer: null,
};

function memEl(id) {
  return document.getElementById(id);
}

function memQ(params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `?${query}` : "";
}

function memSelectionKey(scope, memberId, id) {
  return `${scope}:${scope === "member" ? memberId || "" : ""}:${id}`;
}

function memSelectedEntries() {
  return [...memState.selection.values()];
}

function memTierBadgeHtml(entry) {
  if (entry.scope === "team") {
    return `<span class="kb-badge kb-badge-team">Team</span>`;
  }
  const label = entry.member_name || kbMemberName(entry.member_id);
  return `<span class="kb-badge kb-badge-member" title="Private to ${escapeHtml(label)}">Member</span>`;
}

function memAuthorHtml(entry) {
  const author = entry.author_name ? escapeHtml(entry.author_name) : "—";
  if (entry.scope !== "member") return author;
  const owner = escapeHtml(entry.member_name || kbMemberName(entry.member_id));
  return `${author}<div class="mem-row-sub meta">${owner}'s memory</div>`;
}

function memTagsHtml(tags) {
  const list = Array.isArray(tags) ? tags : [];
  if (!list.length) return "";
  return `<div class="mem-tags">${list
    .slice(0, 6)
    .map((tag) => `<span class="mem-tag">#${escapeHtml(tag)}</span>`)
    .join("")}</div>`;
}

function memSyncMembers() {
  const members = state.members || [];
  if (memState.memberId && !members.some((m) => m.id === memState.memberId)) {
    memState.memberId = "";
  }
  if (!memState.memberId && members.length) {
    memState.memberId = members[0].id;
  }
  kbPopulateMemberSelect(memEl("mem-member-select"), memState.memberId);
}

function showMemoryPage(options = {}) {
  const view = memEl("memory-view");
  if (!view) return;
  hideAllViews();
  view.classList.remove("hidden");
  setChromeMode("team");
  setWorkspaceNavActive("hs-nav-memory");
  stopMemberLogsPolling();

  const teamChanged = memState.teamId !== activeTeamId;
  if (teamChanged) {
    memState.teamId = activeTeamId;
    memState.scope = "all";
    memState.memberId = "";
    memState.search = "";
    memState.tab = "memories";
    memState.selection = new Map();
    memState.listing = null;
    memState.usage = null;
    memState.usageLoading = false;
    memState.usageError = "";
    memState.usageToken += 1;
    const searchInput = memEl("mem-search-input");
    if (searchInput) searchInput.value = "";
  }
  if (options.scope) memState.scope = options.scope;
  if (options.memberId) memState.memberId = options.memberId;

  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  activeWorkflowId = null;

  memSyncMembers();
  const teamName = memEl("team-name")?.textContent || "Team";
  document.title = `Memory · ${teamName} · Team`;
  memApplyTabVisibility();
  memRender();
  loadMemoryListing().catch((err) => toast(err.message, true));
  loadMemoryUsage();
}

function memApplyTabVisibility() {
  const memories = memState.tab !== "usage";
  const usage = memState.tab === "usage";
  memEl("mem-memories-panel")?.classList.toggle("hidden", !memories);
  memEl("mem-usage-panel")?.classList.toggle("hidden", !usage);
  memEl("mem-tab-memories")?.classList.toggle("is-active", memories);
  memEl("mem-tab-usage")?.classList.toggle("is-active", usage);
  memEl("mem-tab-memories")?.setAttribute("aria-selected", String(memories));
  memEl("mem-tab-usage")?.setAttribute("aria-selected", String(usage));
}

function memSwitchTab(tab) {
  memState.tab = tab === "usage" ? "usage" : "memories";
  memApplyTabVisibility();
  if (memState.tab === "usage") loadMemoryUsage();
}

async function loadMemoryUsage() {
  if (!activeTeamId) return;
  const token = ++memState.usageToken;
  const teamId = activeTeamId;
  memState.usageLoading = true;
  memState.usageError = "";
  memRenderUsage();
  try {
    const summary = await api("/api/memory/usage");
    if (token !== memState.usageToken || teamId !== activeTeamId) return;
    memState.usage = summary;
  } catch (err) {
    if (token !== memState.usageToken) return;
    memState.usageError = err.message || "Could not load usage.";
  } finally {
    if (token === memState.usageToken) {
      memState.usageLoading = false;
      if (memState.listing) memRender();
      memRenderUsage();
    }
  }
}

function memRenderUsage() {
  const host = memEl("mem-usage-summary");
  if (!host) return;
  if (memState.usageLoading && !memState.usage) {
    host.innerHTML = `<div class="mem-empty"><p class="meta">Loading usage analytics…</p></div>`;
    return;
  }
  if (memState.usageError && !memState.usage) {
    host.innerHTML = `<div class="mem-empty"><strong>Could not load usage</strong><p class="meta">${escapeHtml(memState.usageError)}</p></div>`;
    return;
  }
  if (!memState.usage) {
    host.innerHTML = `<div class="mem-empty"><p class="meta">No usage analytics yet.</p></div>`;
    return;
  }
  host.innerHTML = resourceUsageSummaryHtml(memState.usage, { resourceType: "memory" });
}

async function loadMemoryListing() {
  if (!activeTeamId) return;
  const token = ++memState.loadToken;
  const teamId = activeTeamId;
  memState.loading = true;
  memRender();
  try {
    const query = memQ({
      scope: memState.scope,
      member_id: memState.scope === "member" ? memState.memberId : "",
      q: memState.search,
    });
    const listing = await api(`/api/memory${query}`);
    if (token !== memState.loadToken || teamId !== activeTeamId) return;
    memState.listing = listing;
    const entries = Array.isArray(listing.entries) ? listing.entries : [];
    const valid = new Set(
      entries
        .filter((entry) => entry.scope === "member")
        .map((entry) => memSelectionKey(entry.scope, entry.member_id || "", entry.id)),
    );
    for (const key of [...memState.selection.keys()]) {
      if (!valid.has(key)) memState.selection.delete(key);
    }
  } catch (err) {
    if (token !== memState.loadToken) return;
    memState.listing = null;
    toast(`Could not load memory: ${err.message}`, true);
  } finally {
    if (token === memState.loadToken) {
      memState.loading = false;
      memRender();
    }
  }
}

function memRowHtml(entry, usageMap) {
  const key = memSelectionKey(entry.scope, entry.member_id || "", entry.id);
  const selected = memState.selection.has(key);
  const movable = entry.scope === "member";
  const memberId = entry.scope === "member" ? entry.member_id || "" : "";
  const attrScope = escapeHtml(entry.scope);
  const attrId = escapeHtml(entry.id);
  const attrMember = escapeHtml(memberId);
  const title = escapeHtml(entry.title || "Untitled memory");
  const preview = entry.preview ? `<span class="mem-preview meta">${escapeHtml(entry.preview)}</span>` : "";
  const usageHtml = memState.usage
    ? resourceUsageInlineHtml(
        usageMap
          ? usageMap.get(resourceUsageItemKey("memory", entry)) || null
          : resourceUsageItemForSummary(memState.usage, "memory", entry),
      )
    : "";
  return `
    <div class="mem-row ${selected ? "is-selected" : ""}" data-mem-row data-mem-scope="${attrScope}" data-mem-member="${attrMember}" data-mem-id="${attrId}">
      <div class="mem-col-select">
        ${
          movable
            ? `<input type="checkbox" data-mem-select-entry data-mem-scope="${attrScope}" data-mem-member="${attrMember}" data-mem-id="${attrId}" aria-label="Select ${title}" ${selected ? "checked" : ""} />`
            : `<span class="mem-shared-mark" title="Team memory is already shared with every member">—</span>`
        }
      </div>
      <div class="mem-col-title">
        <button type="button" class="mem-title-btn" data-mem-view data-mem-scope="${attrScope}" data-mem-member="${attrMember}" data-mem-id="${attrId}">
          <span class="mem-icon" aria-hidden="true">M</span>
          <span class="mem-title-text">
            <span class="mem-title">${title}</span>
            ${memTagsHtml(entry.tags)}
            ${usageHtml}
            ${preview}
          </span>
        </button>
      </div>
      <div class="mem-col-tier">${memTierBadgeHtml(entry)}</div>
      <div class="mem-col-author">${memAuthorHtml(entry)}</div>
      <div class="mem-col-updated">${escapeHtml(kbFormatDate(entry.updated_at))}</div>
      <div class="mem-col-actions">
        <button type="button" class="ghost small" data-mem-view data-mem-scope="${attrScope}" data-mem-member="${attrMember}" data-mem-id="${attrId}">View</button>
        ${
          movable
            ? `<button type="button" class="ghost small" data-mem-move-one data-mem-member="${attrMember}" data-mem-id="${attrId}" data-mem-title="${title}">Move to Team</button>`
            : ""
        }
        <button type="button" class="ghost small mem-danger" data-mem-delete data-mem-scope="${attrScope}" data-mem-member="${attrMember}" data-mem-id="${attrId}" data-mem-title="${title}">Delete</button>
      </div>
    </div>
  `;
}

function memSyncSelectionUi(entries) {
  const movableEntries = entries.filter((entry) => entry.scope === "member");
  const selectAll = memEl("mem-select-all");
  if (selectAll) {
    const selectedVisible = movableEntries.filter((entry) =>
      memState.selection.has(memSelectionKey("member", entry.member_id || "", entry.id)),
    ).length;
    selectAll.checked = movableEntries.length > 0 && selectedVisible === movableEntries.length;
    selectAll.indeterminate = selectedVisible > 0 && selectedVisible < movableEntries.length;
    selectAll.disabled = movableEntries.length === 0 || memState.loading;
  }
  const count = memState.selection.size;
  const bar = memEl("mem-selection-bar");
  if (bar) bar.classList.toggle("hidden", count === 0);
  const countEl = memEl("mem-selection-count");
  if (countEl) countEl.textContent = `${count} memor${count === 1 ? "y" : "ies"} selected`;
  const moveBtn = memEl("mem-move-team-btn");
  if (moveBtn) moveBtn.disabled = count === 0 || memState.loading;
}

function memRender() {
  const host = memEl("mem-list");
  if (!host) return;
  const entries = Array.isArray(memState.listing?.entries) ? memState.listing.entries : [];

  document.querySelectorAll("[data-mem-scope]").forEach((tab) => {
    if (!tab.classList.contains("kb-scope-tab")) return;
    const active = tab.dataset.memScope === memState.scope;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", String(active));
  });
  const picker = memEl("mem-member-picker");
  if (picker) picker.classList.toggle("hidden", memState.scope !== "member");
  const memberSelect = memEl("mem-member-select");
  if (memberSelect && memState.memberId) memberSelect.value = memState.memberId;

  const counts = memState.listing?.counts;
  const countsEl = memEl("mem-counts");
  if (countsEl && counts) {
    countsEl.textContent = `${counts.total} total · ${counts.team} team · ${counts.member} member`;
  }

  if (!memState.listing && memState.loading) {
    host.innerHTML = `<div class="mem-empty"><p class="meta">Loading memory…</p></div>`;
    memSyncSelectionUi([]);
    return;
  }
  if (!memState.listing) {
    host.innerHTML = `<div class="mem-empty"><strong>Could not load memory</strong><p class="meta">Try refreshing the page.</p></div>`;
    memSyncSelectionUi([]);
    return;
  }
  if (!entries.length) {
    const filtered = Boolean(memState.search);
    host.innerHTML = filtered
      ? `<div class="mem-empty"><strong>No memories match "${escapeHtml(memState.search)}"</strong><p class="meta">Try a different search or clear the filter.</p></div>`
      : `<div class="mem-empty"><strong>No memories yet</strong><p class="meta">Memories appear here as your members save them while chatting. Member-level memories can be moved to Team Memory so every member can use them.</p></div>`;
    memSyncSelectionUi([]);
    return;
  }
  const usageMap = resourceUsageItemMap(memState.usage);
  host.innerHTML = entries.map((entry) => memRowHtml(entry, usageMap)).join("");
  memSyncSelectionUi(entries);
  memRenderUsage();
}

async function memOpenView(scope, memberId, id) {
  const modal = kbOpenModal(
    `
    <div class="exec-modal-head">
      <div class="kb-preview-head">
        <h2 id="mem-view-title">Memory</h2>
        <p class="meta" id="mem-view-meta"></p>
      </div>
      <div class="kb-preview-actions">
        <button type="button" class="ghost small hidden" id="mem-view-move-btn">Move to Team Memory</button>
        <button type="button" class="ghost small" data-kb-modal-close>Close</button>
      </div>
    </div>
    <div class="mem-view-body">
      <div class="mem-view-tags" id="mem-view-tags"></div>
      <pre class="mem-view-content" id="mem-view-content">Loading…</pre>
    </div>
    `,
    { title: "Memory", wide: false },
  );
  if (!modal) return;
  try {
    const query = memQ({ scope, member_id: scope === "member" ? memberId : "", id });
    const payload = await api(`/api/memory/entry${query}`);
    const memory = payload.memory || {};
    const titleEl = modal.querySelector("#mem-view-title");
    if (titleEl) titleEl.textContent = memory.title || "Untitled memory";
    const metaEl = modal.querySelector("#mem-view-meta");
    if (metaEl) {
      const tier = memory.scope === "team" ? "Team Memory" : `${memory.member_name || kbMemberName(memory.member_id)}'s private memory`;
      const author = memory.author_name ? ` · saved by ${memory.author_name}` : "";
      const usage = resourceUsageItemForSummary(memState.usage, "memory", memory);
      const usageNote =
        usage && (usage.references || usage.impressions)
          ? ` · ${usage.references} ref${usage.references === 1 ? "" : "s"} · ${usage.impressions} search hit${usage.impressions === 1 ? "" : "s"}`
          : "";
      metaEl.textContent = `${tier}${author}${usageNote} · updated ${kbFormatDate(memory.updated_at)}`;
    }
    const tagsEl = modal.querySelector("#mem-view-tags");
    if (tagsEl) {
      const tags = Array.isArray(memory.tags) ? memory.tags : [];
      tagsEl.innerHTML = tags.map((tag) => `<span class="mem-tag">#${escapeHtml(tag)}</span>`).join("");
      tagsEl.classList.toggle("hidden", tags.length === 0);
    }
    const contentEl = modal.querySelector("#mem-view-content");
    if (contentEl) contentEl.textContent = memory.content || "";
    const moveBtn = modal.querySelector("#mem-view-move-btn");
    if (moveBtn && memory.scope === "member") {
      moveBtn.classList.remove("hidden");
      moveBtn.addEventListener("click", async () => {
        const moved = await memMoveEntries(
          [{ scope: "member", member_id: memory.member_id || memberId, id: memory.id || id }],
          { title: memory.title || id, memberName: memory.member_name || kbMemberName(memory.member_id || memberId) },
        );
        if (moved) kbCloseModal();
      });
    }
  } catch (err) {
    const contentEl = modal.querySelector("#mem-view-content");
    if (contentEl) contentEl.textContent = `Could not load memory: ${err.message}`;
  }
}

async function memMoveEntries(items, options = {}) {
  if (!items.length) return false;
  const count = items.length;
  const noun = count === 1 ? "memory" : "memories";
  const what =
    count === 1 && options.title
      ? `"${options.title}" from ${options.memberName || "member"}'s memory`
      : `${count} ${noun} from member memory`;
  const confirmed = await openConfirmModal({
    title: "Move to Team Memory",
    message: `Move ${what} to Team Memory? Team memories are available to every member on this team.`,
    confirmLabel: "Move to Team Memory",
  });
  if (!confirmed) return false;
  try {
    const payload = await api("/api/memory/move", {
      method: "POST",
      body: JSON.stringify({ items, target: { scope: "team" } }),
    });
    const moved = Array.isArray(payload.moved) ? payload.moved : [];
    const skipped = Array.isArray(payload.skipped) ? payload.skipped : [];
    for (const entry of moved) {
      const from = entry?.from || {};
      if (from.id) memState.selection.delete(memSelectionKey("member", from.member_id || "", from.id));
    }
    await loadMemoryListing();
    loadMemoryUsage();
    if (!moved.length && skipped.length) {
      const reason = String(skipped[0]?.reason || "Move failed.").replace(/\.$/, "");
      toast(`Could not move ${noun} to Team Memory: ${reason}.`, true);
      return false;
    }
    const skippedNote = skipped.length
      ? ` Skipped ${skipped.length} (${String(skipped[0]?.reason || "").replace(/\.$/, "")}).`
      : "";
    toast(
      `Moved ${moved.length} ${moved.length === 1 ? "memory" : "memories"} to Team Memory.${skippedNote}`,
      skipped.length > 0,
    );
    return moved.length > 0;
  } catch (err) {
    toast(`Could not move ${noun} to Team Memory: ${err.message}`, true);
    return false;
  }
}

async function memDeleteEntry(scope, memberId, id, title) {
  const tierLabel =
    scope === "team" ? "Team Memory" : `${kbMemberName(memberId)}'s private memory`;
  const confirmed = await openConfirmModal({
    title: "Delete memory",
    message: `Delete "${title || id}" from ${tierLabel}? It will no longer be available to members.`,
    confirmLabel: "Delete memory",
    danger: true,
  });
  if (!confirmed) return;
  try {
    const query = memQ({ scope, member_id: scope === "member" ? memberId : "", id });
    await api(`/api/memory/entry${query}`, { method: "DELETE" });
    memState.selection.delete(memSelectionKey(scope, memberId, id));
    await loadMemoryListing();
    loadMemoryUsage();
    toast("Memory deleted.");
  } catch (err) {
    toast(`Could not delete memory: ${err.message}`, true);
  }
}

/* -------------------------------------------------------------------------- */
/* Event bindings                                                             */
/* -------------------------------------------------------------------------- */

document.getElementById("hs-nav-memory")?.addEventListener("click", (event) => {
  event.preventDefault();
  navigate(teamHash("/memory"));
});

memEl("mem-refresh-btn")?.addEventListener("click", () => {
  loadMemoryListing().catch((err) => toast(err.message, true));
  loadMemoryUsage();
});

memEl("mem-tab-memories")?.addEventListener("click", () => memSwitchTab("memories"));
memEl("mem-tab-usage")?.addEventListener("click", () => memSwitchTab("usage"));
memEl("mem-usage-refresh-btn")?.addEventListener("click", () => loadMemoryUsage());

memEl("mem-scope-tabs")?.addEventListener("click", (event) => {
  const tab = event.target.closest(".kb-scope-tab[data-mem-scope]");
  if (!tab) return;
  const scope = tab.dataset.memScope;
  if (scope !== "all" && scope !== "team" && scope !== "member") return;
  if (memState.scope === scope) return;
  memState.scope = scope;
  memState.selection = new Map();
  memState.search = "";
  const searchInput = memEl("mem-search-input");
  if (searchInput) searchInput.value = "";
  memRender();
  loadMemoryListing().catch((err) => toast(err.message, true));
});

memEl("mem-member-select")?.addEventListener("change", (event) => {
  memState.memberId = event.target.value || "";
  memState.selection = new Map();
  loadMemoryListing().catch((err) => toast(err.message, true));
});

memEl("mem-search-input")?.addEventListener("input", (event) => {
  memState.search = event.target.value || "";
  if (memState.searchTimer) clearTimeout(memState.searchTimer);
  memState.searchTimer = setTimeout(() => {
    loadMemoryListing().catch((err) => toast(err.message, true));
  }, 220);
});

memEl("memory-view")?.addEventListener("change", (event) => {
  const selectAll = event.target.closest("#mem-select-all");
  if (selectAll) {
    const entries = Array.isArray(memState.listing?.entries) ? memState.listing.entries : [];
    if (selectAll.checked) {
      for (const entry of entries) {
        if (entry.scope === "member") {
          memState.selection.set(memSelectionKey("member", entry.member_id || "", entry.id), entry);
        }
      }
    } else {
      memState.selection.clear();
    }
    memRender();
    return;
  }
  const checkbox = event.target.closest("[data-mem-select-entry]");
  if (!checkbox) return;
  const id = checkbox.dataset.memId || "";
  const memberId = checkbox.dataset.memMember || "";
  const scope = checkbox.dataset.memScope === "member" ? "member" : "team";
  const key = memSelectionKey(scope, memberId, id);
  if (checkbox.checked && scope === "member") {
    const entry = (Array.isArray(memState.listing?.entries) ? memState.listing.entries : []).find(
      (item) => item.id === id && (item.member_id || "") === memberId && item.scope === "member",
    );
    if (entry) memState.selection.set(key, entry);
  } else {
    memState.selection.delete(key);
  }
  checkbox.closest(".mem-row")?.classList.toggle("is-selected", checkbox.checked);
  memSyncSelectionUi(Array.isArray(memState.listing?.entries) ? memState.listing.entries : []);
});

memEl("memory-view")?.addEventListener("click", async (event) => {
  const tab = event.target.closest(".kb-scope-tab[data-mem-scope]");
  if (tab) return;

  if (event.target.closest("#mem-move-team-btn")) {
    const items = memSelectedEntries()
      .filter((entry) => entry.scope === "member")
      .map((entry) => ({
        scope: "member",
        member_id: entry.member_id || "",
        id: entry.id,
      }));
    await memMoveEntries(items);
    return;
  }
  if (event.target.closest("#mem-clear-selection-btn")) {
    memState.selection.clear();
    memRender();
    return;
  }
  const viewBtn = event.target.closest("[data-mem-view]");
  if (viewBtn) {
    await memOpenView(
      viewBtn.dataset.memScope === "member" ? "member" : "team",
      viewBtn.dataset.memMember || "",
      viewBtn.dataset.memId || "",
    );
    return;
  }
  const moveOneBtn = event.target.closest("[data-mem-move-one]");
  if (moveOneBtn) {
    await memMoveEntries(
      [
        {
          scope: "member",
          member_id: moveOneBtn.dataset.memMember || "",
          id: moveOneBtn.dataset.memId || "",
        },
      ],
      { title: moveOneBtn.dataset.memTitle || moveOneBtn.dataset.memId || "" },
    );
    return;
  }
  const deleteBtn = event.target.closest("[data-mem-delete]");
  if (deleteBtn) {
    await memDeleteEntry(
      deleteBtn.dataset.memScope === "member" ? "member" : "team",
      deleteBtn.dataset.memMember || "",
      deleteBtn.dataset.memId || "",
      deleteBtn.dataset.memTitle || "",
    );
  }
});

window.addEventListener("teams:members-refreshed", () => {
  if (memEl("memory-view") && !memEl("memory-view").classList.contains("hidden")) memSyncMembers();
});

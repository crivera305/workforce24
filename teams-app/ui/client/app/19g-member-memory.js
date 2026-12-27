// 19g-member-memory.js — Member page Brain section: list memories saved by this member's agent, view/delete them, and move them to Team Brain.
const mmemState = {
  memberId: "",
  loading: false,
  listing: null,
  usage: null,
  selected: new Map(),
  loadToken: 0,
};

function mmemEl(id) {
  return document.getElementById(id);
}

function mmemCurrentMemberName(memberId) {
  if (memberId && memberId === activeMemberId && activeMemberName) return activeMemberName;
  return kbMemberName(memberId);
}

function mmemSelectedEntries() {
  return [...mmemState.selected.values()];
}

function mmemSyncMemberForActiveMember() {
  const memberId = activeMemberId || "";
  if (mmemState.memberId === memberId) return;
  mmemState.memberId = memberId;
  mmemState.listing = null;
  mmemState.usage = null;
  mmemState.selected = new Map();
  mmemState.loading = false;
  mmemState.loadToken += 1;
  resetTablePage("member-memory");
  const badge = mmemEl("mw-nav-memory-count");
  if (badge) badge.textContent = "0";
  const host = mmemEl("mmem-list");
  if (host) host.innerHTML = "";
  mmemSyncToolbarUi();
}

function mmemSyncToolbarUi() {
  const entries = Array.isArray(mmemState.listing?.entries) ? mmemState.listing.entries : [];
  const selectedEntries = mmemSelectedEntries();
  const selectedIds = new Set(selectedEntries.map((entry) => entry.id));
  const count = selectedEntries.length;
  const selectAll = mmemEl("mmem-select-all");
  if (selectAll) {
    const selectedVisible = entries.filter((entry) => selectedIds.has(entry.id)).length;
    selectAll.checked = entries.length > 0 && selectedVisible === entries.length;
    selectAll.indeterminate = selectedVisible > 0 && selectedVisible < entries.length;
    selectAll.disabled = entries.length === 0 || mmemState.loading;
  }
  const countEl = mmemEl("mmem-selection-count");
  if (countEl) {
    countEl.textContent = count
      ? `${count} memor${count === 1 ? "y" : "ies"} selected`
      : "Select memories to move them to Team Brain";
  }
  const moveBtn = mmemEl("mmem-move-team-btn");
  if (moveBtn) {
    moveBtn.disabled = count === 0 || mmemState.loading;
    moveBtn.textContent = "Move to Team Brain";
  }
  const clearBtn = mmemEl("mmem-clear-btn");
  if (clearBtn) clearBtn.classList.toggle("hidden", count === 0);
}

function mmemRender() {
  const host = mmemEl("mmem-list");
  if (!host) return;
  const memberId = mmemState.memberId || activeMemberId || "";
  const memberName = mmemCurrentMemberName(memberId);
  const subtitle = mmemEl("detail-member-memory-subtitle");
  if (subtitle) {
    subtitle.textContent = `Memories saved by ${memberName}'s agent. Private to ${memberName} — select memories to move them to Team Brain so every member can use them.`;
  }
  const badge = mmemEl("mw-nav-memory-count");
  if (badge && !mmemState.loading && mmemState.listing) {
    const entries = Array.isArray(mmemState.listing.entries) ? mmemState.listing.entries : [];
    badge.textContent = String(entries.length);
  }

  if (mmemState.loading && !mmemState.listing) {
    host.innerHTML = `<div class="mem-empty"><p class="meta">Loading memories…</p></div>`;
    mmemSyncToolbarUi();
    return;
  }
  if (!mmemState.listing) {
    host.innerHTML = `<div class="mem-empty"><strong>Could not load this member's Brain</strong><p class="meta">Try refreshing the section.</p></div>`;
    mmemSyncToolbarUi();
    return;
  }
  const entries = Array.isArray(mmemState.listing.entries) ? mmemState.listing.entries : [];
  if (!entries.length) {
    host.innerHTML = `
      <div class="mem-empty">
        <strong>No memories saved yet</strong>
        <p class="meta">${escapeHtml(memberName)}'s agent will save memories here automatically as it chats and works. Memories moved to Team Brain from here become available to every member.</p>
      </div>
    `;
    mmemSyncToolbarUi();
    return;
  }

  const filtered = entries.filter((entry) =>
    matchesTableQuery("member-memory", [
      entry.title,
      entry.preview,
      entry.content,
      Array.isArray(entry.tags) ? entry.tags.join(" ") : "",
    ]),
  );
  const page = sliceTablePage("member-memory", filtered);
  const filterHtml = renderTableSearchHtml("member-memory", "Search member Brain…");
  if (!filtered.length) {
    host.innerHTML = `${filterHtml}<div class="mem-empty"><strong>No memories match your filter</strong><p class="meta">Try a different search term or clear the filter.</p></div>`;
    mmemSyncToolbarUi();
    return;
  }
  const usageMap = resourceUsageItemMap(mmemState.usage);
  const rowsHtml = page.rows
    .map((entry) => {
      const selected = mmemState.selected.has(entry.id);
      const title = escapeHtml(entry.title || "Untitled memory");
      const id = escapeHtml(entry.id);
      const preview = entry.preview ? `<span class="mem-preview meta">${escapeHtml(entry.preview)}</span>` : "";
      const usageHtml = mmemState.usage
        ? resourceUsageInlineHtml(
            usageMap.get(
              resourceUsageItemKey("memory", {
                scope: "member",
                member_id: memberId,
                id: entry.id,
              }),
            ) || null,
          )
        : "";
      return `
        <div class="mkb-doc-row mem-member-row ${selected ? "is-selected" : ""}">
          <div class="mkb-col-select">
            <input type="checkbox" data-mmem-select data-id="${id}" aria-label="Select ${title}" ${selected ? "checked" : ""} />
          </div>
          <div class="mkb-col-name">
            <button type="button" class="mem-title-btn" data-mmem-view data-id="${id}">
              <span class="mem-icon" aria-hidden="true">M</span>
              <span class="mem-title-text">
                <span class="mem-title">${title}</span>
                ${memoryTagsHtml(entry.tags)}
                ${usageHtml}
                ${preview}
              </span>
            </button>
          </div>
          <div class="mkb-col-updated">${escapeHtml(kbFormatDate(entry.updated_at))}</div>
          <div class="kb-col-actions mkb-col-actions">
            <button type="button" class="ghost small" data-mmem-view data-id="${id}">View</button>
            <button type="button" class="ghost small" data-mmem-move-one data-id="${id}" data-title="${title}">Move to Team</button>
            <button type="button" class="ghost small mem-danger" data-mmem-delete data-id="${id}" data-title="${title}">Delete</button>
          </div>
        </div>
      `;
    })
    .join("");
  host.innerHTML = `${filterHtml}<div class="table-pagination-block">${rowsHtml}${renderTablePagerHtml({ id: "member-memory", ...page })}</div>`;
  mmemSyncToolbarUi();
}

registerTableRenderer("member-memory", () => mmemRender());

async function loadMemberMemory(memberId = activeMemberId) {
  if (!memberId) return;
  if (mmemState.memberId !== memberId) {
    mmemSyncMemberForActiveMember();
    mmemState.memberId = memberId;
  }
  const token = ++mmemState.loadToken;
  mmemState.loading = true;
  mmemRender();
  try {
    const [listing, usage] = await Promise.all([
      api(`/api/memory${memQ({ scope: "member", member_id: memberId })}`),
      api("/api/memory/usage").catch(() => null),
    ]);
    if (token !== mmemState.loadToken || memberId !== activeMemberId) return;
    mmemState.listing = listing;
    mmemState.usage = usage;
    const validIds = new Set(
      (Array.isArray(listing.entries) ? listing.entries : []).map((entry) => entry.id),
    );
    for (const id of [...mmemState.selected.keys()]) {
      if (!validIds.has(id)) mmemState.selected.delete(id);
    }
  } catch (err) {
    if (token !== mmemState.loadToken || memberId !== activeMemberId) return;
    mmemState.listing = null;
    toast(`Could not load member Brain: ${err.message}`, true);
  } finally {
    if (token === mmemState.loadToken) {
      mmemState.loading = false;
      mmemRender();
    }
  }
}

async function mmemOpenView(memberId, id) {
  const modal = kbOpenModal(
    `
    <div class="exec-modal-head">
      <div class="kb-preview-head">
        <h2 id="mmem-view-title">Brain</h2>
        <p class="meta" id="mmem-view-meta"></p>
      </div>
      <div class="kb-preview-actions">
        <button type="button" class="ghost small" data-kb-modal-close>Close</button>
      </div>
    </div>
    <div class="mem-view-body">
      <div class="mem-view-tags" id="mmem-view-tags"></div>
      <pre class="mem-view-content" id="mmem-view-content">Loading…</pre>
    </div>
    `,
    { title: "Brain", wide: false },
  );
  if (!modal) return;
  try {
    const query = memQ({ scope: "member", member_id: memberId, id });
    const payload = await api(`/api/memory/entry${query}`);
    const memory = payload.memory || {};
    const titleEl = modal.querySelector("#mmem-view-title");
    if (titleEl) titleEl.textContent = memory.title || "Untitled memory";
    const metaEl = modal.querySelector("#mmem-view-meta");
    if (metaEl) {
      const author = memory.author_name ? `saved by ${memory.author_name} · ` : "";
      const usage = resourceUsageItemForSummary(mmemState.usage, "memory", memory);
      const usageNote =
        usage && (usage.references || usage.impressions)
          ? `${usage.references} ref${usage.references === 1 ? "" : "s"} · ${usage.impressions} search hit${usage.impressions === 1 ? "" : "s"} · `
          : "";
      metaEl.textContent = `${author}${usageNote}updated ${kbFormatDate(memory.updated_at)}`;
    }
    const tagsEl = modal.querySelector("#mmem-view-tags");
    if (tagsEl) {
      const tags = Array.isArray(memory.tags) ? memory.tags : [];
      tagsEl.innerHTML = memoryTagSpansHtml(tags);
      tagsEl.classList.toggle("hidden", tags.length === 0);
    }
    const contentEl = modal.querySelector("#mmem-view-content");
    if (contentEl) contentEl.textContent = memory.content || "";
  } catch (err) {
    const contentEl = modal.querySelector("#mmem-view-content");
    if (contentEl) contentEl.textContent = `Could not load Brain entry: ${err.message}`;
  }
}

async function mmemMoveEntries(entries, options = {}) {
  const memberId = mmemState.memberId || activeMemberId;
  if (!memberId || !entries.length) return;
  const memberName = mmemCurrentMemberName(memberId);
  const count = entries.length;
  const noun = count === 1 ? "memory" : "memories";
  const what =
    count === 1 && options.title
      ? `"${options.title}" from ${memberName}'s memory`
      : `${count} ${noun} from ${memberName}'s memory`;
  const confirmed = await openConfirmModal({
    title: "Move to Team Brain",
    message: `Move ${what} to Team Brain? ${count === 1 ? "It" : "They"} will become available to every member on this team.`,
    confirmLabel: "Move to Team Brain",
  });
  if (!confirmed) return;
  const moveBtn = mmemEl("mmem-move-team-btn");
  if (moveBtn) {
    moveBtn.disabled = true;
    moveBtn.textContent = "Moving…";
  }
  try {
    const payload = await api("/api/memory/move", {
      method: "POST",
      body: JSON.stringify({
        items: entries.map((entry) => ({
          scope: "member",
          member_id: memberId,
          id: entry.id,
        })),
        target: { scope: "team" },
      }),
    });
    const moved = Array.isArray(payload.moved) ? payload.moved : [];
    const skipped = Array.isArray(payload.skipped) ? payload.skipped : [];
    for (const entry of moved) {
      const id = entry?.from?.id || entry?.id;
      if (id) mmemState.selected.delete(id);
    }
    if (typeof memState === "object" && memState) memState.listing = null;
    await loadMemberMemory(memberId);
    if (!moved.length && skipped.length) {
      const reason = String(skipped[0]?.reason || "Move failed.").replace(/\.$/, "");
      toast(`Could not move ${noun} to Team Brain: ${reason}.`, true);
      return;
    }
    const skippedNote = skipped.length
      ? ` Skipped ${skipped.length} (${String(skipped[0]?.reason || "").replace(/\.$/, "")}).`
      : "";
    toast(
      `Moved ${moved.length} ${moved.length === 1 ? "memory" : "memories"} to Team Brain.${skippedNote}`,
      skipped.length > 0,
    );
  } catch (err) {
    toast(`Could not move ${noun} to Team Brain: ${err.message}`, true);
  } finally {
    if (moveBtn) moveBtn.textContent = "Move to Team Brain";
    mmemSyncToolbarUi();
  }
}

async function mmemDeleteEntry(memberId, id, title) {
  const memberName = mmemCurrentMemberName(memberId);
  const confirmed = await openConfirmModal({
    title: "Delete memory",
    message: `Delete "${title || id}" from ${memberName}'s private Brain? It will no longer be available to their agent.`,
    confirmLabel: "Delete memory",
    danger: true,
  });
  if (!confirmed) return;
  try {
    const query = memQ({ scope: "member", member_id: memberId, id });
    await api(`/api/memory/entry${query}`, { method: "DELETE" });
    mmemState.selected.delete(id);
    if (typeof memState === "object" && memState) memState.listing = null;
    await loadMemberMemory(memberId);
    toast("Removed from Brain.");
  } catch (err) {
    toast(`Could not delete memory: ${err.message}`, true);
  }
}

(() => {
  const section = mmemEl("member-memory-page");
  if (!section) return;

  section.addEventListener("change", (event) => {
    const selectAll = event.target.closest("#mmem-select-all");
    if (selectAll) {
      const entries = Array.isArray(mmemState.listing?.entries) ? mmemState.listing.entries : [];
      if (selectAll.checked) {
        for (const entry of entries) mmemState.selected.set(entry.id, entry);
      } else {
        mmemState.selected.clear();
      }
      mmemRender();
      return;
    }
    const checkbox = event.target.closest("[data-mmem-select]");
    if (!checkbox) return;
    const id = checkbox.dataset.id || "";
    const entry = (Array.isArray(mmemState.listing?.entries) ? mmemState.listing.entries : []).find(
      (item) => item.id === id,
    );
    if (checkbox.checked && entry) mmemState.selected.set(id, entry);
    else mmemState.selected.delete(id);
    checkbox.closest(".mem-member-row")?.classList.toggle("is-selected", checkbox.checked);
    mmemSyncToolbarUi();
  });

  section.addEventListener("click", async (event) => {
    if (event.target.closest("#mmem-refresh-btn")) {
      await loadMemberMemory(activeMemberId);
      return;
    }
    if (event.target.closest("#mmem-move-team-btn")) {
      await mmemMoveEntries(mmemSelectedEntries());
      return;
    }
    if (event.target.closest("#mmem-clear-btn")) {
      mmemState.selected.clear();
      mmemRender();
      return;
    }
    const viewBtn = event.target.closest("[data-mmem-view]");
    if (viewBtn) {
      event.preventDefault();
      const memberId = mmemState.memberId || activeMemberId || "";
      const id = viewBtn.dataset.id || "";
      if (memberId && id) await mmemOpenView(memberId, id);
      return;
    }
    const moveOneBtn = event.target.closest("[data-mmem-move-one]");
    if (moveOneBtn) {
      await mmemMoveEntries(
        [{ id: moveOneBtn.dataset.id || "" }],
        { title: moveOneBtn.dataset.title || moveOneBtn.dataset.id || "" },
      );
      return;
    }
    const deleteBtn = event.target.closest("[data-mmem-delete]");
    if (deleteBtn) {
      const memberId = mmemState.memberId || activeMemberId || "";
      if (memberId) {
        await mmemDeleteEntry(memberId, deleteBtn.dataset.id || "", deleteBtn.dataset.title || "");
      }
    }
  });
})();

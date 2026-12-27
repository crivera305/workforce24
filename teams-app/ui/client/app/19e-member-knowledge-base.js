// 19e-member-knowledge-base.js — Member page Knowledge Base section: list member-private documents, multi-select, and move them to the Team tier.

const mkbState = {
  memberId: "",
  loading: false,
  listing: null,
  usage: null,
  selected: new Map(),
  loadToken: 0,
};

function mkbEl(id) {
  return document.getElementById(id);
}

function mkbCurrentMemberName(memberId) {
  if (memberId && memberId === activeMemberId && activeMemberName) return activeMemberName;
  return kbMemberName(memberId);
}

function mkbSelectedDocs() {
  return [...mkbState.selected.values()];
}

function mkbSyncMemberForActiveMember() {
  const memberId = activeMemberId || "";
  if (mkbState.memberId === memberId) return;
  mkbState.memberId = memberId;
  mkbState.listing = null;
  mkbState.usage = null;
  mkbState.selected = new Map();
  mkbState.loading = false;
  mkbState.loadToken += 1;
  resetTablePage("mkb-docs");
  const badge = mkbEl("mw-nav-knowledge-count");
  if (badge) badge.textContent = "0";
  const host = mkbEl("mkb-doc-list");
  if (host) host.innerHTML = "";
  mkbSyncToolbarUi();
}

function mkbSyncToolbarUi() {
  const docs = Array.isArray(mkbState.listing?.documents) ? mkbState.listing.documents : [];
  const selectedDocs = mkbSelectedDocs();
  const selectedPaths = new Set(selectedDocs.map((doc) => doc.path));
  const count = selectedDocs.length;
  const selectAll = mkbEl("mkb-select-all");
  if (selectAll) {
    const selectedVisible = docs.filter((doc) => selectedPaths.has(doc.path)).length;
    selectAll.checked = docs.length > 0 && selectedVisible === docs.length;
    selectAll.indeterminate = selectedVisible > 0 && selectedVisible < docs.length;
    selectAll.disabled = docs.length === 0 || mkbState.loading;
  }
  const countEl = mkbEl("mkb-selection-count");
  if (countEl) {
    countEl.textContent = count
      ? `${count} document${count === 1 ? "" : "s"} selected`
      : "Select documents to move them to Team";
  }
  const moveBtn = mkbEl("mkb-move-team-btn");
  if (moveBtn) {
    moveBtn.disabled = count === 0 || mkbState.loading;
    moveBtn.textContent = "Move to Team";
  }
  const clearBtn = mkbEl("mkb-clear-btn");
  if (clearBtn) clearBtn.classList.toggle("hidden", count === 0);
}

function mkbRenderMemberKnowledgeBase() {
  const host = mkbEl("mkb-doc-list");
  if (!host) return;
  const memberId = mkbState.memberId || activeMemberId || "";
  const memberName = mkbCurrentMemberName(memberId);
  const subtitle = mkbEl("detail-member-kb-subtitle");
  if (subtitle) {
    subtitle.textContent = `Private documents available only to ${memberName}'s agent. Select documents to move them to the Team knowledge base.`;
  }
  const badge = mkbEl("mw-nav-knowledge-count");
  if (badge && !mkbState.loading && mkbState.listing) {
    const docs = Array.isArray(mkbState.listing.documents) ? mkbState.listing.documents : [];
    badge.textContent = String(docs.length);
  }

  if (mkbState.loading && !mkbState.listing) {
    host.innerHTML = `<div class="kb-empty"><p class="meta">Loading private documents…</p></div>`;
    mkbSyncToolbarUi();
    return;
  }
  if (!mkbState.listing) {
    host.innerHTML = `<div class="kb-empty"><strong>Could not load this member's knowledge base</strong><p class="meta">Try refreshing the section.</p></div>`;
    mkbSyncToolbarUi();
    return;
  }
  const docs = Array.isArray(mkbState.listing.documents) ? mkbState.listing.documents : [];
  if (!docs.length) {
    host.innerHTML = `
      <div class="kb-empty">
        <strong>No private documents yet</strong>
        <p class="meta">Documents moved to ${escapeHtml(memberName)} from the Team Knowledge Base will appear here.</p>
      </div>
    `;
    mkbSyncToolbarUi();
    return;
  }

  const filteredDocs = docs.filter((doc) =>
    matchesTableQuery("mkb-docs", [doc.name, doc.path, doc.directory, doc.file_type]),
  );
  const page = sliceTablePage("mkb-docs", filteredDocs);
  const filterHtml = renderTableSearchHtml("mkb-docs", "Search member documents…");
  if (!filteredDocs.length) {
    host.innerHTML = `${filterHtml}<div class="kb-empty"><strong>No documents match your filter</strong><p class="meta">Try a different search term or clear the filter.</p></div>`;
    mkbSyncToolbarUi();
    return;
  }
  const usageMap = resourceUsageItemMap(mkbState.usage);
  const rowsHtml = page.rows
    .map((doc) => {
      const selected = mkbState.selected.has(doc.path);
      const downloadUrl = `${kbTeamApiBase()}/knowledge-base/download${kbQ({
        scope: "member",
        member_id: memberId,
        path: doc.path,
      })}`;
      const folderMeta = doc.directory ? escapeHtml(doc.directory) : "Root";
      const usageHtml = mkbState.usage
        ? resourceUsageInlineHtml(
            usageMap.get(
              resourceUsageItemKey("knowledge", {
                scope: "member",
                member_id: memberId,
                path: doc.path,
              }),
            ) || null,
          )
        : "";
      return `
        <div class="mkb-doc-row ${selected ? "is-selected" : ""}">
          <div class="mkb-col-select">
            <input type="checkbox" data-mkb-select-doc data-path="${escapeHtml(doc.path)}" aria-label="Select ${escapeHtml(doc.name)}" ${selected ? "checked" : ""} />
          </div>
          <div class="mkb-col-name">
            <button type="button" class="kb-doc-name-btn" data-mkb-preview data-path="${escapeHtml(doc.path)}">
              ${kbFileIconHtml(doc.file_type)}
              <span class="kb-doc-name-text">
                <span class="kb-doc-name">${escapeHtml(doc.name)}</span>
                <span class="kb-doc-path meta">${folderMeta}</span>
                ${usageHtml}
              </span>
            </button>
          </div>
          <div class="mkb-col-size">${kbFormatBytes(doc.size)}</div>
          <div class="mkb-col-updated">${escapeHtml(kbFormatDate(doc.updated_at))}</div>
          <div class="kb-col-actions mkb-col-actions">
            <button type="button" class="ghost small" data-mkb-preview data-path="${escapeHtml(doc.path)}">Preview</button>
            <a class="ghost small kb-download-link" href="${downloadUrl}" download="${escapeHtml(doc.name)}">Download</a>
            <button type="button" class="ghost small danger" data-mkb-delete data-path="${escapeHtml(doc.path)}" data-name="${escapeHtml(doc.name)}">Delete</button>
          </div>
        </div>
      `;
    })
    .join("");
  host.innerHTML = `${filterHtml}<div class="table-pagination-block">${rowsHtml}${renderTablePagerHtml({ id: "mkb-docs", ...page })}</div>`;
  mkbSyncToolbarUi();
}

registerTableRenderer("mkb-docs", () => mkbRenderMemberKnowledgeBase());

async function loadMemberKnowledgeBase(memberId = activeMemberId) {
  if (!memberId) return;
  if (mkbState.memberId !== memberId) {
    mkbSyncMemberForActiveMember();
    mkbState.memberId = memberId;
  }
  const token = ++mkbState.loadToken;
  mkbState.loading = true;
  mkbRenderMemberKnowledgeBase();
  try {
    const [listing, usage] = await Promise.all([
      api(`/api/knowledge-base${kbQ({ scope: "member", member_id: memberId })}`),
      api("/api/knowledge-base/usage").catch(() => null),
    ]);
    if (token !== mkbState.loadToken || memberId !== activeMemberId) return;
    mkbState.listing = listing;
    mkbState.usage = usage;
    const validPaths = new Set(
      (Array.isArray(listing.documents) ? listing.documents : []).map((doc) => doc.path),
    );
    for (const path of [...mkbState.selected.keys()]) {
      if (!validPaths.has(path)) mkbState.selected.delete(path);
    }
  } catch (err) {
    if (token !== mkbState.loadToken || memberId !== activeMemberId) return;
    mkbState.listing = null;
    toast(`Could not load member knowledge base: ${err.message}`, true);
  } finally {
    if (token === mkbState.loadToken) {
      mkbState.loading = false;
      mkbRenderMemberKnowledgeBase();
    }
  }
}

async function mkbMoveSelectedToTeam() {
  const memberId = mkbState.memberId || activeMemberId;
  const docs = mkbSelectedDocs();
  if (!memberId || !docs.length) return;
  const memberName = mkbCurrentMemberName(memberId);
  const count = docs.length;
  const noun = count === 1 ? "document" : "documents";
  const confirmed = await openConfirmModal({
    title: "Move to Team knowledge base",
    message: `Move ${count} ${noun} from ${memberName}'s private knowledge base to the Team knowledge base? ${count === 1 ? "It" : "They"} will become available to all members.`,
    confirmLabel: "Move to Team",
  });
  if (!confirmed) return;
  const moveBtn = mkbEl("mkb-move-team-btn");
  if (moveBtn) {
    moveBtn.disabled = true;
    moveBtn.textContent = "Moving…";
  }
  try {
    const payload = await api("/api/knowledge-base/move", {
      method: "POST",
      body: JSON.stringify({
        items: docs.map((doc) => ({
          scope: "member",
          member_id: memberId,
          path: doc.path,
        })),
        target: { scope: "team" },
      }),
    });
    const moved = Array.isArray(payload.moved) ? payload.moved : [];
    const skipped = Array.isArray(payload.skipped) ? payload.skipped : [];
    for (const entry of moved) {
      const path = entry?.from?.path || entry?.path;
      if (path) mkbState.selected.delete(path);
    }
    await loadMemberKnowledgeBase(memberId);
    if (!moved.length && skipped.length) {
      const reason = String(skipped[0]?.reason || "Move failed.").replace(/\.$/, "");
      toast(`Could not move ${noun} to Team: ${reason}.`, true);
      return;
    }
    const skippedNote = skipped.length
      ? ` Skipped ${skipped.length} (${String(skipped[0]?.reason || "").replace(/\.$/, "")}).`
      : "";
    const message = `Moved ${moved.length} ${moved.length === 1 ? "document" : "documents"} to the Team knowledge base.${skippedNote}`;
    toast(message, skipped.length > 0);
  } catch (err) {
    toast(`Could not move ${noun} to Team: ${err.message}`, true);
  } finally {
    if (moveBtn) moveBtn.textContent = "Move to Team";
    mkbSyncToolbarUi();
  }
}

async function mkbDeleteDocument(path, name) {
  const memberId = mkbState.memberId || activeMemberId || "";
  if (!memberId || !path) return;
  try {
    const deleted = await kbDeleteDocument({ scope: "member", memberId, path });
    if (!deleted) return;
    mkbState.selected.delete(path);
    await loadMemberKnowledgeBase(memberId);
    toast(`Deleted "${name || path}" from ${mkbCurrentMemberName(memberId)}'s knowledge base.`);
  } catch (err) {
    toast(`Could not delete document: ${err.message}`, true);
  }
}

(() => {
  const section = mkbEl("member-knowledge-page");
  if (!section) return;

  section.addEventListener("change", (event) => {
    const selectAll = event.target.closest("#mkb-select-all");
    if (selectAll) {
      const docs = Array.isArray(mkbState.listing?.documents) ? mkbState.listing.documents : [];
      if (selectAll.checked) {
        for (const doc of docs) mkbState.selected.set(doc.path, doc);
      } else {
        mkbState.selected.clear();
      }
      mkbRenderMemberKnowledgeBase();
      return;
    }
    const checkbox = event.target.closest("[data-mkb-select-doc]");
    if (!checkbox) return;
    const path = checkbox.dataset.path || "";
    const doc = (Array.isArray(mkbState.listing?.documents) ? mkbState.listing.documents : []).find(
      (item) => item.path === path,
    );
    if (checkbox.checked && doc) mkbState.selected.set(path, doc);
    else mkbState.selected.delete(path);
    checkbox.closest(".mkb-doc-row")?.classList.toggle("is-selected", checkbox.checked);
    mkbSyncToolbarUi();
  });

  section.addEventListener("click", async (event) => {
    if (event.target.closest("#mkb-refresh-btn")) {
      await loadMemberKnowledgeBase(activeMemberId);
      return;
    }
    if (event.target.closest("#mkb-move-team-btn")) {
      await mkbMoveSelectedToTeam();
      return;
    }
    if (event.target.closest("#mkb-clear-btn")) {
      mkbState.selected.clear();
      mkbRenderMemberKnowledgeBase();
      return;
    }
    const previewBtn = event.target.closest("[data-mkb-preview]");
    if (previewBtn) {
      event.preventDefault();
      const memberId = mkbState.memberId || activeMemberId || "";
      const path = previewBtn.dataset.path || "";
      if (memberId && path) await kbOpenPreview("member", memberId, path);
      return;
    }
    const deleteBtn = event.target.closest("[data-mkb-delete]");
    if (deleteBtn) {
      await mkbDeleteDocument(deleteBtn.dataset.path || "", deleteBtn.dataset.name || "");
    }
  });
})();

// 19d3-kb-bindings.js — Knowledge Base DOM event bindings (nav, tree, selection, drag-and-drop, retrieval).
/* -------------------------------------------------------------------------- */
/* Event bindings                                                             */
/* -------------------------------------------------------------------------- */

document.getElementById("hs-nav-knowledge")?.addEventListener("click", (event) => {
  event.preventDefault();
  navigate(teamHash("/knowledge"));
});

kbEl("kb-tab-sources")?.addEventListener("click", () => kbSwitchTab("sources"));
kbEl("kb-tab-retrieval")?.addEventListener("click", () => {
  if (kbState.scope === "member" && kbState.memberId) {
    const retMember = kbEl("kb-retrieval-member");
    if (retMember) retMember.value = kbState.memberId;
  }
  kbSwitchTab("retrieval");
});
kbEl("kb-tab-usage")?.addEventListener("click", () => kbSwitchTab("usage"));
kbEl("kb-usage-refresh-btn")?.addEventListener("click", () => loadKnowledgeUsage());
kbEl("kb-test-retrieval-btn")?.addEventListener("click", () => {
  if (kbState.scope === "member" && kbState.memberId) {
    const retMember = kbEl("kb-retrieval-member");
    if (retMember) retMember.value = kbState.memberId;
  }
  kbSwitchTab("retrieval");
});
kbEl("kb-add-document-btn")?.addEventListener("click", () => {
  kbOpenAddDocumentModal().catch((err) => toast(err.message, true));
});
kbEl("kb-new-folder-btn")?.addEventListener("click", () => {
  kbOpenNewFolderModal().catch((err) => toast(err.message, true));
});

document.querySelectorAll("#kb-scope-tabs [data-kb-scope]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const scope = btn.dataset.kbScope;
    kbState.scope = scope === "team" || scope === "member" ? scope : "all";
    kbState.directory = "";
    resetTablePage("kb-docs");
    if (kbState.scope === "member") {
      if (!kbState.memberId && state.members?.length) kbState.memberId = state.members[0].id;
      const select = kbEl("kb-member-select");
      if (select) kbPopulateMemberSelect(select, kbState.memberId);
    }
    kbRenderFromState();
    loadKnowledgeBase().catch((err) => toast(err.message, true));
  });
});

kbEl("kb-member-select")?.addEventListener("change", (event) => {
  kbState.memberId = event.target.value || "";
  kbState.directory = "";
  resetTablePage("kb-docs");
  kbRenderFromState();
  loadKnowledgeBase().catch((err) => toast(err.message, true));
});

kbEl("kb-search-input")?.addEventListener("input", (event) => {
  kbState.search = event.target.value || "";
  resetTablePage("kb-docs");
  kbRenderDocList();
});
kbEl("kb-type-filter")?.addEventListener("change", (event) => {
  kbState.typeFilter = event.target.value || "";
  resetTablePage("kb-docs");
  kbRenderDocList();
});

kbEl("kb-doc-list")?.addEventListener("change", (event) => {
  const checkbox = event.target.closest("[data-kb-select-doc]");
  if (!checkbox) return;
  const scope = checkbox.dataset.kbScope === "member" ? "member" : "team";
  const memberId = checkbox.dataset.kbMember || "";
  const path = checkbox.dataset.kbPath || "";
  const key = kbSelectionKey(scope, memberId, path);
  if (checkbox.checked) {
    kbState.selection.set(key, {
      scope,
      member_id: scope === "member" ? memberId : null,
      path,
      name: checkbox.dataset.kbName || path.split("/").pop() || path,
    });
  } else {
    kbState.selection.delete(key);
  }
  checkbox.closest(".kb-doc-row")?.classList.toggle("is-selected", checkbox.checked);
  kbRenderSelection();
  kbSyncSelectAll(kbFilteredDocuments());
});

kbEl("kb-select-all")?.addEventListener("change", (event) => {
  const checked = Boolean(event.target.checked);
  const docs = kbFilteredDocuments();
  for (const doc of docs) {
    const key = kbSelectionKey(doc.scope, doc.member_id || "", doc.path);
    if (checked) {
      kbState.selection.set(key, {
        scope: doc.scope,
        member_id: doc.scope === "member" ? doc.member_id || "" : null,
        path: doc.path,
        name: doc.name,
      });
    } else {
      kbState.selection.delete(key);
    }
  }
  kbRenderDocList();
  kbRenderSelection();
});

// Tree, breadcrumb, preview, delete actions.
kbEl("knowledge-base-view")?.addEventListener("click", async (event) => {
  const scopeTab = event.target.closest("#kb-scope-tabs [data-kb-scope]");
  if (scopeTab) return; // handled above

  const dismissUploads = event.target.closest("[data-kb-dismiss-uploads]");
  if (dismissUploads) {
    kbState.showUploads = false;
    kbRenderUploadStatus();
    return;
  }

  const moveSelected = event.target.closest("[data-kb-move-selected]");
  if (moveSelected) {
    kbOpenMoveDocumentsModal();
    return;
  }

  const clearSelection = event.target.closest("[data-kb-clear-selection]");
  if (clearSelection) {
    kbState.selection.clear();
    kbRenderDocList();
    kbRenderSelection();
    return;
  }

  const openAdd = event.target.closest("[data-kb-open-add]");
  if (openAdd) {
    kbOpenAddDocumentModal().catch((err) => toast(err.message, true));
    return;
  }

  const dirBtn = event.target.closest("[data-kb-dir]");
  if (dirBtn) {
    const scope = dirBtn.dataset.kbDirScope === "member" ? "member" : "team";
    const dir = dirBtn.dataset.kbDir || "";
    if (kbState.scope === "all" && !dir) {
      // Root of team folders from All view switches to the Team tier.
      kbState.scope = "team";
    } else if (kbState.scope !== scope) {
      kbState.scope = scope;
    }
    kbState.directory = dir;
    kbRenderFromState();
    loadKnowledgeBase().catch((err) => toast(err.message, true));
    return;
  }

  const deleteDirBtn = event.target.closest("[data-kb-delete-dir]");
  if (deleteDirBtn) {
    const path = deleteDirBtn.dataset.kbDeleteDir;
    const scope = kbState.scope === "member" ? "member" : "team";
    const memberId = scope === "member" ? kbState.memberId || "" : "";
    const confirmed = await openConfirmModal({
      title: "Delete folder",
      message: `Delete "${path}" and everything inside it from the ${scope === "team" ? "Team" : kbMemberName(memberId)} knowledge base?`,
      confirmLabel: "Delete folder",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api(
        `/api/knowledge-base/directories${kbQ({ scope, member_id: memberId, path, recursive: 1 })}`,
        { method: "DELETE" },
      );
      if (kbState.directory === path || kbState.directory.startsWith(`${path}/`)) {
        kbState.directory = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
      }
      await loadKnowledgeBase();
      toast(`Deleted folder "${path}".`);
    } catch (err) {
      toast(`Could not delete folder: ${err.message}`, true);
    }
    return;
  }

  const crumb = event.target.closest("[data-kb-crumb]");
  if (crumb) {
    kbState.directory = crumb.dataset.kbCrumb || "";
    kbRenderFromState();
    loadKnowledgeBase().catch((err) => toast(err.message, true));
    return;
  }

  const previewBtn = event.target.closest("[data-kb-preview]");
  if (previewBtn) {
    event.preventDefault();
    await kbOpenPreview(
      previewBtn.dataset.kbScope === "member" ? "member" : "team",
      previewBtn.dataset.kbMember || "",
      previewBtn.dataset.kbPath || "",
    );
    return;
  }

  const deleteDocBtn = event.target.closest("[data-kb-delete-doc]");
  if (deleteDocBtn) {
    const scope = deleteDocBtn.dataset.kbScope === "member" ? "member" : "team";
    const memberId = deleteDocBtn.dataset.kbMember || "";
    const path = deleteDocBtn.dataset.kbPath || "";
    try {
      const deleted = await kbDeleteDocument({ scope, memberId, path });
      if (!deleted) return;
      kbState.selection.delete(kbSelectionKey(scope, memberId, path));
      await loadKnowledgeBase();
      toast(`Deleted "${path}".`);
    } catch (err) {
      toast(`Could not delete document: ${err.message}`, true);
    }
  }
});

// Drag-and-drop upload on the main dropzone.
(() => {
  const dropzone = kbEl("kb-dropzone");
  const fileInput = kbEl("kb-file-input");
  if (!dropzone || !fileInput) return;
  let dragDepth = 0;

  const triggerBrowse = () => {
    if (kbUploadTarget().scope === "member" && !kbState.memberId) {
      toast("Select a member before uploading to a member knowledge base.", true);
      return;
    }
    fileInput.click();
  };

  dropzone.addEventListener("click", triggerBrowse);
  dropzone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      triggerBrowse();
    }
  });
  fileInput.addEventListener("change", () => {
    const files = Array.from(fileInput.files || []);
    fileInput.value = "";
    if (files.length) kbUploadFiles(files).catch((err) => toast(err.message, true));
  });
  dropzone.addEventListener("dragenter", (event) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepth += 1;
    dropzone.classList.add("is-dragover");
  });
  dropzone.addEventListener("dragover", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    dropzone.classList.add("is-dragover");
  });
  dropzone.addEventListener("dragleave", (event) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) dropzone.classList.remove("is-dragover");
  });
  dropzone.addEventListener("drop", (event) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepth = 0;
    dropzone.classList.remove("is-dragover");
    const files = Array.from(event.dataTransfer?.files || []);
    if (files.length) kbUploadFiles(files).catch((err) => toast(err.message, true));
  });
})();

// Retrieval form + example queries + preview clicks inside results.
kbEl("kb-retrieval-form")?.addEventListener("submit", (event) => {
  event.preventDefault();
  kbRunRetrieval();
});
kbEl("kb-retrieval-results")?.addEventListener("click", async (event) => {
  const example = event.target.closest("[data-kb-example]");
  if (example) {
    const queryInput = kbEl("kb-retrieval-query");
    if (queryInput) queryInput.value = example.dataset.kbExample || "";
    kbRunRetrieval(example.dataset.kbExample || "");
    return;
  }
  const previewBtn = event.target.closest("[data-kb-preview]");
  if (previewBtn) {
    await kbOpenPreview(
      previewBtn.dataset.kbScope === "member" ? "member" : "team",
      previewBtn.dataset.kbMember || "",
      previewBtn.dataset.kbPath || "",
    );
  }
});

// Populate retrieval member select when team data refreshes.
window.addEventListener("teams:members-refreshed", () => {
  kbSyncMembers();
  kbPopulateMemberSelect(kbEl("kb-retrieval-member"), kbEl("kb-member-select")?.value || kbState.memberId);
});

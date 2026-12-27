// 19d1-kb-modals.js — Knowledge Base dialogs: add documents, new folder, move documents, and document preview.
/* -------------------------------------------------------------------------- */
/* Modals                                                                     */
/* -------------------------------------------------------------------------- */

let kbModalShell = null;

function kbCloseModal() {
  kbModalShell?.close();
  kbModalShell = null;
  const root = kbEl("kb-modal-root");
  if (root) root.innerHTML = "";
}

function kbOpenModal(html, options = {}) {
  const root = kbEl("kb-modal-root");
  if (!root) return null;
  kbCloseModal();
  kbModalShell = openModalShell({
    host: root,
    backdropClass: "kb-modal-backdrop",
    dialogClass: `kb-modal ${options.wide ? "kb-modal-wide" : ""}`,
    label: options.title || "Knowledge Base",
    html,
    closeSelector: "[data-kb-modal-close]",
    locked: Boolean(options.locked),
    onClose: () => {
      kbModalShell = null;
      root.innerHTML = "";
    },
  });
  return kbModalShell.dialog;
}

async function kbLoadAllFolders() {
  const listing = await api("/api/knowledge-base?scope=all");
  return Array.isArray(listing.folders) ? listing.folders : [];
}

function kbFolderOptionsHtml(folders, scope, memberId, selected) {
  const relevant = folders.filter(
    (folder) => folder.scope === scope && (scope === "team" || folder.member_id === memberId),
  );
  const options = [`<option value="">Root (no folder)</option>`];
  for (const folder of relevant) {
    const path = folder.path;
    const label = path;
    options.push(
      `<option value="${escapeHtml(path)}" ${path === selected ? "selected" : ""}>${escapeHtml(label)}</option>`,
    );
  }
  return options.join("");
}

async function kbOpenAddDocumentModal() {
  let folders = [];
  try {
    folders = await kbLoadAllFolders();
  } catch (err) {
    toast(`Could not load folders: ${err.message}`, true);
    return;
  }
  const members = state.members || [];
  const defaultTier = kbState.scope === "member" ? "member" : "team";
  const defaultMember = kbState.memberId || members[0]?.id || "";
  const defaultDir = kbState.scope === "all" ? "" : kbState.directory || "";

  const modal = kbOpenModal(
    `
    <div class="exec-modal-head">
      <h2>Add documents</h2>
      <button type="button" class="ghost small" data-kb-modal-close>Close</button>
    </div>
    <form id="kb-add-doc-form" class="kb-form" novalidate>
      <div class="kb-form-row">
        <span class="kb-form-label">Knowledge base tier</span>
        <div class="kb-radio-row" role="radiogroup" aria-label="Knowledge base tier">
          <label class="kb-radio-pill"><input type="radio" name="kb-tier" value="team" ${defaultTier === "team" ? "checked" : ""} /><span>Team — shared with all members</span></label>
          <label class="kb-radio-pill"><input type="radio" name="kb-tier" value="member" ${defaultTier === "member" ? "checked" : ""} /><span>Member — private to one member</span></label>
        </div>
      </div>
      <div class="kb-form-row" id="kb-modal-member-row" ${defaultTier === "member" ? "" : "hidden"}>
        <label class="kb-form-label" for="kb-modal-member">Member</label>
        <select id="kb-modal-member" name="member_id"></select>
      </div>
      <div class="kb-form-row">
        <label class="kb-form-label" for="kb-modal-directory">Directory</label>
        <select id="kb-modal-directory" name="directory"></select>
      </div>
      <div class="kb-form-row">
        <span class="kb-form-label">Files</span>
        <div class="kb-modal-dropzone" id="kb-modal-dropzone" role="button" tabindex="0">
          <input type="file" id="kb-modal-file-input" multiple accept="${KB_ACCEPT}" hidden />
          <strong>Drag and drop files or a ZIP archive here</strong>
          <span class="meta">or click to choose multiple files (txt, csv, excel, doc, pdf, zip)</span>
        </div>
        <div id="kb-modal-files" class="kb-modal-files"></div>
      </div>
      <div id="kb-modal-error" class="kb-form-error hidden" role="alert"></div>
      <div class="form-actions kb-form-actions">
        <button type="button" class="ghost" data-kb-modal-close>Cancel</button>
        <button type="submit" class="primary" id="kb-modal-submit" disabled>Upload documents</button>
      </div>
    </form>
    `,
    { title: "Add documents" },
  );
  if (!modal) return;

  const memberSelect = modal.querySelector("#kb-modal-member");
  const tierInputs = [...modal.querySelectorAll('input[name="kb-tier"]')];
  const memberRow = modal.querySelector("#kb-modal-member-row");
  const dirSelect = modal.querySelector("#kb-modal-directory");
  const dropzone = modal.querySelector("#kb-modal-dropzone");
  const fileInput = modal.querySelector("#kb-modal-file-input");
  const fileListHost = modal.querySelector("#kb-modal-files");
  const errorEl = modal.querySelector("#kb-modal-error");
  const submitBtn = modal.querySelector("#kb-modal-submit");
  const form = modal.querySelector("#kb-add-doc-form");
  let selectedFiles = [];
  let uploading = false;

  kbPopulateMemberSelect(memberSelect, defaultMember);

  const currentTier = () => tierInputs.find((input) => input.checked)?.value || "team";
  const refreshDirOptions = () => {
    const tier = currentTier();
    const memberId = memberSelect.value || "";
    const previous = dirSelect.value || defaultDir;
    dirSelect.innerHTML = kbFolderOptionsHtml(folders, tier, memberId, previous);
    if (![...dirSelect.options].some((o) => o.value === previous)) dirSelect.value = "";
    memberRow.hidden = tier !== "member";
    if (tier === "member" && !memberId) {
      errorEl.textContent = "Create a member first to use a member-level knowledge base.";
      errorEl.classList.remove("hidden");
    } else {
      errorEl.classList.add("hidden");
    }
  };
  refreshDirOptions();

  tierInputs.forEach((input) => {
    input.addEventListener("change", () => {
      if (input.value === "team") dirSelect.value = "";
      refreshDirOptions();
    });
  });
  memberSelect.addEventListener("change", refreshDirOptions);

  const renderFiles = () => {
    if (!selectedFiles.length) {
      fileListHost.innerHTML = `<p class="meta">No files selected yet.</p>`;
    } else {
      fileListHost.innerHTML = selectedFiles
        .map(
          (file, index) => `
          <div class="kb-modal-file">
            <span class="kb-modal-file-icon">${escapeHtml((file.name.split(".").pop() || "file").toUpperCase().slice(0, 6))}</span>
            <span class="kb-modal-file-name">${escapeHtml(file.name)}</span>
            <span class="meta">${kbFormatBytes(file.size)}</span>
            <button type="button" class="ghost small" data-kb-remove-file="${index}" ${uploading ? "disabled" : ""}>Remove</button>
          </div>
        `,
        )
        .join("");
    }
    submitBtn.disabled = uploading || !selectedFiles.length;
    submitBtn.textContent = uploading
      ? `Uploading ${selectedFiles.length} file${selectedFiles.length === 1 ? "" : "s"}…`
      : `Upload ${selectedFiles.length || ""} document${selectedFiles.length === 1 ? "" : "s"}`.replace(/\s+/g, " ").trim();
  };
  renderFiles();

  fileListHost.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-kb-remove-file]");
    if (!btn || uploading) return;
    const index = Number(btn.dataset.kbRemoveFile);
    selectedFiles.splice(index, 1);
    renderFiles();
  });

  const addFiles = (files) => {
    if (uploading) return;
    const incoming = Array.from(files || []);
    if (!incoming.length) return;
    const seen = new Set(selectedFiles.map((f) => `${f.name}:${f.size}:${f.lastModified}`));
    for (const file of incoming) {
      const key = `${file.name}:${file.size}:${file.lastModified}`;
      if (seen.has(key)) continue;
      seen.add(key);
      selectedFiles.push(file);
    }
    errorEl.classList.add("hidden");
    renderFiles();
  };

  dropzone.addEventListener("click", () => {
    if (!uploading) fileInput.click();
  });
  dropzone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!uploading) fileInput.click();
    }
  });
  ["dragenter", "dragover"].forEach((type) => {
    dropzone.addEventListener(type, (event) => {
      event.preventDefault();
      event.stopPropagation();
      dropzone.classList.add("is-dragover");
    });
  });
  ["dragleave", "dragend"].forEach((type) => {
    dropzone.addEventListener(type, (event) => {
      event.preventDefault();
      dropzone.classList.remove("is-dragover");
    });
  });
  dropzone.addEventListener("drop", (event) => {
    event.preventDefault();
    event.stopPropagation();
    dropzone.classList.remove("is-dragover");
    addFiles(event.dataTransfer?.files);
  });
  fileInput.addEventListener("change", () => {
    addFiles(fileInput.files);
    fileInput.value = "";
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (uploading) return;
    const tier = currentTier();
    const memberId = tier === "member" ? memberSelect.value : "";
    if (tier === "member" && !memberId) {
      errorEl.textContent = "Select a member for this member-level knowledge base.";
      errorEl.classList.remove("hidden");
      return;
    }
    if (!selectedFiles.length) return;
    uploading = true;
    errorEl.classList.add("hidden");
    renderFiles();
    const target = {
      scope: tier,
      memberId,
      directory: dirSelect.value || "",
      label: tier === "member" ? `${kbMemberName(memberId)}${dirSelect.value ? ` / ${dirSelect.value}` : ""}` : `Team${dirSelect.value ? ` / ${dirSelect.value}` : ""}`,
    };
    const errors = [];
    const failedFiles = [];
    let importedCount = 0;
    let skippedCount = 0;
    for (const file of selectedFiles) {
      submitBtn.textContent = `Uploading ${file.name}…`;
      try {
        const query = kbQ({
          scope: target.scope,
          member_id: target.memberId,
          directory: target.directory,
          filename: file.name,
        });
        const result = await api(`/api/knowledge-base/upload${query}`, {
          method: "POST",
          headers: { "content-type": file.type || "application/octet-stream" },
          body: file,
        });
        if (result && result.archive) {
          importedCount += Number(result.archive.counts?.imported) || 0;
          skippedCount += Number(result.archive.counts?.skipped) || 0;
        } else {
          importedCount += 1;
        }
      } catch (err) {
        errors.push(`${file.name}: ${err.message}`);
        failedFiles.push(file);
      }
    }
    uploading = false;
    if (errors.length) {
      selectedFiles = failedFiles;
      errorEl.innerHTML = errors.map((line) => `<div>${escapeHtml(line)}</div>`).join("");
      errorEl.classList.remove("hidden");
      renderFiles();
      await loadKnowledgeBase();
      return;
    }
    kbState.scope = target.scope;
    kbState.memberId = target.scope === "member" ? target.memberId : kbState.memberId;
    kbState.directory = target.directory;
    kbCloseModal();
    await loadKnowledgeBase();
    const skippedNote = skippedCount
      ? ` Skipped ${skippedCount} archive entr${skippedCount === 1 ? "y" : "ies"}.`
      : "";
    toast(
      `Uploaded ${importedCount} file${importedCount === 1 ? "" : "s"} to ${target.label}.${skippedNote}`,
    );
  });
}

async function kbOpenNewFolderModal() {
  let folders = [];
  try {
    folders = await kbLoadAllFolders();
  } catch (err) {
    toast(`Could not load folders: ${err.message}`, true);
    return;
  }
  const members = state.members || [];
  const defaultTier = kbState.scope === "member" ? "member" : "team";
  const defaultMember = kbState.memberId || members[0]?.id || "";
  const defaultParent = kbState.scope === "all" ? "" : kbState.directory || "";

  const modal = kbOpenModal(
    `
    <div class="exec-modal-head">
      <h2>New folder</h2>
      <button type="button" class="ghost small" data-kb-modal-close>Close</button>
    </div>
    <form id="kb-new-folder-form" class="kb-form" novalidate>
      <div class="kb-form-row">
        <span class="kb-form-label">Knowledge base tier</span>
        <div class="kb-radio-row" role="radiogroup" aria-label="Knowledge base tier">
          <label class="kb-radio-pill"><input type="radio" name="kb-folder-tier" value="team" ${defaultTier === "team" ? "checked" : ""} /><span>Team</span></label>
          <label class="kb-radio-pill"><input type="radio" name="kb-folder-tier" value="member" ${defaultTier === "member" ? "checked" : ""} /><span>Member</span></label>
        </div>
      </div>
      <div class="kb-form-row" id="kb-folder-member-row" ${defaultTier === "member" ? "" : "hidden"}>
        <label class="kb-form-label" for="kb-folder-member">Member</label>
        <select id="kb-folder-member" name="member_id"></select>
      </div>
      <div class="kb-form-row">
        <label class="kb-form-label" for="kb-folder-parent">Parent directory</label>
        <select id="kb-folder-parent" name="directory"></select>
      </div>
      <div class="kb-form-row">
        <label class="kb-form-label" for="kb-folder-name">Folder name</label>
        <input type="text" id="kb-folder-name" name="name" maxlength="200" placeholder="e.g. policies" autocomplete="off" required />
        <span class="meta">Use clear, short names. You can create nested folders from inside a folder.</span>
      </div>
      <div id="kb-folder-error" class="kb-form-error hidden" role="alert"></div>
      <div class="form-actions kb-form-actions">
        <button type="button" class="ghost" data-kb-modal-close>Cancel</button>
        <button type="submit" class="primary" id="kb-folder-submit">Create folder</button>
      </div>
    </form>
    `,
    { title: "New folder" },
  );
  if (!modal) return;

  const memberSelect = modal.querySelector("#kb-folder-member");
  const tierInputs = [...modal.querySelectorAll('input[name="kb-folder-tier"]')];
  const memberRow = modal.querySelector("#kb-folder-member-row");
  const parentSelect = modal.querySelector("#kb-folder-parent");
  const nameInput = modal.querySelector("#kb-folder-name");
  const errorEl = modal.querySelector("#kb-folder-error");
  const submitBtn = modal.querySelector("#kb-folder-submit");
  const form = modal.querySelector("#kb-new-folder-form");
  kbPopulateMemberSelect(memberSelect, defaultMember);

  const currentTier = () => tierInputs.find((input) => input.checked)?.value || "team";
  const refreshParents = () => {
    const tier = currentTier();
    const memberId = memberSelect.value || "";
    const previous = parentSelect.value || defaultParent;
    parentSelect.innerHTML = kbFolderOptionsHtml(folders, tier, memberId, previous);
    if (![...parentSelect.options].some((o) => o.value === previous)) parentSelect.value = "";
    memberRow.hidden = tier !== "member";
  };
  refreshParents();
  tierInputs.forEach((input) => input.addEventListener("change", () => {
    if (input.value === "team") parentSelect.value = "";
    refreshParents();
  }));
  memberSelect.addEventListener("change", refreshParents);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const tier = currentTier();
    const memberId = tier === "member" ? memberSelect.value : "";
    const name = nameInput.value.trim();
    if (tier === "member" && !memberId) {
      errorEl.textContent = "Select a member.";
      errorEl.classList.remove("hidden");
      return;
    }
    if (!name) {
      errorEl.textContent = "Enter a folder name.";
      errorEl.classList.remove("hidden");
      nameInput.focus();
      return;
    }
    if (name.includes("/")) {
      errorEl.textContent = "Folder name cannot contain slashes. Pick a parent directory instead.";
      errorEl.classList.remove("hidden");
      return;
    }
    submitBtn.disabled = true;
    errorEl.classList.add("hidden");
    try {
      const payload = await api("/api/knowledge-base/directories", {
        method: "POST",
        body: JSON.stringify({
          scope: tier,
          member_id: memberId || undefined,
          directory: parentSelect.value || "",
          name,
        }),
      });
      kbState.scope = tier;
      if (tier === "member") kbState.memberId = memberId;
      kbState.directory = payload.directory?.path || name;
      kbCloseModal();
      await loadKnowledgeBase();
      toast(`Created folder "${payload.directory?.path || name}".`);
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.classList.remove("hidden");
      submitBtn.disabled = false;
    }
  });
  nameInput.focus();
}

function kbIsPdfPath(path) {
  return /\.pdf$/i.test(String(path || ""));
}

function kbOpenMoveDocumentsModal() {
  const items = kbSelectedDocuments();
  if (!items.length) {
    toast("Select at least one document to move.", true);
    return;
  }
  const members = state.members || [];
  const selectedScopes = new Set(items.map((item) => item.scope));
  const defaultTier =
    selectedScopes.size === 1 && selectedScopes.has("team") && members.length ? "member" : "team";
  const defaultMember = kbState.memberId || members[0]?.id || "";
  const previewNames = items
    .slice(0, 4)
    .map((item) => item.name)
    .join(", ");
  const moreCount = items.length > 4 ? ` and ${items.length - 4} more` : "";
  const itemCountLabel = `${items.length} document${items.length === 1 ? "" : "s"}`;

  const modal = kbOpenModal(
    `
    <div class="exec-modal-head">
      <h2>Move documents</h2>
      <button type="button" class="ghost small" data-kb-modal-close>Close</button>
    </div>
    <form id="kb-move-form" class="kb-form" novalidate>
      <p class="meta kb-move-summary">${escapeHtml(itemCountLabel)} selected: ${escapeHtml(previewNames)}${escapeHtml(moreCount)}</p>
      <div class="kb-form-row">
        <span class="kb-form-label">Destination</span>
        <div class="kb-radio-row" role="radiogroup" aria-label="Destination knowledge base">
          <label class="kb-radio-pill"><input type="radio" name="kb-move-tier" value="team" ${defaultTier === "team" ? "checked" : ""} /><span>Team — shared with all members</span></label>
          <label class="kb-radio-pill"><input type="radio" name="kb-move-tier" value="member" ${defaultTier === "member" ? "checked" : ""} ${members.length ? "" : "disabled"} /><span>Member — private to one member</span></label>
        </div>
      </div>
      <div class="kb-form-row" id="kb-move-member-row" ${defaultTier === "member" ? "" : "hidden"}>
        <label class="kb-form-label" for="kb-move-member">Member</label>
        <select id="kb-move-member" name="member_id"></select>
      </div>
      <p class="meta" id="kb-move-note"></p>
      <div id="kb-move-error" class="kb-form-error hidden" role="alert"></div>
      <div class="form-actions kb-form-actions">
        <button type="button" class="ghost" data-kb-modal-close>Cancel</button>
        <button type="submit" class="primary" id="kb-move-submit">Move ${escapeHtml(itemCountLabel)}</button>
      </div>
    </form>
    `,
    { title: "Move documents" },
  );
  if (!modal) return;

  const memberSelect = modal.querySelector("#kb-move-member");
  const tierInputs = [...modal.querySelectorAll('input[name="kb-move-tier"]')];
  const memberRow = modal.querySelector("#kb-move-member-row");
  const noteEl = modal.querySelector("#kb-move-note");
  const errorEl = modal.querySelector("#kb-move-error");
  const submitBtn = modal.querySelector("#kb-move-submit");
  const form = modal.querySelector("#kb-move-form");
  kbPopulateMemberSelect(memberSelect, defaultMember);

  const currentTier = () => tierInputs.find((input) => input.checked)?.value || "team";
  const refreshNote = () => {
    const tier = currentTier();
    const memberId = memberSelect.value || "";
    memberRow.hidden = tier !== "member";
    if (tier === "member" && !memberId) {
      noteEl.textContent =
        "Create a member first to move documents into a member knowledge base.";
      submitBtn.disabled = true;
      return;
    }
    submitBtn.disabled = false;
    const destination = kbTierDestinationLabel(tier, memberId);
    noteEl.textContent =
      tier === "member"
        ? `Documents move to ${destination} and become available only to that member's agent. Folder paths are preserved.`
        : `Documents move to ${destination} and become available to all members. Folder paths are preserved.`;
  };
  refreshNote();
  tierInputs.forEach((input) => input.addEventListener("change", refreshNote));
  memberSelect.addEventListener("change", refreshNote);

  let moving = false;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (moving) return;
    const tier = currentTier();
    const memberId = tier === "member" ? memberSelect.value : "";
    if (tier === "member" && !memberId) {
      errorEl.textContent = "Select a member for this member-level knowledge base.";
      errorEl.classList.remove("hidden");
      return;
    }
    moving = true;
    submitBtn.disabled = true;
    errorEl.classList.add("hidden");
    submitBtn.textContent = "Moving…";
    try {
      const payload = await api("/api/knowledge-base/move", {
        method: "POST",
        body: JSON.stringify({
          items: items.map((item) => ({
            scope: item.scope,
            member_id: item.scope === "member" ? item.member_id || "" : undefined,
            path: item.path,
          })),
          target: { scope: tier, member_id: tier === "member" ? memberId : undefined },
        }),
      });
      const moved = Array.isArray(payload.moved) ? payload.moved : [];
      const skipped = Array.isArray(payload.skipped) ? payload.skipped : [];
      for (const entry of moved) {
        kbState.selection.delete(
          kbSelectionKey(
            entry.from?.scope || "team",
            entry.from?.member_id || "",
            entry.from?.path || "",
          ),
        );
      }
      if (!moved.length && skipped.length) {
        moving = false;
        submitBtn.disabled = false;
        submitBtn.textContent = `Move ${itemCountLabel}`;
        errorEl.innerHTML = skipped
          .map((entry) => `<div>${escapeHtml(entry.path)}: ${escapeHtml(entry.reason)}</div>`)
          .join("");
        errorEl.classList.remove("hidden");
        return;
      }
      kbCloseModal();
      await loadKnowledgeBase();
      const destination = kbTierDestinationLabel(tier, memberId);
      if (skipped.length) {
        const detail = skipped[0]?.reason ? String(skipped[0].reason).replace(/\.$/, "") : "";
        const reason = detail ? ` (${detail})` : "";
        toast(
          `Moved ${moved.length} document${moved.length === 1 ? "" : "s"} to ${destination}; skipped ${skipped.length}${reason}.`,
          true,
        );
      } else {
        toast(`Moved ${moved.length} document${moved.length === 1 ? "" : "s"} to ${destination}.`);
      }
    } catch (err) {
      moving = false;
      submitBtn.disabled = false;
      submitBtn.textContent = `Move ${itemCountLabel}`;
      errorEl.textContent = err.message;
      errorEl.classList.remove("hidden");
    }
  });
}

async function kbOpenPreview(scope, memberId, path) {
  const isPdf = kbIsPdfPath(path);
  const modal = kbOpenModal(
    `
    <div class="exec-modal-head">
      <div class="kb-preview-head">
        <h2 id="kb-preview-title">${escapeHtml(path.split("/").pop() || path)}</h2>
        <p class="meta" id="kb-preview-meta"></p>
      </div>
      <div class="kb-preview-actions">
        <a class="ghost small" id="kb-preview-download" href="#" download>Download</a>
        <button type="button" class="ghost small" data-kb-modal-close>Close</button>
      </div>
    </div>
    <div class="kb-preview-body${isPdf ? " kb-preview-body-pdf" : ""}">
      <p class="meta" id="kb-preview-status">Loading preview…</p>
      <iframe id="kb-preview-pdf" class="kb-preview-pdf hidden" title="PDF preview"></iframe>
      <pre id="kb-preview-text" class="kb-preview-text hidden"></pre>
    </div>
    `,
    { title: "Document preview", wide: true },
  );
  if (!modal) return;
  try {
    const query = kbQ({ scope, member_id: scope === "member" ? memberId : "", path, max_chars: 50000 });
    const result = await api(`/api/knowledge-base/file${query}`);
    const doc = result.document || {};
    const titleEl = modal.querySelector("#kb-preview-title");
    if (titleEl) titleEl.textContent = doc.name || path;
    const metaEl = modal.querySelector("#kb-preview-meta");
    if (metaEl) {
      const tierText = scope === "team" ? "Team" : `Member · ${doc.member_name || kbMemberName(memberId)}`;
      metaEl.textContent = `${tierText} · ${doc.path || path} · ${kbFormatBytes(doc.size)} · updated ${kbFormatDate(doc.updated_at)}`;
    }
    const downloadEl = modal.querySelector("#kb-preview-download");
    if (downloadEl) {
      downloadEl.href = `${kbTeamApiBase()}/knowledge-base/download${kbQ({
        scope,
        member_id: scope === "member" ? memberId : "",
        path,
      })}`;
      downloadEl.setAttribute("download", doc.name || path.split("/").pop() || "document");
    }
    const statusEl = modal.querySelector("#kb-preview-status");
    const pdfEl = modal.querySelector("#kb-preview-pdf");
    if (isPdf) {
      // Render PDFs with the browser's built-in viewer instead of dumping
      // extracted text/stream data into the modal.
      if (pdfEl) {
        const viewerUrl = `${kbTeamApiBase()}/knowledge-base/download${kbQ({
          scope,
          member_id: scope === "member" ? memberId : "",
          path,
          inline: 1,
        })}`;
        pdfEl.setAttribute("title", `PDF preview: ${doc.name || path.split("/").pop() || path}`);
        pdfEl.addEventListener(
          "load",
          () => {
            if (statusEl) statusEl.classList.add("hidden");
          },
          { once: true },
        );
        if (statusEl) statusEl.textContent = "Loading PDF preview…";
        pdfEl.src = viewerUrl;
        pdfEl.classList.remove("hidden");
      }
      return;
    }
    const textEl = modal.querySelector("#kb-preview-text");
    if (result.extraction_status === "extracted" && result.text) {
      if (statusEl) {
        statusEl.textContent = result.truncated
          ? `Showing first ${result.text.length.toLocaleString()} of ${result.total_chars.toLocaleString()} characters of extracted text.`
          : `${result.total_chars.toLocaleString()} characters of extracted text.`;
      }
      if (textEl) {
        textEl.textContent = result.text;
        textEl.classList.remove("hidden");
      }
    } else {
      if (statusEl) {
        statusEl.textContent =
          result.error ||
          "No extractable text was found in this document. The file is still stored and can be downloaded.";
      }
    }
  } catch (err) {
    const statusEl = modal.querySelector("#kb-preview-status");
    if (statusEl) statusEl.textContent = `Could not load preview: ${err.message}`;
  }
}


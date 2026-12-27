// 19d-knowledge-base.js — Two-tier Knowledge Base (team + member): state, page loading, document table, uploads, and delete actions.
const KB_ACCEPT = ".txt,.md,.markdown,.csv,.tsv,.xlsx,.xlsm,.xlsb,.xls,.docx,.doc,.rtf,.pdf,.zip";
const KB_FILE_TYPE_LABELS = {
  txt: "TXT",
  csv: "CSV",
  excel: "XLS",
  doc: "DOC",
  pdf: "PDF",
};

const kbState = {
  teamId: null,
  scope: "all",
  memberId: "",
  directory: "",
  tab: "sources",
  listing: null,
  loading: false,
  search: "",
  typeFilter: "",
  uploads: [],
  showUploads: false,
  selection: new Map(),
  retrieval: { results: null, loading: false, error: "", ran: false },
  usage: null,
  usageLoading: false,
  usageError: "",
  usageToken: 0,
  loadToken: 0,
};

function kbSelectionKey(scope, memberId, path) {
  return `${scope}:${scope === "member" ? memberId || "" : ""}:${path}`;
}

function kbSelectedDocuments() {
  return [...kbState.selection.values()];
}

function kbTierDestinationLabel(scope, memberId) {
  return scope === "member" ? `${kbMemberName(memberId)}'s private knowledge base` : "the Team knowledge base";
}

function kbRenderSelection() {
  const bar = kbEl("kb-selection-bar");
  const countEl = kbEl("kb-selection-count");
  const count = kbState.selection.size;
  if (bar) bar.classList.toggle("hidden", count === 0);
  if (countEl) {
    countEl.textContent = `${count} document${count === 1 ? "" : "s"} selected`;
  }
}

function kbSyncSelectAll(docs) {
  const selectAll = kbEl("kb-select-all");
  if (!selectAll) return;
  const list = Array.isArray(docs) ? docs : [];
  const selectedCount = list.filter((doc) =>
    kbState.selection.has(kbSelectionKey(doc.scope, doc.member_id || "", doc.path)),
  ).length;
  selectAll.checked = list.length > 0 && selectedCount === list.length;
  selectAll.indeterminate = selectedCount > 0 && selectedCount < list.length;
  selectAll.disabled = list.length === 0;
}

function kbEl(id) {
  return document.getElementById(id);
}

function kbTeamApiBase() {
  return `/api/team/${encodeURIComponent(activeTeamId || "")}`;
}

function kbMemberName(memberId) {
  if (!memberId) return "Member";
  const member = (state.members || []).find((m) => m.id === memberId);
  return member?.name || memberId;
}

function kbFormatDate(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function kbFormatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function kbQ(params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `?${query}` : "";
}

function kbScopeLabel(scope) {
  return scope === "team" ? "Team" : scope === "member" ? "Member" : "All";
}

function kbTierBadgeHtml(scope, memberId, memberName) {
  if (scope === "team") {
    return `<span class="kb-badge kb-badge-team">Team</span>`;
  }
  const label = memberName || kbMemberName(memberId);
  return `<span class="kb-badge kb-badge-member" title="Private to ${escapeHtml(label)}">Member</span>`;
}

function kbFileIconHtml(fileType) {
  const type = KB_FILE_TYPE_LABELS[fileType] ? fileType : "txt";
  return `<span class="kb-file-icon kb-file-${type}" aria-hidden="true">${KB_FILE_TYPE_LABELS[type]}</span>`;
}

function kbPopulateMemberSelect(select, selected) {
  if (!select) return;
  const members = state.members || [];
  const options = ['<option value="">Select a member</option>'];
  for (const member of members) {
    options.push(
      `<option value="${escapeHtml(member.id)}">${escapeHtml(member.name || member.id)}</option>`,
    );
  }
  select.innerHTML = options.join("");
  if (selected && members.some((m) => m.id === selected)) select.value = selected;
  else if (members.length) select.value = selected || members[0].id;
  else select.value = "";
}

function kbSyncMembers() {
  const members = state.members || [];
  if (kbState.memberId && !members.some((m) => m.id === kbState.memberId)) {
    kbState.memberId = "";
  }
  if (!kbState.memberId && members.length) {
    kbState.memberId = members[0].id;
  }
  kbPopulateMemberSelect(kbEl("kb-member-select"), kbState.memberId);
  const retrievalSelect = kbEl("kb-retrieval-member");
  if (retrievalSelect) {
    const current = retrievalSelect.value || kbState.memberId;
    kbPopulateMemberSelect(retrievalSelect, current);
  }
}

/* -------------------------------------------------------------------------- */
/* Page entry + loading                                                       */
/* -------------------------------------------------------------------------- */

function showKnowledgeBasePage(options = {}) {
  const view = kbEl("knowledge-base-view");
  if (!view) return;
  hideAllViews();
  view.classList.remove("hidden");
  setChromeMode("team");
  setWorkspaceNavActive("hs-nav-knowledge");
  stopMemberLogsPolling();

  const teamChanged = kbState.teamId !== activeTeamId;
  if (teamChanged) {
    kbState.teamId = activeTeamId;
    kbState.scope = "all";
    kbState.memberId = "";
    kbState.directory = "";
    kbState.search = "";
    kbState.typeFilter = "";
    kbState.uploads = [];
    kbState.showUploads = false;
    kbState.selection = new Map();
    kbState.retrieval = { results: null, loading: false, error: "", ran: false };
    kbState.usage = null;
    kbState.usageLoading = false;
    kbState.usageError = "";
    kbState.usageToken += 1;
    const searchInput = kbEl("kb-search-input");
    if (searchInput) searchInput.value = "";
    const typeFilter = kbEl("kb-type-filter");
    if (typeFilter) typeFilter.value = "";
    const results = kbEl("kb-retrieval-results");
    if (results) results.innerHTML = "";
  }
  if (options.scope) kbState.scope = options.scope;
  if (options.memberId) kbState.memberId = options.memberId;
  if (options.scope && options.scope !== "all" && options.directory === undefined) {
    kbState.directory = "";
  }
  if (options.directory !== undefined) kbState.directory = options.directory;
  if (options.tab) kbState.tab = options.tab;

  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  activeWorkflowId = null;

  kbSyncMembers();
  kbApplyTabVisibility();
  const teamName = kbEl("team-name")?.textContent || "Team";
  document.title = `Knowledge Base · ${teamName} · Team`;
  kbRenderFromState();
  loadKnowledgeBase().catch((err) => toast(err.message, true));
  loadKnowledgeUsage();
}

async function loadKnowledgeBase() {
  if (!activeTeamId) return;
  const token = ++kbState.loadToken;
  const teamId = activeTeamId;
  kbState.loading = true;
  kbRenderDocList();
  try {
    const query = kbQ({
      scope: kbState.scope,
      member_id: kbState.scope === "member" ? kbState.memberId : "",
      directory: kbState.scope === "all" ? "" : kbState.directory,
    });
    const listing = await api(`/api/knowledge-base${query}`);
    if (token !== kbState.loadToken || teamId !== activeTeamId) return;
    kbState.listing = listing;
    if (kbState.scope === "member" && listing.member_id) kbState.memberId = listing.member_id;
    if (kbState.directory && listing.directory !== kbState.directory) {
      kbState.directory = listing.directory || "";
    }
  } catch (err) {
    if (token !== kbState.loadToken) return;
    kbState.listing = null;
    toast(`Could not load knowledge base: ${err.message}`, true);
  } finally {
    if (token === kbState.loadToken) {
      kbState.loading = false;
      kbRenderFromState();
    }
  }
}

function kbApplyTabVisibility() {
  const sources = kbState.tab === "sources";
  const retrieval = kbState.tab === "retrieval";
  const usage = kbState.tab === "usage";
  kbEl("kb-sources-panel")?.classList.toggle("hidden", !sources);
  kbEl("kb-retrieval-panel")?.classList.toggle("hidden", !retrieval);
  kbEl("kb-usage-panel")?.classList.toggle("hidden", !usage);
  kbEl("kb-tab-sources")?.classList.toggle("is-active", sources);
  kbEl("kb-tab-retrieval")?.classList.toggle("is-active", retrieval);
  kbEl("kb-tab-usage")?.classList.toggle("is-active", usage);
  kbEl("kb-tab-sources")?.setAttribute("aria-selected", String(sources));
  kbEl("kb-tab-retrieval")?.setAttribute("aria-selected", String(retrieval));
  kbEl("kb-tab-usage")?.setAttribute("aria-selected", String(usage));
}

function kbRenderFromState() {
  kbRenderScopeControls();
  kbRenderCounts();
  kbRenderTree();
  kbRenderBreadcrumb();
  kbRenderDropzoneHint();
  kbRenderDocList();
  kbRenderSelection();
  kbRenderUploadStatus();
  kbRenderRetrievalResults();
  kbRenderUsage();
}

function kbRenderScopeControls() {
  document.querySelectorAll("#kb-scope-tabs [data-kb-scope]").forEach((btn) => {
    const active = btn.dataset.kbScope === kbState.scope;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  const picker = kbEl("kb-member-picker");
  picker?.classList.toggle("hidden", kbState.scope !== "member");
  const select = kbEl("kb-member-select");
  if (select && select.value !== kbState.memberId) select.value = kbState.memberId || "";
}

function kbRenderCounts() {
  const el = kbEl("kb-counts");
  if (!el) return;
  const counts = kbState.listing?.counts;
  if (!counts) {
    el.textContent = "";
    return;
  }
  el.textContent = `${counts.team} team · ${counts.member} member · ${counts.total} total`;
}

function kbRenderTree() {
  const host = kbEl("kb-dir-tree");
  if (!host) return;
  if (!kbState.listing) {
    host.innerHTML = `<p class="kb-dir-empty meta">Loading folders…</p>`;
    return;
  }
  const tree = Array.isArray(kbState.listing.tree) ? kbState.listing.tree : [];
  const scope = kbState.scope;
  const isAll = scope === "all";
  const rootLabel = isAll ? "Team files" : "All files";
  const rootActive = isAll ? true : kbState.directory === "";
  const parts = [];
  parts.push(`
    <button type="button" class="kb-dir-item kb-dir-root ${rootActive ? "is-active" : ""}" data-kb-dir="" data-kb-dir-scope="${isAll ? "team" : scope}">
      <span class="kb-dir-icon" aria-hidden="true">▾</span>
      <span class="kb-dir-name">${rootLabel}</span>
    </button>
  `);
  const renderNodes = (nodes, depth) => {
    for (const node of nodes || []) {
      const active = !isAll && kbState.directory === node.path;
      const ancestor = !isAll && kbState.directory.startsWith(`${node.path}/`);
      parts.push(`
        <div class="kb-dir-row ${active ? "is-active" : ""} ${ancestor ? "is-ancestor" : ""}" style="--kb-depth:${depth}">
          <button type="button" class="kb-dir-item" data-kb-dir="${escapeHtml(node.path)}" data-kb-dir-scope="${isAll ? "team" : scope}">
            <span class="kb-dir-icon" aria-hidden="true">
              <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2.5 6.25A1.75 1.75 0 014.25 4.5h3.1c.46 0 .9.18 1.23.5l1.07 1.05h5.85a1.75 1.75 0 011.75 1.75v5.95a1.75 1.75 0 01-1.75 1.75H4.25a1.75 1.75 0 01-1.75-1.75V6.25z" stroke-linejoin="round"/></svg>
            </span>
            <span class="kb-dir-name">${escapeHtml(node.name)}</span>
          </button>
          <button type="button" class="kb-dir-delete" data-kb-delete-dir="${escapeHtml(node.path)}" data-kb-dir-member="${escapeHtml(isAll ? "" : kbState.memberId || "")}" title="Delete folder" aria-label="Delete folder ${escapeHtml(node.path)}">×</button>
        </div>
      `);
      renderNodes(node.children, depth + 1);
    }
  };
  renderNodes(tree, 0);
  if (isAll) {
    parts.push(`<p class="kb-dir-hint meta">Select Team or Member above to browse member folders.</p>`);
  } else if (!tree.length) {
    parts.push(`<p class="kb-dir-empty meta">No folders yet. Create one with New folder.</p>`);
  }
  host.innerHTML = parts.join("");
}

function kbRenderBreadcrumb() {
  const host = kbEl("kb-crumb-row");
  if (!host) return;
  if (kbState.scope === "all") {
    host.innerHTML = `<span class="kb-crumb-static">All knowledge bases</span><span class="meta">Team and every member tier</span>`;
    return;
  }
  const scope = kbState.scope;
  const rootLabel = scope === "team" ? "Team knowledge base" : `${kbMemberName(kbState.memberId)}'s knowledge base`;
  const segments = kbState.directory ? kbState.directory.split("/") : [];
  const crumbs = [
    `<button type="button" class="kb-crumb-btn ${segments.length ? "" : "is-current"}" data-kb-crumb="">${escapeHtml(rootLabel)}</button>`,
  ];
  let prefix = "";
  segments.forEach((segment, index) => {
    prefix = prefix ? `${prefix}/${segment}` : segment;
    const current = index === segments.length - 1;
    crumbs.push(
      `<span class="kb-crumb-sep" aria-hidden="true">/</span>
       <button type="button" class="kb-crumb-btn ${current ? "is-current" : ""}" data-kb-crumb="${escapeHtml(prefix)}">${escapeHtml(segment)}</button>`,
    );
  });
  host.innerHTML = crumbs.join("");
}

function kbUploadTarget() {
  if (kbState.scope === "member") {
    return {
      scope: "member",
      memberId: kbState.memberId || "",
      directory: kbState.directory || "",
      label: `${kbMemberName(kbState.memberId)}${kbState.directory ? ` / ${kbState.directory}` : ""}`,
    };
  }
  return {
    scope: "team",
    memberId: "",
    directory: kbState.scope === "team" ? kbState.directory || "" : "",
    label: `Team${kbState.scope === "team" && kbState.directory ? ` / ${kbState.directory}` : ""}`,
  };
}

function kbRenderDropzoneHint() {
  const hint = kbEl("kb-dropzone-hint");
  if (!hint) return;
  const target = kbUploadTarget();
  if (target.scope === "member" && !target.memberId) {
    hint.textContent = "Select a member above to upload to their private knowledge base.";
    return;
  }
  hint.textContent = `Uploads go to ${target.label}. Supports txt, csv, excel, doc, pdf, and ZIP archives.`;
}

function kbFilteredDocuments() {
  const docs = Array.isArray(kbState.listing?.documents) ? kbState.listing.documents : [];
  const search = kbState.search.trim().toLowerCase();
  const type = kbState.typeFilter;
  return docs.filter((doc) => {
    if (type && doc.file_type !== type) return false;
    if (!search) return true;
    return (
      String(doc.name || "").toLowerCase().includes(search) ||
      String(doc.path || "").toLowerCase().includes(search) ||
      String(doc.member_name || "").toLowerCase().includes(search) ||
      kbMemberName(doc.member_id).toLowerCase().includes(search)
    );
  });
}

function kbRenderDocList() {
  const host = kbEl("kb-doc-list");
  if (!host) return;
  const listLoading = kbState.loading && !kbState.listing;
  if (listLoading) {
    host.innerHTML = `<div class="kb-empty"><p class="meta">Loading documents…</p></div>`;
    kbSyncSelectAll([]);
    return;
  }
  if (!kbState.listing) {
    host.innerHTML = `<div class="kb-empty"><strong>Could not load documents</strong><p class="meta">Try refreshing the page.</p></div>`;
    kbSyncSelectAll([]);
    return;
  }
  const allDocs = kbFilteredDocuments();
  kbSyncSelectAll(allDocs);
  if (!allDocs.length) {
    const filtered = kbState.search.trim() || kbState.typeFilter;
    const memberNeeded = kbState.scope === "member" && !kbState.memberId;
    const title = filtered ? "No documents match your filters" : "No documents found";
    const sub = memberNeeded
      ? "This team has no members yet. Create a member to add private knowledge."
      : filtered
        ? "Try a different search term or clear the filters."
        : kbState.scope === "all"
          ? "This team has no attached documents yet."
          : kbState.scope === "team"
            ? "This team knowledge base has no attached documents yet."
            : `${escapeHtml(kbMemberName(kbState.memberId))} has no private documents yet.`;
    host.innerHTML = `
      <div class="kb-empty">
        <div class="kb-empty-icon" aria-hidden="true">
          <svg viewBox="0 0 20 20" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2.5 6.25A1.75 1.75 0 014.25 4.5h3.1c.46 0 .9.18 1.23.5l1.07 1.05h5.85a1.75 1.75 0 011.75 1.75v5.95a1.75 1.75 0 01-1.75 1.75H4.25a1.75 1.75 0 01-1.75-1.75V6.25z" stroke-linejoin="round"/></svg>
        </div>
        <strong>${title}</strong>
        <p class="meta">${sub}</p>
        ${filtered || memberNeeded ? "" : `<button type="button" class="primary" data-kb-open-add>Add document</button>`}
      </div>
    `;
    return;
  }
  const usageMap = resourceUsageItemMap(kbState.usage);
  const page = sliceTablePage("kb-docs", allDocs);
  const rows = page.rows.map((doc) => {
    const scope = doc.scope;
    const memberId = doc.member_id || "";
    const selectionKey = kbSelectionKey(scope, memberId, doc.path);
    const selected = kbState.selection.has(selectionKey);
    const usageHtml = kbState.usage
      ? resourceUsageInlineHtml(usageMap.get(selectionKey) || null)
      : "";
    const owner =
      scope === "team" ? "Team" : escapeHtml(doc.member_name || kbMemberName(memberId));
    const available =
      scope === "team"
        ? "All members"
        : `Only ${escapeHtml(doc.member_name || kbMemberName(memberId))}`;
    const previewAttrs = `data-kb-preview data-kb-scope="${escapeHtml(scope)}" data-kb-member="${escapeHtml(memberId)}" data-kb-path="${escapeHtml(doc.path)}"`;
    const downloadUrl = `${kbTeamApiBase()}/knowledge-base/download${kbQ({
      scope,
      member_id: memberId,
      path: doc.path,
    })}`;
    const pathMeta =
      scope === "all" && doc.directory ? `${escapeHtml(doc.directory)} · ${kbFormatBytes(doc.size)}` : kbFormatBytes(doc.size);
    return `
      <div class="kb-doc-row ${selected ? "is-selected" : ""}">
        <div class="kb-col-select">
          <input type="checkbox" class="kb-doc-select" data-kb-select-doc data-kb-scope="${escapeHtml(scope)}" data-kb-member="${escapeHtml(memberId)}" data-kb-path="${escapeHtml(doc.path)}" data-kb-name="${escapeHtml(doc.name)}" aria-label="Select ${escapeHtml(doc.name)}" ${selected ? "checked" : ""} />
        </div>
        <div class="kb-col-name">
          <button type="button" class="kb-doc-name-btn" ${previewAttrs}>
            ${kbFileIconHtml(doc.file_type)}
            <span class="kb-doc-name-text">
              <span class="kb-doc-name">${escapeHtml(doc.name)}</span>
              <span class="kb-doc-path meta">${pathMeta}</span>
              ${usageHtml}
            </span>
          </button>
        </div>
        <div class="kb-col-tier">${kbTierBadgeHtml(scope, memberId, doc.member_name)}</div>
        <div class="kb-col-owner">${owner}</div>
        <div class="kb-col-updated">${escapeHtml(kbFormatDate(doc.updated_at))}</div>
        <div class="kb-col-available">${available}</div>
        <div class="kb-col-actions">
          <button type="button" class="ghost small" ${previewAttrs}>Preview</button>
          <a class="ghost small kb-download-link" href="${downloadUrl}" download="${escapeHtml(doc.name)}">Download</a>
          <button type="button" class="ghost small danger" data-kb-delete-doc data-kb-scope="${escapeHtml(scope)}" data-kb-member="${escapeHtml(memberId)}" data-kb-path="${escapeHtml(doc.path)}">Delete</button>
        </div>
      </div>
    `;
  });
  host.innerHTML = `${rows.join("")}${renderTablePagerHtml({ id: "kb-docs", ...page })}`;
}

registerTableRenderer("kb-docs", () => kbRenderDocList());

function kbRenderUploadStatus() {
  const host = kbEl("kb-upload-status");
  if (!host) return;
  if (!kbState.showUploads || !kbState.uploads.length) {
    host.classList.add("hidden");
    host.innerHTML = "";
    return;
  }
  host.classList.remove("hidden");
  const items = kbState.uploads
    .map((item) => {
      const statusLabel =
        item.status === "uploading"
          ? "Uploading…"
          : item.status === "done"
            ? item.summary || "Uploaded"
            : "Failed";
      return `
        <div class="kb-upload-item is-${item.status}">
          <span class="kb-upload-name">${escapeHtml(item.name)}</span>
          <span class="kb-upload-state">${statusLabel}${item.note ? ` · ${escapeHtml(item.note)}` : ""}${item.error ? `: ${escapeHtml(item.error)}` : ""}</span>
        </div>
      `;
    })
    .join("");
  host.innerHTML = `
    <div class="kb-upload-head">
      <strong>Uploads</strong>
      <button type="button" class="ghost small" data-kb-dismiss-uploads>Dismiss</button>
    </div>
    <div class="kb-upload-list">${items}</div>
  `;
}

/* -------------------------------------------------------------------------- */
/* Uploads                                                                    */
/* -------------------------------------------------------------------------- */

function kbApplyUploadResult(item, result) {
  if (result && result.archive) {
    const archive = result.archive;
    const imported =
      Number(archive.counts && archive.counts.imported) ||
      (Array.isArray(archive.documents) ? archive.documents.length : 0);
    const skipped =
      Number(archive.counts && archive.counts.skipped) ||
      (Array.isArray(archive.skipped) ? archive.skipped.length : 0);
    const skippedPaths = (Array.isArray(archive.skipped) ? archive.skipped : [])
      .slice(0, 2)
      .map((entry) => entry.path || "")
      .filter(Boolean);
    item.status = "done";
    item.error = "";
    item.summary = `Imported ${imported} file${imported === 1 ? "" : "s"}`;
    item.note = skipped
      ? `${skipped} skipped${skippedPaths.length ? ` (${skippedPaths.join(", ")}${skipped > skippedPaths.length ? ", …" : ""})` : ""}`
      : "";
    item.imported = imported;
    item.skipped = skipped;
    return Array.isArray(archive.documents) ? archive.documents : [];
  }
  item.status = "done";
  item.error = "";
  item.summary = "Uploaded";
  item.note = "";
  item.imported = 1;
  item.skipped = 0;
  return result && result.document ? [result.document] : [];
}

async function kbUploadFiles(fileList, targetOverride = null) {
  const files = Array.from(fileList || []);
  if (!files.length) return { succeeded: [], failed: [] };
  const target = targetOverride || kbUploadTarget();
  if (target.scope === "member" && !target.memberId) {
    toast("Select a member before uploading to a member knowledge base.", true);
    return { succeeded: [], failed: [] };
  }
  const uploads = files.map((file, index) => ({
    id: `${Date.now()}-${index}-${Math.random().toString(36).slice(2)}`,
    file,
    name: file.name,
    status: "uploading",
    error: "",
  }));
  kbState.uploads = uploads;
  kbState.showUploads = true;
  kbRenderUploadStatus();

  const succeeded = [];
  const failed = [];
  for (const item of uploads) {
    try {
      const query = kbQ({
        scope: target.scope,
        member_id: target.scope === "member" ? target.memberId : "",
        directory: target.directory || "",
        filename: item.file.name,
      });
      const result = await api(`/api/knowledge-base/upload${query}`, {
        method: "POST",
        headers: { "content-type": item.file.type || "application/octet-stream" },
        body: item.file,
      });
      succeeded.push(...kbApplyUploadResult(item, result));
    } catch (err) {
      item.status = "error";
      item.summary = "";
      item.note = "";
      item.error = err.message || "Upload failed";
      failed.push({ name: item.name, error: item.error });
    }
    item.file = null;
    kbRenderUploadStatus();
  }
  await loadKnowledgeBase();
  const skippedTotal = uploads.reduce((sum, item) => sum + (item.skipped || 0), 0);
  const skippedNote = skippedTotal
    ? ` Skipped ${skippedTotal} archive entr${skippedTotal === 1 ? "y" : "ies"}.`
    : "";
  if (succeeded.length && !failed.length) {
    toast(
      `Uploaded ${succeeded.length} file${succeeded.length === 1 ? "" : "s"} to ${target.scope === "member" ? kbMemberName(target.memberId) : "Team"}${target.directory ? ` / ${target.directory}` : ""}.${skippedNote}`,
    );
  } else if (succeeded.length && failed.length) {
    toast(
      `Uploaded ${succeeded.length}, failed ${failed.length}. See upload list for details.${skippedNote}`,
      true,
    );
  } else if (failed.length) {
    toast(`Upload failed: ${failed[0].error}`, true);
  }
  return { succeeded, failed };
}

async function kbDeleteDocument({ scope, memberId = "", path }) {
  const tier = scope === "member" ? "member" : "team";
  const normalizedMemberId = tier === "member" ? memberId || "" : "";
  if (!path) throw new Error("Document path is required.");
  const tierLabel = tier === "team" ? "Team" : `${kbMemberName(normalizedMemberId)}'s private`;
  const confirmed = await openConfirmModal({
    title: "Delete document",
    message: `Delete "${path}" from the ${tierLabel} knowledge base? Its agent access is removed immediately.`,
    confirmLabel: "Delete document",
    danger: true,
  });
  if (!confirmed) return false;
  await api(
    `/api/knowledge-base/file${kbQ({
      scope: tier,
      member_id: normalizedMemberId,
      path,
    })}`,
    { method: "DELETE" },
  );
  return true;
}

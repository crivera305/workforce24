// 24-knowledge-base.js — Two-tier Knowledge Base (team + member), drag-and-drop multi-file upload, folders, preview, and agent retrieval test.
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

async function loadKnowledgeUsage() {
  if (!activeTeamId) return;
  const token = ++kbState.usageToken;
  const teamId = activeTeamId;
  kbState.usageLoading = true;
  kbState.usageError = "";
  kbRenderUsage();
  try {
    const summary = await api("/api/knowledge-base/usage");
    if (token !== kbState.usageToken || teamId !== activeTeamId) return;
    kbState.usage = summary;
  } catch (err) {
    if (token !== kbState.usageToken) return;
    kbState.usageError = err.message || "Could not load usage.";
  } finally {
    if (token === kbState.usageToken) {
      kbState.usageLoading = false;
      if (kbState.listing) kbRenderDocList();
      kbRenderUsage();
    }
  }
}

function kbRenderUsage() {
  const host = kbEl("kb-usage-summary");
  if (!host) return;
  if (kbState.usageLoading && !kbState.usage) {
    host.innerHTML = `<div class="kb-empty"><p class="meta">Loading usage analytics…</p></div>`;
    return;
  }
  if (kbState.usageError && !kbState.usage) {
    host.innerHTML = `<div class="kb-empty"><strong>Could not load usage</strong><p class="meta">${escapeHtml(kbState.usageError)}</p></div>`;
    return;
  }
  if (!kbState.usage) {
    host.innerHTML = `<div class="kb-empty"><p class="meta">No usage analytics yet.</p></div>`;
    return;
  }
  host.innerHTML = resourceUsageSummaryHtml(kbState.usage, { resourceType: "knowledge" });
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
  const docs = kbFilteredDocuments();
  kbSyncSelectAll(docs);
  if (!docs.length) {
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
  const rows = docs.map((doc) => {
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
  host.innerHTML = rows.join("");
}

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

/* -------------------------------------------------------------------------- */
/* Modals                                                                     */
/* -------------------------------------------------------------------------- */

function kbCloseModal() {
  const root = kbEl("kb-modal-root");
  if (root) root.innerHTML = "";
}

function kbOpenModal(html, options = {}) {
  const root = kbEl("kb-modal-root");
  if (!root) return null;
  root.innerHTML = `
    <div class="exec-modal-backdrop kb-modal-backdrop" data-kb-modal-backdrop>
      <div class="exec-modal kb-modal ${options.wide ? "kb-modal-wide" : ""}" role="dialog" aria-modal="true" aria-label="${escapeHtml(options.title || "Knowledge Base")}">
        ${html}
      </div>
    </div>
  `;
  root.querySelector("[data-kb-modal-backdrop]")?.addEventListener("click", (event) => {
    if (event.target === event.currentTarget && !options.locked) kbCloseModal();
  });
  root.querySelectorAll("[data-kb-modal-close]").forEach((btn) => {
    btn.addEventListener("click", kbCloseModal);
  });
  return root.querySelector(".kb-modal");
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

/* -------------------------------------------------------------------------- */
/* Retrieval test                                                             */
/* -------------------------------------------------------------------------- */

function kbRenderRetrievalResults() {
  const host = kbEl("kb-retrieval-results");
  if (!host) return;
  const stateR = kbState.retrieval;
  if (stateR.loading) {
    host.innerHTML = `<p class="meta kb-retrieval-placeholder">Searching knowledge base…</p>`;
    return;
  }
  if (stateR.error) {
    host.innerHTML = `<p class="kb-form-error">${escapeHtml(stateR.error)}</p>`;
    return;
  }
  if (!stateR.ran || !stateR.results) {
    host.innerHTML = `
      <div class="kb-retrieval-placeholder">
        <strong>See what your agents can retrieve</strong>
        <p class="meta">Try queries like <button type="button" class="kb-example-query" data-kb-example="refund policy">refund policy</button>, <button type="button" class="kb-example-query" data-kb-example="onboarding checklist">onboarding checklist</button>, or <button type="button" class="kb-example-query" data-kb-example="pricing">pricing</button>.</p>
      </div>
    `;
    return;
  }
  const hits = Array.isArray(stateR.results.hits) ? stateR.results.hits : [];
  if (!hits.length) {
    host.innerHTML = `
      <div class="kb-retrieval-placeholder">
        <strong>No matching documents</strong>
        <p class="meta">No accessible documents matched "${escapeHtml(stateR.query || "")}". Try broader keywords or upload the document first.</p>
      </div>
    `;
    return;
  }
  host.innerHTML = `
    <div class="kb-retrieval-summary meta">${hits.length} result${hits.length === 1 ? "" : "s"} for "${escapeHtml(stateR.query || "")}"</div>
    <div class="kb-hit-list">
      ${hits
        .map((hit) => {
          const scope = hit.scope;
          const memberId = hit.member_id || "";
          return `
          <article class="kb-hit">
            <div class="kb-hit-head">
              ${kbFileIconHtml(hit.file_type)}
              <div class="kb-hit-title">
                <button type="button" class="kb-hit-name" data-kb-preview data-kb-scope="${escapeHtml(scope)}" data-kb-member="${escapeHtml(memberId)}" data-kb-path="${escapeHtml(hit.path)}">${escapeHtml(hit.name)}</button>
                <span class="meta">${escapeHtml(hit.path)} · updated ${escapeHtml(kbFormatDate(hit.updated_at))}</span>
              </div>
              <div class="kb-hit-badges">
                ${kbTierBadgeHtml(scope, memberId, hit.member_name)}
                <span class="kb-hit-score" title="Relevance score">score ${Math.round(hit.score)}</span>
              </div>
            </div>
            <p class="kb-hit-snippet">${escapeHtml(hit.snippet || "No text preview available.")}</p>
          </article>
        `;
        })
        .join("")}
    </div>
  `;
}

async function kbRunRetrieval(queryOverride) {
  const queryInput = kbEl("kb-retrieval-query");
  const scopeSelect = kbEl("kb-retrieval-scope");
  const memberSelect = kbEl("kb-retrieval-member");
  const query = String(queryOverride ?? queryInput?.value ?? "").trim();
  if (queryInput && queryOverride !== undefined) queryInput.value = query;
  if (!query) {
    toast("Enter a question or keywords to test retrieval.", true);
    queryInput?.focus();
    return;
  }
  const scope = scopeSelect?.value || "all";
  const memberId = memberSelect?.value || "";
  if (scope === "member" && !memberId) {
    toast("Select a member to test member-only retrieval.", true);
    return;
  }
  kbState.retrieval = { results: null, loading: true, error: "", ran: true, query };
  kbRenderRetrievalResults();
  try {
    const result = await api("/api/knowledge-base/retrieve", {
      method: "POST",
      body: JSON.stringify({
        query,
        scope,
        member_id: memberId || undefined,
        limit: 10,
      }),
    });
    kbState.retrieval = {
      results: result,
      loading: false,
      error: "",
      ran: true,
      query: result.query || query,
    };
  } catch (err) {
    kbState.retrieval = { results: null, loading: false, error: err.message, ran: true, query };
  }
  kbRenderRetrievalResults();
  loadKnowledgeUsage();
}

function kbSwitchTab(tab) {
  kbState.tab = tab === "retrieval" || tab === "usage" ? tab : "sources";
  kbApplyTabVisibility();
  if (kbState.tab === "retrieval") {
    kbSyncMembers();
    kbRenderRetrievalResults();
    kbEl("kb-retrieval-query")?.focus();
  }
  if (kbState.tab === "usage") {
    loadKnowledgeUsage();
  }
}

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
  kbRenderFromState();
  loadKnowledgeBase().catch((err) => toast(err.message, true));
});

kbEl("kb-search-input")?.addEventListener("input", (event) => {
  kbState.search = event.target.value || "";
  kbRenderDocList();
});
kbEl("kb-type-filter")?.addEventListener("change", (event) => {
  kbState.typeFilter = event.target.value || "";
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

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  const modalRoot = kbEl("kb-modal-root");
  if (modalRoot?.children.length) kbCloseModal();
});

// Populate retrieval member select when team data refreshes.
window.addEventListener("teams:members-refreshed", () => {
  kbSyncMembers();
  kbPopulateMemberSelect(kbEl("kb-retrieval-member"), kbEl("kb-member-select")?.value || kbState.memberId);
});

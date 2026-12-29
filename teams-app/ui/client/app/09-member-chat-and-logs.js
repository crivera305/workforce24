// 09-member-chat-and-logs.js — Member chat, suggestions, logs polling/table, streaming, and member section switcher. (source lines 4879-5881; concatenated in filename order into /app.js)
function isExecutionChat(chat) {
  const source = String(chat?.source || "").toLowerCase();
  if (source === "workflow" || source === "webhook") return true;
  if (chat?.execution_id) return true;
  // Older workflow runs often omitted source/execution_id; step titles are a reliable signal.
  const title = String(chat?.title || "");
  return /^STEP\s+\d+\s*\/\s*\d+/i.test(title);
}

function filteredMemberChats(chats = memberChatsCache) {
  const list = Array.isArray(chats) ? chats : [];
  if (memberChatScope === "executions") return list.filter(isExecutionChat);
  return list.filter((c) => !isExecutionChat(c));
}

const MEMBER_MORE_SECTIONS = new Set(["skills", "logs", "analytics"]);

const CHAT_ATTACHMENT_LIMIT = 4;
const CHAT_ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024;
const CHAT_ATTACHMENT_MIME_PATTERN = /\.(?:png|jpe?g|webp|gif)$/i;
const chatPendingAttachments = { hero: [], thread: [] };
let chatAttachmentSeq = 0;

function chatComposerConfig(scope) {
  return scope === "hero"
    ? {
        input: "mw-hero-input",
        send: "mw-hero-send",
        tray: "mw-hero-attachments",
        fileInput: "mw-hero-file-input",
        form: "mw-hero-form",
      }
    : {
        input: "chat-input",
        send: "chat-send",
        tray: "chat-attachments",
        fileInput: "chat-file-input",
        form: "chat-form",
      };
}

function chatComposerScope(inputEl) {
  if (!inputEl) return null;
  return inputEl.id === "mw-hero-input" ? "hero" : inputEl.id === "chat-input" ? "thread" : null;
}

function syncComposerSendReady(inputEl, btnEl, hasAttachments) {
  if (!inputEl || !btnEl) return;
  const scope = chatComposerScope(inputEl);
  const pending = scope ? chatPendingAttachments[scope] : [];
  const hasReadyAttachment =
    hasAttachments === undefined ? pending.length > 0 : Boolean(hasAttachments);
  btnEl.classList.toggle("ready", inputEl.value.trim().length > 0 || hasReadyAttachment);
}

function chatAttachmentFileUrl(relPath, teamId = activeTeamId, memberId = chatCurrentMemberId()) {
  if (!relPath || !teamId || !memberId) return "";
  return `/api/team/${encodeURIComponent(teamId)}/members/${encodeURIComponent(memberId)}/workspace/file?path=${encodeURIComponent(relPath)}&raw=1`;
}

async function discardUploadedChatAttachment(attachment) {
  const memberId = chatCurrentMemberId();
  if (!attachment?.path || !activeTeamId || !memberId) return;
  try {
    await fetch(
      `/api/team/${encodeURIComponent(activeTeamId)}/members/${encodeURIComponent(memberId)}/workspace/file?path=${encodeURIComponent(attachment.path)}`,
      { method: "DELETE" },
    );
  } catch {}
}

function renderChatPendingAttachments(scope) {
  const cfg = chatComposerConfig(scope);
  const tray = document.getElementById(cfg.tray);
  if (!tray) return;
  const items = chatPendingAttachments[scope] || [];
  tray.hidden = items.length === 0;
  tray.innerHTML = items
    .map((item) => {
      const statusText =
        item.status === "uploading"
          ? "Uploading…"
          : item.status === "error"
            ? item.error || "Upload failed"
            : "Ready";
      return `<div class="chat-attachment-chip${item.status === "error" ? " is-error" : ""}" data-pending-attachment="${escapeHtml(item.id)}">
        ${item.previewUrl ? `<img class="chat-attachment-thumb" src="${escapeHtml(item.previewUrl)}" alt="" />` : ""}
        <div class="chat-attachment-meta">
          <span class="chat-attachment-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</span>
          <span class="chat-attachment-status">${escapeHtml(statusText)}</span>
        </div>
        <button type="button" class="chat-attachment-remove" data-remove-pending-attachment="${escapeHtml(item.id)}" aria-label="Remove ${escapeHtml(item.name)}" title="Remove">×</button>
      </div>`;
    })
    .join("");
  const input = document.getElementById(cfg.input);
  const send = document.getElementById(cfg.send);
  syncComposerSendReady(input, send);
}

function addPendingChatFiles(scope, fileList) {
  const cfg = chatComposerConfig(scope);
  const list = chatPendingAttachments[scope] || [];
  const incoming = Array.from(fileList || []);
  if (!incoming.length) return;
  let rejected = "";
  for (const file of incoming) {
    if (list.length >= CHAT_ATTACHMENT_LIMIT) {
      rejected = `You can attach up to ${CHAT_ATTACHMENT_LIMIT} images per message.`;
      break;
    }
    const looksLikeImage =
      String(file.type || "").startsWith("image/") || CHAT_ATTACHMENT_MIME_PATTERN.test(file.name || "");
    if (!looksLikeImage) {
      rejected = "Only PNG, JPEG, WebP, or GIF images can be attached.";
      continue;
    }
    if (file.size > CHAT_ATTACHMENT_MAX_BYTES) {
      rejected = `Each image must be 20 MB or smaller (${file.name || "file"} is too large).`;
      continue;
    }
    const item = {
      id: `att-${Date.now()}-${++chatAttachmentSeq}`,
      file,
      name: file.name || "pasted-image.png",
      previewUrl: URL.createObjectURL(file),
      status: "uploading",
      attachment: null,
      error: "",
      promise: null,
    };
    list.push(item);
    item.promise = (async () => {
      try {
        const memberId = chatCurrentMemberId();
        if (!activeTeamId || !memberId) {
          throw new Error("Open a member before attaching images.");
        }
        const res = await fetch(
          `/api/team/${encodeURIComponent(activeTeamId)}/members/${encodeURIComponent(memberId)}/chats/attachments?filename=${encodeURIComponent(item.name)}`,
          {
            method: "POST",
            headers: { "content-type": file.type || "application/octet-stream" },
            body: file,
          },
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
        if (!(chatPendingAttachments[scope] || []).includes(item)) {
          await discardUploadedChatAttachment(data.attachment);
          return;
        }
        item.attachment = data.attachment;
        item.status = "ready";
      } catch (err) {
        if ((chatPendingAttachments[scope] || []).includes(item)) {
          item.status = "error";
          item.error = err?.message || "Upload failed";
        }
      } finally {
        renderChatPendingAttachments(scope);
      }
    })();
  }
  renderChatPendingAttachments(scope);
  if (rejected) toast(rejected, true);
  try {
    const input = document.getElementById(cfg.fileInput);
    if (input) input.value = "";
  } catch {}
}

function removeChatPendingAttachment(scope, id) {
  const list = chatPendingAttachments[scope] || [];
  const idx = list.findIndex((item) => item.id === id);
  if (idx < 0) return;
  const [item] = list.splice(idx, 1);
  if (item.previewUrl) {
    try {
      URL.revokeObjectURL(item.previewUrl);
    } catch {}
  }
  if (item.attachment) discardUploadedChatAttachment(item.attachment);
  renderChatPendingAttachments(scope);
}

function clearSentChatPendingAttachments(scope, sentItems) {
  const ids = new Set((sentItems || []).map((item) => item.id));
  if (!ids.size) return;
  const list = chatPendingAttachments[scope] || [];
  const keep = [];
  for (const item of list) {
    if (ids.has(item.id)) {
      if (item.previewUrl) {
        try {
          URL.revokeObjectURL(item.previewUrl);
        } catch {}
      }
    } else {
      keep.push(item);
    }
  }
  chatPendingAttachments[scope] = keep;
  renderChatPendingAttachments(scope);
}

function wireChatComposerAttachments(scope) {
  const cfg = chatComposerConfig(scope);
  const btnId = scope === "hero" ? "mw-hero-attach-btn" : "chat-attach-btn";
  const btn = document.getElementById(btnId);
  const fileInput = document.getElementById(cfg.fileInput);
  const form = document.getElementById(cfg.form);
  const tray = document.getElementById(cfg.tray);
  btn?.addEventListener("click", () => fileInput?.click());
  fileInput?.addEventListener("change", () => {
    addPendingChatFiles(scope, fileInput.files);
  });
  tray?.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const removeBtn = target?.closest("[data-remove-pending-attachment]");
    if (removeBtn) {
      removeChatPendingAttachment(scope, removeBtn.dataset.removePendingAttachment || "");
    }
  });
  if (form) {
    form.addEventListener("dragover", (event) => {
      const types = Array.from(event.dataTransfer?.types || []);
      if (!types.includes("Files")) return;
      event.preventDefault();
      form.classList.add("is-dragging-file");
    });
    form.addEventListener("dragleave", (event) => {
      if (!form.contains(event.relatedTarget)) form.classList.remove("is-dragging-file");
    });
    form.addEventListener("drop", (event) => {
      const files = event.dataTransfer?.files;
      if (!files || !files.length) return;
      event.preventDefault();
      form.classList.remove("is-dragging-file");
      addPendingChatFiles(scope, files);
    });
  }
  const input = document.getElementById(cfg.input);
  input?.addEventListener("paste", (event) => {
    const items = event.clipboardData?.items;
    if (!items) return;
    const files = [];
    for (const item of items) {
      if (item.kind !== "file" || !String(item.type || "").startsWith("image/")) continue;
      const file = item.getAsFile();
      if (file) files.push(file);
    }
    if (!files.length) return;
    event.preventDefault();
    addPendingChatFiles(scope, files);
  });
}

async function readyChatPendingAttachments(scope) {
  const items = (chatPendingAttachments[scope] || []).slice();
  if (!items.length) return [];
  await Promise.all(items.map((item) => item.promise || Promise.resolve()));
  const failed = items.find((item) => item.status !== "ready" || !item.attachment);
  if (failed) {
    throw new Error(failed.error || `Could not upload ${failed.name}.`);
  }
  return items.map((item) => item.attachment);
}

function clearChatPendingAttachments(scope) {
  const items = chatPendingAttachments[scope] || [];
  for (const item of items) {
    if (item.previewUrl) {
      try {
        URL.revokeObjectURL(item.previewUrl);
      } catch {}
    }
  }
  chatPendingAttachments[scope] = [];
  renderChatPendingAttachments(scope);
}

function clearAllChatPendingAttachments() {
  clearChatPendingAttachments("hero");
  clearChatPendingAttachments("thread");
}

function renderChatAttachmentImages(items) {
  const cards = (items || [])
    .map((item) => {
      const url = item.url || chatAttachmentFileUrl(item.path);
      if (!url) return "";
      const name = item.name || "Attached image";
      return `<a class="chat-msg-attachment" href="${escapeHtml(url)}" target="_blank" rel="noopener" title="${escapeHtml(name)}">
        <img src="${escapeHtml(url)}" alt="${escapeHtml(name)}" loading="lazy" />
      </a>`;
    })
    .filter(Boolean)
    .join("");
  return cards ? `<div class="chat-msg-attachments">${cards}</div>` : "";
}

function renderChatMessageAttachments(message) {
  if (!message || !Array.isArray(message.attachments) || !message.attachments.length) return "";
  return renderChatAttachmentImages(
    message.attachments.map((att) => ({ url: chatAttachmentFileUrl(att.path), name: att.name })),
  );
}

function syncMemberWorkspaceTopbar() {
  const newChatBtn = document.getElementById("mw-topbar-new-chat-btn");
  const popoutBtn = document.getElementById("mw-topbar-popout-chat-btn");
  const homeNavBtn = document.querySelector('#mw-sidebar [data-section-link="chat"]');
  const chatNavBtn = document.getElementById("mw-nav-chat");
  const inChat = activeMemberSection === "chat";

  if (popoutBtn) {
    popoutBtn.classList.toggle("hidden", activeMemberSection !== "chat");
    const isOpen = typeof memberChatPopout !== "undefined" && memberChatPopout.open;
    popoutBtn.classList.toggle("active", isOpen);
    popoutBtn.setAttribute("aria-pressed", isOpen ? "true" : "false");
    popoutBtn.title = isOpen ? "Focus floating chat window" : "Open chat in a floating window";
  }

  const isChatHome = activeMemberSection === "chat" && memberChatViewMode === "home";
  homeNavBtn?.classList.toggle("active", isChatHome);
  chatNavBtn?.classList.toggle("active", inChat && memberChatViewMode !== "home");
  if (isChatHome) {
    newChatBtn?.classList.add("hidden");
  } else {
    newChatBtn?.classList.remove("hidden");
  }
}

function setMemberChatViewMode(mode) {
  if (typeof memberDictationCancel === "function") memberDictationCancel();
  memberChatViewMode = mode === "thread" ? "thread" : mode === "list" ? "list" : "home";
  const page = document.getElementById("member-chat-page");
  if (page) page.dataset.chatMode = memberChatViewMode;
  syncMemberWorkspaceTopbar();
  renderChatList();
}

/** `/members/:memberId/chat` — the member chat home view. */
function memberChatBasePath(memberId = activeMemberId) {
  return `${memberBasePath()}/${encodeURIComponent(memberId)}/chat`;
}

/** `/members/:memberId/chat/:chatId` — shareable URL for one chat thread. */
function memberChatThreadPath(memberId, chatId) {
  return `${memberChatBasePath(memberId)}/${encodeURIComponent(chatId)}`;
}

/**
 * Keep the address bar in sync with the open chat so each thread has its own
 * shareable URL. Pass `chatId = null` for the chat home view.
 */
function syncMemberChatUrl(chatId = null, { replace = false } = {}) {
  if (!activeMemberId || !activeTeamId) return;
  const targetUrl = teamHash(
    chatId ? memberChatThreadPath(activeMemberId, chatId) : memberChatBasePath(activeMemberId),
  );
  if (window.location.pathname === targetUrl) return;
  if (replace) history.replaceState(null, "", targetUrl);
  else history.pushState(null, "", targetUrl);
}

function syncMemberWorkspaceChrome(detail) {
  const e = detail?.member;
  if (!e) return;
  const apps = Array.isArray(detail.apps) ? detail.apps : [];
  const workflows = Array.isArray(detail.workflows) ? detail.workflows : [];
  memberCurrentAppsCache = apps;

  const name = e.name || "this member";
  const provider = e.provider || "cursor";
  const model = e.model || "auto";
  const appNames = apps.map((a) => skillDisplayName(a)).filter(Boolean);

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setText("mw-nav-apps-count", String(apps.length));
  renderMemberSidebarAppsNav(apps);
  setText("mw-nav-workflows-count", String(workflows.length));
  setText("mw-runtime-model", showsModelInfo() ? `${provider} / ${model}` : "Active runtime");
  setText("mw-runtime-apps-label", `${apps.length} ${apps.length === 1 ? "app" : "apps"}`);

  const heroTitle = document.getElementById("mw-hero-title");
  if (heroTitle) heroTitle.innerHTML = `What can ${escapeHtml(name)} <em>help you with?</em>`;
  const heroInput = document.getElementById("mw-hero-input");
  if (heroInput) {
    heroInput.placeholder = appNames.length
      ? `Ask ${name} to run a task, use ${appNames.slice(0, 3).join(", ")}, or inspect workspace…`
      : `Ask ${name} to run a task, answer a question, or inspect workspace…`;
  }
  const chatInput = document.getElementById("chat-input");
  if (chatInput) chatInput.placeholder = `Reply to ${name}…`;

  setText("mw-hero-apps-label", apps.length ? `${apps.length} connected ${apps.length === 1 ? "app" : "apps"}` : "Workspace tools");
  setText("mw-hero-model-label", model);

  setText(
    "mw-callout-title",
    apps.length ? `Live app actions enabled for ${name}` : `Connect apps to supercharge ${name}`,
  );
  setText("mw-callout-badge", `${apps.length} ${apps.length === 1 ? "app" : "apps"}`);
  setText(
    "mw-callout-sub",
    appNames.length
      ? `${appNames.join(", ")} run directly in chat with live streaming and clickable tool inspection.`
      : `Add Twilio, ElevenLabs, HubSpot, Slack, or GitHub so ${name} can run real actions in chat.`,
  );

  renderMemberPromptPicker();
  if (typeof renderMemberAgentPanel === "function") renderMemberAgentPanel();
  if (typeof renderMemberHomeDashboard === "function") renderMemberHomeDashboard();
  if (typeof loadMemberAgentPanel === "function") loadMemberAgentPanel(activeMemberId);
  syncMemberWorkspaceTopbar();
}

function syncMemberChatScopeToggle() {
  document.querySelectorAll("[data-chat-scope]").forEach((btn) => {
    const active = btn.getAttribute("data-chat-scope") === memberChatScope;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  const title = document.getElementById("chat-title");
  if (title) title.textContent = memberChatScope === "executions" ? "Execution chats" : "Chat";
  const hint = document.getElementById("chat-hint");
  if (hint && !chatBusy) {
    if (memberChatScope === "executions") {
      hint.textContent =
        "Execution transcript · workflow & webhook runs.";
    } else {
      const member = (state.members || []).find((m) => m.id === activeMemberId);
      const name = activeMemberName || member?.name || "this member";
      const provider = member?.provider || "cursor";
      hint.textContent = showsModelInfo()
        ? `${provider}/${member?.model || "auto"} · live workspace & app tools`
        : `Live workspace & connected app tools`;
    }
  }
}

const MEMBER_SIDEBAR_GROUPS = ["chats", "executions"];
const MEMBER_SIDEBAR_GROUPS_KEY = "teams.memberSidebarGroups";

function readMemberSidebarCollapsedSections() {
  try {
    const raw = JSON.parse(localStorage.getItem(MEMBER_SIDEBAR_GROUPS_KEY) || "{}");
    return {
      chats: raw?.chats === true,
      executions: raw?.executions === true,
    };
  } catch {
    return { chats: false, executions: false };
  }
}

let memberSidebarCollapsedSections = readMemberSidebarCollapsedSections();

function syncMemberSidebarGroupCollapse() {
  const searching = !!memberSidebarSearch.trim();
  document.querySelectorAll("[data-side-group]").forEach((group) => {
    const key = group.getAttribute("data-side-group");
    const collapsed = !!memberSidebarCollapsedSections[key] && !searching;
    group.classList.toggle("is-collapsed", collapsed);
    group
      .querySelector("[data-side-group-toggle]")
      ?.setAttribute("aria-expanded", collapsed ? "false" : "true");
  });
}

function toggleMemberSidebarGroup(key) {
  if (!MEMBER_SIDEBAR_GROUPS.includes(key)) return;
  memberSidebarCollapsedSections = {
    ...memberSidebarCollapsedSections,
    [key]: !memberSidebarCollapsedSections[key],
  };
  try {
    localStorage.setItem(MEMBER_SIDEBAR_GROUPS_KEY, JSON.stringify(memberSidebarCollapsedSections));
  } catch {}
  syncMemberSidebarGroupCollapse();
}

document.querySelectorAll("[data-side-group-toggle]").forEach((btn) => {
  btn.addEventListener("click", () => toggleMemberSidebarGroup(btn.dataset.sideGroupToggle || ""));
});

function memberChatDeleteIcon() {
  return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>`;
}

async function deleteMemberChat(chatId, chatTitle) {
  if (!activeMemberId || !chatId) return;
  const label = String(chatTitle || "this chat").trim();
  const confirmed = await openConfirmModal({
    title: "Delete chat",
    message: `Delete "${label}"? This removes the chat transcript and cannot be undone.`,
    confirmLabel: "Delete chat",
    danger: true,
  });
  if (!confirmed) return;
  try {
    await api(
      `/api/members/${encodeURIComponent(activeMemberId)}/chats/${encodeURIComponent(chatId)}`,
      { method: "DELETE" },
    );
    memberChatsCache = (Array.isArray(memberChatsCache) ? memberChatsCache : []).filter(
      (c) => c.id !== chatId,
    );
    if (activeChatId === chatId) {
      memberVoiceStop();
      activeChatId = null;
      memberChatMessagesCache = [];
      memberChatLastError = null;
      memberChatLiveTools = [];
      memberChatExpandedTool = null;
      setMemberChatViewMode("home");
      renderChatMessages([]);
      syncMemberChatUrl(null, { replace: true });
    }
    if (typeof resetChatPopoutAfterDelete === "function") resetChatPopoutAfterDelete(chatId);
    renderChatList();
    toast("Chat deleted");
  } catch (err) {
    toast(err?.message || "Could not delete chat", true);
  }
}

async function handleMemberChatListClick(event) {
  const deleteBtn = event.target.closest("[data-delete-chat]");
  if (deleteBtn) {
    event.preventDefault();
    event.stopPropagation();
    await deleteMemberChat(deleteBtn.dataset.deleteChat, deleteBtn.dataset.deleteChatTitle);
    return;
  }
  const btn = event.target.closest("[data-open-chat]");
  if (!btn || !activeMemberId) return;
  try {
    await openMemberChatThread(btn.dataset.openChat);
    closeMemberSidebarDrawer();
  } catch (err) {
    toast(err.message, true);
  }
}

function renderMemberSidebarChatItems(items, isExec) {
  const activeInThread = activeMemberSection === "chat" && memberChatViewMode === "thread";
  return items
    .slice(0, 10)
    .map((c) => {
      const isActive = activeInThread && c.id === activeChatId;
      const id = escapeHtml(c.id);
      const title = escapeHtml(c.title || "Chat");
      const kindLabel = isExec ? "execution chat" : "chat";
      return `
        <div class="mw-chat-row ${isActive ? "active" : ""}">
          <button type="button" class="chat-list-item ${isActive ? "active" : ""}" data-open-chat="${id}" title="${title}">
            <span class="mw-recent-dot ${isExec ? "exec" : ""}" aria-hidden="true">${isExec ? "⚡" : "✦"}</span>
            <span class="mw-recent-title">${title}</span>
          </button>
          <button type="button" class="chat-delete-btn" data-delete-chat="${id}" data-delete-chat-title="${title}" title="Delete ${kindLabel}" aria-label="Delete ${kindLabel}">${memberChatDeleteIcon()}</button>
        </div>`;
    })
    .join("");
}

function memberChatRowHtml(c) {
  const count = Number(c.message_count);
  const countLabel = Number.isFinite(count) && count > 0
    ? `${count} ${count === 1 ? "message" : "messages"}`
    : "Conversation";
  const sourceBadge = c.execution_id
    ? c.execution_id
    : c.source && c.source !== "chat"
      ? c.source
      : isExecutionChat(c)
        ? "execution"
        : "";
  const id = escapeHtml(c.id);
  const title = escapeHtml(c.title || "Chat");
  return `
        <div class="mw-recent-row-wrap">
          <button type="button" class="mw-recent-row" data-open-chat="${id}">
            <div class="mw-recent-row-left">
              <div class="mw-recent-row-title">${title}</div>
              <div class="mw-recent-row-meta">${escapeHtml(countLabel)}</div>
            </div>
            <div class="mw-recent-row-right">
              ${sourceBadge ? `<span class="mw-row-badge">${escapeHtml(sourceBadge)}</span>` : ""}
              <span class="mw-row-time">${escapeHtml(formatDate(c.updated_at))}</span>
            </div>
          </button>
          <button type="button" class="mw-recent-row-delete" data-delete-chat="${id}" data-delete-chat-title="${title}" title="Delete chat" aria-label="Delete chat">${memberChatDeleteIcon()}</button>
        </div>`;
}

function memberChatRowsHtml(items) {
  return items.map(memberChatRowHtml).join("");
}

function renderChatList(chats) {
  if (Array.isArray(chats)) memberChatsCache = chats;
  syncMemberChatScopeToggle();

  const all = Array.isArray(memberChatsCache) ? memberChatsCache : [];
  const q = memberSidebarSearch.trim().toLowerCase();
  const matching = all.filter((c) => {
    if (!q) return true;
    return String(c.title || "Chat").toLowerCase().includes(q);
  });
  const sidebarChats = matching.filter((c) => !isExecutionChat(c));
  const sidebarExecutions = matching.filter(isExecutionChat);

  // 1) Left inner sidebar — Chats and Executions are separate collapsible groups.
  const chatsHost = document.getElementById("chat-list");
  if (chatsHost) {
    chatsHost.innerHTML = sidebarChats.length
      ? renderMemberSidebarChatItems(sidebarChats, false)
      : `<p class="mw-recent-empty">${q ? "No matching chats." : "No chats yet."}</p>`;
  }
  const chatsCount = document.getElementById("mw-side-chats-count");
  if (chatsCount) chatsCount.textContent = String(sidebarChats.length);

  const execHost = document.getElementById("exec-chat-list");
  if (execHost) {
    execHost.innerHTML = sidebarExecutions.length
      ? renderMemberSidebarChatItems(sidebarExecutions, true)
      : `<p class="mw-recent-empty">${q ? "No matching chats." : "No execution chats yet."}</p>`;
  }
  const execCount = document.getElementById("mw-side-executions-count");
  if (execCount) execCount.textContent = String(sidebarExecutions.length);
  syncMemberSidebarGroupCollapse();

  // 2) Home canvas "Recent chats" list (scoped by Chats | Executions toggle)
  const homeList = document.getElementById("mw-home-recent-list");
  if (homeList) {
    const visible = filteredMemberChats();
    homeList.innerHTML = visible.length
      ? memberChatRowsHtml(visible.slice(0, 12))
      : `<p class="mw-recent-empty" style="padding:16px;">${
          memberChatScope === "executions"
            ? "No workflow or webhook execution chats yet."
            : "No chats yet — ask a question above to start your first conversation."
        }</p>`;
  }

  // 3) Dedicated Chat list view reached from the sidebar Chat link.
  const chatListHost = document.getElementById("mw-chat-list-main");
  if (chatListHost) {
    const listQuery = (document.getElementById("mw-chat-list-search")?.value || "").trim().toLowerCase();
    const visible = filteredMemberChats().filter((c) =>
      !listQuery ? true : String(c.title || "Chat").toLowerCase().includes(listQuery),
    );
    chatListHost.innerHTML = visible.length
      ? memberChatRowsHtml(visible)
      : `<p class="mw-recent-empty mw-chat-list-empty">${
          listQuery
            ? "No chats match your search."
            : memberChatScope === "executions"
              ? "No workflow or webhook execution chats yet."
              : "No chats yet — start a new conversation to see it here."
        }</p>`;
  }
  const listName = document.getElementById("mw-chat-list-member-name");
  if (listName) {
    const member = (state?.members || []).find((m) => m.id === activeMemberId);
    listName.textContent = activeMemberName || member?.name || "this agent";
  }
  if (typeof renderMemberHomeDashboard === "function") renderMemberHomeDashboard();
}

async function openMemberChatThread(chatId, highlightAt = null) {
  if (!activeMemberId || !chatId) return;
  activeChatId = chatId;
  memberVoiceStop();
  memberChatExpandedTool = null;
  memberChatLastError = null;
  memberChatLiveTools = [];
  if (typeof clearChatPendingAttachments === "function") clearChatPendingAttachments("hero");
  if (typeof syncChatPopoutThread === "function") syncChatPopoutThread(activeMemberId, chatId);

  if (activeMemberSection !== "chat") {
    setActiveMemberSection("chat");
  }
  setMemberChatViewMode("thread");
  syncMemberChatUrl(chatId);
  const full = await api(
    `/api/members/${encodeURIComponent(activeMemberId)}/chats/${encodeURIComponent(activeChatId)}`,
  );
  if (full?.chat) {
    memberChatScope = isExecutionChat(full.chat) ? "executions" : "chat";
  }
  renderChatList();
  syncMemberWorkspaceTopbar();
  renderChatMessages(full.chat?.messages || [], highlightAt);
}

async function startChatFromHome(rawPrompt, pendingAttachments = []) {
  const prompt = String(rawPrompt || "").trim();
  const pending = Array.isArray(pendingAttachments) ? pendingAttachments.slice() : [];
  if (!activeMemberId || (!prompt && !pending.length) || chatBusy) return;
  try {
    memberChatScope = "chat";
    memberChatExpandedTool = null;
    memberChatLastError = null;
    memberChatLiveTools = [];

    const created = await api(`/api/members/${encodeURIComponent(activeMemberId)}/chats`, {
      method: "POST",
      body: "{}",
    });
    activeChatId = created.chat.id;
    memberChatsCache = [
      {
        id: created.chat.id,
        title: prompt.length > 48 ? `${prompt.slice(0, 48)}…` : prompt,
        updated_at: created.chat.updated_at,
        source: created.chat.source || "chat",
        execution_id: created.chat.execution_id || null,
        workflow_id: created.chat.workflow_id || null,
        message_count: 0,
      },
      ...memberChatsCache.filter((c) => c.id !== created.chat.id),
    ];
    setMemberChatViewMode("thread");
    syncMemberChatUrl(created.chat.id);
    renderChatMessages([]);
    await submitMemberChatText(prompt, pending, "hero");
  } catch (err) {
    toast(err.message, true);
  }
}

function chatSpeakerLabel(role) {
  if (role === "assistant") {
    return chatCurrentMemberName() || "Member";
  }
  if (role === "user") return "You";
  return role;
}

function stopMemberLogsPolling() {
  if (memberLogsPollTimer) {
    clearInterval(memberLogsPollTimer);
    memberLogsPollTimer = null;
  }
}

function syncMemberLogsPolling() {
  stopMemberLogsPolling();
  if (activeMemberSection !== "logs" || !activeMemberId) return;
  loadMemberLogs().catch((err) => toast(err.message, true));
}

function isInboundAssistLog(entry) {
  const details = entry?.details || {};
  if (details.requested_by) return true;
  if (entry?.source === "delegation" && /^Assisting\b/i.test(entry.message || "")) return true;
  return false;
}

function isOutboundDelegationLog(entry) {
  const details = entry?.details || {};
  if (details.delegated && details.actor_id) return true;
  if (entry?.source === "delegation" && /^Delegated\b/i.test(entry.message || "")) return true;
  return false;
}

function filteredMemberLogs(logs) {
  const filter = memberLogsTypeFilter;
  const q = memberLogsSearch.trim().toLowerCase();
  let list = logs || [];
  if (filter === "from-members") list = list.filter(isInboundAssistLog);
  else if (filter === "own") list = list.filter((entry) => !isInboundAssistLog(entry));
  else if (filter && filter !== "all") {
    list = list.filter((entry) => (entry.level || "info") === filter);
  }
  if (!q) return list;
  return list.filter((entry) => {
    const details = entry.details || {};
    const hay = [
      entry.message,
      entry.source,
      entry.level,
      entry.at,
      details.chat_id,
      details.execution_id,
      details.workflow_id,
      details.step_id,
      details.agent_id,
      details.reply,
      details.text,
      details.requested_by,
      details.actor_id,
      details.analytics?.model,
      details.analytics?.provider,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });
}

function formatLogTime(iso) {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return String(iso).replace("T", " ").slice(0, 19);
  const diff = Date.now() - ms;
  if (diff >= 0 && diff < 60_000) return "just now";
  if (diff >= 0 && diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff >= 0 && diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function truncateLogText(text, max = 90) {
  const raw = String(text || "").replace(/\s+/g, " ").trim();
  if (!raw) return "";
  return raw.length > max ? `${raw.slice(0, max - 1)}…` : raw;
}

function logPreviewText(entry) {
  const details = entry.details || {};
  if (details.reply) return truncateLogText(details.reply);
  if (details.text) return truncateLogText(details.text);
  return "";
}

function formatLogDuration(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

function renderLogTableRow(entry) {
  const details = entry.details || {};
  const analytics = details.analytics || null;
  const inbound = isInboundAssistLog(entry);
  const outbound = isOutboundDelegationLog(entry);
  const logId = entry.id || `${entry.at || ""}:${entry.source || ""}:${entry.message || ""}`;
  const expanded = memberLogsExpandedIds.has(logId);
  const level = entry.level || "info";
  const preview = logPreviewText(entry);
  const detailKeys = Object.keys(details).filter(
    (key) => !["requested_by", "actor_id", "action", "delegated"].includes(key),
  );
  const hasDetails = detailKeys.length > 0;
  const detailsPayload = Object.fromEntries(detailKeys.map((k) => [k, details[k]]));

  const badges = [];
  if (inbound) badges.push(`<span class="badge badge-assist">from</span>`);
  if (outbound) badges.push(`<span class="badge badge-delegated">out</span>`);

  const executionCell = details.execution_id
    ? `<button type="button" class="emp-analytics-chat-link" data-execution-id="${escapeHtml(details.execution_id)}">${escapeHtml(details.execution_id)}</button>${
        details.step_id ? `<div class="meta">${escapeHtml(details.step_id)}</div>` : ""
      }`
    : `<span class="meta">—</span>`;

  const chatCell = details.chat_id
    ? `<button type="button" class="emp-analytics-chat-link" data-open-log-chat="${escapeHtml(details.chat_id)}">Open</button>`
    : `<span class="meta">—</span>`;

  const modelCell = analytics?.model
    ? `<strong>${escapeHtml(analytics.model)}</strong>${
        analytics.provider ? ` <span class="meta">${escapeHtml(analytics.provider)}</span>` : ""
      }`
    : `<span class="meta">—</span>`;

  const tokensCell = analytics?.usage?.total_tokens
    ? escapeHtml(formatAnalyticsTokens(analytics.usage.total_tokens))
    : "—";
  const costCell = formatLogCostCell(analytics);

  const mainRow = `
    <tr class="log-row log-${escapeHtml(level)}${inbound ? " log-assist" : ""}${
      outbound ? " log-delegated-out" : ""
    }${expanded ? " is-expanded" : ""}" data-log-id="${escapeHtml(logId)}">
      <td class="log-col-time">
        <time datetime="${escapeHtml(entry.at || "")}" title="${escapeHtml(entry.at || "")}">${escapeHtml(formatLogTime(entry.at))}</time>
      </td>
      <td class="log-col-level"><span class="badge">${escapeHtml(level)}</span></td>
      <td class="log-col-source">
        <strong>${escapeHtml(entry.source || "system")}</strong>
        ${badges.length ? `<div class="log-row-badges">${badges.join("")}</div>` : ""}
      </td>
      <td class="log-col-message">
        <div class="log-message-main">${escapeHtml(entry.message || "")}</div>
        ${preview ? `<div class="meta log-message-preview">${escapeHtml(preview)}</div>` : ""}
      </td>
      <td class="log-col-execution">${executionCell}</td>
      <td class="log-col-chat">${chatCell}</td>
      <td class="log-col-model">${modelCell}</td>
      <td class="log-col-tokens">${tokensCell}</td>
      <td class="log-col-cost">${costCell}</td>
      <td class="log-col-duration">${escapeHtml(formatLogDuration(analytics?.duration_ms))}</td>
      <td class="log-col-actions">
        ${
          hasDetails
            ? `<button type="button" class="ghost log-toggle" data-log-toggle="${escapeHtml(logId)}" aria-expanded="${
                expanded ? "true" : "false"
              }">${expanded ? "Hide" : "Details"}</button>`
            : `<span class="meta">—</span>`
        }
      </td>
    </tr>`;

  const detailRow = hasDetails
    ? `<tr class="log-detail-row"${expanded ? "" : " hidden"} data-log-detail-for="${escapeHtml(logId)}">
        <td colspan="11">
          <pre class="log-details">${escapeHtml(JSON.stringify(detailsPayload, null, 2))}</pre>
        </td>
      </tr>`
    : "";

  return `${mainRow}${detailRow}`;
}

function renderMemberLogsKpis(logs, visible) {
  const host = document.getElementById("emp-logs-kpis");
  const countEl = document.getElementById("emp-logs-count");
  if (!host) return;
  const list = logs || [];
  const shown = visible || [];
  if (!list.length) {
    host.hidden = true;
    host.innerHTML = "";
    if (countEl) countEl.textContent = "";
    return;
  }
  const scope = shown;
  const assists = scope.filter(isInboundAssistLog).length;
  const errors = scope.filter((e) => (e.level || "") === "error").length;
  const actions = scope.filter((e) => (e.level || "") === "action").length;
  const attributed = scope.filter((e) => e.details?.execution_id).length;
  host.hidden = false;
  host.innerHTML = `
    <div class="emp-kpi"><span class="meta">Shown</span><strong>${shown.length}</strong><span class="meta">of ${list.length}</span></div>
    <div class="emp-kpi"><span class="meta">Actions</span><strong>${actions}</strong><span class="meta">${errors} error${errors === 1 ? "" : "s"}</span></div>
    <div class="emp-kpi"><span class="meta">From members</span><strong>${assists}</strong><span class="meta">assist${assists === 1 ? "" : "s"}</span></div>
    <div class="emp-kpi"><span class="meta">Executions</span><strong>${attributed}</strong><span class="meta">linked turns</span></div>
  `;
  if (countEl) {
    const bits = [];
    if (memberLogsSearch.trim()) bits.push(`search “${memberLogsSearch.trim()}”`);
    if (memberLogsTypeFilter && memberLogsTypeFilter !== "all") bits.push(memberLogsTypeFilter);
    countEl.textContent = bits.length
      ? `Filtered by ${bits.join(" · ")}`
      : "Latest activity, newest first.";
  }
}

function syncMemberLogsControls() {
  const search = document.getElementById("member-logs-search");
  const filter = document.getElementById("member-logs-type-filter");
  if (search && search.value !== memberLogsSearch) search.value = memberLogsSearch;
  if (filter && filter.value !== memberLogsTypeFilter) filter.value = memberLogsTypeFilter;
}

function renderMemberLogs(logs = memberLogsCache, opts = {}) {
  const box = document.getElementById("detail-logs");
  if (!box) return;
  syncMemberLogsControls();
  const visible = filteredMemberLogs(logs);
  renderMemberLogsKpis(logs, visible);

  const pageState = tableUi("member-logs");
  const signature = JSON.stringify({
    filter: memberLogsTypeFilter,
    search: memberLogsSearch,
    page: pageState.page,
    pageSize: pageState.pageSize,
    expanded: [...memberLogsExpandedIds].sort(),
    ids: (logs || []).map((e) => e.id || `${e.at}:${e.source}:${e.message}`),
  });
  if (!opts.force && signature === memberLogsFeedSignature && box.childElementCount) {
    return;
  }
  const scrollParent = box.closest(".detail-page") || box;
  const prevScroll = scrollParent.scrollTop;
  memberLogsFeedSignature = signature;

  if (!logs?.length) {
    box.innerHTML = `<p class="empty">No activity yet. Slack mentions, chat turns, and assists from other members will show up here.</p>`;
    return;
  }
  if (!visible.length) {
    const label =
      memberLogsTypeFilter === "from-members"
        ? "requests from other members"
        : memberLogsTypeFilter === "own"
          ? "own activity"
          : memberLogsTypeFilter === "all"
            ? "matching"
            : memberLogsTypeFilter;
    box.innerHTML = `<p class="empty">No ${escapeHtml(label)} logs${
      memberLogsSearch.trim() ? " match your search" : " in the latest activity"
    }.</p>`;
    return;
  }

  const page = sliceTablePage("member-logs", visible);
  box.innerHTML = `
    <div class="table-pagination-block">
      <div class="emp-exec-table-wrap emp-logs-table-wrap">
        <table class="emp-exec-table emp-logs-table">
          <thead>
            <tr>
              <th>Time</th>
              <th>Level</th>
              <th>Source</th>
              <th>Message</th>
              <th>Execution</th>
              <th>Chat</th>
              <th>Model</th>
              <th>Tokens</th>
              <th>Cost</th>
              <th>Duration</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            ${page.rows.map(renderLogTableRow).join("")}
          </tbody>
        </table>
      </div>
      ${renderTablePagerHtml({ id: "member-logs", ...page })}
    </div>`;
  scrollParent.scrollTop = prevScroll;
}

registerTableRenderer("member-logs", () => renderMemberLogs(memberLogsCache, { force: true }));

async function loadMemberLogs(opts = {}) {
  if (!activeMemberId) return;
  const payload = await api(
    `/api/members/${encodeURIComponent(activeMemberId)}/logs?limit=100`,
  );
  memberLogsCache = payload.logs || [];
  renderMemberLogs(memberLogsCache, opts);
}

function formatChatTime(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return String(iso);
  }
}

function formatChatToolValue(value) {
  if (value === undefined) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function renderChatToolCalls(toolCalls, scopeKey) {
  if (!Array.isArray(toolCalls) || toolCalls.length === 0) return "";
  const expandedIdx =
    memberChatExpandedTool && memberChatExpandedTool.scopeKey === scopeKey
      ? memberChatExpandedTool.idx
      : -1;
  const pillsHtml = toolCalls
    .map((tc, idx) => {
      const isRunning = tc.status === "running";
      const cls = isRunning ? "is-running" : tc.ok === false || tc.status === "error" ? "is-err" : "is-ok";
      const isExpanded = expandedIdx === idx;
      const hasDetails = tc.input !== undefined || tc.output !== undefined;
      const icon = isRunning
        ? `<span class="chat-tool-spinner" aria-hidden="true"></span>`
        : tc.ok === false || tc.status === "error"
          ? "✕"
          : "✓";
      const preview = tc.output !== undefined
        ? formatChatToolValue(tc.output).slice(0, 300)
        : tc.input !== undefined
          ? formatChatToolValue(tc.input).slice(0, 300)
          : "";
      return `<button
        type="button"
        class="builder-tool-pill chat-tool-pill ${cls}${isExpanded ? " is-expanded" : ""}"
        data-chat-tool-scope="${escapeHtml(scopeKey)}"
        data-chat-tool-idx="${idx}"
        aria-expanded="${isExpanded ? "true" : "false"}"
        title="${escapeHtml(preview || tc.name)}"
      >${icon} <span>${escapeHtml(tc.name || "tool")}</span>${hasDetails ? `<span class="chat-tool-caret" aria-hidden="true">${isExpanded ? "▴" : "▾"}</span>` : ""}</button>`;
    })
    .join("");

  let detailHtml = "";
  if (expandedIdx >= 0 && toolCalls[expandedIdx]) {
    const tc = toolCalls[expandedIdx];
    const inputText = tc.input !== undefined ? formatChatToolValue(tc.input) : "";
    const outputText = tc.output !== undefined ? formatChatToolValue(tc.output) : "";
    const statusLabel =
      tc.status === "running"
        ? "Running…"
        : tc.ok === false || tc.status === "error"
          ? "Failed"
          : "Completed";
    detailHtml = `<div class="chat-tool-detail">
      <div class="chat-tool-detail-head">
        <code>${escapeHtml(tc.name || "tool")}</code>
        <span class="meta">${escapeHtml(statusLabel)}</span>
      </div>
      ${inputText ? `<div class="chat-tool-detail-section"><div class="chat-tool-detail-label">Input</div><pre>${escapeHtml(inputText)}</pre></div>` : ""}
      ${outputText ? `<div class="chat-tool-detail-section"><div class="chat-tool-detail-label">Output</div><pre>${escapeHtml(outputText)}</pre></div>` : ""}
      ${!inputText && !outputText ? `<p class="meta" style="margin:0;">No input or output payload recorded for this tool call.</p>` : ""}
    </div>`;
  }

  return `<div class="chat-tools-block">
    <div class="builder-tools-row">${pillsHtml}</div>
    ${detailHtml}
  </div>`;
}

function renderChatErrorCard() {
  if (!memberChatLastError) return "";
  return `<div class="builder-msg builder-msg-error" role="alert">
    <div class="builder-msg-meta"><strong>${escapeHtml(chatSpeakerLabel("assistant"))} error</strong></div>
    <div class="builder-msg-body">${escapeHtml(memberChatLastError.message)}</div>
    <div class="form-actions" style="margin-top:8px;">
      <button type="button" class="ghost" id="chat-retry-btn">Retry</button>
    </div>
  </div>`;
}

function renderChatLiveTools() {
  const host = document.getElementById("chat-live-tools");
  if (!host) return;
  host.innerHTML = renderChatToolCalls(memberChatLiveTools, "live");
  const box = document.getElementById("chat-messages");
  if (box) box.scrollTop = box.scrollHeight;
}

function appendLiveChatTextDelta(delta) {
  if (!delta) return;
  memberChatLiveText += delta;
  const host = document.getElementById("chat-live-text");
  if (!host) return;
  host.innerHTML = renderMarkdown(memberChatLiveText);
  host.hidden = false;
  const box = document.getElementById("chat-messages");
  if (box) box.scrollTop = box.scrollHeight;
}

function upsertLiveChatTool(toolCall) {
  if (!toolCall || !toolCall.name) return;
  const key = toolCall.id || null;
  let idx = key ? memberChatLiveTools.findIndex((t) => t.id === key) : -1;
  if (idx === -1 && !key) {
    idx = memberChatLiveTools.findIndex((t) => t.name === toolCall.name && t.status === "running");
  }
  if (idx >= 0) {
    memberChatLiveTools[idx] = { ...memberChatLiveTools[idx], ...toolCall };
  } else {
    memberChatLiveTools.push({ ...toolCall });
  }
  renderChatLiveTools();
}

/**
 * Rewrite Markdown image embeds that point at a workspace-relative image path
 * (for example `browser/screenshots/shot.png`) into same-origin raw file URLs
 * so member screenshots display inline in chat.
 */
function resolveChatWorkspaceImages(markdown, teamId, memberId) {
  const raw = String(markdown ?? "");
  if (!teamId || !memberId) return raw;
  return raw.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (whole, alt, target) => {
    if (/^(?:https?:\/\/|\/|data:|#)/i.test(target)) return whole;
    const rel = target.replace(/^\.\//, "").replace(/^workspace\//, "");
    if (
      rel.includes("..") ||
      !/^[A-Za-z0-9._/-]+\.(?:png|jpe?g|gif|webp|mp4|webm|mov|m4v)$/i.test(rel)
    ) {
      return whole;
    }
    const url = `/api/team/${encodeURIComponent(teamId)}/members/${encodeURIComponent(memberId)}/workspace/file?path=${encodeURIComponent(rel)}&raw=1`;
    return `![${alt}](${url})`;
  });
}

function chatRuntimeModelLabel(analytics) {
  const provider = String(analytics?.provider || "").trim();
  const model = String(analytics?.model || "").trim();
  if (!provider && !model) return "";
  if (!provider) return model;
  if (!model) return provider;
  return `${provider} / ${model}`;
}

function chatProviderDisplayLabel(providerId) {
  const id = String(providerId || "").trim();
  if (!id) return "Unknown provider";
  const entry = typeof findProviderEntry === "function" ? findProviderEntry(id) : null;
  if (entry?.label) return entry.label;
  const known = {
    cursor: "Cursor",
    openai: "OpenAI",
    anthropic: "Anthropic",
    deepseek: "DeepSeek",
    opencode: "OpenCode",
    local: "Local",
  };
  return known[id] || id.charAt(0).toUpperCase() + id.slice(1);
}

/** Configured provider/model for the member whose chat is being rendered. */
function chatConfiguredMemberRuntime(memberId = chatCurrentMemberId()) {
  const detailMember =
    typeof memberDetailCache !== "undefined" &&
    memberDetailCache?.member &&
    (!memberId || memberDetailCache.member.id === memberId)
      ? memberDetailCache.member
      : null;
  const listedMember = memberId
    ? (state?.members || []).find((member) => member.id === memberId)
    : null;
  const member = detailMember || listedMember || null;
  return {
    provider: String(member?.provider || "").trim(),
    model: String(member?.model || "").trim(),
  };
}

/**
 * Resolve fallback provenance for an assistant turn. New turns persist
 * `fallback_from`; older turns whose analytics provider disagrees with the
 * member's configured provider are derived so the warning still shows.
 */
function resolveChatMessageFallback(m, configured = chatConfiguredMemberRuntime()) {
  if (m?.role !== "assistant") return null;
  const explicit = m.fallback_from;
  if (explicit && (explicit.provider || explicit.model)) {
    return {
      provider: String(explicit.provider || "").trim(),
      model: String(explicit.model || "").trim(),
    };
  }
  const analytics = m.analytics || null;
  const actualProvider = String(analytics?.provider || "").trim();
  const configuredProvider = String(configured?.provider || "").trim();
  if (!actualProvider || !configuredProvider || actualProvider === configuredProvider) {
    return null;
  }
  return {
    provider: configuredProvider,
    model: String(configured?.model || "").trim(),
  };
}

/** Prominent warning shown under an assistant reply that used provider fallback. */
function chatFallbackCueHtml(m, configured = chatConfiguredMemberRuntime()) {
  const fallback = resolveChatMessageFallback(m, configured);
  if (!fallback) return "";
  const analytics = m.analytics || null;
  const fromProvider = chatProviderDisplayLabel(fallback.provider);
  const fromModel = String(fallback.model || "").trim();
  const toProvider = chatProviderDisplayLabel(analytics?.provider);
  const toModel = String(analytics?.model || "").trim();
  const fromLabel = fromModel ? `${fromProvider} (${fromModel})` : fromProvider;
  const toLabel = toModel ? `${toProvider} (${toModel})` : toProvider;
  return `<div class="chat-fallback-cue" role="alert" data-fallback-from-provider="${escapeHtml(
    fallback.provider,
  )}" data-fallback-from-model="${escapeHtml(fromModel)}" data-fallback-provider="${escapeHtml(
    analytics?.provider || "",
  )}" data-fallback-model="${escapeHtml(toModel)}"><span class="chat-fallback-cue-icon" aria-hidden="true">⚠</span><span class="chat-fallback-cue-text"><strong>Fallback used:</strong> ${escapeHtml(
    fromLabel,
  )} was unavailable — this reply came from ${escapeHtml(toLabel)}.</span></div>`;
}

/** Render the actual provider/model used for an assistant turn, with fallback provenance. */
function chatMessageRuntimeMeta(m) {
  if (m?.role !== "assistant") return "";
  const analytics = m.analytics || null;
  const label = chatRuntimeModelLabel(analytics);
  if (!label) return "";
  const fallbackFrom = m.fallback_from || null;
  const fallbackLabel = fallbackFrom
    ? [fallbackFrom.provider, fallbackFrom.model].filter(Boolean).join(" / ")
    : "";
  const title = fallbackFrom
    ? `Provider/model used for this reply — fallback from configured ${fallbackLabel}`
    : "Provider and model used for this reply";
  return ` · <span class="chat-msg-model" data-msg-provider="${escapeHtml(
    analytics?.provider || "",
  )}" data-msg-model="${escapeHtml(analytics?.model || "")}" title="${escapeHtml(title)}">${escapeHtml(
    label,
  )}${fallbackFrom ? " (fallback)" : ""}</span>`;
}

function renderChatMessages(messages, highlightAt = null) {
  const box = document.getElementById("chat-messages");
  if (!box) return;
  if (typeof syncChatPopoutHeader === "function") syncChatPopoutHeader();
  memberChatMessagesCache = Array.isArray(messages) ? messages : [];
  if (!memberChatMessagesCache.length && !memberChatLastError) {
    box.innerHTML = `<p class="empty">Start a conversation with this member.</p>`;
    return;
  }
  const cardsHtml = memberChatMessagesCache
    .map((m, idx) => {
      const toolHtml =
        m.role === "assistant" ? renderChatToolCalls(m.tool_calls, `msg:${idx}`) : "";
      const displayTime = formatChatTime(m.at);
      const speakHtml =
        m.role === "assistant"
          ? `<button type="button" class="chat-speak-btn" data-speak-idx="${idx}" data-speak-key="msg:${idx}" title="Read reply aloud" aria-label="Read reply aloud" aria-pressed="false"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg></button>`
          : "";
      const spokenTldr = m.role === "assistant" ? memberVoiceMessageTldr(m) : "";
      const displayBody =
        m.role === "assistant" ? memberVoiceMessageBodyForDisplay(m) : m.content;
      const runtimeMetaHtml = chatMessageRuntimeMeta(m);
      const fallbackCueHtml = chatFallbackCueHtml(m);
      const tldrHtml = spokenTldr
        ? `<div class="chat-tldr" role="note" aria-label="TL;DR"><span class="chat-tldr-label">TL;DR</span><span class="chat-tldr-text">${escapeHtml(spokenTldr)}</span></div>`
        : "";
      const attachmentHtml = renderChatMessageAttachments(m);
      return `
    <div class="bubble ${escapeHtml(m.role)} md" data-message-at="${escapeHtml(m.at || "")}">
      <div class="chat-msg-meta">
        <strong>${escapeHtml(chatSpeakerLabel(m.role))}</strong>
        ${speakHtml}
        <span class="meta" title="${escapeHtml(m.at || "")}">${escapeHtml(displayTime)}${runtimeMetaHtml}</span>
      </div>
      ${tldrHtml}
      ${attachmentHtml}
      <div class="chat-msg-body">${renderMarkdown(resolveChatWorkspaceImages(displayBody, activeTeamId, chatCurrentMemberId()))}</div>
      ${toolHtml}
      ${fallbackCueHtml}
    </div>`;
    })
    .join("");
  box.innerHTML = `${cardsHtml}${renderChatErrorCard()}`;
  if (highlightAt) {
    const target = [...box.querySelectorAll(".bubble[data-message-at]")].find(
      (el) => el.dataset.messageAt === highlightAt,
    );
    if (target) {
      target.classList.add("is-highlighted");
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(() => target.classList.remove("is-highlighted"), 2600);
      return;
    }
  }
  box.scrollTop = box.scrollHeight;
}

function appendOptimisticChatTurn(message, attachments = []) {
  const box = document.getElementById("chat-messages");
  if (!box) return;
  memberChatLiveTools = [];
  memberChatLiveText = "";
  memberChatLastError = null;
  box.querySelector(".empty")?.remove();
  box.querySelector(".builder-msg-error")?.remove();
  box.querySelector(".bubble.pending")?.remove();
  box.querySelector(".bubble.thinking")?.remove();
  const now = new Date().toISOString();
  const memberLabel = chatSpeakerLabel("assistant");
  const attachmentHtml = renderChatAttachmentImages(
    (attachments || []).map((item) => ({
      url: item.previewUrl || chatAttachmentFileUrl(item.attachment?.path),
      name: item.name || item.attachment?.name,
    })),
  );
  box.insertAdjacentHTML(
    "beforeend",
    `<div class="bubble user pending md" data-optimistic="1">
      <div class="chat-msg-meta">
        <strong>${escapeHtml(chatSpeakerLabel("user"))}</strong>
        <span class="meta" title="${escapeHtml(now)}">${escapeHtml(formatChatTime(now))}</span>
      </div>
      ${attachmentHtml}
      <div class="chat-msg-body">${renderMarkdown(resolveChatWorkspaceImages(message, activeTeamId, chatCurrentMemberId()))}</div>
    </div>
    <div class="bubble assistant thinking" data-thinking="1" aria-live="polite" aria-busy="true">
      <div class="chat-thinking-header">
        <span class="builder-thinking-dot" aria-hidden="true"></span>
        <span>${escapeHtml(memberLabel)} is thinking &amp; running tools<span class="builder-thinking-dots" aria-hidden="true"></span></span>
      </div>
      <div id="chat-live-text" class="chat-msg-body md" hidden></div>
      <div id="chat-live-tools"></div>
    </div>`,
  );
  box.scrollTop = box.scrollHeight;
}

function clearChatThinking() {
  document.getElementById("chat-messages")?.querySelector(".bubble.thinking")?.remove();
}

async function streamMemberChatMessage(memberId, chatId, message, onEvent, attachments = []) {
  if (!activeTeamId) {
    throw new Error("No team selected. Open a team from Super Admin.");
  }
  const url = `/api/team/${encodeURIComponent(activeTeamId)}/members/${encodeURIComponent(memberId)}/chats/${encodeURIComponent(chatId)}/messages?stream=1`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "text/event-stream",
    },
    body: JSON.stringify({
      message,
      ...(Array.isArray(attachments) && attachments.length ? { attachments } : {}),
    }),
  });
  const contentType = String(res.headers.get("content-type") || "");
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  if (!contentType.includes("text/event-stream") || !res.body) {
    return res.json();
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const parser = createChatSseParser();
  let finalResult = null;
  let streamError = null;

  const handleEvents = (events) => {
    for (const event of events) {
      if (event.type === "tool_call") {
        onEvent?.({ type: "tool_call", tool_call: event.tool_call });
      } else if (event.type === "text_delta") {
        onEvent?.({ type: "text_delta", delta: event.delta });
      } else if (event.type === "status") {
        onEvent?.({ type: "status", status: event.status });
      } else if (event.type === "done") {
        finalResult = event.payload;
      } else if (event.type === "error") {
        streamError = new Error(event.message);
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    handleEvents(parser.push(decoder.decode(value, { stream: true })));
  }
  handleEvents(parser.push(decoder.decode()));
  handleEvents(parser.finish());
  if (streamError) throw streamError;
  if (!finalResult) throw new Error("Member chat stream ended without a reply.");
  return finalResult;
}

function setActiveMemberSection(section) {
  const allowed = new Set([
    "chat",
    "workspace",
    "knowledge",
    "memory",
    "settings",
    "apps",
    "skills",
    "workflows",
    "executions",
    "instructions",
    "logs",
    "analytics",
    "webhook",
    "scheduler",
  ]);
  activeMemberSection = allowed.has(section) ? section : "chat";
  if (typeof mkbSyncMemberForActiveMember === "function") mkbSyncMemberForActiveMember();
  if (typeof mmemSyncMemberForActiveMember === "function") mmemSyncMemberForActiveMember();

  // Instructions and Apps live inside Settings (Settings → Instructions / Apps).
  const pageSection = activeMemberSection === "instructions" ? "settings" : activeMemberSection;
  document.querySelectorAll("[data-section-page]").forEach((el) => {
    el.classList.toggle("hidden", el.dataset.sectionPage !== pageSection);
  });
  const settingsTab =
    activeMemberSection === "instructions"
      ? "instructions"
      : activeMemberSection === "settings"
        ? activeMemberSettingsTab
        : "general";
  syncMemberSettingsTab(settingsTab);
  syncMemberLogsPolling();
  const routeAppId =
    pageSection === "apps" && typeof memberAppsToolsRouteAppId === "function"
      ? memberAppsToolsRouteAppId()
      : "";
  document.querySelectorAll("[data-section-link]").forEach((el) => {
    const isChatLink = el.dataset.sectionLink === "chat";
    const isAppsLink = el.dataset.sectionLink === "apps";
    const isActive = isChatLink
      ? activeMemberSection === "chat" && memberChatViewMode === "home"
      : el.dataset.sectionLink === pageSection && !(isAppsLink && routeAppId);
    el.classList.toggle("active", isActive);
  });
  if (MEMBER_MORE_SECTIONS.has(activeMemberSection)) {
    const morePanel = document.getElementById("mw-more-panel");
    const moreToggle = document.getElementById("mw-more-toggle");
    morePanel?.classList.add("open");
    moreToggle?.setAttribute("aria-expanded", "true");
  }
  const sectionSelect = document.getElementById("detail-section-select");
  if (sectionSelect) {
    const desiredValue =
      pageSection === "chat" && memberChatViewMode === "list" ? "chats" : pageSection;
    sectionSelect.value = [...sectionSelect.options].some((o) => o.value === desiredValue)
      ? desiredValue
      : "chat";
  }
  syncMemberWorkspaceTopbar();
  renderChatList();

  if (activeMemberSection === "workspace" && activeMemberId) {
    loadMemberWorkspace().catch((err) => toast(err.message, true));
  }
  if (
    activeMemberId &&
    (activeMemberSection === "knowledge" || (!mkbState.listing && !mkbState.loading))
  ) {
    loadMemberKnowledgeBase(activeMemberId).catch((err) => toast(err.message, true));
  }
  if (
    activeMemberId &&
    (activeMemberSection === "memory" || (!mmemState.listing && !mmemState.loading))
  ) {
    loadMemberMemory(activeMemberId).catch((err) => toast(err.message, true));
  }
  if (activeMemberSection === "skills" && activeMemberId) {
    renderMemberSkillToggles().catch((err) => toast(err.message, true));
  }
  if (activeMemberSection === "settings" && activeMemberSettingsTab === "apps" && activeMemberId) {
    renderMemberSkillToggles().catch((err) => toast(err.message, true));
  }
  if (activeMemberSection === "apps" && activeMemberId) {
    loadMemberAppsToolsDashboard().catch((err) => toast(err.message, true));
  }
  if (typeof syncMemberSidebarAppsExpanded === "function") syncMemberSidebarAppsExpanded();
  if (typeof syncMemberSidebarAppsActive === "function") syncMemberSidebarAppsActive();
  if (activeMemberSection === "chat" && activeMemberId && typeof loadMemberHomeExecutions === "function") {
    void loadMemberHomeExecutions(activeMemberId, { force: true });
  }
  if (activeMemberSection === "executions" && activeMemberId) {
    loadMemberExecutions().catch((err) => toast(err.message, true));
  }
  if (activeMemberSection === "logs" && activeMemberId) {
    loadMemberLogs().catch((err) => toast(err.message, true));
  }
  if (activeMemberSection === "analytics" && activeMemberId) {
    loadMemberAnalytics().catch((err) => toast(err.message, true));
  }
  if (activeMemberSection === "webhook" && activeMemberId) {
    refreshWebhookSecretStatus().catch((err) => toast(err.message, true));
  }
  if (activeMemberSection === "scheduler" && activeMemberId) {
    loadMemberSchedules(activeMemberId).catch((err) => toast(err.message, true));
  }
  if (pageSection === "settings" && activeMemberId) {
    const settingsProvider = document.getElementById("settings-provider");
    const settingsModel = document.getElementById("settings-model");
    const provider = settingsProvider?.value || "cursor";
    const currentModel = settingsModel?.dataset.selectedModel || settingsModel?.value || defaultModelForProvider(provider);
    loadModelsForProvider(provider)
      .then(() => fillModelSelect(settingsModel, currentModel, provider))
      .catch((err) => toast(err.message, true));
  }
}


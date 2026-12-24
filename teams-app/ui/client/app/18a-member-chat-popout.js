// 18a-member-chat-popout.js — Floating chat window so operators can keep chatting while browsing around the app.

const memberChatPopout = {
  open: false,
  memberId: "",
  memberName: "",
  chatId: "",
  teamId: "",
  drag: null,
  savedRect: null,
};

/**
 * Chat context for the active conversation. While the chat is popped out it
 * carries its own member/thread ids so browsing to team-level pages (which
 * clears activeMemberId) does not interrupt the conversation.
 */
function currentChatContext() {
  if (memberChatPopout.open) {
    const memberName =
      memberChatPopout.memberName ||
      (Array.isArray(state?.members) ? state.members.find((m) => m.id === memberChatPopout.memberId)?.name : "") ||
      "Member";
    return {
      memberId: memberChatPopout.memberId,
      memberName,
      chatId: memberChatPopout.chatId || "",
      teamId: memberChatPopout.teamId || activeTeamId || "",
      poppedOut: true,
    };
  }
  return {
    memberId: activeMemberId || "",
    memberName: activeMemberName || "Member",
    chatId: activeChatId || "",
    teamId: activeTeamId || "",
    poppedOut: false,
  };
}

function chatCurrentMemberId() {
  return currentChatContext().memberId;
}

function chatCurrentMemberName() {
  return currentChatContext().memberName;
}

function memberChatPopoutEls() {
  return {
    root: document.getElementById("mw-chat-popout"),
    body: document.getElementById("mw-chat-popout-body"),
    title: document.getElementById("mw-chat-popout-title"),
    subtitle: document.getElementById("mw-chat-popout-subtitle"),
    placeholder: document.getElementById("mw-chat-popout-placeholder"),
    chatPage: document.getElementById("member-chat-page"),
    thread: document.getElementById("mw-chat-thread"),
    threadTitle: document.getElementById("mw-thread-title"),
    threadSubtitle: document.getElementById("mw-thread-subtitle"),
  };
}

function memberChatThreadTitle(memberId, chatId) {
  if (!chatId) return "New chat";
  const chat = (Array.isArray(memberChatsCache) ? memberChatsCache : []).find((c) => c.id === chatId);
  return chat?.title || "Chat";
}

function syncChatPopoutHeader() {
  const els = memberChatPopoutEls();
  const memberId = memberChatPopout.open ? memberChatPopout.memberId : activeMemberId || "";
  const chatId = memberChatPopout.open ? memberChatPopout.chatId : activeChatId || "";
  const memberName = memberChatPopout.open
    ? memberChatPopout.memberName ||
      (Array.isArray(state?.members) ? state.members.find((m) => m.id === memberId)?.name : "") ||
      "Member"
    : activeMemberName || "Member";
  const title = memberChatThreadTitle(memberId, chatId);
  const subtitle = `With ${memberName}`;
  if (els.title) els.title.textContent = title;
  if (els.subtitle) els.subtitle.textContent = subtitle;
  if (els.threadTitle) els.threadTitle.textContent = title;
  if (els.threadSubtitle) els.threadSubtitle.textContent = subtitle;
}

function syncChatPopoutUi() {
  const els = memberChatPopoutEls();
  const poppedOut = memberChatPopout.open;
  if (els.root) els.root.hidden = !poppedOut;
  els.placeholder?.classList.toggle("hidden", !poppedOut);
  els.chatPage?.classList.toggle("chat-popped", poppedOut);
  const topbarBtn = document.getElementById("mw-topbar-popout-chat-btn");
  if (topbarBtn) {
    topbarBtn.classList.toggle("active", poppedOut);
    topbarBtn.setAttribute("aria-pressed", poppedOut ? "true" : "false");
    topbarBtn.title = poppedOut
      ? "Focus floating chat window"
      : "Open chat in a floating window";
  }
  syncChatPopoutHeader();
}

function applyMemberChatPopoutPosition() {
  const root = document.getElementById("mw-chat-popout");
  const saved = memberChatPopout.savedRect;
  if (!root || !saved || root.hidden) return;
  const rect = root.getBoundingClientRect();
  const margin = 8;
  const maxLeft = Math.max(margin, window.innerWidth - rect.width - margin);
  const maxTop = Math.max(margin, window.innerHeight - rect.height - margin);
  const left = Math.min(Math.max(margin, saved.left), maxLeft);
  const top = Math.min(Math.max(margin, saved.top), maxTop);
  root.style.left = `${left}px`;
  root.style.top = `${top}px`;
  root.style.right = "auto";
  root.style.bottom = "auto";
  memberChatPopout.savedRect = { left, top };
}

function focusMemberChatPopout() {
  const root = document.getElementById("mw-chat-popout");
  if (!root || !memberChatPopout.open) return;
  root.classList.remove("is-pulse");
  void root.offsetWidth;
  root.classList.add("is-pulse");
  setTimeout(() => root.classList.remove("is-pulse"), 500);
  document.getElementById("chat-input")?.focus();
}

function openMemberChatPopout(options = {}) {
  const memberId = options.memberId || activeMemberId;
  if (!memberId || !activeTeamId) return;
  const els = memberChatPopoutEls();
  if (!els.root || !els.body || !els.thread) return;
  if (memberChatPopout.open && memberChatPopout.memberId === memberId) {
    focusMemberChatPopout();
    return;
  }
  if (memberChatPopout.open) closeMemberChatPopout({ restoreDom: true });

  const memberName =
    options.memberName ||
    (activeMemberId === memberId ? activeMemberName : "") ||
    (Array.isArray(state?.members) ? state.members.find((m) => m.id === memberId)?.name : "") ||
    memberId;
  let chatId = String(options.chatId || "");
  if (
    !chatId &&
    activeMemberId === memberId &&
    activeMemberSection === "chat" &&
    memberChatViewMode === "thread" &&
    activeChatId
  ) {
    chatId = activeChatId;
  }

  memberChatPopout.open = true;
  memberChatPopout.memberId = memberId;
  memberChatPopout.memberName = memberName;
  memberChatPopout.chatId = chatId;
  memberChatPopout.teamId = activeTeamId;

  if (activeMemberId === memberId && !chatId) {
    // Starting from the chat Home view: the floating window starts a fresh chat.
    activeChatId = null;
    memberChatMessagesCache = [];
    memberChatLastError = null;
    memberChatLiveTools = [];
    memberChatExpandedTool = null;
    renderChatMessages([]);
  }

  els.body.appendChild(els.thread);
  syncChatPopoutUi();
  applyMemberChatPopoutPosition();
  setTimeout(() => document.getElementById("chat-input")?.focus(), 60);
}

function closeMemberChatPopout(options = {}) {
  if (!memberChatPopout.open) return;
  const restoreDom = options.restoreDom !== false;
  const els = memberChatPopoutEls();
  memberChatPopout.open = false;
  memberChatPopout.memberId = "";
  memberChatPopout.memberName = "";
  memberChatPopout.chatId = "";
  memberChatPopout.teamId = "";
  memberChatPopout.drag = null;
  if (restoreDom && els.thread) {
    if (els.placeholder && els.placeholder.parentNode) {
      els.placeholder.parentNode.insertBefore(els.thread, els.placeholder);
    } else {
      document.querySelector(".mw-chat-main")?.appendChild(els.thread);
    }
  }
  syncChatPopoutUi();
}

function dockMemberChatPopout() {
  if (!memberChatPopout.open) return;
  const memberId = memberChatPopout.memberId;
  const chatId = memberChatPopout.chatId;
  closeMemberChatPopout({ restoreDom: true });
  if (!memberId || !activeTeamId) return;
  const targetPath = chatId ? memberChatThreadPath(memberId, chatId) : memberChatBasePath(memberId);
  const target = teamHash(targetPath);
  if (window.location.pathname !== target) {
    navigate(target);
  } else if (activeMemberId === memberId) {
    showMember(memberId, "chat", chatId || null).catch((err) => toast(err.message, true));
  }
}

/** Keep the floating chat pointed at the thread currently rendered in its DOM. */
function syncChatPopoutThread(memberId, chatId) {
  if (!memberChatPopout.open) return;
  if (memberId && memberId !== memberChatPopout.memberId) return;
  memberChatPopout.chatId = chatId || "";
  syncChatPopoutHeader();
}

/** Called after deleting a chat so the floating window does not keep a dead thread id. */
function resetChatPopoutAfterDelete(chatId) {
  if (!memberChatPopout.open || memberChatPopout.chatId !== chatId) return;
  memberChatPopout.chatId = "";
  memberChatMessagesCache = [];
  memberChatLastError = null;
  memberChatLiveTools = [];
  renderChatMessages([]);
  syncChatPopoutHeader();
}

/**
 * Resolve the thread id for a send. When the floating chat was opened from the
 * Home view it has no thread yet, so create one on first send.
 */
async function ensureChatThreadForContext(ctx) {
  if (!ctx?.memberId) return "";
  if (ctx.chatId) return ctx.chatId;
  const created = await api(`/api/members/${encodeURIComponent(ctx.memberId)}/chats`, {
    method: "POST",
    body: "{}",
  });
  const chatId = created?.chat?.id || "";
  if (!chatId) throw new Error("Could not start a new chat.");
  if (memberChatPopout.open && memberChatPopout.memberId === ctx.memberId) {
    memberChatPopout.chatId = chatId;
    syncChatPopoutHeader();
  }
  if (activeMemberId === ctx.memberId) activeChatId = chatId;
  if (ctx.memberId === activeMemberId || memberChatPopout.open) {
    memberChatsCache = [
      {
        id: chatId,
        title: created.chat.title || "New chat",
        updated_at: created.chat.updated_at,
        source: created.chat.source || "chat",
        execution_id: created.chat.execution_id || null,
        workflow_id: created.chat.workflow_id || null,
        message_count: 0,
      },
      ...(Array.isArray(memberChatsCache) ? memberChatsCache : []).filter((c) => c.id !== chatId),
    ];
    renderChatList();
  }
  return chatId;
}

function wireMemberChatPopoutDrag() {
  const head = document.getElementById("mw-chat-popout-drag");
  const root = document.getElementById("mw-chat-popout");
  if (!head || !root) return;

  head.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest("button")) return;
    const rect = root.getBoundingClientRect();
    memberChatPopout.drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      rect,
    };
    root.style.left = `${rect.left}px`;
    root.style.top = `${rect.top}px`;
    root.style.right = "auto";
    root.style.bottom = "auto";
    root.classList.add("is-dragging");
    try {
      head.setPointerCapture(event.pointerId);
    } catch {}
    event.preventDefault();
  });

  head.addEventListener("pointermove", (event) => {
    const drag = memberChatPopout.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const margin = 8;
    const maxLeft = Math.max(margin, window.innerWidth - drag.rect.width - margin);
    const maxTop = Math.max(margin, window.innerHeight - drag.rect.height - margin);
    const left = Math.min(Math.max(margin, drag.rect.left + (event.clientX - drag.startX)), maxLeft);
    const top = Math.min(Math.max(margin, drag.rect.top + (event.clientY - drag.startY)), maxTop);
    root.style.left = `${left}px`;
    root.style.top = `${top}px`;
    memberChatPopout.savedRect = { left, top };
  });

  const endDrag = (event) => {
    const drag = memberChatPopout.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    memberChatPopout.drag = null;
    root.classList.remove("is-dragging");
  };
  head.addEventListener("pointerup", endDrag);
  head.addEventListener("pointercancel", endDrag);
}

(() => {
  document.getElementById("mw-topbar-popout-chat-btn")?.addEventListener("click", () => {
    openMemberChatPopout();
  });
  document.getElementById("mw-chat-popout-btn")?.addEventListener("click", () => {
    openMemberChatPopout();
  });
  document.getElementById("mw-chat-popout-focus-btn")?.addEventListener("click", () => {
    focusMemberChatPopout();
  });
  document.getElementById("mw-chat-popout-dock-btn")?.addEventListener("click", () => {
    dockMemberChatPopout();
  });
  document.getElementById("mw-chat-popout-dock-inline-btn")?.addEventListener("click", () => {
    dockMemberChatPopout();
  });
  document.getElementById("mw-chat-popout-close-btn")?.addEventListener("click", () => {
    closeMemberChatPopout({ restoreDom: true });
  });
  wireMemberChatPopoutDrag();
  window.addEventListener("resize", () => {
    if (memberChatPopout.open) applyMemberChatPopoutPosition();
  });
})();

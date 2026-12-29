// 11b-member-switcher.js — Member header switcher dropdown for jumping between team members.

let memberSwitcherOpen = false;

function memberSwitcherMenuEl() {
  return document.getElementById("member-switcher-menu");
}

function memberSwitcherButtonEl() {
  return document.getElementById("member-switcher-btn");
}

/**
 * Preserve the section the user is currently viewing when switching members.
 * Thread and chat-list routes collapse to the target member's Home.
 */
function memberSwitcherTargetPath(memberId) {
  const section = String(activeMemberSection || "chat");
  let target = "chat";
  if (section === "settings") {
    target =
      typeof memberSettingsTabPath === "function"
        ? memberSettingsTabPath(activeMemberSettingsTab)
        : "settings";
  } else if (section === "instructions") {
    target = "instructions";
  } else if (section && section !== "chat" && section !== "chats") {
    target = section;
  }
  return teamHash(`${memberBasePath()}/${encodeURIComponent(memberId)}/${target}`);
}

function memberSwitcherMenuItemHtml(member, currentId, duplicateNames) {
  const id = String(member?.id || "");
  if (!id) return "";
  const isCurrent = id === currentId;
  const name = member?.name || "Member";
  const category = typeof memberCategoryForMember === "function" ? memberCategoryForMember(member) : "";
  const desc = String(member?.description || "");
  const initial = name.slice(0, 1).toUpperCase();
  const tone = typeof memberToneClass === "function" ? memberToneClass(member) : "";
  const modelMeta = duplicateNames.has(name)
    ? `<span class="mw-member-switcher-model">${escapeHtml(member?.provider || "cursor")}/${escapeHtml(member?.model || "auto")}</span>`
    : "";
  return `
    <button type="button" class="mw-member-switcher-item${isCurrent ? " is-current" : ""}" role="option" aria-selected="${isCurrent ? "true" : "false"}" data-member-switcher-id="${escapeHtml(id)}"${isCurrent ? ' aria-current="true"' : ""}>
      <span class="member-avatar mw-member-switcher-avatar ${tone}" aria-hidden="true">${escapeHtml(initial)}</span>
      <span class="mw-member-switcher-copy">
        <span class="mw-member-switcher-name-row">
          <strong class="mw-member-switcher-name">${escapeHtml(name)}</strong>
          ${category ? `<span class="mw-topbar-category">${escapeHtml(category)}</span>` : ""}
          ${modelMeta}
        </span>
        ${desc ? `<span class="mw-member-switcher-desc">${escapeHtml(desc)}</span>` : ""}
      </span>
      ${isCurrent ? `<span class="mw-member-switcher-check" aria-hidden="true">✓</span>` : ""}
    </button>`;
}

function renderMemberSwitcherMenu() {
  const menu = memberSwitcherMenuEl();
  if (!menu) return;
  const members = Array.isArray(state.members) ? state.members : [];
  const currentId = String(activeMemberId || "");
  if (!members.length) {
    menu.innerHTML = `<p class="mw-member-switcher-empty">No team members yet.</p>`;
    return;
  }
  const nameCounts = new Map();
  for (const member of members) {
    const name = member?.name || "Member";
    nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
  }
  const duplicateNames = new Set(
    [...nameCounts.entries()].filter(([, count]) => count > 1).map(([name]) => name),
  );
  menu.innerHTML = members
    .map((member) => memberSwitcherMenuItemHtml(member, currentId, duplicateNames))
    .join("");
}

function setMemberSwitcherExpanded(expanded) {
  memberSwitcherOpen = Boolean(expanded);
  const menu = memberSwitcherMenuEl();
  const button = memberSwitcherButtonEl();
  if (menu) menu.classList.toggle("hidden", !memberSwitcherOpen);
  if (button) button.setAttribute("aria-expanded", memberSwitcherOpen ? "true" : "false");
  document.getElementById("member-switcher")?.classList.toggle("is-open", memberSwitcherOpen);
}

function closeMemberSwitcherMenu(options) {
  if (!memberSwitcherOpen) return;
  setMemberSwitcherExpanded(false);
  if (options?.focusButton) memberSwitcherButtonEl()?.focus();
}

async function openMemberSwitcherMenu() {
  const button = memberSwitcherButtonEl();
  const menu = memberSwitcherMenuEl();
  if (!button || !menu) return;
  renderMemberSwitcherMenu();
  setMemberSwitcherExpanded(true);
  if ((!Array.isArray(state.members) || !state.members.length) && typeof loadTeamMembers === "function") {
    try {
      await loadTeamMembers();
      if (memberSwitcherOpen) renderMemberSwitcherMenu();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), true);
    }
  }
  menu.querySelector(".mw-member-switcher-item.is-current, .mw-member-switcher-item")?.focus?.();
}

function toggleMemberSwitcherMenu() {
  if (memberSwitcherOpen) {
    closeMemberSwitcherMenu();
    return;
  }
  openMemberSwitcherMenu().catch((err) => toast(err.message, true));
}

function memberSwitcherMenuItems() {
  const menu = memberSwitcherMenuEl();
  if (!menu) return [];
  return [...menu.querySelectorAll("[data-member-switcher-id]")];
}

memberSwitcherButtonEl()?.addEventListener("click", (event) => {
  event.stopPropagation();
  toggleMemberSwitcherMenu();
});

memberSwitcherButtonEl()?.addEventListener("keydown", (event) => {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  if (memberSwitcherOpen) {
    const items = memberSwitcherMenuItems();
    const target = event.key === "ArrowUp" ? items[items.length - 1] : items[0];
    target?.focus();
    return;
  }
  openMemberSwitcherMenu().catch((err) => toast(err.message, true));
});

memberSwitcherMenuEl()?.addEventListener("click", (event) => {
  const item = event.target.closest?.("[data-member-switcher-id]");
  if (!item) return;
  const memberId = String(item.dataset.memberSwitcherId || "");
  if (!memberId) return;
  closeMemberSwitcherMenu();
  if (memberId === activeMemberId) return;
  navigate(memberSwitcherTargetPath(memberId));
});

memberSwitcherMenuEl()?.addEventListener("keydown", (event) => {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") {
    return;
  }
  const items = memberSwitcherMenuItems();
  if (!items.length) return;
  event.preventDefault();
  const index = items.indexOf(document.activeElement);
  let next = 0;
  if (event.key === "ArrowDown") next = index < 0 ? 0 : (index + 1) % items.length;
  else if (event.key === "ArrowUp") next = index < 0 ? items.length - 1 : (index - 1 + items.length) % items.length;
  else if (event.key === "End") next = items.length - 1;
  items[next]?.focus();
});

document.addEventListener("click", (event) => {
  if (!memberSwitcherOpen) return;
  if (event.target.closest?.("#member-switcher")) return;
  closeMemberSwitcherMenu();
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !memberSwitcherOpen) return;
  closeMemberSwitcherMenu({ focusButton: true });
});

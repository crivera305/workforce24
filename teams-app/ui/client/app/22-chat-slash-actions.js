// 22-chat-slash-actions.js — Slash (/) autocomplete menu of actions the active member can run.

// `var` (not `const`) so early route bootstrapping can safely call
// closeMemberSlashMenu() before this module's initializers run.
var memberSlashMenuState = {
  menu: null,
  listEl: null,
  input: null,
  open: false,
  items: [],
  allActions: [],
  actionsSource: null,
  actionsMemberId: null,
  activeIndex: -1,
  query: "",
  tokenStart: -1,
  tokenEnd: -1,
  positionFrame: 0,
};

function memberSlashInitials(label) {
  const words = String(label || "")
    .replace(/\([^)]*\)/g, " ")
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean);
  if (!words.length) return "?";
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase();
  return words[0].slice(0, 2).toUpperCase();
}

function memberSlashPrettifyActionId(raw, appId) {
  let text = String(raw || "").trim();
  if (appId && text.toLowerCase().startsWith(`${String(appId).toLowerCase()}.`)) {
    text = text.slice(String(appId).length + 1);
  }
  text = text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "Action";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function buildMemberSlashActions(detail) {
  const actions = [];
  const apps = Array.isArray(detail?.apps) ? detail.apps : [];

  for (const app of apps) {
    const perms = app?.assignment?.permissions || {};
    const procedures = Array.isArray(perms.procedures)
      ? perms.procedures.filter((entry) => typeof entry === "string" && entry.trim())
      : [];
    const tools = Array.isArray(perms.tools)
      ? perms.tools.filter((entry) => typeof entry === "string" && entry.trim())
      : [];
    const catalogProcedures = Array.isArray(app.procedures)
      ? app.procedures.filter((entry) => typeof entry === "string" && entry.trim())
      : [];
    const catalogTools = Array.isArray(app.tools)
      ? app.tools.filter((entry) => typeof entry === "string" && entry.trim())
      : [];
    // Assigned apps without granular permissions enabled (e.g. listed directly
    // in member.yaml) fall back to the app's full catalog so the menu still
    // surfaces the actions that app provides.
    const grantedPermissions = { tools, procedures };
    const resolveAllowed = (assigned, catalog) => {
      if (!assigned.length) return catalog;
      const matched = catalog.filter((id) => memberCapabilityAllowed(grantedPermissions, id));
      return matched.length ? matched : assigned;
    };
    const effectiveProcedures = procedures.length
      ? resolveAllowed(procedures, catalogProcedures)
      : catalogProcedures;
    const effectiveTools = tools.length
      ? resolveAllowed(tools, catalogTools)
      : catalogTools;
    const entries = effectiveProcedures.length
      ? effectiveProcedures.map((id) => ({ id, kind: "procedure" }))
      : effectiveTools.map((id) => ({ id, kind: "tool" }));
    if (!entries.length) continue;

    const appName = skillDisplayName(app) || app.name || app.id || "App";
    const mark = String(
      app.ui?.wizard_mark || app.ui?.mark || memberSlashInitials(appName),
    ).slice(0, 3);
    const color = app.ui?.color || "#516f90";
    const fallbackDescription = String(app.description || "")
      .replace(/\s+/g, " ")
      .trim();

    for (const { id, kind } of entries) {
      const override = MEMBER_SLASH_ACTION_OVERRIDES[id] || null;
      const label = override?.label || memberSlashPrettifyActionId(id, app.id);
      const description =
        override?.description ||
        fallbackDescription ||
        `${kind === "procedure" ? "Action" : "Capability"} from ${appName}`;
      const prompt = override?.prompt || `${label} with ${appName}: `;
      actions.push({
        id,
        kind,
        group: appName,
        label,
        description,
        prompt,
        mark,
        color,
        search: [id, label, description, appName, app.id, kind]
          .join(" ")
          .toLowerCase(),
      });
    }
  }

  const skills = Array.isArray(detail?.skills) ? detail.skills : [];
  for (const skill of skills) {
    const name = skillDisplayName(skill) || skill.name || skill.id || "";
    if (!name) continue;
    const description = String(skill.description || "Assigned skill")
      .replace(/\s+/g, " ")
      .trim();
    actions.push({
      id: skill.id || name,
      kind: "skill",
      group: "Skills",
      label: name,
      description,
      prompt: `Use your ${name} skill to `,
      mark: memberSlashInitials(name),
      color: "#374151",
      search: [skill.id, name, description, "skill"].join(" ").toLowerCase(),
    });
  }

  for (const item of MEMBER_SLASH_WORKSPACE_ACTIONS) {
    actions.push({
      ...item,
      kind: "workspace",
      group: "Workspace",
      color: "#4b5563",
      search: [item.id, item.label, item.description, "workspace", "files", "shell"]
        .join(" ")
        .toLowerCase(),
    });
  }

  return actions;
}

function getMemberSlashActions() {
  const detail =
    memberDetailCache && memberDetailCache.member?.id === activeMemberId
      ? memberDetailCache
      : null;
  if (
    memberSlashMenuState.actionsSource === detail &&
    memberSlashMenuState.actionsMemberId === activeMemberId
  ) {
    return memberSlashMenuState.allActions;
  }
  const actions = buildMemberSlashActions(detail);
  memberSlashMenuState.allActions = actions;
  memberSlashMenuState.actionsSource = detail;
  memberSlashMenuState.actionsMemberId = activeMemberId;
  return actions;
}

function filterMemberSlashActions(query) {
  const actions = getMemberSlashActions();
  const q = String(query || "").trim().toLowerCase();
  if (!q) return actions.slice();
  const tokens = q.split(/\s+/).filter(Boolean);
  return actions.filter((action) =>
    tokens.every((token) => action.search.includes(token)),
  );
}

function memberSlashOptionHtml(action, index) {
  const active = index === memberSlashMenuState.activeIndex;
  const color = escapeHtml(action.color || "#516f90");
  const mark = action.iconSvg
    ? `<span class="mw-slash-mark" style="--app-color:${color}">${action.iconSvg}</span>`
    : `<span class="mw-slash-mark" style="--app-color:${color}">${escapeHtml(action.mark || "?")}</span>`;
  return `<div
    class="mw-slash-item${active ? " is-active" : ""}"
    id="mw-slash-option-${index}"
    role="option"
    aria-selected="${active ? "true" : "false"}"
    data-slash-index="${index}"
  >
    ${mark}
    <span class="mw-slash-copy">
      <span class="mw-slash-label">${escapeHtml(action.label)}</span>
      <span class="mw-slash-desc">${escapeHtml(action.description)}</span>
    </span>
    <span class="mw-slash-enter" aria-hidden="true">↵</span>
  </div>`;
}

function renderMemberSlashMenu() {
  const listEl = memberSlashMenuState.listEl;
  if (!listEl) return;
  if (!memberSlashMenuState.items.length) {
    listEl.innerHTML = `<div class="mw-slash-empty">No actions match <code>/${escapeHtml(memberSlashMenuState.query)}</code></div>`;
    listEl.scrollTop = 0;
    return;
  }

  let html = "";
  let currentGroup = null;
  memberSlashMenuState.items.forEach((action, index) => {
    if (action.group !== currentGroup) {
      if (currentGroup !== null) html += "</div>";
      html += `<div class="mw-slash-group" role="group" aria-label="${escapeHtml(action.group)}">`;
      html += `<div class="mw-slash-group-label">${escapeHtml(action.group)}</div>`;
      currentGroup = action.group;
    }
    html += memberSlashOptionHtml(action, index);
  });
  if (currentGroup !== null) html += "</div>";
  listEl.innerHTML = html;
  listEl.scrollTop = 0;
}

function setMemberSlashActive(index, scroll = true) {
  const { listEl, items, input } = memberSlashMenuState;
  if (!items.length) {
    memberSlashMenuState.activeIndex = -1;
    input?.removeAttribute("aria-activedescendant");
    return;
  }
  const next = ((index % items.length) + items.length) % items.length;
  memberSlashMenuState.activeIndex = next;
  listEl?.querySelectorAll(".mw-slash-item").forEach((el) => {
    const active = Number(el.dataset.slashIndex) === next;
    el.classList.toggle("is-active", active);
    el.setAttribute("aria-selected", active ? "true" : "false");
  });
  input?.setAttribute("aria-activedescendant", `mw-slash-option-${next}`);
  if (scroll) {
    listEl
      ?.querySelector(`.mw-slash-item[data-slash-index="${next}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }
}

function ensureMemberSlashMenu() {
  if (memberSlashMenuState.menu) return memberSlashMenuState.menu;
  if (!document.body) return null;
  const menu = document.createElement("div");
  menu.className = "mw-slash-menu";
  menu.hidden = true;
  menu.innerHTML = `
    <div class="mw-slash-list" id="mw-slash-listbox" role="listbox" aria-label="Member actions"></div>
    <div class="mw-slash-foot">
      <span class="mw-slash-foot-note">Actions this member can run</span>
      <span class="mw-slash-foot-keys">
        <span class="mw-slash-foot-group"><kbd class="mw-slash-kbd">↑</kbd><kbd class="mw-slash-kbd">↓</kbd></span>
        <span class="mw-slash-foot-group"><kbd class="mw-slash-kbd">↵</kbd> insert</span>
        <span class="mw-slash-foot-group"><kbd class="mw-slash-kbd">esc</kbd> close</span>
      </span>
    </div>`;
  menu.addEventListener("mousedown", (event) => {
    if (event.target instanceof Element && event.target.closest(".mw-slash-item")) {
      event.preventDefault();
    }
  });
  menu.addEventListener("click", (event) => {
    const option =
      event.target instanceof Element ? event.target.closest(".mw-slash-item") : null;
    if (!option) return;
    const idx = Number(option.dataset.slashIndex);
    const action = memberSlashMenuState.items[idx];
    if (action) insertMemberSlashAction(action);
  });
  menu.addEventListener("mouseover", (event) => {
    const option =
      event.target instanceof Element ? event.target.closest(".mw-slash-item") : null;
    if (!option) return;
    const idx = Number(option.dataset.slashIndex);
    if (Number.isInteger(idx) && idx !== memberSlashMenuState.activeIndex) {
      setMemberSlashActive(idx, false);
    }
  });
  document.body.appendChild(menu);
  memberSlashMenuState.menu = menu;
  memberSlashMenuState.listEl = menu.querySelector("#mw-slash-listbox");
  return menu;
}

function positionMemberSlashMenu() {
  const { menu, input } = memberSlashMenuState;
  if (!menu || !input || menu.hidden) return;
  const anchor = input.closest(".mw-composer-card") || input;
  const rect = anchor.getBoundingClientRect();
  const margin = 12;
  const gap = 8;
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;
  const width = Math.max(260, Math.min(rect.width, viewportW - margin * 2));
  const left = Math.min(Math.max(margin, rect.left), Math.max(margin, viewportW - margin - width));
  const spaceAbove = Math.max(0, rect.top - gap - margin);
  const spaceBelow = Math.max(0, viewportH - rect.bottom - gap - margin);
  const placeBelow = spaceBelow >= spaceAbove || spaceAbove < 180;
  const available = placeBelow ? spaceBelow : spaceAbove;
  const maxHeight = Math.min(380, Math.max(150, available));

  menu.style.left = `${Math.round(left)}px`;
  menu.style.width = `${Math.round(width)}px`;
  menu.style.maxHeight = `${Math.round(maxHeight)}px`;
  if (placeBelow) {
    menu.style.top = `${Math.round(rect.bottom + gap)}px`;
    menu.style.bottom = "auto";
  } else {
    menu.style.top = "auto";
    menu.style.bottom = `${Math.round(viewportH - rect.top + gap)}px`;
  }
}

function scheduleMemberSlashPosition() {
  if (!memberSlashMenuState.open || memberSlashMenuState.positionFrame) return;
  memberSlashMenuState.positionFrame = requestAnimationFrame(() => {
    memberSlashMenuState.positionFrame = 0;
    if (!memberSlashMenuState.open) return;
    if (!memberSlashMenuState.input || memberSlashMenuState.input.offsetParent === null) {
      closeMemberSlashMenu();
      return;
    }
    positionMemberSlashMenu();
  });
}

function closeMemberSlashMenu() {
  const state = memberSlashMenuState;
  if (!state || !state.menu) return;
  state.open = false;
  state.menu.hidden = true;
  if (state.input) {
    state.input.setAttribute("aria-expanded", "false");
    state.input.removeAttribute("aria-activedescendant");
  }
  state.input = null;
  state.items = [];
  state.activeIndex = -1;
  state.query = "";
  state.tokenStart = -1;
  state.tokenEnd = -1;
}

function openMemberSlashMenu(input, token) {
  const menu = ensureMemberSlashMenu();
  if (!menu) return;
  if (memberSlashMenuState.input && memberSlashMenuState.input !== input) {
    memberSlashMenuState.input.setAttribute("aria-expanded", "false");
    memberSlashMenuState.input.removeAttribute("aria-activedescendant");
  }
  memberSlashMenuState.input = input;
  memberSlashMenuState.tokenStart = token.start;
  memberSlashMenuState.tokenEnd = token.end;
  memberSlashMenuState.query = token.query;
  const items = filterMemberSlashActions(token.query);
  memberSlashMenuState.items = items;
  memberSlashMenuState.activeIndex = items.length ? 0 : -1;
  memberSlashMenuState.open = true;
  menu.hidden = false;
  input.setAttribute("aria-expanded", "true");
  if (items.length) input.setAttribute("aria-activedescendant", "mw-slash-option-0");
  else input.removeAttribute("aria-activedescendant");
  renderMemberSlashMenu();
  positionMemberSlashMenu();
}

function findMemberSlashToken(input) {
  if (!input) return null;
  const value = typeof input.value === "string" ? input.value : "";
  const caret =
    typeof input.selectionStart === "number" ? input.selectionStart : value.length;
  if (input.selectionStart !== input.selectionEnd) return null;
  const before = value.slice(0, caret);
  const match = before.match(/(^|\s)\/([^\s/]*)$/);
  if (!match) return null;
  return {
    start: caret - match[2].length - 1,
    end: caret,
    query: match[2],
  };
}

function syncMemberSlashMenuForInput(input) {
  if (!input) return;
  const token = findMemberSlashToken(input);
  if (!token) {
    if (memberSlashMenuState.open && memberSlashMenuState.input === input) {
      closeMemberSlashMenu();
    }
    return;
  }
  const alreadyOpen = memberSlashMenuState.open && memberSlashMenuState.input === input;
  if (
    alreadyOpen &&
    memberSlashMenuState.query === token.query &&
    memberSlashMenuState.tokenStart === token.start &&
    memberSlashMenuState.tokenEnd === token.end
  ) {
    return;
  }
  if (alreadyOpen && memberSlashMenuState.query === token.query) {
    memberSlashMenuState.tokenStart = token.start;
    memberSlashMenuState.tokenEnd = token.end;
    positionMemberSlashMenu();
    return;
  }
  openMemberSlashMenu(input, token);
}

function insertMemberSlashAction(action) {
  const state = memberSlashMenuState;
  const input = state.input;
  if (!input || !action) return;
  const value = typeof input.value === "string" ? input.value : "";
  const start = Math.max(0, Math.min(state.tokenStart, value.length));
  const end = Math.max(start, Math.min(state.tokenEnd, value.length));
  const before = value.slice(0, start);
  const after = value.slice(end);
  const insert = action.prompt || `${action.label}: `;
  input.value = `${before}${insert}${after}`;
  const caret = before.length + insert.length;
  closeMemberSlashMenu();
  input.focus();
  try {
    input.setSelectionRange(caret, caret);
  } catch {
    // ignore elements that cannot hold a selection range
  }
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function handleMemberSlashMenuKeydown(event) {
  const state = memberSlashMenuState;
  if (!state.open) return false;
  const input = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!input || input !== state.input) return false;
  const key = event.key;

  if (key === "ArrowDown" || key === "ArrowUp") {
    event.preventDefault();
    event.stopPropagation();
    if (!state.items.length) return true;
    setMemberSlashActive(state.activeIndex + (key === "ArrowDown" ? 1 : -1), true);
    return true;
  }

  if (key === "Enter" || key === "Tab") {
    if (key === "Tab" && event.shiftKey) return false;
    event.preventDefault();
    event.stopPropagation();
    const action = state.items[state.activeIndex];
    if (action) insertMemberSlashAction(action);
    else closeMemberSlashMenu();
    return true;
  }

  if (key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeMemberSlashMenu();
    return true;
  }

  return false;
}

function initMemberSlashMenus() {
  ensureMemberSlashMenu();
  const inputs = [
    document.getElementById("mw-hero-input"),
    document.getElementById("chat-input"),
  ].filter(Boolean);

  for (const input of inputs) {
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-haspopup", "listbox");
    input.setAttribute("aria-expanded", "false");
    input.setAttribute("aria-controls", "mw-slash-listbox");
    input.addEventListener("input", () => syncMemberSlashMenuForInput(input));
    input.addEventListener("click", () => syncMemberSlashMenuForInput(input));
    input.addEventListener("blur", () => {
      setTimeout(() => {
        if (memberSlashMenuState.input === input && document.activeElement !== input) {
          closeMemberSlashMenu();
        }
      }, 0);
    });
  }

  document.addEventListener("mousedown", (event) => {
    if (!memberSlashMenuState.open) return;
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (memberSlashMenuState.menu?.contains(target)) return;
    if (target === memberSlashMenuState.input) return;
    closeMemberSlashMenu();
  });

  window.addEventListener("resize", scheduleMemberSlashPosition);
  window.addEventListener("scroll", scheduleMemberSlashPosition, true);
}

initMemberSlashMenus();

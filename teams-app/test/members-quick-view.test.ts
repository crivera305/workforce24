import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";

const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");

describe("members page quick-view column", () => {
  it("adds a split container and quick-view panel to the members page", () => {
    const page = read("ui/public/index.html");
    assert.equal(page.includes('id="members-split"'), true);
    assert.equal(page.includes('id="members-quick-panel"'), true);
    assert.equal(page.includes('aria-label="Member quick view"'), true);
    const membersViewStart = page.indexOf('id="members-view"');
    const panelStart = page.indexOf('id="members-quick-panel"');
    assert.equal(panelStart > membersViewStart, true);

    const core = read("ui/client/app/01-core.js");
    assert.equal(core.includes('aria-controls="members-quick-panel"'), false);
    assert.equal(core.includes("isMembersQuickViewSelected(e.id)"), false);
    assert.equal(core.includes("Open →"), true);
  });

  it("navigates straight to the member home when a member card is clicked", () => {
    const actions = read("ui/client/app/16-member-actions-and-workspace-files.js");
    const start = actions.indexOf('membersEl.addEventListener("click"');
    assert.equal(start >= 0, true);
    const handler = actions.slice(start, start + 500);
    assert.equal(handler.includes("openMembersQuickView"), false);
    assert.equal(
      handler.includes('navigate(teamHash(`${memberBasePath()}/${encodeURIComponent(memberId)}/chat`))'),
      true,
    );

    const quickView = read("ui/client/app/16b-members-quick-view.js");
    assert.equal(quickView.includes("async function openMembersQuickView(memberId)"), true);
    assert.equal(quickView.includes("split.classList.add(\"has-quick-panel\")"), true);
    assert.equal(quickView.includes("api(`/api/members/${encodeURIComponent(memberId)}`)"), true);
    assert.equal(quickView.includes("function renderMembersQuickView(detail)"), true);
    assert.equal(quickView.includes("function closeMembersQuickView()"), true);

    const dashboard = read("ui/client/app/02-dashboard.js");
    assert.equal(dashboard.includes("closeMembersQuickView()"), true);
  });

  it("shows non-technical quick links, actions, and recent executions", () => {
    const quickView = read("ui/client/app/16b-members-quick-view.js");
    assert.match(quickView, /Chat with \$\{escapeHtml\(name\)\}/);
    assert.equal(quickView.includes('section: "executions"'), true);
    assert.equal(quickView.includes('section: "workflows"'), true);
    assert.equal(quickView.includes('section: "apps"'), true);
    assert.equal(quickView.includes('section: "workspace"'), true);
    assert.equal(quickView.includes('section: "logs"'), true);
    assert.equal(quickView.includes('data-mqv-link="chat"'), true);
    assert.equal(quickView.includes('data-mqv-link="settings"'), true);
    assert.equal(quickView.includes("membersQuickViewSectionHtml"), true);
    assert.equal(quickView.includes('data-mqv-toggle="${escapeHtml(key)}"'), true);
    assert.equal(quickView.includes('key: "quick-links"'), true);
    assert.equal(quickView.includes('title: "Quick links"'), true);
    assert.equal(quickView.includes('title: "Recent executions"'), true);
    assert.equal(quickView.includes("mqv-stats"), false, "quick view should lead with actions, not stat boxes");
    assert.ok(
      quickView.indexOf('key: "apps"') < quickView.indexOf('key: "executions"'),
      "Apps & tools section should appear above Recent executions",
    );
    assert.ok(
      quickView.indexOf('key: "executions"') < quickView.indexOf('key: "workflows"'),
      "Recent executions section should appear above Workflows",
    );
    assert.equal(quickView.includes('data-execution-id="${escapeHtml(ex.id)}"'), true);
    assert.equal(quickView.includes("membersQuickViewLastActivityText"), true);
    assert.equal(quickView.includes("memberCategoryForMember(e)"), true);
  });

  it("lists the member's recent chats in the quick-view column", () => {
    const quickView = read("ui/client/app/16b-members-quick-view.js");
    assert.equal(quickView.includes('key: "recent-chats"'), true);
    assert.equal(quickView.includes('title: "Recent chats"'), true);
    assert.equal(quickView.includes("const recentChats = rawChats"), true);
    assert.equal(quickView.includes("!isExecChat(chat)"), true);
    assert.equal(quickView.includes(".slice(0, 5)"), true);
    assert.equal(quickView.includes('data-mqv-chat="${escapeHtml(chat.id)}"'), true);
    assert.equal(quickView.includes("mqv-chat-row"), true);
    assert.equal(quickView.includes("formatRelativeWhen(chat.updated_at)"), true);
    assert.equal(quickView.includes("No chats yet. Start a conversation with"), true);
    assert.equal(
      quickView.includes("`${memberBasePath()}/${encodeURIComponent(memberId)}/chat/${encodeURIComponent(chatId)}`"),
      true,
    );
    assert.ok(
      quickView.indexOf('key: "quick-links"') < quickView.indexOf('key: "recent-chats"') &&
        quickView.indexOf('key: "recent-chats"') < quickView.indexOf('key: "apps"'),
      "Recent chats should appear after Quick links and before Apps & tools",
    );

    const css = read("ui/client/styles/18-members-quick-view.css");
    assert.match(css, /\.mqv-chat-title\s*\{[^}]*-webkit-line-clamp:\s*2;/s);
    assert.match(css, /\.mqv-chat-row:hover\s*\{/);
  });

  it("presents apps as tabs that reveal a tree of tools with their actions beneath", () => {
    const catalog = read("ui/client/app/00-member-apps-tools-catalog.js");
    assert.equal(catalog.includes("const MEMBER_PROCEDURE_TOOL_MAP = {};"), true);
    assert.equal(catalog.includes('"hubspot.ticket.open": "hubspot.ticket"'), false);
    assert.equal(catalog.includes("function memberAppsToolsProcedureParent(procedureId)"), true);
    assert.equal(catalog.includes("function memberAppsToolsToolIdForProcedure(procedureId)"), true);
    assert.equal(catalog.includes("function memberAppsToolsToolForProcedure(procedureId, toolIds = [])"), true);

    const quickView = read("ui/client/app/16b-members-quick-view.js");
    assert.equal(quickView.includes("function membersQuickViewAppTools(app)"), true);
    assert.equal(quickView.includes("app?.assignment?.permissions?.tools"), true);
    assert.equal(quickView.includes("function membersQuickViewAppActions(app)"), true);
    assert.equal(quickView.includes("app?.assignment?.permissions?.procedures"), true);
    assert.equal(quickView.includes('role="tablist"'), true);
    assert.equal(quickView.includes('role="tab" class="team-settings-tab mqv-app-tab'), true);
    assert.equal(quickView.includes('aria-selected="${active ? "true" : "false"}"'), true);
    assert.equal(quickView.includes('role="tabpanel"'), true);
    assert.equal(quickView.includes('data-mqv-app="${escapeHtml(app.id)}"'), true);
    assert.equal(quickView.includes("mqv-app-tools"), true);
    assert.equal(quickView.includes("function membersQuickViewAppTreeHtml"), true);
    assert.equal(quickView.includes("mqv-app-tree"), true);
    assert.equal(quickView.includes('data-mqv-tree-tool="${escapeHtml(toolId)}"'), true);
    assert.equal(quickView.includes('data-mqv-tree-toggle="${escapeHtml(nodeKey)}"'), true);
    assert.equal(quickView.includes("mqv-tree-children"), true);
    assert.equal(quickView.includes("mqv-action-row"), true);
    assert.equal(quickView.includes('mqv-action-tag">Action</span>'), true);
    assert.equal(quickView.includes("membersQuickViewActionLeafHtml"), true);
    assert.equal(quickView.includes("MEMBER_SLASH_ACTION_OVERRIDES"), true);
    assert.equal(quickView.includes("memberAppsToolsLabelForTool(id)"), true);
    assert.equal(quickView.includes('data-mqv-open-app="${escapeHtml(selectedApp.id)}"'), true);
    assert.equal(quickView.includes("mqv-app-chip"), false, "apps should use standard tabs instead of chips");

    const css = read("ui/client/styles/18-members-quick-view.css");
    assert.match(css, /\.mqv-app-tabs\.team-settings-tabbar\s*\{/);
    assert.match(css, /\.mqv-app-tab\s*\{/);
    assert.match(css, /\.mqv-app-tab-count\s*\{/);
    assert.match(css, /\.mqv-app-tools\s*\{/);
    assert.match(css, /\.mqv-app-tree\s*\{/);
    assert.match(css, /\.mqv-tree-trigger\s*\{/);
    assert.match(css, /\.mqv-tree-children\s*\{/);
    assert.match(css, /\.mqv-tree-node\.is-collapsed\s+\.mqv-tree-chevron\s*\{/);
    assert.match(css, /\.mqv-action-btn\s*\{[^}]*border-left:\s*2px solid var\(--hs-blue\)/s);
    assert.match(css, /\.mqv-action-tag\s*\{/);
    assert.match(css, /\.mqv-tree-node\.is-leaf\s*>\s*\.mqv-tool-row\s*\{[^}]*border-left:\s*3px solid var\(--hs-teal\)/s);
  });

  it("keeps tools collapsed until clicked and prefills chat when an action is clicked", () => {
    const quickView = read("ui/client/app/16b-members-quick-view.js");
    assert.equal(quickView.includes("const membersQuickViewExpandedTools = new Set();"), true);
    assert.equal(quickView.includes("const expanded = membersQuickViewExpandedTools.has(nodeKey);"), true);
    assert.equal(quickView.includes("membersQuickViewExpandedTools.clear()"), true);
    assert.equal(quickView.includes('aria-expanded="${expanded ? "true" : "false"}"'), true);
    assert.equal(quickView.includes("${expanded ? \"\" : \" hidden\"}"), true);
    assert.equal(quickView.includes('data-mqv-action="${escapeHtml(actionId)}"'), true);
    assert.equal(quickView.includes('data-mqv-prompt="${escapeHtml(prompt)}"'), true);
    assert.equal(quickView.includes("function membersQuickViewOpenActionPrompt"), true);
    assert.equal(quickView.includes("membersQuickViewPendingPrompt = { memberId, prompt: text }"), true);
    assert.equal(quickView.includes("function membersQuickViewRunPendingPrompt(memberId)"), true);
    assert.equal(quickView.includes('input.value = text;'), true);
    assert.equal(quickView.includes('/chat`'), true);

    const shell = read("ui/client/app/13-providers-and-team-settings.js");
    assert.equal(shell.includes("membersQuickViewRunPendingPrompt(id)"), true);
  });

  it("makes the quick-view column 50% wide beside the members list and stacks on narrow screens", () => {
    const css = read("ui/client/styles/18-members-quick-view.css");
    assert.match(css, /\.members-split\.has-quick-panel\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)/s);
    assert.match(css, /@media \(max-width:\s*900px\)[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    assert.match(css, /\.member-card\.is-selected\s*\{/);
    assert.match(css, /\.mqv-link\s*\{[^}]*align-items:\s*flex-start/s);
    assert.match(css, /\.mqv-links\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/s);
    assert.match(css, /\.mqv-section\.is-collapsed\s+\.mqv-section-body\s*\{[^}]*display:\s*none/s);
    assert.match(css, /@media \(hover:\s*hover\)\s*\{[\s\S]*?\.mqv-link:hover/);
  });

  it("replaces the members list with a dropdown on mobile", () => {
    const page = read("ui/public/index.html");
    assert.equal(page.includes('id="members-mobile-picker"'), true);
    assert.equal(page.includes('id="members-mobile-select"'), true);

    const quickView = read("ui/client/app/16b-members-quick-view.js");
    assert.equal(quickView.includes("function syncMembersMobilePicker()"), true);
    assert.equal(quickView.includes('document.getElementById("members-mobile-select")'), true);
    assert.equal(quickView.includes("  openMembersQuickView(memberId);"), false);
    assert.equal(
      quickView.includes('navigate(teamHash(`${memberBasePath()}/${encodeURIComponent(memberId)}/chat`))'),
      true,
    );
    assert.equal(quickView.includes("syncMembersMobilePicker();"), true);

    const core = read("ui/client/app/01-core.js");
    assert.equal(core.includes("syncMembersMobilePicker()"), true);

    const css = read("ui/client/styles/18-members-quick-view.css");
    assert.match(css, /@media \(max-width:\s*900px\)[\s\S]*?\.members-mobile-picker\s*\{[^}]*display:\s*block/s);
    assert.match(css, /@media \(max-width:\s*900px\)[\s\S]*?\.members-list\s*\{[^}]*display:\s*none/s);
  });
});

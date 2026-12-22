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
    assert.equal(core.includes('aria-controls="members-quick-panel"'), true);
    assert.equal(core.includes("isMembersQuickViewSelected(e.id)"), true);
    assert.equal(core.includes("Quick view →"), true);
  });

  it("opens the quick-view column when a member card is clicked", () => {
    const actions = read("ui/client/app/16-member-actions-and-workspace-files.js");
    const start = actions.indexOf('membersEl.addEventListener("click"');
    assert.equal(start >= 0, true);
    const handler = actions.slice(start, start + 350);
    assert.equal(handler.includes("openMembersQuickView(btn.dataset.openMember)"), true);
    assert.equal(handler.includes('navigate(teamHash(`${memberBasePath()}'), false);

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
    assert.equal(quickView.includes("<h4>Quick links</h4>"), true);
    assert.equal(quickView.includes("<h4>Recent executions</h4>"), true);
    assert.equal(quickView.includes('data-execution-id="${escapeHtml(ex.id)}"'), true);
    assert.equal(quickView.includes("membersQuickViewLastActivityText"), true);
    assert.equal(quickView.includes("memberCategoryForMember(e)"), true);
  });

  it("makes the quick-view column 50% wide beside the members list and stacks on narrow screens", () => {
    const css = read("ui/client/styles/18-members-quick-view.css");
    assert.match(css, /\.members-split\.has-quick-panel\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)/s);
    assert.match(css, /@media \(max-width:\s*900px\)[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    assert.match(css, /\.member-card\.is-selected\s*\{/);
    assert.match(css, /\.mqv-link\s*\{[^}]*align-items:\s*flex-start/s);
    assert.match(css, /@media \(hover:\s*hover\)\s*\{[\s\S]*?\.mqv-link:hover/);
  });

  it("replaces the members list with a dropdown on mobile", () => {
    const page = read("ui/public/index.html");
    assert.equal(page.includes('id="members-mobile-picker"'), true);
    assert.equal(page.includes('id="members-mobile-select"'), true);

    const quickView = read("ui/client/app/16b-members-quick-view.js");
    assert.equal(quickView.includes("function syncMembersMobilePicker()"), true);
    assert.equal(quickView.includes('document.getElementById("members-mobile-select")'), true);
    assert.equal(quickView.includes("openMembersQuickView(memberId)"), true);
    assert.equal(quickView.includes("syncMembersMobilePicker();"), true);

    const core = read("ui/client/app/01-core.js");
    assert.equal(core.includes("syncMembersMobilePicker()"), true);

    const css = read("ui/client/styles/18-members-quick-view.css");
    assert.match(css, /@media \(max-width:\s*900px\)[\s\S]*?\.members-mobile-picker\s*\{[^}]*display:\s*block/s);
    assert.match(css, /@media \(max-width:\s*900px\)[\s\S]*?\.members-list\s*\{[^}]*display:\s*none/s);
  });
});

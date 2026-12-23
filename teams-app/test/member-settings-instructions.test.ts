import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";

const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");

describe("member settings → instructions", () => {
  it("moves instructions inside the member settings page", () => {
    const page = read("ui/public/index.html");
    assert.equal(page.includes('data-section-page="instructions"'), false);
    assert.equal(page.includes('data-section-link="instructions"'), false);
    assert.equal(page.includes('<option value="instructions">'), false);

    const settingsStart = page.indexOf('data-section-page="settings"');
    const appsStart = page.indexOf('data-section-page="apps"');
    assert.equal(settingsStart >= 0, true);
    const settingsSection = page.slice(settingsStart, appsStart);
    assert.equal(settingsSection.includes('data-member-settings-tab="general"'), true);
    assert.equal(settingsSection.includes('data-member-settings-tab="instructions"'), true);
    assert.equal(settingsSection.includes('data-member-settings-tab="apps"'), true);
    assert.equal(settingsSection.includes('data-member-settings-panel="instructions"'), true);
    assert.equal(settingsSection.includes('data-member-settings-panel="apps"'), true);
    assert.equal(settingsSection.includes('id="detail-skills"'), true);
    assert.equal(settingsSection.includes('id="member-instructions-form"'), true);
    assert.equal(settingsSection.includes('id="detail-instructions"'), true);
    assert.equal(settingsSection.includes('id="instructions-save"'), true);
    assert.equal(settingsSection.includes('data-instr-file="agents_md"'), true);
    assert.equal(settingsSection.includes('data-instr-file="instructions"'), true);

    const appsSection = page.slice(appsStart);
    assert.equal(appsSection.includes('id="detail-skills"'), false);
    assert.equal(appsSection.includes('id="detail-apps-dashboard"'), true);
  });

  it("renders the settings page with the instructions tab active for /instructions routes", () => {
    const chat = read("ui/client/app/09-member-chat-and-logs.js");
    assert.equal(
      chat.includes('const pageSection = activeMemberSection === "instructions" ? "settings" : activeMemberSection;'),
      true,
    );
    assert.equal(
      chat.includes('activeMemberSection === "instructions"'),
      true,
    );
    assert.equal(
      chat.includes('activeMemberSection === "settings"'),
      true,
    );
    assert.equal(chat.includes("activeMemberSettingsTab"), true);
    assert.equal(chat.includes("el.dataset.sectionPage !== pageSection"), true);
    assert.equal(chat.includes("sectionSelect.value = [...sectionSelect.options]"), true);

    const actions = read("ui/client/app/16-member-actions-and-workspace-files.js");
    assert.equal(actions.includes("function syncMemberSettingsTab(tab)"), true);
    assert.equal(actions.includes('document.querySelectorAll("[data-member-settings-tab]")'), true);
    assert.equal(actions.includes('tab === "instructions" ? "instructions" : tab === "apps" ? "settings/apps" : "settings"'), true);
    assert.equal(actions.includes('await showMember(activeMemberId, "instructions");'), true);

    const css = read("ui/client/styles/13-chat-and-responsive.css");
    assert.match(css, /\.member-settings-tabs\s*\{/);
    assert.match(css, /\.member-settings-pane\.hidden\s*\{[^}]*display:\s*none/s);
  });
});

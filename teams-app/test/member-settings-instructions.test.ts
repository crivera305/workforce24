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
    assert.equal(settingsSection.includes('data-member-settings-tab="ai"'), true);
    assert.equal(settingsSection.includes('data-member-settings-tab="memory"'), true);
    assert.equal(settingsSection.includes('data-member-settings-tab="voice"'), true);
    assert.equal(settingsSection.includes('data-member-settings-panel="general"'), true);
    assert.equal(settingsSection.includes('data-member-settings-panel="instructions"'), true);
    assert.equal(settingsSection.includes('data-member-settings-panel="apps"'), true);
    assert.equal(settingsSection.includes('data-member-settings-panel="ai"'), true);
    assert.equal(settingsSection.includes('data-member-settings-panel="memory"'), true);
    assert.equal(settingsSection.includes('data-member-settings-panel="voice"'), true);
    assert.equal(settingsSection.includes('id="settings-memory-enabled"'), true);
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

  it("uses the standard tab bar for General, Instructions, Apps, AI, Memory, and Voice", () => {
    const page = read("ui/public/index.html");
    const settingsStart = page.indexOf('data-section-page="settings"');
    const appsStart = page.indexOf('data-section-page="apps"');
    const settingsSection = page.slice(settingsStart, appsStart);
    const tabbarStart = settingsSection.indexOf('class="team-settings-tabbar" id="member-settings-tabs"');
    const formStart = settingsSection.indexOf('<form id="member-settings-form"');
    assert.equal(tabbarStart >= 0, true);
    assert.equal(formStart > tabbarStart, true);
    const tabbar = settingsSection.slice(tabbarStart, formStart);
    assert.equal(tabbar.includes('class="team-settings-tabbar"'), true);
    for (const tab of ["general", "instructions", "apps", "ai", "memory", "voice"]) {
      assert.equal(tabbar.includes(`class="team-settings-tab`), true);
      assert.match(
        tabbar,
        new RegExp(`class="team-settings-tab[^"]*"[^>]*data-member-settings-tab="${tab}"`),
      );
    }
    assert.equal(tabbar.includes("mw-instr-tab"), false);
    assert.equal(settingsSection.includes('class="member-settings-tabs"'), false);
  });

  it("places general, AI, and voice fields in their matching tabs", () => {
    const page = read("ui/public/index.html");
    const settingsStart = page.indexOf('data-section-page="settings"');
    const appsStart = page.indexOf('data-section-page="apps"');
    const settingsSection = page.slice(settingsStart, appsStart);

    const panelSlice = (name: string) => {
      const marker = `data-member-settings-panel="${name}"`;
      const start = settingsSection.indexOf(marker);
      assert.equal(start >= 0, true, `missing ${name} panel`);
      const panel = settingsSection.slice(start);
      const nextTab = panel.slice(40).search(/data-member-settings-(?:panel|tab)=/);
      const formEnd = panel.indexOf("</form>");
      const cuts = [nextTab >= 0 ? nextTab + 40 : Infinity, formEnd >= 0 ? formEnd : Infinity];
      return panel.slice(0, Math.min(...cuts));
    };

    const general = panelSlice("general");
    assert.equal(general.includes('id="settings-name"'), true);
    assert.equal(general.includes('id="settings-category"'), true);
    assert.equal(general.includes('id="settings-description"'), true);
    assert.equal(general.includes('id="duplicate-member-btn"'), true);
    assert.equal(general.includes('id="member-delete-btn"'), true);
    assert.equal(general.includes('id="settings-provider"'), false);
    assert.equal(general.includes('id="settings-model"'), false);
    assert.equal(general.includes('id="settings-language"'), false);
    assert.equal(general.includes('id="member-voice-settings"'), false);

    const ai = panelSlice("ai");
    assert.equal(ai.includes('id="settings-provider"'), true);
    assert.equal(ai.includes('id="settings-model"'), true);
    assert.equal(ai.includes('id="settings-language"'), true);
    assert.equal(ai.includes('id="settings-provider-hint"'), true);
    assert.equal(ai.includes('id="settings-name"'), false);
    assert.equal(ai.includes('id="member-voice-settings"'), false);

    const memory = panelSlice("memory");
    assert.equal(memory.includes('id="settings-memory-enabled"'), true);
    assert.equal(memory.includes('name="memory_enabled"'), true);
    assert.equal(memory.includes('id="settings-memory-hint"'), true);
    assert.equal(memory.includes('id="settings-provider"'), false);
    assert.equal(memory.includes('id="member-voice-settings"'), false);

    const voice = panelSlice("voice");
    assert.equal(voice.includes('id="member-voice-settings"'), true);
    assert.equal(voice.includes('id="settings-voice-enabled"'), true);
    assert.equal(voice.includes('id="settings-voice-select"'), true);
    assert.equal(voice.includes('id="settings-voice-lang"'), true);
    assert.equal(voice.includes('id="settings-voice-rate"'), true);
    assert.equal(voice.includes('id="settings-voice-pitch"'), true);
    assert.equal(voice.includes('id="settings-voice-volume"'), true);
    assert.equal(voice.includes('id="settings-voice-preview"'), true);
    assert.equal(voice.includes('id="settings-provider"'), false);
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
    assert.equal(actions.includes('const MEMBER_SETTINGS_TABS = ["general", "instructions", "apps", "ai", "memory", "voice"];'), true);
    assert.equal(actions.includes('if (active === "ai") return "settings/ai";'), true);
    assert.equal(actions.includes('if (active === "memory") return "settings/memory";'), true);
    assert.equal(actions.includes('if (active === "voice") return "settings/voice";'), true);
    assert.equal(actions.includes("memory_enabled:"), true);
    assert.equal(actions.includes('if (active === "apps") return "settings/apps";'), true);
    assert.equal(actions.includes("await showMember(activeMemberId, memberSettingsTabPath(activeMemberSettingsTab));"), true);
    assert.equal(actions.includes('navigate(teamHash(`${memberBasePath()}/${activeMemberId}/${memberSettingsTabPath(active)}`));'), true);
    assert.equal(actions.includes('await showMember(activeMemberId, "instructions");'), true);

    const routes = read("ui/client/app/13-providers-and-team-settings.js");
    assert.equal(routes.includes("const settingsTabMatch = rawSection.match(/^settings\\/(ai|memory|voice|apps)$/);"), true);

    const adminRoutes = read("ui/client/app/14-admin.js");
    assert.equal(adminRoutes.includes("settings(?:\\/(?:ai|memory|voice|apps))?"), true);

    const css = read("ui/client/styles/13-chat-and-responsive.css");
    assert.match(css, /\.member-settings-pane\.hidden\s*\{[^}]*display:\s*none/s);
  });
});

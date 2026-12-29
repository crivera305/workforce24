import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";
import { readClientAppSource, readClientAsset } from "../ui/client-source.js";

const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");

describe("member agent details sidebar", () => {
  const page = () => read("ui/public/index.html");
  const css = () => read("ui/client/styles/27-member-agent-panel.css");
  const panelSrc = () => read("ui/client/app/27-member-agent-panel.js");

  it("renders the Agent details sidebar beside the member chat page", () => {
    const html = page();
    const chatStart = html.indexOf('id="member-chat-page"');
    const chatEnd = html.indexOf('data-section-page="workspace"', chatStart);
    const chat = html.slice(chatStart, chatEnd);
    assert.match(chat, /<div class="mw-chat-body">/);
    assert.ok(chat.indexOf('id="mw-prompt-sidebar"') < chat.indexOf('id="mw-agent-panel"'));
    assert.match(chat, /<aside class="mw-agent-panel" id="mw-agent-panel" aria-label="Agent details"><\/aside>/);
    assert.ok(
      chat.indexOf('id="mw-chat-popout-placeholder"') < chat.indexOf('id="mw-agent-panel"'),
      "agent panel should sit beside the chat column, outside the home/thread views",
    );
    // The panel must be a sibling of the chat layout (like Agents' context panel),
    // so it keeps a full-height scrollable column instead of stretching with chat content.
    const layoutStart = chat.indexOf('<div class="mw-chat-layout">');
    const panelIndex = chat.indexOf('id="mw-agent-panel"');
    const between = chat.slice(layoutStart, panelIndex);
    const opens = (between.match(/<div\b/g) || []).length;
    const closes = (between.match(/<\/div>/g) || []).length;
    assert.equal(opens, closes, "agent panel should sit beside the chat layout, not inside the chat body");
  });

  it("styles the panel as a full-height right-hand context sidebar like Agents", () => {
    const styles = css();
    assert.match(styles, /#member-view \.mw-chat-page\.panel\s*\{[^}]*flex-direction: row;/);
    assert.match(styles, /#member-view \.mw-agent-panel\s*\{[^}]*width: 290px;/);
    assert.match(styles, /#member-view \.mw-agent-panel\s*\{[^}]*flex: 0 0 290px;/);
    assert.match(styles, /#member-view \.mw-agent-panel\s*\{[^}]*border-left: 1px solid var\(--ag-line\);/);
    assert.match(styles, /#member-view \.mw-agent-panel\s*\{[^}]*overflow-y: auto;/);
    assert.match(styles, /#member-view \.mw-chat-page\.chat-popped \.mw-agent-panel\s*\{[^}]*display: none !important;/);
    assert.match(styles, /@media \(max-width: 1180px\)[\s\S]*#member-view \.mw-agent-panel\s*\{[^}]*display: none;/);

    const promptStyles = read("ui/client/styles/16-member-prompt-picker.css");
    assert.match(promptStyles, /@media \(max-width: 1680px\)[\s\S]*\.mw-chat-page \.mw-chat-body\s*\{[^}]*order: 1;/);
  });

  it("mirrors the Agents context panel sections", () => {
    const src = panelSrc();
    for (const label of ["Agent", "Apps &amp; permissions", "Skills", "Shared Brain", "Automations"]) {
      assert.ok(src.includes(`>${label}</p>`), `expected context section ${label}`);
    }
    assert.match(src, /data-mw-ctx-goto="settings"[\s\S]*Edit agent/);
    assert.match(src, /data-mw-ctx-goto="apps"[\s\S]*Manage apps/);
    assert.match(src, /data-mw-ctx-goto="memory"[\s\S]*Open Brain/);
    assert.match(src, /data-mw-ctx-goto="scheduler"[\s\S]*Open automations/);
    assert.match(src, /data-mw-ctx-app="\$\{escapeHtml\(app\.id\)\}"/);
    assert.match(src, /data-mw-ctx-app-config="\$\{escapeHtml\(app\.id\)\}"/);
    assert.match(src, /title="Configure \$\{escapeHtml\(label\)\}"/);
    assert.match(src, /openMemberAppSettingsFromHeader\(appId\)/);
    assert.match(src, /Allowed for this agent/);
    assert.match(src, /Connected · not allowed yet/);

    const styles = css();
    assert.match(styles, /#member-view \.mw-ctx-app-config\s*\{[^}]*width: 24px;/);
    assert.match(styles, /#member-view \.mw-ctx-app-config:hover\s*\{/);
  });

  it("includes AI provider and model selectors that persist to the member", () => {
    const src = panelSrc();
    assert.match(src, /AI provider &amp; model/);
    assert.match(src, /data-mw-ctx-provider/);
    assert.match(src, /data-mw-ctx-model/);
    assert.match(src, /mwAgentPanelModelOptionsHtml\(provider, model\)/);
    assert.match(src, /loadModelsForProvider\(provider\)/);
    assert.match(
      src,
      /api\(`\/api\/members\/\$\{encodeURIComponent\(memberId\)\}`, \{[\s\S]*method: "PATCH"/,
    );
    assert.match(src, /await mwAgentPanelSaveAi\(\{ provider \}\)/);
    assert.match(src, /await mwAgentPanelSaveAi\(\{ model \}\)/);
    assert.match(src, /data-mw-ctx-goto="settings\/ai"/);

    const styles = css();
    assert.match(styles, /#member-view \.mw-ctx-field\s*\{/);
    assert.match(styles, /#member-view \.mw-ctx-select\s*\{/);
  });

  it("loads memories and automations for the active member and refreshes with member detail", () => {
    const src = panelSrc();
    assert.match(src, /api\("\/api\/memory\?scope=all"\)/);
    assert.match(src, /api\(`\/api\/members\/\$\{encodeURIComponent\(memberId\)\}\/schedules`\)/);
    assert.match(src, /function mwAgentPanelSyncSchedules\(/);

    const chat = read("ui/client/app/09-member-chat-and-logs.js");
    assert.match(chat, /syncMemberWorkspaceChrome[\s\S]*renderMemberAgentPanel\(\)/);
    assert.match(chat, /loadMemberAgentPanel\(activeMemberId\)/);

    const scheduler = read("ui/client/app/21-execution-detail-and-scheduler.js");
    assert.match(scheduler, /mwAgentPanelSyncSchedules\(memberId, items\)/);
  });

  it("keeps the mode toggle authoritative for the chat home and thread views", () => {
    const styles = readClientAsset("styles.css").text;
    const threadBlock = styles.slice(
      styles.indexOf("#member-view .mw-chat-thread {"),
      styles.indexOf("#member-view .mw-chat-thread-head {"),
    );
    assert.ok(threadBlock.length > 0, "expected the member theme thread block");
    assert.equal(
      /#member-view \.mw-chat-thread\s*\{[^}]*display:\s*flex;/.test(threadBlock),
      false,
      "theme must not force the thread visible while home mode is active",
    );
  });

  it("is bundled into the client app source", () => {
    const js = readClientAppSource();
    assert.ok(js.includes("function renderMemberAgentPanel()"));
    assert.ok(js.includes("function loadMemberAgentPanel("));
  });

  it("initializes sidebar state before boot-time routing can paint a member page", () => {
    const core = read("ui/client/app/01-core.js");
    assert.match(core, /let mwAgentPanelState = \{/);
    assert.doesNotMatch(panelSrc(), /(?:const|let|var)\s+mwAgentPanelState\b/);
  });
});

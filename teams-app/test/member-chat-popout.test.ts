import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";
import { readClientAsset } from "../ui/client-source.js";

const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");

describe("member chat pop-out window", () => {
  it("renders a pop-out trigger, placeholder, and floating chat window shell", () => {
    const html = read("ui/public/index.html");
    assert.match(html, /id="mw-topbar-popout-chat-btn"/);
    assert.match(html, /id="mw-chat-popout-btn"[\s\S]{0,600}<span>Pop out<\/span>/);
    assert.match(html, /class="mw-chat-popout-placeholder hidden" id="mw-chat-popout-placeholder"/);
    assert.match(html, /class="mw-chat-popout" id="mw-chat-popout"[^>]*role="dialog"/);
    assert.match(html, /id="mw-chat-popout-dock-btn"/);
    assert.match(html, /id="mw-chat-popout-close-btn"/);
    assert.match(html, /id="mw-chat-popout-body"/);
  });

  it("moves the existing chat thread into a body-level floating window", () => {
    const js = read("ui/client/app/18a-member-chat-popout.js");
    assert.match(js, /function openMemberChatPopout\(/);
    assert.match(js, /function closeMemberChatPopout\(/);
    assert.match(js, /function dockMemberChatPopout\(/);
    assert.match(js, /els\.body\.appendChild\(els\.thread\)/);
    assert.match(js, /els\.placeholder\.parentNode\.insertBefore\(els\.thread, els\.placeholder\)/);
    assert.match(js, /document\.getElementById\("mw-chat-popout-drag"\)/);
    assert.match(js, /addEventListener\("pointermove"/);
  });

  it("keeps chat context self-contained while browsing other pages", () => {
    const js = read("ui/client/app/18a-member-chat-popout.js");
    assert.match(js, /function currentChatContext\(/);
    assert.match(js, /function chatCurrentMemberId\(/);
    assert.match(js, /function chatCurrentMemberName\(/);
    assert.match(js, /function ensureChatThreadForContext\(/);
    assert.match(js, /memberId: memberChatPopout\.memberId/);

    const submitJs = read("ui/client/app/18-chat-submit-and-workflow-actions.js");
    assert.match(submitJs, /const ctx = currentChatContext\(\);/);
    assert.match(submitJs, /streamMemberChatMessage\(\s*ctx\.memberId,\s*chatId,/);
    assert.match(submitJs, /chatId = await ensureChatThreadForContext\(ctx\)/);

    const chatJs = read("ui/client/app/09-member-chat-and-logs.js");
    assert.match(chatJs, /chatCurrentMemberName\(\)/);
    assert.match(chatJs, /resolveChatWorkspaceImages\(displayBody, activeTeamId, chatCurrentMemberId\(\)\)/);
  });

  it("docks the thread back cleanly when navigating away or closing", () => {
    const providersJs = read("ui/client/app/13-providers-and-team-settings.js");
    assert.match(providersJs, /memberChatPopout\.memberId !== id[\s\S]{0,80}closeMemberChatPopout\(\{ restoreDom: true \}\)/);
    assert.match(providersJs, /syncChatPopoutThread\(id, chatId\)/);

    const navJs = read("ui/client/app/12-navigation-and-member-wizard.js");
    assert.match(navJs, /function showAdmin\(\)\s*\{\s*if \(typeof closeMemberChatPopout[\s\S]{0,80}closeMemberChatPopout/);

    const adminJs = read("ui/client/app/14-admin.js");
    assert.match(adminJs, /async function switchTeam\([\s\S]{0,120}closeMemberChatPopout/);
  });

  it("styles the floating window and scopes moved thread styles outside #member-view", () => {
    const css = readClientAsset("styles.css").text;
    assert.match(css, /\.mw-chat-popout\s*\{[^}]*position: fixed;[^}]*z-index: 900;/);
    assert.match(css, /\.mw-chat-popout\[hidden\]\s*\{[^}]*display: none;/);
    assert.match(css, /\.mw-chat-popout \.mw-chat-thread\s*\{[^}]*display: flex;[^}]*min-height: 0;/);
    assert.match(css, /\.mw-chat-popout \.mw-thread-messages\.chat-messages\s*\{[^}]*overflow-y: auto;/);
    assert.match(css, /\.mw-chat-popout \.mw-composer-textarea\s*\{[^}]*max-height: 140px;/);
    assert.match(css, /\.mw-chat-page\.chat-popped \.mw-chat-home/);
    assert.match(css, /@media \(max-width: 640px\)\s*\{[\s\S]*?\.mw-chat-popout\s*\{/);
  });
});

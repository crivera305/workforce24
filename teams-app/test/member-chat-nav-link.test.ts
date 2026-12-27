import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";

const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");

describe("member sidebar Chat link", () => {
  const page = () => read("ui/public/index.html");
  const actions = () => read("ui/client/app/16-member-actions-and-workspace-files.js");
  const chat = () => read("ui/client/app/09-member-chat-and-logs.js");
  const providers = () => read("ui/client/app/13-providers-and-team-settings.js");
  const admin = () => read("ui/client/app/14-admin.js");

  it("places a Chat navigation link directly above Workspace", () => {
    const html = page();
    const chatLinkIndex = html.indexOf('id="mw-nav-chat"');
    const workspaceIndex = html.indexOf('data-section-link="workspace"');
    assert.ok(chatLinkIndex > 0, "expected #mw-nav-chat in member sidebar");
    assert.ok(workspaceIndex > chatLinkIndex, "Chat link should come before Workspace");
    const linkStart = html.lastIndexOf("<button", chatLinkIndex);
    const linkEnd = html.indexOf("</button>", chatLinkIndex);
    const linkHtml = html.slice(linkStart, linkEnd);
    assert.ok(linkHtml.includes("<span>Chat</span>"), "Chat link should be labeled Chat");
    assert.equal(linkHtml.includes("data-section-link="), false, "Chat link should not use the Home section link");
  });

  it("routes the Chat link to the chat list view instead of auto-opening a thread", () => {
    const src = actions();
    const start = src.indexOf('getElementById("mw-nav-chat")?.addEventListener("click"');
    const end = src.indexOf('getElementById("mw-chat-list-search")?.addEventListener', start);
    assert.ok(start > 0 && end > start, "expected the Chat link click handler");
    const block = src.slice(start, end);
    assert.match(block, /setMemberChatViewMode\("list"\)/);
    assert.match(block, /\/chats`/);
    assert.equal(block.includes("openMemberChatThread"), false);
    assert.equal(block.includes("/chat/${"), false);
  });

  it("renders a choosable chat list with search, scope tabs, and a new chat action", () => {
    const html = page();
    for (const id of [
      "mw-chat-list-view",
      "mw-chat-list-member-name",
      "mw-chat-list-new-btn",
      "mw-chat-list-search",
      "mw-chat-list-main",
    ]) {
      assert.ok(html.includes(`id="${id}"`), `${id} should be in the chat list view`);
    }
    const listStart = html.indexOf('id="mw-chat-list-view"');
    const threadStart = html.indexOf('id="mw-chat-thread"');
    assert.ok(listStart > 0 && threadStart > listStart);
    const listHtml = html.slice(listStart, threadStart);
    assert.match(listHtml, /data-chat-scope="chat"/);
    assert.match(listHtml, /data-chat-scope="executions"/);

    const chatSrc = chat();
    assert.match(chatSrc, /function memberChatRowHtml\(/);
    assert.match(chatSrc, /getElementById\("mw-chat-list-main"\)/);
    assert.match(chatSrc, /memberChatRowsHtml\(visible\)/);
    const submit = read("ui/client/app/18-chat-submit-and-workflow-actions.js");
    assert.match(submit, /getElementById\("mw-chat-list-main"\)\?\.addEventListener\("click", handleMemberChatListClick\)/);
  });

  it("supports a dedicated chat-list route and active nav state", () => {
    assert.match(admin(), /\|\(chats\|workspace\|/);
    assert.match(providers(), /const isChatListRoute = rawSection === "chats";/);
    assert.match(providers(), /else if \(isChatListRoute\) \{[\s\S]{0,80}memberChatViewMode = "list";/);
    const chatSrc = chat();
    assert.match(chatSrc, /memberChatViewMode = mode === "thread" \? "thread" : mode === "list" \? "list" : "home";/);
    assert.match(chatSrc, /const isChatHome = activeMemberSection === "chat" && memberChatViewMode === "home";/);
    assert.match(chatSrc, /chatNavBtn\?\.classList\.toggle\("active", inChat && memberChatViewMode !== "home"\)/);
    const styles = read("ui/client/styles/28-member-home-dashboard.css");
    assert.match(styles, /\.mw-chat-page\[data-chat-mode="list"\] \.mw-chat-list-view\s*\{/);
  });
});

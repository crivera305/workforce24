import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";
import { readClientAsset } from "../ui/client-source.js";

const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");

describe("member chat URLs", () => {
  it("gives each chat thread its own shareable URL", () => {
    const chatJs = read("ui/client/app/09-member-chat-and-logs.js");
    assert.match(chatJs, /function memberChatThreadPath\(/);
    assert.match(chatJs, /function syncMemberChatUrl\(/);

    const openStart = chatJs.indexOf("async function openMemberChatThread(");
    const openEnd = chatJs.indexOf("async function startChatFromHome(");
    assert.ok(openStart > 0 && openEnd > openStart, "openMemberChatThread should exist");
    const openBlock = chatJs.slice(openStart, openEnd);
    assert.match(openBlock, /syncMemberChatUrl\(chatId\);/);
    assert.equal(openBlock.includes("memberBasePath()}/${activeMemberId}/chat"), false);

    const startStart = chatJs.indexOf("async function startChatFromHome(");
    const startEnd = chatJs.indexOf("function chatSpeakerLabel(");
    const startBlock = chatJs.slice(startStart, startEnd);
    assert.match(startBlock, /syncMemberChatUrl\(created\.chat\.id\);/);

    const deleteStart = chatJs.indexOf("async function deleteMemberChat(");
    const deleteEnd = chatJs.indexOf("async function handleMemberChatListClick(");
    const deleteBlock = chatJs.slice(deleteStart, deleteEnd);
    assert.match(deleteBlock, /syncMemberChatUrl\(null, \{ replace: true \}\);/);
  });

  it("routes /members/:memberId/chat/:chatId to the matching thread", () => {
    const adminJs = read("ui/client/app/14-admin.js");
    const memberRouteStart = adminJs.indexOf("const memberMatch = rest.match(");
    const memberRouteEnd = adminJs.indexOf("if (memberMatch)", memberRouteStart);
    assert.ok(memberRouteStart > 0 && memberRouteEnd > memberRouteStart);
    const memberRoute = adminJs.slice(memberRouteStart, memberRouteEnd);
    assert.match(memberRoute, /chat\(\?:\\\/\(\[A-Za-z0-9\]\[A-Za-z0-9_-\]\*\)\)\?/);
    assert.match(adminJs, /const chatId = memberMatch\[2\] \|\| null;/);
    assert.match(adminJs, /await showMember\(memberId, section, chatId, appId\)/);

    const providersJs = read("ui/client/app/13-providers-and-team-settings.js");
    assert.match(providersJs, /async function showMember\(id, section = "chat", chatId = null, appId = ""\)/);
    assert.match(providersJs, /activeChatId = chatId;[\s\S]{0,80}memberChatViewMode = "thread";/);
  });

  it("keeps the chat home URL clean when leaving a thread in the UI", () => {
    const app = readClientAsset("app.js").text;
    assert.match(app, /syncMemberChatUrl\(null\)/);
    assert.match(app, /openMemberChatThread\(chatId\)/);
  });
});

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { createChat, deleteChat, getChat, listChatSummaries } from "../bot/lib/member-chat.js";
import { memberChatsDir, projectRoot, withTeam } from "../bot/lib/paths.js";
import { closeTeamRuntimeDb } from "../bot/lib/runtime-db.js";
import { createMember } from "../bot/lib/team.js";
import { createTeam, deleteTeam } from "../bot/lib/team-settings.js";
import { readClientAsset } from "../ui/client-source.js";

describe("member chat deletion", () => {
  it("deletes a chat file, removes its summary, and rejects unsafe or unknown ids", async () => {
    const teamId = `test-chat-delete-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    createTeam({ id: teamId, name: "Chat Delete Test Team" });
    try {
      await withTeam(teamId, async () => {
        await createMember({
          id: "eng-one",
          name: "Eng One",
          description: "Engineer",
          model: "auto",
          apps: [],
          skills: [],
        });

        const chat = createChat("eng-one");
        const execChat = createChat("eng-one", {
          execution_id: "EX-1",
          workflow_id: "wf-1",
          source: "workflow",
        });
        const chatFile = join(memberChatsDir("eng-one"), `${chat.id}.json`);
        assert.equal(existsSync(chatFile), true);
        assert.equal(listChatSummaries("eng-one").length, 2);

        assert.deepEqual(deleteChat("eng-one", chat.id), { deleted: true, id: chat.id });
        assert.equal(existsSync(chatFile), false);
        assert.throws(() => getChat("eng-one", chat.id), /Unknown chat/);
        assert.deepEqual(
          listChatSummaries("eng-one").map((row) => row.id),
          [execChat.id],
        );

        assert.throws(() => deleteChat("eng-one", "../../etc/passwd"), /Invalid chat id/);
        assert.throws(() => deleteChat("eng-one", "chat-does-not-exist"), /Unknown chat/);
      });
    } finally {
      try {
        closeTeamRuntimeDb(teamId);
        deleteTeam(teamId);
      } catch {
        // Already cleaned up.
      }
    }
  });

  it("exposes the DELETE route and member sidebar delete/collapse UI", () => {
    const routes = readFileSync(join(projectRoot, "ui/routes/members.ts"), "utf8");
    assert.match(routes, /req\.method === "DELETE" && chatMatch/);
    assert.match(routes, /deleteChat\(chatMatch\[1\], chatMatch\[2\]\)/);

    const page = readFileSync(join(projectRoot, "ui/public/index.html"), "utf8");
    const sidebarStart = page.indexOf('id="mw-sidebar"');
    const sidebarEnd = page.indexOf('class="mw-sidebar-backdrop"');
    const sidebar = page.slice(sidebarStart, sidebarEnd);
    assert.match(sidebar, /data-side-group="chats"/);
    assert.match(sidebar, /data-side-group="executions"/);
    assert.match(sidebar, /data-side-group-toggle="chats"/);
    assert.match(sidebar, /data-side-group-toggle="executions"/);
    assert.match(sidebar, /id="chat-list"/);
    assert.match(sidebar, /id="exec-chat-list"/);

    const app = readClientAsset("app.js").text;
    assert.match(app, /data-delete-chat=/);
    assert.match(app, /method: "DELETE"/);
    const memberChatJs = readFileSync(
      join(projectRoot, "ui/client/app/09-member-chat-and-logs.js"),
      "utf8",
    );
    const deleteStart = memberChatJs.indexOf("async function deleteMemberChat(");
    const deleteEnd = memberChatJs.indexOf("async function handleMemberChatListClick(");
    assert.ok(deleteStart > 0 && deleteEnd > deleteStart, "deleteMemberChat helper should exist");
    const deleteBlock = memberChatJs.slice(deleteStart, deleteEnd);
    assert.match(deleteBlock, /openConfirmModal\(\{/);
    assert.equal(deleteBlock.includes("confirm("), false);
    assert.match(app, /function toggleMemberSidebarGroup/);
    assert.match(app, /function syncMemberSidebarGroupCollapse/);
    assert.match(app, /handleMemberChatListClick/);

    const styles = readClientAsset("styles.css").text;
    assert.match(styles, /\.mw-side-group\.is-collapsed \.mw-recent-list\s*\{[^}]*display: none;/);
    assert.match(styles, /\.mw-chat-row\s*\{/);
    assert.match(styles, /\.chat-delete-btn,/);
  });
});

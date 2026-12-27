import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import {
  buildMemoryMemberTools,
  deleteMemory,
  getMemory,
  listMemories,
  memoryPromptContextLines,
  moveMemories,
  retrieveMemoriesForMember,
  retrieveMemoriesForScope,
  saveMemory,
} from "../bot/lib/memory.js";
import { projectRoot, teamPaths, withTeam } from "../bot/lib/paths.js";
import { buildMemberAppTools } from "../bot/lib/member-app-tools.js";
import { buildMemberContext } from "../bot/lib/member-prompt.js";
import { readMember, updateMember } from "../bot/lib/team.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";
import { loginUi, startUiServer, waitForHealthy } from "./ui-server-support.js";

function seedMember(teamId: string, id: string, name: string): void {
  const dir = join(teamPaths(teamId).membersRoot, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "member.yaml"),
    [
      `id: ${id}`,
      `name: ${name}`,
      "description: Memory test member",
      "category: Support",
      "language: en",
      "provider: cursor",
      "model: auto",
      "apps: []",
      "skills: []",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(dir, "permissions.yaml"),
    ["tools: []", "workflows: []", "members: []", "knowledge: []", ""].join("\n"),
    "utf8",
  );
}

describe("memory domain + tiers", () => {
  const TEAM = createMaterializedTempTeam("mem-domain");
  seedMember(TEAM, "alice", "Alice Support");
  seedMember(TEAM, "bob", "Bob Sales");

  after(() => {
    removeTempTeam(TEAM);
  });

  it("saves, updates, lists, searches, and enforces member privacy", () => {
    const teamMemory = saveMemory({
      scope: "team",
      title: "Refund policy decisions",
      content: "Refunds are approved within 30 days when the customer asks nicely.",
      tags: ["policy", "refunds"],
      authorMemberId: "alice",
      teamId: TEAM,
    });
    assert.equal(teamMemory.scope, "team");
    assert.equal(teamMemory.member_id, null);
    assert.deepEqual(teamMemory.tags, ["policy", "refunds"]);
    assert.equal(teamMemory.author_name, "Alice Support");
    assert.ok(teamMemory.id.startsWith("mem-"));

    const aliceMemory = saveMemory({
      scope: "member",
      memberId: "alice",
      title: "Alice VIP escalation",
      content: "Enterprise accounts escalate via eucalyptus-token.",
      tags: "escalation, enterprise",
      authorMemberId: "alice",
      teamId: TEAM,
    });
    assert.equal(aliceMemory.scope, "member");
    assert.equal(aliceMemory.member_id, "alice");
    assert.equal(aliceMemory.member_name, "Alice Support");
    assert.deepEqual(aliceMemory.tags, ["escalation", "enterprise"]);

    const bobMemory = saveMemory({
      scope: "member",
      memberId: "bob",
      title: "Bob commission notes",
      content: "Bob secret commission plan uses zebra-unicorn markers.",
      authorMemberId: "bob",
      teamId: TEAM,
    });
    assert.equal(bobMemory.member_id, "bob");

    // Updating in place keeps the id and creation time.
    const updatedAlice = saveMemory({
      scope: "member",
      memberId: "alice",
      id: aliceMemory.id,
      title: "Alice VIP escalation (updated)",
      content: "Enterprise accounts escalate via eucalyptus-token and a warm handoff.",
      tags: ["escalation"],
      authorMemberId: "alice",
      teamId: TEAM,
    });
    assert.equal(updatedAlice.id, aliceMemory.id);
    assert.equal(updatedAlice.created_at, aliceMemory.created_at);
    assert.equal(updatedAlice.title, "Alice VIP escalation (updated)");
    assert.match(updatedAlice.content, /warm handoff/);

    // Title defaults from the first line when omitted; tags de-dupe and strip '#'.
    const untitled = saveMemory({
      scope: "team",
      content: "## First line title\nBody text here.",
      tags: ["#alpha", "ALPHA", "beta"],
      teamId: TEAM,
    });
    assert.equal(untitled.title, "First line title");
    assert.deepEqual(untitled.tags, ["alpha", "beta"]);

    // Listing counts and scoping.
    const all = listMemories({ scope: "all", teamId: TEAM });
    assert.deepEqual(all.counts, { team: 2, member: 2, total: 4 });
    assert.ok(all.entries.every((entry) => !("content" in entry) && typeof entry.preview === "string"));
    const teamOnly = listMemories({ scope: "team", teamId: TEAM });
    assert.equal(teamOnly.entries.length, 2);
    assert.ok(teamOnly.entries.every((entry) => entry.scope === "team"));
    const aliceOnly = listMemories({ scope: "member", memberId: "alice", teamId: TEAM });
    assert.deepEqual(aliceOnly.entries.map((entry) => entry.id), [aliceMemory.id]);
    const searched = listMemories({ scope: "all", query: "zebra unicorn", teamId: TEAM });
    assert.deepEqual(searched.entries.map((entry) => entry.id), [bobMemory.id]);
    assert.equal(listMemories({ scope: "member", memberId: "alice", query: "zebra", teamId: TEAM }).entries.length, 0);

    // Retrieval privacy: Alice sees team + her own, never Bob's private memory.
    const aliceSecret = retrieveMemoriesForMember("alice", "zebra unicorn", { teamId: TEAM });
    assert.equal(aliceSecret.hits.length, 0);
    const bobSecret = retrieveMemoriesForMember("bob", "zebra unicorn", { teamId: TEAM });
    assert.ok(bobSecret.hits.some((hit) => hit.scope === "member" && hit.member_id === "bob" && hit.id === bobMemory.id));
    assert.ok(bobSecret.hits.every((hit) => hit.member_id === "bob"));
    const aliceRefund = retrieveMemoriesForMember("alice", "refund policy", { teamId: TEAM });
    assert.ok(aliceRefund.hits.some((hit) => hit.scope === "team" && hit.id === teamMemory.id));
    const aliceOwn = retrieveMemoriesForMember("alice", "eucalyptus escalation", { teamId: TEAM });
    assert.ok(aliceOwn.hits.some((hit) => hit.scope === "member" && hit.id === aliceMemory.id));
    assert.equal(retrieveMemoriesForScope({ query: "eucalyptus", scope: "member", memberId: "alice", teamId: TEAM }).hits.length, 1);
    assert.equal(retrieveMemoriesForScope({ query: "eucalyptus", scope: "team", teamId: TEAM }).hits.length, 0);

    // Read one memory, path/id validation.
    const read = getMemory({ scope: "member", memberId: "alice", id: aliceMemory.id, teamId: TEAM });
    assert.match(read.content, /warm handoff/);
    assert.throws(
      () => getMemory({ scope: "member", memberId: "bob", id: aliceMemory.id, teamId: TEAM }),
      /not found/i,
    );
    assert.throws(() => getMemory({ scope: "team", id: "../escape", teamId: TEAM }), /Invalid memory id/);
    assert.throws(
      () => saveMemory({ scope: "team", title: "Empty", content: "   ", teamId: TEAM }),
      /content is required/i,
    );
    assert.throws(
      () => saveMemory({ scope: "member", memberId: "nobody", content: "hello", teamId: TEAM }),
      /Invalid member id|Unknown member/,
    );
  });

  it("moves memories from member to team and back, skipping collisions", () => {
    const aliceMemory = saveMemory({
      scope: "member",
      memberId: "alice",
      title: "Promote me",
      content: "Team-wide context worth sharing from Alice.",
      tags: ["share"],
      authorMemberId: "alice",
      teamId: TEAM,
    });
    const moved = moveMemories({
      items: [{ scope: "member", memberId: "alice", id: aliceMemory.id }],
      target: { scope: "team" },
      teamId: TEAM,
    });
    assert.deepEqual(moved.counts, { moved: 1, skipped: 0 });
    assert.equal(moved.moved[0].from.scope, "member");
    assert.equal(moved.moved[0].to.scope, "team");
    assert.equal(moved.moved[0].memory.scope, "team");
    assert.equal(moved.moved[0].memory.title, "Promote me");
    assert.equal(moved.moved[0].memory.author_name, "Alice Support");
    assert.throws(
      () => getMemory({ scope: "member", memberId: "alice", id: aliceMemory.id, teamId: TEAM }),
      /not found/i,
    );
    const teamCopy = getMemory({ scope: "team", id: aliceMemory.id, teamId: TEAM });
    assert.match(teamCopy.content, /Team-wide context/);

    // Moving the same memory again is skipped as already in destination.
    const again = moveMemories({
      items: [{ scope: "team", id: aliceMemory.id }],
      target: { scope: "team" },
      teamId: TEAM,
    });
    assert.equal(again.moved.length, 0);
    assert.match(again.skipped[0].reason, /Already in the destination/i);

    // Moving a member memory whose id already exists in team memory is skipped.
    saveMemory({
      scope: "member",
      memberId: "bob",
      id: aliceMemory.id,
      title: "Duplicate id",
      content: "Will collide with team id.",
      teamId: TEAM,
    });
    const collision = moveMemories({
      items: [{ scope: "member", memberId: "bob", id: aliceMemory.id }],
      target: { scope: "team" },
      teamId: TEAM,
    });
    assert.equal(collision.moved.length, 0);
    assert.match(collision.skipped[0].reason, /already exists/i);

    // Team -> member works too.
    const back = moveMemories({
      items: [{ scope: "team", id: aliceMemory.id }],
      target: { scope: "member", memberId: "alice" },
      teamId: TEAM,
    });
    assert.equal(back.counts.moved, 1);
    assert.equal(back.moved[0].memory.scope, "member");
    assert.equal(back.moved[0].memory.member_id, "alice");
    assert.throws(
      () => moveMemories({ items: [], target: { scope: "team" }, teamId: TEAM }),
      /Select at least one memory/,
    );

    // Delete cleans up the memory.
    const del = deleteMemory({ scope: "member", memberId: "alice", id: aliceMemory.id, teamId: TEAM });
    assert.equal(del.deleted, true);
    assert.throws(
      () => getMemory({ scope: "member", memberId: "alice", id: aliceMemory.id, teamId: TEAM }),
      /not found/i,
    );
  });

  it("exposes memory read/save tools to members and injects prompt context", () => {
    const teamMemory = saveMemory({
      scope: "team",
      title: "Shared launch date",
      content: "Product launch is on the first Tuesday of next month.",
      teamId: TEAM,
    });
    return withTeam(TEAM, async () => {
      const tools = buildMemoryMemberTools("alice");
      assert.deepEqual(tools.map((tool) => tool.name), [
        "memory_list",
        "memory_search",
        "memory_read",
        "memory_save",
        "memory_delete",
      ]);
      const listTool = tools.find((tool) => tool.name === "memory_list")!;
      const listed = (await listTool.execute({ scope: "all" })) as {
        count: number;
        memories: Array<{ id: string; scope: string; title: string }>;
      };
      assert.ok(listed.memories.some((m) => m.id === teamMemory.id && m.scope === "team"));
      assert.ok(!listed.memories.some((m) => m.title.includes("Bob commission")));

      const saveTool = tools.find((tool) => tool.name === "memory_save")!;
      const saved = (await saveTool.execute({
        title: "Caller prefers email",
        content: "Customer Dana prefers email follow-ups over phone calls.",
        tags: ["preference"],
      })) as { id: string; scope: string; author_name: string };
      assert.equal(saved.scope, "member");
      assert.equal(saved.author_name, "Alice Support");
      assert.ok(saved.id.startsWith("mem-"));

      const searchTool = tools.find((tool) => tool.name === "memory_search")!;
      const found = (await searchTool.execute({ query: "email follow-ups" })) as {
        hits: Array<{ id: string; scope: string }>;
      };
      assert.ok(found.hits.some((hit) => hit.id === saved.id && hit.scope === "member"));

      const readTool = tools.find((tool) => tool.name === "memory_read")!;
      const read = (await readTool.execute({ id: saved.id })) as { id: string; content: string };
      assert.match(read.content, /prefers email/);

      // Saving into Team Memory is supported too.
      const teamSaved = (await saveTool.execute({
        title: "Team escalation contact",
        content: "Escalations go to the shared support inbox.",
        scope: "team",
      })) as { id: string; scope: string };
      assert.equal(teamSaved.scope, "team");

      const deleteTool = tools.find((tool) => tool.name === "memory_delete")!;
      const deleted = (await deleteTool.execute({ id: teamSaved.id, scope: "team" })) as { deleted: boolean };
      assert.equal(deleted.deleted, true);

      // Bob's private memory is not readable by Alice.
      const bobMemory = saveMemory({
        scope: "member",
        memberId: "bob",
        title: "Bob private secret",
        content: "Only Bob should see this.",
        teamId: TEAM,
      });
      await assert.rejects(() => readTool.execute({ id: bobMemory.id }), /not found/i);

      const prompt = memoryPromptContextLines("alice").join("\n");
      assert.match(prompt, /## Memory/);
      assert.match(prompt, /Team Memory/);
      assert.match(prompt, /memory_save/);
      assert.match(prompt, /Shared launch date/);
    });
  });

  it("lets operators disable Memory per member and withholds memory tools and prompt context", async () => {
    seedMember(TEAM, "carol", "Carol Support");
    await withTeam(TEAM, async () => {
      // Default (unset): memory enabled.
      assert.equal(readMember("carol").memory_enabled, undefined);
      const enabledTools = await buildMemberAppTools("carol");
      assert.equal(enabledTools.some((tool) => tool.name === "memory_search"), true);
      const enabledContext = await buildMemberContext("carol");
      assert.match(enabledContext, /- Memory: enabled/);
      assert.match(enabledContext, /memory_save/);

      const disabled = await updateMember("carol", { memory_enabled: false });
      assert.equal(disabled.memory_enabled, false);
      assert.equal(readMember("carol").memory_enabled, false);

      const disabledTools = await buildMemberAppTools("carol");
      assert.equal(disabledTools.some((tool) => tool.name.startsWith("memory_")), false);
      const disabledContext = await buildMemberContext("carol");
      assert.match(disabledContext, /- Memory: disabled/);
      assert.match(disabledContext, /Persistent Memory is disabled/);
      assert.equal(disabledContext.includes("memory_save"), false);
      assert.equal(disabledContext.includes("Team Memory"), false);

      // Re-enabling restores memory tools and context.
      const reenabled = await updateMember("carol", { memory_enabled: true });
      assert.equal(reenabled.memory_enabled, true);
      const reenabledTools = await buildMemberAppTools("carol");
      assert.equal(reenabledTools.some((tool) => tool.name === "memory_search"), true);
      const reenabledContext = await buildMemberContext("carol");
      assert.match(reenabledContext, /- Memory: enabled/);
      assert.match(reenabledContext, /memory_save/);
    });
  });
});

describe("memory API (real UI server)", () => {
  it("saves, lists, reads, moves to team, retrieves with privacy, and deletes", async () => {
    const TEAM = createMaterializedTempTeam("mem-api");
    seedMember(TEAM, "alice", "Alice Support");
    seedMember(TEAM, "bob", "Bob Sales");
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-mem-e2e-"));
    const server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
    });
    const base = `http://127.0.0.1:${server.port}`;
    try {
      await waitForHealthy(server);
      const cookie = await loginUi(server.port);
      const teamBase = `${base}/api/team/${TEAM}`;

      const save = async (payload: Record<string, unknown>) => {
        const res = await fetch(`${teamBase}/memory`, {
          method: "POST",
          headers: { cookie, "content-type": "application/json", origin: base },
          body: JSON.stringify(payload),
        });
        return { status: res.status, json: (await res.json()) as Record<string, unknown> };
      };

      const teamSave = await save({
        scope: "team",
        title: "Team refund guidance",
        content: "Team memory: refunds are available within 30 days.",
        tags: ["policy"],
        author_member_id: "alice",
      });
      assert.equal(teamSave.status, 201);
      const teamId = (teamSave.json.memory as { id: string }).id;
      assert.ok(teamId);

      const aliceSave = await save({
        scope: "member",
        member_id: "alice",
        title: "Alice note",
        content: "Alice remembers eucalyptus-token and prefers concise replies.",
        tags: ["preference"],
        author_member_id: "alice",
      });
      assert.equal(aliceSave.status, 201);
      const aliceId = (aliceSave.json.memory as { id: string }).id;

      const bobPrivate = await save({
        scope: "member",
        member_id: "bob",
        title: "Bob zebra notes",
        content: "Bob private zebra-unicorn commission notes.",
        author_member_id: "bob",
      });
      assert.equal(bobPrivate.status, 201);
      const bobPrivateId = (bobPrivate.json.memory as { id: string }).id;

      const bobToPromote = await save({
        scope: "member",
        member_id: "bob",
        title: "Promote to team",
        content: "Shared playbook from Bob for everyone.",
        author_member_id: "bob",
      });
      assert.equal(bobToPromote.status, 201);
      const promoteId = (bobToPromote.json.memory as { id: string }).id;

      const badScope = await save({ scope: "member", content: "missing member id" });
      assert.equal(badScope.status, 400);
      const emptyContent = await save({ scope: "team", content: "   " });
      assert.equal(emptyContent.status, 400);

      // Listing across tiers.
      const allRes = await fetch(`${teamBase}/memory?scope=all`, { headers: { cookie } });
      assert.equal(allRes.status, 200);
      const all = (await allRes.json()) as {
        counts: { team: number; member: number; total: number };
        entries: Array<{ id: string; scope: string; member_id: string | null }>;
      };
      assert.deepEqual(all.counts, { team: 1, member: 3, total: 4 });
      assert.ok(all.entries.some((entry) => entry.id === teamId && entry.scope === "team"));
      assert.ok(all.entries.some((entry) => entry.id === aliceId && entry.member_id === "alice"));
      assert.ok(all.entries.every((entry) => !("content" in entry)));

      const memberListRes = await fetch(`${teamBase}/memory?scope=member&member_id=alice`, {
        headers: { cookie },
      });
      assert.equal(memberListRes.status, 200);
      const memberList = (await memberListRes.json()) as { entries: Array<{ id: string }> };
      assert.deepEqual(memberList.entries.map((entry) => entry.id), [aliceId]);

      // Read one entry.
      const entryRes = await fetch(
        `${teamBase}/memory/entry?scope=member&member_id=alice&id=${encodeURIComponent(aliceId)}`,
        { headers: { cookie } },
      );
      assert.equal(entryRes.status, 200);
      const entryJson = (await entryRes.json()) as { memory: { content: string; title: string } };
      assert.match(entryJson.memory.content, /eucalyptus-token/);
      assert.equal(entryJson.memory.title, "Alice note");

      // Move Bob's memory to Team Memory.
      const moveRes = await fetch(`${teamBase}/memory/move`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json", origin: base },
        body: JSON.stringify({
          items: [{ scope: "member", member_id: "bob", id: promoteId }],
          target: { scope: "team" },
        }),
      });
      assert.equal(moveRes.status, 200);
      const moveJson = (await moveRes.json()) as {
        moved: Array<{ from: { scope: string; id: string }; to: { scope: string }; memory: { title: string } }>;
        skipped: unknown[];
      };
      assert.equal(moveJson.moved.length, 1);
      assert.equal(moveJson.moved[0].from.id, promoteId);
      assert.equal(moveJson.moved[0].to.scope, "team");
      assert.equal(moveJson.moved[0].memory.title, "Promote to team");
      assert.equal(moveJson.skipped.length, 0);

      const afterMoveRes = await fetch(`${teamBase}/memory?scope=all`, { headers: { cookie } });
      const afterMove = (await afterMoveRes.json()) as { counts: { team: number; member: number; total: number } };
      assert.deepEqual(afterMove.counts, { team: 2, member: 2, total: 4 });

      // Retrieval respects privacy, and moved memory is now visible to Alice.
      const retrieve = async (query: string, scope: string, memberId?: string) => {
        const res = await fetch(`${teamBase}/memory/retrieve`, {
          method: "POST",
          headers: { cookie, "content-type": "application/json", origin: base },
          body: JSON.stringify({ query, scope, member_id: memberId, limit: 10 }),
        });
        assert.equal(res.status, 200);
        return (await res.json()) as { hits: Array<{ id: string; scope: string; member_id: string | null }> };
      };
      const aliceBobPrivate = await retrieve("zebra unicorn", "all", "alice");
      assert.equal(aliceBobPrivate.hits.length, 0);
      const bobOwn = await retrieve("zebra unicorn", "all", "bob");
      assert.ok(bobOwn.hits.some((hit) => hit.id === bobPrivateId && hit.member_id === "bob"));
      const alicePromoted = await retrieve("shared playbook", "all", "alice");
      assert.ok(alicePromoted.hits.some((hit) => hit.id === promoteId && hit.scope === "team"));

      // Portal reads and searches are tracked in usage analytics.
      const usageRes = await fetch(`${teamBase}/memory/usage`, { headers: { cookie } });
      assert.equal(usageRes.status, 200);
      const usage = (await usageRes.json()) as {
        totals: {
          agent_searches: number;
          operator_searches: number;
          operator_references: number;
        };
        items: Array<{
          scope: string;
          id: string | null;
          operator_impressions: number;
          operator_references: number;
        }>;
        recent_searches: Array<{ query: string; source: string }>;
      };
      assert.ok(usage.totals.operator_searches >= 3);
      assert.ok(usage.totals.operator_references >= 1);
      assert.equal(usage.totals.agent_searches, 0);
      const aliceUsage = usage.items.find(
        (item) => item.scope === "member" && item.id === aliceId,
      );
      assert.ok(aliceUsage);
      assert.ok(aliceUsage.operator_references >= 1);
      assert.ok(usage.recent_searches.some((search) => search.query === "shared playbook"));

      // Member settings API exposes the per-member Memory toggle.
      const disableRes = await fetch(`${teamBase}/members/alice`, {
        method: "PATCH",
        headers: { cookie, "content-type": "application/json", origin: base },
        body: JSON.stringify({ memory_enabled: false }),
      });
      assert.equal(disableRes.status, 200);
      const disableJson = (await disableRes.json()) as { member: { memory_enabled?: boolean } };
      assert.equal(disableJson.member.memory_enabled, false);
      const aliceDetail = await fetch(`${teamBase}/members/alice?executions=0`, {
        headers: { cookie },
      });
      assert.equal(aliceDetail.status, 200);
      const aliceDetailJson = (await aliceDetail.json()) as {
        member: { memory_enabled?: boolean };
      };
      assert.equal(aliceDetailJson.member.memory_enabled, false);

      const enableRes = await fetch(`${teamBase}/members/alice`, {
        method: "PATCH",
        headers: { cookie, "content-type": "application/json", origin: base },
        body: JSON.stringify({ memory_enabled: true }),
      });
      assert.equal(enableRes.status, 200);
      const enableJson = (await enableRes.json()) as { member: { memory_enabled?: boolean } };
      assert.equal(enableJson.member.memory_enabled, true);

      // Delete one memory, then confirm it is gone.
      const deleteRes = await fetch(
        `${teamBase}/memory/entry?scope=member&member_id=bob&id=${encodeURIComponent(bobPrivateId)}`,
        { method: "DELETE", headers: { cookie, origin: base } },
      );
      assert.equal(deleteRes.status, 200);
      const missingRes = await fetch(
        `${teamBase}/memory/entry?scope=member&member_id=bob&id=${encodeURIComponent(bobPrivateId)}`,
        { headers: { cookie } },
      );
      assert.equal(missingRes.status, 404);
    } finally {
      await server.stop();
      removeTempTeam(TEAM);
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });

  it("wires the Memory workspace and member Memory section with move-to-Team support", () => {
    const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");
    const page = read("ui/public/index.html");
    assert.equal(page.includes('id="hs-nav-memory"'), true);
    assert.equal(page.includes('id="memory-view"'), true);
    assert.equal(page.includes('id="mem-list"'), true);
    assert.equal(page.includes('id="mem-move-team-btn"'), true);
    assert.equal(page.includes('data-section-link="memory"'), true);
    assert.equal(page.includes('<option value="memory">'), true);
    assert.equal(page.includes('data-section-page="memory"'), true);
    assert.equal(page.includes('id="member-memory-page"'), true);
    assert.equal(page.includes('id="mmem-list"'), true);
    assert.equal(page.includes('id="mmem-move-team-btn"'), true);

    const chat = read("ui/client/app/09-member-chat-and-logs.js");
    assert.equal(chat.includes('"memory"'), true);
    assert.equal(chat.includes("loadMemberMemory(activeMemberId)"), true);
    assert.equal(chat.includes("mmemSyncMemberForActiveMember"), true);

    const admin = read("ui/client/app/14-admin.js");
    assert.equal(admin.includes("showMemoryPage()"), true);
    assert.equal(admin.includes("(chats|workspace|knowledge|settings(?:\\/(?:ai|memory|voice|apps))?|"), true);

    const nav = read("ui/client/app/12-navigation-and-member-wizard.js");
    assert.equal(nav.includes('document.getElementById("memory-view")?.classList.add("hidden")'), true);

    const pageMemory = read("ui/client/app/19f-memory.js");
    assert.equal(pageMemory.includes("showMemoryPage"), true);
    assert.equal(pageMemory.includes('api("/api/memory/move"'), true);
    assert.equal(pageMemory.includes('target: { scope: "team" }'), true);

    const memberMemory = read("ui/client/app/19g-member-memory.js");
    assert.equal(memberMemory.includes("loadMemberMemory"), true);
    assert.equal(memberMemory.includes('api("/api/memory/move"'), true);
    assert.equal(memberMemory.includes('target: { scope: "team" }'), true);

    const server = read("ui/server.ts");
    assert.equal(server.includes("handleMemoryRoutes"), true);

    assert.equal(page.includes('data-member-settings-tab="memory"'), true);
    assert.equal(page.includes('id="settings-memory-enabled"'), true);

    const tools = read("bot/lib/member-app-tools.ts");
    assert.equal(tools.includes("buildMemoryMemberTools"), true);
    assert.equal(tools.includes("isMemberMemoryEnabled"), true);
    const prompt = read("bot/lib/member-prompt.ts");
    assert.equal(prompt.includes("memoryPromptContextLines"), true);
    assert.equal(prompt.includes("isMemberMemoryEnabled"), true);

    const css = read("ui/client/styles/22-memory.css");
    assert.match(css, /\.mem-row\s*\{/);
    assert.match(css, /\.mem-title-btn\s*\{/);
    assert.match(css, /\.mem-member-row\s*\{/);
  });
});

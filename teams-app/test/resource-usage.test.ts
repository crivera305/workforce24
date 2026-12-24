import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { buildKnowledgeMemberTools, saveKnowledgeDocument, moveKnowledgeDocuments } from "../bot/lib/knowledge-base.js";
import { buildMemoryMemberTools, saveMemory, moveMemories } from "../bot/lib/memory.js";
import {
  getResourceUsageSummary,
  recordUsageReference,
  recordUsageSearch,
} from "../bot/lib/resource-usage.js";
import { teamPaths, withTeam } from "../bot/lib/paths.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

function seedMember(teamId: string, id: string, name: string): void {
  const dir = join(teamPaths(teamId).membersRoot, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "member.yaml"),
    [
      `id: ${id}`,
      `name: ${name}`,
      "description: Usage test member",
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

describe("resource usage analytics", () => {
  const TEAM = createMaterializedTempTeam("usage-domain");
  seedMember(TEAM, "alice", "Alice Support");
  seedMember(TEAM, "bob", "Bob Sales");

  after(() => {
    removeTempTeam(TEAM);
  });

  it("tracks knowledge base searches, search hits, references, operator activity, and moves", async () => {
    saveKnowledgeDocument({
      scope: "team",
      directory: "policies",
      fileName: "refund.txt",
      content: "Refund policy window is 30 days koala.",
      teamId: TEAM,
    });
    saveKnowledgeDocument({
      scope: "team",
      fileName: "handbook.txt",
      content: "Onboarding checklist steps.",
      teamId: TEAM,
    });
    saveKnowledgeDocument({
      scope: "member",
      memberId: "bob",
      fileName: "bob-secret.txt",
      content: "Zebra unicorn commission plan.",
      teamId: TEAM,
    });

    await withTeam(TEAM, async () => {
      const aliceTools = buildKnowledgeMemberTools("alice");
      const aliceSearch = aliceTools.find((tool) => tool.name === "knowledge_base_search")!;
      const aliceRead = aliceTools.find((tool) => tool.name === "knowledge_base_read")!;
      await aliceSearch.execute({ query: "refund" });
      await aliceSearch.execute({ query: "nonexistent-xyz" });
      await aliceSearch.execute({ query: "zebra" });
      await aliceRead.execute({ path: "policies/refund.txt" });

      const bobTools = buildKnowledgeMemberTools("bob");
      const bobSearch = bobTools.find((tool) => tool.name === "knowledge_base_search")!;
      const bobRead = bobTools.find((tool) => tool.name === "knowledge_base_read")!;
      await bobSearch.execute({ query: "refund" });
      await bobSearch.execute({ query: "zebra" });
      await bobRead.execute({ path: "policies/refund.txt" });
      await bobRead.execute({ path: "bob-secret.txt" });
    });

    // Operator retrieval tests and previews are tracked separately from agent usage.
    recordUsageSearch({
      teamId: TEAM,
      resourceType: "knowledge",
      source: "operator",
      actorMemberId: "alice", // ignored for operator activity
      query: "refund operator test",
      searchScope: "all",
      hits: [{ scope: "team", path: "policies/refund.txt", name: "refund.txt", score: 7 }],
    });
    recordUsageReference({
      teamId: TEAM,
      resourceType: "knowledge",
      source: "operator",
      actorMemberId: "alice", // ignored for operator activity
      target: { scope: "team", path: "policies/refund.txt", name: "refund.txt" },
    });

    const summary = getResourceUsageSummary({
      teamId: TEAM,
      resourceType: "knowledge",
      recentLimit: 10,
    });
    assert.equal(summary.resource_type, "knowledge");
    assert.equal(summary.totals.agent_searches, 5);
    assert.equal(summary.totals.zero_result_searches, 2);
    assert.equal(summary.totals.agent_references, 3);
    assert.equal(summary.totals.operator_searches, 1);
    assert.equal(summary.totals.operator_references, 1);
    assert.equal(summary.totals.unique_members, 2);
    assert.ok(summary.totals.last_search_at);
    assert.ok(summary.totals.last_reference_at);

    const refund = summary.items.find(
      (item) => item.scope === "team" && item.path === "policies/refund.txt",
    );
    assert.ok(refund);
    assert.equal(refund.name, "refund.txt");
    assert.equal(refund.impressions, 2);
    assert.equal(refund.references, 2);
    assert.equal(refund.operator_impressions, 1);
    assert.equal(refund.operator_references, 1);
    assert.equal(refund.unique_members, 2);
    assert.deepEqual(refund.unique_member_ids, ["alice", "bob"]);
    assert.equal(refund.usefulness, 2 * 5 + 2);
    assert.ok(refund.last_searched_at);
    assert.ok(refund.last_referenced_at);

    const bobSecret = summary.items.find(
      (item) =>
        item.scope === "member" &&
        item.member_id === "bob" &&
        item.path === "bob-secret.txt",
    );
    assert.ok(bobSecret);
    assert.equal(bobSecret.member_name, "Bob Sales");
    assert.equal(bobSecret.impressions, 1);
    assert.equal(bobSecret.references, 1);
    assert.equal(bobSecret.unique_members, 1);
    assert.equal(bobSecret.usefulness, 6);

    // Ranked by usefulness: explicit references + impressions.
    assert.equal(summary.items[0].path, "policies/refund.txt");

    const operatorSearch = summary.recent_searches.find(
      (search) => search.query === "refund operator test",
    );
    assert.ok(operatorSearch);
    assert.equal(operatorSearch.source, "operator");
    assert.equal(operatorSearch.actor_member_id, null);
    assert.equal(operatorSearch.result_count, 1);
    assert.equal(operatorSearch.top_hits[0].path, "policies/refund.txt");

    const agentSearch = summary.recent_searches.find(
      (search) =>
        search.query === "refund" &&
        search.source === "agent" &&
        search.actor_member_id === "alice",
    );
    assert.ok(agentSearch);
    assert.equal(agentSearch.actor_member_id, "alice");
    assert.equal(agentSearch.actor_name, "Alice Support");
    assert.ok(agentSearch.top_hits.some((hit) => hit.path === "policies/refund.txt"));

    const operatorRef = summary.recent_references.find((ref) => ref.source === "operator");
    assert.ok(operatorRef);
    assert.equal(operatorRef.actor_member_id, null);
    assert.equal(operatorRef.path, "policies/refund.txt");

    // Moving a document preserves its usage history under the new tier/member.
    const moved = moveKnowledgeDocuments({
      items: [{ scope: "team", path: "policies/refund.txt" }],
      target: { scope: "member", memberId: "alice" },
      teamId: TEAM,
    });
    assert.equal(moved.counts.moved, 1);
    const afterMove = getResourceUsageSummary({ teamId: TEAM, resourceType: "knowledge" });
    assert.equal(
      afterMove.items.some((item) => item.scope === "team" && item.path === "policies/refund.txt"),
      false,
    );
    const movedItem = afterMove.items.find(
      (item) =>
        item.scope === "member" &&
        item.member_id === "alice" &&
        item.path === "policies/refund.txt",
    );
    assert.ok(movedItem);
    assert.equal(movedItem.impressions, 2);
    assert.equal(movedItem.references, 2);
    assert.equal(movedItem.operator_impressions, 1);
    assert.equal(movedItem.operator_references, 1);
    assert.equal(movedItem.name, "refund.txt");
  });

  it("tracks memory searches, hits, references, and moves", async () => {
    const teamMemory = saveMemory({
      scope: "team",
      title: "Team refund guidance",
      content: "Refunds are available within 30 days for every member.",
      tags: ["policy"],
      teamId: TEAM,
    });
    const aliceMemory = saveMemory({
      scope: "member",
      memberId: "alice",
      title: "Alice escalation notes",
      content: "Eucalyptus token escalation steps for enterprise accounts.",
      tags: ["escalation"],
      teamId: TEAM,
    });
    const bobMemory = saveMemory({
      scope: "member",
      memberId: "bob",
      title: "Bob secret notes",
      content: "Bob private zebra unicorn commission notes.",
      tags: ["secret"],
      teamId: TEAM,
    });

    await withTeam(TEAM, async () => {
      const aliceTools = buildMemoryMemberTools("alice");
      const aliceSearch = aliceTools.find((tool) => tool.name === "memory_search")!;
      const aliceRead = aliceTools.find((tool) => tool.name === "memory_read")!;
      await aliceSearch.execute({ query: "refund" });
      await aliceSearch.execute({ query: "eucalyptus" });
      await aliceRead.execute({ id: teamMemory.id });
      await aliceRead.execute({ id: aliceMemory.id });

      const bobTools = buildMemoryMemberTools("bob");
      const bobSearch = bobTools.find((tool) => tool.name === "memory_search")!;
      const bobRead = bobTools.find((tool) => tool.name === "memory_read")!;
      await bobSearch.execute({ query: "zebra" });
      await bobSearch.execute({ query: "missing-koala-xyz" });
      await bobRead.execute({ id: bobMemory.id });
    });

    recordUsageSearch({
      teamId: TEAM,
      resourceType: "memory",
      source: "operator",
      query: "refund memory test",
      searchScope: "team",
      hits: [{ scope: "team", id: teamMemory.id, name: teamMemory.title, score: 9 }],
    });
    recordUsageReference({
      teamId: TEAM,
      resourceType: "memory",
      source: "operator",
      target: { scope: "team", id: teamMemory.id, name: teamMemory.title },
    });

    const summary = getResourceUsageSummary({
      teamId: TEAM,
      resourceType: "memory",
      recentLimit: 10,
    });
    assert.equal(summary.resource_type, "memory");
    assert.equal(summary.totals.agent_searches, 4);
    assert.equal(summary.totals.zero_result_searches, 1);
    assert.equal(summary.totals.agent_references, 3);
    assert.equal(summary.totals.operator_searches, 1);
    assert.equal(summary.totals.operator_references, 1);
    assert.equal(summary.totals.unique_members, 2);

    const teamItem = summary.items.find(
      (item) => item.scope === "team" && item.id === teamMemory.id,
    );
    assert.ok(teamItem);
    assert.equal(teamItem.name, "Team refund guidance");
    assert.equal(teamItem.impressions, 1);
    assert.equal(teamItem.references, 1);
    assert.equal(teamItem.operator_impressions, 1);
    assert.equal(teamItem.operator_references, 1);
    assert.equal(teamItem.unique_members, 1);
    assert.deepEqual(teamItem.unique_member_ids, ["alice"]);
    assert.equal(teamItem.usefulness, 6);

    const aliceItem = summary.items.find(
      (item) => item.scope === "member" && item.id === aliceMemory.id,
    );
    assert.ok(aliceItem);
    assert.equal(aliceItem.member_name, "Alice Support");
    assert.equal(aliceItem.impressions, 1);
    assert.equal(aliceItem.references, 1);

    const operatorSearch = summary.recent_searches.find(
      (search) => search.query === "refund memory test",
    );
    assert.ok(operatorSearch);
    assert.equal(operatorSearch.source, "operator");
    assert.equal(operatorSearch.actor_member_id, null);
    assert.equal(operatorSearch.top_hits[0].id, teamMemory.id);

    const bobSearch = summary.recent_searches.find(
      (search) => search.query === "zebra" && search.source === "agent",
    );
    assert.ok(bobSearch);
    assert.equal(bobSearch.actor_name, "Bob Sales");
    assert.equal(bobSearch.top_hits[0].id, bobMemory.id);

    // Moving a memory preserves usage history under the destination scope.
    const moved = moveMemories({
      items: [{ scope: "member", memberId: "alice", id: aliceMemory.id }],
      target: { scope: "team" },
      teamId: TEAM,
    });
    assert.equal(moved.counts.moved, 1);
    const afterMove = getResourceUsageSummary({ teamId: TEAM, resourceType: "memory" });
    assert.equal(
      afterMove.items.some((item) => item.scope === "member" && item.id === aliceMemory.id),
      false,
    );
    const movedItem = afterMove.items.find(
      (item) => item.scope === "team" && item.id === aliceMemory.id,
    );
    assert.ok(movedItem);
    assert.equal(movedItem.name, "Alice escalation notes");
    assert.equal(movedItem.impressions, 1);
    assert.equal(movedItem.references, 1);
    assert.equal(movedItem.unique_members, 1);
  });
});

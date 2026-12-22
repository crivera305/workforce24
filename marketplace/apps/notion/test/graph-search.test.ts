import assert from "node:assert/strict";
import { describe, it } from "node:test";
// @ts-expect-error - browser-side ES module without TypeScript declarations.
import { graphKindLabel, graphNodeMatchesQuery, searchGraphNodes } from "../ui/graph-search.js";

const nodes = [
  {
    id: "entry:team:mem_1",
    kind: "team_entry",
    label: "Team convention: brief answers",
    detail: "Keep answers concise for the whole team.",
    tags: ["Conventions", "Style"],
    scope: "team",
    member_id: null,
    entry_kind: "convention",
  },
  {
    id: "entry:member:agent:mem_2",
    kind: "member_entry",
    label: "Tacos preference",
    detail: "I like al pastor tacos.",
    tags: ["tacos"],
    scope: "member",
    member_id: "agent",
    entry_kind: "preference",
  },
  {
    id: "entry:team:mem_3",
    kind: "team_entry",
    label: "Weekly deploy freeze",
    detail: "No deploys after 2pm on Fridays.",
    tags: ["deployments"],
    scope: "team",
    member_id: null,
    entry_kind: "decision",
    superseded: true,
  },
  {
    id: "tag:tacos",
    kind: "tag",
    label: "#tacos",
    detail: "Shared tag “tacos” connecting memory entries.",
    tags: ["tacos"],
    scope: "workspace",
    member_id: null,
  },
  {
    id: "memory:team",
    kind: "team_memory",
    label: "Team Memory",
    detail: "Shared team memory. Every member reviews these entries.",
    tags: [],
    scope: "team",
    member_id: null,
  },
  {
    id: "memory:member:agent",
    kind: "member_memory",
    label: "Agent Memory — Agent",
    detail: "Private memory page for Agent (agent).",
    tags: [],
    scope: "member",
    member_id: "agent",
  },
  {
    id: "page:abc",
    kind: "knowledge_page",
    label: "Onboarding checklist",
    detail: "Knowledge database page.",
    tags: [],
    scope: "workspace",
    member_id: null,
  },
];

describe("Knowledge graph search", () => {
  it("returns no matches for an empty or whitespace query", () => {
    assert.deepEqual(searchGraphNodes(nodes, ""), []);
    assert.deepEqual(searchGraphNodes(nodes, "   "), []);
  });

  it("matches labels, details, tags, member ids, and kind labels", () => {
    assert.deepEqual(
      searchGraphNodes(nodes, "tacos").map((node: { id: string }) => node.id),
      ["entry:member:agent:mem_2", "tag:tacos"],
    );
    assert.deepEqual(
      searchGraphNodes(nodes, "concise").map((node: { id: string }) => node.id),
      ["entry:team:mem_1"],
    );
    assert.deepEqual(
      searchGraphNodes(nodes, "conventions").map((node: { id: string }) => node.id),
      ["entry:team:mem_1"],
    );
    assert.deepEqual(
      searchGraphNodes(nodes, "#tacos").map((node: { id: string }) => node.id),
      ["tag:tacos", "entry:member:agent:mem_2"],
    );
    assert.deepEqual(
      searchGraphNodes(nodes, "onboarding").map((node: { id: string }) => node.id),
      ["page:abc"],
    );
    assert.deepEqual(
      searchGraphNodes(nodes, "member agent").map((node: { id: string }) => node.id),
      ["memory:member:agent", "entry:member:agent:mem_2"],
    );
    assert.deepEqual(
      searchGraphNodes(nodes, "team memory").map((node: { id: string }) => node.id),
      ["memory:team"],
    );
    assert.deepEqual(
      searchGraphNodes(nodes, "knowledge page").map((node: { id: string }) => node.id),
      ["page:abc"],
    );
  });

  it("requires every token to match (AND search)", () => {
    assert.deepEqual(searchGraphNodes(nodes, "tacos agent"), [nodes[1]]);
    assert.deepEqual(searchGraphNodes(nodes, "tacos onboarding"), []);
  });

  it("ranks prefix label matches before substring and detail matches", () => {
    const ranked = searchGraphNodes(
      [
        { id: "detail-only", kind: "team_entry", label: "Weekly freeze", detail: "No deploy on Fridays." },
        { id: "prefix", kind: "team_entry", label: "Deploy checklist", detail: "Steps." },
        { id: "substring", kind: "team_entry", label: "Friday deploy freeze", detail: "Rules." },
      ],
      "deploy",
    );
    assert.deepEqual(
      ranked.map((node: { id: string }) => node.id),
      ["prefix", "substring", "detail-only"],
    );
  });

  it("exposes readable kind labels", () => {
    assert.equal(graphKindLabel("member_entry"), "Member entries");
    assert.equal(graphKindLabel("unknown_kind"), "unknown_kind");
  });

  it("tolerates sparse node objects", () => {
    const sparse = { id: "tag:orphan", kind: "tag", label: "#orphan" };
    assert.equal(graphNodeMatchesQuery(sparse, "orphan"), true);
    assert.equal(graphNodeMatchesQuery(sparse, "nothing"), false);
    assert.deepEqual(searchGraphNodes([sparse], "orphan"), [sparse]);
  });
});

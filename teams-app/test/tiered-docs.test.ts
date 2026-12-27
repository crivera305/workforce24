import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, describe, it } from "node:test";
import {
  buildSnippet,
  countOccurrences,
  makeTierRef,
  memberTiersForScope,
  resolvePathInRoot,
  resolveSearchTiers,
  retrieveFromTiers,
  scoreFields,
  tokenizeQuery,
} from "../bot/lib/tiered-docs.js";
import { teamPaths } from "../bot/lib/paths.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

function seedMember(teamId: string, id: string): void {
  const dir = join(teamPaths(teamId).membersRoot, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "member.yaml"), `id: ${id}\nname: ${id}\n`, "utf8");
}

describe("tiered-docs shared helpers", () => {
  const TEAM = createMaterializedTempTeam("tiered");
  seedMember(TEAM, "alice");

  after(() => {
    removeTempTeam(TEAM);
  });

  it("builds and validates tier refs", () => {
    assert.deepEqual(makeTierRef("team", null, TEAM), {
      scope: "team",
      memberId: null,
      teamId: TEAM,
    });
    assert.deepEqual(makeTierRef("member", "alice", TEAM), {
      scope: "member",
      memberId: "alice",
      teamId: TEAM,
    });
    assert.throws(() => makeTierRef("member", "ghost", TEAM), /Unknown member "ghost"/);
    assert.throws(() => makeTierRef("member", "../escape", TEAM));
  });

  it("resolves paths inside a root and rejects escapes", () => {
    const root = join(TEAM, "root");
    assert.equal(resolvePathInRoot(root, "sub/file.txt", "nope"), resolve(root, "sub/file.txt"));
    assert.throws(() => resolvePathInRoot(root, "../outside.txt", "Path escapes."), /Path escapes\./);
  });

  it("tokenizes queries with stop-word removal and dedupe", () => {
    assert.deepEqual(tokenizeQuery("Where is the Refund policy for refunds?"), [
      "refund",
      "policy",
      "refunds",
    ]);
    assert.deepEqual(tokenizeQuery("a b"), []);
    assert.deepEqual(tokenizeQuery("the of"), ["the", "of"]);
  });

  it("counts occurrences up to a cap", () => {
    assert.deepEqual(countOccurrences("aaaa", "a", 3), { count: 3, first: 0 });
    assert.deepEqual(countOccurrences("abcabc", "bc", 5), { count: 2, first: 1 });
    assert.deepEqual(countOccurrences("xyz", "a"), { count: 0, first: -1 });
  });

  it("scores fields with weights, phrase bonuses, and distinct-term bonus", () => {
    const score = scoreFields(
      [
        { text: "Refund policy", weight: 8, cap: 3, phraseWeight: 20 },
        { text: "billing", weight: 4, cap: 3 },
        { text: "Refund policy applies here", weight: 1, cap: 20, phraseWeight: 12 },
      ],
      ["refund", "policy"],
      "refund policy",
    );
    // refund: title 8 + content 1 = 9; policy: title 8 + content 1 = 9;
    // phrase bonus: title 20 + content 12; matched terms: 2 * 4 = 8. Total 58.
    assert.equal(score, 58);
    assert.equal(scoreFields([{ text: "unrelated", weight: 8 }], ["refund"], "refund"), 0);
  });

  it("builds snippet windows around the match", () => {
    const text = "alpha beta gamma delta epsilon zeta eta theta";
    assert.equal(buildSnippet("", ["alpha"], "alpha", 20), "");
    const snippet = buildSnippet(text, ["gamma"], "", 16);
    assert.ok(snippet.includes("gamma"));
    assert.ok(snippet.length <= 18);
    assert.equal(buildSnippet("short text", ["short"], "", 40), "short text");
  });

  it("resolves search tiers by scope", () => {
    const teamOnly = resolveSearchTiers({ scope: "team", memberId: "alice", teamId: TEAM });
    assert.deepEqual(teamOnly.map((ref) => ref.scope), ["team"]);
    const memberOnly = resolveSearchTiers({ scope: "member", memberId: "alice", teamId: TEAM });
    assert.deepEqual(memberOnly.map((ref) => ref.scope), ["member"]);
    const all = resolveSearchTiers({ scope: "all", memberId: "alice", teamId: TEAM });
    assert.deepEqual(all.map((ref) => ref.scope), ["team", "member"]);
    const unknown = resolveSearchTiers({ scope: "all", memberId: "ghost", teamId: TEAM });
    assert.deepEqual(unknown.map((ref) => ref.scope), ["team"]);
  });

  it("builds accessible tiers for a member scope", () => {
    assert.deepEqual(
      memberTiersForScope("all", "alice", TEAM).map((ref) => ref.scope),
      ["team", "member"],
    );
    assert.deepEqual(
      memberTiersForScope("all", "ghost", TEAM).map((ref) => ref.scope),
      ["team"],
    );
    assert.deepEqual(
      memberTiersForScope("member", "ghost", TEAM).map((ref) => ref.scope),
      [],
    );
  });

  it("retrieves ranked hits across tiers with clamped limits", () => {
    type Entry = { id: string; title: string; body: string };
    type Hit = { id: string; score: number; snippet: string };
    const entries: Record<string, Entry[]> = {
      team: [{ id: "t1", title: "Refund policy", body: "Refunds are approved in 30 days." }],
      member: [{ id: "m1", title: "My notes", body: "Refund policy for enterprise." }],
    };
    const result = retrieveFromTiers<Entry, Hit>({
      tiers: [{ scope: "team", memberId: null, teamId: TEAM }],
      query: "refund policy",
      options: { limit: 50 },
      list: (ref) => (entries[ref.scope] ?? []).map((entry) => ({ entry, text: entry.body })),
      score: (entry, text, tokens, phrase) =>
        scoreFields(
          [
            { text: entry.title, weight: 8, cap: 3, phraseWeight: 20 },
            { text, weight: 1, cap: 20, phraseWeight: 12 },
          ],
          tokens,
          phrase,
        ),
      toHit: ({ entry, score, text, tokens, phrase, maxSnippetChars }) => ({
        id: entry.id,
        score,
        snippet: buildSnippet(text, tokens, phrase, maxSnippetChars),
      }),
      tieBreak: (a, b) => a.id.localeCompare(b.id),
    });
    assert.equal(result.query, "refund policy");
    assert.equal(result.hits.length, 1);
    assert.equal(result.hits[0].id, "t1");
    assert.ok(result.hits[0].snippet.includes("Refund"));

    const empty = retrieveFromTiers<Entry, Hit>({
      tiers: [{ scope: "team", memberId: null, teamId: TEAM }],
      query: "   ",
      list: () => [],
      score: () => 1,
      toHit: () => ({ id: "x", score: 1, snippet: "" }),
      tieBreak: () => 0,
    });
    assert.deepEqual(empty.hits, []);
  });
});

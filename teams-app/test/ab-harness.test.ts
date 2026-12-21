import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runAbComparison } from "../scripts/ab-harness.js";

describe("A/B harness comparison", () => {
  it("shows the API runtime has no workspace file tools while the Pi harness creates and reads a file (deepseek mock)", async () => {
    const comparison = await runAbComparison({ provider: "deepseek", mock: true });

    assert.equal(comparison.mock, true);
    assert.equal(comparison.provider, "deepseek");
    assert.equal(comparison.variants.api.error, undefined);
    assert.equal(comparison.variants.harness.error, undefined);

    const api = comparison.variants.api;
    assert.equal(api.runtime, "api:deepseek");
    assert.deepEqual(api.toolCalls, []);
    assert.equal(api.files.length, 0);
    assert.match(api.reply, /cannot create workspace files/i);
    assert.ok(api.analytics);

    const harness = comparison.variants.harness;
    assert.equal(harness.runtime.startsWith("harness:pi"), true);
    assert.deepEqual(
      harness.toolCalls.map((call) => call.name),
      ["write", "read"],
    );
    assert.equal(harness.toolCalls.every((call) => call.ok), true);
    const created = harness.files.find((file) => file.path === "notes/ab-result.md");
    assert.ok(created, "harness should create notes/ab-result.md");
    assert.equal(created.kind, "added");
    assert.match(created.preview || "", /A\/B result/);
    assert.match(harness.reply, /Created notes\/ab-result\.md and read it back/);
    assert.ok(harness.analytics);
    assert.ok(harness.analytics.usage.total_tokens > 0);

    assert.ok(
      comparison.insights.some((insight) =>
        /Harness changed 1 workspace file\(s\); API changed none/.test(insight),
      ),
      `expected workspace-change insight, got: ${comparison.insights.join(" | ")}`,
    );
    assert.ok(
      comparison.insights.some((insight) =>
        /Harness executed 2 tool call\(s\) \(write, read\); API executed none\./.test(insight),
      ),
      `expected tool-execution insight, got: ${comparison.insights.join(" | ")}`,
    );
  });

  it("compares local workspace tools against the Pi harness (local mock)", async () => {
    const comparison = await runAbComparison({ provider: "local", mock: true });

    assert.equal(comparison.variants.api.error, undefined);
    assert.equal(comparison.variants.harness.error, undefined);

    // The local API loop exposes its own 4 workspace tools.
    assert.deepEqual(
      comparison.variants.api.toolCalls.map((call) => call.name),
      ["write_file", "read_file"],
    );
    // Pi exposes its native coding-agent tools.
    assert.deepEqual(
      comparison.variants.harness.toolCalls.map((call) => call.name),
      ["write", "read"],
    );

    for (const variant of [comparison.variants.api, comparison.variants.harness]) {
      const created = variant.files.find((file) => file.path === "notes/ab-result.md");
      assert.ok(created, `${variant.runtime} should create notes/ab-result.md`);
      assert.equal(created.kind, "added");
      assert.equal(variant.analytics?.provider, "local");
      assert.equal(variant.analytics?.cost_usd, 0);
    }

    assert.ok(
      comparison.insights.some((insight) => /Tools used only by Harness: write, read/.test(insight)),
      `expected harness-only tool insight, got: ${comparison.insights.join(" | ")}`,
    );
  });
});

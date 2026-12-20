import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { catalogAppsRoot } from "../../../../bot/lib/paths.js";
import { wantsGitHubIssueList } from "../host/chat.js";

describe("GitHub chat intent guards", () => {
  it("matches GitHub issue list queries", () => {
    assert.equal(wantsGitHubIssueList("list github issues"), true);
    assert.equal(wantsGitHubIssueList("show open github issues"), true);
  });

  it("does not claim generic issue lists that never mention GitHub", () => {
    assert.equal(wantsGitHubIssueList("list issues"), false);
    assert.equal(wantsGitHubIssueList("list hubspot issues"), false);
  });

  it("does not mention sibling catalog apps in GitHub chat shortcuts", () => {
    const chatSrc = readFileSync(join(catalogAppsRoot, "github", "host", "chat.ts"), "utf8");
    assert.doesNotMatch(chatSrc, /hubspot/i);
  });
});

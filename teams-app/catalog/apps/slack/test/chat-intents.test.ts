import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { catalogAppsRoot } from "../../../../bot/lib/paths.js";
import {
  parseSlackShareRequest,
  wantsSlackChannelList,
  wantsSlackPresence,
  wantsSlackUserList,
} from "../host/chat.js";

describe("Slack chat intent guards", () => {
  it("matches short single-line Slack list and presence queries", () => {
    assert.equal(wantsSlackUserList("list slack users"), true);
    assert.equal(wantsSlackUserList("who's in the workspace?"), true);
    assert.equal(wantsSlackChannelList("what channels do we have?"), true);
    assert.equal(wantsSlackPresence("who's online?"), true);
  });

  it("does not misfire on multi-line digest or summarization prompts", () => {
    const digestPrompt = [
      "Summarize the live data below into four short sections:",
      "## HubSpot Tickets",
      "## Open GitHub PRs",
      "## Recent GitHub Commits",
      '- Merge pull request #37 from crivera305/latest-updates-2-25',
      '- fix user tenant reference issues',
    ].join("\n");

    assert.equal(wantsSlackUserList(digestPrompt), false);
    assert.equal(wantsSlackChannelList(digestPrompt), false);
    assert.equal(wantsSlackPresence(digestPrompt), false);
  });

  it("parses share-over-Slack requests without requiring another app", () => {
    assert.deepEqual(parseSlackShareRequest("share with Chris over slack: standup notes"), {
      who: "Chris",
      topic: null,
      text: "standup notes",
    });
    const chatSrc = readFileSync(join(catalogAppsRoot, "slack", "host", "chat.ts"), "utf8");
    assert.doesNotMatch(chatSrc, /hubspot/i);
  });
});

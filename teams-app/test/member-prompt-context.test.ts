import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";
import {
  eligibleProactivityPrompts,
  loadProactivityPrompts,
  proactivityPromptContextLines,
} from "../bot/lib/proactivity-prompts.js";

describe("member prompt context", () => {
  it("loads the shared proactivity library and filters by connected apps", () => {
    const all = loadProactivityPrompts();
    assert.ok(all.length >= 60);

    const eligible = eligibleProactivityPrompts(["slack", "hubspot"]);
    assert.equal(eligible.some((item) => item.id === "ops-slack-updates"), true);
    assert.equal(eligible.some((item) => item.id === "app-twilio-callbacks"), false);
    assert.equal(eligible.some((item) => item.id === "app-notion-knowledge-audit"), false);

    const withTwilio = eligibleProactivityPrompts(["slack", "hubspot", "twilio"]);
    assert.equal(withTwilio.some((item) => item.id === "app-twilio-callbacks"), true);
  });

  it("formats tailored, other-category, app, and workspace prompts for member context", () => {
    const lines = proactivityPromptContextLines({
      memberCategory: "Engineering",
      connectedAppIds: ["github", "hubspot", "slack"],
      appSuggestions: [
        { appName: "GitHub", prompts: ["Check open GitHub PRs"] },
        { appName: "Empty", prompts: [] },
      ],
    });
    const text = lines.join("\n");

    assert.match(text, /## Available Prompts/);
    assert.match(text, /### Proactivity prompts tailored to Engineering/);
    assert.match(text, /### Other proactivity prompts available to you/);
    assert.match(text, /### Connected app suggested prompts/);
    assert.match(text, /GitHub: "Check open GitHub PRs"/);
    assert.equal(text.includes('Empty:'), false);
    assert.match(text, /### Workspace actions/);
    assert.equal(text.includes("Find outdated Notion pages"), false, "notion prompts require a connected app");
    assert.match(text, /Summarize recent Slack updates/);
  });

  it("wires available prompts and the member category into the chat context", () => {
    const source = readFileSync(join(projectRoot, "bot/lib/member-prompt.ts"), "utf8");
    assert.equal(source.includes('import { proactivityPromptContextLines } from "./proactivity-prompts.js"'), true);
    assert.equal(source.includes("proactivityPromptContextLines({"), true);
    assert.equal(source.includes("connectedAppIds,"), true);
    assert.equal(source.includes("`- Category: ${memberCategory}`"), true);
  });
});

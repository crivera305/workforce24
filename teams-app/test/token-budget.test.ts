import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { piHarnessAdapter } from "../bot/lib/harness/pi-adapter.js";
import {
  EVENT_PAYLOAD_MAX_CHARS,
  compactEventPayload,
} from "../bot/lib/member-prompt.js";
import {
  eligibleProactivityPrompts,
  loadProactivityPrompts,
  proactivityPromptContextLines,
} from "../bot/lib/proactivity-prompts.js";
import { estimateJsonTokens, estimateTextTokens } from "../bot/lib/token-estimate.js";
import { startScriptedLlmServer } from "./member-harness-fixture.js";

const ALL_APPS = ["slack", "notion", "github", "hubspot", "elevenlabs", "twilio", "ftp"];

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
          return (part as { text: string }).text;
        }
        return "";
      })
      .join("\n");
  }
  return content === undefined || content === null ? "" : JSON.stringify(content);
}

function toolNameOf(tool: unknown): string {
  const fn = (tool as { function?: { name?: unknown } })?.function;
  return typeof fn?.name === "string" ? fn.name : "";
}

describe("Member prompt token budget", () => {
  it("keeps available prompts compact while preserving tailored prompt text", () => {
    const lines = proactivityPromptContextLines({
      memberCategory: "Operations",
      connectedAppIds: ALL_APPS,
      appSuggestions: [{ appName: "Slack", prompts: ["Summarize recent Slack updates"] }],
    });
    const text = lines.join("\n");
    const eligible = eligibleProactivityPrompts(ALL_APPS);
    const tailored = eligible.find(
      (item) => item.category === "Operations" && item.prompt.length > 30,
    );
    const other = eligible.find(
      (item) => item.category === "Engineering" && item.prompt.length > 60,
    );
    assert.ok(tailored, "expected a tailored Operations prompt");
    assert.ok(other, "expected an Engineering prompt in another category");

    assert.match(text, /### Proactivity prompts tailored to Operations/);
    assert.ok(text.includes(tailored.title));
    assert.ok(text.includes(`"${tailored.prompt}"`), "tailored prompts keep their full text");
    assert.match(text, /### Other proactivity prompts available to you/);
    assert.ok(text.includes(other.title), "other-category titles stay discoverable");
    assert.equal(
      text.includes(`"${other.prompt}"`),
      false,
      "other-category prompt bodies are omitted until selected in chat",
    );
    assert.ok(text.length < 12_000, `expected compact prompt section, got ${text.length} chars`);
    assert.ok(
      estimateTextTokens(text) < 3_000,
      `expected prompt section under 3,000 tokens, got ${estimateTextTokens(text)}`,
    );
  });

  it("bounds recent event payloads before adding them to the member prompt", () => {
    const payload = {
      step_id: "step-1",
      step_type: "hubspot.list_tickets",
      count: 1,
      summary: "Ticket summary ".repeat(600),
      log_messages: Array.from({ length: 40 }, (_, i) => `log line ${i} ${"x".repeat(200)}`),
    };
    const compact = compactEventPayload(payload);
    assert.ok(compact.length <= EVENT_PAYLOAD_MAX_CHARS, `payload was ${compact.length} chars`);
    assert.match(compact, /"step_id":"step-1"/);
    assert.match(compact, /"step_type":"hubspot.list_tickets"/);
    assert.equal(compact.includes("log line 39"), false);
    assert.equal(compactEventPayload({}), "");
    assert.equal(compactEventPayload(null), "");
  });

  it("keeps Pi request overhead and native skill listings within budget", async () => {
    const llm = await startScriptedLlmServer();
    const workspace = mkdtempSync(join(tmpdir(), "token-budget-ws-"));
    const skillDir = mkdtempSync(join(tmpdir(), "token-budget-skill-"));
    try {
      const systemPrompt = "## Member context\n- Connected: GitHub\n";
      const appTool = {
        name: "fixture_echo",
        description: "Echo text back.",
        parameters: { type: "object", properties: { text: { type: "string" } } },
        execute: async () => ({ ok: true }),
      };
      const run = async (system: string, skillPaths: string[]) => {
        llm.reset();
        await piHarnessAdapter.run({
          provider: "local",
          model: "mock-model",
          memberId: "budget-member",
          memberName: "Budget Tester",
          systemPrompt: system,
          history: [],
          userMessage: "Hello budget",
          workspaceDir: workspace,
          tools: [appTool],
          skillPaths,
          includeWorkspaceTools: true,
          connection: { baseUrl: `${llm.origin}/v1`, apiKey: "test-key" },
          timeoutMs: 20_000,
        });
        const body = JSON.parse(llm.requests[0].rawBody) as {
          messages?: Array<{ role?: string; content?: unknown }>;
          tools?: unknown[];
        };
        const messages = body.messages || [];
        const systemText = messages
          .filter((message) => message.role === "system")
          .map((message) => contentText(message.content))
          .join("\n");
        const userText = messages
          .filter((message) => message.role !== "system")
          .map((message) => contentText(message.content))
          .join("\n");
        const tools = body.tools || [];
        const builtinTools = tools.filter((tool) => toolNameOf(tool) !== appTool.name);
        const appTools = tools.filter((tool) => toolNameOf(tool) === appTool.name);
        return { systemText, userText, tools, builtinTools, appTools };
      };

      const plain = await run(systemPrompt, []);
      const builtinNames = plain.builtinTools.map(toolNameOf).sort();
      assert.deepEqual(builtinNames, ["bash", "edit", "find", "grep", "ls", "read", "write"]);
      const contextTokens = estimateTextTokens(systemPrompt);
      const systemTokens = estimateTextTokens(plain.systemText);
      const basePromptTokens = Math.max(0, systemTokens - contextTokens);
      const workspaceToolTokens = estimateJsonTokens(plain.builtinTools);
      const appToolTokens = estimateJsonTokens(plain.appTools);
      const totalTokens =
        systemTokens + estimateTextTokens(plain.userText) + estimateJsonTokens(plain.tools);

      assert.ok(basePromptTokens <= 750, `Pi base prompt was ~${basePromptTokens} tokens`);
      assert.ok(workspaceToolTokens <= 1_400, `Pi workspace tools were ~${workspaceToolTokens} tokens`);
      assert.ok(
        totalTokens <= contextTokens + 2_200 + appToolTokens,
        `first request grew beyond budget: ~${totalTokens} tokens`,
      );

      // On-demand skills stay compact: name/description only, not the full body.
      const skillBody = "Detailed procedure body. ".repeat(300);
      writeFileSync(
        join(skillDir, "SKILL.md"),
        [
          "---",
          "name: budget-skill",
          "description: Use for budget checks.",
          "---",
          "",
          "# Budget Skill",
          "",
          skillBody,
        ].join("\n"),
      );
      const withSkill = await run(systemPrompt, [skillDir]);
      assert.match(withSkill.systemText, /budget-skill/);
      assert.match(withSkill.systemText, /Use for budget checks\./);
      assert.equal(withSkill.systemText.includes("Detailed procedure body."), false);
      const skillDelta =
        estimateTextTokens(withSkill.systemText) - estimateTextTokens(plain.systemText);
      assert.ok(skillDelta <= 150, `skill listing added ~${skillDelta} tokens`);
    } finally {
      await llm.close();
      rmSync(workspace, { recursive: true, force: true });
      rmSync(skillDir, { recursive: true, force: true });
    }
  });

  it("loads the full prompt library for the UI while keeping titles discoverable", () => {
    const all = loadProactivityPrompts();
    assert.ok(all.length >= 60);
    const context = proactivityPromptContextLines({
      memberCategory: "Operations",
      connectedAppIds: ALL_APPS,
    }).join("\n");
    for (const item of all) {
      assert.ok(context.includes(item.title), `title missing: ${item.id}`);
    }
  });
});

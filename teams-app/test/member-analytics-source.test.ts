import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { createChat, getMemberAnalytics } from "../bot/lib/member-chat.js";
import { memberChatsDir, withTeam } from "../bot/lib/paths.js";
import { closeTeamRuntimeDb } from "../bot/lib/runtime-db.js";
import { createMember } from "../bot/lib/team.js";
import { createTeam, deleteTeam } from "../bot/lib/team-settings.js";
import { readClientAsset } from "../ui/client-source.js";

function analyticsMessage(opts: {
  at: string;
  provider: "local" | "deepseek";
  model: string;
  input: number;
  output: number;
  cost: number;
}) {
  return {
    role: "assistant" as const,
    content: "Done.",
    at: opts.at,
    analytics: {
      provider: opts.provider,
      model: opts.model,
      usage: {
        input_tokens: opts.input,
        output_tokens: opts.output,
        cache_read_tokens: 0,
        cache_write_tokens: 0,
        reasoning_tokens: 0,
        total_tokens: opts.input + opts.output,
      },
      cost_usd: opts.cost,
      cost_source: "estimated" as const,
      duration_ms: 250,
    },
  };
}

describe("member analytics chat vs execution split", () => {
  it("separates interactive chat turns from execution-attributed turns", async () => {
    const teamId = `test-analytics-source-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    createTeam({ id: teamId, name: "Analytics Source Test Team" });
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

        const at = new Date().toISOString();

        const chat = createChat("eng-one");
        writeFileSync(
          join(memberChatsDir("eng-one"), `${chat.id}.json`),
          JSON.stringify(
            {
              ...chat,
              title: "Interactive chat",
              updated_at: at,
              messages: [
                { role: "user", content: "Hello", at },
                analyticsMessage({
                  at,
                  provider: "local",
                  model: "qwen3.6",
                  input: 60,
                  output: 40,
                  cost: 0.25,
                }),
              ],
            },
            null,
            2,
          ),
          "utf8",
        );

        const execChat = createChat("eng-one", {
          execution_id: "EX-00042",
          workflow_id: "ticket-autopilot",
          step_id: "step-1",
          source: "workflow",
        });
        writeFileSync(
          join(memberChatsDir("eng-one"), `${execChat.id}.json`),
          JSON.stringify(
            {
              ...execChat,
              title: "Workflow step",
              updated_at: at,
              messages: [
                { role: "user", content: "Run", at },
                analyticsMessage({
                  at,
                  provider: "deepseek",
                  model: "deepseek-flash",
                  input: 300,
                  output: 200,
                  cost: 0.75,
                }),
              ],
            },
            null,
            2,
          ),
          "utf8",
        );

        const analytics = getMemberAnalytics("eng-one");
        assert.equal(analytics.summary.turns, 2);
        assert.equal(analytics.summary.chat_turns, 1);
        assert.equal(analytics.summary.execution_turns, 1);
        assert.equal(analytics.summary.chat_tokens, 100);
        assert.equal(analytics.summary.execution_tokens, 500);
        assert.equal(analytics.summary.chat_cost_usd, 0.25);
        assert.equal(analytics.summary.execution_cost_usd, 0.75);
        assert.equal(analytics.summary.total_tokens, 600);
        assert.equal(analytics.summary.total_cost_usd, 1);

        const bySource = new Map(
          (analytics.by_source as Array<Record<string, unknown>>).map((row) => [row.source, row]),
        );
        const chatRow = bySource.get("chat") as Record<string, unknown>;
        const execRow = bySource.get("execution") as Record<string, unknown>;
        assert.ok(chatRow);
        assert.ok(execRow);
        assert.equal(chatRow.turns, 1);
        assert.equal(chatRow.chats, 1);
        assert.equal(chatRow.executions, 0);
        assert.equal(chatRow.total_tokens, 100);
        assert.equal(chatRow.cost_usd, 0.25);
        assert.equal(chatRow.cost_available, true);
        assert.equal(execRow.turns, 1);
        assert.equal(execRow.chats, 1);
        assert.equal(execRow.executions, 1);
        assert.equal(execRow.total_tokens, 500);
        assert.equal(execRow.cost_usd, 0.75);
        assert.equal(execRow.cost_available, true);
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

  it("renders the Chat vs Executions breakdown on the member analytics page", () => {
    const app = readClientAsset("app.js").text;
    const styles = readClientAsset("styles.css").text;

    assert.match(app, /Where the AI ran: Chat vs Executions/);
    assert.match(app, /renderAnalyticsSourceBreakdown\(data\)/);
    assert.match(app, /data-analytics-source="\$\{key\}"/);
    assert.match(app, /by_source/);
    assert.match(styles, /\.emp-source-split\s*\{/);
    assert.match(styles, /\.emp-source-card\[data-analytics-source="execution"\]/);
  });
});

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { createFileKv } from "../bot/lib/file-kv.js";
import { createChat, getMemberAnalytics } from "../bot/lib/member-chat.js";
import { memberChatsDir, withTeam } from "../bot/lib/paths.js";
import { finishExecution, recordEvent, startExecution } from "../bot/lib/runtime.js";
import { createSchedule, updateSchedule } from "../bot/lib/schedules.js";
import { createMember, createWorkflow } from "../bot/lib/team.js";
import {
  buildExecutionLookup,
  buildMemberRoster,
  buildScheduleHealth,
  buildTeamUsageReport,
} from "../bot/lib/team-actions.js";
import { createTeam, deleteTeam } from "../bot/lib/team-settings.js";
import { runWorkflowSteps, WORKFLOW_STEP_TYPES } from "../bot/lib/workflow-steps.js";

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

describe("team reporting actions", () => {
  it("exposes member roster, usage report, execution lookup, and schedule health step types", () => {
    const byType = new Map(WORKFLOW_STEP_TYPES.map((def) => [def.type, def]));
    for (const type of [
      "team.member_roster",
      "team.usage_report",
      "team.execution_lookup",
      "team.schedule_health",
    ]) {
      const def = byType.get(type);
      assert.ok(def, `missing step type ${type}`);
      assert.match(def.label, /^Teams:/);
      assert.ok(def.fields.some((field) => field.key === "when"));
    }
  });

  it("builds roster, usage, execution, and schedule reports and runs them as workflow steps", async () => {
    const teamId = `test-team-actions-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    createTeam({ id: teamId, name: "Team Actions Test Team" });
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
        await createMember({
          id: "eng-two",
          name: "Eng Two",
          description: "Engineer two",
          model: "auto",
          apps: [],
          skills: [],
        });

        const target = createWorkflow({
          name: "Slack: Target Workflow",
          description: "Used for execution lookup",
          members: ["eng-one"],
          steps: [
            { name: "Gather data", type: "set_value", config: { value: "ok" } },
            { name: "Notify team", type: "set_value", config: { value: "done" } },
          ],
        });

        const kv = createFileKv();
        const started = await startExecution(kv, target.id, { memberId: "eng-one" });
        await recordEvent(kv, {
          execution_id: started.execution.id,
          event_id: "000002",
          type: "step-succeeded",
          payload: { step_id: "step-1", step_type: "set_value", summary: "all good" },
        });
        await recordEvent(kv, {
          execution_id: started.execution.id,
          event_id: "000003",
          type: "step-failed",
          payload: {
            step_id: "step-2",
            step_type: "set_value",
            index: 1,
            error: "Notify hook exploded",
          },
        });
        await finishExecution(kv, started.execution.id, "failed");

        const schedule = createSchedule({
          member_id: "eng-one",
          workflow_id: target.id,
          name: "Daily Ops Check",
          mode: "recurring",
          interval_minutes: 1440,
        });
        updateSchedule(schedule.id, {
          last_status: "failed",
          last_run_at: new Date().toISOString(),
          last_execution_id: started.execution.id,
        });
        const paused = createSchedule({
          member_id: "eng-two",
          workflow_id: target.id,
          name: "Paused Check",
          mode: "recurring",
          interval_minutes: 60,
        });
        updateSchedule(paused.id, { enabled: false });

        // Seed chat analytics: one recent turn should count, one old turn should be excluded by the window.
        const chat = createChat("eng-one");
        const now = new Date();
        const recentAt = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
        const oldAt = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000).toISOString();
        writeFileSync(
          join(memberChatsDir("eng-one"), `${chat.id}.json`),
          JSON.stringify(
            {
              ...chat,
              updated_at: recentAt,
              messages: [
                { role: "user", content: "Recent", at: recentAt },
                analyticsMessage({
                  at: recentAt,
                  provider: "local",
                  model: "qwen3.6",
                  input: 60,
                  output: 40,
                  cost: 0.25,
                }),
                { role: "user", content: "Old", at: oldAt },
                analyticsMessage({
                  at: oldAt,
                  provider: "deepseek",
                  model: "deepseek-flash",
                  input: 500,
                  output: 500,
                  cost: 9,
                }),
              ],
            },
            null,
            2,
          ),
          "utf8",
        );

        // getMemberAnalytics honors an optional since window.
        const windowed = getMemberAnalytics("eng-one", {
          since: new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString(),
        });
        assert.equal(windowed.summary.turns, 1);
        assert.equal(windowed.summary.total_tokens, 100);
        assert.equal(windowed.summary.total_cost_usd, 0.25);
        assert.equal(windowed.by_model.length, 1);
        assert.equal(windowed.by_model[0].model, "qwen3.6");

        const roster = buildMemberRoster();
        assert.equal(roster.count, 2);
        assert.equal(roster.empty, false);
        const engOne = roster.members.find((m) => m.id === "eng-one");
        assert.ok(engOne);
        assert.equal(engOne.workflows_count, 1);
        assert.equal(engOne.workflows[0].id, target.id);
        assert.equal(engOne.workflows[0].name, "Slack: Target Workflow");
        assert.ok(engOne.last_activity);

        const filteredRoster = buildMemberRoster({ memberId: "eng-two" });
        assert.equal(filteredRoster.count, 1);
        assert.equal(filteredRoster.members[0].id, "eng-two");

        const usage = buildTeamUsageReport({ scope: "team", windowHours: 24 });
        assert.equal(usage.scope, "team");
        assert.equal(usage.turn_count, 1);
        assert.equal(usage.total_tokens, 100);
        assert.equal(usage.total_cost_usd, 0.25);
        assert.equal(usage.by_member.length, 1);
        assert.equal(usage.by_member[0].member_id, "eng-one");
        assert.equal(usage.by_model.length, 1);
        assert.equal(usage.by_model[0].provider, "local");
        assert.match(usage.text, /AI usage report/);
        assert.match(usage.text, /qwen3.6/);

        const scopedUsage = buildTeamUsageReport({
          scope: "member",
          memberId: "eng-two",
          windowHours: 24,
        });
        assert.equal(scopedUsage.member_id, "eng-two");
        assert.equal(scopedUsage.turn_count, 0);
        assert.equal(scopedUsage.empty, true);

        const lookup = buildExecutionLookup({
          executionId: started.execution.id,
        });
        assert.equal(lookup.found, true);
        assert.equal(lookup.execution_id, started.execution.id);
        assert.equal(lookup.workflow_name, "Slack: Target Workflow");
        assert.equal(lookup.member_name, "Eng One");
        assert.equal(lookup.status, "failed");
        assert.equal(lookup.failed_steps.length, 1);
        assert.equal(lookup.failed_steps[0].step_name, "Notify team");
        assert.match(lookup.failed_steps[0].error, /exploded/);
        assert.equal(lookup.events.length >= 3, true);
        assert.match(lookup.text, /Failed steps/);

        const byFilter = buildExecutionLookup({
          workflowId: target.id,
          status: "failed",
        });
        assert.equal(byFilter.found, true);
        assert.equal(byFilter.execution_id, started.execution.id);

        const missing = buildExecutionLookup({ executionId: "EX-999999" });
        assert.equal(missing.found, false);
        assert.equal(missing.empty, true);

        const health = buildScheduleHealth({ scope: "team" });
        assert.equal(health.total_count, 2);
        assert.equal(health.failing_count, 1);
        assert.equal(health.paused_count, 1);
        assert.equal(health.schedules[0].failing, true);
        assert.equal(health.schedules[0].workflow_name, "Slack: Target Workflow");
        assert.match(health.text, /Schedule health/);

        const failingOnly = buildScheduleHealth({ scope: "team", status: "failing" });
        assert.equal(failingOnly.schedule_count, 1);
        assert.equal(failingOnly.schedules[0].name, "Daily Ops Check");

        const memberHealth = buildScheduleHealth({ scope: "member", memberId: "eng-two" });
        assert.equal(memberHealth.total_count, 1);
        assert.equal(memberHealth.failing_count, 0);

        // Run all four as a workflow step chain.
        const reportWorkflow = createWorkflow({
          name: "Slack: Reporting Chain",
          description: "Team reporting steps",
          members: ["eng-one"],
          steps: [
            { name: "Roster", type: "team.member_roster", config: {} },
            {
              name: "Usage",
              type: "team.usage_report",
              config: { scope: "team", window_hours: "24" },
            },
            {
              name: "Lookup",
              type: "team.execution_lookup",
              config: { workflow_id: target.id, status: "failed" },
            },
            {
              name: "Schedules",
              type: "team.schedule_health",
              config: { scope: "team", status: "failing" },
            },
          ],
        });
        const run = await runWorkflowSteps({
          workflowId: reportWorkflow.id,
          input: {},
          executingMemberId: "eng-one",
        });
        assert.equal(run.ok, true);
        assert.equal(run.results.length, 4);
        const rosterOut = run.results[0].output as { count: number; text: string };
        assert.equal(rosterOut.count, 2);
        assert.match(rosterOut.text, /Team member roster/);
        const usageOut = run.results[1].output as { turn_count: number; total_tokens: number };
        assert.equal(usageOut.turn_count, 1);
        assert.equal(usageOut.total_tokens, 100);
        const lookupOut = run.results[2].output as { found: boolean; execution_id: string };
        assert.equal(lookupOut.found, true);
        assert.equal(lookupOut.execution_id, started.execution.id);
        const healthOut = run.results[3].output as { schedule_count: number; failing_count: number };
        assert.equal(healthOut.schedule_count, 1);
        assert.equal(healthOut.failing_count, 1);
      });
    } finally {
      try {
        deleteTeam(teamId);
      } catch {
        // Already cleaned up.
      }
    }
  });
});

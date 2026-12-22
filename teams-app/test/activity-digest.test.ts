import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildActivityDigest } from "../bot/lib/activity-digest.js";
import { createFileKv } from "../bot/lib/file-kv.js";
import { withTeam } from "../bot/lib/paths.js";
import {
  assignTask,
  finishExecution,
  recordEvent,
  startExecution,
} from "../bot/lib/runtime.js";
import { createSchedule, updateSchedule } from "../bot/lib/schedules.js";
import { createMember, createWorkflow } from "../bot/lib/team.js";
import { runWorkflowSteps, summarizeStepOutput } from "../bot/lib/workflow-steps.js";
import { createTeam, deleteTeam } from "../bot/lib/team-settings.js";

describe("activity digest", () => {
  it("collects recurring failures, skipped steps, repeated tickets, tasks, and schedules", async () => {
    const teamId = `test-activity-digest-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    createTeam({ id: teamId, name: "Activity Digest Test Team" });
    try {
      await withTeam(teamId, async () => {
        await createMember({
          id: "eng-one",
          name: "Eng One",
          description: "Engineer",
          model: "auto",
          apps: [],
        });
        await createMember({
          id: "other-eng",
          name: "Other Eng",
          description: "Engineer",
          model: "auto",
          apps: [],
        });

        const prequalify = createWorkflow({
          name: "HubSpot: Prequalify Backlog Tickets",
          description: "Backlog pipeline",
          members: ["eng-one"],
          steps: [
            {
              name: "Fetch Backlog tickets",
              type: "hubspot.list_tickets",
              config: { stage: "Backlog", limit: "15", query: "" },
            },
            {
              name: "Classify if ticket has enough detail",
              type: "ai.run",
              config: { prompt: "Classify the ticket." },
            },
          ],
        });
        const vulnerability = createWorkflow({
          name: "GitHub: Vulnerability Check",
          description: "Daily vulnerability workflow",
          members: ["eng-one"],
          steps: [
            {
              name: "Find existing vulnerability ticket",
              type: "hubspot.list_tickets",
              config: { stage: "Open", limit: "1", query: "dependabot" },
            },
            {
              name: "Fetch GitHub Dependabot Alerts",
              type: "github.list_dependabot_alerts",
              config: {},
            },
            {
              name: "Summarize Vulnerabilities",
              type: "ai.run",
              config: { prompt: "Summarize." },
            },
          ],
        });

        const kv = createFileKv();
        const backlogSummary = [
          "HubSpot tickets in stage \"Backlog\" / Development Pipeline: 2 total:",
          "",
          "--- Ticket 1 of 2 ---",
          "HubSpot ticket 53070794903",
          "--- Ticket 2 of 2 ---",
          "HubSpot ticket 53084066222",
          "Subject: Login loop redirects back to Welcome",
        ].join("\n");
        const dependabotSummary = [
          "HubSpot ticket 52670537230",
          "Subject: GitHub Dependabot Vulnerabilities ( open)",
        ].join("\n");

        let latestExecutionId = "";
        for (let i = 0; i < 2; i += 1) {
          const started = await startExecution(kv, prequalify.id, { memberId: "eng-one" });
          latestExecutionId = started.execution.id;
          await recordEvent(kv, {
            execution_id: started.execution.id,
            event_id: "000002",
            type: "step-succeeded",
            payload: {
              step_id: "step-1",
              step_type: "hubspot.list_tickets",
              ticket_ids: ["53070794903", "53084066222"],
              ticket_subjects: {
                "53070794903": "Billing invoice copies requested — Brickell 1600",
                "53084066222": "Login loop redirects back to Welcome",
              },
              summary: backlogSummary,
            },
          });
          await recordEvent(kv, {
            execution_id: started.execution.id,
            event_id: "000003",
            type: "step-failed",
            payload: {
              step_id: "step-2",
              step_type: "ai.run",
              index: 1,
              error:
                'Failed to load model "mlx-community/qwen3.6". Error: Model loading was stopped due to insufficient system resources.',
            },
          });
          if (i === 1) {
            await assignTask(kv, {
              execution_id: started.execution.id,
              member_id: "eng-one",
              title: "Investigate model load failure",
            });
          }
          await finishExecution(kv, started.execution.id, "failed");
        }

        for (let i = 0; i < 2; i += 1) {
          const started = await startExecution(kv, vulnerability.id, { memberId: "eng-one" });
          await recordEvent(kv, {
            execution_id: started.execution.id,
            event_id: "000002",
            type: "step-succeeded",
            payload: {
              step_id: "step-1",
              step_type: "hubspot.list_tickets",
              ticket_ids: ["52670537230"],
              summary: dependabotSummary,
            },
          });
          await recordEvent(kv, {
            execution_id: started.execution.id,
            event_id: "000003",
            type: "step-skipped",
            payload: {
              step_id: "step-2",
              step_type: "github.list_dependabot_alerts",
              index: 1,
              when: "false",
            },
          });
          await recordEvent(kv, {
            execution_id: started.execution.id,
            event_id: "000004",
            type: "step-skipped",
            payload: {
              step_id: "step-3",
              step_type: "ai.run",
              index: 2,
              when: "false",
            },
          });
          await finishExecution(kv, started.execution.id, "completed");
        }

        const schedule = createSchedule({
          member_id: "eng-one",
          workflow_id: prequalify.id,
          name: "Daily Prequalify",
          mode: "recurring",
          interval_minutes: 1440,
        });
        updateSchedule(schedule.id, {
          last_status: "failed",
          last_run_at: new Date().toISOString(),
          last_execution_id: latestExecutionId,
        });

        // Another member's run must stay out of a member-scoped digest.
        const other = await startExecution(kv, prequalify.id, { memberId: "other-eng" });
        await recordEvent(kv, {
          execution_id: other.execution.id,
          event_id: "000002",
          type: "step-failed",
          payload: {
            step_id: "step-2",
            step_type: "ai.run",
            index: 1,
            error: "Different failure for another member.",
          },
        });
        await finishExecution(kv, other.execution.id, "failed");

        const digest = buildActivityDigest({ memberId: "eng-one" });
        assert.equal(digest.scope, "member");
        assert.equal(digest.member_id, "eng-one");
        assert.equal(digest.member_name, "Eng One");
        assert.equal(digest.window_hours, 168);
        assert.equal(digest.execution_count, 4);
        assert.equal(digest.failed_execution_count, 2);
        assert.equal(digest.completed_execution_count, 2);
        assert.equal(digest.failed_step_count, 2);
        assert.equal(digest.skipped_step_count, 4);

        assert.equal(digest.failure_groups.length, 1);
        assert.equal(digest.failure_groups[0].count, 2);
        assert.equal(digest.failure_groups[0].workflow_name, "HubSpot: Prequalify Backlog Tickets");
        assert.equal(digest.failure_groups[0].step_name, "Classify if ticket has enough detail");
        assert.match(digest.failure_groups[0].error, /insufficient system resources/);
        assert.equal(digest.failure_groups[0].execution_ids.length, 2);

        assert.equal(digest.skipped_steps.length, 2);
        assert.equal(digest.skipped_steps[0].count, 2);
        assert.equal(digest.skipped_steps[0].when, "false");

        const billing = digest.tickets.find((t) => t.ticket_id === "53070794903");
        assert.ok(billing);
        assert.equal(billing.count, 2);
        assert.equal(billing.subject, "Billing invoice copies requested — Brickell 1600");
        const loginLoop = digest.tickets.find((t) => t.ticket_id === "53084066222");
        assert.ok(loginLoop);
        assert.equal(loginLoop.subject, "Login loop redirects back to Welcome");
        assert.equal(digest.repeated_ticket_count, 3);

        assert.equal(digest.open_tasks.length, 1);
        assert.equal(digest.open_tasks[0].title, "Investigate model load failure");
        assert.equal(digest.schedules.length, 1);
        assert.equal(digest.schedules[0].workflow_name, "HubSpot: Prequalify Backlog Tickets");
        assert.equal(digest.failing_schedule_count, 1);

        assert.match(digest.text, /Recurring failures/);
        assert.match(digest.text, /\[2×\] HubSpot: Prequalify Backlog Tickets/);
        assert.match(digest.text, /Ticket 53070794903/);
        assert.match(digest.text, /Skipped steps/);
        assert.doesNotMatch(digest.text, /Different failure for another member/);

        const teamDigest = buildActivityDigest({ scope: "team" });
        assert.equal(teamDigest.scope, "team");
        assert.equal(teamDigest.member_id, null);
        assert.equal(teamDigest.execution_count, 5);
        assert.equal(teamDigest.failed_step_count, 3);
        assert.equal(teamDigest.failure_groups.length, 2);
      });
    } finally {
      try {
        deleteTeam(teamId);
      } catch {
        // Already cleaned up.
      }
    }
  });

  it("records structured ticket subjects in step summaries for app-agnostic digests", () => {
    const summary = summarizeStepOutput({
      tickets: [
        { id: "101", subject: "First issue" },
        { id: "102", subject: "  " },
        { id: "103" },
      ],
    });
    assert.deepEqual(summary.ticket_ids, ["101", "102", "103"]);
    assert.deepEqual(summary.ticket_subjects, { "101": "First issue" });
  });

  it("runs the activity digest workflow step with template inputs", async () => {
    const teamId = `test-activity-step-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    createTeam({ id: teamId, name: "Activity Step Test Team" });
    try {
      await withTeam(teamId, async () => {
        await createMember({
          id: "eng-step",
          name: "Eng Step",
          description: "Engineer",
          model: "auto",
          apps: [],
        });
        const workflow = createWorkflow({
          name: "Slack: Proactive Activity Review",
          description: "Digest step test",
          members: ["eng-step"],
          inputs: [
            { key: "scope", required: false },
            { key: "window_hours", required: false },
          ],
          steps: [
            {
              name: "Gather recent activity digest",
              type: "team.activity_digest",
              config: {
                scope: "{{input.scope}}",
                window_hours: "{{input.window_hours}}",
              },
            },
          ],
        });
        const run = await runWorkflowSteps({
          workflowId: workflow.id,
          input: { scope: "member", window_hours: "24" },
          executingMemberId: "eng-step",
        });
        assert.equal(run.ok, true);
        assert.equal(run.results.length, 1);
        const out = run.results[0].output as {
          scope: string;
          member_id: string | null;
          window_hours: number;
          text: string;
          execution_count: number;
        };
        assert.equal(out.scope, "member");
        assert.equal(out.member_id, "eng-step");
        assert.equal(out.window_hours, 24);
        assert.equal(out.execution_count, 0);
        assert.match(out.text, /Activity review digest/);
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

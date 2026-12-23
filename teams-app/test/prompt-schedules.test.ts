import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { withTeam } from "../bot/lib/paths.js";
import {
  createPromptSchedule,
  MAX_SCHEDULED_PROMPT_CHARS,
  scheduledPromptWorkflowName,
} from "../bot/lib/prompt-schedules.js";
import {
  computeRecurringNextRunAt,
  readTeamSchedules,
  updateSchedule,
} from "../bot/lib/schedules.js";
import { listWorkflowIds, readWorkflow } from "../bot/lib/team.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

const TEAM_ID = createMaterializedTempTeam("prompt-schedules");
const MEMBER_ID = "ops-member";
const PROMPT = "Find recent failures across workflows and chats, explain likely causes, and suggest concrete fixes.";

after(() => {
  removeTempTeam(TEAM_ID);
});

describe("scheduled prompts", () => {
  it("builds a Team-prefixed workflow name within the naming convention", () => {
    assert.equal(
      scheduledPromptWorkflowName("Find failures and suggest fixes"),
      "Team: Find failures and suggest fixes",
    );
    assert.equal(scheduledPromptWorkflowName("   "), "Team: Scheduled prompt");
    const longName = scheduledPromptWorkflowName("Long ".repeat(40));
    assert.match(longName, /^Team: Long/);
    assert.ok(longName.length <= "Team: ".length + 80);
  });

  it("creates a one-step ai.run workflow and a schedule pointing at it", () => {
    withTeam(TEAM_ID, () => {
      const { workflow, schedule } = createPromptSchedule({
        member_id: MEMBER_ID,
        prompt: PROMPT,
        prompt_title: "Find failures and suggest fixes",
        mode: "recurring",
        interval_minutes: 1440,
      });

      assert.equal(workflow.name, "Team: Find failures and suggest fixes");
      assert.deepEqual(workflow.members, [MEMBER_ID]);
      const steps = workflow.steps ?? [];
      assert.equal(steps.length, 1);
      assert.equal(steps[0].type, "ai.run");
      assert.deepEqual(steps[0].config, {
        member_id: MEMBER_ID,
        prompt: PROMPT,
      });
      assert.deepEqual(readWorkflow(workflow.id).steps, steps);

      assert.equal(schedule.workflow_id, workflow.id);
      assert.equal(schedule.member_id, MEMBER_ID);
      assert.equal(schedule.name, "Find failures and suggest fixes");
      assert.equal(schedule.mode, "recurring");
      assert.equal(schedule.interval_minutes, 1440);
      assert.equal(schedule.enabled, true);
      assert.ok(schedule.next_run_at, "recurring schedule should get a next run");
      assert.ok(
        readTeamSchedules().some((item) => item.id === schedule.id),
        "schedule should be persisted",
      );
    });
  });

  it("supports one-time schedules with a custom label", () => {
    withTeam(TEAM_ID, () => {
      const runAt = new Date(Date.now() + 3_600_000).toISOString();
      const { schedule } = createPromptSchedule({
        member_id: MEMBER_ID,
        prompt: PROMPT,
        prompt_title: "Status brief on recent work",
        name: "Monday status brief",
        mode: "once",
        run_at: runAt,
      });
      assert.equal(schedule.name, "Monday status brief");
      assert.equal(schedule.mode, "once");
      assert.equal(schedule.run_at, runAt);
      assert.equal(schedule.next_run_at, runAt);
    });
  });

  it("stores recurring time-of-day, weekday selection, and timezone offset", () => {
    withTeam(TEAM_ID, () => {
      const { schedule } = createPromptSchedule({
        member_id: MEMBER_ID,
        prompt: PROMPT,
        prompt_title: "Weekday morning sweep",
        mode: "recurring",
        interval_minutes: 1440,
        time_of_day: "09:00",
        days_of_week: [5, 1, 3, 2, 4],
        timezone_offset_minutes: 0,
      });
      assert.deepEqual(schedule.days_of_week, [1, 2, 3, 4, 5]);
      assert.equal(schedule.time_of_day, "09:00");
      assert.equal(schedule.timezone_offset_minutes, 0);
      const next = new Date(schedule.next_run_at || "");
      assert.equal(next.getUTCHours(), 9);
      assert.equal(next.getUTCMinutes(), 0);
      assert.ok([1, 2, 3, 4, 5].includes(next.getUTCDay()));
    });
  });

  it("computes next runs for daily and weekly weekday schedules", () => {
    // 2026-12-18 is a Friday.
    assert.equal(
      computeRecurringNextRunAt(
        {
          interval_minutes: 1440,
          time_of_day: "09:00",
          days_of_week: [1, 2, 3, 4, 5],
          timezone_offset_minutes: 0,
        },
        Date.parse("2026-12-18T10:00:00Z"),
      ),
      "2026-12-21T09:00:00.000Z",
    );
    assert.equal(
      computeRecurringNextRunAt(
        {
          interval_minutes: 1440,
          time_of_day: "09:00",
          days_of_week: null,
          timezone_offset_minutes: 0,
        },
        Date.parse("2026-12-18T10:00:00Z"),
      ),
      "2026-12-19T09:00:00.000Z",
    );
    // 2026-12-22 is a Tuesday; next Mon/Wed/Fri slot is Wednesday 09:00.
    assert.equal(
      computeRecurringNextRunAt(
        {
          interval_minutes: 10080,
          time_of_day: "09:00",
          days_of_week: [1, 3, 5],
          timezone_offset_minutes: 0,
        },
        Date.parse("2026-12-22T10:00:00Z"),
      ),
      "2026-12-23T09:00:00.000Z",
    );
    // Weekly with no explicit weekdays anchors to the same weekday next week.
    assert.equal(
      computeRecurringNextRunAt(
        {
          interval_minutes: 10080,
          time_of_day: "09:00",
          days_of_week: null,
          timezone_offset_minutes: 0,
        },
        Date.parse("2026-12-22T10:00:00Z"),
      ),
      "2026-12-29T09:00:00.000Z",
    );
  });

  it("honors timezone offsets and sub-daily start times", () => {
    // 15:00 UTC is 10:00 in EST (UTC-5); 18:00 local is 23:00 UTC.
    assert.equal(
      computeRecurringNextRunAt(
        {
          interval_minutes: 1440,
          time_of_day: "18:00",
          days_of_week: null,
          timezone_offset_minutes: -300,
        },
        Date.parse("2026-12-22T15:00:00Z"),
      ),
      "2026-12-22T23:00:00.000Z",
    );
    // Hourly schedule anchored at 09:30 runs next at 10:30.
    assert.equal(
      computeRecurringNextRunAt(
        {
          interval_minutes: 60,
          time_of_day: "09:30",
          days_of_week: null,
          timezone_offset_minutes: 0,
        },
        Date.parse("2026-12-22T10:15:00Z"),
      ),
      "2026-12-22T10:30:00.000Z",
    );
  });

  it("validates time_of_day and days_of_week inputs", () => {
    withTeam(TEAM_ID, () => {
      assert.throws(
        () =>
          createPromptSchedule({
            member_id: MEMBER_ID,
            prompt: PROMPT,
            mode: "recurring",
            interval_minutes: 1440,
            time_of_day: "25:00",
          }),
        /Invalid time_of_day/,
      );
      assert.throws(
        () =>
          createPromptSchedule({
            member_id: MEMBER_ID,
            prompt: PROMPT,
            mode: "recurring",
            interval_minutes: 1440,
            days_of_week: [7],
          }),
        /Invalid days_of_week/,
      );
    });
  });

  it("clears recurring days/time fields when a schedule becomes one-time", () => {
    withTeam(TEAM_ID, () => {
      const { schedule } = createPromptSchedule({
        member_id: MEMBER_ID,
        prompt: PROMPT,
        mode: "recurring",
        interval_minutes: 1440,
        time_of_day: "09:00",
        days_of_week: [1, 2, 3, 4, 5],
        timezone_offset_minutes: 0,
      });
      const runAt = new Date(Date.now() + 3_600_000).toISOString();
      const updated = updateSchedule(schedule.id, { mode: "once", run_at: runAt });
      assert.ok(updated);
      assert.equal(updated.mode, "once");
      assert.equal(updated.run_at, runAt);
      assert.equal(updated.next_run_at, runAt);
      assert.equal(updated.days_of_week, null);
      assert.equal(updated.time_of_day, null);
      assert.equal(updated.timezone_offset_minutes, null);
    });
  });

  it("rejects empty or oversized prompts", () => {
    withTeam(TEAM_ID, () => {
      assert.throws(
        () => createPromptSchedule({ member_id: MEMBER_ID, prompt: "   ", mode: "once" }),
        /Prompt is required/,
      );
      assert.throws(
        () =>
          createPromptSchedule({
            member_id: MEMBER_ID,
            prompt: "x".repeat(MAX_SCHEDULED_PROMPT_CHARS + 1),
            mode: "once",
          }),
        /Prompt is too long/,
      );
    });
  });

  it("rolls back the generated workflow when the schedule is invalid", () => {
    withTeam(TEAM_ID, () => {
      const workflowsBefore = listWorkflowIds().length;
      const schedulesBefore = readTeamSchedules().length;
      assert.throws(
        () =>
          createPromptSchedule({
            member_id: MEMBER_ID,
            prompt: PROMPT,
            prompt_title: "Bad schedule",
            mode: "once",
            run_at: "not-a-date",
          }),
        /Invalid run_at/,
      );
      assert.equal(listWorkflowIds().length, workflowsBefore);
      assert.equal(readTeamSchedules().length, schedulesBefore);
    });
  });
});

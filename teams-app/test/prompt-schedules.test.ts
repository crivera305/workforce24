import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { loadCatalogAppPlugins } from "../bot/lib/app-registry.js";
import { withTeam } from "../bot/lib/paths.js";
import {
  createPromptSchedule,
  MAX_SCHEDULED_PROMPT_CHARS,
  scheduledPromptWorkflowName,
  type PromptDeliveryInput,
} from "../bot/lib/prompt-schedules.js";
import {
  computeRecurringNextRunAt,
  readTeamSchedules,
  updateSchedule,
} from "../bot/lib/schedules.js";
import { listWorkflowIds, readWorkflow } from "../bot/lib/team.js";
import {
  readTeam,
  updateTeam,
  updateTeamSecrets,
} from "../bot/lib/team-settings.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

const TEAM_ID = createMaterializedTempTeam("prompt-schedules");
const MEMBER_ID = "ops-member";
const PROMPT = "Find recent failures across workflows and chats, explain likely causes, and suggest concrete fixes.";

before(async () => {
  await loadCatalogAppPlugins();
});

after(() => {
  removeTempTeam(TEAM_ID);
});

function withSlackState(
  state: { enabled: boolean; token?: string },
  fn: () => void,
): void {
  const previousEnabled = readTeam().settings?.enabled_apps ?? [];
  const previousEnv = process.env.SLACK_BOT_TOKEN;
  try {
    if (previousEnv !== undefined) delete process.env.SLACK_BOT_TOKEN;
    const enabledApps = state.enabled
      ? [...new Set([...previousEnabled, "slack"])]
      : previousEnabled.filter((id) => id !== "slack");
    updateTeam({ settings: { enabled_apps: enabledApps } });
    updateTeamSecrets({ SLACK_BOT_TOKEN: state.token ?? "-" });
    fn();
  } finally {
    updateTeamSecrets({ SLACK_BOT_TOKEN: "-" });
    updateTeam({ settings: { enabled_apps: previousEnabled } });
    if (previousEnv === undefined) delete process.env.SLACK_BOT_TOKEN;
    else process.env.SLACK_BOT_TOKEN = previousEnv;
  }
}

function assertPromptScheduleRollsBack(
  input: Parameters<typeof createPromptSchedule>[0],
  pattern: RegExp,
): void {
  const workflowsBefore = listWorkflowIds().length;
  const schedulesBefore = readTeamSchedules().length;
  assert.throws(() => createPromptSchedule(input), pattern);
  assert.equal(listWorkflowIds().length, workflowsBefore);
  assert.equal(readTeamSchedules().length, schedulesBefore);
}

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

  it("creates an ai.run workflow with default chat delivery and a schedule pointing at it", () => {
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
      assert.match(workflow.description ?? "", /member chat/i);
      const steps = workflow.steps ?? [];
      assert.equal(steps.length, 2);
      assert.equal(steps[0].type, "ai.run");
      assert.deepEqual(steps[0].config, {
        member_id: MEMBER_ID,
        prompt: PROMPT,
      });
      assert.equal(steps[1].type, "chat.message");
      assert.deepEqual(steps[1].config, {
        member_id: MEMBER_ID,
        title: "Find failures and suggest fixes",
        text: "{{previous.text}}",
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

  it("adds a chat.message step for explicit chat delivery with the automation label as title", () => {
    withTeam(TEAM_ID, () => {
      const { workflow } = createPromptSchedule({
        member_id: MEMBER_ID,
        prompt: PROMPT,
        prompt_title: "Daily sweep",
        name: "Morning automation",
        mode: "once",
        run_at: new Date(Date.now() + 3_600_000).toISOString(),
        delivery: { type: "chat" },
      });

      assert.match(workflow.description ?? "", /member chat/i);
      const steps = workflow.steps ?? [];
      assert.equal(steps.length, 2);
      assert.equal(steps[0].type, "ai.run");
      assert.equal(steps[1].type, "chat.message");
      assert.deepEqual(steps[1].config, {
        member_id: MEMBER_ID,
        title: "Morning automation",
        text: "{{previous.text}}",
      });
    });
  });

  it("adds a slack.send_channel step for Slack channel delivery", () => {
    withTeam(TEAM_ID, () => {
      withSlackState({ enabled: true, token: "xoxb-test-token" }, () => {
        const { workflow } = createPromptSchedule({
          member_id: MEMBER_ID,
          prompt: PROMPT,
          prompt_title: "Slack channel sweep",
          name: "Channel automation",
          mode: "once",
          run_at: new Date(Date.now() + 3_600_000).toISOString(),
          delivery: { type: "slack_channel", channel: "C123ABC" },
        });

        assert.match(workflow.description ?? "", /slack/i);
        const steps = workflow.steps ?? [];
        assert.equal(steps.length, 2);
        assert.equal(steps[0].type, "ai.run");
        assert.equal(steps[1].type, "slack.send_channel");
        assert.deepEqual(steps[1].config, {
          channel: "C123ABC",
          text: "{{previous.text}}",
        });
      });
    });
  });

  it("adds a slack.send_dm step for Slack DM delivery", () => {
    withTeam(TEAM_ID, () => {
      withSlackState({ enabled: true, token: "xoxb-test-token" }, () => {
        const { workflow } = createPromptSchedule({
          member_id: MEMBER_ID,
          prompt: PROMPT,
          prompt_title: "Slack DM sweep",
          name: "DM automation",
          mode: "once",
          run_at: new Date(Date.now() + 3_600_000).toISOString(),
          delivery: { type: "slack_dm", who: "Ada Lovelace" },
        });

        assert.match(workflow.description ?? "", /slack/i);
        const steps = workflow.steps ?? [];
        assert.equal(steps.length, 2);
        assert.equal(steps[0].type, "ai.run");
        assert.equal(steps[1].type, "slack.send_dm");
        assert.deepEqual(steps[1].config, {
          who: "Ada Lovelace",
          text: "{{previous.text}}",
        });
      });
    });
  });

  it("rejects missing or unknown delivery targets and rolls back cleanly", () => {
    withTeam(TEAM_ID, () => {
      assertPromptScheduleRollsBack(
        {
          member_id: MEMBER_ID,
          prompt: PROMPT,
          mode: "once",
          delivery: { type: "slack_channel" },
        },
        /Slack channel is required/,
      );
      assertPromptScheduleRollsBack(
        {
          member_id: MEMBER_ID,
          prompt: PROMPT,
          mode: "once",
          delivery: { type: "slack_dm", who: "   " },
        },
        /Slack recipient is required/,
      );
      assertPromptScheduleRollsBack(
        {
          member_id: MEMBER_ID,
          prompt: PROMPT,
          mode: "once",
          delivery: { type: "email" } as unknown as PromptDeliveryInput,
        },
        /Unknown delivery type/,
      );
    });
  });

  it("rejects Slack delivery when Slack is disabled or the bot token is missing", () => {
    withTeam(TEAM_ID, () => {
      withSlackState({ enabled: false, token: "xoxb-test-token" }, () => {
        assertPromptScheduleRollsBack(
          {
            member_id: MEMBER_ID,
            prompt: PROMPT,
            mode: "once",
            delivery: { type: "slack_channel", channel: "C123ABC" },
          },
          /Slack is not enabled/,
        );
        assertPromptScheduleRollsBack(
          {
            member_id: MEMBER_ID,
            prompt: PROMPT,
            mode: "once",
            delivery: { type: "slack_dm", who: "Ada Lovelace" },
          },
          /Slack is not enabled/,
        );
      });

      withSlackState({ enabled: true }, () => {
        assertPromptScheduleRollsBack(
          {
            member_id: MEMBER_ID,
            prompt: PROMPT,
            mode: "once",
            delivery: { type: "slack_channel", channel: "C123ABC" },
          },
          /Slack bot token is not configured/,
        );
        assertPromptScheduleRollsBack(
          {
            member_id: MEMBER_ID,
            prompt: PROMPT,
            mode: "once",
            delivery: { type: "slack_dm", who: "Ada Lovelace" },
          },
          /Slack bot token is not configured/,
        );
      });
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

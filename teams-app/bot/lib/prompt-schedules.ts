import { createSchedule, type ScheduleMode } from "./schedules.js";
import { isAppEnabled, resolveSecret } from "./team-settings.js";
import { createWorkflow, deleteWorkflow } from "./team/workflows.js";
import type { WorkflowDef, WorkflowSchedule } from "./types.js";
import { assertWorkflowName, WORKFLOW_CORE_PREFIX } from "./workflow-naming.js";

/** Upper bound for a prompt saved into a generated workflow definition. */
export const MAX_SCHEDULED_PROMPT_CHARS = 8000;

const MAX_WORKFLOW_ACTION_CHARS = 80;

export type PromptDeliveryInput = {
  type?: "chat" | "slack_channel" | "slack_dm";
  channel?: string;
  who?: string;
};

type ResolvedPromptDelivery =
  | { type: "chat" }
  | { type: "slack_channel"; channel: string }
  | { type: "slack_dm"; who: string };

/** Workflow names follow the `<App>: <Action>` convention; prompts are app-less (`Team`). */
export function scheduledPromptWorkflowName(title: string): string {
  const raw = String(title || "").replace(/\s+/g, " ").trim() || "Scheduled prompt";
  const action =
    raw.length > MAX_WORKFLOW_ACTION_CHARS
      ? `${raw.slice(0, MAX_WORKFLOW_ACTION_CHARS - 1).trimEnd()}…`
      : raw;
  return assertWorkflowName(`${WORKFLOW_CORE_PREFIX}: ${action}`);
}

function assertSlackDeliveryConfigured(): void {
  if (!isAppEnabled("slack")) {
    throw new Error("Slack is not enabled for this team. Enable it in Team Settings → Apps first.");
  }
  if (!resolveSecret("SLACK_BOT_TOKEN")) {
    throw new Error(
      "Slack bot token is not configured. Add SLACK_BOT_TOKEN in Team Settings → Apps first.",
    );
  }
}

function resolvePromptDelivery(delivery?: PromptDeliveryInput): ResolvedPromptDelivery {
  const type = String(delivery?.type ?? "chat").trim() || "chat";
  if (type === "chat") return { type: "chat" };
  if (type === "slack_channel") {
    const channel = String(delivery?.channel ?? "").trim();
    if (!channel) throw new Error("Slack channel is required for Slack channel delivery.");
    assertSlackDeliveryConfigured();
    return { type: "slack_channel", channel };
  }
  if (type === "slack_dm") {
    const who = String(delivery?.who ?? "").trim();
    if (!who) throw new Error("Slack recipient is required for Slack DM delivery.");
    assertSlackDeliveryConfigured();
    return { type: "slack_dm", who };
  }
  throw new Error(`Unknown delivery type "${type}".`);
}

function buildDeliveryStep(
  delivery: ResolvedPromptDelivery,
  args: { memberId: string; scheduleLabel: string },
): { name: string; type: string; config: Record<string, string> } {
  if (delivery.type === "chat") {
    return {
      name: "Post result to chat",
      type: "chat.message",
      config: {
        member_id: args.memberId,
        title: args.scheduleLabel,
        text: "{{previous.text}}",
      },
    };
  }
  if (delivery.type === "slack_channel") {
    return {
      name: "Post result to Slack",
      type: "slack.send_channel",
      config: { channel: delivery.channel, text: "{{previous.text}}" },
    };
  }
  return {
    name: "Send Slack DM",
    type: "slack.send_dm",
    config: { who: delivery.who, text: "{{previous.text}}" },
  };
}

/**
 * Schedules a prompt by creating an `ai.run` workflow with a delivery step for
 * the member and pointing a schedule at it. Rolls the generated workflow back
 * if the schedule cannot be created.
 */
export function createPromptSchedule(input: {
  member_id: string;
  prompt: string;
  prompt_title?: string;
  name?: string;
  mode: ScheduleMode;
  run_at?: string | null;
  interval_minutes?: number | null;
  days_of_week?: number[] | null;
  time_of_day?: string | null;
  timezone_offset_minutes?: number | null;
  next_run_at?: string | null;
  input?: Record<string, unknown>;
  delivery?: PromptDeliveryInput;
}): { schedule: WorkflowSchedule; workflow: WorkflowDef } {
  const prompt = String(input.prompt ?? "").trim();
  if (!prompt) throw new Error("Prompt is required.");
  if (prompt.length > MAX_SCHEDULED_PROMPT_CHARS) {
    throw new Error(`Prompt is too long (max ${MAX_SCHEDULED_PROMPT_CHARS} characters).`);
  }
  const title = String(input.prompt_title ?? "").replace(/\s+/g, " ").trim();
  const workflowName = scheduledPromptWorkflowName(title);
  const scheduleLabel = String(input.name ?? "").trim() || title || workflowName;
  // Validate delivery targets up front so invalid config never creates a workflow.
  const delivery = resolvePromptDelivery(input.delivery);

  const workflow = createWorkflow({
    name: workflowName,
    description:
      delivery.type === "chat"
        ? "Scheduled prompt from the member prompt library. Delivers the result to the member chat."
        : "Scheduled prompt from the member prompt library. Delivers the result to Slack.",
    members: [input.member_id],
    steps: [
      {
        name: "Run scheduled prompt",
        type: "ai.run",
        config: {
          member_id: input.member_id,
          prompt,
        },
      },
      buildDeliveryStep(delivery, { memberId: input.member_id, scheduleLabel }),
    ],
  });

  try {
    const schedule = createSchedule({
      member_id: input.member_id,
      workflow_id: workflow.id,
      name: scheduleLabel,
      mode: input.mode,
      run_at: input.run_at ?? null,
      interval_minutes: input.interval_minutes ?? null,
      days_of_week: input.days_of_week ?? null,
      time_of_day: input.time_of_day ?? null,
      timezone_offset_minutes: input.timezone_offset_minutes ?? null,
      next_run_at: input.next_run_at ?? null,
      input: input.input ?? {},
    });
    return { schedule, workflow };
  } catch (err) {
    try {
      deleteWorkflow(workflow.id);
    } catch {
      // Best-effort cleanup of the generated workflow.
    }
    throw err;
  }
}

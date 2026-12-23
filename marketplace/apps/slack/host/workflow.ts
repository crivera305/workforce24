import type { WorkflowStep } from "../../../../bot/lib/types.js";
import type { StepRunContext, WorkflowExecuteHelpers, WorkflowStepTypeDef } from "../../../../bot/lib/app-plugin.js";
import { readMember } from "../../../../bot/lib/team.js";
import {
  listSlackUsers,
  lookupSlackUserByEmail,
  matchSlackUsersByName,
  openSlackDm,
  postSlackMessage,
  type SlackUser,
} from "./slack.js";

const SLACK_CHANNELS_SOURCE = {
  endpoint: "/api/slack/channels",
  itemsKey: "channels",
  emptyLabel: "Select a channel…",
  refreshable: true,
};

async function resolveSlackWho(who: string): Promise<SlackUser> {
  if (/^U[A-Z0-9]+$/i.test(who)) {
    return {
      id: who,
      name: who,
      real_name: who,
      display_name: who,
      email: null,
      is_bot: false,
      deleted: false,
    };
  }
  if (who.includes("@")) {
    return lookupSlackUserByEmail(who);
  }
  const matches = matchSlackUsersByName(await listSlackUsers(), who);
  if (!matches.length) throw new Error(`No Slack user matched "${who}".`);
  if (matches.length > 1) {
    throw new Error(
      `Multiple Slack users matched "${who}": ${matches
        .slice(0, 5)
        .map((u) => u.display_name || u.real_name || u.id)
        .join("; ")}. Use a user id or email.`,
    );
  }
  return matches[0];
}

function prefixWorkflowSlackText(text: string, memberId?: string): string {
  if (!memberId) return text;
  let name = memberId;
  try {
    name = readMember(memberId).name || memberId;
  } catch {
    // Fallback to id if member record is unavailable.
  }
  const prefix = `*${name}:*`;
  if (text.trimStart().startsWith(prefix)) return text;
  return `${prefix}\n${text}`;
}

export const workflowSteps: WorkflowStepTypeDef[] = [
  {
    type: "slack.send_channel",
    label: "Slack: send channel message",
    description: "Post a message to a Slack channel (#name or C… id).",
    fields: [
      { key: "channel", label: "Channel", placeholder: "#infrastructure", optionsSource: SLACK_CHANNELS_SOURCE, required: true },
      { key: "text", label: "Message", placeholder: "{{previous.text}}", required: true },
    ],
    outputs: [
      { key: "text", label: "Message" },
      { key: "ts", label: "Timestamp" },
      { key: "channel", label: "Channel" },
    ],
  },
  {
    type: "slack.send_dm",
    label: "Slack: send DM",
    description: "DM a person by name, email, or U… user id.",
    fields: [
      { key: "who", label: "Recipient", placeholder: "chris", required: true },
      { key: "text", label: "Message", placeholder: "{{previous.text}}", required: true },
    ],
    outputs: [
      { key: "text", label: "Message" },
      { key: "ts", label: "Timestamp" },
    ],
  },
  {
    type: "slack.send_thread",
    label: "Slack: reply in thread",
    description: "Post a reply in an existing Slack thread (channel + parent message ts).",
    fields: [
      {
        key: "channel",
        label: "Channel",
        placeholder: "#infrastructure or {{steps.1.output.channel}}",
        optionsSource: SLACK_CHANNELS_SOURCE,
        required: true,
      },
      {
        key: "thread_ts",
        label: "Thread ts",
        placeholder: "{{steps.1.output.ts}}",
        required: true,
      },
      { key: "text", label: "Message", placeholder: "{{previous.text}}", required: true },
    ],
    outputs: [
      { key: "text", label: "Message" },
      { key: "ts", label: "Timestamp" },
      { key: "thread_ts", label: "Thread ts" },
      { key: "channel", label: "Channel" },
    ],
  }
];

export async function executeAppWorkflowStep(
  step: WorkflowStep,
  ctx: StepRunContext,
  helpers: WorkflowExecuteHelpers,
): Promise<unknown | undefined> {
  switch (step.type) {
    case "slack.send_channel": {
        const channel = helpers.configString(step, "channel", ctx).replace(/^#/, "");
        const rawText = helpers.configString(step, "text", ctx);
        if (!channel) throw new Error("Channel is required.");
        if (!rawText) throw new Error("Message text is required.");
        const text = prefixWorkflowSlackText(rawText, ctx.defaultMemberId);
        const result = await postSlackMessage({
          channel,
          text,
          memberId: ctx.defaultMemberId,
        });
        return {
          channel: result.channel,
          ts: result.ts,
          text: result.text,
        };
    }
    case "slack.send_dm": {
        const who = helpers.configString(step, "who", ctx);
        const rawText = helpers.configString(step, "text", ctx);
        if (!who) throw new Error("Recipient is required.");
        if (!rawText) throw new Error("Message text is required.");
        const text = prefixWorkflowSlackText(rawText, ctx.defaultMemberId);
        const user = await resolveSlackWho(who);
        const dm = await openSlackDm(user.id);
        const result = await postSlackMessage({
          channel: dm.channel,
          text,
          memberId: ctx.defaultMemberId,
        });
        return {
          user_id: user.id,
          user_name: user.display_name || user.real_name || user.name,
          channel: result.channel,
          ts: result.ts,
          text: result.text,
        };
    }
    case "slack.send_thread": {
        const channel = helpers.configString(step, "channel", ctx).replace(/^#/, "");
        const threadTs = helpers.configString(step, "thread_ts", ctx);
        const rawText = helpers.configString(step, "text", ctx);
        if (!channel) throw new Error("Channel is required.");
        if (!threadTs) throw new Error("Thread ts is required (parent message timestamp).");
        if (!rawText) throw new Error("Message text is required.");
        const text = prefixWorkflowSlackText(rawText, ctx.defaultMemberId);
        const result = await postSlackMessage({
          channel,
          text,
          thread_ts: threadTs,
          memberId: ctx.defaultMemberId,
        });
        return {
          channel: result.channel,
          ts: result.ts,
          thread_ts: result.thread_ts,
          text: result.text,
        };
    }
    default:
      return undefined;
  }
}

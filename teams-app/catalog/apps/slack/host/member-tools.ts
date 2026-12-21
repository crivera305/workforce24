import { appendMemberLog } from "../../../../bot/lib/member-logs.js";
import { isAppEnabled } from "../../../../bot/lib/team-settings.js";
import {
  getAppPerms,
  hasAnyPerm,
  type MemberAppTool,
  type MemberToolBuildContext,
} from "../../../../bot/lib/app-plugin.js";
import {
  listSlackChannels,
  listSlackUsers,
  postSlackMessage,
  readSlackMessages,
} from "./slack.js";

export function buildSlackMemberTools(ctx: MemberToolBuildContext): MemberAppTool[] {
  const tools: MemberAppTool[] = [];
  const secrets = ctx.secrets;
  const slackPerms = getAppPerms(ctx.apps, "slack");
  if (slackPerms && isAppEnabled("slack") && secrets.SLACK_BOT_TOKEN) {
    if (hasAnyPerm(slackPerms, ["slack.conversations.list"], ["slack.list-channels"])) {
      tools.push({
        name: "slack_list_channels",
        description: "List Slack channels visible to the connected bot.",
        parameters: { type: "object", properties: {} },
        execute: async () => {
          const channels = await listSlackChannels();
          return { ok: true, count: channels.length, channels: channels.slice(0, 100) };
        },
      });
    }
    if (hasAnyPerm(slackPerms, ["slack.users.list"], ["slack.list-users", "slack.lookup-user"])) {
      tools.push({
        name: "slack_list_users",
        description: "List Slack workspace users.",
        parameters: { type: "object", properties: {} },
        execute: async () => {
          const users = await listSlackUsers();
          return { ok: true, count: users.length, users: users.slice(0, 100) };
        },
      });
    }
    if (hasAnyPerm(slackPerms, ["slack.conversations.history"], [])) {
      tools.push({
        name: "slack_read_messages",
        description:
          "Read recent Slack messages, threads, and updates. Omit channel to read every channel the bot has joined (use this to summarize recent Slack updates). For one channel pass #name or a channel id. Set thread_ts to read a specific thread's replies.",
        parameters: {
          type: "object",
          properties: {
            channel: {
              type: "string",
              description:
                "Channel name (#development), channel ID (C…), or omit to read all joined channels.",
            },
            limit: {
              type: "number",
              description: "Maximum top-level messages to return (1-100, default 40).",
            },
            since_days: {
              type: "number",
              description: "Only include messages from the last N days (default 7).",
            },
            oldest: {
              type: "string",
              description: "Optional start bound as a Slack timestamp or ISO date.",
            },
            latest: {
              type: "string",
              description: "Optional end bound as a Slack timestamp or ISO date.",
            },
            thread_ts: {
              type: "string",
              description: "Parent message timestamp to read a specific thread.",
            },
            include_thread_replies: {
              type: "boolean",
              description: "Include thread replies for messages with existing replies (default true).",
            },
          },
        },
        execute: async (input) => {
          const result = await readSlackMessages({
            channel: typeof input.channel === "string" ? input.channel : null,
            limit: typeof input.limit === "number" ? input.limit : Number(input.limit) || null,
            since_days:
              typeof input.since_days === "number"
                ? input.since_days
                : Number(input.since_days) || null,
            oldest: typeof input.oldest === "string" ? input.oldest : null,
            latest: typeof input.latest === "string" ? input.latest : null,
            thread_ts: typeof input.thread_ts === "string" ? input.thread_ts : null,
            include_thread_replies:
              typeof input.include_thread_replies === "boolean"
                ? input.include_thread_replies
                : input.include_thread_replies === "false"
                  ? false
                  : true,
          });
          appendMemberLog(ctx.memberId, {
            level: "action",
            source: "slack.history",
            message: `Read ${result.count} Slack message(s) from ${result.channels
              .map((channel) => `#${channel.name}`)
              .join(", ")}`,
            details: {
              channels: result.channels.map((channel) => channel.id),
              count: result.count,
              since_days: result.since_days,
              thread_ts: result.messages[0]?.thread_ts ?? null,
            },
          });
          return { ok: true, ...result };
        },
      });
    }
    if (hasAnyPerm(slackPerms, ["slack.chat.postMessage", "slack.chat"], ["slack.send-channel-message", "slack.send-direct-message"])) {
      tools.push({
        name: "slack_post_message",
        description: "Post a message to a Slack channel or DM channel ID.",
        parameters: {
          type: "object",
          properties: {
            channel: { type: "string", description: "Channel ID or #channel-name." },
            text: { type: "string", description: "Message text to post." },
            thread_ts: { type: "string", description: "Optional thread timestamp to reply in-thread." },
          },
          required: ["channel", "text"],
        },
        execute: async (input) => {
          const res = await postSlackMessage({
            channel: String(input.channel || "").trim(),
            text: String(input.text || "").trim(),
            thread_ts: typeof input.thread_ts === "string" ? input.thread_ts : undefined,
          });
          appendMemberLog(ctx.memberId, {
            level: "action",
            source: "slack.chat",
            message: `Posted Slack message to ${res.channel}`,
            details: { channel: res.channel, ts: res.ts },
          });
          return { ok: true, ...res };
        },
      });
    }
  }

  // ---------------------------------------------------------------------------
  
  return tools;
}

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
} from "./slack.js";

export function buildSlackMemberTools(ctx: MemberToolBuildContext): MemberAppTool[] {
  const tools: MemberAppTool[] = [];
  const secrets = ctx.secrets as Record<string, any>;
  const memberId = ctx.memberId;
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

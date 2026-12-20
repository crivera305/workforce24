import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { postSlackMessage } from "../host/slack.js";

export default defineTool({
  description: prompt`
    Send a message to a Slack channel for the current organization.
    Requires SLACK_BOT_TOKEN in Team Settings.
    channel may be a channel id (C…) or a public channel name (#support).
  `,
  inputSchema: z
    .object({
      channel: z.string().min(1),
      text: z.string().min(1),
      thread_ts: z.string().min(1).optional(),
    })
    .strict(),
  effect: "write",
  dryRunResult: ({ channel, text, thread_ts }) => ({
    sent: false,
    channel,
    text,
    thread_ts: thread_ts ?? null,
  }),
  async execute({ channel, text, thread_ts }) {
    return postSlackMessage({ channel, text, thread_ts });
  },
});

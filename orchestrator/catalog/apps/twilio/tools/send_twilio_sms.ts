import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { sendTwilioSms } from "../host/twilio.js";

export default defineTool({
  description: prompt`
    Send an SMS message from the team's Twilio mobile number.
    Requires the Twilio app to be enabled and TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN,
    and TWILIO_PHONE_NUMBER in Team Settings.
    Phone numbers must be in E.164 format (e.g. +15551234567).
  `,
  inputSchema: z
    .object({
      to: z.string().min(1),
      body: z.string().min(1),
      from: z.string().min(1).optional(),
    })
    .strict(),
  effect: "write",
  dryRunResult: ({ to, body, from }) => ({
    sent: false,
    sid: "",
    status: "dry_run",
    from: from ?? "",
    to,
    body,
    date_created: null,
  }),
  async execute({ to, body, from }) {
    return sendTwilioSms({ to, body, from });
  },
});

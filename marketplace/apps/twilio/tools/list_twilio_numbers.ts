import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { listTwilioPhoneNumbers } from "../host/twilio.js";

export default defineTool({
  description: prompt`
    List owned Twilio mobile and local phone numbers for the current team.
    Requires the Twilio app to be enabled and TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN in Team Settings.
  `,
  inputSchema: z
    .object({
      limit: z.number().int().min(1).max(100).optional(),
    })
    .strict(),
  effect: "read",
  async execute({ limit }) {
    const numbers = await listTwilioPhoneNumbers({ limit });
    return { count: numbers.length, numbers };
  },
});

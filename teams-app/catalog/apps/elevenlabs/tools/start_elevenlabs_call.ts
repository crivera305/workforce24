import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { startElevenLabsTwilioOutboundCall } from "../host/elevenlabs.js";

export default defineTool({
  description: prompt`
    Start an outbound phone call using an ElevenLabs Conversational AI voice agent
    and a linked Twilio phone number ID.
    Requires the ElevenLabs app to be enabled and ELEVENLABS_API_KEY in Team Settings.
  `,
  inputSchema: z
    .object({
      to_number: z.string().min(1),
      agent_id: z.string().min(1).optional(),
      agent_phone_number_id: z.string().min(1).optional(),
      member_id: z.string().min(1).optional(),
      first_message: z.string().min(1).optional(),
    })
    .strict(),
  effect: "write",
  dryRunResult: ({ to_number, agent_id, agent_phone_number_id }) => ({
    success: false,
    message: "Dry run — outbound voice call not placed.",
    conversation_id: null,
    call_sid: null,
    agent_id: agent_id ?? "",
    agent_phone_number_id: agent_phone_number_id ?? "",
    to_number,
  }),
  async execute({ to_number, agent_id, agent_phone_number_id, member_id, first_message }) {
    return startElevenLabsTwilioOutboundCall({
      toNumber: to_number,
      agentId: agent_id,
      agentPhoneNumberId: agent_phone_number_id,
      memberId: member_id,
      firstMessage: first_message,
    });
  },
});

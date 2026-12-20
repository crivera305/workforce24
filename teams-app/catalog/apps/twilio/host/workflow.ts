import type { WorkflowStep } from "../../../../bot/lib/types.js";
import type { StepRunContext, WorkflowExecuteHelpers, WorkflowStepTypeDef } from "../../../../bot/lib/app-plugin.js";
import {
  formatTwilioMessages,
  formatTwilioPhoneNumbers,
  listTwilioMessages,
  listTwilioPhoneNumbers,
  placeTwilioCall,
  sendTwilioSms,
} from "./twilio.js";

export const workflowSteps: WorkflowStepTypeDef[] = [
  {
    type: "twilio.send_sms",
    label: "Twilio: send SMS",
    description: "Send an SMS message from the team's Twilio mobile number.",
    fields: [
      {
        key: "to",
        label: "To phone (E.164)",
        placeholder: "{{input.phone}} or +15551234567",
        required: true,
      },
      {
        key: "body",
        label: "Message body",
        placeholder: "{{previous.text}}",
        required: true,
      },
      {
        key: "from",
        label: "From number (optional)",
        placeholder: "Uses team TWILIO_PHONE_NUMBER",
      },
    ],
  },
  {
    type: "twilio.list_messages",
    label: "Twilio: list SMS messages",
    description: "Fetch recent inbound and outbound SMS messages from Twilio.",
    fields: [
      { key: "to", label: "Filter by To (optional)", placeholder: "+15551234567" },
      { key: "from", label: "Filter by From (optional)", placeholder: "+15551234567" },
      { key: "limit", label: "Limit", placeholder: "20", defaultValue: "20" },
    ],
  },
  {
    type: "twilio.make_call",
    label: "Twilio: place voice call",
    description: "Place an outbound phone call from the team's Twilio mobile number.",
    fields: [
      {
        key: "to",
        label: "To phone (E.164)",
        placeholder: "{{input.phone}} or +15551234567",
        required: true,
      },
      {
        key: "message",
        label: "Spoken message (or leave blank if using TwiML URL)",
        placeholder: "{{previous.text}}",
      },
      {
        key: "url",
        label: "TwiML webhook URL (optional)",
        placeholder: "https://example.com/twiml",
      },
      {
        key: "from",
        label: "From number (optional)",
        placeholder: "Uses team TWILIO_PHONE_NUMBER",
      },
    ],
  },
  {
    type: "twilio.list_numbers",
    label: "Twilio: list mobile numbers",
    description: "List owned Twilio phone numbers and their SMS/Voice capabilities.",
    fields: [
      { key: "limit", label: "Limit", placeholder: "20", defaultValue: "20" },
    ],
  }
];

export async function executeAppWorkflowStep(
  step: WorkflowStep,
  ctx: StepRunContext,
  helpers: WorkflowExecuteHelpers,
): Promise<unknown | undefined> {
  switch (step.type) {
    case "twilio.send_sms": {
        const to = helpers.configString(step, "to", ctx);
        const body = helpers.configString(step, "body", ctx);
        const from = helpers.configString(step, "from", ctx) || undefined;
        helpers.log(`Sending Twilio SMS to ${to}…`);
        const res = await sendTwilioSms({ to, body, from });
        return {
          ...res,
          text: `Sent SMS to ${res.to} from ${res.from} (SID ${res.sid} · ${res.status})`,
        };
    }
    case "twilio.list_messages": {
        const to = helpers.configString(step, "to", ctx) || undefined;
        const from = helpers.configString(step, "from", ctx) || undefined;
        const limit = Number(helpers.configString(step, "limit", ctx)) || 20;
        helpers.log("Listing Twilio SMS messages…");
        const messages = await listTwilioMessages({ to, from, limit });
        return {
          count: messages.length,
          empty: messages.length === 0,
          messages,
          text: formatTwilioMessages(messages),
        };
    }
    case "twilio.make_call": {
        const to = helpers.configString(step, "to", ctx);
        const message = helpers.configString(step, "message", ctx) || undefined;
        const voice = helpers.configString(step, "voice", ctx) || undefined;
        const language = helpers.configString(step, "language", ctx) || undefined;
        const url = helpers.configString(step, "url", ctx) || undefined;
        const from = helpers.configString(step, "from", ctx) || undefined;
        helpers.log(`Placing Twilio call to ${to}…`);
        const res = await placeTwilioCall({ to, message, voice, language, url, from });
        return {
          ...res,
          text: `Placed call to ${res.to} from ${res.from} (SID ${res.sid} · ${res.status})`,
        };
    }
    case "twilio.list_numbers": {
        const limit = Number(helpers.configString(step, "limit", ctx)) || 20;
        helpers.log("Listing Twilio phone numbers…");
        const numbers = await listTwilioPhoneNumbers({ limit });
        return {
          count: numbers.length,
          empty: numbers.length === 0,
          numbers,
          text: formatTwilioPhoneNumbers(numbers),
        };
    }
    default:
      return undefined;
  }
}

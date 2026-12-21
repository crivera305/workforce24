import { appendMemberLog } from "../../../../bot/lib/member-logs.js";
import { isAppEnabled } from "../../../../bot/lib/team-settings.js";
import {
  coerceE164PhoneNumber,
  getAppPerms,
  hasAnyPerm,
  type MemberAppTool,
  type MemberToolBuildContext,
} from "../../../../bot/lib/app-plugin.js";
import {
  listTwilioCalls,
  listTwilioMessages,
  listTwilioPhoneNumbers,
  placeTwilioCall,
  sendTwilioSms,
} from "./twilio.js";

export function buildTwilioMemberTools(ctx: MemberToolBuildContext): MemberAppTool[] {
  const tools: MemberAppTool[] = [];
  const secrets = ctx.secrets;
  const defaultPhoneNumber =
    typeof secrets.TWILIO_PHONE_NUMBER_VALUE === "string" && secrets.TWILIO_PHONE_NUMBER_VALUE
      ? secrets.TWILIO_PHONE_NUMBER_VALUE
      : null;
  const memberId = ctx.memberId;
  const twilioPerms = getAppPerms(ctx.apps, "twilio");
  if (
    twilioPerms &&
    isAppEnabled("twilio") &&
    secrets.TWILIO_ACCOUNT_SID &&
    secrets.TWILIO_AUTH_TOKEN
  ) {
    if (hasAnyPerm(twilioPerms, ["twilio.numbers"], ["twilio.list-phone-numbers"])) {
      tools.push({
        name: "twilio_list_phone_numbers",
        description:
          "List phone numbers provisioned on the connected Twilio account (with SMS/Voice capabilities).",
        parameters: {
          type: "object",
          properties: {
            limit: { type: "number", description: "Max numbers to return (1-100, default 50)." },
          },
        },
        execute: async (input) => {
          const limit = typeof input.limit === "number" ? input.limit : 50;
          const numbers = await listTwilioPhoneNumbers({ limit });
          appendMemberLog(ctx.memberId, {
            level: "action",
            source: "twilio.numbers",
            message: `Listed ${numbers.length} Twilio phone numbers`,
            details: { count: numbers.length },
          });
          return {
            ok: true,
            count: numbers.length,
            default_phone_number: defaultPhoneNumber,
            numbers,
          };
        },
      });
    }

    if (hasAnyPerm(twilioPerms, ["twilio.calls"], ["twilio.place-voice-call"])) {
      tools.push({
        name: "twilio_place_call",
        description:
          "Place a live outbound Twilio voice call to a phone number and speak a message via TwiML <Say>. Use this whenever asked to place an outgoing phone call that says a specific reminder or spoken message.",
        parameters: {
          type: "object",
          properties: {
            to: {
              type: "string",
              description: "Destination phone number (E.164 like +17862173303 or 10/11-digit US number).",
            },
            from: {
              type: "string",
              description:
                "Optional caller ID / Twilio phone number to call from (defaults to configured TWILIO_PHONE_NUMBER).",
            },
            message: {
              type: "string",
              description: "Exact spoken message to read when the recipient answers.",
            },
            voice: {
              type: "string",
              description: "Optional Twilio <Say> voice name.",
            },
            language: {
              type: "string",
              description: "Optional BCP-47 language tag (e.g. en-US).",
            },
          },
          required: ["to", "message"],
        },
        execute: async (input) => {
          const to = coerceE164PhoneNumber(input.to);
          const from = input.from ? coerceE164PhoneNumber(input.from) : undefined;
          const message = String(input.message || "").trim();
          const result = await placeTwilioCall({
            to,
            from,
            message,
            voice: typeof input.voice === "string" ? input.voice : undefined,
            language: typeof input.language === "string" ? input.language : undefined,
          });
          appendMemberLog(ctx.memberId, {
            level: "action",
            source: "twilio.calls",
            message: `Placed Twilio voice call from ${result.from} to ${result.to} (${result.sid})`,
            details: {
              sid: result.sid,
              status: result.status,
              from: result.from,
              to: result.to,
            },
          });
          return { ok: true, ...result };
        },
      });

      tools.push({
        name: "twilio_list_calls",
        description: "List recent Twilio voice calls placed or received on this account.",
        parameters: {
          type: "object",
          properties: {
            to: { type: "string", description: "Optional filter by destination number." },
            from: { type: "string", description: "Optional filter by caller number." },
            limit: { type: "number", description: "Max calls to return (default 20)." },
          },
        },
        execute: async (input) => {
          const calls = await listTwilioCalls({
            to: input.to ? coerceE164PhoneNumber(input.to) : undefined,
            from: input.from ? coerceE164PhoneNumber(input.from) : undefined,
            limit: typeof input.limit === "number" ? input.limit : 20,
          });
          return { ok: true, count: calls.length, calls };
        },
      });
    }

    if (hasAnyPerm(twilioPerms, ["twilio.sms"], ["twilio.send-sms"])) {
      tools.push({
        name: "twilio_send_sms",
        description: "Send a live SMS text message via Twilio.",
        parameters: {
          type: "object",
          properties: {
            to: { type: "string", description: "Destination phone number." },
            body: { type: "string", description: "SMS text message body." },
            from: {
              type: "string",
              description: "Optional Twilio sender phone number (defaults to TWILIO_PHONE_NUMBER).",
            },
          },
          required: ["to", "body"],
        },
        execute: async (input) => {
          const result = await sendTwilioSms({
            to: coerceE164PhoneNumber(input.to),
            from: input.from ? coerceE164PhoneNumber(input.from) : undefined,
            body: String(input.body || "").trim(),
          });
          appendMemberLog(ctx.memberId, {
            level: "action",
            source: "twilio.sms",
            message: `Sent Twilio SMS from ${result.from} to ${result.to} (${result.sid})`,
            details: { sid: result.sid, status: result.status, from: result.from, to: result.to },
          });
          return { ok: true, ...result };
        },
      });
    }

    if (hasAnyPerm(twilioPerms, ["twilio.sms"], ["twilio.list-recent-messages"])) {
      tools.push({
        name: "twilio_list_messages",
        description: "List recent SMS messages sent or received via Twilio.",
        parameters: {
          type: "object",
          properties: {
            to: { type: "string", description: "Optional filter by recipient number." },
            from: { type: "string", description: "Optional filter by sender number." },
            limit: { type: "number", description: "Max messages to return (default 20)." },
          },
        },
        execute: async (input) => {
          const messages = await listTwilioMessages({
            to: input.to ? coerceE164PhoneNumber(input.to) : undefined,
            from: input.from ? coerceE164PhoneNumber(input.from) : undefined,
            limit: typeof input.limit === "number" ? input.limit : 20,
          });
          return { ok: true, count: messages.length, messages };
        },
      });
    }
  }

  // ---------------------------------------------------------------------------
  
  return tools;
}

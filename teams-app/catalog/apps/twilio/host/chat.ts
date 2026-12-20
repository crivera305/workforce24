import {
  formatTwilioMessages,
  formatTwilioPhoneNumbers,
  listTwilioMessages,
  listTwilioPhoneNumbers,
} from "./twilio.js";
import { appendMemberLog } from "../../../../bot/lib/member-logs.js";
import { getSecretStatus } from "../../../../bot/lib/team-settings.js";
import {
  appSkillPermissions,
  formatDelegationPrefix,
  logDelegation,
  resolveCapabilityActor,
} from "../../../../bot/lib/member-chat-support.js";
import type { HostChatArgs, HostChatResult } from "../../../../bot/lib/app-plugin.js";

const READ_LIST_VERB_RE = /\b(list|show|get|fetch|what|which|how many|view|see|display|check)\b/;

export function memberCanListTwilioPhoneNumbers(memberId: string): boolean {
  const perms = appSkillPermissions(memberId, "twilio");
  if (!perms) return false;
  return (
    perms.tools.includes("twilio.numbers") ||
    perms.procedures.includes("twilio.list-phone-numbers")
  );
}

export function memberCanListTwilioMessages(memberId: string): boolean {
  const perms = appSkillPermissions(memberId, "twilio");
  if (!perms) return false;
  return (
    perms.tools.includes("twilio.sms") ||
    perms.procedures.includes("twilio.list-recent-messages")
  );
}

/** True when the user is asking for a direct list of Twilio phone numbers. */
export function wantsTwilioPhoneNumberList(message: string): boolean {
  const text = message.trim().toLowerCase();
  if (!text || text.includes("\n") || text.length > 200) return false;
  if (/\b(send|call|dial|buy|purchase|release|delete|remove|configure|update|edit)\b/.test(text)) {
    return false;
  }
  if (!/\btwilio\b/.test(text) || !/\b((?:phone|mobile)\s+)?numbers?\b/.test(text)) {
    return false;
  }
  return (
    READ_LIST_VERB_RE.test(text) ||
    /^(?:our\s+|my\s+)?twilio\s+(?:(?:phone|mobile)\s+)?numbers?\??$/.test(text)
  );
}

/** True when the user is asking for a direct list of recent Twilio SMS messages. */
export function wantsTwilioMessageList(message: string): boolean {
  const text = message.trim().toLowerCase();
  if (!text || text.includes("\n") || text.length > 200) return false;
  if (/\b(send|reply|compose|draft|delete|remove|call|dial)\b/.test(text)) return false;
  if (!/\btwilio\b/.test(text) || !/\b(sms|messages?|texts?)\b/.test(text)) return false;
  return (
    /\b(list|show|get|fetch|check|read|recent|latest|what|which|how many|view|see)\b/.test(text) ||
    /^(?:our\s+|my\s+|recent\s+)?twilio\s+(?:sms|messages?|texts?)\??$/.test(text)
  );
}

export async function tryHostTwilioFetch(
  memberId: string,
  userMessage: string,
): Promise<{ reply: string; agentId: string } | null> {
  if (wantsTwilioPhoneNumberList(userMessage)) {
    const actor = resolveCapabilityActor(memberId, memberCanListTwilioPhoneNumbers);
    if (!actor) {
      return {
        reply:
          "Twilio phone number list is not enabled for you or anyone on your Delegation roster. Enable `twilio.numbers` / `twilio.list-phone-numbers` on Apps.",
        agentId: "host:twilio_list_numbers",
      };
    }
    try {
      const numbers = await listTwilioPhoneNumbers({ limit: 50 });
      logDelegation(memberId, actor.actorId, actor.delegatedFrom, "twilio_list_numbers", {
        count: numbers.length,
      });
      appendMemberLog(memberId, {
        level: "action",
        source: "twilio.numbers",
        message: `Listed ${numbers.length} Twilio phone numbers`,
        details: {
          count: numbers.length,
          actor_id: actor.actorId,
          delegated: Boolean(actor.delegatedFrom),
        },
      });
      const body = numbers.length
        ? `Twilio phone numbers: ${numbers.length}\n${formatTwilioPhoneNumbers(numbers)}`
        : "No Twilio phone numbers found on this account.";
      return {
        reply: `${formatDelegationPrefix(actor.actorId, actor.delegatedFrom)}${body}`,
        agentId: "host:twilio_list_numbers",
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      appendMemberLog(memberId, {
        level: "error",
        source: "twilio.numbers",
        message,
      });
      return {
        reply: `Could not list Twilio phone numbers: ${message}`,
        agentId: "host:twilio_list_numbers",
      };
    }
  }

  if (wantsTwilioMessageList(userMessage)) {
    const actor = resolveCapabilityActor(memberId, memberCanListTwilioMessages);
    if (!actor) {
      return {
        reply:
          "Twilio message list is not enabled for you or anyone on your Delegation roster. Enable `twilio.sms` / `twilio.list-recent-messages` on Apps.",
        agentId: "host:twilio_list_messages",
      };
    }
    try {
      const messages = await listTwilioMessages({ limit: 20 });
      logDelegation(memberId, actor.actorId, actor.delegatedFrom, "twilio_list_messages", {
        count: messages.length,
      });
      appendMemberLog(memberId, {
        level: "action",
        source: "twilio.messages",
        message: `Listed ${messages.length} recent Twilio SMS messages`,
        details: {
          count: messages.length,
          actor_id: actor.actorId,
          delegated: Boolean(actor.delegatedFrom),
        },
      });
      const body = messages.length
        ? `Recent Twilio SMS messages: ${messages.length}\n${formatTwilioMessages(messages)}`
        : "No Twilio SMS messages found.";
      return {
        reply: `${formatDelegationPrefix(actor.actorId, actor.delegatedFrom)}${body}`,
        agentId: "host:twilio_list_messages",
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      appendMemberLog(memberId, {
        level: "error",
        source: "twilio.messages",
        message,
      });
      return {
        reply: `Could not list Twilio SMS messages: ${message}`,
        agentId: "host:twilio_list_messages",
      };
    }
  }

  return null;
}


export async function tryHostChat(args: HostChatArgs): Promise<HostChatResult | null> {
  return tryHostTwilioFetch(args.memberId, args.message);
}

export function memberContextLines(memberId: string): string[] {
  const app = appSkillPermissions(memberId, "twilio");
  if (!app) return [];
  const secrets = getSecretStatus();
  if (!secrets.TWILIO_ACCOUNT_SID || !secrets.TWILIO_AUTH_TOKEN) {
    return [
      "- Twilio is assigned, but TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN are not configured in Team Settings → Apps → Twilio.",
    ];
  }
  const num = secrets.TWILIO_PHONE_NUMBER_VALUE;
  return [
    `- Twilio mobile number app is connected${num ? ` (default mobile number: ${num})` : " (no default TWILIO_PHONE_NUMBER set yet)"}.`,
  ];
}

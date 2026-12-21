import {
  listSlackChannels,
  listSlackUserPresence,
  listSlackUsers,
  lookupSlackUserByEmail,
  matchSlackUsersByName,
  openSlackDm,
  postSlackMessage,
  type SlackUser,
} from "./slack.js";
import { appendMemberLog } from "../../../../bot/lib/member-logs.js";
import { getMemberDetail, readMember } from "../../../../bot/lib/team.js";
import {
  formatDelegationPrefix,
  logDelegation,
  memberAssignedApp,
  resolveCapabilityActor,
} from "../../../../bot/lib/member-chat-support.js";
import type { HostChatArgs, HostChatHistoryMessage, HostChatResult } from "../../../../bot/lib/app-plugin.js";

const SLACK_SEND_TOOLS = new Set(["slack.chat.postMessage", "slack.chat"]);
const SLACK_SEND_PROCEDURES = new Set(["slack.send-channel-message", "slack.send-direct-message"]);
const SLACK_USER_LIST_TOOLS = new Set(["slack.users.list"]);
const SLACK_USER_EMAIL_TOOLS = new Set(["slack.users.lookupByEmail"]);
const SLACK_LOOKUP_PROCEDURES = new Set(["slack.lookup-user", "slack.list-users"]);
const SLACK_PRESENCE_TOOLS = new Set(["slack.users.getPresence"]);
const SLACK_PRESENCE_PROCEDURES = new Set(["slack.check-user-presence"]);
const SLACK_CHANNEL_LIST_TOOLS = new Set(["slack.conversations.list"]);
const SLACK_CHANNEL_LIST_PROCEDURES = new Set(["slack.list-channels"]);
const SLACK_HISTORY_TOOLS = new Set(["slack.conversations.history"]);
const SLACK_DM_TOOLS = new Set(["slack.conversations.open"]);
const SLACK_DM_PROCEDURES = new Set(["slack.send-direct-message"]);
function slackSkillPermissions(memberId: string): {
  tools: string[];
  procedures: string[];
} | null {
  const app = memberAssignedApp(memberId, "slack");
  if (!app) return null;
  return {
    tools: app.assignment?.permissions?.tools || [],
    procedures: app.assignment?.permissions?.procedures || [],
  };
}

function memberHasSlackCapability(
  memberId: string,
  tools: Set<string>,
  procedures: Set<string> = new Set(),
): boolean {
  const perms = slackSkillPermissions(memberId);
  if (!perms) return false;
  return (
    perms.tools.some((t) => tools.has(t)) ||
    perms.procedures.some((p) => procedures.has(p))
  );
}

export function memberCanSendSlack(memberId: string): boolean {
  return memberHasSlackCapability(memberId, SLACK_SEND_TOOLS, SLACK_SEND_PROCEDURES);
}

export function memberCanLookupSlackUsers(memberId: string): boolean {
  return memberHasSlackCapability(
    memberId,
    new Set([...SLACK_USER_LIST_TOOLS, ...SLACK_USER_EMAIL_TOOLS]),
    SLACK_LOOKUP_PROCEDURES,
  );
}

export function memberCanCheckSlackPresence(memberId: string): boolean {
  return memberHasSlackCapability(
    memberId,
    SLACK_PRESENCE_TOOLS,
    SLACK_PRESENCE_PROCEDURES,
  );
}

export function memberCanListSlackChannels(memberId: string): boolean {
  return memberHasSlackCapability(
    memberId,
    SLACK_CHANNEL_LIST_TOOLS,
    SLACK_CHANNEL_LIST_PROCEDURES,
  );
}

export function memberCanReadSlackMessages(memberId: string): boolean {
  return memberHasSlackCapability(memberId, SLACK_HISTORY_TOOLS);
}

export function memberCanDmSlack(memberId: string): boolean {
  return (
    memberCanSendSlack(memberId) &&
    (memberHasSlackCapability(memberId, SLACK_DM_TOOLS, SLACK_DM_PROCEDURES) ||
      memberCanLookupSlackUsers(memberId))
  );
}

/** Slack conversation ids are uppercase C/D/G + 8+ chars. Never match names like "chris". */
function isSlackConversationId(value: string): boolean {
  return /^(?:C|D|G)[A-Z0-9]{8,}$/.test(value.trim());
}

function normalizeSlackChannelTarget(raw: string): string | null {
  const value = raw.trim().replace(/^#/, "");
  if (!value) return null;
  if (raw.trim().startsWith("#")) return value;
  if (isSlackConversationId(value)) return value;
  return null;
}

/** Parse common "post/send … to #channel" requests for host-side Slack actuation. */
export function parseSlackSendRequest(
  message: string,
): { channel: string; text: string } | null {
  const trimmed = message.trim();
  // Post "text" to #channel
  const quoted = trimmed.match(
    /(?:post|send|message)\s+[“"‘'](.+?)[”"’']\s+to\s+(?:channel\s+)?(#[A-Za-z0-9_-]+|(?:C|D|G)[A-Z0-9]{8,})\b/i,
  );
  if (quoted) {
    const text = quoted[1].trim();
    const channel = normalizeSlackChannelTarget(quoted[2]);
    if (text && channel) return { channel, text };
  }

  // send message to channel #infrastructure lets move!
  // post to #infrastructure: lets move!
  // Channel ids must stay case-sensitive so "chris" is not treated as C…
  const channelThenText = trimmed.match(
    /(?:post|send|message)(?:\s+(?:a\s+)?message)?(?:\s+to)?(?:\s+channel)?\s+(#[A-Za-z0-9_-]+|(?:C|D|G)[A-Z0-9]{8,})\s*[:\-–]?\s+(.+)/,
  );
  if (channelThenText) {
    const channel = normalizeSlackChannelTarget(channelThenText[1]);
    const text = channelThenText[2].trim();
    if (text && channel) return { channel, text };
  }

  // send hello world to #general
  const textThenChannel = trimmed.match(
    /(?:post|send)\s+(.+?)\s+to\s+(?:channel\s+)?(#[A-Za-z0-9_-]+|(?:C|D|G)[A-Z0-9]{8,})\s*$/,
  );
  if (textThenChannel) {
    const text = textThenChannel[1].trim();
    const channel = normalizeSlackChannelTarget(textThenChannel[2]);
    if (text && channel) return { channel, text };
  }

  return null;
}

/** Parse DM / "message Sarah …" style requests (person, not #channel). */
export function parseSlackDmRequest(
  message: string,
): { who: string; text: string } | null {
  const trimmed = message.trim();
  if (/#[A-Za-z0-9_-]+/.test(trimmed)) return null;
  if (parseSlackSendRequest(trimmed)) return null;
  if (parseSlackShareRequest(trimmed)) return null;

  const patterns = [
    // send chris a dm. say whats up!
    /^(?:send|post)\s+(?:to\s+)?([^\s]+)\s+(?:a\s+)?(?:dm|direct message)\s*[.\-–:]?\s*(.+)$/i,
    // send dm to chris: hello / send message to chris hello
    /^(?:send|post)\s+(?:a\s+)?(?:dm|direct message|message)\s+to\s+([^\s:]+)\s*[:\-–]?\s*(.+)$/i,
    // dm chris: hello / message Sarah hello
    /^(?:dm|message|msg)\s+(?:to\s+)?([^\s:]+)\s*[:\-–]\s*(.+)$/i,
    /^(?:dm|message|msg)\s+(?:to\s+)?([^\s]+)\s+(.+)$/i,
  ];
  for (const pattern of patterns) {
    const match = trimmed.match(pattern);
    if (!match) continue;
    const who = match[1].trim().replace(/^@/, "");
    const text = match[2].trim().replace(/^\.\s*/, "");
    if (!who || !text) continue;
    if (/^(channel|channels|a|an|the|dm|message)$/i.test(who)) continue;
    if (isSlackConversationId(who)) continue;
    return { who, text };
  }
  return null;
}

/**
 * Parse "share/send … with/to NAME over slack" (text may be implied from the prior assistant reply).
 * Examples: share with Chris over slack | send the summary to chris over slack
 */
export function parseSlackShareRequest(
  message: string,
): { who: string; topic: string | null; text: string | null } | null {
  const trimmed = message.trim();
  if (/#[A-Za-z0-9_-]+/.test(trimmed)) return null;
  if (parseSlackSendRequest(trimmed)) return null;

  // Typo form: send to open tickets to chris over slack
  const doubleTo = trimmed.match(
    /^(?:share|send)\s+to\s+(.+?)\s+to\s+([A-Za-z0-9._@+-]+)\s+(?:over|on|via|in)\s+slack(?:\s*[:\-–]\s*(.+))?$/i,
  );
  if (doubleTo) {
    const topic = doubleTo[1].trim();
    const who = doubleTo[2].trim().replace(/^@/, "");
    const text = (doubleTo[3] || "").trim() || null;
    if (who && !/^(channel|channels|slack|a|an|the)$/i.test(who)) {
      return { who, topic: topic || null, text };
    }
  }

  const share = trimmed.match(
    /^(?:share|send)(?:\s+(.+?))?\s+(?:with|to)\s+([A-Za-z0-9._@+-]+)\s+(?:over|on|via|in)\s+slack(?:\s*[:\-–]\s*(.+))?$/i,
  );
  if (!share) return null;
  const topic = (share[1] || "").trim() || null;
  const who = share[2].trim().replace(/^@/, "");
  const text = (share[3] || "").trim() || null;
  if (!who || /^(channel|channels|slack|a|an|the)$/i.test(who)) return null;
  if (topic && /^(a|an|the|message|dm|direct message)$/i.test(topic)) {
    return { who, topic: null, text };
  }
  return { who, topic, text };
}

function formatSlackMessageAsMember(memberId: string, text: string): string {
  const detail = getMemberDetail(memberId);
  const speaker = (detail.member.name || detail.member.id || memberId).trim();
  const body = text.trim();
  // Avoid double-prefixing if the text already leads with the member name.
  const alreadyLabeled = new RegExp(
    `^\\*?${speaker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\*?:`,
    "i",
  );
  if (alreadyLabeled.test(body)) return body;
  return `*${speaker}:* ${body}`;
}

function formatSlackUserLabel(user: SlackUser): string {
  const name = user.display_name || user.real_name || user.name || user.id;
  return `${name} (${user.id})`;
}

async function resolveSlackUser(
  memberId: string,
  who: string,
): Promise<SlackUser | { error: string }> {
  const perms = slackSkillPermissions(memberId);
  if (!perms) return { error: "Slack is not connected for this member." };

  const canEmail = perms.tools.some((t) => SLACK_USER_EMAIL_TOOLS.has(t));
  const canList =
    perms.tools.some((t) => SLACK_USER_LIST_TOOLS.has(t)) ||
    perms.procedures.some((p) => SLACK_LOOKUP_PROCEDURES.has(p));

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
    if (!canEmail) {
      return {
        error:
          "Email lookup is not enabled. Enable `slack.users.lookupByEmail` on Apps, or pass a Slack user id (`U…`).",
      };
    }
    return lookupSlackUserByEmail(who);
  }

  if (!canList) {
    return {
      error:
        "User lookup by name is not enabled. Enable `slack.users.list` (or `slack.lookup-user`) on Apps, pass an email with `slack.users.lookupByEmail`, or provide a Slack user id (`U…`).",
    };
  }

  const matches = matchSlackUsersByName(await listSlackUsers(), who);
  if (!matches.length) {
    return { error: `No Slack user matched "${who}".` };
  }
  if (matches.length > 1) {
    const options = matches
      .slice(0, 8)
      .map((u) => formatSlackUserLabel(u))
      .join("; ");
    return {
      error: `Multiple Slack users matched "${who}": ${options}. Retry with a user id or email.`,
    };
  }
  return matches[0];
}

/** True when the user is asking to list workspace channels. */
export function wantsSlackChannelList(message: string): boolean {
  const text = message.trim().toLowerCase();
  if (!text || text.includes("\n") || text.length > 200) return false;
  if (
    /\b(what|which|list|show|pull|get|fetch|how many)\b/.test(text) &&
    /\bchannels?\b/.test(text)
  ) {
    return true;
  }
  return /^(channels?)\??$/.test(text);
}

/** True when the user is asking to list/count workspace members. */
export function wantsSlackUserList(message: string): boolean {
  const text = message.trim().toLowerCase();
  if (!text || text.includes("\n") || text.length > 200) return false;
  if (wantsSlackPresence(text) || wantsSlackChannelList(text)) return false;
  if (
    /\b(how many|list|show|pull|get|fetch|who are|who'?s in)\b/.test(text) &&
    /\b(users?|members?|people|roster|workspace)\b/.test(text)
  ) {
    return true;
  }
  return /^(users?|members?|roster)\??$/.test(text);
}

/** True when the user is asking who is online / active. */
export function wantsSlackPresence(message: string): boolean {
  const text = message.trim().toLowerCase();
  if (!text || text.includes("\n") || text.length > 200) return false;
  if (
    /\b(who'?s|whose|who is|who are)\b/.test(text) &&
    /\b(online|active|around|available|here)\b/.test(text)
  ) {
    return true;
  }
  return (
    /\b(online|presence|availability)\b/.test(text) &&
    /\b(users?|members?|people|who|whose)\b/.test(text)
  );
}

function formatSlackUserRoster(users: SlackUser[]): string {
  if (!users.length) return "No active human Slack users found.";
  const lines = users.map((user, index) => {
    const label = user.display_name || user.real_name || user.name || user.id;
    const email = user.email ? ` · ${user.email}` : "";
    return `${index + 1}. ${label} (${user.id})${email}`;
  });
  return `Slack workspace users: ${users.length}\n${lines.join("\n")}`;
}

export async function tryHostSlackChannelList(
  memberId: string,
  userMessage: string,
): Promise<{ reply: string; agentId: string } | null> {
  if (!wantsSlackChannelList(userMessage)) return null;
  const actor = resolveCapabilityActor(memberId, memberCanListSlackChannels);
  if (!actor) {
    return {
      reply:
        "Slack channel list is not enabled for you or anyone on your Delegation roster. Enable `slack.conversations.list` / `slack.list-channels` on Apps (or grant a Slack-capable delegate).",
      agentId: "host:list_slack_channels",
    };
  }

  try {
    const channels = await listSlackChannels();
    const lines = channels.map((channel, index) => {
      const visibility = channel.is_private ? "private" : "public";
      const member = channel.is_member ? "joined" : "not joined";
      const members =
        channel.num_members != null ? ` · ${channel.num_members} members` : "";
      return `${index + 1}. #${channel.name} (${channel.id}) · ${visibility} · ${member}${members}`;
    });
    logDelegation(memberId, actor.actorId, actor.delegatedFrom, "list_slack_channels", {
      count: channels.length,
    });
    appendMemberLog(memberId, {
      level: "action",
      source: "slack.channels",
      message: `Listed ${channels.length} Slack channels`,
      details: {
        count: channels.length,
        actor_id: actor.actorId,
        delegated: Boolean(actor.delegatedFrom),
      },
    });
    const body = channels.length
      ? `Slack channels: ${channels.length}\n${lines.join("\n")}`
      : "No channels returned. The bot may lack `channels:read` / `groups:read`, or there are no visible channels.";
    return {
      reply: `${formatDelegationPrefix(actor.actorId, actor.delegatedFrom)}${body}`,
      agentId: "host:list_slack_channels",
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    appendMemberLog(memberId, {
      level: "error",
      source: "slack.channels",
      message,
    });
    const scopeHint = /missing_scope/i.test(message)
      ? " Add `channels:read` (and `groups:read` for private channels) to the Slack bot token, then reinstall the app."
      : "";
    return {
      reply: `Could not list Slack channels: ${message}.${scopeHint}`,
      agentId: "host:list_slack_channels",
    };
  }
}

export async function tryHostSlackPresence(
  memberId: string,
  userMessage: string,
): Promise<{ reply: string; agentId: string } | null> {
  if (!wantsSlackPresence(userMessage)) return null;
  const actor = resolveCapabilityActor(
    memberId,
    (id) => memberCanCheckSlackPresence(id) && memberCanLookupSlackUsers(id),
  );
  if (!actor) {
    return {
      reply:
        "Slack presence is not enabled for you or anyone on your Delegation roster. Enable `slack.users.getPresence` + `slack.users.list` on Apps (or grant a Slack-capable delegate).",
      agentId: "host:slack_presence",
    };
  }

  try {
    const presence = await listSlackUserPresence();
    const online = presence.filter((row) => row.presence === "active");
    const away = presence.filter((row) => row.presence !== "active");
    const formatRow = (row: (typeof presence)[number]) => {
      const label =
        row.user.display_name || row.user.real_name || row.user.name || row.user.id;
      return `- ${label} (${row.user.id}) · ${row.presence}`;
    };
    const body = [
      `Slack presence: ${online.length} online / ${presence.length} checked`,
      online.length ? `Online:\n${online.map(formatRow).join("\n")}` : "Online: none",
      away.length ? `Away/other:\n${away.map(formatRow).join("\n")}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    logDelegation(memberId, actor.actorId, actor.delegatedFrom, "slack_presence", {
      online: online.length,
      total: presence.length,
    });
    appendMemberLog(memberId, {
      level: "action",
      source: "slack.users",
      message: `Checked presence for ${presence.length} Slack users`,
      details: {
        online: online.length,
        total: presence.length,
        actor_id: actor.actorId,
        delegated: Boolean(actor.delegatedFrom),
      },
    });
    return {
      reply: `${formatDelegationPrefix(actor.actorId, actor.delegatedFrom)}${body}`,
      agentId: "host:slack_presence",
    };
  } catch (err) {
    appendMemberLog(memberId, {
      level: "error",
      source: "slack.users",
      message: err instanceof Error ? err.message : String(err),
    });
    return {
      reply: `Could not check Slack presence: ${
        err instanceof Error ? err.message : String(err)
      }`,
      agentId: "host:slack_presence",
    };
  }
}

export async function tryHostSlackUserList(
  memberId: string,
  userMessage: string,
): Promise<{ reply: string; agentId: string } | null> {
  if (!wantsSlackUserList(userMessage)) return null;
  const actor = resolveCapabilityActor(memberId, (id) => {
    if (!memberCanLookupSlackUsers(id)) return false;
    const perms = slackSkillPermissions(id);
    return (
      !!perms &&
      (perms.tools.some((t) => SLACK_USER_LIST_TOOLS.has(t)) ||
        perms.procedures.some((p) => SLACK_LOOKUP_PROCEDURES.has(p)))
    );
  });
  if (!actor) {
    return {
      reply:
        "Slack user list is not enabled for you or anyone on your Delegation roster. Enable `slack.users.list` / `slack.list-users` on Apps (or grant a Slack-capable delegate).",
      agentId: "host:list_slack_users",
    };
  }

  try {
    const users = await listSlackUsers();
    logDelegation(memberId, actor.actorId, actor.delegatedFrom, "list_slack_users", {
      count: users.length,
    });
    appendMemberLog(memberId, {
      level: "action",
      source: "slack.users",
      message: `Listed ${users.length} Slack users`,
      details: {
        count: users.length,
        user_ids: users.map((u) => u.id).slice(0, 50),
        actor_id: actor.actorId,
        delegated: Boolean(actor.delegatedFrom),
      },
    });
    return {
      reply: `${formatDelegationPrefix(actor.actorId, actor.delegatedFrom)}${formatSlackUserRoster(users)}`,
      agentId: "host:list_slack_users",
    };
  } catch (err) {
    appendMemberLog(memberId, {
      level: "error",
      source: "slack.users",
      message: err instanceof Error ? err.message : String(err),
    });
    return {
      reply: `Could not list Slack users: ${
        err instanceof Error ? err.message : String(err)
      }`,
      agentId: "host:list_slack_users",
    };
  }
}

function lastAssistantText(history: HostChatHistoryMessage[]): string | null {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const msg = history[i];
    if (msg.role !== "assistant") continue;
    const text = msg.content.trim();
    if (text) return text.slice(0, 3500);
  }
  return null;
}

async function resolveSlackShareText(args: {
  explicitText: string | null;
  history: HostChatHistoryMessage[];
}): Promise<{ text: string } | { error: string }> {
  if (args.explicitText) return { text: args.explicitText };

  const fromHistory = lastAssistantText(args.history);
  if (fromHistory) return { text: fromHistory };
  return {
    error:
      "Nothing to share yet. Look up the data with your assigned tools first, or include the message text to send.",
  };
}

export async function tryHostSlackSend(
  memberId: string,
  userMessage: string,
  history: HostChatHistoryMessage[] = [],
): Promise<{ reply: string; agentId: string } | null> {
  const channelIntent = parseSlackSendRequest(userMessage);
  const shareIntent = !channelIntent ? parseSlackShareRequest(userMessage) : null;
  const dmIntent =
    !channelIntent && !shareIntent ? parseSlackDmRequest(userMessage) : null;
  if (!channelIntent && !shareIntent && !dmIntent) return null;

  const sendActor = resolveCapabilityActor(memberId, memberCanSendSlack);
  if (!sendActor) {
    return {
      reply:
        "Slack send is not enabled for you or anyone on your Delegation roster. Enable Slack Support Ops on Apps, or grant Members permission to a Slack-capable member.",
      agentId: "host:send_slack_message",
    };
  }

  if (channelIntent) {
    try {
      const result = await postSlackMessage({
        channel: channelIntent.channel,
        text: formatSlackMessageAsMember(memberId, channelIntent.text),
      });
      const channelLabel = result.channel.startsWith("C")
        ? result.channel
        : `#${result.channel}`;
      logDelegation(memberId, sendActor.actorId, sendActor.delegatedFrom, "slack_channel_send", {
        channel: result.channel,
      });
      appendMemberLog(memberId, {
        level: "action",
        source: "slack.outbound",
        message: `Host Slack send to ${channelLabel}`,
        details: {
          channel: result.channel,
          ts: result.ts,
          text: result.text.slice(0, 500),
          actor_id: sendActor.actorId,
          delegated: Boolean(sendActor.delegatedFrom),
        },
      });
      return {
        reply: `${formatDelegationPrefix(sendActor.actorId, sendActor.delegatedFrom)}Posted to ${channelLabel}: "${result.text}"${
          result.ts ? ` (ts ${result.ts})` : ""
        }.`,
        agentId: "host:send_slack_message",
      };
    } catch (err) {
      appendMemberLog(memberId, {
        level: "error",
        source: "slack.outbound",
        message: err instanceof Error ? err.message : String(err),
        details: { channel: channelIntent.channel, text: channelIntent.text.slice(0, 500) },
      });
      return {
        reply: `Could not post to Slack: ${
          err instanceof Error ? err.message : String(err)
        }`,
        agentId: "host:send_slack_message",
      };
    }
  }

  const who = shareIntent?.who || dmIntent?.who;
  if (!who) return null;

  let text: string;
  if (shareIntent) {
    const resolvedText = await resolveSlackShareText({
      explicitText: shareIntent.text,
      history,
    });
    if ("error" in resolvedText) {
      return { reply: resolvedText.error, agentId: "host:send_slack_message" };
    }
    text = resolvedText.text;
  } else {
    text = dmIntent!.text;
  }

  const lookupActor =
    resolveCapabilityActor(memberId, memberCanLookupSlackUsers) || sendActor;
  if (
    !/^U[A-Z0-9]+$/i.test(who) &&
    !memberCanLookupSlackUsers(lookupActor.actorId) &&
    !memberCanDmSlack(sendActor.actorId)
  ) {
    return {
      reply:
        "I can send Slack messages via a delegate, but user lookup is not enabled for them. Enable `slack.users.list` / `lookupByEmail`, or pass a `U…` user id.",
      agentId: "host:send_slack_message",
    };
  }

  try {
    const resolved = await resolveSlackUser(lookupActor.actorId, who);
    if ("error" in resolved) {
      appendMemberLog(memberId, {
        level: "error",
        source: "slack.outbound",
        message: resolved.error,
        details: { who, text: text.slice(0, 500) },
      });
      return { reply: resolved.error, agentId: "host:send_slack_message" };
    }

    const canOpenDm = memberHasSlackCapability(
      sendActor.actorId,
      SLACK_DM_TOOLS,
      SLACK_DM_PROCEDURES,
    );
    const destination = canOpenDm
      ? (await openSlackDm(resolved.id)).channel
      : resolved.id;
    const result = await postSlackMessage({
      channel: destination,
      text: formatSlackMessageAsMember(memberId, text),
    });
    // Bind inbound DMs to the Slack-capable actor so replies reach the right member.
    const { bindSlackDirectMessage } = await import("./slack-inbound.js");
    bindSlackDirectMessage({
      memberId: sendActor.actorId,
      channel: result.channel,
    });
    logDelegation(memberId, sendActor.actorId, sendActor.delegatedFrom, "slack_dm", {
      user_id: resolved.id,
      channel: result.channel,
    });
    appendMemberLog(memberId, {
      level: "action",
      source: "slack.outbound",
      message: `Host Slack DM to ${formatSlackUserLabel(resolved)}`,
      details: {
        user_id: resolved.id,
        channel: result.channel,
        ts: result.ts,
        text: result.text.slice(0, 500),
        actor_id: sendActor.actorId,
        delegated: Boolean(sendActor.delegatedFrom),
      },
    });
    return {
      reply: `${formatDelegationPrefix(sendActor.actorId, sendActor.delegatedFrom)}Sent DM to ${formatSlackUserLabel(resolved)}: "${result.text.slice(0, 400)}${
        result.text.length > 400 ? "…" : ""
      }"${result.ts ? ` (ts ${result.ts})` : ""}.`,
      agentId: "host:send_slack_message",
    };
  } catch (err) {
    appendMemberLog(memberId, {
      level: "error",
      source: "slack.outbound",
      message: err instanceof Error ? err.message : String(err),
      details: { who, text: text.slice(0, 500) },
    });
    return {
      reply: `Could not send Slack DM: ${
        err instanceof Error ? err.message : String(err)
      }`,
      agentId: "host:send_slack_message",
    };
  }
}


export async function tryHostChat(args: HostChatArgs): Promise<HostChatResult | null> {
  return (
    (await tryHostSlackPresence(args.memberId, args.message)) ??
    (await tryHostSlackChannelList(args.memberId, args.message)) ??
    (await tryHostSlackUserList(args.memberId, args.message)) ??
    (await tryHostSlackSend(args.memberId, args.message, args.history as HostChatHistoryMessage[]))
  );
}

export function memberContextLines(memberId: string): string[] {
  const lines: string[] = [];
  const slackSend = resolveCapabilityActor(memberId, memberCanSendSlack);
  if (slackSend && !slackSend.delegatedFrom) {
    lines.push(
      "- Slack channel send is enabled for you (host-executed).",
      '- Clear requests like `Post "message" to #channel` are posted by the host; confirm only after a successful host result in the conversation.',
      "- Do not invent Slack delivery confirmations.",
    );
  } else if (slackSend?.delegatedFrom) {
    const peer = readMember(slackSend.actorId);
    lines.push(
      `- Slack send is not on your Apps page, but the host auto-delegates Slack posts/DMs to ${peer.name} (${peer.id}) from your Delegation roster.`,
      "- Do not say Slack is unavailable when that delegate is listed; the host handles the send.",
      "- Do not invent Slack delivery confirmations.",
    );
  } else {
    lines.push(
      "- Slack send is not enabled for you, and no Delegation roster peer has Slack. Enable Slack Support Ops on Apps or grant a Slack-capable delegate.",
    );
  }
  const lookup = resolveCapabilityActor(memberId, memberCanLookupSlackUsers);
  if (lookup && !lookup.delegatedFrom) {
    lines.push(
      "- Slack user lookup/list is enabled (host-executed via users.list / users.lookupByEmail).",
      "- Questions like `how many users`, `list users`, or `pull users` are answered by the host before you reply; use that roster as fact.",
      "- For `message Sarah …` or email DMs, the host resolves the person when those tools are enabled; use the host result.",
    );
  } else if (lookup?.delegatedFrom) {
    const peer = readMember(lookup.actorId);
    lines.push(`- Slack user lookup is auto-delegated to ${peer.name} (${peer.id}) when needed.`);
  } else {
    lines.push(
      "- Slack user lookup is not enabled for you or your delegates. Enable `slack.users.list` / `lookupByEmail` or ask for a `U…` user id.",
    );
  }
  const presence = resolveCapabilityActor(
    memberId,
    (id) => memberCanCheckSlackPresence(id) && memberCanLookupSlackUsers(id),
  );
  if (presence && !presence.delegatedFrom) {
    lines.push(
      "- Slack presence is enabled (host-executed). Questions like `who's online?` are answered by the host before you reply; use that result as fact.",
    );
  } else if (presence?.delegatedFrom) {
    const peer = readMember(presence.actorId);
    lines.push(`- Slack presence checks are auto-delegated to ${peer.name} (${peer.id}).`);
  } else {
    lines.push("- Slack presence is not enabled for you or your delegates.");
  }
  const dm = resolveCapabilityActor(memberId, memberCanDmSlack);
  if (dm) {
    lines.push(
      "- Slack DMs / share-over-Slack requests are host-executed (directly or via a roster delegate). Use the host result; do not claim you cannot DM when a capable delegate is listed.",
    );
  }
  const history = resolveCapabilityActor(memberId, memberCanReadSlackMessages);
  if (history && !history.delegatedFrom) {
    lines.push(
      "- Slack channel history read is enabled: call `slack_read_messages` to inspect recent messages/threads before summarizing Slack updates. Omit `channel` to read every joined channel.",
      "- If `slack_read_messages` reports the bot is not in a channel, say so and suggest inviting the bot rather than inventing updates.",
    );
  } else if (history?.delegatedFrom) {
    const peer = readMember(history.actorId);
    lines.push(
      `- Slack channel history is not on your Apps page, but can be delegated to ${peer.name} (${peer.id}).`,
    );
  } else {
    lines.push(
      "- Slack channel history read is not enabled. Enable `slack.conversations.history` on Apps to summarize Slack messages.",
    );
  }
  return lines;
}

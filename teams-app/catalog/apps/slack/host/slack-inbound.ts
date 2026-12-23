import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createChat, getChat, listChats, sendChatMessage } from "../../../../bot/lib/member-chat.js";
import { appendMemberLog } from "../../../../bot/lib/member-logs.js";
import { listMembers, readMember } from "../../../../bot/lib/team.js";
import { resolveSecret } from "../../../../bot/lib/team-settings.js";
import { ensureMemberWorkspace, listTeamIds, teamPaths, withTeam } from "../../../../bot/lib/paths.js";
import {
  downloadSlackFiles,
  postSlackMessage,
  type SlackDownloadedFile,
  type SlackFileRef,
} from "./slack.js";

type SlackEvent = {
  type?: string;
  user?: string;
  text?: string;
  channel?: string;
  ts?: string;
  thread_ts?: string;
  bot_id?: string;
  subtype?: string;
  files?: SlackFileRef[];
};

type SocketEnvelope = {
  envelope_id?: string;
  type?: string;
  payload?: {
    event?: SlackEvent;
    type?: string;
  };
};

type ThreadBinding = {
  member_id: string;
  chat_id: string;
  channel: string;
  thread_ts: string;
  updated_at: string;
};

const startedTeams = new Set<string>();
const recentEventIds = new Map<string, number>();

export type SlackInboundHealth = {
  teamId: string;
  /** ok = green, warn = amber (connected but missing capability), down = red */
  level: "ok" | "warn" | "down";
  ok: boolean;
  connected: boolean;
  hasBotToken: boolean;
  hasAppToken: boolean;
  botUserId: string | null;
  lastHelloAt: string | null;
  lastEventAt: string | null;
  lastError: string | null;
  filesRead: boolean | null;
  filesWrite: boolean | null;
  detail: string;
};

type SlackInboundRuntime = {
  connected: boolean;
  botUserId: string | null;
  lastHelloAt: string | null;
  lastEventAt: string | null;
  lastError: string | null;
  filesRead: boolean | null;
  filesWrite: boolean | null;
  filesReadCheckedAt: number | null;
};

const inboundRuntime = new Map<string, SlackInboundRuntime>();

function nowIso(): string {
  return new Date().toISOString();
}

function ensureRuntime(teamId: string): SlackInboundRuntime {
  let state = inboundRuntime.get(teamId);
  if (!state) {
    state = {
      connected: false,
      botUserId: null,
      lastHelloAt: null,
      lastEventAt: null,
      lastError: null,
      filesRead: null,
      filesWrite: null,
      filesReadCheckedAt: null,
    };
    inboundRuntime.set(teamId, state);
  }
  return state;
}

function setInboundConnected(teamId: string, connected: boolean, error?: string | null): void {
  const state = ensureRuntime(teamId);
  state.connected = connected;
  if (error !== undefined) state.lastError = error;
  if (connected) state.lastError = null;
}

async function probeFilesReadScope(botToken: string): Promise<boolean> {
  try {
    const res = await fetch("https://slack.com/api/files.list?count=1", {
      headers: { authorization: `Bearer ${botToken}` },
    });
    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (data.ok) return true;
    if (data.error === "missing_scope") return false;
    // Other errors (e.g. not_allowed) still mean the scope was accepted enough to authorize.
    return data.error !== "missing_scope";
  } catch {
    return false;
  }
}

async function probeSlackBotScopes(botToken: string): Promise<Set<string> | null> {
  try {
    const res = await fetch("https://slack.com/api/auth.test", {
      method: "POST",
      headers: {
        authorization: `Bearer ${botToken}`,
        "content-type": "application/json; charset=utf-8",
      },
      body: "{}",
    });
    const raw = res.headers.get("x-oauth-scopes");
    if (!raw) return null;
    return new Set(
      raw
        .split(",")
        .map((scope) => scope.trim())
        .filter(Boolean),
    );
  } catch {
    return null;
  }
}

export async function getSlackInboundHealth(teamId: string): Promise<SlackInboundHealth> {
  return withTeam(teamId, async () => {
    const bot = Boolean(resolveSecret("SLACK_BOT_TOKEN"));
    const app = Boolean(resolveSecret("SLACK_APP_TOKEN"));
    const botToken = resolveSecret("SLACK_BOT_TOKEN");
    const state = ensureRuntime(teamId);

    if (botToken && (state.filesRead == null || !state.filesReadCheckedAt || Date.now() - state.filesReadCheckedAt > 60_000)) {
      const scopes = await probeSlackBotScopes(botToken);
      if (scopes) {
        state.filesRead = scopes.has("files:read");
        state.filesWrite = scopes.has("files:write");
      } else {
        state.filesRead = await probeFilesReadScope(botToken);
        state.filesWrite = null;
      }
      state.filesReadCheckedAt = Date.now();
    }

    let level: SlackInboundHealth["level"] = "down";
    let detail = "Slack is not connected.";

    const missingScopes: string[] = [];
    if (state.filesRead === false) missingScopes.push("files:read");
    if (state.filesWrite === false) missingScopes.push("files:write");

    if (!bot && !app) {
      detail = "Slack tokens are not configured.";
    } else if (!bot) {
      detail = "Missing SLACK_BOT_TOKEN.";
    } else if (!app) {
      detail = "Missing SLACK_APP_TOKEN (Socket Mode).";
    } else if (!state.connected) {
      detail = state.lastError
        ? `Socket Mode down: ${state.lastError}`
        : "Socket Mode is not connected. Is the Team UI server running?";
    } else if (missingScopes.length) {
      level = "warn";
      const problems: string[] = [];
      if (state.filesRead === false) problems.push("Slack attachments won't download");
      if (state.filesWrite === false) {
        problems.push("generated images/videos won't upload to Slack");
      }
      detail = `Socket Mode connected, but the bot token is missing ${missingScopes.join(" and ")} — ${problems.join("; ")}.`;
    } else {
      level = "ok";
      detail = state.botUserId
        ? `Socket Mode connected as ${state.botUserId}.`
        : "Socket Mode connected.";
    }

    return {
      teamId,
      level,
      ok: level === "ok",
      connected: state.connected,
      hasBotToken: bot,
      hasAppToken: app,
      botUserId: state.botUserId,
      lastHelloAt: state.lastHelloAt,
      lastEventAt: state.lastEventAt,
      lastError: state.lastError,
      filesRead: state.filesRead,
      filesWrite: state.filesWrite,
      detail,
    };
  });
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), "utf8");
  renameSync(tmp, path);
}

function threadBindingPath(channel: string, threadTs: string): string {
  const safe = `${channel}_${threadTs}`.replace(/[^A-Za-z0-9._-]+/g, "_");
  return join(teamPaths().runtimeRoot, "slack-threads", `${safe}.json`);
}

function readThreadBinding(channel: string, threadTs: string): ThreadBinding | null {
  const path = threadBindingPath(channel, threadTs);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as ThreadBinding;
  } catch {
    return null;
  }
}

function writeThreadBinding(binding: ThreadBinding): void {
  writeJson(threadBindingPath(binding.channel, binding.thread_ts), binding);
}

function rememberEvent(id: string): boolean {
  const now = Date.now();
  for (const [key, at] of recentEventIds) {
    if (now - at > 10 * 60_000) recentEventIds.delete(key);
  }
  if (recentEventIds.has(id)) return false;
  recentEventIds.set(id, now);
  return true;
}

function stripSlackMentions(text: string): string {
  return text
    .replace(/<@[A-Z0-9]+>/gi, " ")
    .replace(/<#[A-Z0-9]+\|([^>]+)>/gi, "#$1")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenizeWords(value: string): string[] {
  return String(value || "")
    .toLowerCase()
    .match(/[a-z0-9]+/g) || [];
}

/** True when every substantial name token appears in the text (allows light plural typos). */
function memberNameMentioned(name: string, text: string): { matched: boolean; span?: string } {
  const nameWords = tokenizeWords(name).filter((w) => w.length >= 3);
  if (!nameWords.length) return { matched: false };
  const textWords = tokenizeWords(text);
  if (!textWords.length) return { matched: false };

  const matchedTextWords: string[] = [];
  for (const nw of nameWords) {
    const stem = nw.replace(/s$/, "");
    const hit = textWords.find((tw) => {
      if (tw === nw) return true;
      const twStem = tw.replace(/s$/, "");
      if (stem.length >= 4 && twStem === stem) return true;
      // "specials" ≈ "specialist"
      if (stem.length >= 5 && (tw.startsWith(stem) || nw.startsWith(twStem))) return true;
      return false;
    });
    if (!hit) return { matched: false };
    matchedTextWords.push(hit);
  }
  return { matched: true, span: matchedTextWords.join(" ") };
}

/** Only match when the text explicitly names a member; no default. */
export function resolveNamedMemberFromSlackText(text: string): {
  memberId: string;
  prompt: string;
} | null {
  const cleaned = stripSlackMentions(text);
  if (!cleaned) return null;

  const members = listMembers();
  const ranked = [...members].sort(
    (a, b) => (b.name?.length || 0) - (a.name?.length || 0) || b.id.length - a.id.length,
  );

  const lower = cleaned.toLowerCase();
  for (const member of ranked) {
    const exactNeedles = [member.name, member.id]
      .filter(Boolean)
      .map((v) => String(v).toLowerCase());
    for (const needle of exactNeedles) {
      if (!needle || needle.length < 3) continue;
      const idx = lower.indexOf(needle);
      if (idx < 0) continue;
      const prompt = `${cleaned.slice(0, idx)} ${cleaned.slice(idx + needle.length)}`
        .replace(/\s+/g, " ")
        .trim();
      return {
        memberId: member.id,
        prompt: prompt || cleaned,
      };
    }

    const fuzzy = memberNameMentioned(member.name || "", cleaned);
    if (fuzzy.matched) {
      // Drop the matched name tokens (including plural/typo variants) from the prompt.
      const drop = new Set([
        ...tokenizeWords(member.name || ""),
        ...tokenizeWords(fuzzy.span || ""),
      ]);
      const prompt = tokenizeWords(cleaned)
        .filter((w) => {
          if (drop.has(w)) return false;
          const stem = w.replace(/s$/, "");
          for (const d of drop) {
            const dStem = d.replace(/s$/, "");
            if (stem.length >= 5 && dStem.length >= 5 && (w.startsWith(dStem) || d.startsWith(stem))) {
              return false;
            }
          }
          return true;
        })
        .join(" ")
        .trim();
      return {
        memberId: member.id,
        prompt: prompt || cleaned,
      };
    }
  }
  return null;
}

export function resolveMemberFromSlackText(text: string): {
  memberId: string;
  prompt: string;
} | null {
  const named = resolveNamedMemberFromSlackText(text);
  if (named) return named;

  const cleaned = stripSlackMentions(text);
  if (!cleaned) return null;

  const members = listMembers();
  for (const member of members) {
    const assignedPath = join(
      teamPaths().membersRoot,
      member.id,
      "assigned-skills",
      "slack.yaml",
    );
    if (!existsSync(assignedPath)) continue;
    return { memberId: member.id, prompt: cleaned };
  }

  return members[0] ? { memberId: members[0].id, prompt: cleaned } : null;
}

async function ensureThreadChat(
  memberId: string,
  channel: string,
  threadTs: string,
): Promise<{ chatId: string }> {
  const existing = readThreadBinding(channel, threadTs);
  if (existing?.member_id === memberId && existing.chat_id) {
    try {
      getChat(memberId, existing.chat_id);
      return { chatId: existing.chat_id };
    } catch {
      // recreate below
    }
  }

  const chats = listChats(memberId);
  const chat = chats[0] && chats[0].messages.length === 0 ? chats[0] : createChat(memberId);
  writeThreadBinding({
    member_id: memberId,
    chat_id: chat.id,
    channel,
    thread_ts: threadTs,
    updated_at: new Date().toISOString(),
  });
  return { chatId: chat.id };
}

function isDirectMessageChannel(channel: string): boolean {
  return channel.startsWith("D");
}

/** Flat DM conversations share one binding key (not a Slack thread_ts). */
const DM_ROOT_KEY = "root";

/** Bind an outbound DM so inbound replies continue with the same member/chat. */
export function bindSlackDirectMessage(args: {
  memberId: string;
  channel: string;
  chatId?: string;
}): void {
  if (!isDirectMessageChannel(args.channel)) return;
  const chatId =
    args.chatId ||
    (() => {
      const chats = listChats(args.memberId);
      return chats[0]?.id || createChat(args.memberId).id;
    })();
  writeThreadBinding({
    member_id: args.memberId,
    chat_id: chatId,
    channel: args.channel,
    thread_ts: DM_ROOT_KEY,
    updated_at: new Date().toISOString(),
  });
}

function eventFiles(event: SlackEvent): SlackFileRef[] {
  return Array.isArray(event.files) ? event.files.filter((f) => f && (f.url_private_download || f.url_private)) : [];
}

function promptWithDownloadedFiles(prompt: string, files: SlackDownloadedFile[]): string {
  if (!files.length) return prompt;
  const listing = files
    .map(
      (f) =>
        `- \`${f.relativePath}\` (${f.originalName}, ${f.mimetype}, ${f.bytes} bytes)`,
    )
    .join("\n");
  const intro =
    prompt.trim() ||
    "Please review the attached file(s) from Slack.";
  return `${intro}

Slack attached file(s) were downloaded into your workspace. Open and read them from disk (images included):
${listing}`;
}

async function replyAsMember(args: {
  memberId: string;
  channel: string;
  threadTs: string;
  prompt: string;
  files?: SlackFileRef[];
  /** When false, post as a top-level DM/channel message (no thread_ts). */
  postInThread?: boolean;
}): Promise<void> {
  readMember(args.memberId);
  const postInThread = args.postInThread !== false && args.threadTs !== DM_ROOT_KEY;
  const incomingFiles = args.files || [];
  appendMemberLog(args.memberId, {
    level: "action",
    source: "slack.inbound",
    message: isDirectMessageChannel(args.channel)
      ? "Handling Slack direct message"
      : "Handling Slack thread message",
    details: {
      channel: args.channel,
      thread_ts: args.threadTs,
      prompt: args.prompt.slice(0, 500),
      file_count: incomingFiles.length,
      files: incomingFiles.map((f) => f.name || f.id || "file").slice(0, 10),
    },
  });

  let downloaded: SlackDownloadedFile[] = [];
  if (incomingFiles.length) {
    try {
      downloaded = await downloadSlackFiles({
        files: incomingFiles,
        destDir: ensureMemberWorkspace(args.memberId),
      });
      appendMemberLog(args.memberId, {
        level: "action",
        source: "slack.inbound",
        message: `Downloaded ${downloaded.length} Slack file(s) into workspace`,
        details: {
          paths: downloaded.map((f) => f.relativePath),
        },
      });
    } catch (err) {
      appendMemberLog(args.memberId, {
        level: "error",
        source: "slack.inbound",
        message: err instanceof Error ? err.message : String(err),
        details: { file_count: incomingFiles.length },
      });
      await postSlackMessage({
        channel: args.channel,
        text: `*Team:* I couldn't download the attached file(s): ${
          err instanceof Error ? err.message : String(err)
        }`,
        ...(postInThread ? { thread_ts: args.threadTs } : {}),
      });
      return;
    }
  }

  const prompt = promptWithDownloadedFiles(args.prompt, downloaded);
  const { chatId } = await ensureThreadChat(args.memberId, args.channel, args.threadTs);
  const chat = await sendChatMessage(args.memberId, chatId, prompt);
  const reply = chat.messages[chat.messages.length - 1]?.content?.trim();
  if (!reply) {
    appendMemberLog(args.memberId, {
      level: "error",
      source: "slack.inbound",
      message: "Member produced an empty reply",
      details: { chat_id: chatId },
    });
    return;
  }

  const member = readMember(args.memberId);
  const speaker = member.name || member.id;
  const text = reply.startsWith(`*${speaker}:*`) ? reply : `*${speaker}:* ${reply}`;
  const posted = await postSlackMessage({
    channel: args.channel,
    text,
    memberId: args.memberId,
    ...(postInThread ? { thread_ts: args.threadTs } : {}),
  });
  appendMemberLog(args.memberId, {
    level: "action",
    source: "slack.outbound",
    message: "Posted Slack reply",
    details: {
      channel: posted.channel,
      thread_ts: postInThread ? args.threadTs : null,
      ts: posted.ts,
      text: posted.text.slice(0, 500),
      chat_id: chatId,
    },
  });
}

async function handleSlackEvent(event: SlackEvent, botUserId?: string | null): Promise<void> {
  const files = eventFiles(event);
  if (!event.channel || !event.ts) return;
  if (!event.text && !files.length) return;
  if (event.bot_id || event.subtype === "bot_message") return;
  if (event.subtype && event.subtype !== "file_share") return;

  const eventId = `${event.channel}:${event.ts}`;
  if (!rememberEvent(eventId)) return;

  const isIm = isDirectMessageChannel(event.channel);
  const threadTs = event.thread_ts || (isIm ? DM_ROOT_KEY : event.ts);
  const binding =
    readThreadBinding(event.channel, threadTs) ||
    (isIm && !event.thread_ts ? readThreadBinding(event.channel, DM_ROOT_KEY) : null);

  // Some workspaces deliver channel @mentions as message.* instead of app_mention.
  const mentionsBot =
    Boolean(botUserId) && new RegExp(`<@${botUserId}>`, "i").test(event.text || "");
  const isMention = event.type === "app_mention" || (event.type === "message" && !isIm && mentionsBot);

  // Direct messages to the bot (flat DM or DM thread).
  if (event.type === "message" && isIm) {
    const prompt = stripSlackMentions(event.text || "");
    if (!prompt && !files.length) return;
    const named = resolveNamedMemberFromSlackText(event.text || "");
    const resolved =
      named ||
      (binding
        ? { memberId: binding.member_id, prompt: prompt || "Please review the attached file(s)." }
        : resolveMemberFromSlackText(event.text || "Please review the attached file(s)."));
    if (!resolved) {
      await postSlackMessage({
        channel: event.channel,
        text: "No Slack-enabled member is configured to answer DMs yet.",
      });
      return;
    }
    await replyAsMember({
      memberId: resolved.memberId,
      channel: event.channel,
      threadTs: event.thread_ts || DM_ROOT_KEY,
      prompt: resolved.prompt || prompt || "Please review the attached file(s).",
      files,
      postInThread: Boolean(event.thread_ts),
    });
    return;
  }

  // Thread follow-ups: no @mention required once the thread is bound.
  if (event.type === "message" && event.thread_ts && binding) {
    const prompt = stripSlackMentions(event.text || "");
    if (!prompt && !files.length) return;
    // If they name a different member mid-thread, switch; otherwise keep bound one.
    const named = resolveNamedMemberFromSlackText(event.text || "");
    await replyAsMember({
      memberId: named?.memberId || binding.member_id,
      channel: event.channel,
      threadTs,
      prompt: named?.prompt || prompt || "Please review the attached file(s).",
      files,
    });
    return;
  }

  // Fresh @mentions (or @mention in an unbound thread), including message.* deliveries.
  if (isMention) {
    if (binding && event.thread_ts) {
      const named = resolveNamedMemberFromSlackText(event.text || "");
      const prompt = named?.prompt || stripSlackMentions(event.text || "");
      if (!prompt && !files.length) return;
      await replyAsMember({
        memberId: named?.memberId || binding.member_id,
        channel: event.channel,
        threadTs,
        prompt: prompt || "Please review the attached file(s).",
        files,
      });
      return;
    }

    const resolved = resolveMemberFromSlackText(
      event.text || "Please review the attached file(s).",
    );
    if (!resolved) {
      await postSlackMessage({
        channel: event.channel,
        text: "No members are configured to answer Slack mentions yet.",
        thread_ts: threadTs === DM_ROOT_KEY ? event.ts : threadTs,
      });
      return;
    }
    await replyAsMember({
      memberId: resolved.memberId,
      channel: event.channel,
      threadTs: event.thread_ts || event.ts,
      prompt: resolved.prompt || "Please review the attached file(s).",
      files,
    });
  }
}

async function openSocketUrl(appToken: string): Promise<string> {
  const res = await fetch("https://slack.com/api/apps.connections.open", {
    method: "POST",
    headers: {
      authorization: `Bearer ${appToken}`,
      "content-type": "application/x-www-form-urlencoded",
    },
  });
  const data = (await res.json()) as { ok?: boolean; url?: string; error?: string };
  if (!data.ok || !data.url) {
    throw new Error(data.error || `apps.connections.open failed (${res.status})`);
  }
  return data.url;
}

async function decodeSocketData(data: unknown): Promise<string> {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  if (ArrayBuffer.isView(data)) {
    return new TextDecoder().decode(data as ArrayBufferView);
  }
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    return await data.text();
  }
  return String(data ?? "");
}

async function resolveBotUserId(botToken: string): Promise<string | null> {
  try {
    const res = await fetch("https://slack.com/api/auth.test", {
      method: "POST",
      headers: {
        authorization: `Bearer ${botToken}`,
        "content-type": "application/x-www-form-urlencoded",
      },
    });
    const data = (await res.json()) as { ok?: boolean; user_id?: string };
    return data.ok && data.user_id ? data.user_id : null;
  } catch {
    return null;
  }
}

async function runSocketLoop(teamId: string, appToken: string, botToken: string): Promise<void> {
  let backoffMs = 1_000;
  const runtime = ensureRuntime(teamId);
  const botUserId = await resolveBotUserId(botToken);
  runtime.botUserId = botUserId;
  if (botUserId) {
    console.log(`[slack-inbound] team=${teamId} bot_user=${botUserId}`);
  } else {
    console.warn(`[slack-inbound] team=${teamId} could not resolve bot user id from auth.test`);
  }

  while (true) {
    try {
      const url = await openSocketUrl(appToken);
      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(url);
        let settled = false;

        const done = (err?: Error) => {
          if (settled) return;
          settled = true;
          setInboundConnected(teamId, false, err ? err.message : "Socket Mode disconnected");
          try {
            ws.close();
          } catch {
            // ignore
          }
          if (err) reject(err);
          else resolve();
        };

        ws.addEventListener("open", () => {
          backoffMs = 1_000;
          setInboundConnected(teamId, true);
          console.log(`[slack-inbound] team=${teamId} Socket Mode connected`);
        });

        ws.addEventListener("message", (raw) => {
          void (async () => {
            let envelope: SocketEnvelope;
            try {
              const text = await decodeSocketData(raw.data);
              envelope = JSON.parse(text) as SocketEnvelope;
            } catch (err) {
              console.warn(
                `[slack-inbound] team=${teamId} bad envelope:`,
                err instanceof Error ? err.message : err,
              );
              return;
            }

            if (envelope.envelope_id) {
              ws.send(JSON.stringify({ envelope_id: envelope.envelope_id }));
            }

            if (envelope.type === "hello") {
              const state = ensureRuntime(teamId);
              state.connected = true;
              state.lastHelloAt = nowIso();
              state.lastError = null;
              console.log(`[slack-inbound] team=${teamId} hello`);
              return;
            }

            if (envelope.type === "disconnect") {
              console.log(`[slack-inbound] team=${teamId} server disconnect`);
              done();
              return;
            }

            const event = envelope.payload?.event;
            if (!event) {
              if (envelope.type && envelope.type !== "events_api") {
                console.log(`[slack-inbound] team=${teamId} envelope type=${envelope.type}`);
              }
              return;
            }

            ensureRuntime(teamId).lastEventAt = nowIso();
            console.log(
              `[slack-inbound] team=${teamId} event type=${event.type || "?"} channel=${
                event.channel || "?"
              }`,
            );
            if (event.type !== "app_mention" && event.type !== "message") return;

            try {
              await withTeam(teamId, () => handleSlackEvent(event, botUserId));
            } catch (err) {
              console.error(
                `[slack-inbound] team=${teamId} handle failed:`,
                err instanceof Error ? err.message : err,
              );
              try {
                await withTeam(teamId, () => {
                  const threadTs = event.thread_ts || event.ts || "";
                  const binding =
                    event.channel && threadTs
                      ? readThreadBinding(event.channel, threadTs)
                      : null;
                  if (binding?.member_id) {
                    appendMemberLog(binding.member_id, {
                      level: "error",
                      source: "slack.inbound",
                      message: err instanceof Error ? err.message : String(err),
                      details: {
                        channel: event.channel,
                        thread_ts: threadTs,
                        event_type: event.type,
                      },
                    });
                  }
                  return postSlackMessage({
                    channel: event.channel || "",
                    text: `*Team:* I hit an error handling that message: ${
                      err instanceof Error ? err.message : String(err)
                    }`,
                    thread_ts: event.thread_ts || event.ts,
                  });
                });
              } catch {
                // ignore secondary failure
              }
            }
          })();
        });

        ws.addEventListener("error", () => {
          done(new Error("Slack Socket Mode websocket error"));
        });
        ws.addEventListener("close", () => done());
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setInboundConnected(teamId, false, message);
      console.error(`[slack-inbound] team=${teamId} disconnected:`, message);
    }

    await new Promise((r) => setTimeout(r, backoffMs));
    backoffMs = Math.min(backoffMs * 2, 30_000);
  }
}

export function startSlackInbound(teamId: string): void {
  if (startedTeams.has(teamId)) return;
  const bot = resolveSecret("SLACK_BOT_TOKEN");
  const app = resolveSecret("SLACK_APP_TOKEN");
  if (!bot || !app) {
    setInboundConnected(
      teamId,
      false,
      !bot && !app
        ? "Slack tokens are not configured"
        : !bot
          ? "Missing SLACK_BOT_TOKEN"
          : "Missing SLACK_APP_TOKEN",
    );
    console.log(
      `[slack-inbound] team=${teamId} idle — set SLACK_BOT_TOKEN and SLACK_APP_TOKEN (xapp-…, connections:write) to answer @mentions.`,
    );
    return;
  }
  startedTeams.add(teamId);
  setInboundConnected(teamId, false, "Connecting to Socket Mode…");
  void runSocketLoop(teamId, app, bot);
}

export function startSlackInboundForConfiguredTeams(): void {
  for (const teamId of listTeamIds()) {
    withTeam(teamId, () => startSlackInbound(teamId));
  }
}

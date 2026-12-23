import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { requireSecret } from "../../../../bot/lib/team-settings.js";
import { assertTeamPresent, currentTeamId } from "../../../../bot/lib/paths.js";
import { readMemberWorkspaceFileBytes } from "../../../../bot/lib/team.js";

export type SlackPostMessageResult = {
  sent: true;
  channel: string;
  ts: string | null;
  text: string;
  thread_ts: string | null;
};

export type SlackUser = {
  id: string;
  name: string;
  real_name: string;
  display_name: string;
  email: string | null;
  is_bot: boolean;
  deleted: boolean;
};

type SlackApiResponse = {
  ok: boolean;
  error?: string;
  needed?: string;
  provided?: string;
};

type SlackPostMessageResponse = SlackApiResponse & {
  channel?: string;
  ts?: string;
  message?: { text?: string };
};

type SlackGetUploadUrlResponse = SlackApiResponse & {
  upload_url?: string;
  file_id?: string;
};

type SlackCompleteUploadResponse = SlackApiResponse & {
  files?: Array<{ id?: string; title?: string }>;
  ts?: string;
};

type SlackUserRaw = {
  id?: string;
  name?: string;
  real_name?: string;
  deleted?: boolean;
  is_bot?: boolean;
  profile?: {
    email?: string;
    display_name?: string;
    real_name?: string;
  };
};

type SlackUsersListResponse = SlackApiResponse & {
  members?: SlackUserRaw[];
  response_metadata?: { next_cursor?: string };
};

type SlackLookupByEmailResponse = SlackApiResponse & {
  user?: SlackUserRaw;
};

type SlackConversationsOpenResponse = SlackApiResponse & {
  channel?: { id?: string };
};

type SlackPresenceResponse = SlackApiResponse & {
  presence?: string;
};

type SlackConversationsListResponse = SlackApiResponse & {
  channels?: Array<{
    id?: string;
    name?: string;
    is_private?: boolean;
    is_archived?: boolean;
    is_member?: boolean;
    num_members?: number;
  }>;
  response_metadata?: { next_cursor?: string };
};

export type SlackUserPresence = {
  user: SlackUser;
  presence: string;
};

export type SlackChannel = {
  id: string;
  name: string;
  is_private: boolean;
  is_archived: boolean;
  is_member: boolean;
  num_members: number | null;
};

type SlackMessageRaw = {
  ts?: string;
  user?: string;
  username?: string;
  bot_id?: string;
  subtype?: string;
  text?: string;
  thread_ts?: string;
  reply_count?: number;
  latest_reply?: string;
  files?: Array<{
    id?: string;
    name?: string;
    title?: string;
    mimetype?: string;
  }>;
  reactions?: Array<{ name?: string; count?: number }>;
};

type SlackConversationsHistoryResponse = SlackApiResponse & {
  messages?: SlackMessageRaw[];
  has_more?: boolean;
  response_metadata?: { next_cursor?: string };
};

type SlackConversationsRepliesResponse = SlackApiResponse & {
  messages?: SlackMessageRaw[];
  has_more?: boolean;
  response_metadata?: { next_cursor?: string };
};

export type SlackMessageFile = {
  id: string | null;
  name: string | null;
  title: string | null;
  mimetype: string | null;
};

export type SlackMessage = {
  channel: string;
  channel_id: string;
  ts: string;
  iso_time: string;
  user_id: string | null;
  user: string;
  text: string;
  thread_ts: string | null;
  reply_count: number;
  is_thread_reply: boolean;
  subtype: string | null;
  files: SlackMessageFile[];
  reactions: Array<{ name: string; count: number }>;
};

export type SlackReadMessagesResult = {
  channels: Array<Pick<SlackChannel, "id" | "name" | "is_private" | "is_member">>;
  messages: SlackMessage[];
  count: number;
  since_days: number | null;
  oldest: string | null;
  latest: string | null;
};

/** Subset of Slack file objects attached to message / file_share events. */
export type SlackFileRef = {
  id?: string;
  name?: string;
  title?: string;
  mimetype?: string;
  filetype?: string;
  size?: number;
  url_private?: string;
  url_private_download?: string;
};

export type SlackDownloadedFile = {
  id: string;
  originalName: string;
  relativePath: string;
  absolutePath: string;
  mimetype: string;
  bytes: number;
};

const SLACK_FILE_MAX_BYTES = 25 * 1024 * 1024;

export function sanitizeSlackUploadName(name: string): string {
  const base = basename(String(name || "upload").trim() || "upload");
  const cleaned = base.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "");
  return cleaned.slice(0, 120) || "upload";
}

function slackApiErrorMessage(
  method: string,
  data: SlackApiResponse,
  status: number,
): string {
  const code = data.error || `HTTP ${status}`;
  if (data.error === "missing_scope") {
    const needed =
      typeof data.needed === "string" && data.needed.trim() ? data.needed.trim() : "";
    const scopeHint = needed
      ? ` Add Slack bot scope \`${needed}\` under OAuth & Permissions, reinstall the app, and save a fresh SLACK_BOT_TOKEN.`
      : " Add the required Slack bot scope under OAuth & Permissions, reinstall the app, and save a fresh SLACK_BOT_TOKEN.";
    return `Slack ${method} failed: ${code}.${scopeHint}`;
  }
  return `Slack ${method} failed: ${code}. Check SLACK_BOT_TOKEN and bot scopes.`;
}

async function slackApi<T extends SlackApiResponse>(
  method: string,
  init?: {
    query?: Record<string, string>;
    body?: Record<string, unknown>;
    form?: Record<string, string>;
  },
): Promise<T> {
  assertTeamPresent();
  const token = requireSecret("SLACK_BOT_TOKEN");
  const url = new URL(`https://slack.com/api/${method}`);
  if (init?.query) {
    for (const [key, value] of Object.entries(init.query)) {
      if (value) url.searchParams.set(key, value);
    }
  }
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  let body: string | undefined;
  if (init?.form) {
    headers["content-type"] = "application/x-www-form-urlencoded; charset=utf-8";
    const encoded = new URLSearchParams();
    for (const [key, value] of Object.entries(init.form)) {
      if (value !== undefined && value !== null) encoded.set(key, String(value));
    }
    body = encoded.toString();
  } else if (init?.body) {
    headers["content-type"] = "application/json; charset=utf-8";
    body = JSON.stringify(init.body);
  }
  const res = await fetch(url, {
    method: body !== undefined ? "POST" : "GET",
    headers,
    body,
  });
  const data = (await res.json()) as T;
  if (!res.ok || !data.ok) {
    throw new Error(slackApiErrorMessage(method, data, res.status));
  }
  return data;
}

function normalizeSlackUser(raw: SlackUserRaw): SlackUser | null {
  if (!raw.id) return null;
  return {
    id: raw.id,
    name: raw.name || "",
    real_name: raw.real_name || raw.profile?.real_name || "",
    display_name: raw.profile?.display_name || "",
    email: raw.profile?.email || null,
    is_bot: Boolean(raw.is_bot),
    deleted: Boolean(raw.deleted),
  };
}

function isMdTableRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return false;
  if (/^\|(.+)\|$/.test(trimmed)) return true;
  return /[^|\s].*\|.*[^|\s]/.test(trimmed);
}

function isMdTableSeparator(line: string): boolean {
  const cells = splitMdTableCells(line);
  if (!cells.length) return false;
  return cells.every((cell) => /^:?-{1,}:?$/.test(cell.replace(/\s/g, "")));
}

function splitMdTableCells(line: string): string[] {
  let inner = line.trim();
  if (inner.startsWith("|")) inner = inner.slice(1);
  if (inner.endsWith("|")) inner = inner.slice(0, -1);
  return inner.split("|").map((cell) => cell.trim());
}

/**
 * Slack mrkdwn has no tables. Turn GFM pipe tables into readable bullets.
 * Field/Value tables become `• *Field:* value`; wider tables use
 * `• *col0* — *Header:* value · …`.
 */
export function markdownTablesToSlack(input: string): string {
  const lines = String(input ?? "").replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!isMdTableRow(line.trim())) {
      out.push(line);
      continue;
    }

    const tableRows = [line.trim()];
    let j = i + 1;
    while (j < lines.length && isMdTableRow(lines[j].trim())) {
      tableRows.push(lines[j].trim());
      j += 1;
    }

    const hasSep = tableRows.length >= 2 && isMdTableSeparator(tableRows[1]);
    if (!hasSep && tableRows.length < 2) {
      out.push(line);
      continue;
    }

    let header: string[] | null = null;
    let bodyStart = 0;
    if (hasSep) {
      header = splitMdTableCells(tableRows[0]);
      bodyStart = 2;
    }
    const body = tableRows
      .slice(bodyStart)
      .filter((row) => !isMdTableSeparator(row))
      .map(splitMdTableCells);

    if (!body.length) {
      i = j - 1;
      continue;
    }

    const h0 = (header?.[0] || "").toLowerCase();
    const h1 = (header?.[1] || "").toLowerCase();
    const isFieldValue =
      Boolean(header) &&
      header!.length === 2 &&
      (h0 === "field" || h0 === "key" || h0 === "name") &&
      (h1 === "value" || h1 === "detail" || h1 === "details");

    const rendered: string[] = [];
    for (const row of body) {
      if (isFieldValue && row.length >= 2) {
        rendered.push(`• *${row[0]}:* ${row[1]}`);
        continue;
      }
      if (header && header.length >= 2) {
        const title = row[0] || "(row)";
        const details = header
          .slice(1)
          .map((h, idx) => {
            const value = row[idx + 1] ?? "";
            return value ? `*${h}:* ${value}` : "";
          })
          .filter(Boolean)
          .join(" · ");
        rendered.push(details ? `• *${title}* — ${details}` : `• *${title}*`);
        continue;
      }
      rendered.push(`• ${row.filter(Boolean).join(" · ")}`);
    }

    out.push(rendered.join("\n"));
    i = j - 1;
  }

  return out.join("\n");
}

/**
 * Convert standard Markdown (e.g. `**bold**`, `## Heading`, `[label](url)`, `* bullet`)
 * into Slack mrkdwn (`*bold*`, `<url|label>`, `• bullet`) while preserving code blocks.
 */
export function markdownToSlackMrkdwn(input: string): string {
  const stash: string[] = [];
  const hold = (segment: string) => {
    const token = `\u0000CODE_${stash.length}\u0000`;
    stash.push(segment);
    return token;
  };

  // Preserve fenced code blocks and inline code spans verbatim.
  let out = input.replace(/```[\s\S]*?```/g, (m) => hold(m));
  out = out.replace(/`[^`\n]+`/g, (m) => hold(m));

  // Slack cannot render pipe tables — convert them before other mrkdwn transforms.
  out = markdownTablesToSlack(out);

  // Markdown links [label](https://...) -> <https://...|label>
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, "<$2|$1>");

  // Headings: ### Title -> *Title*
  out = out.replace(/^[ \t]*#{1,6}[ \t]+(.+?)[ \t]*#*$/gm, (_, title: string) => {
    const clean = title.replace(/\*\*(.+?)\*\*/g, "$1").trim();
    return `*${clean}*`;
  });

  // Unordered `* ` bullets -> `• ` so they don't collide with `*bold*`
  out = out.replace(/^([ \t]*)\*[ \t]+/gm, "$1• ");

  // Bold: **text** or __text__ -> *text*
  out = out.replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "*$1*");
  out = out.replace(/__(?=\S)(.+?)(?<=\S)__/g, "*$1*");

  // Strikethrough: ~~text~~ -> ~text~
  out = out.replace(/~~(?=\S)(.+?)(?<=\S)~~/g, "~$1~");

  // Restore code blocks / inline code.
  out = out.replace(/\u0000CODE_(\d+)\u0000/g, (_, idx) => stash[Number(idx)] ?? "");
  return out;
}

const SLACK_WORKSPACE_MEDIA_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  mp4: "video/mp4",
  m4v: "video/x-m4v",
  webm: "video/webm",
  mov: "video/quicktime",
};

export type SlackWorkspaceEmbed = {
  alt: string;
  member_id: string;
  path: string;
  filename: string;
  title: string;
  mimetype: string;
};

const SAFE_SLACK_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function safeWorkspaceEmbedPath(rawPath: string): string | null {
  const cleaned = rawPath
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^workspace\//, "");
  if (!cleaned || cleaned.startsWith("/") || cleaned.includes("\0")) return null;
  const segments = cleaned.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    return null;
  }
  const dot = cleaned.lastIndexOf(".");
  if (dot < 0) return null;
  const ext = cleaned.slice(dot + 1).toLowerCase();
  if (!SLACK_WORKSPACE_MEDIA_TYPES[ext]) return null;
  return cleaned;
}

function workspaceEmbedFromTarget(
  target: string,
  options: { memberId?: string | null; teamId?: string | null },
): SlackWorkspaceEmbed | null {
  let memberId = "";
  let rawPath = "";
  if (/^https?:\/\//i.test(target) || target.startsWith("/")) {
    if (target.startsWith("//")) return null;
    let url: URL;
    try {
      url = new URL(target, "http://teams.local");
    } catch {
      return null;
    }
    const match = url.pathname.match(
      /^\/api\/team\/([^/]+)\/members\/([^/]+)\/workspace\/file$/,
    );
    if (!match) return null;
    if (url.searchParams.get("raw") !== "1") return null;
    let teamId: string;
    try {
      teamId = decodeURIComponent(match[1]);
      memberId = decodeURIComponent(match[2]);
    } catch {
      return null;
    }
    if (teamId !== (options.teamId || currentTeamId())) return null;
    if (!SAFE_SLACK_ID.test(memberId)) return null;
    rawPath = url.searchParams.get("path") || "";
  } else {
    if (!options.memberId) return null;
    if (/^(?:data|blob|mailto):/i.test(target)) return null;
    memberId = options.memberId;
    rawPath = target;
  }
  if (!SAFE_SLACK_ID.test(memberId)) return null;
  const path = safeWorkspaceEmbedPath(rawPath);
  if (!path) return null;
  const base = path.slice(path.lastIndexOf("/") + 1);
  const ext = base.slice(base.lastIndexOf(".") + 1).toLowerCase();
  const mimetype = SLACK_WORKSPACE_MEDIA_TYPES[ext];
  if (!mimetype) return null;
  const filename = sanitizeSlackUploadName(base);
  return {
    alt: "",
    member_id: memberId,
    path,
    filename,
    title: filename,
    mimetype,
  };
}

/**
 * Split workspace image/video Markdown embeds out of a reply so Slack can
 * upload the actual files instead of displaying broken Markdown text.
 */
export function extractSlackWorkspaceEmbeds(
  input: string,
  options: { memberId?: string | null; teamId?: string | null } = {},
): { text: string; embeds: SlackWorkspaceEmbed[] } {
  const stash: string[] = [];
  const hold = (segment: string) => {
    const token = `\u0000CODE_${stash.length}\u0000`;
    stash.push(segment);
    return token;
  };
  let out = String(input ?? "")
    .replace(/```[\s\S]*?```/g, (m) => hold(m))
    .replace(/`[^`\n]+`/g, (m) => hold(m));
  const embeds: SlackWorkspaceEmbed[] = [];
  const byKey = new Map<string, SlackWorkspaceEmbed>();
  out = out.replace(
    /!\[([^\]]*)\]\(([^)\s]+)\)/g,
    (whole, altRaw: string, target: string) => {
      const embed = workspaceEmbedFromTarget(target, options);
      if (!embed) return whole;
      const alt = altRaw.replace(/\s+/g, " ").trim();
      const key = `${embed.member_id}:${embed.path}`;
      const existing = byKey.get(key);
      if (existing) {
        if (!existing.alt && alt) {
          existing.alt = alt;
          existing.title = alt.slice(0, 200);
        }
      } else {
        embed.alt = alt;
        if (alt) embed.title = alt.slice(0, 200);
        byKey.set(key, embed);
        embeds.push(embed);
      }
      return "";
    },
  );
  out = out
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+(?=\n)/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  out = out.replace(/\u0000CODE_(\d+)\u0000/g, (_, idx) => stash[Number(idx)] ?? "");
  return { text: out, embeds };
}

async function uploadSlackWorkspaceEmbeds(args: {
  channel: string;
  thread_ts?: string;
  comment: string;
  embeds: SlackWorkspaceEmbed[];
}): Promise<{ ts: string | null; first_title: string }> {
  const files: Array<{ filename: string; title: string; bytes: Buffer }> = [];
  for (const embed of args.embeds) {
    let bytes: Buffer;
    try {
      bytes = readMemberWorkspaceFileBytes(embed.member_id, embed.path).bytes;
    } catch (err) {
      throw new Error(
        `Could not attach workspace file "${embed.path}" to Slack message: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    if (!bytes.length) {
      throw new Error(
        `Could not attach workspace file "${embed.path}" to Slack message: file is empty.`,
      );
    }
    files.push({ filename: embed.filename, title: embed.title, bytes });
  }

  const uploaded: Array<{ id: string; title: string }> = [];
  for (const file of files) {
    const start = await slackApi<SlackGetUploadUrlResponse>(
      "files.getUploadURLExternal",
      {
        form: {
          filename: file.filename,
          length: String(file.bytes.length),
        },
      },
    );
    if (!start.upload_url || !start.file_id) {
      throw new Error(
        `Slack files.getUploadURLExternal returned no upload URL for "${file.filename}".`,
      );
    }
    const uploadRes = await fetch(start.upload_url, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: new Uint8Array(file.bytes),
    });
    if (!uploadRes.ok) {
      throw new Error(
        `Slack file upload failed for "${file.filename}" (HTTP ${uploadRes.status}).`,
      );
    }
    uploaded.push({ id: start.file_id, title: file.title || file.filename });
  }

  const form: Record<string, string> = {
    files: JSON.stringify(uploaded),
    channel_id: args.channel,
  };
  if (args.thread_ts) form.thread_ts = args.thread_ts;
  if (args.comment) form.initial_comment = args.comment;
  const complete = await slackApi<SlackCompleteUploadResponse>(
    "files.completeUploadExternal",
    { form },
  );
  return {
    ts: complete.ts ?? null,
    first_title: files[0]?.title || uploaded[0]?.title || "file",
  };
}

export async function postSlackMessage(args: {
  channel: string;
  text: string;
  thread_ts?: string;
  /** Member whose workspace-relative embeds may be uploaded to Slack. */
  memberId?: string | null;
}): Promise<SlackPostMessageResult> {
  const channelId = args.channel.trim().replace(/^#/, "");
  if (!channelId) throw new Error("channel is required");
  if (!args.text.trim()) throw new Error("text is required");

  const extracted = extractSlackWorkspaceEmbeds(args.text, { memberId: args.memberId });
  if (extracted.embeds.length) {
    const comment = extracted.text ? markdownToSlackMrkdwn(extracted.text) : "";
    const uploaded = await uploadSlackWorkspaceEmbeds({
      channel: channelId,
      thread_ts: args.thread_ts,
      comment,
      embeds: extracted.embeds,
    });
    return {
      sent: true,
      channel: channelId,
      ts: uploaded.ts,
      text: comment || uploaded.first_title,
      thread_ts: args.thread_ts ?? null,
    };
  }

  const formattedText = markdownToSlackMrkdwn(args.text);
  const body: Record<string, string> = {
    channel: channelId,
    text: formattedText,
  };
  if (args.thread_ts) body.thread_ts = args.thread_ts;

  const data = await slackApi<SlackPostMessageResponse>("chat.postMessage", { body });
  return {
    sent: true,
    channel: data.channel ?? channelId,
    ts: data.ts ?? null,
    text: data.message?.text ?? formattedText,
    thread_ts: args.thread_ts ?? null,
  };
}

export async function listSlackUsers(limit = 200): Promise<SlackUser[]> {
  const capped = Math.max(1, Math.min(1000, limit));
  const users: SlackUser[] = [];
  let cursor = "";
  do {
    const data = await slackApi<SlackUsersListResponse>("users.list", {
      query: {
        limit: String(Math.min(200, capped - users.length)),
        ...(cursor ? { cursor } : {}),
      },
    });
    for (const member of data.members || []) {
      const user = normalizeSlackUser(member);
      if (!user || user.deleted || user.is_bot) continue;
      if (user.id === "USLACKBOT" || user.name.toLowerCase() === "slackbot") continue;
      users.push(user);
      if (users.length >= capped) return users;
    }
    cursor = data.response_metadata?.next_cursor?.trim() || "";
  } while (cursor);
  return users;
}

export async function lookupSlackUserByEmail(email: string): Promise<SlackUser> {
  const value = email.trim();
  if (!value.includes("@")) throw new Error("email is required");
  const data = await slackApi<SlackLookupByEmailResponse>("users.lookupByEmail", {
    query: { email: value },
  });
  const user = data.user ? normalizeSlackUser(data.user) : null;
  if (!user || user.deleted) {
    throw new Error(`No Slack user found for email "${value}".`);
  }
  return user;
}

/** Case-insensitive match on display name, real name, or username. */
export function matchSlackUsersByName(users: SlackUser[], query: string): SlackUser[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const exact: SlackUser[] = [];
  const partial: SlackUser[] = [];
  for (const user of users) {
    const fields = [user.display_name, user.real_name, user.name]
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean);
    if (fields.some((f) => f === needle)) {
      exact.push(user);
      continue;
    }
    if (fields.some((f) => f.includes(needle) || needle.includes(f))) {
      partial.push(user);
    }
  }
  return exact.length ? exact : partial;
}

export async function openSlackDm(userId: string): Promise<{ channel: string }> {
  const id = userId.trim();
  if (!id) throw new Error("user id is required");
  const data = await slackApi<SlackConversationsOpenResponse>("conversations.open", {
    body: { users: id },
  });
  const channel = data.channel?.id?.trim();
  if (!channel) throw new Error(`Slack conversations.open returned no channel for ${id}.`);
  return { channel };
}

export async function getSlackUserPresence(userId: string): Promise<string> {
  const id = userId.trim();
  if (!id) throw new Error("user id is required");
  const data = await slackApi<SlackPresenceResponse>("users.getPresence", {
    query: { user: id },
  });
  return (data.presence || "unknown").trim() || "unknown";
}

export async function listSlackUserPresence(
  users?: SlackUser[],
): Promise<SlackUserPresence[]> {
  const roster = users ?? (await listSlackUsers());
  const out: SlackUserPresence[] = [];
  const batchSize = 5;
  for (let i = 0; i < roster.length; i += batchSize) {
    const batch = roster.slice(i, i + batchSize);
    const settled = await Promise.all(
      batch.map(async (user) => {
        try {
          const presence = await getSlackUserPresence(user.id);
          return { user, presence };
        } catch {
          return { user, presence: "unknown" };
        }
      }),
    );
    out.push(...settled);
  }
  return out;
}

export async function listSlackChannels(limit = 200): Promise<SlackChannel[]> {
  const capped = Math.max(1, Math.min(1000, limit));
  const channels: SlackChannel[] = [];
  let cursor = "";
  do {
    const data = await slackApi<SlackConversationsListResponse>("conversations.list", {
      query: {
        types: "public_channel,private_channel",
        exclude_archived: "true",
        limit: String(Math.min(200, capped - channels.length)),
        ...(cursor ? { cursor } : {}),
      },
    });
    for (const raw of data.channels || []) {
      if (!raw.id || !raw.name) continue;
      channels.push({
        id: raw.id,
        name: raw.name,
        is_private: Boolean(raw.is_private),
        is_archived: Boolean(raw.is_archived),
        is_member: Boolean(raw.is_member),
        num_members: typeof raw.num_members === "number" ? raw.num_members : null,
      });
      if (channels.length >= capped) return channels;
    }
    cursor = data.response_metadata?.next_cursor?.trim() || "";
  } while (cursor);
  return channels;
}

function isSlackConversationId(value: string): boolean {
  return /^[CDG][A-Z0-9]{8,}$/.test(value.trim());
}

function normalizeSlackBound(raw: string | null | undefined, label: string): string {
  const value = String(raw ?? "").trim();
  if (!value) return "";
  if (/^\d+(?:\.\d+)?$/.test(value)) return value;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid Slack ${label} "${value}". Use a Slack timestamp or ISO date.`);
  }
  return (ms / 1000).toFixed(6);
}

function slackTsToIso(ts: string): string {
  const seconds = Number(ts);
  if (!Number.isFinite(seconds)) return "";
  return new Date(seconds * 1000).toISOString();
}

function slackMessageText(raw: SlackMessageRaw): string {
  const text = String(raw.text ?? "").trim();
  if (text.length <= 4000) return text;
  return `${text.slice(0, 4000)}…`;
}

function normalizeSlackMessage(args: {
  raw: SlackMessageRaw;
  channel: SlackChannel;
  userNames: Map<string, string>;
  isThreadReply: boolean;
}): SlackMessage | null {
  const ts = String(args.raw.ts ?? "").trim();
  if (!ts) return null;
  const userId = args.raw.user ? String(args.raw.user) : null;
  const mapped = userId ? args.userNames.get(userId) : null;
  const user =
    mapped ||
    String(args.raw.username || "").trim() ||
    (args.raw.bot_id ? `bot:${args.raw.bot_id}` : "") ||
    userId ||
    "unknown";
  return {
    channel: args.channel.name,
    channel_id: args.channel.id,
    ts,
    iso_time: slackTsToIso(ts),
    user_id: userId,
    user,
    text: slackMessageText(args.raw),
    thread_ts: args.raw.thread_ts ? String(args.raw.thread_ts) : null,
    reply_count: typeof args.raw.reply_count === "number" ? args.raw.reply_count : 0,
    is_thread_reply: args.isThreadReply,
    subtype: args.raw.subtype ? String(args.raw.subtype) : null,
    files: (args.raw.files || []).slice(0, 5).map((file) => ({
      id: file.id ? String(file.id) : null,
      name: file.name ? String(file.name) : null,
      title: file.title ? String(file.title) : null,
      mimetype: file.mimetype ? String(file.mimetype) : null,
    })),
    reactions: (args.raw.reactions || [])
      .filter((reaction) => reaction.name)
      .slice(0, 8)
      .map((reaction) => ({
        name: String(reaction.name),
        count: typeof reaction.count === "number" ? reaction.count : 1,
      })),
  };
}

const SLACK_SKIPPED_SUBTYPES = new Set([
  "channel_join",
  "channel_leave",
  "group_join",
  "group_leave",
]);

async function loadSlackUserNames(): Promise<Map<string, string>> {
  try {
    const users = await listSlackUsers(500);
    return new Map(
      users.map((user) => [
        user.id,
        user.display_name || user.real_name || user.name || user.id,
      ]),
    );
  } catch {
    return new Map();
  }
}

/** Resolve a Slack channel reference (#name, name, or C…/D…/G… id). */
export async function resolveSlackChannel(ref: string): Promise<SlackChannel> {
  const target = ref.trim();
  if (!target) throw new Error("channel is required");
  const normalized = target.replace(/^#/, "");
  const channels = await listSlackChannels();
  const byId = channels.find((channel) => channel.id === normalized);
  if (byId) return byId;
  const byName = channels.find(
    (channel) => channel.name.toLowerCase() === normalized.toLowerCase(),
  );
  if (byName) return byName;
  if (isSlackConversationId(normalized)) {
    return {
      id: normalized,
      name: normalized,
      is_private: normalized.startsWith("G"),
      is_archived: false,
      is_member: true,
      num_members: null,
    };
  }
  const available = channels
    .map((channel) => `#${channel.name}${channel.is_member ? "" : " (not joined)"}`)
    .join(", ");
  throw new Error(
    `Slack channel "${target}" not found.${available ? ` Visible channels: ${available}.` : ""}`,
  );
}

/**
 * Read recent messages from one Slack channel or across every channel the bot
 * has joined. Requires `channels:history` (and `groups:history` for private
 * channels); thread replies require `conversations.replies`.
 */
export async function readSlackMessages(args: {
  channel?: string | null;
  limit?: number | null;
  since_days?: number | null;
  oldest?: string | null;
  latest?: string | null;
  thread_ts?: string | null;
  include_thread_replies?: boolean | null;
}): Promise<SlackReadMessagesResult> {
  assertTeamPresent();
  const limit = Math.max(1, Math.min(100, Math.round(Number(args.limit) || 40)));
  const threadTs = String(args.thread_ts ?? "").trim();
  const explicitOldest = normalizeSlackBound(args.oldest, "oldest");
  const latest = normalizeSlackBound(args.latest, "latest");
  const sinceDaysRaw =
    args.since_days == null || Number.isNaN(Number(args.since_days))
      ? 7
      : Number(args.since_days);
  const sinceDays = sinceDaysRaw > 0 ? sinceDaysRaw : 7;
  const oldest =
    explicitOldest ||
    (threadTs ? "" : ((Date.now() - sinceDays * 24 * 60 * 60 * 1000) / 1000).toFixed(6));

  if (threadTs) {
    if (!args.channel) {
      throw new Error("channel is required when reading a Slack thread.");
    }
    const channel = await resolveSlackChannel(args.channel);
    const data = await slackApi<SlackConversationsRepliesResponse>("conversations.replies", {
      query: {
        channel: channel.id,
        ts: threadTs,
        limit: String(limit),
      },
    });
    const userNames = await loadSlackUserNames();
    const messages = (data.messages || [])
      .map((raw) =>
        normalizeSlackMessage({
          raw,
          channel,
          userNames,
          isThreadReply: String(raw.ts ?? "") !== threadTs,
        }),
      )
      .filter((message): message is SlackMessage => message !== null)
      .sort((a, b) => Number(a.ts) - Number(b.ts));
    return {
      channels: [
        {
          id: channel.id,
          name: channel.name,
          is_private: channel.is_private,
          is_member: channel.is_member,
        },
      ],
      messages,
      count: messages.length,
      since_days: null,
      oldest: oldest || null,
      latest: latest || null,
    };
  }

  let targetChannels: SlackChannel[];
  if (args.channel) {
    const channel = await resolveSlackChannel(args.channel);
    if (!channel.is_member) {
      const joined = (await listSlackChannels())
        .filter((item) => item.is_member && !item.is_archived)
        .map((item) => `#${item.name}`);
      throw new Error(
        `The Slack bot is not a member of #${channel.name}. Invite the bot to that channel${
          joined.length ? `, or read one of: ${joined.join(", ")}` : ""
        }.`,
      );
    }
    targetChannels = [channel];
  } else {
    const allChannels = await listSlackChannels();
    targetChannels = allChannels
      .filter((channel) => channel.is_member && !channel.is_archived)
      .slice(0, 10);
    if (!targetChannels.length) {
      throw new Error(
        "The Slack bot is not a member of any channels yet. Invite the bot to a channel or pass a channel the bot can read.",
      );
    }
  }

  const userNames = await loadSlackUserNames();
  const perChannelLimit = targetChannels.length === 1 ? limit : Math.max(20, limit);
  const topLevel: SlackMessage[] = [];
  for (const channel of targetChannels) {
    const data = await slackApi<SlackConversationsHistoryResponse>("conversations.history", {
      query: {
        channel: channel.id,
        limit: String(perChannelLimit),
        ...(oldest ? { oldest, inclusive: "true" } : {}),
        ...(latest ? { latest, inclusive: "true" } : {}),
      },
    });
    for (const raw of data.messages || []) {
      if (raw.subtype && SLACK_SKIPPED_SUBTYPES.has(raw.subtype)) continue;
      const message = normalizeSlackMessage({
        raw,
        channel,
        userNames,
        isThreadReply: Boolean(raw.thread_ts && raw.thread_ts !== raw.ts),
      });
      if (message) topLevel.push(message);
    }
  }

  const sortedTopLevel = topLevel
    .sort((a, b) => Number(b.ts) - Number(a.ts))
    .slice(0, limit);

  const includeReplies = args.include_thread_replies !== false;
  const messages = [...sortedTopLevel];
  if (includeReplies) {
    const replyThreads = sortedTopLevel.filter(
      (message) => message.reply_count > 0 && !message.is_thread_reply,
    );
    let replyBudget = 100;
    for (const parent of replyThreads.slice(0, 20)) {
      if (replyBudget <= 0) break;
      const channel = targetChannels.find((item) => item.id === parent.channel_id);
      if (!channel) continue;
      try {
        const replies = await slackApi<SlackConversationsRepliesResponse>(
          "conversations.replies",
          {
            query: {
              channel: channel.id,
              ts: parent.ts,
              limit: String(Math.min(50, replyBudget)),
            },
          },
        );
        for (const raw of replies.messages || []) {
          if (!raw.ts || String(raw.ts) === parent.ts) continue;
          const message = normalizeSlackMessage({
            raw,
            channel,
            userNames,
            isThreadReply: true,
          });
          if (!message) continue;
          messages.push(message);
          replyBudget -= 1;
        }
      } catch {
        // A thread that cannot be read should not fail the channel summary.
      }
    }
  }

  messages.sort((a, b) => Number(a.ts) - Number(b.ts));
  return {
    channels: targetChannels.map((channel) => ({
      id: channel.id,
      name: channel.name,
      is_private: channel.is_private,
      is_member: channel.is_member,
    })),
    messages,
    count: messages.length,
    since_days: sinceDays,
    oldest: oldest || null,
    latest: latest || null,
  };
}

/**
 * Download Slack message attachments into a member workspace folder.
 * Requires the bot token to have `files:read`.
 */
export async function downloadSlackFiles(args: {
  files: SlackFileRef[];
  destDir: string;
  relativeDir?: string;
}): Promise<SlackDownloadedFile[]> {
  assertTeamPresent();
  const token = requireSecret("SLACK_BOT_TOKEN");
  const relativeDir = (args.relativeDir || "slack-uploads").replace(/^\/+|\/+$/g, "");
  const targetDir = join(args.destDir, relativeDir);
  mkdirSync(targetDir, { recursive: true });

  const downloaded: SlackDownloadedFile[] = [];
  for (const file of args.files || []) {
    const url = file.url_private_download || file.url_private;
    if (!url || !file.id) continue;
    if (typeof file.size === "number" && file.size > SLACK_FILE_MAX_BYTES) {
      throw new Error(
        `Slack file "${file.name || file.id}" is too large (${file.size} bytes; max ${SLACK_FILE_MAX_BYTES}).`,
      );
    }

    const res = await fetch(url, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      const hint =
        res.status === 403
          ? " Add bot scope `files:read`, reinstall the Slack app, and update SLACK_BOT_TOKEN."
          : " Check that SLACK_BOT_TOKEN has files:read.";
      throw new Error(
        `Failed to download Slack file "${file.name || file.id}" (HTTP ${res.status}).${hint}`,
      );
    }

    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.byteLength > SLACK_FILE_MAX_BYTES) {
      throw new Error(
        `Slack file "${file.name || file.id}" exceeded the download size cap (${SLACK_FILE_MAX_BYTES} bytes).`,
      );
    }

    const safeName = sanitizeSlackUploadName(file.name || file.title || `${file.id}.bin`);
    const uniqueName = `${file.id.slice(0, 12)}_${safeName}`;
    const absolutePath = join(targetDir, uniqueName);
    writeFileSync(absolutePath, buffer);
    downloaded.push({
      id: file.id,
      originalName: file.name || file.title || safeName,
      relativePath: `${relativeDir}/${uniqueName}`,
      absolutePath,
      mimetype: file.mimetype || "application/octet-stream",
      bytes: buffer.byteLength,
    });
  }
  return downloaded;
}

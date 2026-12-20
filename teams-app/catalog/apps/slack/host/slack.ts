import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { requireSecret } from "../../../../bot/lib/team-settings.js";
import { assertTeamPresent } from "../../../../bot/lib/paths.js";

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
};

type SlackPostMessageResponse = SlackApiResponse & {
  channel?: string;
  ts?: string;
  message?: { text?: string };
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

async function slackApi<T extends SlackApiResponse>(
  method: string,
  init?: { query?: Record<string, string>; body?: Record<string, unknown> },
): Promise<T> {
  assertTeamPresent();
  const token = requireSecret("SLACK_BOT_TOKEN");
  const url = new URL(`https://slack.com/api/${method}`);
  if (init?.query) {
    for (const [key, value] of Object.entries(init.query)) {
      if (value) url.searchParams.set(key, value);
    }
  }
  const res = await fetch(url, {
    method: init?.body ? "POST" : "GET",
    headers: {
      authorization: `Bearer ${token}`,
      ...(init?.body ? { "content-type": "application/json; charset=utf-8" } : {}),
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  const data = (await res.json()) as T;
  if (!res.ok || !data.ok) {
    throw new Error(
      `Slack ${method} failed: ${data.error || `HTTP ${res.status}`}. Check SLACK_BOT_TOKEN and bot scopes.`,
    );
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

export async function postSlackMessage(args: {
  channel: string;
  text: string;
  thread_ts?: string;
}): Promise<SlackPostMessageResult> {
  const channelId = args.channel.trim().replace(/^#/, "");
  if (!channelId) throw new Error("channel is required");
  if (!args.text.trim()) throw new Error("text is required");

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

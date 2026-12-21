import { assertTeamPresent } from "../../../../bot/lib/paths.js";
import { readJsonSafe } from "../../../../bot/lib/safe-json.js";
import { requireSecret, resolveSecret } from "../../../../bot/lib/team-settings.js";

export const NOTION_VERSION = "2022-06-28";
const DEFAULT_NOTION_API_BASE = "https://api.notion.com/v1";

export function notionApiBase(): string {
  const raw = process.env.NOTION_API_BASE_URL?.trim();
  return (raw || DEFAULT_NOTION_API_BASE).replace(/\/+$/, "");
}

// ---------------------------------------------------------------------------
// Ids and URLs
// ---------------------------------------------------------------------------

/**
 * Normalize a Notion page/database id or URL into a canonical hyphenated UUID.
 * Notion URLs embed the 32-hex id at the end of the slug.
 */
export function normalizeNotionId(input: string): string {
  const trimmed = String(input ?? "").trim();
  const matches = trimmed.match(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32}/gi,
  );
  const raw = matches?.[matches.length - 1];
  if (!raw) {
    throw new Error("Invalid Notion page or database id/URL.");
  }
  const hex = raw.replace(/-/g, "").toLowerCase();
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Extract a Notion id from arbitrary text (message, URL, or raw id), or null. */
export function extractNotionIdFromText(text: string): string | null {
  try {
    return normalizeNotionId(text);
  } catch {
    return null;
  }
}

export function notionPageUrl(idOrUrl: string): string {
  const id = normalizeNotionId(idOrUrl).replace(/-/g, "");
  return `https://www.notion.so/${id}`;
}

function normalizeConfiguredId(value: string, key: string): string {
  try {
    return normalizeNotionId(value);
  } catch {
    throw new Error(`${key} in Team Settings is not a valid Notion id or URL.`);
  }
}

function resolveDatabaseId(explicit?: string): string {
  const trimmed = explicit?.trim();
  if (trimmed) return normalizeNotionId(trimmed);
  const saved = resolveSecret("NOTION_DATABASE_ID")?.trim();
  if (saved) return normalizeConfiguredId(saved, "NOTION_DATABASE_ID");
  throw new Error(
    "No Notion database configured. Set NOTION_DATABASE_ID in Team Settings or pass a database id/URL.",
  );
}

/**
 * True when the team already has a configured Notion destination for new pages
 * (a knowledge database or a parent page). When false, callers can auto-provision
 * a workspace before creating pages or memories.
 */
export function hasNotionDestination(): boolean {
  return Boolean(
    resolveSecret("NOTION_DATABASE_ID")?.trim() ||
      resolveSecret("NOTION_PARENT_PAGE_ID")?.trim(),
  );
}

function clampLimit(value: number | undefined, fallback: number): number {
  const parsed = typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : fallback;
  return Math.max(1, Math.min(100, parsed || fallback));
}

// ---------------------------------------------------------------------------
// HTTP client
// ---------------------------------------------------------------------------

type NotionRequestOptions = {
  token?: string;
  body?: unknown;
};

async function notionRequest<T = Record<string, unknown>>(
  method: "GET" | "POST" | "PATCH",
  path: string,
  options: NotionRequestOptions = {},
): Promise<T> {
  assertTeamPresent();
  const token = options.token?.trim() || requireSecret("NOTION_API_TOKEN");
  const res = await fetch(`${notionApiBase()}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      "notion-version": NOTION_VERSION,
      accept: "application/json",
      ...(options.body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await readJsonSafe<Record<string, unknown>>(res, "Notion");
  if (!res.ok) {
    const message =
      typeof data.message === "string"
        ? data.message
        : typeof data.error === "string"
          ? data.error
          : `HTTP ${res.status}`;
    const code = typeof data.code === "string" && data.code ? ` (${data.code})` : "";
    throw new Error(`Notion API error: ${message}${code}`);
  }
  return data as T;
}

// ---------------------------------------------------------------------------
// Data shapes and helpers
// ---------------------------------------------------------------------------

type NotionRichText = {
  plain_text?: string;
  text?: { content?: string };
  href?: string | null;
};

export type NotionPageSummary = {
  id: string;
  object: "page";
  title: string;
  url: string;
  created_time: string | null;
  last_edited_time: string | null;
  parent_type: string | null;
};

export type NotionDatabaseSummary = {
  id: string;
  object: "database";
  title: string;
  url: string;
  last_edited_time: string | null;
};

export type NotionSearchResult = {
  count: number;
  query: string | null;
  pages: NotionPageSummary[];
  databases: NotionDatabaseSummary[];
  results: Array<NotionPageSummary | NotionDatabaseSummary>;
};

export type NotionDatabaseDetails = {
  id: string;
  object: "database";
  title: string;
  url: string;
  last_edited_time: string | null;
  description: string;
  properties: Record<string, string>;
};

export type NotionBlock = {
  [key: string]: unknown;
  id?: string;
  type?: string;
  has_children?: boolean;
  children?: NotionBlock[];
};

export type NotionBlockInput = {
  object: "block";
  type: string;
  [key: string]: unknown;
};

export type NotionPageDetail = {
  id: string;
  title: string;
  url: string;
  created_time: string | null;
  last_edited_time: string | null;
  parent_type: string | null;
  blocks: NotionBlock[];
  content: string;
};

export type NotionJsonValue =
  | string
  | number
  | boolean
  | null
  | NotionJsonValue[]
  | { [key: string]: NotionJsonValue };

export type NotionDatabaseRow = NotionPageSummary & {
  properties: Record<string, NotionJsonValue>;
};

export type NotionQueryResult = {
  database_id: string;
  count: number;
  pages: NotionDatabaseRow[];
  has_more: boolean;
  next_cursor: string | null;
};

export type NotionCreatedPage = {
  id: string;
  title: string;
  url: string;
  parent_type: "database_id" | "page_id" | "workspace";
  parent_id: string | null;
  blocks_added: number;
};

export type NotionCreatedDatabase = {
  id: string;
  title: string;
  url: string;
  parent_page_id: string;
  properties: Record<string, string>;
};

export type NotionUpdatedPage = {
  id: string;
  title: string;
  url: string;
  archived: boolean | null;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function richTextArray(value: unknown): NotionRichText[] {
  return Array.isArray(value) ? (value as NotionRichText[]) : [];
}

export function notionPlainText(value: unknown): string {
  return richTextArray(value)
    .map((item) => {
      const rt = asRecord(item);
      if (typeof rt.plain_text === "string") return rt.plain_text;
      const text = asRecord(rt.text);
      return typeof text.content === "string" ? text.content : "";
    })
    .join("");
}

function titleFromPageObject(raw: Record<string, unknown>): string {
  const props = asRecord(raw.properties);
  for (const value of Object.values(props)) {
    const prop = asRecord(value);
    if (prop.type === "title") return notionPlainText(prop.title).trim();
    if (prop.type == null && Array.isArray(prop.title)) return notionPlainText(prop.title).trim();
  }
  return "";
}

function titleFromObject(raw: Record<string, unknown>): string {
  const top = notionPlainText(raw.title).trim();
  if (top) return top;
  return titleFromPageObject(raw);
}

function parentTypeFrom(raw: Record<string, unknown>): string | null {
  const parent = asRecord(raw.parent);
  return typeof parent.type === "string" ? parent.type : null;
}

function toPageSummary(raw: Record<string, unknown>): NotionPageSummary {
  const id = typeof raw.id === "string" ? raw.id : "";
  return {
    id,
    object: "page",
    title: titleFromPageObject(raw) || "Untitled",
    url: typeof raw.url === "string" ? raw.url : id ? notionPageUrl(id) : "",
    created_time: typeof raw.created_time === "string" ? raw.created_time : null,
    last_edited_time: typeof raw.last_edited_time === "string" ? raw.last_edited_time : null,
    parent_type: parentTypeFrom(raw),
  };
}

function toDatabaseSummary(raw: Record<string, unknown>): NotionDatabaseSummary {
  const id = typeof raw.id === "string" ? raw.id : "";
  return {
    id,
    object: "database",
    title: titleFromObject(raw) || "Untitled database",
    url: typeof raw.url === "string" ? raw.url : id ? notionPageUrl(id) : "",
    last_edited_time: typeof raw.last_edited_time === "string" ? raw.last_edited_time : null,
  };
}

// ---------------------------------------------------------------------------
// Markdown <-> Notion blocks
// ---------------------------------------------------------------------------

const NOTION_CODE_LANGUAGES = new Set([
  "plain text",
  "bash",
  "c",
  "c++",
  "c#",
  "css",
  "docker",
  "go",
  "graphql",
  "html",
  "java",
  "javascript",
  "json",
  "kotlin",
  "markdown",
  "php",
  "python",
  "ruby",
  "rust",
  "shell",
  "sql",
  "swift",
  "typescript",
  "yaml",
]);

const CODE_LANGUAGE_ALIASES: Record<string, string> = {
  "": "plain text",
  js: "javascript",
  jsx: "javascript",
  ts: "typescript",
  tsx: "typescript",
  py: "python",
  sh: "shell",
  zsh: "shell",
  yml: "yaml",
  md: "markdown",
  rb: "ruby",
  rs: "rust",
  kt: "kotlin",
  dockerfile: "docker",
  txt: "plain text",
  text: "plain text",
  plaintext: "plain text",
};

function notionCodeLanguage(language: string): string {
  const normalized = language.trim().toLowerCase();
  const mapped = CODE_LANGUAGE_ALIASES[normalized] ?? normalized;
  return NOTION_CODE_LANGUAGES.has(mapped) ? mapped : "plain text";
}

function splitTextChunks(text: string): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += 2000) {
    chunks.push(text.slice(i, i + 2000));
  }
  return chunks.length ? chunks : [""];
}

function textRichText(text: string): Array<{ type: "text"; text: { content: string } }> {
  const chunks = splitTextChunks(String(text ?? ""));
  if (chunks.length > 100) {
    throw new Error("A single Notion text block exceeds 200,000 characters; split the content.");
  }
  return chunks.map((content) => ({ type: "text" as const, text: { content } }));
}

function paragraphBlock(text: string): NotionBlockInput {
  return { object: "block", type: "paragraph", paragraph: { rich_text: textRichText(text) } };
}

function headingBlock(type: "heading_1" | "heading_2" | "heading_3", text: string): NotionBlockInput {
  return { object: "block", type, [type]: { rich_text: textRichText(text) } };
}

function listItemBlock(
  type: "bulleted_list_item" | "numbered_list_item",
  text: string,
): NotionBlockInput {
  return { object: "block", type, [type]: { rich_text: textRichText(text) } };
}

function codeBlock(text: string, language: string): NotionBlockInput {
  return {
    object: "block",
    type: "code",
    code: { rich_text: textRichText(text), language: notionCodeLanguage(language) },
  };
}

/**
 * Convert lightweight Markdown (headings, lists, to-dos, quotes, code fences,
 * dividers, paragraphs) into Notion block payloads.
 */
export function markdownToNotionBlocks(markdown: string): NotionBlockInput[] {
  const lines = String(markdown ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  const blocks: NotionBlockInput[] = [];
  let paragraph: string[] = [];
  let inCode = false;
  let codeLanguage = "";
  let codeLines: string[] = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    blocks.push(paragraphBlock(paragraph.join("\n")));
    paragraph = [];
  };

  const flushCode = () => {
    if (codeLines.length && codeLines.join("\n").trim()) {
      blocks.push(codeBlock(codeLines.join("\n"), codeLanguage));
    }
    inCode = false;
    codeLanguage = "";
    codeLines = [];
  };

  for (const line of lines) {
    if (inCode) {
      if (/^\s*```/.test(line)) {
        flushCode();
      } else {
        codeLines.push(line);
      }
      continue;
    }

    const fence = line.match(/^\s*```\s*([A-Za-z0-9_+#.-]*)\s*$/);
    if (fence) {
      flushParagraph();
      inCode = true;
      codeLanguage = fence[1] || "";
      codeLines = [];
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      const type = (
        heading[1].length === 1
          ? "heading_1"
          : heading[1].length === 2
            ? "heading_2"
            : "heading_3"
      ) as "heading_1" | "heading_2" | "heading_3";
      blocks.push(headingBlock(type, heading[2].trim()));
      continue;
    }

    if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) {
      flushParagraph();
      blocks.push({ object: "block", type: "divider", divider: {} });
      continue;
    }

    const todo = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.+)$/);
    if (todo) {
      flushParagraph();
      blocks.push({
        object: "block",
        type: "to_do",
        to_do: { rich_text: textRichText(todo[2].trim()), checked: todo[1].toLowerCase() === "x" },
      });
      continue;
    }

    const bullet = line.match(/^\s*[-*]\s+(.+)$/);
    if (bullet) {
      flushParagraph();
      blocks.push(listItemBlock("bulleted_list_item", bullet[1].trim()));
      continue;
    }

    const numbered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (numbered) {
      flushParagraph();
      blocks.push(listItemBlock("numbered_list_item", numbered[1].trim()));
      continue;
    }

    const quote = line.match(/^\s*>\s?(.*)$/);
    if (quote) {
      flushParagraph();
      blocks.push({
        object: "block",
        type: "quote",
        quote: { rich_text: textRichText(quote[1].trim()) },
      });
      continue;
    }

    paragraph.push(line);
  }

  flushParagraph();
  if (inCode) flushCode();
  return blocks;
}

function notionFileUrl(payload: Record<string, unknown>): string | null {
  const file = asRecord(payload.file);
  if (typeof file.url === "string") return file.url;
  const external = asRecord(payload.external);
  if (typeof external.url === "string") return external.url;
  if (typeof payload.url === "string") return payload.url;
  return null;
}

export function renderNotionBlocks(blocks: NotionBlock[], depth = 0): string {
  const lines: string[] = [];
  const indent = "  ".repeat(depth);

  for (const block of blocks) {
    const type = typeof block.type === "string" ? block.type : "";
    const payload = asRecord(block[type]);
    const text = notionPlainText(payload.rich_text).trim();
    let rendered: string | null = null;

    switch (type) {
      case "paragraph":
        rendered = text || null;
        break;
      case "heading_1":
        rendered = `# ${text}`;
        break;
      case "heading_2":
        rendered = `## ${text}`;
        break;
      case "heading_3":
        rendered = `### ${text}`;
        break;
      case "bulleted_list_item":
        rendered = `- ${text}`;
        break;
      case "numbered_list_item":
        rendered = `1. ${text}`;
        break;
      case "to_do":
        rendered = `- [${payload.checked === true ? "x" : " "}] ${text}`;
        break;
      case "toggle":
        rendered = `▸ ${text}`;
        break;
      case "quote":
        rendered = `> ${text}`;
        break;
      case "callout":
        rendered = `> ${text}`;
        break;
      case "code": {
        const language = typeof payload.language === "string" ? payload.language : "";
        const fenceLang = language && language !== "plain text" ? language : "";
        rendered = `\`\`\`${fenceLang}\n${text}\n\`\`\``;
        break;
      }
      case "divider":
        rendered = "---";
        break;
      case "child_page":
        rendered = `[Child page: ${typeof payload.title === "string" ? payload.title : "Untitled"}]`;
        break;
      case "child_database":
        rendered = `[Database: ${typeof payload.title === "string" ? payload.title : "Untitled"}]`;
        break;
      case "bookmark":
      case "embed":
      case "link_preview": {
        const url = typeof payload.url === "string" ? payload.url : "";
        rendered = url ? `[Link: ${url}]` : null;
        break;
      }
      case "image": {
        const url = notionFileUrl(payload);
        rendered = url ? `![image](${url})` : null;
        break;
      }
      case "file":
      case "pdf":
      case "video":
      case "audio": {
        const url = notionFileUrl(payload);
        rendered = url ? `[${type}: ${url}]` : null;
        break;
      }
      case "equation":
        rendered =
          typeof payload.expression === "string" ? `$${payload.expression}$` : null;
        break;
      case "table_row": {
        const cells = Array.isArray(payload.cells) ? payload.cells : [];
        if (cells.length) {
          rendered = `| ${cells.map((cell) => notionPlainText(cell).trim()).join(" | ")} |`;
        }
        break;
      }
      case "column_list":
      case "column":
      case "synced_block":
        rendered = null;
        break;
      default:
        rendered = text || null;
        break;
    }

    if (rendered) {
      for (const renderedLine of rendered.split("\n")) {
        lines.push(renderedLine ? `${indent}${renderedLine}` : renderedLine);
      }
    }

    const children = Array.isArray(block.children) ? block.children : [];
    if (children.length) {
      const nested = renderNotionBlocks(children, depth + 1);
      if (nested) lines.push(nested);
    }
  }

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

export function formatNotionSearchResults(result: NotionSearchResult): string {
  if (!result.count) {
    return result.query
      ? `No Notion pages or databases matched "${result.query}".`
      : "No Notion pages or databases are visible to this integration. Share pages or databases with the Notion integration first.";
  }
  const lines = [`Notion results (${result.count}):`];
  for (const item of result.results) {
    const kind = item.object === "database" ? "database" : "page";
    const parts = [
      `[${kind}] ${item.title || "Untitled"}`,
      `id ${item.id}`,
      item.last_edited_time ? `edited ${item.last_edited_time}` : null,
      item.url || null,
    ].filter(Boolean);
    lines.push(`- ${parts.join(" · ")}`);
  }
  return lines.join("\n");
}

export function formatNotionPageDetail(page: NotionPageDetail): string {
  const header = [
    `# ${page.title || "Untitled"}`,
    `id: ${page.id}`,
    page.url ? `url: ${page.url}` : null,
    page.last_edited_time ? `last edited: ${page.last_edited_time}` : null,
  ].filter(Boolean);
  const body = page.content.trim() || "(This page has no readable content yet.)";
  return `${header.join("\n")}\n\n${body}`;
}

export function formatNotionDatabaseQuery(result: NotionQueryResult): string {
  if (!result.count) return "No pages found in the Notion database.";
  const lines = [`Notion database pages (${result.count}):`];
  for (const page of result.pages) {
    const parts = [
      page.title || "Untitled",
      `id ${page.id}`,
      page.last_edited_time ? `edited ${page.last_edited_time}` : null,
      page.url || null,
    ].filter(Boolean);
    lines.push(`- ${parts.join(" · ")}`);
  }
  return lines.join("\n");
}

export function formatNotionDatabaseDetails(database: NotionDatabaseDetails): string {
  const propertyLines = Object.entries(database.properties)
    .map(([name, type]) => `${name} (${type})`)
    .join(", ");
  return [
    `Notion database: ${database.title || "Untitled database"}`,
    `id: ${database.id}`,
    database.url ? `url: ${database.url}` : null,
    propertyLines ? `properties: ${propertyLines}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

export function formatNotionCreatedPage(page: NotionCreatedPage): string {
  const blockLabel = `${page.blocks_added} block${page.blocks_added === 1 ? "" : "s"}`;
  return `Created Notion page "${page.title}" (${blockLabel}).\nid: ${page.id}\nurl: ${page.url}`;
}

export function formatNotionUpdatedPage(page: NotionUpdatedPage): string {
  const state = page.archived === true ? " (archived)" : page.archived === false ? " (restored)" : "";
  return `Updated Notion page "${page.title}"${state}.\nid: ${page.id}\nurl: ${page.url}`;
}

// ---------------------------------------------------------------------------
// Block fetching and property flattening
// ---------------------------------------------------------------------------

async function fetchBlockChildren(
  blockId: string,
  depth: number,
  budget: { remaining: number },
): Promise<NotionBlock[]> {
  const out: NotionBlock[] = [];
  let cursor: string | null = null;

  while (budget.remaining > 0) {
    const params = new URLSearchParams({
      page_size: String(Math.min(100, budget.remaining)),
    });
    if (cursor) params.set("start_cursor", cursor);
    const data = await notionRequest<{
      results?: unknown[];
      has_more?: boolean;
      next_cursor?: string | null;
    }>("GET", `/blocks/${blockId}/children?${params.toString()}`);
    const results = Array.isArray(data.results) ? data.results : [];

    for (const item of results) {
      if (budget.remaining <= 0) break;
      budget.remaining -= 1;
      const block = asRecord(item) as NotionBlock;
      const copy: NotionBlock = { ...block };
      if (
        block.has_children === true &&
        depth < 2 &&
        typeof block.id === "string" &&
        block.type !== "child_page" &&
        block.type !== "child_database"
      ) {
        copy.children = await fetchBlockChildren(block.id, depth + 1, budget);
      }
      out.push(copy);
    }

    if (data.has_more !== true || !data.next_cursor) break;
    cursor = data.next_cursor;
  }

  return out;
}

export function flattenNotionProperty(prop: unknown): NotionJsonValue {
  const value = asRecord(prop);
  const type = typeof value.type === "string" ? value.type : "";
  const stringOrNull = (input: unknown): string | null =>
    typeof input === "string" ? input : null;
  switch (type) {
    case "title":
      return notionPlainText(value.title);
    case "rich_text":
      return notionPlainText(value.rich_text);
    case "number":
      return typeof value.number === "number" ? value.number : null;
    case "select":
      return stringOrNull(asRecord(value.select).name);
    case "status":
      return stringOrNull(asRecord(value.status).name);
    case "multi_select":
      return Array.isArray(value.multi_select)
        ? (value.multi_select as unknown[])
            .map((option) => asRecord(option).name)
            .filter((name): name is string => typeof name === "string")
        : [];
    case "date":
      return stringOrNull(asRecord(value.date).start);
    case "checkbox":
      return value.checkbox === true;
    case "url":
      return stringOrNull(value.url);
    case "email":
      return stringOrNull(value.email);
    case "phone_number":
      return stringOrNull(value.phone_number);
    case "people":
      return Array.isArray(value.people)
        ? (value.people as unknown[])
            .map((person) => {
              const record = asRecord(person);
              return typeof record.name === "string" ? record.name : stringOrNull(record.id);
            })
            .filter((item): item is string => typeof item === "string")
        : [];
    case "files": {
      const files = Array.isArray(value.files) ? value.files : [];
      return files.map((file) => stringOrNull(asRecord(file).name));
    }
    case "relation":
      return Array.isArray(value.relation)
        ? (value.relation as unknown[])
            .map((item) => asRecord(item).id)
            .filter((id): id is string => typeof id === "string")
        : [];
    case "formula": {
      const formula = asRecord(value.formula);
      if (typeof formula.string === "string") return formula.string;
      if (typeof formula.number === "number") return formula.number;
      if (typeof formula.boolean === "boolean") return formula.boolean;
      if (formula.date) return stringOrNull(asRecord(formula.date).start);
      return null;
    }
    case "rollup": {
      const rollup = asRecord(value.rollup);
      if (typeof rollup.number === "number") return rollup.number;
      if (typeof rollup.string === "string") return rollup.string;
      if (typeof rollup.date === "string") return rollup.date;
      if (Array.isArray(rollup.array)) {
        return rollup.array.map((item) => flattenNotionProperty(item));
      }
      return null;
    }
    default:
      return null;
  }
}

function flattenNotionProperties(properties: unknown): Record<string, NotionJsonValue> {
  const raw = asRecord(properties);
  const out: Record<string, NotionJsonValue> = {};
  for (const [name, value] of Object.entries(raw)) {
    out[name] = flattenNotionProperty(value);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Public Notion operations
// ---------------------------------------------------------------------------

export async function searchNotion(
  input: { query?: string; type?: string; limit?: number } = {},
): Promise<NotionSearchResult> {
  assertTeamPresent();
  const query = input.query?.trim() || undefined;
  const limit = clampLimit(input.limit, 10);
  const body: Record<string, unknown> = {
    page_size: limit,
    sort: { direction: "descending", timestamp: "last_edited_time" },
  };
  if (query) body.query = query;
  if (input.type === "page" || input.type === "database") {
    body.filter = { property: "object", value: input.type };
  }

  const data = await notionRequest<{ results?: unknown[] }>("POST", "/search", { body });
  const rawResults = Array.isArray(data.results) ? data.results : [];
  const pages: NotionPageSummary[] = [];
  const databases: NotionDatabaseSummary[] = [];
  const results: Array<NotionPageSummary | NotionDatabaseSummary> = [];

  for (const item of rawResults) {
    const raw = asRecord(item);
    if (raw.object === "database") {
      const database = toDatabaseSummary(raw);
      databases.push(database);
      results.push(database);
    } else if (raw.object === "page") {
      const page = toPageSummary(raw);
      pages.push(page);
      results.push(page);
    }
  }

  return {
    count: results.length,
    query: query ?? null,
    pages,
    databases,
    results,
  };
}

export async function getNotionPage(
  pageIdOrUrl: string,
  options: { maxBlocks?: number } = {},
): Promise<NotionPageDetail> {
  assertTeamPresent();
  const id = normalizeNotionId(pageIdOrUrl);
  const raw = await notionRequest<Record<string, unknown>>("GET", `/pages/${id}`);
  const maxBlocks = Math.max(1, Math.min(500, Math.floor(options.maxBlocks ?? 200) || 200));
  const blocks = await fetchBlockChildren(id, 0, { remaining: maxBlocks });
  return {
    id: typeof raw.id === "string" ? raw.id : id,
    title: titleFromPageObject(raw) || "Untitled",
    url: typeof raw.url === "string" ? raw.url : notionPageUrl(id),
    created_time: typeof raw.created_time === "string" ? raw.created_time : null,
    last_edited_time: typeof raw.last_edited_time === "string" ? raw.last_edited_time : null,
    parent_type: parentTypeFrom(raw),
    blocks,
    content: renderNotionBlocks(blocks),
  };
}

export async function getNotionDatabase(databaseIdOrUrl?: string): Promise<NotionDatabaseDetails> {
  assertTeamPresent();
  const id = resolveDatabaseId(databaseIdOrUrl);
  const raw = await notionRequest<Record<string, unknown>>("GET", `/databases/${id}`);
  const schema = asRecord(raw.properties);
  const properties: Record<string, string> = {};
  for (const [name, value] of Object.entries(schema)) {
    const prop = asRecord(value);
    properties[name] = typeof prop.type === "string" ? prop.type : "unknown";
  }
  return {
    id: typeof raw.id === "string" ? raw.id : id,
    object: "database",
    title: titleFromObject(raw) || "Untitled database",
    url: typeof raw.url === "string" ? raw.url : notionPageUrl(id),
    last_edited_time: typeof raw.last_edited_time === "string" ? raw.last_edited_time : null,
    description: notionPlainText(raw.description).trim(),
    properties,
  };
}

export async function queryNotionDatabase(
  databaseIdOrUrl?: string,
  options: {
    limit?: number;
    filter?: Record<string, unknown>;
    sorts?: Array<Record<string, string>>;
  } = {},
): Promise<NotionQueryResult> {
  assertTeamPresent();
  const id = resolveDatabaseId(databaseIdOrUrl);
  const pageSize = clampLimit(options.limit, 20);
  const body: Record<string, unknown> = { page_size: pageSize };
  if (options.filter && typeof options.filter === "object" && !Array.isArray(options.filter)) {
    body.filter = options.filter;
  }
  if (Array.isArray(options.sorts) && options.sorts.length) body.sorts = options.sorts;

  const data = await notionRequest<{
    results?: unknown[];
    has_more?: boolean;
    next_cursor?: string | null;
  }>("POST", `/databases/${id}/query`, { body });
  const pages: NotionDatabaseRow[] = (Array.isArray(data.results) ? data.results : []).map(
    (item) => {
      const raw = asRecord(item);
      return { ...toPageSummary(raw), properties: flattenNotionProperties(raw.properties) };
    },
  );

  return {
    database_id: id,
    count: pages.length,
    pages,
    has_more: data.has_more === true,
    next_cursor: typeof data.next_cursor === "string" ? data.next_cursor : null,
  };
}

async function findDatabaseTitleProperty(databaseId: string): Promise<string> {
  const raw = await notionRequest<{ properties?: unknown }>("GET", `/databases/${databaseId}`);
  const schema = asRecord(raw.properties);
  for (const [name, value] of Object.entries(schema)) {
    if (asRecord(value).type === "title") return name;
  }
  return "Name";
}

async function appendBlocks(pageId: string, blocks: NotionBlockInput[]): Promise<number> {
  const id = normalizeNotionId(pageId);
  let added = 0;
  for (let i = 0; i < blocks.length; i += 100) {
    const chunk = blocks.slice(i, i + 100);
    await notionRequest("PATCH", `/blocks/${id}/children`, { body: { children: chunk } });
    added += chunk.length;
  }
  return added;
}

export async function createNotionPage(input: {
  title: string;
  content?: string;
  parentPageId?: string;
  databaseId?: string;
}): Promise<NotionCreatedPage> {
  assertTeamPresent();
  const title = input.title?.trim();
  if (!title) throw new Error("title is required to create a Notion page.");

  const explicitDatabase = input.databaseId?.trim();
  const explicitPage = input.parentPageId?.trim();
  const defaultDatabase = resolveSecret("NOTION_DATABASE_ID")?.trim();
  const defaultPage = resolveSecret("NOTION_PARENT_PAGE_ID")?.trim();

  let parentType: "database_id" | "page_id";
  let parentId: string;
  let parent: Record<string, string>;
  let properties: Record<string, unknown>;

  if (explicitDatabase || (!explicitPage && defaultDatabase)) {
    parentId = explicitDatabase
      ? normalizeNotionId(explicitDatabase)
      : normalizeConfiguredId(defaultDatabase as string, "NOTION_DATABASE_ID");
    parentType = "database_id";
    parent = { database_id: parentId };
    const titleProperty = await findDatabaseTitleProperty(parentId);
    properties = { [titleProperty]: { title: textRichText(title) } };
  } else if (explicitPage || defaultPage) {
    parentId = explicitPage
      ? normalizeNotionId(explicitPage)
      : normalizeConfiguredId(defaultPage as string, "NOTION_PARENT_PAGE_ID");
    parentType = "page_id";
    parent = { page_id: parentId };
    properties = { title: { title: textRichText(title) } };
  } else {
    throw new Error(
      "No Notion parent configured. Set NOTION_DATABASE_ID or NOTION_PARENT_PAGE_ID in Team Settings, or pass database_id/parent_page_id.",
    );
  }

  const blocks = markdownToNotionBlocks(input.content ?? "");
  const body: Record<string, unknown> = {
    parent,
    properties,
    ...(blocks.length ? { children: blocks.slice(0, 100) } : {}),
  };

  const raw = await notionRequest<Record<string, unknown>>("POST", "/pages", { body });
  const createdId = typeof raw.id === "string" && raw.id ? raw.id : null;
  if (!createdId) throw new Error("Notion did not return an id for the created page.");

  let blocksAdded = Math.min(blocks.length, 100);
  if (blocks.length > 100) {
    blocksAdded += await appendBlocks(createdId, blocks.slice(100));
  }

  return {
    id: createdId,
    title: titleFromPageObject(raw) || title,
    url: typeof raw.url === "string" ? raw.url : notionPageUrl(createdId),
    parent_type: parentType,
    parent_id: parentId,
    blocks_added: blocksAdded,
  };
}

/**
 * Create a page at the workspace level (no parent page/database). Notion allows
 * this for public connections and personal access tokens; internal connections
 * must create pages under a page or database they can access.
 */
export async function createWorkspaceNotionPage(input: {
  title: string;
  content?: string;
}): Promise<NotionCreatedPage> {
  assertTeamPresent();
  const title = input.title?.trim();
  if (!title) throw new Error("title is required to create a Notion page.");
  const blocks = markdownToNotionBlocks(input.content ?? "");
  const body: Record<string, unknown> = {
    parent: { type: "workspace", workspace: true },
    properties: { title: { title: textRichText(title) } },
    ...(blocks.length ? { children: blocks.slice(0, 100) } : {}),
  };
  const raw = await notionRequest<Record<string, unknown>>("POST", "/pages", { body });
  const createdId = typeof raw.id === "string" && raw.id ? raw.id : null;
  if (!createdId) throw new Error("Notion did not return an id for the created page.");
  let blocksAdded = Math.min(blocks.length, 100);
  if (blocks.length > 100) {
    blocksAdded += await appendBlocks(createdId, blocks.slice(100));
  }
  return {
    id: createdId,
    title: titleFromPageObject(raw) || title,
    url: typeof raw.url === "string" ? raw.url : notionPageUrl(createdId),
    parent_type: "workspace",
    parent_id: null,
    blocks_added: blocksAdded,
  };
}

export async function createNotionDatabase(input: {
  parentPageId: string;
  title: string;
  properties?: Record<string, Record<string, unknown>>;
}): Promise<NotionCreatedDatabase> {
  assertTeamPresent();
  const title = input.title?.trim();
  if (!title) throw new Error("title is required to create a Notion database.");
  const parentPageId = normalizeNotionId(input.parentPageId);
  const properties = input.properties ?? {
    Name: { title: {} },
    Tags: { multi_select: { options: [] } },
    Source: { rich_text: {} },
  };
  const raw = await notionRequest<Record<string, unknown>>("POST", "/databases", {
    body: {
      parent: { type: "page_id", page_id: parentPageId },
      title: textRichText(title),
      properties,
    },
  });
  const createdId = typeof raw.id === "string" && raw.id ? raw.id : null;
  if (!createdId) throw new Error("Notion did not return an id for the created database.");
  const schema = asRecord(raw.properties);
  const mapped: Record<string, string> = {};
  for (const [name, value] of Object.entries(schema)) {
    const prop = asRecord(value);
    mapped[name] =
      typeof prop.type === "string"
        ? prop.type
        : Object.keys(prop).find((key) => key !== "id" && key !== "name") ?? "unknown";
  }
  return {
    id: createdId,
    title: titleFromObject(raw) || title,
    url: typeof raw.url === "string" ? raw.url : notionPageUrl(createdId),
    parent_page_id: parentPageId,
    properties: mapped,
  };
}

export async function appendNotionContent(
  pageIdOrUrl: string,
  content: string,
): Promise<{ page_id: string; blocks_added: number; url: string }> {
  assertTeamPresent();
  const id = normalizeNotionId(pageIdOrUrl);
  const blocks = markdownToNotionBlocks(content);
  if (!blocks.length) throw new Error("No content blocks to append.");
  const blocksAdded = await appendBlocks(id, blocks);
  return { page_id: id, blocks_added: blocksAdded, url: notionPageUrl(id) };
}

export async function updateNotionPage(input: {
  pageId: string;
  title?: string;
  archived?: boolean;
}): Promise<NotionUpdatedPage> {
  assertTeamPresent();
  const id = normalizeNotionId(input.pageId);
  const current = await notionRequest<Record<string, unknown>>("GET", `/pages/${id}`);
  const body: Record<string, unknown> = {};
  const title = input.title?.trim();
  if (title) {
    const properties = asRecord(current.properties);
    let titleKey = "title";
    for (const [name, value] of Object.entries(properties)) {
      if (asRecord(value).type === "title") {
        titleKey = name;
        break;
      }
    }
    body.properties = { [titleKey]: { title: textRichText(title) } };
  }
  if (typeof input.archived === "boolean") body.archived = input.archived;
  if (!Object.keys(body).length) {
    throw new Error("Nothing to update: provide title and/or archived.");
  }

  const raw = await notionRequest<Record<string, unknown>>("PATCH", `/pages/${id}`, { body });
  return {
    id: typeof raw.id === "string" ? raw.id : id,
    title: titleFromPageObject(raw) || title || titleFromPageObject(current) || "Untitled",
    url: typeof raw.url === "string" ? raw.url : notionPageUrl(id),
    archived:
      typeof raw.archived === "boolean"
        ? raw.archived
        : typeof input.archived === "boolean"
          ? input.archived
          : null,
  };
}


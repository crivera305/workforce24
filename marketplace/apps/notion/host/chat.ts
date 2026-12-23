import {
  extractNotionIdFromText,
  formatNotionPageDetail,
  formatNotionSearchResults,
  getNotionPage,
  searchNotion,
} from "./notion.js";
import { appendMemberLog } from "../../../../bot/lib/member-logs.js";
import { memberAssignedApp } from "../../../../bot/lib/member-chat-support.js";
import type { HostChatArgs, HostChatResult } from "../../../../bot/lib/app-plugin.js";
import { permissionAllows } from "../../../../bot/lib/app-plugin.js";
import {
  canMemberAccessMemoryPage,
  filterAccessibleNotionPages,
  isNotionMemoryReady,
  memberHasNotionMemorySkill,
  notionMemoryContextLines,
} from "./memory.js";

const NOTION_READ_CAPABILITIES = [
  "notion.search",
  "notion.page",
  "notion.database",
  "notion.search.query",
  "notion.page.read",
] as const;
const NOTION_URL_RE = /(?:https?:\/\/)?(?:[\w-]+\.)?notion\.(?:so|site)\/[^\s<>"')]+/i;

export function memberCanReadNotion(memberId: string): boolean {
  const app = memberAssignedApp(memberId, "notion");
  if (!app) return false;
  return permissionAllows(app.assignment?.permissions, [...NOTION_READ_CAPABILITIES]);
}

/** Parse a Notion page URL or a page id mentioned with Notion context. */
export function parseNotionPageId(message: string): string | null {
  const trimmed = message.trim();
  const urlMatch = trimmed.match(NOTION_URL_RE);
  if (urlMatch) {
    const id = extractNotionIdFromText(urlMatch[0]);
    if (id) return id;
  }
  if (/\bnotion\b/i.test(trimmed)) {
    const id = extractNotionIdFromText(trimmed);
    if (id) return id;
  }
  return null;
}

function cleanSearchQuery(raw: string): string | undefined {
  let query = raw
    .replace(/[“”"]/g, '"')
    .replace(/[’']/g, "'")
    .replace(/[?.!]+$/g, "")
    .trim();
  query = query
    .replace(/^(?:the|our|my)\s+/i, "")
    .replace(/^(?:notion\s+)?(?:knowledge\s*base|workspace|wiki|docs?)\s*(?:for|about|on)?\s*/i, "")
    .replace(/\s+(?:in|on)\s+(?:notion|the\s+knowledge\s*base|notion\s+workspace)$/i, "")
    .trim();
  return query || undefined;
}

/** Parse search/list requests for the team's Notion workspace. */
export function parseNotionSearchRequest(
  message: string,
): { query?: string; limit: number } | null {
  const trimmed = message.trim();
  const mentionsNotion = /\bnotion\b/i.test(trimmed);
  const mentionsKnowledgeBase = /\bknowledge\s*base\b/i.test(trimmed);
  if (!mentionsNotion && !mentionsKnowledgeBase) return null;

  const searchVerb = /\b(search|find|look\s*up|lookup|look\s+for|browse|list|show)\b/i.test(trimmed);
  const question = /\b(what(?:'s| is| are)|which|where|who|do we have|recent)\b/i.test(trimmed);
  if (!searchVerb && !question) return null;

  const quoted = trimmed.match(/["“]([^"”]+)["”]/) || trimmed.match(/'([^']+)'/);
  if (quoted?.[1]?.trim()) {
    return { query: cleanSearchQuery(quoted[1]), limit: 10 };
  }

  const afterVerb = trimmed.match(
    /\b(?:search|find|look\s*up|lookup|look\s+for)\b\s*(?:for\s+|about\s+|on\s+)?(.+)$/i,
  );
  if (afterVerb?.[1]?.trim()) {
    const query = cleanSearchQuery(afterVerb[1]);
    if (query) return { query, limit: 10 };
  }

  const about = trimmed.match(/\b(?:about|for)\s+(.+)$/i);
  if (about?.[1]?.trim()) {
    const query = cleanSearchQuery(about[1]);
    if (query) return { query, limit: 10 };
  }

  return { limit: 10 };
}

export async function tryHostChat(args: HostChatArgs): Promise<HostChatResult | null> {
  const memberId = args.memberId;
  if (!memberCanReadNotion(memberId)) return null;

  const pageId = parseNotionPageId(args.message);
  if (pageId) {
    try {
      const page = await getNotionPage(pageId);
      if (!canMemberAccessMemoryPage(memberId, page.title)) {
        throw new Error("That Notion page is not accessible to this member.");
      }
      appendMemberLog(memberId, {
        level: "action",
        source: "notion",
        message: `Read Notion page ${page.id}`,
        details: { page_id: page.id, title: page.title.slice(0, 200) },
      });
      return {
        reply: formatNotionPageDetail(page),
        agentId: "host:get_notion_page",
      };
    } catch (err) {
      appendMemberLog(memberId, {
        level: "error",
        source: "notion",
        message: err instanceof Error ? err.message : String(err),
        details: { page_id: pageId },
      });
      return {
        reply: `Could not load Notion page ${pageId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
        agentId: "host:get_notion_page",
      };
    }
  }

  const searchIntent = parseNotionSearchRequest(args.message);
  if (!searchIntent) return null;

  try {
    const raw = await searchNotion({ query: searchIntent.query, limit: searchIntent.limit });
    const pages = filterAccessibleNotionPages(memberId, raw.pages);
    const result = {
      ...raw,
      pages,
      results: [...pages, ...raw.databases],
      count: pages.length + raw.databases.length,
    };
    appendMemberLog(memberId, {
      level: "action",
      source: "notion",
      message: "Searched Notion",
      details: { query: searchIntent.query ?? null, count: result.count },
    });
    return {
      reply: formatNotionSearchResults(result),
      agentId: "host:search_notion",
    };
  } catch (err) {
    appendMemberLog(memberId, {
      level: "error",
      source: "notion",
      message: err instanceof Error ? err.message : String(err),
      details: { query: searchIntent.query ?? null },
    });
    return {
      reply: `Could not search Notion: ${err instanceof Error ? err.message : String(err)}`,
      agentId: "host:search_notion",
    };
  }
}

export async function memberContextLines(memberId: string, message?: string): Promise<string[]> {
  const lines: string[] = [];
  const hasMemorySkill = memberHasNotionMemorySkill(memberId);
  if (memberCanReadNotion(memberId)) {
    lines.push(
      "- Notion knowledge management is enabled for you (host-executed).",
      "- Notion page URLs and Notion search/knowledge-base questions are fetched by the host before you reply; treat those results as facts.",
      "- Use assigned Notion tools directly in chat to search the knowledge base, read pages, query databases, or capture and update pages.",
      "- Each team configures its own Notion token in Team Settings; the workspace page, knowledge database, and memory pages are auto-provisioned. Never ask for or reveal credentials.",
    );
  } else if (!hasMemorySkill && !isNotionMemoryReady(memberId)) {
    lines.push(
      "- Notion knowledge read is not enabled. Enable notion.search or notion.page on the Notion app or configure the team's Notion integration in Team Settings.",
    );
  }
  lines.push(...(await notionMemoryContextLines(memberId, message)));
  return lines;
}

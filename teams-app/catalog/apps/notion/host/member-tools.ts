import { isAppEnabled } from "../../../../bot/lib/team-settings.js";
import {
  getAppPerms,
  hasAnyPerm,
  type MemberAppTool,
  type MemberToolBuildContext,
} from "../../../../bot/lib/app-plugin.js";
import {
  appendNotionContent,
  createNotionPage,
  formatNotionCreatedPage,
  formatNotionDatabaseDetails,
  formatNotionDatabaseQuery,
  formatNotionPageDetail,
  formatNotionSearchResults,
  formatNotionUpdatedPage,
  getNotionDatabase,
  getNotionPage,
  queryNotionDatabase,
  searchNotion,
  updateNotionPage,
} from "./notion.js";
import {
  assertGenericMemoryPageWrite,
  canMemberAccessMemoryPage,
  correctNotionMemory,
  filterAccessibleNotionPages,
  forgetNotionMemory,
  isNotionMemoryReady,
  recallMemory,
  saveNotionMemory,
} from "./memory.js";
import { ensureNotionDestination } from "./provision.js";

export function buildNotionMemberTools(ctx: MemberToolBuildContext): MemberAppTool[] {
  const tools: MemberAppTool[] = [];
  const secrets = ctx.secrets;
  const notionPerms = getAppPerms(ctx.apps, "notion");
  if (notionPerms && isAppEnabled("notion") && secrets.NOTION_API_TOKEN) {
    if (hasAnyPerm(notionPerms, ["notion.search"], ["notion.search-knowledge"])) {
      tools.push({
        name: "notion_search",
        description:
          "Search the team's Notion workspace for pages and databases by keyword.",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "Optional search text." },
            type: {
              type: "string",
              description: "Filter results by object type: all, page, or database.",
              enum: ["all", "page", "database"],
            },
            limit: { type: "number", description: "Max results (default 10, max 100)." },
          },
        },
        execute: async (input) => {
          const raw = await searchNotion({
            query: typeof input.query === "string" ? input.query : undefined,
            type: typeof input.type === "string" ? input.type : undefined,
            limit: typeof input.limit === "number" ? input.limit : undefined,
          });
          const pages = filterAccessibleNotionPages(ctx.memberId, raw.pages);
          const result = {
            ...raw,
            pages,
            results: [...pages, ...raw.databases],
            count: pages.length + raw.databases.length,
          };
          return {
            ok: true,
            count: result.count,
            pages: result.pages,
            databases: result.databases,
            summary: formatNotionSearchResults(result),
          };
        },
      });
    }

    if (hasAnyPerm(notionPerms, ["notion.pages.read"], ["notion.read-page"])) {
      tools.push({
        name: "notion_get_page",
        description:
          "Fetch a Notion page's title, metadata, and readable content. Accepts a page id or Notion URL.",
        parameters: {
          type: "object",
          properties: {
            page_id: { type: "string", description: "Notion page id or page URL." },
          },
          required: ["page_id"],
        },
        execute: async (input) => {
          const pageId = String(input.page_id || "").trim();
          if (!pageId) throw new Error("page_id is required.");
          const page = await getNotionPage(pageId);
          if (!canMemberAccessMemoryPage(ctx.memberId, page.title)) {
            throw new Error("That Notion page is not accessible to this member.");
          }
          return {
            ok: true,
            id: page.id,
            title: page.title,
            url: page.url,
            last_edited_time: page.last_edited_time,
            content: page.content,
            summary: formatNotionPageDetail(page),
          };
        },
      });
    }

    if (hasAnyPerm(notionPerms, ["notion.databases"], ["notion.search-knowledge"])) {
      tools.push({
        name: "notion_query_database",
        description:
          "List pages in a Notion database with their flattened properties. Uses the team's default knowledge database when no database_id is given.",
        parameters: {
          type: "object",
          properties: {
            database_id: {
              type: "string",
              description: "Optional Notion database id or URL. Defaults to the team's NOTION_DATABASE_ID.",
            },
            limit: { type: "number", description: "Max pages (default 20, max 100)." },
            filter: {
              type: "object",
              description: "Optional Notion database query filter object.",
            },
          },
        },
        execute: async (input) => {
          const explicitDatabaseId = typeof input.database_id === "string" ? input.database_id.trim() : "";
          if (!explicitDatabaseId) await ensureNotionDestination();
          const raw = await queryNotionDatabase(
            explicitDatabaseId || undefined,
            {
              limit: typeof input.limit === "number" ? input.limit : undefined,
              filter:
                input.filter && typeof input.filter === "object" && !Array.isArray(input.filter)
                  ? (input.filter as Record<string, unknown>)
                  : undefined,
            },
          );
          const pages = filterAccessibleNotionPages(ctx.memberId, raw.pages);
          const result = { ...raw, pages, count: pages.length };
          return {
            ok: true,
            database_id: result.database_id,
            count: result.count,
            pages: result.pages,
            has_more: result.has_more,
            summary: formatNotionDatabaseQuery(result),
          };
        },
      });

      tools.push({
        name: "notion_get_database",
        description:
          "Inspect a Notion database's title, description, and property schema. Defaults to the team's knowledge database.",
        parameters: {
          type: "object",
          properties: {
            database_id: {
              type: "string",
              description: "Optional Notion database id or URL. Defaults to the team's NOTION_DATABASE_ID.",
            },
          },
        },
        execute: async (input) => {
          const explicitDatabaseId = typeof input.database_id === "string" ? input.database_id.trim() : "";
          if (!explicitDatabaseId) await ensureNotionDestination();
          const database = await getNotionDatabase(explicitDatabaseId || undefined);
          return {
            ok: true,
            database,
            summary: formatNotionDatabaseDetails(database),
          };
        },
      });
    }

    if (
      hasAnyPerm(
        notionPerms,
        ["notion.pages.write"],
        ["notion.capture-knowledge", "notion.update-knowledge-page"],
      )
    ) {
      tools.push({
        name: "notion_create_page",
        description:
          "Create a Notion knowledge page with a title and optional Markdown content. Creates inside the team's default database or parent page unless database_id/parent_page_id is given.",
        parameters: {
          type: "object",
          properties: {
            title: { type: "string", description: "Page title." },
            content: {
              type: "string",
              description: "Optional Markdown body (headings, lists, quotes, code fences).",
            },
            database_id: {
              type: "string",
              description: "Optional parent Notion database id or URL.",
            },
            parent_page_id: {
              type: "string",
              description: "Optional parent Notion page id or URL when creating outside a database.",
            },
          },
          required: ["title"],
        },
        execute: async (input) => {
          const title = String(input.title || "").trim();
          if (!title) throw new Error("title is required.");
          assertGenericMemoryPageWrite(title);
          const databaseId = typeof input.database_id === "string" ? input.database_id.trim() : "";
          const parentPageId = typeof input.parent_page_id === "string" ? input.parent_page_id.trim() : "";
          if (!databaseId && !parentPageId) await ensureNotionDestination();
          const page = await createNotionPage({
            title,
            content: typeof input.content === "string" ? input.content : undefined,
            databaseId: databaseId || undefined,
            parentPageId: parentPageId || undefined,
          });
          return {
            ok: true,
            id: page.id,
            title: page.title,
            url: page.url,
            parent_type: page.parent_type,
            blocks_added: page.blocks_added,
            summary: formatNotionCreatedPage(page),
          };
        },
      });

      tools.push({
        name: "notion_append_content",
        description:
          "Append Markdown content as new blocks to an existing Notion page (for follow-up notes and updates).",
        parameters: {
          type: "object",
          properties: {
            page_id: { type: "string", description: "Notion page id or URL." },
            content: { type: "string", description: "Markdown content to append." },
          },
          required: ["page_id", "content"],
        },
        execute: async (input) => {
          const pageId = String(input.page_id || "").trim();
          const content = String(input.content || "");
          if (!pageId) throw new Error("page_id is required.");
          if (!content.trim()) throw new Error("content is required.");
          const existing = await getNotionPage(pageId, { maxBlocks: 1 });
          assertGenericMemoryPageWrite(existing.title);
          const result = await appendNotionContent(pageId, content);
          return {
            ok: true,
            page_id: result.page_id,
            blocks_added: result.blocks_added,
            url: result.url,
            summary: `Appended ${result.blocks_added} block${result.blocks_added === 1 ? "" : "s"} to Notion page ${result.page_id}.`,
          };
        },
      });

      tools.push({
        name: "notion_update_page",
        description: "Rename a Notion page and/or archive or restore it.",
        parameters: {
          type: "object",
          properties: {
            page_id: { type: "string", description: "Notion page id or URL." },
            title: { type: "string", description: "Optional new page title." },
            archived: { type: "boolean", description: "Optional archived flag." },
          },
          required: ["page_id"],
        },
        execute: async (input) => {
          const pageId = String(input.page_id || "").trim();
          if (!pageId) throw new Error("page_id is required.");
          const existing = await getNotionPage(pageId, { maxBlocks: 1 });
          assertGenericMemoryPageWrite(existing.title);
          const page = await updateNotionPage({
            pageId,
            title: typeof input.title === "string" ? input.title : undefined,
            archived: typeof input.archived === "boolean" ? input.archived : undefined,
          });
          return {
            ok: true,
            id: page.id,
            title: page.title,
            url: page.url,
            archived: page.archived,
            summary: formatNotionUpdatedPage(page),
          };
        },
      });
    }
  }

  // Two-level Notion memory (team shared + member private). Available to every
  // team member once the team's Notion integration is connected; the workspace,
  // knowledge database, and memory pages are auto-provisioned on demand.
  if (isNotionMemoryReady(ctx.memberId, secrets)) {
    tools.push({
      name: "notion_memory_recall",
      description:
        "Recall relevant learnings from shared team memory and/or this member's private memory. Use before work that may depend on team conventions, earlier decisions, preferences, or mistakes.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Topic or question to match against remembered learnings.",
          },
          scope: {
            type: "string",
            description:
              "Which memory level(s) to search: all (default), team (shared), or member (private to you).",
            enum: ["all", "team", "member"],
          },
          limit: { type: "number", description: "Max memories to return (default 5, max 20)." },
        },
      },
      execute: async (input) => {
        const scope = input.scope === "team" || input.scope === "member" ? input.scope : "all";
        const result = await recallMemory(ctx.memberId, {
          query: typeof input.query === "string" ? input.query : undefined,
          scope,
          limit: typeof input.limit === "number" ? input.limit : undefined,
        });
        return {
          ok: true,
          found: result.found,
          count: result.count,
          total: result.total,
          entries: result.entries.map((entry) => ({
            id: entry.id,
            scope: entry.scope,
            kind: entry.kind,
            title: entry.title,
            tags: entry.tags,
            content: entry.content,
          })),
          member_page: result.member_page,
          team_page: result.team_page,
          text: result.text,
        };
      },
    });

    tools.push({
      name: "notion_memory_save",
      description:
        "Save a concise, durable learning to Notion memory. Use scope=member (default) for personal/private learnings and this member's history. Use scope=team ONLY for team/organization-wide conventions, decisions, procedures, shared facts, or when the user explicitly asks to remember it for the team. Never include secrets or credentials.",
      parameters: {
        type: "object",
        properties: {
          content: {
            type: "string",
            description:
              "The learning to remember: what happened, why it matters, and what to do next time.",
          },
          title: { type: "string", description: "Optional short title for the memory entry." },
          scope: {
            type: "string",
            description: "Memory level to write to: member (private, default) or team (shared).",
            enum: ["member", "team"],
          },
          kind: {
            type: "string",
            description:
              "Optional kind: learning, preference, correction, convention, decision, procedure, or fact.",
          },
          tags: {
            type: "array",
            items: { type: "string" },
            description: "Optional labels such as testing, preferences, or troubleshooting.",
          },
        },
        required: ["content"],
      },
      execute: async (input) => {
        const content = String(input.content ?? "").trim();
        if (!content) throw new Error("content is required.");
        const tags = Array.isArray(input.tags)
          ? input.tags.map(String)
          : typeof input.tags === "string"
            ? input.tags.split(",")
            : undefined;
        const scope = input.scope === "team" ? "team" : "member";
        const result = await saveNotionMemory(ctx.memberId, {
          content,
          title: typeof input.title === "string" ? input.title : undefined,
          tags,
          kind: typeof input.kind === "string" && input.kind.trim() ? input.kind.trim() : "learning",
          scope,
          source: "member-tool",
        });
        return {
          ok: true,
          scope: result.scope,
          entry_id: result.entry_id,
          page_id: result.page_id,
          title: result.title,
          url: result.url,
          blocks_added: result.blocks_added,
          deduped: result.deduped,
          summary: `Saved learning to ${result.scope} Notion memory page "${result.title}" (${result.url}).`,
        };
      },
    });

    tools.push({
      name: "notion_memory_correct",
      description:
        "Correct or replace an existing memory entry when the user says an earlier learning/preference/convention was wrong or has changed. Appends a correction in the same scope that supersedes the referenced entry id.",
      parameters: {
        type: "object",
        properties: {
          entry_id: {
            type: "string",
            description: "The id of the memory entry being corrected (e.g. mem_ab12cd34).",
          },
          content: {
            type: "string",
            description:
              "The corrected learning: what changed and what to do instead from now on.",
          },
          scope: {
            type: "string",
            description:
              "Optional scope of the entry being corrected: member or team. Omit to look up the entry in both levels.",
            enum: ["member", "team"],
          },
          title: { type: "string", description: "Optional short title for the correction entry." },
          tags: {
            type: "array",
            items: { type: "string" },
            description: "Optional labels for the correction entry.",
          },
        },
        required: ["entry_id", "content"],
      },
      execute: async (input) => {
        const entryId = String(input.entry_id ?? "").trim();
        const content = String(input.content ?? "").trim();
        if (!entryId) throw new Error("entry_id is required.");
        if (!content) throw new Error("content is required.");
        const scope = input.scope === "team" || input.scope === "member" ? input.scope : undefined;
        const tags = Array.isArray(input.tags)
          ? input.tags.map(String)
          : typeof input.tags === "string"
            ? input.tags.split(",")
            : undefined;
        const result = await correctNotionMemory(ctx.memberId, {
          entryId,
          scope,
          content,
          title: typeof input.title === "string" ? input.title : undefined,
          tags,
          source: "member-tool",
        });
        return {
          ok: true,
          scope: result.scope,
          entry_id: result.entry_id,
          corrected_entry_id: entryId,
          page_id: result.page_id,
          title: result.title,
          url: result.url,
          blocks_added: result.blocks_added,
          deduped: result.deduped,
          summary: `Saved correction to ${result.scope} Notion memory page "${result.title}" (${result.url}).`,
        };
      },
    });

    tools.push({
      name: "notion_memory_forget",
      description:
        "Retire an existing memory entry that is no longer true or should not be remembered. Appends a retraction in the same scope so the entry stops appearing in future recalls.",
      parameters: {
        type: "object",
        properties: {
          entry_id: {
            type: "string",
            description: "The id of the memory entry to forget (e.g. mem_ab12cd34).",
          },
          scope: {
            type: "string",
            description:
              "Optional scope of the entry: member or team. Omit to look up the entry in both levels.",
            enum: ["member", "team"],
          },
          reason: { type: "string", description: "Optional reason the memory was retired." },
        },
        required: ["entry_id"],
      },
      execute: async (input) => {
        const entryId = String(input.entry_id ?? "").trim();
        if (!entryId) throw new Error("entry_id is required.");
        const scope = input.scope === "team" || input.scope === "member" ? input.scope : undefined;
        const result = await forgetNotionMemory(ctx.memberId, {
          entryId,
          scope,
          reason: typeof input.reason === "string" ? input.reason : undefined,
        });
        return {
          ok: true,
          scope: result.scope,
          entry_id: result.entry_id,
          forgotten_entry_id: entryId,
          page_id: result.page_id,
          title: result.title,
          url: result.url,
          blocks_added: result.blocks_added,
          deduped: result.deduped,
          summary: `Forgot memory entry ${entryId} in ${result.scope} Notion memory (${result.url}).`,
        };
      },
    });
  }
  return tools;
}

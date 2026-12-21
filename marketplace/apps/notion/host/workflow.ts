import type { WorkflowStep } from "../../../../bot/lib/types.js";
import type {
  StepRunContext,
  WorkflowExecuteHelpers,
  WorkflowStepTypeDef,
} from "../../../../bot/lib/app-plugin.js";
import {
  appendNotionContent,
  createNotionPage,
  formatNotionCreatedPage,
  formatNotionDatabaseQuery,
  formatNotionPageDetail,
  formatNotionSearchResults,
  formatNotionUpdatedPage,
  getNotionPage,
  queryNotionDatabase,
  searchNotion,
  updateNotionPage,
} from "./notion.js";
import { ensureNotionDestination } from "./provision.js";

const SEARCH_TYPE_OPTIONS = [
  { value: "all", label: "Pages and databases" },
  { value: "page", label: "Pages only" },
  { value: "database", label: "Databases only" },
];

const ARCHIVED_OPTIONS = [
  { value: "", label: "Keep current" },
  { value: "false", label: "Restore (not archived)" },
  { value: "true", label: "Archive" },
];

export const workflowSteps: WorkflowStepTypeDef[] = [
  {
    type: "notion.search",
    label: "Notion: search",
    description:
      "Search the team's Notion workspace for pages and databases by keyword. Returns titles, ids, links, and edit timestamps.",
    fields: [
      { key: "query", label: "Search query (optional)", placeholder: "{{input.query}}" },
      {
        key: "type",
        label: "Result type",
        defaultValue: "all",
        options: SEARCH_TYPE_OPTIONS,
      },
      { key: "limit", label: "Limit", placeholder: "10", defaultValue: "10" },
    ],
    outputs: [
      { key: "text", label: "Search results" },
      { key: "count", label: "Result count" },
      { key: "pages", label: "Pages JSON" },
      { key: "databases", label: "Databases JSON" },
      { key: "empty", label: "No results" },
      { key: "id", label: "First result id" },
      { key: "title", label: "First result title" },
      { key: "url", label: "First result URL" },
    ],
  },
  {
    type: "notion.get_page",
    label: "Notion: get page",
    description:
      "Fetch a Notion page and its readable block content. Accepts a Notion page id or Notion URL.",
    fields: [
      {
        key: "page_id",
        label: "Page id or URL",
        placeholder: "{{input.page_id}} or https://www.notion.so/…",
        required: true,
      },
    ],
    outputs: [
      { key: "text", label: "Page content" },
      { key: "title", label: "Page title" },
      { key: "id", label: "Page id" },
      { key: "url", label: "Notion URL" },
      { key: "content", label: "Readable content" },
      { key: "last_edited_time", label: "Last edited" },
    ],
  },
  {
    type: "notion.query_database",
    label: "Notion: query database",
    description:
      "List pages in a Notion database with flattened properties. Leave database_id blank to use the team's default Notion database.",
    fields: [
      {
        key: "database_id",
        label: "Database id or URL (optional)",
        placeholder: "Defaults to the team's NOTION_DATABASE_ID",
      },
      { key: "limit", label: "Limit", placeholder: "20", defaultValue: "20" },
    ],
    outputs: [
      { key: "text", label: "Database pages" },
      { key: "count", label: "Page count" },
      { key: "empty", label: "No pages" },
      { key: "database_id", label: "Database id" },
      { key: "pages", label: "Pages JSON" },
      { key: "id", label: "First page id" },
      { key: "title", label: "First page title" },
      { key: "url", label: "First page URL" },
    ],
  },
  {
    type: "notion.create_page",
    label: "Notion: create page",
    description:
      "Create a page in the team's default Notion database or parent page. Optional Markdown content becomes page blocks.",
    fields: [
      { key: "title", label: "Page title", placeholder: "{{input.title}}", required: true },
      { key: "content", label: "Page content (Markdown)", placeholder: "{{previous.text}}" },
      {
        key: "database_id",
        label: "Database id or URL (optional)",
        placeholder: "Defaults to the team's NOTION_DATABASE_ID",
      },
      {
        key: "parent_page_id",
        label: "Parent page id or URL (optional)",
        placeholder: "Used when no database is configured",
      },
    ],
    outputs: [
      { key: "text", label: "Created page summary" },
      { key: "id", label: "Page id" },
      { key: "title", label: "Page title" },
      { key: "url", label: "Notion URL" },
      { key: "parent_type", label: "Parent type" },
      { key: "parent_id", label: "Parent id" },
      { key: "blocks_added", label: "Blocks added" },
    ],
  },
  {
    type: "notion.append_content",
    label: "Notion: append content",
    description: "Append Markdown content as new blocks on an existing Notion page.",
    fields: [
      {
        key: "page_id",
        label: "Page id or URL",
        placeholder: "{{steps.1.output.id}} or {{input.page_id}}",
        required: true,
      },
      { key: "content", label: "Content (Markdown)", placeholder: "{{previous.text}}", required: true },
    ],
    outputs: [
      { key: "text", label: "Append summary" },
      { key: "page_id", label: "Page id" },
      { key: "blocks_added", label: "Blocks added" },
      { key: "url", label: "Notion URL" },
    ],
  },
  {
    type: "notion.update_page",
    label: "Notion: update page",
    description: "Rename a Notion page and/or archive or restore it.",
    fields: [
      {
        key: "page_id",
        label: "Page id or URL",
        placeholder: "{{steps.1.output.id}} or {{input.page_id}}",
        required: true,
      },
      { key: "title", label: "New title (optional)", placeholder: "{{previous.title}}" },
      { key: "archived", label: "Archive state", defaultValue: "", options: ARCHIVED_OPTIONS },
    ],
    outputs: [
      { key: "text", label: "Update summary" },
      { key: "id", label: "Page id" },
      { key: "title", label: "Page title" },
      { key: "url", label: "Notion URL" },
      { key: "archived", label: "Archived" },
    ],
  },
];

function parseArchivedFlag(raw: string): boolean | undefined {
  const normalized = raw.trim().toLowerCase();
  if (normalized === "true" || normalized === "1" || normalized === "yes") return true;
  if (normalized === "false" || normalized === "0" || normalized === "no") return false;
  return undefined;
}

export async function executeAppWorkflowStep(
  step: WorkflowStep,
  ctx: StepRunContext,
  helpers: WorkflowExecuteHelpers,
): Promise<unknown | undefined> {
  switch (step.type) {
    case "notion.search": {
      const query = helpers.configString(step, "query", ctx) || undefined;
      const typeRaw = helpers.configString(step, "type", ctx).trim().toLowerCase();
      const type = typeRaw === "page" || typeRaw === "database" ? typeRaw : undefined;
      const limitRaw = helpers.configString(step, "limit", ctx);
      const limit = Math.max(1, Math.min(100, Number(limitRaw || 10) || 10));
      const result = await searchNotion({ query, type, limit });
      const first = result.results[0];
      return {
        count: result.count,
        empty: result.count === 0,
        pages: result.pages,
        databases: result.databases,
        results: result.results,
        text: formatNotionSearchResults(result),
        id: first?.id ?? null,
        title: first?.title ?? null,
        url: first?.url ?? null,
      };
    }

    case "notion.get_page": {
      const pageId = helpers.configString(step, "page_id", ctx).trim();
      if (!pageId) throw new Error("Notion get page requires a page_id.");
      const page = await getNotionPage(pageId);
      return {
        id: page.id,
        title: page.title,
        url: page.url,
        content: page.content,
        last_edited_time: page.last_edited_time,
        text: formatNotionPageDetail(page),
      };
    }

    case "notion.query_database": {
      const databaseId = helpers.configString(step, "database_id", ctx).trim() || undefined;
      if (!databaseId) await ensureNotionDestination();
      const limitRaw = helpers.configString(step, "limit", ctx);
      const limit = Math.max(1, Math.min(100, Number(limitRaw || 20) || 20));
      const result = await queryNotionDatabase(databaseId, { limit });
      const first = result.pages[0];
      return {
        count: result.count,
        empty: result.count === 0,
        database_id: result.database_id,
        pages: result.pages,
        has_more: result.has_more,
        text: formatNotionDatabaseQuery(result),
        id: first?.id ?? null,
        title: first?.title ?? null,
        url: first?.url ?? null,
      };
    }

    case "notion.create_page": {
      const title = helpers.configString(step, "title", ctx).trim();
      if (!title) throw new Error("Notion create page requires a title.");
      const content = helpers.configString(step, "content", ctx);
      const databaseId = helpers.configString(step, "database_id", ctx).trim() || undefined;
      const parentPageId = helpers.configString(step, "parent_page_id", ctx).trim() || undefined;
      if (!databaseId && !parentPageId) await ensureNotionDestination();
      const page = await createNotionPage({ title, content, databaseId, parentPageId });
      return {
        id: page.id,
        title: page.title,
        url: page.url,
        parent_type: page.parent_type,
        parent_id: page.parent_id,
        blocks_added: page.blocks_added,
        text: formatNotionCreatedPage(page),
      };
    }

    case "notion.append_content": {
      const pageId = helpers.configString(step, "page_id", ctx).trim();
      const content = helpers.configString(step, "content", ctx);
      if (!pageId) throw new Error("Notion append content requires a page_id.");
      if (!content.trim()) throw new Error("Notion append content requires content.");
      const result = await appendNotionContent(pageId, content);
      return {
        page_id: result.page_id,
        blocks_added: result.blocks_added,
        url: result.url,
        text: `Appended ${result.blocks_added} block${result.blocks_added === 1 ? "" : "s"} to Notion page ${result.page_id}.`,
      };
    }

    case "notion.update_page": {
      const pageId = helpers.configString(step, "page_id", ctx).trim();
      if (!pageId) throw new Error("Notion update page requires a page_id.");
      const title = helpers.configString(step, "title", ctx).trim() || undefined;
      const archived = parseArchivedFlag(helpers.configString(step, "archived", ctx));
      const page = await updateNotionPage({ pageId, title, archived });
      return {
        id: page.id,
        title: page.title,
        url: page.url,
        archived: page.archived,
        text: formatNotionUpdatedPage(page),
      };
    }

    default:
      return undefined;
  }
}

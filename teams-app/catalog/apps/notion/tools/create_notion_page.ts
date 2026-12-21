import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { createNotionPage, formatNotionCreatedPage } from "../host/notion.js";
import { ensureNotionDestination } from "../host/provision.js";

export default defineTool({
  description: prompt`
    Create a Notion knowledge page for the current team. Uses the team's default
    NOTION_DATABASE_ID or NOTION_PARENT_PAGE_ID unless overridden. Content accepts
    lightweight Markdown (headings, lists, to-dos, quotes, code fences).
    Requires NOTION_API_TOKEN in Team Settings.
  `,
  inputSchema: z
    .object({
      title: z.string().min(1),
      content: z.string().optional(),
      database_id: z.string().optional(),
      parent_page_id: z.string().optional(),
    })
    .strict(),
  effect: "write",
  dryRunResult: ({ title, content, database_id, parent_page_id }) => ({
    dry_run: true,
    title,
    content_preview: content ? content.slice(0, 200) : "",
    database_id: database_id ?? null,
    parent_page_id: parent_page_id ?? null,
  }),
  async execute({ title, content, database_id, parent_page_id }) {
    if (!database_id && !parent_page_id) await ensureNotionDestination();
    const page = await createNotionPage({
      title,
      content,
      databaseId: database_id,
      parentPageId: parent_page_id,
    });
    return {
      id: page.id,
      title: page.title,
      url: page.url,
      parent_type: page.parent_type,
      blocks_added: page.blocks_added,
      summary: formatNotionCreatedPage(page),
    };
  },
});

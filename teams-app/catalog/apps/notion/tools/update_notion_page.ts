import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { formatNotionUpdatedPage, updateNotionPage } from "../host/notion.js";

export default defineTool({
  description: prompt`
    Rename a Notion page and/or archive or restore it for the current team.
    Requires NOTION_API_TOKEN in Team Settings.
  `,
  inputSchema: z
    .object({
      page_id: z.string().min(1),
      title: z.string().optional(),
      archived: z.boolean().optional(),
    })
    .strict(),
  effect: "write",
  dryRunResult: ({ page_id, title, archived }) => ({
    dry_run: true,
    page_id,
    title: title ?? null,
    archived: archived ?? null,
  }),
  async execute({ page_id, title, archived }) {
    const page = await updateNotionPage({ pageId: page_id, title, archived });
    return {
      id: page.id,
      title: page.title,
      url: page.url,
      archived: page.archived,
      summary: formatNotionUpdatedPage(page),
    };
  },
});

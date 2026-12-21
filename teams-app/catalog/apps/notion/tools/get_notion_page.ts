import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { formatNotionPageDetail, getNotionPage } from "../host/notion.js";

export default defineTool({
  description: prompt`
    Fetch a Notion page by page id or Notion URL and return its title, metadata,
    and readable block content for the current team.
    Requires NOTION_API_TOKEN in Team Settings.
  `,
  inputSchema: z
    .object({
      page_id: z.string().min(1),
    })
    .strict(),
  effect: "read",
  dryRunResult: ({ page_id }) => ({
    dry_run: true,
    page_id,
  }),
  async execute({ page_id }) {
    const page = await getNotionPage(page_id);
    return {
      id: page.id,
      title: page.title,
      url: page.url,
      last_edited_time: page.last_edited_time,
      content: page.content,
      summary: formatNotionPageDetail(page),
    };
  },
});

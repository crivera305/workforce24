import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { appendNotionContent } from "../host/notion.js";

export default defineTool({
  description: prompt`
    Append Markdown content as new blocks on an existing Notion page for the current team.
    Requires NOTION_API_TOKEN in Team Settings.
  `,
  inputSchema: z
    .object({
      page_id: z.string().min(1),
      content: z.string().min(1),
    })
    .strict(),
  effect: "write",
  dryRunResult: ({ page_id, content }) => ({
    dry_run: true,
    page_id,
    content_preview: content.slice(0, 200),
  }),
  async execute({ page_id, content }) {
    const result = await appendNotionContent(page_id, content);
    return {
      page_id: result.page_id,
      blocks_added: result.blocks_added,
      url: result.url,
      summary: `Appended ${result.blocks_added} block${result.blocks_added === 1 ? "" : "s"} to Notion page ${result.page_id}.`,
    };
  },
});

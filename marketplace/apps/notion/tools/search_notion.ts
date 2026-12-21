import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { formatNotionSearchResults, searchNotion } from "../host/notion.js";

export default defineTool({
  description: prompt`
    Search the current team's Notion workspace for pages and databases by keyword.
    Requires NOTION_API_TOKEN in Team Settings. Only pages and databases shared
    with the team's Notion integration are visible.
  `,
  inputSchema: z
    .object({
      query: z.string().optional(),
      type: z.enum(["all", "page", "database"]).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    })
    .strict(),
  effect: "read",
  dryRunResult: ({ query, type, limit }) => ({
    dry_run: true,
    query: query ?? null,
    type: type ?? "all",
    limit: limit ?? 10,
    results: [],
  }),
  async execute({ query, type, limit }) {
    const result = await searchNotion({ query, type, limit });
    return {
      count: result.count,
      pages: result.pages,
      databases: result.databases,
      summary: formatNotionSearchResults(result),
    };
  },
});

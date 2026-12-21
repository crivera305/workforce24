import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import {
  formatNotionDatabaseQuery,
  queryNotionDatabase,
} from "../host/notion.js";

export default defineTool({
  description: prompt`
    List pages in a Notion database for the current team, with flattened property values.
    Leave database_id empty to use the team's default NOTION_DATABASE_ID.
    Requires NOTION_API_TOKEN in Team Settings.
  `,
  inputSchema: z
    .object({
      database_id: z.string().optional(),
      limit: z.number().int().min(1).max(100).optional(),
      filter: z.record(z.string(), z.unknown()).optional(),
    })
    .strict(),
  effect: "read",
  dryRunResult: ({ database_id, limit }) => ({
    dry_run: true,
    database_id: database_id ?? null,
    limit: limit ?? 20,
    pages: [],
  }),
  async execute({ database_id, limit, filter }) {
    const result = await queryNotionDatabase(database_id, { limit, filter });
    return {
      database_id: result.database_id,
      count: result.count,
      pages: result.pages,
      has_more: result.has_more,
      summary: formatNotionDatabaseQuery(result),
    };
  },
});

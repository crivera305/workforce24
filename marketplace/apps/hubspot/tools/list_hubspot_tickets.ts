import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { searchHubSpotTickets } from "../host/hubspot.js";

export default defineTool({
  description: prompt`
    List or search HubSpot tickets for the current organization.
    Requires HUBSPOT_ACCESS_TOKEN in Team Settings with tickets scope.
  `,
  inputSchema: z
    .object({
      query: z.string().min(1).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    })
    .strict(),
  effect: "read",
  dryRunResult: ({ query, limit }) => ({
    dry_run: true,
    query: query ?? null,
    limit: limit ?? 20,
  }),
  async execute({ query, limit }) {
    return searchHubSpotTickets({ query, limit });
  },
});
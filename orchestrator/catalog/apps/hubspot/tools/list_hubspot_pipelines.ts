import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import {
  formatHubSpotTicketPipelines,
  listHubSpotTicketPipelines,
  pickHubSpotTicketPipelines,
} from "../host/hubspot.js";

export default defineTool({
  description: prompt`
    List HubSpot ticket pipelines and their stages for the current organization.
    Optionally filter by pipeline name (e.g. Support).
    Requires HUBSPOT_ACCESS_TOKEN in Team Settings.
  `,
  inputSchema: z
    .object({
      name: z.string().min(1).optional(),
    })
    .strict(),
  effect: "read",
  dryRunResult: ({ name }) => ({
    dry_run: true,
    name: name ?? null,
    pipelines: [],
  }),
  async execute({ name }) {
    const all = await listHubSpotTicketPipelines();
    const pipelines = pickHubSpotTicketPipelines(all, name);
    return {
      count: pipelines.length,
      pipelines,
      summary: formatHubSpotTicketPipelines(pipelines),
    };
  },
});

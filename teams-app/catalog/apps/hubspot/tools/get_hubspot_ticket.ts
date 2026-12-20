import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { getHubSpotTicket } from "../host/hubspot.js";

export default defineTool({
  description: prompt`
    Fetch a HubSpot support ticket by numeric id.
    Requires HUBSPOT_ACCESS_TOKEN in Team Settings with tickets scope.
  `,
  inputSchema: z
    .object({
      ticket_id: z.string().min(1),
    })
    .strict(),
  effect: "read",
  dryRunResult: ({ ticket_id }) => ({
    dry_run: true,
    ticket_id,
  }),
  async execute({ ticket_id }) {
    const ticket = await getHubSpotTicket(ticket_id);
    return {
      ticket,
    };
  },
});
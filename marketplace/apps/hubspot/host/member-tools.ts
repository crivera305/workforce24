import { isAppEnabled } from "../../../../bot/lib/team-settings.js";
import {
  getAppPerms,
  hasAnyPerm,
  type MemberAppTool,
  type MemberToolBuildContext,
} from "../../../../bot/lib/app-plugin.js";
import {
  createHubSpotTicket,
  createHubSpotTicketNote,
  getHubSpotPortalId,
  getHubSpotTicket,
  hubSpotTicketUrl,
  listHubSpotTicketPipelines,
  resolveHubSpotTicketStageId,
  searchHubSpotTickets,
} from "./hubspot.js";

export function buildHubspotMemberTools(ctx: MemberToolBuildContext): MemberAppTool[] {
  const tools: MemberAppTool[] = [];
  const secrets = ctx.secrets as Record<string, any>;
  const memberId = ctx.memberId;
  const hubspotPerms = getAppPerms(ctx.apps, "hubspot");
  if (hubspotPerms && isAppEnabled("hubspot") && secrets.HUBSPOT_ACCESS_TOKEN) {
    if (hasAnyPerm(hubspotPerms, ["hubspot.tickets"])) {
      tools.push({
        name: "hubspot_search_tickets",
        description: "Search HubSpot support tickets.",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "Optional search query text." },
            stage: { type: "string", description: "Optional HubSpot pipeline stage ID." },
            limit: { type: "number", description: "Max tickets (default 20)." },
          },
        },
        execute: async (input) => {
          const result = await searchHubSpotTickets({
            query: typeof input.query === "string" ? input.query : undefined,
            stageId: typeof input.stage === "string" ? input.stage : undefined,
            limit: typeof input.limit === "number" ? input.limit : 20,
          });
          return { ok: true, ...result };
        },
      });

      tools.push({
        name: "hubspot_get_ticket",
        description: "Fetch a single HubSpot ticket by ID.",
        parameters: {
          type: "object",
          properties: {
            ticket_id: { type: "string", description: "HubSpot ticket ID." },
          },
          required: ["ticket_id"],
        },
        execute: async (input) => {
          const ticket = await getHubSpotTicket(String(input.ticket_id || "").trim());
          return { ok: true, ticket };
        },
      });

      tools.push({
        name: "hubspot_list_pipelines",
        description: "List HubSpot ticket pipelines and stages.",
        parameters: { type: "object", properties: {} },
        execute: async () => {
          const pipelines = await listHubSpotTicketPipelines();
          return { ok: true, count: pipelines.length, pipelines };
        },
      });
    }

    if (hasAnyPerm(hubspotPerms, ["hubspot.tickets"], ["hubspot.open-support-ticket"])) {
      tools.push({
        name: "hubspot_create_ticket",
        description: "Create a HubSpot support ticket.",
        parameters: {
          type: "object",
          properties: {
            subject: { type: "string", description: "Ticket subject." },
            content: { type: "string", description: "Ticket description." },
            stage: { type: "string", description: "Optional pipeline stage label or id." },
            pipeline: { type: "string", description: "Optional pipeline label or id." },
            priority: { type: "string", description: "Optional priority such as HIGH, MEDIUM, or LOW." },
          },
          required: ["subject"],
        },
        execute: async (input) => {
          const subject = String(input.subject || "").trim();
          if (!subject) throw new Error("subject is required.");
          const stageRaw = typeof input.stage === "string" ? input.stage.trim() : "";
          const pipelineHint = typeof input.pipeline === "string" ? input.pipeline.trim() : "";
          const resolvedStage = stageRaw
            ? await resolveHubSpotTicketStageId(stageRaw, pipelineHint || null)
            : null;
          const ticket = await createHubSpotTicket({
            subject,
            content: typeof input.content === "string" ? input.content : undefined,
            pipelineId: resolvedStage?.pipelineId,
            stageId: resolvedStage?.stageId ?? (stageRaw || undefined),
            priority: typeof input.priority === "string" ? input.priority : undefined,
          });
          const portalId = await getHubSpotPortalId();
          return {
            ok: true,
            ticket,
            url: portalId ? hubSpotTicketUrl(portalId, ticket.id) : null,
          };
        },
      });
    }

    if (hasAnyPerm(hubspotPerms, ["hubspot.notes"], ["hubspot.log-activity-note"])) {
      tools.push({
        name: "hubspot_create_note",
        description: "Leave an activity note on a HubSpot ticket.",
        parameters: {
          type: "object",
          properties: {
            ticket_id: { type: "string", description: "HubSpot ticket ID." },
            body: { type: "string", description: "Note body." },
          },
          required: ["ticket_id", "body"],
        },
        execute: async (input) => {
          const note = await createHubSpotTicketNote({
            ticketId: String(input.ticket_id || "").trim(),
            body: String(input.body || "").trim(),
          });
          return { ok: true, note };
        },
      });
    }
  }

  // ---------------------------------------------------------------------------
  
  return tools;
}

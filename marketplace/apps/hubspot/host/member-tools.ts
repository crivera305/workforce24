import { isAppEnabled } from "../../../../bot/lib/team-settings.js";
import {
  getAppPerms,
  hasAnyPerm,
  type MemberAppTool,
  type MemberToolBuildContext,
} from "../../../../bot/lib/app-plugin.js";
import {
  createHubSpotContact,
  createHubSpotTicket,
  createHubSpotTicketNote,
  getHubSpotPortalId,
  getHubSpotTicket,
  hubSpotContactUrl,
  hubSpotDealUrl,
  hubSpotTicketUrl,
  listHubSpotDealPipelines,
  listHubSpotDeals,
  listHubSpotTicketPipelines,
  resolveHubSpotDealStageId,
  resolveHubSpotTicketStageId,
  searchHubSpotContacts,
  searchHubSpotTickets,
  updateHubSpotDeal,
} from "./hubspot.js";

export function buildHubspotMemberTools(ctx: MemberToolBuildContext): MemberAppTool[] {
  const tools: MemberAppTool[] = [];
  const secrets = ctx.secrets;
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

    if (hasAnyPerm(hubspotPerms, ["hubspot.contacts"], ["hubspot.find-or-create-contact"])) {
      tools.push({
        name: "hubspot_search_contacts",
        description: "Search HubSpot contacts by email, name, or company.",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "Optional search query text." },
            limit: { type: "number", description: "Max contacts (default 20)." },
          },
        },
        execute: async (input) => {
          const result = await searchHubSpotContacts({
            query: typeof input.query === "string" ? input.query : undefined,
            limit: typeof input.limit === "number" ? input.limit : 20,
          });
          return { ok: true, count: result.count, contacts: result.contacts };
        },
      });

      tools.push({
        name: "hubspot_create_contact",
        description: "Create a HubSpot contact. Search for an existing contact first.",
        parameters: {
          type: "object",
          properties: {
            email: { type: "string", description: "Contact email (required)." },
            first_name: { type: "string", description: "First name." },
            last_name: { type: "string", description: "Last name." },
            phone: { type: "string", description: "Phone number." },
            company: { type: "string", description: "Company name." },
            job_title: { type: "string", description: "Job title." },
            properties: {
              type: "object",
              description: "Optional additional HubSpot contact properties.",
            },
          },
          required: ["email"],
        },
        execute: async (input) => {
          const extra =
            input.properties && typeof input.properties === "object" && !Array.isArray(input.properties)
              ? (input.properties as Record<string, string | number | null | undefined>)
              : undefined;
          const contact = await createHubSpotContact({
            email: String(input.email || ""),
            firstName: typeof input.first_name === "string" ? input.first_name : undefined,
            lastName: typeof input.last_name === "string" ? input.last_name : undefined,
            phone: typeof input.phone === "string" ? input.phone : undefined,
            company: typeof input.company === "string" ? input.company : undefined,
            jobTitle: typeof input.job_title === "string" ? input.job_title : undefined,
            properties: extra,
          });
          const portalId = await getHubSpotPortalId();
          return {
            ok: true,
            contact,
            url: portalId ? hubSpotContactUrl(portalId, contact.id) : null,
          };
        },
      });
    }

    if (hasAnyPerm(hubspotPerms, ["hubspot.deals"], ["hubspot.update-deal-stage"])) {
      tools.push({
        name: "hubspot_list_deals",
        description: "List or search HubSpot deals, optionally filtered by stage or pipeline.",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "Optional deal name search text." },
            stage: { type: "string", description: "Optional deal stage label or ID." },
            pipeline: { type: "string", description: "Optional pipeline label or ID." },
            limit: { type: "number", description: "Max deals (default 20)." },
          },
        },
        execute: async (input) => {
          const stageRaw = typeof input.stage === "string" ? input.stage.trim() : "";
          const pipelineHint = typeof input.pipeline === "string" ? input.pipeline.trim() : "";
          const resolvedStage = stageRaw
            ? await resolveHubSpotDealStageId(stageRaw, pipelineHint || null)
            : null;
          if (stageRaw && !resolvedStage) {
            throw new Error(`No HubSpot deal stage matched "${stageRaw}".`);
          }
          const result = await listHubSpotDeals({
            query: typeof input.query === "string" ? input.query : undefined,
            limit: typeof input.limit === "number" ? input.limit : 20,
            stageId: resolvedStage?.stageId ?? (stageRaw || undefined),
            pipelineId: resolvedStage?.pipelineId ?? (pipelineHint || undefined),
          });
          return { ok: true, count: result.count, deals: result.deals };
        },
      });

      tools.push({
        name: "hubspot_list_deal_pipelines",
        description: "List HubSpot deal pipelines and stages.",
        parameters: { type: "object", properties: {} },
        execute: async () => {
          const pipelines = await listHubSpotDealPipelines();
          return { ok: true, count: pipelines.length, pipelines };
        },
      });

      tools.push({
        name: "hubspot_update_deal",
        description: "Update a HubSpot deal, including moving it to another pipeline stage.",
        parameters: {
          type: "object",
          properties: {
            deal_id: { type: "string", description: "HubSpot deal ID." },
            name: { type: "string", description: "Optional new deal name." },
            stage: { type: "string", description: "Optional destination stage label or ID." },
            pipeline: { type: "string", description: "Optional pipeline label or ID." },
            amount: { type: "number", description: "Optional deal amount." },
            close_date: { type: "string", description: "Optional close date (ISO or YYYY-MM-DD)." },
            description: { type: "string", description: "Optional deal description." },
          },
          required: ["deal_id"],
        },
        execute: async (input) => {
          const dealId = String(input.deal_id || "").trim();
          if (!dealId) throw new Error("deal_id is required.");
          const stageRaw = typeof input.stage === "string" ? input.stage.trim() : "";
          const pipelineHint = typeof input.pipeline === "string" ? input.pipeline.trim() : "";
          const resolvedStage = stageRaw
            ? await resolveHubSpotDealStageId(stageRaw, pipelineHint || null)
            : null;
          if (stageRaw && !resolvedStage) {
            throw new Error(`No HubSpot deal stage matched "${stageRaw}".`);
          }
          const deal = await updateHubSpotDeal({
            dealId,
            name: typeof input.name === "string" ? input.name : undefined,
            stageId: resolvedStage?.stageId ?? (stageRaw || undefined),
            pipelineId: resolvedStage?.pipelineId ?? (pipelineHint || undefined),
            amount: typeof input.amount === "number" ? input.amount : undefined,
            closeDate: typeof input.close_date === "string" ? input.close_date : undefined,
            description: typeof input.description === "string" ? input.description : undefined,
          });
          const portalId = await getHubSpotPortalId();
          return {
            ok: true,
            deal,
            url: portalId ? hubSpotDealUrl(portalId, deal.id) : null,
          };
        },
      });
    }
  }

  // ---------------------------------------------------------------------------

  return tools;
}

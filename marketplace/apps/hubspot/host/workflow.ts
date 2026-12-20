import type { WorkflowStep } from "../../../../bot/lib/types.js";
import type { StepRunContext, WorkflowExecuteHelpers, WorkflowStepTypeDef } from "../../../../bot/lib/app-plugin.js";
import {
  createHubSpotTicket,
  createHubSpotTicketNote,
  formatHubSpotTicketList,
  formatHubSpotTicketSummary,
  getHubSpotPortalId,
  getHubSpotTicket,
  hubSpotTicketUrl,
  resolveHubSpotTicketStageId,
  searchHubSpotTickets,
  updateHubSpotTicket,
} from "./hubspot.js";

const HUBSPOT_STAGES_SOURCE = {
  endpoint: "/api/hubspot/ticket-stages",
  itemsKey: "stages",
  emptyLabel: "Any stage",
};

const HUBSPOT_PRIORITY_OPTIONS = [
  { value: "LOW", label: "Low" },
  { value: "MEDIUM", label: "Medium" },
  { value: "HIGH", label: "High" },
  { value: "URGENT", label: "Urgent" },
];

const BOOL_OPTIONS = [
  { value: "false", label: "No" },
  { value: "true", label: "Yes" },
];

export const workflowSteps: WorkflowStepTypeDef[] = [
  {
    type: "hubspot.list_tickets",
    label: "HubSpot: list tickets",
    description:
      "Search HubSpot tickets, optionally filtered by stage. Returns full ticket details (subject, description, priority, dates, link) for each match.",
    fields: [
      { key: "stage", label: "Stage", optionsSource: HUBSPOT_STAGES_SOURCE },
      { key: "query", label: "Search query (optional)", placeholder: "VisitorHive" },
      { key: "limit", label: "Limit", placeholder: "20", defaultValue: "20" },
      {
        key: "sort",
        label: "Sort",
        defaultValue: "newest",
        options: [
          { value: "newest", label: "Newest first" },
          { value: "oldest", label: "Oldest first" },
        ],
      },
      {
        key: "require",
        label: "Fail if empty",
        defaultValue: "false",
        options: BOOL_OPTIONS,
      },
    ],
    outputs: [
      { key: "text", label: "Ticket list (full details)" },
      { key: "count", label: "Ticket count" },
      { key: "tickets", label: "Tickets JSON" },
      { key: "tickets.0.content", label: "First ticket description" },
    ],
  },
  {
    type: "hubspot.get_ticket",
    label: "HubSpot: get ticket",
    description: "Fetch full details for a single HubSpot ticket by ID.",
    fields: [
      {
        key: "ticket_id",
        label: "Ticket ID",
        placeholder: "{{input.ticket_id}} or 27460501123",
        required: true,
      },
    ],
    outputs: [
      { key: "text", label: "Ticket summary" },
      { key: "ticket.id", label: "Ticket ID" },
      { key: "ticket.properties.subject", label: "Subject" },
      { key: "ticket.properties.content", label: "Description" },
      { key: "url", label: "HubSpot URL" },
    ],
  },
  {
    type: "hubspot.create_ticket",
    label: "HubSpot: create ticket",
    description: "Create a new HubSpot ticket in a pipeline stage.",
    fields: [
      { key: "subject", label: "Subject", placeholder: "Security: Dependabot alerts", required: true },
      { key: "content", label: "Description", placeholder: "{{previous.text}}" },
      { key: "stage", label: "Stage (optional)", placeholder: "New", optionsSource: HUBSPOT_STAGES_SOURCE },
      { key: "priority", label: "Priority", options: HUBSPOT_PRIORITY_OPTIONS },
    ],
    outputs: [
      { key: "text", label: "Ticket summary" },
      { key: "id", label: "Ticket ID" },
      { key: "subject", label: "Subject" },
      { key: "url", label: "HubSpot URL" },
    ],
  },
  {
    type: "hubspot.update_ticket",
    label: "HubSpot: update ticket",
    description:
      "Update a HubSpot ticket’s description and/or move it to another pipeline stage. Use “Only run when” to gate on an earlier AI decision (e.g. {{steps.4.output.reproducible}}).",
    fields: [
      {
        key: "ticket_id",
        label: "Ticket ID",
        placeholder: "{{steps.2.output.ticket_id}}",
        required: true,
      },
      {
        key: "append_note",
        label: "Prepend note to description",
        placeholder: "{{steps.4.output.ticket_update}}",
      },
      {
        key: "content",
        label: "Replace description (optional)",
        placeholder: "Full ticket body — overrides prepend note",
      },
      {
        key: "stage",
        label: "Move to stage (optional)",
        placeholder: "Open",
        optionsSource: HUBSPOT_STAGES_SOURCE,
      },
      {
        key: "priority",
        label: "Priority (optional)",
        options: HUBSPOT_PRIORITY_OPTIONS,
      },
    ],
  },
  {
    type: "hubspot.create_note",
    label: "HubSpot: leave note on ticket",
    description:
      "Create a HubSpot engagement note on a ticket’s activity timeline (does not change the ticket description).",
    fields: [
      {
        key: "ticket_id",
        label: "Ticket ID",
        placeholder: "{{steps.1.output.id}} or {{input.ticket_id}}",
        required: true,
      },
      {
        key: "body",
        label: "Note",
        placeholder: "{{previous.text}}",
        required: true,
      },
    ],
    outputs: [
      { key: "text", label: "Note summary" },
      { key: "id", label: "Note ID" },
      { key: "ticket_id", label: "Ticket ID" },
      { key: "body", label: "Note body" },
      { key: "url", label: "Ticket URL" },
    ],
  }
];

export async function executeAppWorkflowStep(
  step: WorkflowStep,
  ctx: StepRunContext,
  helpers: WorkflowExecuteHelpers,
): Promise<unknown | undefined> {
  switch (step.type) {
    case "hubspot.list_tickets": {
        const stageHint = helpers.configString(step, "stage", ctx) || null;
        const pipelineHint = helpers.configString(step, "pipeline", ctx) || null;
        const query = helpers.configString(step, "query", ctx) || undefined;
        const limitRaw = helpers.configString(step, "limit", ctx);
        const limit = Math.max(1, Math.min(100, Number(limitRaw || 20) || 20));
        const sortRaw = helpers.configString(step, "sort", ctx).toLowerCase();
        const sort: "newest" | "oldest" =
          sortRaw === "oldest" || sortRaw === "asc" || sortRaw === "ascending"
            ? "oldest"
            : "newest";
        const requireTickets = helpers.isTruthyWhen(helpers.configString(step, "require", ctx));
        let stageMeta: {
          stageId: string;
          stageLabel: string;
          pipelineId: string;
          pipelineLabel: string;
        } | null = null;
        if (stageHint) {
          stageMeta = await resolveHubSpotTicketStageId(stageHint, pipelineHint);
          if (!stageMeta) {
            throw new Error(
              pipelineHint
                ? `No HubSpot ticket stage matched "${stageHint}" in pipeline "${pipelineHint}".`
                : `No HubSpot ticket stage matched "${stageHint}".`,
            );
          }
        }
        const result = await searchHubSpotTickets({
          query,
          limit,
          stageId: stageMeta?.stageId,
          sort,
        });
        const portalId = await getHubSpotPortalId();
        const tickets = result.tickets.map((t) => {
          const url = portalId ? hubSpotTicketUrl(portalId, t.id) : null;
          return {
            id: t.id,
            subject: t.properties.subject ?? null,
            content: t.properties.content ?? null,
            pipeline: t.properties.hs_pipeline ?? null,
            stage: t.properties.hs_pipeline_stage ?? null,
            priority: t.properties.hs_ticket_priority ?? null,
            category: t.properties.hs_ticket_category ?? null,
            owner_id: t.properties.hubspot_owner_id ?? null,
            created_at: t.properties.createdate ?? t.createdAt ?? null,
            updated_at: t.properties.hs_lastmodifieddate ?? t.updatedAt ?? null,
            url,
            text: formatHubSpotTicketSummary(t, { maxContentLength: null, url }),
          };
        });
        const count = result.count;
        if (requireTickets && tickets.length === 0) {
          const stageLabel = stageMeta?.stageLabel ?? stageHint ?? "any stage";
          throw new Error(`No HubSpot tickets found in stage "${stageLabel}".`);
        }
        const stageLabel = stageMeta?.stageLabel ?? stageHint ?? null;
        const listText = formatHubSpotTicketList(result, {
          stageLabel: stageMeta?.stageLabel,
          pipelineLabel: stageMeta?.pipelineLabel,
          portalId,
          detailed: true,
        });
        const first = tickets[0];
        const emptyText = stageLabel
          ? `No HubSpot tickets in stage "${stageLabel}". Nothing to do.`
          : "No HubSpot tickets matched. Nothing to do.";
        return {
          count,
          empty: tickets.length === 0,
          exists: tickets.length > 0,
          tickets,
          text:
            tickets.length === 0
              ? emptyText
              : tickets.length === 1 && first
                ? first.text
                : listText,
          stage: stageMeta?.stageLabel ?? null,
          sort,
          // Hoist the first match so {{steps.N.output.id}} works like get_ticket.
          id: first?.id ?? null,
          subject: first?.subject ?? null,
          content: first?.content ?? null,
          pipeline: first?.pipeline ?? null,
          priority: first?.priority ?? null,
          category: first?.category ?? null,
          owner_id: first?.owner_id ?? null,
          created_at: first?.created_at ?? null,
          updated_at: first?.updated_at ?? null,
          url: first?.url ?? null,
        };
    }
    case "hubspot.get_ticket": {
        const ticketId = helpers.configString(step, "ticket_id", ctx);
        if (!ticketId) {
          throw new Error("Ticket ID is required (e.g. {{input.ticket_id}} or a numeric ID).");
        }
        const [ticket, portalId] = await Promise.all([
          getHubSpotTicket(ticketId),
          getHubSpotPortalId(),
        ]);
        const url = portalId ? hubSpotTicketUrl(portalId, ticket.id) : null;
        const summary = formatHubSpotTicketSummary(ticket);
        const text = url ? `${summary}\nLink: ${url}` : summary;
        return {
          id: ticket.id,
          subject: ticket.properties.subject ?? null,
          content: ticket.properties.content ?? null,
          pipeline: ticket.properties.hs_pipeline ?? null,
          stage: ticket.properties.hs_pipeline_stage ?? null,
          priority: ticket.properties.hs_ticket_priority ?? null,
          category: ticket.properties.hs_ticket_category ?? null,
          owner_id: ticket.properties.hubspot_owner_id ?? null,
          created_at: ticket.properties.createdate ?? ticket.createdAt ?? null,
          updated_at: ticket.properties.hs_lastmodifieddate ?? ticket.updatedAt ?? null,
          url,
          tickets: [
            {
              id: ticket.id,
              subject: ticket.properties.subject ?? null,
              stage: ticket.properties.hs_pipeline_stage ?? null,
              url,
            },
          ],
          text,
        };
    }
    case "hubspot.create_ticket": {
        const subject = helpers.configString(step, "subject", ctx);
        if (!subject) throw new Error("Ticket subject is required.");
        const content = helpers.configString(step, "content", ctx) || undefined;
        const stageRaw = helpers.configString(step, "stage", ctx);
        const pipelineHint = helpers.configString(step, "pipeline", ctx) || null;
        const priority = helpers.configString(step, "priority", ctx) || undefined;
        const resolvedStage = stageRaw ? await resolveHubSpotTicketStageId(stageRaw, pipelineHint) : null;
        const stageId = resolvedStage?.stageId ?? (stageRaw || undefined);
        const [ticket, portalId] = await Promise.all([
          createHubSpotTicket({
            subject,
            content,
            pipelineId: resolvedStage?.pipelineId,
            stageId,
            priority,
          }),
          getHubSpotPortalId(),
        ]);
        const url = portalId ? hubSpotTicketUrl(portalId, ticket.id) : null;
        const summary = formatHubSpotTicketSummary(ticket);
        const text = url ? `${summary}\nLink: ${url}` : summary;
        return {
          id: ticket.id,
          subject: ticket.properties.subject ?? subject,
          stage: ticket.properties.hs_pipeline_stage ?? stageId ?? null,
          priority: ticket.properties.hs_ticket_priority ?? priority ?? null,
          url,
          text,
        };
    }
    case "hubspot.update_ticket": {
        const ticketId = helpers.configString(step, "ticket_id", ctx);
        if (!ticketId) throw new Error("Ticket ID is required.");
        const content = helpers.configString(step, "content", ctx) || undefined;
        const appendNote = helpers.configString(step, "append_note", ctx) || undefined;
        const stageRaw = helpers.configString(step, "stage", ctx);
        const pipelineHint = helpers.configString(step, "pipeline", ctx) || null;
        const priority = helpers.configString(step, "priority", ctx) || undefined;
        const resolvedStage = stageRaw ? await resolveHubSpotTicketStageId(stageRaw, pipelineHint) : null;
        const stageId = resolvedStage?.stageId ?? (stageRaw || undefined);
        if (!content && !appendNote && !stageId && !priority) {
          throw new Error("Provide append_note, content, stage, and/or priority to update.");
        }
        helpers.log(
          `Updating ticket ${ticketId}${stageId ? ` → stage ${resolvedStage?.stageLabel ?? stageId}` : ""}`,
        );
        const [ticket, portalId] = await Promise.all([
          updateHubSpotTicket({
            ticketId,
            content,
            appendNote,
            stageId,
            priority,
          }),
          getHubSpotPortalId(),
        ]);
        const url = portalId ? hubSpotTicketUrl(portalId, ticket.id) : null;
        const summary = formatHubSpotTicketSummary(ticket);
        const text = url ? `${summary}\nLink: ${url}` : summary;
        return {
          id: ticket.id,
          subject: ticket.properties.subject ?? null,
          content: ticket.properties.content ?? null,
          stage: ticket.properties.hs_pipeline_stage ?? stageId ?? null,
          stage_label: resolvedStage?.stageLabel ?? null,
          priority: ticket.properties.hs_ticket_priority ?? priority ?? null,
          url,
          text,
        };
    }
    case "hubspot.create_note": {
        const ticketId = helpers.configString(step, "ticket_id", ctx);
        const body = helpers.configString(step, "body", ctx);
        if (!ticketId) throw new Error("Ticket ID is required.");
        if (!body) throw new Error("Note body is required.");
        helpers.log(`Leaving note on HubSpot ticket ${ticketId}`);
        const [note, portalId] = await Promise.all([
          createHubSpotTicketNote({ ticketId, body }),
          getHubSpotPortalId(),
        ]);
        const url = portalId ? hubSpotTicketUrl(portalId, note.ticketId) : null;
        const text = url
          ? `Left note ${note.id} on ticket ${note.ticketId}\nLink: ${url}`
          : `Left note ${note.id} on ticket ${note.ticketId}`;
        return {
          id: note.id,
          note_id: note.id,
          ticket_id: note.ticketId,
          body: note.body,
          created_at: note.createdAt,
          url,
          text,
        };
    }
    default:
      return undefined;
  }
}

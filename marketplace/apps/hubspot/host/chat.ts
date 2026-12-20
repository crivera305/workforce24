import {
  formatHubSpotTicketList,
  formatHubSpotTicketPipelines,
  formatHubSpotTicketSummary,
  getHubSpotTicket,
  listHubSpotTicketPipelines,
  pickHubSpotTicketPipelines,
  resolveHubSpotTicketStageId,
  searchHubSpotTickets,
} from "./hubspot.js";
import { appendMemberLog } from "../../../../bot/lib/member-logs.js";
import { getSecretStatus } from "../../../../bot/lib/team-settings.js";
import {
  memberAssignedApp,
  resolveCapabilityActor,
} from "../../../../bot/lib/member-chat-support.js";
import type { HostChatArgs, HostChatResult } from "../../../../bot/lib/app-plugin.js";

const HUBSPOT_TICKETS_TOOL = "hubspot.tickets";

export function memberCanReadHubSpotTickets(memberId: string): boolean {
  const app = memberAssignedApp(memberId, "hubspot");
  if (!app) return false;
  const tools = app.assignment?.permissions?.tools || [];
  return tools.includes(HUBSPOT_TICKETS_TOOL);
}

const HUBSPOT_TICKET_URL_RE =
  /hubspot\.com\/contacts\/\d+\/record\/0-5\/(\d+)/i;

/** Parse HubSpot ticket record URLs or ticket ids mentioned with HubSpot context. */
export function parseHubSpotTicketId(message: string): string | null {
  const trimmed = message.trim();
  const fromUrl = trimmed.match(HUBSPOT_TICKET_URL_RE);
  if (fromUrl) return fromUrl[1];

  if (/\bhubspot\b/i.test(trimmed) && /\bticket(s)?\b/i.test(trimmed)) {
    const idMatch = trimmed.match(/\b(\d{8,})\b/);
    if (idMatch) return idMatch[1];
  }

  if (/^\d{8,}$/.test(trimmed) && /\bhubspot\b/i.test(trimmed)) {
    return trimmed;
  }

  return null;
}

/** Parse HubSpot ticket pipeline / stage questions (e.g. Support Pipeline). */
export function parseHubSpotPipelineRequest(
  message: string,
): { nameHint?: string } | null {
  const trimmed = message.trim();
  // Ticket counts/filters by stage belong to the ticket list path.
  if (
    /\bticket(s)?\b/i.test(trimmed) &&
    /\b(how many|count|in\b.*\bstage|stage\b.*\b(?:open|new|closed|backlog|testing|progress))\b/i.test(
      trimmed,
    )
  ) {
    return null;
  }

  const hasPipeline = /\bpipeline(s)?\b/i.test(trimmed);
  const hasStages = /\bstage(s)?\b/i.test(trimmed);
  if (!hasPipeline && !hasStages) return null;

  // Explicit CRM context, or bare "pipeline stages" / "what are the stages".
  const hasCrmContext = /\b(hubspot|support|ticket)\b/i.test(trimmed);
  const barePipelineStages =
    hasPipeline &&
    hasStages &&
    /\b(what|which|list|show|tell|give|are)\b/i.test(trimmed);
  if (!hasCrmContext && !barePipelineStages) return null;

  // Take the single word immediately before "pipeline" (e.g. Support pipeline).
  const named = trimmed.match(/\b([A-Za-z][A-Za-z0-9-]*)\s+pipeline\b/i);
  let nameHint = named?.[1]?.trim();
  if (
    nameHint &&
    /^(the|a|an|our|my|hubspot|ticket|tickets|crm)$/i.test(nameHint)
  ) {
    nameHint = undefined;
  }
  if (!nameHint && /\bsupport\b/i.test(trimmed)) nameHint = "Support";
  // Bare "pipeline stages" defaults to Support — the team's primary ticket pipeline.
  if (!nameHint && barePipelineStages) nameHint = "Support";
  return { nameHint };
}

/** Parse list/search/count requests for HubSpot CRM tickets. */
export function parseHubSpotTicketListRequest(
  message: string,
): { query?: string; limit?: number; stageHint?: string } | null {
  const trimmed = message.trim();
  // Pipeline schema questions are handled separately.
  if (parseHubSpotPipelineRequest(trimmed)) return null;
  if (!/\bticket(s)?\b/i.test(trimmed)) return null;

  const mentionsHubSpot = /\bhubspot\b/i.test(trimmed);
  const wantsList =
    /\b(list|show|what(?:'s| is)|under|how many|count|do we have)\b/i.test(
      trimmed,
    ) || /\bwhat\s+about\b/i.test(trimmed);
  const stageHint = parseHubSpotStageHint(trimmed);
  // Allow plain "how many tickets…" when HubSpot is the CRM source; still
  // require "hubspot" for vaguer ticket questions.
  if (!wantsList && !/\bcrm\b/i.test(trimmed) && !stageHint) return null;
  if (
    !mentionsHubSpot &&
    !/\b(how many|count|do we have)\b/i.test(trimmed) &&
    !stageHint
  ) {
    return null;
  }

  const quoted = trimmed.match(/[“"‘'](.+?)[”"’']/);
  const query = quoted?.[1]?.trim();
  return {
    query: query || undefined,
    limit: 20,
    stageHint: stageHint || undefined,
  };
}

/** Extract a ticket stage name from phrases like "stage open" / "in Open status". */
export function parseHubSpotStageHint(message: string): string | null {
  const trimmed = message.trim();
  const patterns = [
    /\bstage\s+["']?([A-Za-z][A-Za-z0-9 /-]{0,40}?)["']?(?:\s|$|\?)/i,
    /\bin\s+["']?([A-Za-z][A-Za-z0-9 /-]{0,40}?)["']?\s+(?:stage|status)\b/i,
    /\b(?:status|stage)\s+["']?([A-Za-z][A-Za-z0-9 /-]{0,40}?)["']?\s*$/i,
  ];
  for (const re of patterns) {
    const match = trimmed.match(re);
    const hint = match?.[1]?.trim();
    if (!hint) continue;
    if (/^(the|a|an|our|my|hubspot|ticket|tickets|pipeline)$/i.test(hint)) {
      continue;
    }
    return hint;
  }
  return null;
}

export async function fetchHubSpotListText(
  memberId: string,
  stageHint: string | null,
): Promise<{ text: string } | { error: string }> {
  if (!memberCanReadHubSpotTickets(memberId)) {
    return {
      error:
        "No HubSpot ticket content to share, and HubSpot ticket read is not enabled for this member.",
    };
  }
  try {
    let stageMeta: {
      stageId: string;
      stageLabel: string;
      pipelineLabel: string;
    } | null = null;
    if (stageHint) {
      stageMeta = await resolveHubSpotTicketStageId(stageHint);
      if (!stageMeta) {
        return { error: `No HubSpot ticket stage matched "${stageHint}".` };
      }
    }
    const result = await searchHubSpotTickets({
      limit: 20,
      stageId: stageMeta?.stageId,
    });
    return {
      text: formatHubSpotTicketList(result, {
        stageLabel: stageMeta?.stageLabel,
        pipelineLabel: stageMeta?.pipelineLabel,
      }),
    };
  } catch (err) {
    return {
      error: `Could not load HubSpot tickets to share: ${
        err instanceof Error ? err.message : String(err)
      }`,
    };
  }
}

export async function tryHostHubSpotFetch(
  memberId: string,
  userMessage: string,
): Promise<{ reply: string; agentId: string } | null> {
  if (!memberCanReadHubSpotTickets(memberId)) return null;

  const ticketId = parseHubSpotTicketId(userMessage);
  if (ticketId) {
    try {
      const ticket = await getHubSpotTicket(ticketId);
      const summary = formatHubSpotTicketSummary(ticket);
      appendMemberLog(memberId, {
        level: "action",
        source: "hubspot",
        message: `Fetched HubSpot ticket ${ticketId}`,
        details: {
          ticket_id: ticketId,
          subject: ticket.properties.subject?.slice(0, 200) ?? null,
        },
      });
      return {
        reply: summary,
        agentId: "host:get_hubspot_ticket",
      };
    } catch (err) {
      appendMemberLog(memberId, {
        level: "error",
        source: "hubspot",
        message: err instanceof Error ? err.message : String(err),
        details: { ticket_id: ticketId },
      });
      return {
        reply: `Could not load HubSpot ticket ${ticketId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
        agentId: "host:get_hubspot_ticket",
      };
    }
  }

  const pipelineIntent = parseHubSpotPipelineRequest(userMessage);
  if (pipelineIntent) {
    try {
      const all = await listHubSpotTicketPipelines();
      const pipelines = pickHubSpotTicketPipelines(all, pipelineIntent.nameHint);
      appendMemberLog(memberId, {
        level: "action",
        source: "hubspot",
        message: "Listed HubSpot ticket pipelines",
        details: {
          name_hint: pipelineIntent.nameHint ?? null,
          count: pipelines.length,
        },
      });
      return {
        reply: formatHubSpotTicketPipelines(pipelines),
        agentId: "host:list_hubspot_pipelines",
      };
    } catch (err) {
      appendMemberLog(memberId, {
        level: "error",
        source: "hubspot",
        message: err instanceof Error ? err.message : String(err),
        details: { name_hint: pipelineIntent.nameHint ?? null },
      });
      return {
        reply: `Could not load HubSpot ticket pipelines: ${
          err instanceof Error ? err.message : String(err)
        }`,
        agentId: "host:list_hubspot_pipelines",
      };
    }
  }

  const listIntent = parseHubSpotTicketListRequest(userMessage);
  if (!listIntent) return null;

  try {
    let stageMeta: {
      stageId: string;
      stageLabel: string;
      pipelineLabel: string;
    } | null = null;
    if (listIntent.stageHint) {
      stageMeta = await resolveHubSpotTicketStageId(listIntent.stageHint);
      if (!stageMeta) {
        return {
          reply: `No HubSpot ticket stage matched "${listIntent.stageHint}". Ask for the ticket pipeline stages to see valid names.`,
          agentId: "host:list_hubspot_tickets",
        };
      }
    }

    const result = await searchHubSpotTickets({
      query: listIntent.query,
      limit: listIntent.limit,
      stageId: stageMeta?.stageId,
    });
    appendMemberLog(memberId, {
      level: "action",
      source: "hubspot",
      message: "Listed HubSpot tickets",
      details: {
        query: listIntent.query ?? null,
        stage: stageMeta?.stageLabel ?? null,
        count: result.count,
      },
    });
    return {
      reply: formatHubSpotTicketList(result, {
        stageLabel: stageMeta?.stageLabel,
        pipelineLabel: stageMeta?.pipelineLabel,
      }),
      agentId: "host:list_hubspot_tickets",
    };
  } catch (err) {
    appendMemberLog(memberId, {
      level: "error",
      source: "hubspot",
      message: err instanceof Error ? err.message : String(err),
      details: {
        query: listIntent.query ?? null,
        stage: listIntent.stageHint ?? null,
      },
    });
    return {
      reply: `Could not list HubSpot tickets: ${
        err instanceof Error ? err.message : String(err)
      }`,
      agentId: "host:list_hubspot_tickets",
    };
  }
}


export async function tryHostChat(args: HostChatArgs): Promise<HostChatResult | null> {
  return tryHostHubSpotFetch(args.memberId, args.message);
}

export function memberContextLines(memberId: string): string[] {
  if (memberCanReadHubSpotTickets(memberId)) {
    return [
      "- HubSpot ticket read is enabled for you (host-executed).",
      "- HubSpot ticket URLs, ticket lists/counts, and Support/pipeline/stage questions are fetched by the host before you reply; use those results as facts.",
      "- Do not claim you cannot see a ticket or pipeline when the host already returned details in this conversation.",
      "- Use assigned HubSpot tools directly in chat when the user asks to look up or change tickets.",
    ];
  }
  return [
    "- HubSpot ticket read is not enabled. Enable hubspot.tickets on the HubSpot skill or assign HUBSPOT_ACCESS_TOKEN in Team Settings.",
  ];
}

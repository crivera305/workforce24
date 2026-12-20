import { requireSecret } from "../../../../bot/lib/team-settings.js";
import { assertTeamPresent } from "../../../../bot/lib/paths.js";

const TICKET_PROPERTIES = [
  "subject",
  "content",
  "hs_pipeline",
  "hs_pipeline_stage",
  "hs_ticket_priority",
  "hs_ticket_category",
  "createdate",
  "hs_lastmodifieddate",
  "hubspot_owner_id",
] as const;

export type HubSpotTicket = {
  id: string;
  properties: Record<(typeof TICKET_PROPERTIES)[number] | string, string | null>;
  createdAt: string | null;
  updatedAt: string | null;
};

export type HubSpotTicketSearchResult = {
  count: number;
  tickets: HubSpotTicket[];
};

export type HubSpotPipelineStage = {
  id: string;
  label: string;
  displayOrder: number;
  ticketState: string | null;
};

export type HubSpotTicketPipeline = {
  id: string;
  label: string;
  displayOrder: number;
  stages: HubSpotPipelineStage[];
};

type HubSpotObjectResponse = {
  id?: string;
  properties?: Record<string, string | null>;
  createdAt?: string;
  updatedAt?: string;
  status?: string;
  message?: string;
  category?: string;
};

type HubSpotListResponse = {
  results?: HubSpotObjectResponse[];
  paging?: { next?: { after?: string } };
  status?: string;
  message?: string;
};

type HubSpotSearchResponse = HubSpotListResponse & {
  total?: number;
};

type HubSpotPipelineStageResponse = {
  id?: string;
  label?: string;
  displayOrder?: number;
  metadata?: { ticketState?: string };
};

type HubSpotPipelineResponse = {
  id?: string;
  label?: string;
  displayOrder?: number;
  stages?: HubSpotPipelineStageResponse[];
  status?: string;
  message?: string;
  category?: string;
};

type HubSpotPipelinesResponse = {
  results?: HubSpotPipelineResponse[];
  status?: string;
  message?: string;
  category?: string;
};

function hubSpotErrorMessage(
  data: { message?: string; status?: string; category?: string },
  status: number,
): string {
  const detail = data.message || data.status || data.category || `HTTP ${status}`;
  if (status === 401 || status === 403) {
    return `HubSpot API auth failed: ${detail}. Check HUBSPOT_ACCESS_TOKEN scopes.`;
  }
  if (status === 404) {
    return `HubSpot resource not found: ${detail}`;
  }
  return `HubSpot API error: ${detail}`;
}

async function hubSpotGet(path: string): Promise<Response> {
  const token = requireSecret("HUBSPOT_ACCESS_TOKEN");
  return fetch(`https://api.hubapi.com${path}`, {
    method: "GET",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json",
    },
  });
}

async function hubSpotPost(path: string, body: unknown): Promise<Response> {
  const token = requireSecret("HUBSPOT_ACCESS_TOKEN");
  return fetch(`https://api.hubapi.com${path}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

async function hubSpotPatch(path: string, body: unknown): Promise<Response> {
  const token = requireSecret("HUBSPOT_ACCESS_TOKEN");
  return fetch(`https://api.hubapi.com${path}`, {
    method: "PATCH",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

function mapTicket(row: HubSpotObjectResponse): HubSpotTicket {
  const properties: HubSpotTicket["properties"] = {};
  for (const key of TICKET_PROPERTIES) {
    properties[key] = row.properties?.[key] ?? null;
  }
  for (const [key, value] of Object.entries(row.properties || {})) {
    if (!(key in properties)) properties[key] = value ?? null;
  }
  return {
    id: String(row.id ?? ""),
    properties,
    createdAt: row.createdAt ?? null,
    updatedAt: row.updatedAt ?? null,
  };
}

export async function getHubSpotTicket(ticketId: string): Promise<HubSpotTicket> {
  assertTeamPresent();
  const id = ticketId.trim();
  if (!/^\d+$/.test(id)) {
    throw new Error("HubSpot ticket id must be numeric.");
  }

  const params = new URLSearchParams({
    properties: TICKET_PROPERTIES.join(","),
  });
  const res = await hubSpotGet(`/crm/v3/objects/tickets/${encodeURIComponent(id)}?${params}`);
  const data = (await res.json()) as HubSpotObjectResponse;
  if (!res.ok) {
    throw new Error(hubSpotErrorMessage(data, res.status));
  }
  if (!data.id) {
    throw new Error("HubSpot returned an unexpected ticket payload.");
  }
  return mapTicket(data);
}

export type ResolvedHubSpotTicketStage = {
  stageId: string;
  stageLabel: string;
  pipelineId: string;
  pipelineLabel: string;
};

export function matchHubSpotTicketStage(
  allPipelines: HubSpotTicketPipeline[],
  stageHint: string,
  pipelineHint?: string | null,
): ResolvedHubSpotTicketStage | null {
  const hint = stageHint.trim().toLowerCase();
  if (!hint) return null;

  let pipelines = allPipelines;
  const pHint = pipelineHint?.trim().toLowerCase();
  if (pHint) {
    const exactPipelines = allPipelines.filter(
      (p) => p.id.toLowerCase() === pHint || p.label.toLowerCase() === pHint,
    );
    const matchedPipelines = exactPipelines.length
      ? exactPipelines
      : allPipelines.filter((p) => p.label.toLowerCase().includes(pHint));
    if (!matchedPipelines.length) return null;
    pipelines = matchedPipelines;
  }

  for (const pipeline of pipelines) {
    const byId = pipeline.stages.find((s) => s.id.toLowerCase() === hint);
    if (byId) {
      return {
        stageId: byId.id,
        stageLabel: byId.label,
        pipelineId: pipeline.id,
        pipelineLabel: pipeline.label,
      };
    }
  }
  for (const pipeline of pipelines) {
    const exact = pipeline.stages.find((s) => s.label.toLowerCase() === hint);
    if (exact) {
      return {
        stageId: exact.id,
        stageLabel: exact.label,
        pipelineId: pipeline.id,
        pipelineLabel: pipeline.label,
      };
    }
  }
  for (const pipeline of pipelines) {
    const partial = pipeline.stages.find((s) =>
      s.label.toLowerCase().includes(hint),
    );
    if (partial) {
      return {
        stageId: partial.id,
        stageLabel: partial.label,
        pipelineId: pipeline.id,
        pipelineLabel: pipeline.label,
      };
    }
  }
  return null;
}

export async function resolveHubSpotTicketStageId(
  stageHint: string,
  pipelineHint?: string | null,
): Promise<ResolvedHubSpotTicketStage | null> {
  if (!stageHint.trim()) return null;
  const allPipelines = await listHubSpotTicketPipelines();
  return matchHubSpotTicketStage(allPipelines, stageHint, pipelineHint);
}

export async function searchHubSpotTickets(args: {
  query?: string;
  limit?: number;
  stageId?: string;
  pipelineId?: string;
  /** Default newest-first. Pass "oldest" for ASCENDING createdate. */
  sort?: "newest" | "oldest";
}): Promise<HubSpotTicketSearchResult> {
  assertTeamPresent();
  const limit = Math.min(Math.max(args.limit ?? 20, 1), 100);
  const query = args.query?.trim();
  const filters: Array<Record<string, string>> = [];
  const sortDirection = args.sort === "oldest" ? "ASCENDING" : "DESCENDING";

  if (query) {
    filters.push({
      propertyName: "subject",
      operator: "CONTAINS_TOKEN",
      value: query,
    });
  }
  if (args.stageId) {
    filters.push({
      propertyName: "hs_pipeline_stage",
      operator: "EQ",
      value: args.stageId,
    });
  }
  if (args.pipelineId) {
    filters.push({
      propertyName: "hs_pipeline",
      operator: "EQ",
      value: args.pipelineId,
    });
  }

  const res = await hubSpotPost("/crm/v3/objects/tickets/search", {
    limit,
    properties: [...TICKET_PROPERTIES],
    sorts: [{ propertyName: "createdate", direction: sortDirection }],
    filterGroups: filters.length ? [{ filters }] : [],
  });
  const data = (await res.json()) as HubSpotSearchResponse;
  if (!res.ok) {
    throw new Error(hubSpotErrorMessage(data, res.status));
  }
  const tickets = (data.results || []).map(mapTicket);
  return { count: data.total ?? tickets.length, tickets };
}

export async function listHubSpotTicketPipelines(): Promise<HubSpotTicketPipeline[]> {
  assertTeamPresent();
  const res = await hubSpotGet("/crm/v3/pipelines/tickets");
  const data = (await res.json()) as HubSpotPipelinesResponse;
  if (!res.ok) {
    throw new Error(hubSpotErrorMessage(data, res.status));
  }
  return (data.results || [])
    .map((pipeline) => ({
      id: String(pipeline.id ?? ""),
      label: String(pipeline.label ?? "(unnamed pipeline)"),
      displayOrder: Number(pipeline.displayOrder ?? 0),
      stages: (pipeline.stages || [])
        .map((stage) => ({
          id: String(stage.id ?? ""),
          label: String(stage.label ?? "(unnamed stage)"),
          displayOrder: Number(stage.displayOrder ?? 0),
          ticketState: stage.metadata?.ticketState ?? null,
        }))
        .sort((a, b) => a.displayOrder - b.displayOrder),
    }))
    .filter((pipeline) => pipeline.id)
    .sort((a, b) => a.displayOrder - b.displayOrder);
}

/** Prefer a named pipeline (e.g. Support); otherwise return every ticket pipeline. */
export function pickHubSpotTicketPipelines(
  pipelines: HubSpotTicketPipeline[],
  nameHint?: string | null,
): HubSpotTicketPipeline[] {
  const hint = nameHint?.trim().toLowerCase();
  if (!hint) return pipelines;
  const matched = pipelines.filter((pipeline) =>
    pipeline.label.toLowerCase().includes(hint),
  );
  return matched.length ? matched : pipelines;
}

export function formatHubSpotTicketPipelines(
  pipelines: HubSpotTicketPipeline[],
): string {
  if (!pipelines.length) return "No HubSpot ticket pipelines found.";
  const blocks = pipelines.map((pipeline) => {
    const stages = pipeline.stages.length
      ? pipeline.stages
          .map((stage) => {
            const state = stage.ticketState ? ` (${stage.ticketState})` : "";
            return `  - ${stage.label} · id ${stage.id}${state}`;
          })
          .join("\n")
      : "  - (no stages)";
    return `Pipeline: ${pipeline.label} (id ${pipeline.id})\nStages:\n${stages}`;
  });
  return [`HubSpot ticket pipelines (${pipelines.length}):`, ...blocks].join(
    "\n\n",
  );
}

export function formatHubSpotTicketSummary(
  ticket: HubSpotTicket,
  opts?: { maxContentLength?: number | null; url?: string | null },
): string {
  const p = ticket.properties;
  const subject = p.subject?.trim() || "(no subject)";
  const content = p.content?.trim() || "";
  const maxLen = opts?.maxContentLength;
  const contentOut =
    !content
      ? null
      : maxLen == null || maxLen <= 0 || content.length <= maxLen
        ? content
        : `${content.slice(0, maxLen)}…`;

  const lines = [
    `HubSpot ticket ${ticket.id}`,
    `Subject: ${subject}`,
    `Pipeline: ${p.hs_pipeline ?? "—"} · Stage: ${p.hs_pipeline_stage ?? "—"}`,
    `Priority: ${p.hs_ticket_priority ?? "—"} · Category: ${p.hs_ticket_category ?? "—"}`,
    `Created: ${p.createdate ?? ticket.createdAt ?? "—"} · Updated: ${
      p.hs_lastmodifieddate ?? ticket.updatedAt ?? "—"
    }`,
    `Owner id: ${p.hubspot_owner_id ?? "—"}`,
  ];
  if (opts?.url) {
    lines.push(`Link: ${opts.url}`);
  }
  if (contentOut) {
    lines.push(`Content:\n${contentOut}`);
  } else {
    lines.push("Content: (empty)");
  }
  return lines.join("\n");
}

let cachedPortalId: string | null = null;

/** HubSpot portal (account) id for building record links. Cached after the first lookup. */
export async function getHubSpotPortalId(): Promise<string | null> {
  if (cachedPortalId) return cachedPortalId;
  try {
    const res = await hubSpotGet("/account-info/v3/details");
    if (!res.ok) return null;
    const data = (await res.json()) as { portalId?: number | string };
    cachedPortalId = data.portalId != null ? String(data.portalId) : null;
    return cachedPortalId;
  } catch {
    return null;
  }
}

export function hubSpotTicketUrl(portalId: string, ticketId: string): string {
  return `https://app.hubspot.com/contacts/${portalId}/record/0-5/${ticketId}`;
}

export function formatHubSpotTicketList(
  result: HubSpotTicketSearchResult,
  opts?: {
    stageLabel?: string;
    pipelineLabel?: string;
    portalId?: string | null;
    /** When true (default for workflows), include description and metadata per ticket. */
    detailed?: boolean;
    /** Cap description length in detailed mode; null/omit = full content. */
    maxContentLength?: number | null;
  },
): string {
  if (!result.tickets.length) {
    const where = opts?.stageLabel
      ? ` in stage "${opts.stageLabel}"${
          opts.pipelineLabel ? ` (${opts.pipelineLabel})` : ""
        }`
      : "";
    return `No HubSpot tickets matched${where}.`;
  }
  const shown = result.tickets.length;
  const stagePart = opts?.stageLabel
    ? ` in stage "${opts.stageLabel}"${
        opts.pipelineLabel ? ` / ${opts.pipelineLabel}` : ""
      }`
    : "";
  const header =
    result.count > shown
      ? `HubSpot tickets${stagePart}: ${result.count} total (showing ${shown}):`
      : `HubSpot tickets${stagePart}: ${result.count} total:`;

  if (opts?.detailed) {
    const blocks = result.tickets.map((t, index) => {
      const url = opts.portalId ? hubSpotTicketUrl(opts.portalId, t.id) : null;
      return [
        `--- Ticket ${index + 1} of ${shown} ---`,
        formatHubSpotTicketSummary(t, {
          maxContentLength: opts.maxContentLength ?? null,
          url,
        }),
      ].join("\n");
    });
    return [header, "", ...blocks].join("\n\n");
  }

  const rows = result.tickets.map((t) => {
    const subject = t.properties.subject?.trim() || "(no subject)";
    const stage = t.properties.hs_pipeline_stage ?? "—";
    const link = opts?.portalId ? ` · ${hubSpotTicketUrl(opts.portalId, t.id)}` : "";
    return `- ${t.id} · ${subject} · stage ${stage}${link}`;
  });
  return [header, ...rows].join("\n");
}

export async function createHubSpotTicket(args: {
  subject: string;
  content?: string;
  pipelineId?: string;
  stageId?: string;
  priority?: string;
}): Promise<HubSpotTicket> {
  const subject = args.subject.trim();
  if (!subject) throw new Error("Ticket subject is required.");
  const properties: Record<string, string> = {
    subject,
    hs_pipeline: args.pipelineId || "0",
    hs_pipeline_stage: args.stageId || "1",
  };
  if (args.content?.trim()) properties.content = args.content.trim();
  if (args.priority?.trim()) properties.hs_ticket_priority = args.priority.trim().toUpperCase();

  const res = await hubSpotPost("/crm/v3/objects/tickets", { properties });
  const data = (await res.json()) as HubSpotObjectResponse;
  if (!res.ok) {
    throw new Error(hubSpotErrorMessage(data, res.status));
  }
  return mapTicket(data);
}

/** Update ticket properties (description, stage, priority). Optionally prepend a note to content. */
export async function updateHubSpotTicket(args: {
  ticketId: string;
  content?: string;
  /** Prepended above existing ticket content (after a fetch). Ignored when `content` is set. */
  appendNote?: string;
  stageId?: string;
  priority?: string;
}): Promise<HubSpotTicket> {
  assertTeamPresent();
  const id = args.ticketId.trim();
  if (!/^\d+$/.test(id)) {
    throw new Error("HubSpot ticket id must be numeric.");
  }

  const properties: Record<string, string> = {};
  if (args.content?.trim()) {
    properties.content = args.content.trim();
  } else if (args.appendNote?.trim()) {
    const existing = await getHubSpotTicket(id);
    const prior = existing.properties.content?.trim() || "";
    const note = args.appendNote.trim();
    properties.content = prior ? `${note}\n\n---\n\n${prior}` : note;
  }
  if (args.stageId?.trim()) properties.hs_pipeline_stage = args.stageId.trim();
  if (args.priority?.trim()) {
    properties.hs_ticket_priority = args.priority.trim().toUpperCase();
  }

  if (!Object.keys(properties).length) {
    throw new Error("Nothing to update — provide content, append_note, stage, and/or priority.");
  }

  const res = await hubSpotPatch(`/crm/v3/objects/tickets/${encodeURIComponent(id)}`, {
    properties,
  });
  const data = (await res.json()) as HubSpotObjectResponse;
  if (!res.ok) {
    throw new Error(hubSpotErrorMessage(data, res.status));
  }
  if (!data.id) {
    // Some HubSpot PATCH responses omit the body; re-fetch.
    return getHubSpotTicket(id);
  }
  return mapTicket(data);
}

/** HubSpot-defined association: note → ticket. */
const NOTE_TO_TICKET_ASSOCIATION_TYPE_ID = 228;

export type HubSpotNote = {
  id: string;
  body: string;
  ticketId: string;
  createdAt: string | null;
};

/** Create a CRM engagement note and associate it with a ticket (Activity timeline). */
export async function createHubSpotTicketNote(args: {
  ticketId: string;
  body: string;
}): Promise<HubSpotNote> {
  assertTeamPresent();
  const ticketId = args.ticketId.trim();
  if (!/^\d+$/.test(ticketId)) {
    throw new Error("HubSpot ticket id must be numeric.");
  }
  const body = args.body.trim();
  if (!body) {
    throw new Error("Note body is required.");
  }

  const res = await hubSpotPost("/crm/v3/objects/notes", {
    properties: {
      hs_note_body: body,
      hs_timestamp: String(Date.now()),
    },
    associations: [
      {
        to: { id: ticketId },
        types: [
          {
            associationCategory: "HUBSPOT_DEFINED",
            associationTypeId: NOTE_TO_TICKET_ASSOCIATION_TYPE_ID,
          },
        ],
      },
    ],
  });
  const data = (await res.json()) as HubSpotObjectResponse & {
    properties?: { hs_note_body?: string | null };
  };
  if (!res.ok) {
    throw new Error(hubSpotErrorMessage(data, res.status));
  }
  if (!data.id) {
    throw new Error("HubSpot returned an unexpected note payload.");
  }
  return {
    id: String(data.id),
    body: data.properties?.hs_note_body?.trim() || body,
    ticketId,
    createdAt: data.createdAt ?? null,
  };
}
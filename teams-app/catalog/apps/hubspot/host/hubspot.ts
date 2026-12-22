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

const CONTACT_PROPERTIES = [
  "email",
  "firstname",
  "lastname",
  "phone",
  "company",
  "jobtitle",
  "lifecyclestage",
  "createdate",
  "hs_lastmodifieddate",
] as const;

const DEAL_PROPERTIES = [
  "dealname",
  "dealstage",
  "pipeline",
  "amount",
  "closedate",
  "dealtype",
  "description",
  "hs_next_step",
  "hubspot_owner_id",
  "createdate",
  "hs_lastmodifieddate",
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

export type HubSpotContact = {
  id: string;
  properties: Record<string, string | null>;
  createdAt: string | null;
  updatedAt: string | null;
};

export type HubSpotContactSearchResult = {
  count: number;
  contacts: HubSpotContact[];
};

export type HubSpotDeal = {
  id: string;
  properties: Record<string, string | null>;
  createdAt: string | null;
  updatedAt: string | null;
};

export type HubSpotDealSearchResult = {
  count: number;
  deals: HubSpotDeal[];
};

export type HubSpotPipelineStage = {
  id: string;
  label: string;
  displayOrder: number;
  ticketState: string | null;
  /** Deal pipelines only: stage win probability from HubSpot metadata. */
  probability?: string | null;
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
  metadata?: { ticketState?: string; probability?: string | number };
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

function mapCrmObject(
  row: HubSpotObjectResponse,
  keys: readonly string[],
): {
  id: string;
  properties: Record<string, string | null>;
  createdAt: string | null;
  updatedAt: string | null;
} {
  const properties: Record<string, string | null> = {};
  for (const key of keys) {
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

function mapTicket(row: HubSpotObjectResponse): HubSpotTicket {
  return mapCrmObject(row, TICKET_PROPERTIES);
}

function mapContact(row: HubSpotObjectResponse): HubSpotContact {
  return mapCrmObject(row, CONTACT_PROPERTIES);
}

function mapDeal(row: HubSpotObjectResponse): HubSpotDeal {
  return mapCrmObject(row, DEAL_PROPERTIES);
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

export function matchHubSpotPipelineStage(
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

export function matchHubSpotTicketStage(
  allPipelines: HubSpotTicketPipeline[],
  stageHint: string,
  pipelineHint?: string | null,
): ResolvedHubSpotTicketStage | null {
  return matchHubSpotPipelineStage(allPipelines, stageHint, pipelineHint);
}

export async function resolveHubSpotTicketStageId(
  stageHint: string,
  pipelineHint?: string | null,
): Promise<ResolvedHubSpotTicketStage | null> {
  if (!stageHint.trim()) return null;
  const allPipelines = await listHubSpotTicketPipelines();
  return matchHubSpotTicketStage(allPipelines, stageHint, pipelineHint);
}

export async function resolveHubSpotDealStageId(
  stageHint: string,
  pipelineHint?: string | null,
): Promise<ResolvedHubSpotTicketStage | null> {
  if (!stageHint.trim()) return null;
  const allPipelines = await listHubSpotDealPipelines();
  return matchHubSpotPipelineStage(allPipelines, stageHint, pipelineHint);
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

function mapPipelines(
  results: HubSpotPipelineResponse[] | undefined,
  stageMeta: (metadata: HubSpotPipelineStageResponse["metadata"]) => Partial<HubSpotPipelineStage>,
): HubSpotTicketPipeline[] {
  return (results || [])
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
          ...stageMeta(stage.metadata),
        }))
        .sort((a, b) => a.displayOrder - b.displayOrder),
    }))
    .filter((pipeline) => pipeline.id)
    .sort((a, b) => a.displayOrder - b.displayOrder);
}

async function fetchHubSpotPipelines(
  objectType: "tickets" | "deals",
  stageMeta: (metadata: HubSpotPipelineStageResponse["metadata"]) => Partial<HubSpotPipelineStage>,
): Promise<HubSpotTicketPipeline[]> {
  assertTeamPresent();
  const res = await hubSpotGet(`/crm/v3/pipelines/${objectType}`);
  const data = (await res.json()) as HubSpotPipelinesResponse;
  if (!res.ok) {
    throw new Error(hubSpotErrorMessage(data, res.status));
  }
  return mapPipelines(data.results, stageMeta);
}

export async function listHubSpotTicketPipelines(): Promise<HubSpotTicketPipeline[]> {
  return fetchHubSpotPipelines("tickets", () => ({}));
}

export async function listHubSpotDealPipelines(): Promise<HubSpotTicketPipeline[]> {
  return fetchHubSpotPipelines("deals", (metadata) =>
    metadata?.probability != null ? { probability: String(metadata.probability) } : {},
  );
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

function formatHubSpotPipelines(
  pipelines: HubSpotTicketPipeline[],
  objectLabel: "ticket" | "deal",
): string {
  if (!pipelines.length) return `No HubSpot ${objectLabel} pipelines found.`;
  const blocks = pipelines.map((pipeline) => {
    const stages = pipeline.stages.length
      ? pipeline.stages
          .map((stage) => {
            const state = stage.ticketState ? ` (${stage.ticketState})` : "";
            const probability = stage.probability != null ? ` (probability ${stage.probability})` : "";
            return `  - ${stage.label} · id ${stage.id}${state}${probability}`;
          })
          .join("\n")
      : "  - (no stages)";
    return `Pipeline: ${pipeline.label} (id ${pipeline.id})\nStages:\n${stages}`;
  });
  return [`HubSpot ${objectLabel} pipelines (${pipelines.length}):`, ...blocks].join(
    "\n\n",
  );
}

export function formatHubSpotTicketPipelines(
  pipelines: HubSpotTicketPipeline[],
): string {
  return formatHubSpotPipelines(pipelines, "ticket");
}

export function formatHubSpotDealPipelines(
  pipelines: HubSpotTicketPipeline[],
): string {
  return formatHubSpotPipelines(pipelines, "deal");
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
export function hubSpotDealUrl(portalId: string, dealId: string): string {
  return `https://app.hubspot.com/contacts/${portalId}/record/0-3/${dealId}`;
}

export function hubSpotContactUrl(portalId: string, contactId: string): string {
  return `https://app.hubspot.com/contacts/${portalId}/record/0-1/${contactId}`;
}

export async function searchHubSpotContacts(args: {
  query?: string;
  limit?: number;
}): Promise<HubSpotContactSearchResult> {
  assertTeamPresent();
  const limit = Math.min(Math.max(args.limit ?? 20, 1), 100);
  const query = args.query?.trim();
  const filterGroups = query
    ? ["email", "firstname", "lastname", "company"].map((propertyName) => ({
        filters: [
          {
            propertyName,
            operator: "CONTAINS_TOKEN",
            value: query,
          },
        ],
      }))
    : [];
  const res = await hubSpotPost("/crm/v3/objects/contacts/search", {
    limit,
    properties: [...CONTACT_PROPERTIES],
    sorts: [{ propertyName: "createdate", direction: "DESCENDING" }],
    filterGroups,
  });
  const data = (await res.json()) as HubSpotSearchResponse;
  if (!res.ok) {
    throw new Error(hubSpotErrorMessage(data, res.status));
  }
  const contacts = (data.results || []).map(mapContact);
  return { count: data.total ?? contacts.length, contacts };
}

export async function createHubSpotContact(args: {
  email: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  company?: string;
  jobTitle?: string;
  properties?: Record<string, string | number | null | undefined>;
}): Promise<HubSpotContact> {
  assertTeamPresent();
  const email = args.email.trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("A valid contact email is required.");
  }
  const properties: Record<string, string> = { email };
  if (args.firstName?.trim()) properties.firstname = args.firstName.trim();
  if (args.lastName?.trim()) properties.lastname = args.lastName.trim();
  if (args.phone?.trim()) properties.phone = args.phone.trim();
  if (args.company?.trim()) properties.company = args.company.trim();
  if (args.jobTitle?.trim()) properties.jobtitle = args.jobTitle.trim();
  for (const [key, value] of Object.entries(args.properties || {})) {
    if (value === null || value === undefined) continue;
    const text = String(value).trim();
    if (text) properties[key] = text;
  }
  const res = await hubSpotPost("/crm/v3/objects/contacts", { properties });
  const data = (await res.json()) as HubSpotObjectResponse;
  if (!res.ok) {
    throw new Error(hubSpotErrorMessage(data, res.status));
  }
  if (!data.id) {
    throw new Error("HubSpot returned an unexpected contact payload.");
  }
  return mapContact(data);
}

export function formatHubSpotContactSummary(
  contact: HubSpotContact,
  opts?: { url?: string | null },
): string {
  const p = contact.properties;
  const name = [p.firstname, p.lastname].map((part) => part?.trim()).filter(Boolean).join(" ");
  const lines = [
    `HubSpot contact ${contact.id}`,
    `Name: ${name || "—"}`,
    `Email: ${p.email ?? "—"}`,
    `Phone: ${p.phone ?? "—"}`,
    `Company: ${p.company ?? "—"}`,
    `Job title: ${p.jobtitle ?? "—"}`,
    `Lifecycle stage: ${p.lifecyclestage ?? "—"}`,
    `Created: ${p.createdate ?? contact.createdAt ?? "—"} · Updated: ${
      p.hs_lastmodifieddate ?? contact.updatedAt ?? "—"
    }`,
  ];
  if (opts?.url) lines.push(`Link: ${opts.url}`);
  return lines.join("\n");
}

export function formatHubSpotContactList(
  result: HubSpotContactSearchResult,
  opts?: { portalId?: string | null },
): string {
  if (!result.contacts.length) return "No HubSpot contacts matched.";
  const header =
    result.count > result.contacts.length
      ? `HubSpot contacts: ${result.count} total (showing ${result.contacts.length}):`
      : `HubSpot contacts: ${result.count} total:`;
  const rows = result.contacts.map((contact) => {
    const name = [contact.properties.firstname, contact.properties.lastname]
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(" ") || "(no name)";
    const email = contact.properties.email ?? "—";
    const link = opts?.portalId ? ` · ${hubSpotContactUrl(opts.portalId, contact.id)}` : "";
    return `- ${contact.id} · ${name} · ${email}${link}`;
  });
  return [header, ...rows].join("\n");
}

export async function listHubSpotDeals(args: {
  query?: string;
  limit?: number;
  stageId?: string;
  pipelineId?: string;
  sort?: "newest" | "oldest";
}): Promise<HubSpotDealSearchResult> {
  assertTeamPresent();
  const limit = Math.min(Math.max(args.limit ?? 20, 1), 100);
  const query = args.query?.trim();
  const filters: Array<Record<string, string>> = [];
  const sortDirection = args.sort === "oldest" ? "ASCENDING" : "DESCENDING";
  if (query) {
    filters.push({
      propertyName: "dealname",
      operator: "CONTAINS_TOKEN",
      value: query,
    });
  }
  if (args.stageId) {
    filters.push({
      propertyName: "dealstage",
      operator: "EQ",
      value: args.stageId,
    });
  }
  if (args.pipelineId) {
    filters.push({
      propertyName: "pipeline",
      operator: "EQ",
      value: args.pipelineId,
    });
  }
  const res = await hubSpotPost("/crm/v3/objects/deals/search", {
    limit,
    properties: [...DEAL_PROPERTIES],
    sorts: [{ propertyName: "createdate", direction: sortDirection }],
    filterGroups: filters.length ? [{ filters }] : [],
  });
  const data = (await res.json()) as HubSpotSearchResponse;
  if (!res.ok) {
    throw new Error(hubSpotErrorMessage(data, res.status));
  }
  const deals = (data.results || []).map(mapDeal);
  return { count: data.total ?? deals.length, deals };
}

async function getHubSpotDeal(dealId: string): Promise<HubSpotDeal> {
  const id = dealId.trim();
  if (!/^\d+$/.test(id)) {
    throw new Error("HubSpot deal id must be numeric.");
  }
  const params = new URLSearchParams({
    properties: DEAL_PROPERTIES.join(","),
  });
  const res = await hubSpotGet(`/crm/v3/objects/deals/${encodeURIComponent(id)}?${params}`);
  const data = (await res.json()) as HubSpotObjectResponse;
  if (!res.ok) {
    throw new Error(hubSpotErrorMessage(data, res.status));
  }
  if (!data.id) {
    throw new Error("HubSpot returned an unexpected deal payload.");
  }
  return mapDeal(data);
}

export async function updateHubSpotDeal(args: {
  dealId: string;
  name?: string;
  stageId?: string;
  pipelineId?: string;
  amount?: string | number;
  closeDate?: string;
  description?: string;
  properties?: Record<string, string | number | null | undefined>;
}): Promise<HubSpotDeal> {
  assertTeamPresent();
  const id = args.dealId.trim();
  if (!/^\d+$/.test(id)) {
    throw new Error("HubSpot deal id must be numeric.");
  }
  const properties: Record<string, string> = {};
  if (args.name?.trim()) properties.dealname = args.name.trim();
  if (args.stageId?.trim()) properties.dealstage = args.stageId.trim();
  if (args.pipelineId?.trim()) properties.pipeline = args.pipelineId.trim();
  if (args.amount !== undefined && String(args.amount).trim() !== "") {
    properties.amount = String(args.amount).trim();
  }
  if (args.closeDate?.trim()) properties.closedate = args.closeDate.trim();
  if (args.description?.trim()) properties.description = args.description.trim();
  for (const [key, value] of Object.entries(args.properties || {})) {
    if (value === null || value === undefined) continue;
    const text = String(value).trim();
    if (text) properties[key] = text;
  }
  if (!Object.keys(properties).length) {
    throw new Error(
      "Nothing to update — provide name, stage, amount, close_date, description, or properties.",
    );
  }
  const res = await hubSpotPatch(`/crm/v3/objects/deals/${encodeURIComponent(id)}`, {
    properties,
  });
  const data = (await res.json()) as HubSpotObjectResponse;
  if (!res.ok) {
    throw new Error(hubSpotErrorMessage(data, res.status));
  }
  if (!data.id) {
    return getHubSpotDeal(id);
  }
  return mapDeal(data);
}

export function formatHubSpotDealSummary(
  deal: HubSpotDeal,
  opts?: { maxContentLength?: number | null; url?: string | null },
): string {
  const p = deal.properties;
  const name = p.dealname?.trim() || "(no name)";
  const content = p.description?.trim() || "";
  const maxLen = opts?.maxContentLength;
  const contentOut =
    !content
      ? null
      : maxLen == null || maxLen <= 0 || content.length <= maxLen
        ? content
        : `${content.slice(0, maxLen)}…`;
  const lines = [
    `HubSpot deal ${deal.id}`,
    `Name: ${name}`,
    `Pipeline: ${p.pipeline ?? "—"} · Stage: ${p.dealstage ?? "—"}`,
    `Amount: ${p.amount ?? "—"} · Close date: ${p.closedate ?? "—"}`,
    `Type: ${p.dealtype ?? "—"} · Owner id: ${p.hubspot_owner_id ?? "—"}`,
    `Created: ${p.createdate ?? deal.createdAt ?? "—"} · Updated: ${
      p.hs_lastmodifieddate ?? deal.updatedAt ?? "—"
    }`,
  ];
  if (opts?.url) lines.push(`Link: ${opts.url}`);
  if (contentOut) lines.push(`Description:\n${contentOut}`);
  return lines.join("\n");
}

export function formatHubSpotDealList(
  result: HubSpotDealSearchResult,
  opts?: { portalId?: string | null; detailed?: boolean; maxContentLength?: number | null },
): string {
  if (!result.deals.length) return "No HubSpot deals matched.";
  const header =
    result.count > result.deals.length
      ? `HubSpot deals: ${result.count} total (showing ${result.deals.length}):`
      : `HubSpot deals: ${result.count} total:`;
  if (opts?.detailed) {
    const blocks = result.deals.map((deal, index) => {
      const url = opts.portalId ? hubSpotDealUrl(opts.portalId, deal.id) : null;
      return [
        `--- Deal ${index + 1} of ${result.deals.length} ---`,
        formatHubSpotDealSummary(deal, {
          maxContentLength: opts.maxContentLength ?? null,
          url,
        }),
      ].join("\n");
    });
    return [header, "", ...blocks].join("\n\n");
  }
  const rows = result.deals.map((deal) => {
    const name = deal.properties.dealname?.trim() || "(no name)";
    const stage = deal.properties.dealstage ?? "—";
    const amount = deal.properties.amount ? ` · ${deal.properties.amount}` : "";
    const link = opts?.portalId ? ` · ${hubSpotDealUrl(opts.portalId, deal.id)}` : "";
    return `- ${deal.id} · ${name} · stage ${stage}${amount}${link}`;
  });
  return [header, ...rows].join("\n");
}

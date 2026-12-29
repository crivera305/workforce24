import {
  composioTeamUserId,
  createComposioConnectLink,
  deleteComposioConnectedAccount,
  ensureComposioAuthConfig,
  executeComposioTool,
  listComposioConnectedAccounts,
  type ComposioConnectedAccount,
} from "../../../../bot/lib/composio.js";
import { formatGoogleCalendarError } from "./credentials.js";
import { currentTeamId } from "../../../../bot/lib/paths.js";
import { resolveSecret } from "../../../../bot/lib/team-settings.js";

export const GOOGLE_CALENDAR_APP_ID = "google-calendar";
export const GOOGLE_CALENDAR_TOOLKIT_SLUG = "googlecalendar";

export const GOOGLE_CALENDAR_TOOL_SLUGS = {
  listEvents: "GOOGLECALENDAR_EVENTS_LIST",
  createEvent: "GOOGLECALENDAR_CREATE_EVENT",
} as const;

const ISO_WITH_ZONE_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[zZ]|[+-]\d{2}:\d{2})$/;
const ISO_LOCAL_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type GoogleCalendarConnectionStatus = {
  configured: boolean;
  connected: boolean;
  status: string | null;
  account_id: string | null;
  alias: string | null;
  connected_at: string | null;
  updated_at: string | null;
  user_id: string;
};

export type GoogleCalendarConnectStart = {
  already_connected: boolean;
  redirect_url: string | null;
  connected_account_id: string | null;
  expires_at: string | null;
  auth_config_id: string | null;
  user_id: string;
};

export type GoogleCalendarEvent = {
  id: string | null;
  summary: string | null;
  description: string | null;
  location: string | null;
  start: string | null;
  end: string | null;
  all_day: boolean;
  status: string | null;
  html_link: string | null;
  organizer: string | null;
  attendees: string[];
};

export type GoogleCalendarEventList = {
  count: number;
  empty: boolean;
  events: GoogleCalendarEvent[];
  text: string;
  next_page_token: string | null;
  time_zone: string | null;
  calendar_id: string;
};

export type GoogleCalendarCreatedEvent = {
  id: string | null;
  summary: string | null;
  start: string | null;
  end: string | null;
  html_link: string | null;
  event: GoogleCalendarEvent;
  text: string;
};

export type ListGoogleCalendarEventsInput = {
  calendarId?: string;
  timeMin?: string;
  timeMax?: string;
  query?: string;
  maxResults?: number;
};

export type CreateGoogleCalendarEventInput = {
  summary: string;
  startDatetime: string;
  endDatetime: string;
  description?: string;
  location?: string;
  timezone?: string;
  calendarId?: string;
  attendees?: unknown;
};

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function asString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

export function googleCalendarComposioApiKey(): string | null {
  return resolveSecret("COMPOSIO_API_KEY");
}

export function isGoogleCalendarConfigured(): boolean {
  return Boolean(googleCalendarComposioApiKey());
}

function requireComposioApiKey(): string {
  const apiKey = googleCalendarComposioApiKey();
  if (!apiKey) {
    throw new Error(
      "Composio API key is not configured. Ask a platform administrator to add a Composio Project API key in Super Admin → Integrations, then connect Google Calendar in Team Settings → Apps → Google Calendar.",
    );
  }
  return apiKey;
}

export function googleCalendarComposioUserId(
  teamId: string = currentTeamId(),
): string {
  return composioTeamUserId(teamId);
}

function accountTimestamp(account: ComposioConnectedAccount): number {
  const raw = account.updatedAt || account.createdAt || "";
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function sortNewestFirst(accounts: ComposioConnectedAccount[]): ComposioConnectedAccount[] {
  return [...accounts].sort((a, b) => accountTimestamp(b) - accountTimestamp(a));
}

function pickActiveAccount(
  accounts: ComposioConnectedAccount[],
): ComposioConnectedAccount | null {
  return (
    sortNewestFirst(accounts).find((account) => account.status === "ACTIVE") ??
    null
  );
}

export async function getGoogleCalendarConnectionStatus(): Promise<GoogleCalendarConnectionStatus> {
  const userId = googleCalendarComposioUserId();
  const apiKey = googleCalendarComposioApiKey();
  if (!apiKey) {
    return {
      configured: false,
      connected: false,
      status: null,
      account_id: null,
      alias: null,
      connected_at: null,
      updated_at: null,
      user_id: userId,
    };
  }
  const accounts = await listComposioConnectedAccounts({
    apiKey,
    toolkitSlug: GOOGLE_CALENDAR_TOOLKIT_SLUG,
    userId,
  });
  const active = pickActiveAccount(accounts);
  const latest = active ?? sortNewestFirst(accounts)[0] ?? null;
  return {
    configured: true,
    connected: Boolean(active),
    status: latest?.status ?? null,
    account_id: active?.id ?? null,
    alias: active?.alias ?? latest?.alias ?? null,
    connected_at: active?.createdAt ?? latest?.createdAt ?? null,
    updated_at: active?.updatedAt ?? latest?.updatedAt ?? null,
    user_id: userId,
  };
}

export async function startGoogleCalendarConnect(
  callbackUrl?: string,
): Promise<GoogleCalendarConnectStart> {
  try {
    return await startGoogleCalendarConnectInternal(callbackUrl);
  } catch (err) {
    throw new Error(formatGoogleCalendarError(err));
  }
}

async function startGoogleCalendarConnectInternal(
  callbackUrl?: string,
): Promise<GoogleCalendarConnectStart> {
  const apiKey = requireComposioApiKey();
  const userId = googleCalendarComposioUserId();
  const accounts = await listComposioConnectedAccounts({
    apiKey,
    toolkitSlug: GOOGLE_CALENDAR_TOOLKIT_SLUG,
    userId,
  });
  const active = pickActiveAccount(accounts);
  if (active) {
    return {
      already_connected: true,
      redirect_url: null,
      connected_account_id: active.id,
      expires_at: null,
      auth_config_id: null,
      user_id: userId,
    };
  }
  const authConfig = await ensureComposioAuthConfig({
    apiKey,
    toolkitSlug: GOOGLE_CALENDAR_TOOLKIT_SLUG,
  });
  const link = await createComposioConnectLink({
    apiKey,
    authConfigId: authConfig.id,
    userId,
    callbackUrl,
  });
  return {
    already_connected: false,
    redirect_url: link.redirectUrl,
    connected_account_id: link.connectedAccountId,
    expires_at: link.expiresAt,
    auth_config_id: authConfig.id,
    user_id: userId,
  };
}

export async function disconnectGoogleCalendar(): Promise<{ disconnected: number }> {
  const apiKey = requireComposioApiKey();
  const userId = googleCalendarComposioUserId();
  const accounts = await listComposioConnectedAccounts({
    apiKey,
    toolkitSlug: GOOGLE_CALENDAR_TOOLKIT_SLUG,
    userId,
  });
  let disconnected = 0;
  for (const account of accounts) {
    const deleted = await deleteComposioConnectedAccount({
      apiKey,
      connectedAccountId: account.id,
      revoke: true,
    });
    if (deleted) disconnected += 1;
  }
  return { disconnected };
}

async function requireActiveGoogleCalendarAccount(): Promise<{
  apiKey: string;
  account: ComposioConnectedAccount;
}> {
  const apiKey = requireComposioApiKey();
  const userId = googleCalendarComposioUserId();
  const accounts = await listComposioConnectedAccounts({
    apiKey,
    toolkitSlug: GOOGLE_CALENDAR_TOOLKIT_SLUG,
    userId,
  });
  const active = pickActiveAccount(accounts);
  if (active) return { apiKey, account: active };
  const latest = sortNewestFirst(accounts)[0] ?? null;
  if (latest) {
    throw new Error(
      `Google Calendar connection is ${latest.status}, not active. Open Team Settings → Apps → Google Calendar and reconnect.`,
    );
  }
  throw new Error(
    "Google Calendar is not connected. Open Team Settings → Apps → Google Calendar and click Connect Google Calendar.",
  );
}

async function executeGoogleCalendarTool(
  toolSlug: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const { apiKey, account } = await requireActiveGoogleCalendarAccount();
  try {
    const result = await executeComposioTool({
      apiKey,
      toolSlug,
      connectedAccountId: account.id,
      arguments: args,
    });
    return result.data;
  } catch (err) {
    throw new Error(formatGoogleCalendarError(err));
  }
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed || (trimmed[0] !== "{" && trimmed[0] !== "[")) return value;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

function unwrapResponseData(value: unknown): unknown {
  let current = parseMaybeJson(value);
  for (let depth = 0; depth < 4; depth += 1) {
    const obj = asRecord(current);
    if (!obj) break;
    if (obj.response_data !== undefined) {
      current = parseMaybeJson(obj.response_data);
      continue;
    }
    if (obj.result !== undefined && obj.items === undefined && obj.id === undefined) {
      current = parseMaybeJson(obj.result);
      continue;
    }
    break;
  }
  return current;
}

function collectEventItems(value: unknown): unknown[] {
  const unwrapped = unwrapResponseData(value);
  if (Array.isArray(unwrapped)) return unwrapped;
  const obj = asRecord(unwrapped);
  if (!obj) return [];
  for (const key of ["items", "events", "results"]) {
    if (Array.isArray(obj[key])) return obj[key] as unknown[];
  }
  const nested = asRecord(obj.data);
  if (nested) {
    const items = collectEventItems(nested);
    if (items.length) return items;
  }
  return [];
}

function unwrapEventList(value: unknown): JsonRecord | null {
  const unwrapped = unwrapResponseData(value);
  const obj = asRecord(unwrapped);
  if (obj) return obj;
  return null;
}

function normalizeEvent(value: unknown): GoogleCalendarEvent {
  const obj = asRecord(value) ?? {};
  const startObj = asRecord(obj.start);
  const endObj = asRecord(obj.end);
  const startDate = asString(startObj?.date) ?? asString(obj.start__date);
  const startDateTime =
    asString(startObj?.dateTime) ??
    asString(startObj?.date_time) ??
    asString(obj.start__date_time) ??
    asString(obj.start_datetime);
  const endDate = asString(endObj?.date) ?? asString(obj.end__date);
  const endDateTime =
    asString(endObj?.dateTime) ??
    asString(endObj?.date_time) ??
    asString(obj.end__date_time) ??
    asString(obj.end_datetime);
  const rawAttendees = Array.isArray(obj.attendees)
    ? obj.attendees
    : typeof obj.attendees === "string"
      ? obj.attendees.split(",")
      : [];
  const attendees: string[] = [];
  for (const raw of rawAttendees) {
    const email =
      typeof raw === "string"
        ? raw.trim()
        : (asString(asRecord(raw)?.email) ??
          asString(asRecord(raw)?.email_address) ??
          "");
    if (email && !attendees.includes(email)) attendees.push(email);
  }
  const organizerEmail =
    asString(asRecord(obj.organizer)?.email) ?? asString(obj.organizer);
  const start =
    startDateTime ??
    startDate ??
    asString(obj.start) ??
    asString(obj.start_time);
  const end =
    endDateTime ??
    endDate ??
    asString(obj.end) ??
    asString(obj.end_time);
  return {
    id: asString(obj.id) ?? asString(obj.event_id),
    summary: asString(obj.summary) ?? asString(obj.title) ?? asString(obj.event_summary),
    description: asString(obj.description) ?? asString(obj.notes),
    location: asString(obj.location) ?? asString(obj.meeting_location),
    start,
    end,
    all_day: Boolean(startDate && !startDateTime),
    status: asString(obj.status),
    html_link:
      asString(obj.htmlLink) ??
      asString(obj.html_link) ??
      asString(obj.link) ??
      asString(obj.event_link),
    organizer: organizerEmail,
    attendees,
  };
}

function formatEventListText(events: GoogleCalendarEvent[]): string {
  if (!events.length) return "No Google Calendar events found.";
  return events
    .map((event, index) => {
      const title = event.summary || "(untitled event)";
      const when =
        [event.start, event.end].filter(Boolean).join(" → ") || "time unknown";
      const details = [`${index + 1}. ${title} — ${when}`];
      if (event.location) details.push(`location: ${event.location}`);
      if (event.html_link) details.push(event.html_link);
      return details.join(" | ");
    })
    .join("\n");
}

function formatCreatedEventText(event: GoogleCalendarEvent): string {
  const title = event.summary || "(untitled event)";
  const when = [event.start, event.end].filter(Boolean).join(" → ") || "time unknown";
  const link = event.html_link ? `\n${event.html_link}` : "";
  return `Created Google Calendar event "${title}" (${when}).${link}`;
}

function normalizeTimestamp(
  raw: unknown,
  field: string,
  requireZone: boolean,
): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const value = String(raw).trim();
  if (!value) return undefined;
  if (!ISO_WITH_ZONE_RE.test(value) && !ISO_LOCAL_RE.test(value)) {
    throw new Error(
      `${field} must be an ISO-8601 timestamp such as 2026-12-30T15:00:00-05:00.`,
    );
  }
  if (Number.isNaN(Date.parse(value))) {
    throw new Error(`${field} is not a valid timestamp.`);
  }
  if (requireZone && !ISO_WITH_ZONE_RE.test(value)) {
    throw new Error(
      `${field} must include a timezone offset (for example 2026-12-30T15:00:00-05:00).`,
    );
  }
  return value;
}

function normalizeAttendees(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new Error("attendees must be an array of email addresses.");
  }
  const emails: string[] = [];
  for (const raw of value) {
    const email = typeof raw === "string" ? raw.trim() : "";
    if (!email) continue;
    if (!EMAIL_RE.test(email)) {
      throw new Error(`"${email}" is not a valid attendee email address.`);
    }
    if (!emails.includes(email)) emails.push(email);
  }
  return emails;
}

function clampMaxResults(value: unknown): number {
  const parsed = Number(value ?? 10);
  if (!Number.isFinite(parsed)) return 10;
  return Math.max(1, Math.min(50, Math.floor(parsed)));
}

export async function listGoogleCalendarEvents(
  input: ListGoogleCalendarEventsInput = {},
): Promise<GoogleCalendarEventList> {
  const timeMin = normalizeTimestamp(input.timeMin, "time_min", true);
  const timeMax = normalizeTimestamp(input.timeMax, "time_max", true);
  if (timeMin && timeMax && Date.parse(timeMax) <= Date.parse(timeMin)) {
    throw new Error("time_max must be after time_min.");
  }
  const calendarId =
    typeof input.calendarId === "string" && input.calendarId.trim()
      ? input.calendarId.trim()
      : "primary";
  const query = typeof input.query === "string" ? input.query.trim() : "";
  const maxResults = clampMaxResults(input.maxResults);
  const args: Record<string, unknown> = {
    calendarId,
    singleEvents: true,
    orderBy: "startTime",
    maxResults,
  };
  if (timeMin) args.timeMin = timeMin;
  if (timeMax) args.timeMax = timeMax;
  if (query) args.query = query;

  const data = await executeGoogleCalendarTool(
    GOOGLE_CALENDAR_TOOL_SLUGS.listEvents,
    args,
  );
  const raw = unwrapResponseData(data);
  const events = collectEventItems(raw).map(normalizeEvent);
  const rawObj = unwrapEventList(raw);
  return {
    count: events.length,
    empty: events.length === 0,
    events,
    text: formatEventListText(events),
    next_page_token: asString(rawObj?.nextPageToken),
    time_zone: asString(rawObj?.timeZone),
    calendar_id: calendarId,
  };
}

export async function createGoogleCalendarEvent(
  input: CreateGoogleCalendarEventInput,
): Promise<GoogleCalendarCreatedEvent> {
  const summary = typeof input.summary === "string" ? input.summary.trim() : "";
  if (!summary) throw new Error("summary is required.");
  const timezone =
    typeof input.timezone === "string" ? input.timezone.trim() : "";
  const startDatetime = normalizeTimestamp(
    input.startDatetime,
    "start_datetime",
    !timezone,
  );
  const endDatetime = normalizeTimestamp(
    input.endDatetime,
    "end_datetime",
    !timezone,
  );
  if (!startDatetime) throw new Error("start_datetime is required.");
  if (!endDatetime) throw new Error("end_datetime is required.");
  if (Date.parse(endDatetime) <= Date.parse(startDatetime)) {
    throw new Error("end_datetime must be after start_datetime.");
  }
  const attendees = normalizeAttendees(input.attendees);
  const calendarId =
    typeof input.calendarId === "string" && input.calendarId.trim()
      ? input.calendarId.trim()
      : "primary";
  const description =
    typeof input.description === "string" ? input.description.trim() : "";
  const location =
    typeof input.location === "string" ? input.location.trim() : "";

  const args: Record<string, unknown> = {
    summary,
    start_datetime: startDatetime,
    end_datetime: endDatetime,
    calendar_id: calendarId,
    send_updates: attendees.length ? "all" : "none",
    create_meeting_room: false,
  };
  if (timezone) args.timezone = timezone;
  if (description) args.description = description;
  if (location) args.location = location;
  if (attendees.length) args.attendees = attendees;

  const data = await executeGoogleCalendarTool(
    GOOGLE_CALENDAR_TOOL_SLUGS.createEvent,
    args,
  );
  const raw = unwrapResponseData(data);
  const rawObj = asRecord(raw) ?? {};
  const eventObj =
    asRecord(rawObj.event) ??
    (rawObj.id === undefined && asRecord(rawObj.data) ? (asRecord(rawObj.data) as JsonRecord) : rawObj);
  const event = normalizeEvent(eventObj);
  return {
    id: event.id,
    summary: event.summary,
    start: event.start,
    end: event.end,
    html_link: event.html_link,
    event,
    text: formatCreatedEventText(event),
  };
}

import {
  getAppPerms,
  hasCapability,
  type MemberAppTool,
  type MemberToolBuildContext,
} from "../../../../bot/lib/app-plugin.js";
import { isAppEnabled } from "../../../../bot/lib/team-settings.js";
import {
  createGoogleCalendarEvent,
  listGoogleCalendarEvents,
} from "./google-calendar.js";

export function buildGoogleCalendarMemberTools(
  ctx: MemberToolBuildContext,
): MemberAppTool[] {
  const tools: MemberAppTool[] = [];
  const perms = getAppPerms(ctx.apps, "google-calendar");
  if (!perms || !isAppEnabled("google-calendar") || !ctx.secrets.COMPOSIO_API_KEY) {
    return tools;
  }

  if (hasCapability(perms, "google-calendar.event.list")) {
    tools.push({
      name: "google_calendar_list_events",
      description:
        "List Google Calendar events in a time range, expanding recurring events. Use ISO-8601 timestamps with timezone offsets.",
      parameters: {
        type: "object",
        properties: {
          time_min: {
            type: "string",
            description:
              "Optional ISO-8601 start timestamp with timezone offset (e.g. 2026-12-30T00:00:00-05:00).",
          },
          time_max: {
            type: "string",
            description:
              "Optional ISO-8601 end timestamp with timezone offset (e.g. 2026-12-31T00:00:00-05:00).",
          },
          query: { type: "string", description: "Optional free-text search query." },
          calendar_id: {
            type: "string",
            description: "Calendar ID; defaults to primary.",
          },
          max_results: {
            type: "number",
            description: "Maximum events to return (1-50, default 10).",
          },
        },
      },
      execute: async (input) => {
        const result = await listGoogleCalendarEvents({
          timeMin: typeof input.time_min === "string" ? input.time_min : undefined,
          timeMax: typeof input.time_max === "string" ? input.time_max : undefined,
          query: typeof input.query === "string" ? input.query : undefined,
          calendarId:
            typeof input.calendar_id === "string" ? input.calendar_id : undefined,
          maxResults:
            typeof input.max_results === "number" ? input.max_results : undefined,
        });
        return { ok: true, ...result };
      },
    });
  }

  if (hasCapability(perms, "google-calendar.event.create")) {
    tools.push({
      name: "google_calendar_create_event",
      description:
        "Create a Google Calendar event with a title, start time, and end time. Confirm details with the user before creating.",
      parameters: {
        type: "object",
        properties: {
          summary: { type: "string", description: "Event title." },
          start_datetime: {
            type: "string",
            description:
              "ISO-8601 start time (e.g. 2026-12-30T15:00:00-05:00 or 2026-12-30T15:00:00 with timezone).",
          },
          end_datetime: {
            type: "string",
            description:
              "ISO-8601 end time (e.g. 2026-12-30T16:00:00-05:00 or 2026-12-30T16:00:00 with timezone).",
          },
          description: { type: "string", description: "Optional event description." },
          location: { type: "string", description: "Optional location." },
          timezone: {
            type: "string",
            description:
              "Optional IANA timezone name (e.g. America/New_York). Required when timestamps have no offset.",
          },
          calendar_id: {
            type: "string",
            description: "Calendar ID; defaults to primary.",
          },
          attendees: {
            type: "array",
            items: { type: "string" },
            description: "Optional attendee email addresses.",
          },
        },
        required: ["summary", "start_datetime", "end_datetime"],
      },
      execute: async (input) => {
        const result = await createGoogleCalendarEvent({
          summary: typeof input.summary === "string" ? input.summary : "",
          startDatetime:
            typeof input.start_datetime === "string" ? input.start_datetime : "",
          endDatetime:
            typeof input.end_datetime === "string" ? input.end_datetime : "",
          description:
            typeof input.description === "string" ? input.description : undefined,
          location: typeof input.location === "string" ? input.location : undefined,
          timezone: typeof input.timezone === "string" ? input.timezone : undefined,
          calendarId:
            typeof input.calendar_id === "string" ? input.calendar_id : undefined,
          attendees: input.attendees,
        });
        return { ok: true, ...result };
      },
    });
  }

  return tools;
}

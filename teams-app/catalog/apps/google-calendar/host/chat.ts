import {
  getAppPerms,
  hasCapability,
  type AppPermissionSet,
} from "../../../../bot/lib/app-plugin.js";
import { getMemberDetail } from "../../../../bot/lib/team.js";
import { isAppEnabled } from "../../../../bot/lib/team-settings.js";
import { isGoogleCalendarConfigured } from "./google-calendar.js";

const SETUP_LINES = [
  "- Google Calendar is assigned to you, but it is not configured for this team yet, so no Google Calendar tools are available to you.",
  "- If the user asks about their calendar, tell them a platform administrator must add the shared Composio Project API key in Super Admin → Integrations, then a team admin must open Team Settings → Apps → Google Calendar and click Connect Google Calendar.",
  "- Do not claim Google Calendar is connected or that you can read or create events. Never ask the user for Google passwords, OAuth codes, or Composio API keys in chat.",
];

function calendarCapabilities(perms: AppPermissionSet): {
  canList: boolean;
  canCreate: boolean;
} {
  return {
    canList: hasCapability(perms, "google-calendar.event.list"),
    canCreate: hasCapability(perms, "google-calendar.event.create"),
  };
}

export function memberContextLines(memberId: string): string[] {
  if (!isAppEnabled("google-calendar")) return [];
  const detail = getMemberDetail(memberId);
  const perms = getAppPerms(detail.apps, "google-calendar");
  if (!perms) return [];
  const { canList, canCreate } = calendarCapabilities(perms);
  if (!canList && !canCreate) return [];
  if (!isGoogleCalendarConfigured()) return [...SETUP_LINES];

  const toolNames = [
    canList ? "`google_calendar_list_events`" : "",
    canCreate ? "`google_calendar_create_event`" : "",
  ].filter(Boolean);
  const lines = [
    `- Google Calendar tools are available to you: ${toolNames.join(" and ")}.`,
  ];
  if (canList) {
    lines.push(
      "- Compute relative dates (\"today\", \"tomorrow\", \"next week\") from the current date and the user's timezone, then pass `time_min` and `time_max` as ISO-8601 timestamps with a timezone offset (for example `2026-12-30T00:00:00-05:00`).",
      "- When listing events, summarize each event's title, start/end time, location, attendees, and link. Never invent events or times.",
    );
  }
  if (canCreate) {
    lines.push(
      "- Before calling `google_calendar_create_event`, confirm the title, start, end, and timezone (or offset) with the user. Ask about anything ambiguous instead of guessing.",
    );
  }
  lines.push(
    "- If a Google Calendar tool reports that the account is not connected or the connection is not active, tell the user an admin must reconnect it in Team Settings → Apps → Google Calendar. Never ask the user for Google passwords, OAuth codes, or Composio API keys in chat.",
  );
  return lines;
}

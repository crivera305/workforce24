# Google Calendar

Use this app to read the team's connected Google Calendar and create events. The connection is managed in **Team Settings → Apps → Google Calendar** through Composio; the team admin saves a Composio **Project** API key (from Composio Settings → Project Settings → API Keys) and connects the Google account there.

## Procedures

- `google-calendar.event.list` — list events in a time range with `google_calendar_list_events`.
- `google-calendar.event.create` — create an event with `google_calendar_create_event`.

## How to work

1. Compute relative dates ("today", "tomorrow", "next week") from the current date and the user's timezone before calling a tool. Never pass natural-language dates to Google Calendar.
2. For `google_calendar_list_events`, pass `time_min` and `time_max` as ISO-8601 timestamps with a timezone offset (for example `2026-12-30T00:00:00-05:00`). Summarize each event's title, start/end time, location, attendees, and link.
3. Before creating an event, make sure you have the title, start, end, and timezone (or offset). Ask the user for anything ambiguous rather than guessing.
4. For `google_calendar_create_event`, pass `summary`, `start_datetime`, and `end_datetime`. Provide `timezone` as an IANA name (for example `America/New_York`) when timestamps have no offset. Only include attendee email addresses the user explicitly provided.
5. If a tool reports that Google Calendar is not connected or the connection expired, tell the user an admin must reconnect it in **Team Settings → Apps → Google Calendar**. Do not ask for Google passwords, OAuth codes, or Composio keys in chat.

## Do not

- Invent events, titles, attendees, or times.
- Create a duplicate when a matching event is already listed — show the existing event and ask first.
- Ask the user to paste credentials in chat.

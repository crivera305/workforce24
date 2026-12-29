import type { WorkflowStep } from "../../../../bot/lib/types.js";
import type {
  StepRunContext,
  WorkflowExecuteHelpers,
  WorkflowStepTypeDef,
} from "../../../../bot/lib/app-plugin.js";
import {
  createGoogleCalendarEvent,
  listGoogleCalendarEvents,
} from "./google-calendar.js";

export const workflowSteps: WorkflowStepTypeDef[] = [
  {
    type: "google-calendar.list_events",
    label: "Google Calendar: list events",
    description:
      "List events in a Google Calendar time range (expands recurring events).",
    fields: [
      { key: "calendar_id", label: "Calendar ID", placeholder: "primary" },
      {
        key: "time_min",
        label: "Start (ISO-8601 with offset)",
        placeholder: "{{input.time_min}}",
      },
      {
        key: "time_max",
        label: "End (ISO-8601 with offset)",
        placeholder: "{{input.time_max}}",
      },
      { key: "query", label: "Search query (optional)", placeholder: "{{input.query}}" },
      { key: "max_results", label: "Max results", defaultValue: "10" },
    ],
    outputs: [
      { key: "text", label: "Event list" },
      { key: "count", label: "Event count" },
      { key: "empty", label: "Empty" },
      { key: "events", label: "Events JSON" },
    ],
  },
  {
    type: "google-calendar.create_event",
    label: "Google Calendar: create event",
    description: "Create a Google Calendar event with a title and start/end times.",
    fields: [
      {
        key: "summary",
        label: "Title",
        placeholder: "{{input.summary}}",
        required: true,
      },
      {
        key: "start_datetime",
        label: "Start (ISO-8601)",
        placeholder: "{{input.start_datetime}}",
        required: true,
      },
      {
        key: "end_datetime",
        label: "End (ISO-8601)",
        placeholder: "{{input.end_datetime}}",
        required: true,
      },
      {
        key: "description",
        label: "Description (optional)",
        placeholder: "{{previous.text}}",
      },
      { key: "location", label: "Location (optional)" },
      {
        key: "timezone",
        label: "Timezone (IANA, optional)",
        placeholder: "America/New_York",
      },
      {
        key: "attendees",
        label: "Attendees (comma-separated emails)",
        placeholder: "ada@example.com, grace@example.com",
      },
      { key: "calendar_id", label: "Calendar ID", placeholder: "primary" },
    ],
    outputs: [
      { key: "text", label: "Created event summary" },
      { key: "id", label: "Event ID" },
      { key: "summary", label: "Title" },
      { key: "start", label: "Start" },
      { key: "end", label: "End" },
      { key: "html_link", label: "Google Calendar link" },
    ],
  },
];

export async function executeAppWorkflowStep(
  step: WorkflowStep,
  ctx: StepRunContext,
  helpers: WorkflowExecuteHelpers,
): Promise<unknown | undefined> {
  switch (step.type) {
    case "google-calendar.list_events": {
      const maxRaw = helpers.configString(step, "max_results", ctx);
      const maxResults = Math.max(
        1,
        Math.min(50, Number(maxRaw || 10) || 10),
      );
      return listGoogleCalendarEvents({
        calendarId: helpers.configString(step, "calendar_id", ctx) || undefined,
        timeMin: helpers.configString(step, "time_min", ctx) || undefined,
        timeMax: helpers.configString(step, "time_max", ctx) || undefined,
        query: helpers.configString(step, "query", ctx) || undefined,
        maxResults,
      });
    }
    case "google-calendar.create_event": {
      const attendeesRaw = helpers.configString(step, "attendees", ctx);
      const attendees = attendeesRaw
        ? attendeesRaw
            .split(",")
            .map((email) => email.trim())
            .filter(Boolean)
        : undefined;
      return createGoogleCalendarEvent({
        summary: helpers.configString(step, "summary", ctx),
        startDatetime: helpers.configString(step, "start_datetime", ctx),
        endDatetime: helpers.configString(step, "end_datetime", ctx),
        description: helpers.configString(step, "description", ctx) || undefined,
        location: helpers.configString(step, "location", ctx) || undefined,
        timezone: helpers.configString(step, "timezone", ctx) || undefined,
        calendarId: helpers.configString(step, "calendar_id", ctx) || undefined,
        attendees,
      });
    }
    default:
      return undefined;
  }
}

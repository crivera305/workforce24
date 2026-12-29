import assert from "node:assert/strict";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { after, afterEach, before, describe, it } from "node:test";
import { withTeam } from "../../../../bot/lib/paths.js";
import { createMember } from "../../../../bot/lib/team.js";
import { updateTeam, updateTeamSecrets } from "../../../../bot/lib/team-settings.js";
import { createMaterializedTempTeam, removeTempTeam } from "../../../../test/temp-team.js";
import { validateComposioApiKey } from "../host/credentials.js";
import {
  createGoogleCalendarEvent,
  disconnectGoogleCalendar,
  getGoogleCalendarConnectionStatus,
  isGoogleCalendarConfigured,
  listGoogleCalendarEvents,
  startGoogleCalendarConnect,
} from "../host/google-calendar.js";
import { buildGoogleCalendarMemberTools } from "../host/member-tools.js";
import { memberContextLines } from "../host/chat.js";
import { executeAppWorkflowStep } from "../host/workflow.js";
import { handleTeamRoute } from "../ui/routes.js";
import type { WorkflowStep } from "../../../../bot/lib/types.js";

const TEAM = createMaterializedTempTeam("google-calendar");
const TEAM2 = createMaterializedTempTeam("google-calendar-other");
const API_BASE = "https://composio.test/api/v3.1";
const originalFetch = globalThis.fetch;
const originalApiUrl = process.env.COMPOSIO_API_URL;
const originalApiKeyEnv = process.env.COMPOSIO_API_KEY;

type CapturedRequest = {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
};

type FakeHandler = (req: CapturedRequest) => Response | Promise<Response>;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function captureFetch(handler: FakeHandler): CapturedRequest[] {
  const captured: CapturedRequest[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req: CapturedRequest = {
      url: new URL(String(input)),
      method: init?.method ?? "GET",
      headers: Object.fromEntries(new Headers(init?.headers as HeadersInit).entries()),
      body:
        init?.body && typeof init.body === "string"
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : null,
    };
    captured.push(req);
    return handler(req);
  }) as typeof fetch;
  return captured;
}

function activeAccount(overrides: Record<string, unknown> = {}) {
  return {
    id: "ca_team1",
    toolkit: { slug: "googlecalendar" },
    user_id: `teams:${TEAM}`,
    status: "ACTIVE",
    alias: "ops@example.com",
    created_at: "2026-12-01T10:00:00.000Z",
    updated_at: "2026-12-02T10:00:00.000Z",
    ...overrides,
  };
}

function saveApiKey(teamId: string = TEAM): void {
  withTeam(teamId, () => {
    updateTeam({ settings: { enabled_apps: ["google-calendar"] } });
    updateTeamSecrets({ COMPOSIO_API_KEY: "cmp_test_key" });
  });
}

function clearApiKey(teamId: string = TEAM): void {
  withTeam(teamId, () => {
    updateTeamSecrets({ COMPOSIO_API_KEY: "-" });
  });
}

function fakeReq(method: string, body?: unknown, headers: Record<string, string> = {}): IncomingMessage {
  const req = Readable.from(
    body === undefined ? [] : [Buffer.from(JSON.stringify(body), "utf8")],
  ) as unknown as IncomingMessage;
  (req as unknown as { method: string }).method = method;
  (req as unknown as { headers: Record<string, string> }).headers = {
    host: "teams.example",
    ...headers,
  };
  return req;
}

function fakeRes(): { res: ServerResponse; state: { statusCode: number; payload: string } } {
  const state = { statusCode: 0, payload: "" };
  const res = {
    writeHead(status: number) {
      state.statusCode = status;
      return this;
    },
    end(chunk?: string | Buffer) {
      state.payload = chunk ? String(chunk) : "";
      return this;
    },
  };
  return { res: res as unknown as ServerResponse, state };
}

before(() => {
  process.env.COMPOSIO_API_URL = API_BASE;
  delete process.env.COMPOSIO_API_KEY;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  clearApiKey(TEAM);
  clearApiKey(TEAM2);
});

after(() => {
  globalThis.fetch = originalFetch;
  if (originalApiUrl === undefined) delete process.env.COMPOSIO_API_URL;
  else process.env.COMPOSIO_API_URL = originalApiUrl;
  if (originalApiKeyEnv === undefined) delete process.env.COMPOSIO_API_KEY;
  else process.env.COMPOSIO_API_KEY = originalApiKeyEnv;
  removeTempTeam(TEAM);
  removeTempTeam(TEAM2);
});

describe("Composio credentials", () => {
  it("reports not configured when no API key is saved", async () => {
    const status = await withTeam(TEAM, () => getGoogleCalendarConnectionStatus());
    assert.equal(status.configured, false);
    assert.equal(status.connected, false);
    assert.equal(status.user_id, `teams:${TEAM}`);
    assert.equal(withTeam(TEAM, () => isGoogleCalendarConfigured()), false);
  });

  it("validates a pasted Composio key against the Google Calendar toolkit", async () => {
    const captured = captureFetch(() =>
      jsonResponse({
        items: [{ id: "ac_gcal", toolkit: { slug: "googlecalendar" }, is_composio_managed: true }],
      }),
    );
    const result = await validateComposioApiKey("cmp_pasted");
    assert.equal(result.ok, true);
    assert.equal(result.auth_config_id, "ac_gcal");
    assert.equal(result.source, "input");
    assert.equal(captured[0].url.origin + captured[0].url.pathname, `${API_BASE}/auth_configs`);
    assert.equal(captured[0].url.searchParams.get("toolkit_slug"), "googlecalendar");
    assert.equal(captured[0].headers["x-api-key"], "cmp_pasted");
  });

  it("returns validation failures without throwing", async () => {
    captureFetch(() => jsonResponse({ error: { message: "Invalid API key" } }, 401));
    const result = await validateComposioApiKey("cmp_bad");
    assert.equal(result.ok, false);
    assert.match(result.error || "", /Invalid API key/);
    assert.match(result.error || "", /Project API key/);
  });

  it("rejects read-only scoped keys with missing write permissions listed", async () => {
    captureFetch((req) => {
      if (req.method === "GET" && req.url.pathname.endsWith("/auth_configs")) {
        return jsonResponse({ items: [] });
      }
      return jsonResponse(
        {
          error: {
            message:
              "This API key does not have the permissions required for DELETE /api/v3/auth_configs/x. This route requires \"auth_configs\" write access, but the key has read access for \"auth_configs\".",
          },
        },
        403,
      );
    });
    const result = await validateComposioApiKey("ak_read_only");
    assert.equal(result.ok, false);
    assert.match(result.error || "", /Connected accounts write/);
    assert.match(result.error || "", /Auth configs write/);
    assert.match(result.error || "", /Tool execution \(Legacy\) write/);
    assert.match(result.error || "", /Write All/);
  });

  it("explains that personal ck_ and user uak_ keys are not project keys", async () => {
    let called = false;
    captureFetch(() => {
      called = true;
      return jsonResponse({ items: [] });
    });
    const ck = await validateComposioApiKey("ck_personal_key");
    assert.equal(ck.ok, false);
    assert.match(ck.error || "", /personal Composio key/);
    assert.match(ck.error || "", /ak_/);
    const uak = await validateComposioApiKey("uak_user_key");
    assert.equal(uak.ok, false);
    assert.match(uak.error || "", /user API key/);
    assert.equal(called, false);
  });
});

describe("Google Calendar connection lifecycle", () => {
  it("reads team-scoped connection status from Composio", async () => {
    saveApiKey();
    const captured = captureFetch(() => jsonResponse({ items: [activeAccount()] }));
    const status = await withTeam(TEAM, () => getGoogleCalendarConnectionStatus());
    assert.equal(status.configured, true);
    assert.equal(status.connected, true);
    assert.equal(status.account_id, "ca_team1");
    assert.equal(status.alias, "ops@example.com");
    assert.equal(captured[0].url.pathname, "/api/v3.1/connected_accounts");
    assert.equal(captured[0].url.searchParams.get("toolkit_slugs"), "googlecalendar");
    assert.equal(captured[0].url.searchParams.get("user_ids"), `teams:${TEAM}`);
    assert.equal(captured[0].headers["x-api-key"], "cmp_test_key");
  });

  it("keeps pending connections disconnected", async () => {
    saveApiKey();
    captureFetch(() =>
      jsonResponse({
        items: [activeAccount({ id: "ca_pending", status: "INITIALIZING" })],
      }),
    );
    const status = await withTeam(TEAM, () => getGoogleCalendarConnectionStatus());
    assert.equal(status.connected, false);
    assert.equal(status.status, "INITIALIZING");
    assert.equal(status.account_id, null);
  });

  it("reuses an active connection instead of creating a new link", async () => {
    saveApiKey();
    const captured = captureFetch(() => jsonResponse({ items: [activeAccount()] }));
    const result = await withTeam(TEAM, () => startGoogleCalendarConnect("https://teams.example/cb"));
    assert.equal(result.already_connected, true);
    assert.equal(result.redirect_url, null);
    assert.equal(result.connected_account_id, "ca_team1");
    assert.equal(captured.length, 1);
    assert.equal(captured[0].method, "GET");
  });

  it("creates a Composio connect link scoped to the team", async () => {
    saveApiKey();
    const captured = captureFetch((req) => {
      if (req.method === "GET" && req.url.pathname.endsWith("/connected_accounts")) {
        return jsonResponse({ items: [] });
      }
      if (req.method === "GET" && req.url.pathname.endsWith("/auth_configs")) {
        return jsonResponse({
          items: [{ id: "ac_existing", toolkit: { slug: "googlecalendar" }, is_composio_managed: true }],
        });
      }
      if (req.method === "POST" && req.url.pathname.endsWith("/connected_accounts/link")) {
        return jsonResponse({
          redirect_url: "https://app.composio.dev/link/abc",
          connected_account_id: "ca_new",
          expires_at: "2026-12-29T01:00:00.000Z",
        });
      }
      return jsonResponse({ error: { message: "unexpected" } }, 500);
    });
    const result = await withTeam(TEAM, () => startGoogleCalendarConnect("https://teams.example/settings"));
    assert.equal(result.already_connected, false);
    assert.equal(result.redirect_url, "https://app.composio.dev/link/abc");
    assert.equal(result.auth_config_id, "ac_existing");
    assert.equal(result.connected_account_id, "ca_new");
    const linkReq = captured.find((req) => req.method === "POST");
    assert.ok(linkReq);
    assert.equal(linkReq.url.pathname, "/api/v3.1/connected_accounts/link");
    assert.deepEqual(linkReq.body, {
      auth_config_id: "ac_existing",
      user_id: `teams:${TEAM}`,
      callback_url: "https://teams.example/settings",
    });
  });

  it("creates a Composio-managed auth config on first use", async () => {
    saveApiKey();
    const captured = captureFetch((req) => {
      if (req.method === "GET" && req.url.pathname.endsWith("/connected_accounts")) {
        return jsonResponse({ items: [] });
      }
      if (req.method === "GET" && req.url.pathname.endsWith("/auth_configs")) {
        return jsonResponse({ items: [] });
      }
      if (req.method === "POST" && req.url.pathname.endsWith("/auth_configs")) {
        return jsonResponse({ auth_config: { id: "ac_created", is_composio_managed: true } });
      }
      if (req.method === "POST" && req.url.pathname.endsWith("/connected_accounts/link")) {
        return jsonResponse({ redirect_url: "https://app.composio.dev/link/new" });
      }
      return jsonResponse({ error: { message: "unexpected" } }, 500);
    });
    const result = await withTeam(TEAM, () => startGoogleCalendarConnect());
    assert.equal(result.auth_config_id, "ac_created");
    const createConfigReq = captured.find(
      (req) => req.method === "POST" && req.url.pathname.endsWith("/auth_configs"),
    );
    assert.ok(createConfigReq);
    assert.deepEqual(createConfigReq.body, {
      toolkit: { slug: "googlecalendar" },
      auth_config: { type: "use_composio_managed_auth" },
    });
  });

  it("explains missing Composio write permissions instead of a raw route error", async () => {
    saveApiKey();
    captureFetch((req) => {
      if (req.method === "GET" && req.url.pathname.endsWith("/connected_accounts")) {
        return jsonResponse({ items: [] });
      }
      if (req.method === "GET" && req.url.pathname.endsWith("/auth_configs")) {
        return jsonResponse({ items: [] });
      }
      return jsonResponse(
        {
          error: {
            message:
              'This API key does not have the permissions required for POST /api/v3/auth_configs. This route requires "auth_configs" write access, but the key has read access for "auth_configs".',
          },
        },
        403,
      );
    });
    await assert.rejects(
      () => withTeam(TEAM, () => startGoogleCalendarConnect()),
      (err: Error) => {
        assert.match(err.message, /missing the write permissions Google Calendar needs/);
        assert.match(err.message, /Write All/);
        return true;
      },
    );
  });

  it("disconnects all team accounts and revokes upstream credentials", async () => {
    saveApiKey();
    const captured = captureFetch((req) => {
      if (req.method === "GET") {
        return jsonResponse({
          items: [activeAccount(), activeAccount({ id: "ca_old", status: "EXPIRED" })],
        });
      }
      return jsonResponse({ success: true });
    });
    const result = await withTeam(TEAM, () => disconnectGoogleCalendar());
    assert.equal(result.disconnected, 2);
    const deletes = captured.filter((req) => req.method === "DELETE");
    assert.equal(deletes.length, 2);
    assert.equal(deletes[0].url.pathname, "/api/v3.1/connected_accounts/ca_team1");
    assert.equal(deletes[0].url.searchParams.get("revoke_on_delete"), "true");
  });

  it("isolates connected accounts per team", async () => {
    saveApiKey(TEAM);
    saveApiKey(TEAM2);
    captureFetch((req) => {
      const userId = req.url.searchParams.get("user_ids");
      return jsonResponse({
        items:
          userId === `teams:${TEAM2}`
            ? [activeAccount({ id: "ca_team2", alias: "other@example.com", user_id: `teams:${TEAM2}` })]
            : [activeAccount()],
      });
    });
    const first = await withTeam(TEAM, () => getGoogleCalendarConnectionStatus());
    const second = await withTeam(TEAM2, () => getGoogleCalendarConnectionStatus());
    assert.equal(first.account_id, "ca_team1");
    assert.equal(second.account_id, "ca_team2");
  });
});

describe("Google Calendar host helpers", () => {
  it("lists events through Composio and normalizes recurring/all-day fields", async () => {
    saveApiKey();
    const captured = captureFetch((req) => {
      if (req.method === "GET") return jsonResponse({ items: [activeAccount()] });
      assert.ok(req.url.pathname.endsWith("/tools/execute/GOOGLECALENDAR_EVENTS_LIST"));
      return jsonResponse({
        successful: true,
        data: {
          response_data: JSON.stringify({
            items: [
              {
                id: "evt_1",
                summary: "Standup",
                start: { dateTime: "2026-12-30T09:00:00-05:00" },
                end: { dateTime: "2026-12-30T09:15:00-05:00" },
                location: "Zoom",
                htmlLink: "https://calendar.google.com/event?eid=evt_1",
                attendees: [{ email: "ada@example.com" }, { email: "grace@example.com" }],
              },
              {
                id: "evt_2",
                summary: "Holiday",
                start: { date: "2026-12-25" },
                end: { date: "2026-12-26" },
              },
              {
                id: "evt_3",
                summary: "Retro",
                start__date_time: "2026-12-31T16:00:00-05:00",
                end__date_time: "2026-12-31T17:00:00-05:00",
              },
            ],
            nextPageToken: "tok_2",
            timeZone: "America/New_York",
          }),
        },
      });
    });

    const result = await withTeam(TEAM, () =>
      listGoogleCalendarEvents({
        timeMin: "2026-12-30T00:00:00-05:00",
        timeMax: "2026-12-31T23:59:00-05:00",
        query: "standup",
        maxResults: 5,
      }),
    );

    assert.equal(result.count, 3);
    assert.equal(result.empty, false);
    assert.equal(result.next_page_token, "tok_2");
    assert.equal(result.time_zone, "America/New_York");
    assert.equal(result.events[0].summary, "Standup");
    assert.deepEqual(result.events[0].attendees, ["ada@example.com", "grace@example.com"]);
    assert.equal(result.events[1].all_day, true);
    assert.equal(result.events[2].start, "2026-12-31T16:00:00-05:00");
    assert.match(result.text, /Standup/);
    assert.match(result.text, /Holiday/);

    const exec = captured.find((req) => req.method === "POST");
    assert.ok(exec);
    assert.equal(exec.url.pathname, "/api/v3.1/tools/execute/GOOGLECALENDAR_EVENTS_LIST");
    assert.equal(exec.headers["x-api-key"], "cmp_test_key");
    assert.deepEqual(exec.body, {
      connected_account_id: "ca_team1",
      arguments: {
        calendarId: "primary",
        singleEvents: true,
        orderBy: "startTime",
        maxResults: 5,
        timeMin: "2026-12-30T00:00:00-05:00",
        timeMax: "2026-12-31T23:59:00-05:00",
        query: "standup",
      },
    });
  });

  it("reports an empty list and validates time ranges", async () => {
    saveApiKey();
    captureFetch((req) => {
      if (req.method === "GET") return jsonResponse({ items: [activeAccount()] });
      return jsonResponse({ successful: true, data: { response_data: { items: [] } } });
    });
    const empty = await withTeam(TEAM, () =>
      listGoogleCalendarEvents({ timeMin: "2026-12-30T00:00:00-05:00", timeMax: "2026-12-31T00:00:00-05:00" }),
    );
    assert.equal(empty.count, 0);
    assert.equal(empty.empty, true);
    assert.equal(empty.text, "No Google Calendar events found.");

    await withTeam(TEAM, async () => {
      await assert.rejects(
        () => listGoogleCalendarEvents({ timeMin: "2026-12-31T00:00:00-05:00", timeMax: "2026-12-30T00:00:00-05:00" }),
        /time_max must be after time_min/,
      );
      await assert.rejects(
        () => listGoogleCalendarEvents({ timeMin: "2026-12-30" }),
        /ISO-8601 timestamp/,
      );
    });
  });

  it("creates an event through Composio with normalized arguments", async () => {
    saveApiKey();
    const captured = captureFetch((req) => {
      if (req.method === "GET") return jsonResponse({ items: [activeAccount()] });
      assert.ok(req.url.pathname.endsWith("/tools/execute/GOOGLECALENDAR_CREATE_EVENT"));
      return jsonResponse({
        successful: true,
        data: {
          response_data: {
            id: "evt_new",
            summary: "Weekly planning",
            start: { dateTime: "2026-12-30T15:00:00-05:00" },
            end: { dateTime: "2026-12-30T16:00:00-05:00" },
            htmlLink: "https://calendar.google.com/event?eid=evt_new",
          },
        },
      });
    });

    const result = await withTeam(TEAM, () =>
      createGoogleCalendarEvent({
        summary: "Weekly planning",
        startDatetime: "2026-12-30T15:00:00-05:00",
        endDatetime: "2026-12-30T16:00:00-05:00",
        timezone: "America/New_York",
        description: "Review priorities",
        location: "Room 4",
        attendees: ["ada@example.com", "ada@example.com", "grace@example.com"],
      }),
    );

    assert.equal(result.id, "evt_new");
    assert.equal(result.summary, "Weekly planning");
    assert.equal(result.html_link, "https://calendar.google.com/event?eid=evt_new");
    assert.match(result.text, /Created Google Calendar event "Weekly planning"/);
    const exec = captured.find((req) => req.method === "POST");
    assert.ok(exec);
    assert.deepEqual(exec.body, {
      connected_account_id: "ca_team1",
      arguments: {
        summary: "Weekly planning",
        start_datetime: "2026-12-30T15:00:00-05:00",
        end_datetime: "2026-12-30T16:00:00-05:00",
        timezone: "America/New_York",
        description: "Review priorities",
        location: "Room 4",
        calendar_id: "primary",
        send_updates: "all",
        create_meeting_room: false,
        attendees: ["ada@example.com", "grace@example.com"],
      },
    });
  });

  it("rejects invalid event input before calling Composio", async () => {
    saveApiKey();
    const captured = captureFetch(() => jsonResponse({ items: [activeAccount()] }));
    await withTeam(TEAM, async () => {
      await assert.rejects(
        () => createGoogleCalendarEvent({ summary: " ", startDatetime: "2026-12-30T15:00:00-05:00", endDatetime: "2026-12-30T16:00:00-05:00" }),
        /summary is required/,
      );
      await assert.rejects(
        () => createGoogleCalendarEvent({ summary: "Call", startDatetime: "2026-12-30T15:00:00", endDatetime: "2026-12-30T16:00:00" }),
        /timezone offset/,
      );
      await assert.rejects(
        () => createGoogleCalendarEvent({ summary: "Call", startDatetime: "2026-12-30T16:00:00-05:00", endDatetime: "2026-12-30T15:00:00-05:00" }),
        /end_datetime must be after start_datetime/,
      );
      await assert.rejects(
        () => createGoogleCalendarEvent({ summary: "Call", startDatetime: "2026-12-30T15:00:00-05:00", endDatetime: "2026-12-30T16:00:00-05:00", attendees: ["not-an-email"] }),
        /valid attendee email/,
      );
    });
    assert.equal(captured.length, 0);
  });

  it("fails clearly when Google Calendar is not connected", async () => {
    saveApiKey();
    captureFetch(() => jsonResponse({ items: [] }));
    await withTeam(TEAM, async () => {
      await assert.rejects(() => listGoogleCalendarEvents(), /Google Calendar is not connected/);
    });
  });

  it("fails clearly when a connection is expired", async () => {
    saveApiKey();
    captureFetch(() => jsonResponse({ items: [activeAccount({ status: "EXPIRED" })] }));
    await withTeam(TEAM, async () => {
      await assert.rejects(() => listGoogleCalendarEvents(), /connection is EXPIRED, not active/);
    });
  });

  it("surfaces Composio tool failures", async () => {
    saveApiKey();
    captureFetch((req) => {
      if (req.method === "GET") return jsonResponse({ items: [activeAccount()] });
      return jsonResponse({ successful: false, error: "Rate limit exceeded" });
    });
    await withTeam(TEAM, async () => {
      await assert.rejects(() => listGoogleCalendarEvents(), /Rate limit exceeded/);
    });
  });
});

describe("Google Calendar member tools and workflow steps", () => {
  function toolNames(
    permissions: { tools?: string[]; procedures?: string[] },
    hasKey = true,
  ): string[] {
    return withTeam(TEAM, () =>
      buildGoogleCalendarMemberTools({
        memberId: "calendar-member",
        secrets: { COMPOSIO_API_KEY: hasKey },
        apps: [{ id: "google-calendar", assignment: { permissions } }],
      }),
    ).map((tool) => tool.name);
  }

  it("exposes tools only when the app is enabled, key exists, and permission granted", () => {
    clearApiKey();
    assert.deepEqual(toolNames({ tools: ["google-calendar.event"] }, false), []);
    saveApiKey();
    assert.deepEqual(toolNames({}, true), []);
    assert.deepEqual(toolNames({ tools: ["google-calendar.event"] }, false), []);
    assert.deepEqual(toolNames({}), []);
    assert.deepEqual(toolNames({ tools: ["google-calendar.event"] }), [
      "google_calendar_list_events",
      "google_calendar_create_event",
    ]);
    assert.deepEqual(toolNames({ procedures: ["google-calendar.event.list"] }), [
      "google_calendar_list_events",
    ]);
    assert.deepEqual(toolNames({ procedures: ["google-calendar.event.create"] }), [
      "google_calendar_create_event",
    ]);
  });

  it("executes member tools through the host helper", async () => {
    saveApiKey();
    captureFetch((req) => {
      if (req.method === "GET") return jsonResponse({ items: [activeAccount()] });
      return jsonResponse({ successful: true, data: { response_data: { items: [] } } });
    });
    const tools = withTeam(TEAM, () =>
      buildGoogleCalendarMemberTools({
        memberId: "calendar-member",
        secrets: { COMPOSIO_API_KEY: true },
        apps: [{ id: "google-calendar", assignment: { permissions: { tools: ["google-calendar.event"] } } }],
      }),
    );
    const listTool = tools.find((tool) => tool.name === "google_calendar_list_events");
    assert.ok(listTool);
    const output = (await withTeam(TEAM, () =>
      listTool.execute({ time_min: "2026-12-30T00:00:00-05:00", time_max: "2026-12-31T00:00:00-05:00" }),
    )) as { ok: boolean; count: number };
    assert.equal(output.ok, true);
    assert.equal(output.count, 0);
  });

  it("tells members when Google Calendar is not configured and guides setup", async () => {
    await withTeam(TEAM, async () => {
      await createMember({
        id: "calendar-context-member",
        name: "Calendar Context Member",
        description: "Member with Google Calendar access.",
        model: "auto",
        apps: ["google-calendar"],
      });
      await createMember({
        id: "calendar-context-other",
        name: "Calendar Context Other",
        description: "Member without Google Calendar access.",
        model: "auto",
        apps: [],
      });
      clearApiKey();
      const setupLines = memberContextLines("calendar-context-member");
      assert.ok(setupLines.some((line) => /not configured/i.test(line)));
      assert.ok(setupLines.some((line) => /Composio Project API key/.test(line)));
      assert.ok(setupLines.some((line) => /Team Settings/.test(line)));
      assert.ok(!setupLines.some((line) => line.includes("google_calendar_list_events")));
      assert.deepEqual(memberContextLines("calendar-context-other"), []);

      saveApiKey();
      const readyLines = memberContextLines("calendar-context-member");
      assert.ok(readyLines.some((line) => line.includes("google_calendar_list_events")));
      assert.ok(readyLines.some((line) => line.includes("google_calendar_create_event")));
      assert.ok(readyLines.some((line) => /ISO-8601/.test(line)));
      assert.ok(!readyLines.some((line) => /not configured/i.test(line)));
    });
  });

  it("executes list_events and create_event workflow steps", async () => {
    saveApiKey();
    captureFetch((req) => {
      if (req.method === "GET") return jsonResponse({ items: [activeAccount()] });
      if (req.url.pathname.endsWith("/GOOGLECALENDAR_EVENTS_LIST")) {
        return jsonResponse({ successful: true, data: { response_data: { items: [] } } });
      }
      return jsonResponse({
        successful: true,
        data: {
          response_data: {
            id: "evt_wf",
            summary: "Workflow event",
            start: { dateTime: "2026-12-30T15:00:00-05:00" },
            end: { dateTime: "2026-12-30T16:00:00-05:00" },
          },
        },
      });
    });
    const helpers = {
      configString: (step: WorkflowStep, key: string) =>
        String((step.config as Record<string, unknown> | undefined)?.[key] ?? ""),
      isTruthyWhen: () => false,
      log: () => {},
    };
    const ctx = { input: {}, steps: {}, previous: null };

    const listStep = {
      id: "step-list",
      name: "List events",
      type: "google-calendar.list_events",
      config: {
        time_min: "2026-12-30T00:00:00-05:00",
        time_max: "2026-12-31T00:00:00-05:00",
        max_results: "5",
      },
    } as WorkflowStep;
    const listResult = (await withTeam(TEAM, () =>
      executeAppWorkflowStep(listStep, ctx, helpers),
    )) as { empty: boolean };
    assert.equal(listResult.empty, true);

    const createStep = {
      id: "step-create",
      name: "Create event",
      type: "google-calendar.create_event",
      config: {
        summary: "Workflow event",
        start_datetime: "2026-12-30T15:00:00-05:00",
        end_datetime: "2026-12-30T16:00:00-05:00",
        attendees: "ada@example.com, grace@example.com",
      },
    } as WorkflowStep;
    const createResult = (await withTeam(TEAM, () =>
      executeAppWorkflowStep(createStep, ctx, helpers),
    )) as { id: string };
    assert.equal(createResult.id, "evt_wf");
  });
});

describe("Google Calendar team routes", () => {
  it("serves status, connect, disconnect, and credential validation routes", async () => {
    saveApiKey();
    let toolExecuted = false;
    captureFetch((req) => {
      if (req.method === "GET" && req.url.pathname.endsWith("/connected_accounts")) {
        return jsonResponse({
          items: toolExecuted ? [activeAccount()] : [],
        });
      }
      if (req.method === "GET" && req.url.pathname.endsWith("/auth_configs")) {
        return jsonResponse({ items: [{ id: "ac_1", toolkit: { slug: "googlecalendar" } }] });
      }
      if (req.method === "POST" && req.url.pathname.endsWith("/connected_accounts/link")) {
        return jsonResponse({ redirect_url: "https://app.composio.dev/link/route" });
      }
      if (req.method === "POST" && req.url.pathname.endsWith("/auth_configs")) {
        return jsonResponse({ auth_config: { id: "ac_1" } });
      }
      return jsonResponse({ success: true });
    });

    const validate = fakeRes();
    const handledValidate = await withTeam(TEAM, () =>
      handleTeamRoute({
        req: fakeReq("POST", { COMPOSIO_API_KEY: "cmp_route_key" }),
        res: validate.res,
        url: new URL("http://teams.example/api/team-settings/secrets/google-calendar/validate"),
        pathname: "/api/team-settings/secrets/google-calendar/validate",
        kv: {} as never,
        port: 0,
        publicDir: "",
      }),
    );
    assert.equal(handledValidate, true);
    assert.equal(validate.state.statusCode, 200);
    const validated = JSON.parse(validate.state.payload) as { ok: boolean; auth_config_id: string };
    assert.equal(validated.ok, true);
    assert.equal(validated.auth_config_id, "ac_1");

    const status = fakeRes();
    await withTeam(TEAM, () =>
      handleTeamRoute({
        req: fakeReq("GET"),
        res: status.res,
        url: new URL("http://teams.example/api/google-calendar/status"),
        pathname: "/api/google-calendar/status",
        kv: {} as never,
        port: 0,
        publicDir: "",
      }),
    );
    assert.equal(status.state.statusCode, 200);
    assert.equal(status.state.payload.includes('"connected":false'), true);

    const connect = fakeRes();
    await withTeam(TEAM, () =>
      handleTeamRoute({
        req: fakeReq("POST", {}),
        res: connect.res,
        url: new URL("http://teams.example/api/google-calendar/connect"),
        pathname: "/api/google-calendar/connect",
        kv: {} as never,
        port: 0,
        publicDir: "",
      }),
    );
    assert.equal(connect.state.statusCode, 200);
    assert.equal(connect.state.payload.includes("https://app.composio.dev/link/route"), true);

    toolExecuted = true;
    const disconnect = fakeRes();
    await withTeam(TEAM, () =>
      handleTeamRoute({
        req: fakeReq("POST", {}),
        res: disconnect.res,
        url: new URL("http://teams.example/api/google-calendar/disconnect"),
        pathname: "/api/google-calendar/disconnect",
        kv: {} as never,
        port: 0,
        publicDir: "",
      }),
    );
    assert.equal(disconnect.state.statusCode, 200);
    assert.equal(disconnect.state.payload.includes('"ok":true'), true);

    const missing = fakeRes();
    const handledMissing = await withTeam(TEAM, () =>
      handleTeamRoute({
        req: fakeReq("GET"),
        res: missing.res,
        url: new URL("http://teams.example/api/unknown"),
        pathname: "/api/unknown",
        kv: {} as never,
        port: 0,
        publicDir: "",
      }),
    );
    assert.equal(handledMissing, false);
  });
});

import assert from "node:assert/strict";
import { after, afterEach, before, describe, it } from "node:test";
import { withTeam } from "../../../../bot/lib/paths.js";
import { updateTeam, updateTeamSecrets } from "../../../../bot/lib/team-settings.js";
import { buildSlackMemberTools } from "../host/member-tools.js";
import { readSlackMessages } from "../host/slack.js";
import { createMaterializedTempTeam, removeTempTeam } from "../../../../test/temp-team.js";

const TEAM = createMaterializedTempTeam("slack-history");
const originalFetch = globalThis.fetch;

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

before(() => {
  withTeam(TEAM, () => {
    updateTeam({ settings: { enabled_apps: ["slack"] } });
    updateTeamSecrets({ SLACK_BOT_TOKEN: "xoxb-test-token" });
  });
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

after(() => {
  globalThis.fetch = originalFetch;
  removeTempTeam(TEAM);
});

describe("Slack member tools", () => {
  it("exposes slack_read_messages when slack.channel is assigned", () => {
    withTeam(TEAM, () => {
      const tools = buildSlackMemberTools({
        memberId: "slack-tools-test",
        secrets: { SLACK_BOT_TOKEN: true } as never,
        apps: [
          {
            id: "slack",
            assignment: {
              permissions: {
                tools: ["slack.channel"],
                procedures: [],
              },
            },
          },
        ],
      });
      const names = tools.map((tool) => tool.name);
      assert.ok(names.includes("slack_list_channels"));
      assert.ok(names.includes("slack_read_messages"));
    });
  });

  it("omits slack_read_messages when conversation history is not assigned", () => {
    withTeam(TEAM, () => {
      const tools = buildSlackMemberTools({
        memberId: "slack-tools-test",
        secrets: { SLACK_BOT_TOKEN: true } as never,
        apps: [
          {
            id: "slack",
            assignment: {
              permissions: {
                // Only the list-channels procedure is granted: no channel-wide
                // resource scope, so conversation history stays hidden.
                tools: [],
                procedures: ["slack.channel.list"],
              },
            },
          },
        ],
      });
      const names = tools.map((tool) => tool.name);
      assert.equal(names.includes("slack_read_messages"), false);
    });
  });
});

describe("Slack channel history", () => {
  it("reads all joined channels, resolves users, and includes thread replies", async () => {
    const requests: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = input instanceof URL ? input : new URL(String(input));
      requests.push(url.toString());
      const method = url.pathname.split("/").pop();
      const channel = url.searchParams.get("channel");
      if (method === "conversations.list") {
        return jsonResponse({
          ok: true,
          channels: [
            { id: "CDEV000001", name: "development", is_member: true, is_private: false },
            { id: "CGEN000001", name: "general", is_member: false, is_private: false },
          ],
        });
      }
      if (method === "users.list") {
        return jsonResponse({
          ok: true,
          members: [
            {
              id: "U100",
              name: "chris",
              real_name: "Chris Rivera",
              profile: { display_name: "Christopher Rivera" },
            },
          ],
        });
      }
      if (method === "conversations.history") {
        assert.equal(channel, "CDEV000001");
        return jsonResponse({
          ok: true,
          messages: [
            {
              ts: "100.000500",
              user: "U100",
              text: "Deploy is live",
              thread_ts: "100.000100",
              reply_count: 0,
            },
            {
              ts: "100.000100",
              user: "U100",
              text: "Starting the deploy",
              thread_ts: "100.000100",
              reply_count: 1,
            },
            { ts: "99.000000", subtype: "channel_join", text: "joined" },
          ],
        });
      }
      if (method === "conversations.replies") {
        assert.equal(channel, "CDEV000001");
        assert.equal(url.searchParams.get("ts"), "100.000100");
        return jsonResponse({
          ok: true,
          messages: [
            { ts: "100.000100", user: "U100", text: "Starting the deploy" },
            { ts: "100.000200", user: "U100", text: "Deploy finished", thread_ts: "100.000100" },
          ],
        });
      }
      throw new Error(`Unexpected Slack request: ${url.toString()}`);
    }) as typeof fetch;

    await withTeam(TEAM, async () => {
      const result = await readSlackMessages({ since_days: 2, limit: 10 });
      assert.deepEqual(
        result.channels.map((item) => item.name),
        ["development"],
      );
      assert.equal(result.since_days, 2);
      assert.ok(result.oldest);
      assert.equal(result.messages.length, 3);
      assert.deepEqual(
        result.messages.map((message) => message.text),
        ["Starting the deploy", "Deploy finished", "Deploy is live"],
      );
      const reply = result.messages.find((message) => message.is_thread_reply);
      assert.equal(reply?.user, "Christopher Rivera");
      assert.equal(reply?.channel, "development");
      assert.ok(requests.some((request) => request.includes("conversations.history")));
      assert.ok(requests.some((request) => request.includes("oldest=")));
      assert.equal(
        requests.some((request) => request.includes("CGEN000001")),
        false,
      );
    });
  });

  it("explains when the bot is not a member of the requested channel", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = input instanceof URL ? input : new URL(String(input));
      if (url.pathname.endsWith("/conversations.list")) {
        return jsonResponse({
          ok: true,
          channels: [
            { id: "CDEV000001", name: "development", is_member: true, is_private: false },
            { id: "CGEN000001", name: "general", is_member: false, is_private: false },
          ],
        });
      }
      throw new Error(`Unexpected Slack request: ${url.toString()}`);
    }) as typeof fetch;

    await withTeam(TEAM, async () => {
      await assert.rejects(
        () => readSlackMessages({ channel: "#general" }),
        /not a member of #general.*#development/s,
      );
    });
  });

  it("reads a single thread when thread_ts is provided", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = input instanceof URL ? input : new URL(String(input));
      const method = url.pathname.split("/").pop();
      if (method === "conversations.list") {
        return jsonResponse({
          ok: true,
          channels: [
            { id: "CDEV000001", name: "development", is_member: true, is_private: false },
          ],
        });
      }
      if (method === "users.list") {
        return jsonResponse({ ok: true, members: [] });
      }
      if (method === "conversations.replies") {
        assert.equal(url.searchParams.get("ts"), "100.000100");
        return jsonResponse({
          ok: true,
          messages: [
            { ts: "100.000100", user: "U100", text: "Parent" },
            { ts: "100.000500", user: "U100", text: "Reply", thread_ts: "100.000100" },
          ],
        });
      }
      throw new Error(`Unexpected Slack request: ${url.toString()}`);
    }) as typeof fetch;

    await withTeam(TEAM, async () => {
      const result = await readSlackMessages({
        channel: "#development",
        thread_ts: "100.000100",
      });
      assert.equal(result.messages.length, 2);
      assert.equal(result.messages[0].is_thread_reply, false);
      assert.equal(result.messages[1].is_thread_reply, true);
    });
  });
});

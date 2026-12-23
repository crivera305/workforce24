import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { memberWorkspaceDir, withTeam } from "../../../../bot/lib/paths.js";
import { createMember } from "../../../../bot/lib/team.js";
import { updateTeamSecrets } from "../../../../bot/lib/team-settings.js";
import {
  createMaterializedTempTeam,
  removeTempTeam,
} from "../../../../test/temp-team.js";
import {
  extractSlackWorkspaceEmbeds,
  postSlackMessage,
} from "../host/slack.js";
import { getSlackInboundHealth } from "../host/slack-inbound.js";

const TEAM = createMaterializedTempTeam("slack-uploads");
const MEMBER = "upload-tester";
const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("fake-png-payload"),
]);
const originalFetch = globalThis.fetch;

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

before(async () => {
  await withTeam(TEAM, async () => {
    updateTeamSecrets({ SLACK_BOT_TOKEN: "xoxb-test-token" });
    await createMember({
      id: MEMBER,
      name: "Upload Tester",
      description: "Tests Slack image uploads.",
      provider: "cursor",
      model: "auto",
    });
    const imagesDir = join(memberWorkspaceDir(MEMBER), "images");
    mkdirSync(imagesDir, { recursive: true });
    writeFileSync(join(imagesDir, "ai-robot.png"), PNG_BYTES);
  });
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

after(() => {
  globalThis.fetch = originalFetch;
  removeTempTeam(TEAM);
});

describe("Slack workspace image embeds", () => {
  it("extracts workspace image embed markdown and leaves surrounding text", () => {
    const url = `/api/team/${TEAM}/members/${MEMBER}/workspace/file?path=${encodeURIComponent("images/ai-robot.png")}&raw=1`;
    const reply = [
      "Here’s a cinematic take: a towering AI robot over Manhattan.",
      `![ai-robot-taking-over-new-york](${url})`,
      "If you want a different look, say what to change.",
    ].join("\n\n");

    const extracted = extractSlackWorkspaceEmbeds(reply, { teamId: TEAM });
    assert.equal(extracted.embeds.length, 1);
    assert.deepEqual(
      {
        alt: extracted.embeds[0].alt,
        member_id: extracted.embeds[0].member_id,
        path: extracted.embeds[0].path,
        filename: extracted.embeds[0].filename,
        title: extracted.embeds[0].title,
        mimetype: extracted.embeds[0].mimetype,
      },
      {
        alt: "ai-robot-taking-over-new-york",
        member_id: MEMBER,
        path: "images/ai-robot.png",
        filename: "ai-robot.png",
        title: "ai-robot-taking-over-new-york",
        mimetype: "image/png",
      },
    );
    assert.equal(extracted.text.includes("!["), false);
    assert.equal(
      extracted.text,
      "Here’s a cinematic take: a towering AI robot over Manhattan.\n\nIf you want a different look, say what to change.",
    );
  });

  it("resolves workspace-relative embeds only when a member is provided", () => {
    const withMember = extractSlackWorkspaceEmbeds(
      "![robot](images/ai-robot.png)\n\n![clip](workspace/videos/clip.mp4)",
      { memberId: MEMBER },
    );
    assert.deepEqual(
      withMember.embeds.map((embed) => [embed.member_id, embed.path, embed.mimetype]),
      [
        [MEMBER, "images/ai-robot.png", "image/png"],
        [MEMBER, "videos/clip.mp4", "video/mp4"],
      ],
    );
    assert.equal(withMember.text, "");

    const withoutMember = extractSlackWorkspaceEmbeds("![robot](images/ai-robot.png)");
    assert.equal(withoutMember.embeds.length, 0);
    assert.equal(withoutMember.text, "![robot](images/ai-robot.png)");
  });

  it("ignores external, cross-team, non-media, traversal, and code-block images", () => {
    const wrongTeam = `/api/team/other-team/members/${MEMBER}/workspace/file?path=${encodeURIComponent("images/ai-robot.png")}&raw=1`;
    const traversal = `/api/team/${TEAM}/members/${MEMBER}/workspace/file?path=${encodeURIComponent("../secret.png")}&raw=1`;
    const text = [
      "![external](https://example.com/robot.png)",
      `![other](${wrongTeam})`,
      `![escape](${traversal})`,
      "![notes](images/notes.txt)",
      "![relative](../secret.png)",
      "```md",
      "![code](images/in-code.png)",
      "```",
    ].join("\n");

    const extracted = extractSlackWorkspaceEmbeds(text, {
      memberId: MEMBER,
      teamId: TEAM,
    });
    assert.equal(extracted.embeds.length, 0);
    assert.equal(extracted.text, text);
  });

  it("uploads workspace images through Slack external upload and posts the caption with them", async () => {
    const requests: Array<{
      url: string;
      method: string;
      contentType: string;
      body: Buffer | string;
    }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof URL ? input : new URL(String(input));
      const headers = new Headers(init?.headers);
      const rawBody = init?.body;
      const body =
        typeof rawBody === "string"
          ? rawBody
          : rawBody instanceof Uint8Array
            ? Buffer.from(rawBody)
            : Buffer.alloc(0);
      requests.push({
        url: url.toString(),
        method: init?.method || "GET",
        contentType: headers.get("content-type") || "",
        body,
      });
      if (url.pathname === "/api/files.getUploadURLExternal") {
        const form = new URLSearchParams(String(body));
        assert.equal(form.get("filename"), "ai-robot.png");
        assert.equal(form.get("length"), String(PNG_BYTES.length));
        assert.equal(init?.method, "POST");
        return jsonResponse({
          ok: true,
          upload_url: "https://files.slack.com/upload/v1/example",
          file_id: "F1234567890",
        });
      }
      if (url.origin === "https://files.slack.com" && url.pathname === "/upload/v1/example") {
        assert.equal(init?.method, "POST");
        assert.deepEqual(Buffer.from(body as Buffer), PNG_BYTES);
        return new Response("OK", { status: 200 });
      }
      if (url.pathname === "/api/files.completeUploadExternal") {
        const form = new URLSearchParams(String(body));
        assert.deepEqual(JSON.parse(form.get("files") || "[]"), [
          { id: "F1234567890", title: "ai-robot-taking-over-new-york" },
        ]);
        assert.equal(form.get("channel_id"), "D123456789");
        assert.equal(form.get("thread_ts"), "111.222");
        assert.equal(
          form.get("initial_comment"),
          "*CEO:* Here’s a cinematic take: a towering AI robot over Manhattan.\n\nIf you want a different look, say what to change.",
        );
        return jsonResponse({ ok: true, files: [{ id: "F1234567890" }] });
      }
      throw new Error(`Unexpected Slack request: ${url.toString()}`);
    }) as typeof fetch;

    const url = `/api/team/${TEAM}/members/${MEMBER}/workspace/file?path=${encodeURIComponent("images/ai-robot.png")}&raw=1`;
    const text = [
      "*CEO:* Here’s a cinematic take: a towering AI robot over Manhattan.",
      `![ai-robot-taking-over-new-york](${url})`,
      "If you want a different look, say what to change.",
    ].join("\n\n");

    await withTeam(TEAM, async () => {
      const result = await postSlackMessage({
        channel: "D123456789",
        text,
        thread_ts: "111.222",
        memberId: MEMBER,
      });
      assert.equal(result.sent, true);
      assert.equal(result.channel, "D123456789");
      assert.equal(result.thread_ts, "111.222");
      assert.equal(result.text.includes("!["), false);
    });

    assert.deepEqual(
      requests.map((request) => new URL(request.url).pathname),
      [
        "/api/files.getUploadURLExternal",
        "/upload/v1/example",
        "/api/files.completeUploadExternal",
      ],
    );
    assert.equal(
      requests.some((request) => request.url.includes("chat.postMessage")),
      false,
    );
  });

  it("reports a missing files:write scope in Slack health", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = input instanceof URL ? input : new URL(String(input));
      if (url.pathname === "/api/auth.test") {
        return new Response(
          JSON.stringify({ ok: true, user_id: "UBOT", bot_id: "BBOT" }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "x-oauth-scopes": "chat:write,files:read",
            },
          },
        );
      }
      throw new Error(`Unexpected Slack request: ${url.toString()}`);
    }) as typeof fetch;

    await withTeam(TEAM, async () => {
      const health = await getSlackInboundHealth(TEAM);
      assert.equal(health.filesRead, true);
      assert.equal(health.filesWrite, false);
    });
  });

  it("surfaces the files:write scope fix when Slack rejects the upload", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = input instanceof URL ? input : new URL(String(input));
      if (url.pathname === "/api/files.getUploadURLExternal") {
        return jsonResponse({
          ok: false,
          error: "missing_scope",
          needed: "files:write",
          provided: "chat:write,files:read",
        });
      }
      throw new Error(`Unexpected Slack request: ${url.toString()}`);
    }) as typeof fetch;

    const url = `/api/team/${TEAM}/members/${MEMBER}/workspace/file?path=${encodeURIComponent("images/ai-robot.png")}&raw=1`;
    await withTeam(TEAM, async () => {
      await assert.rejects(
        () =>
          postSlackMessage({
            channel: "D123456789",
            text: `![ai-robot](${url})`,
            memberId: MEMBER,
          }),
        /Slack files\.getUploadURLExternal failed: missing_scope\..*files:write.*OAuth & Permissions/s,
      );
    });
  });
});

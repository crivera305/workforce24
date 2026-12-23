import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { createChat, sendChatMessage } from "../bot/lib/member-chat.js";
import { piSessionPath } from "../bot/lib/member-chat-store.js";
import { cursorHarnessAdapter } from "../bot/lib/harness/cursor-adapter.js";
import { registerHarnessAdapter } from "../bot/lib/harness/registry.js";
import type { HarnessAdapter } from "../bot/lib/harness/types.js";
import { withTeam } from "../bot/lib/paths.js";
import { createMember } from "../bot/lib/team.js";
import { updateTeam, updateTeamSecrets } from "../bot/lib/team-settings.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function sseChunk(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function lastUserText(messages: unknown[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i] as { role?: string; content?: unknown };
    if (message?.role !== "user") continue;
    if (typeof message.content === "string") return message.content;
    if (Array.isArray(message.content)) {
      return message.content
        .map((block) =>
          block && typeof block === "object" && typeof (block as { text?: unknown }).text === "string"
            ? (block as { text: string }).text
            : "",
        )
        .join("\n");
    }
    return "";
  }
  return "";
}

const fakeFailingCursorAdapter: HarnessAdapter = {
  id: "cursor",
  supports(provider) {
    return provider === "cursor";
  },
  capabilities: {
    tools: true,
    streaming: true,
    resume: true,
    usage: true,
    skills: false,
    extensions: false,
    sessionFile: false,
  },
  async run() {
    throw new Error("Cursor usage limit reached (test stub).");
  },
};

function sessionHeaderId(sessionFile: string): string | null {
  const first = readFileSync(sessionFile, "utf8").split("\n").find(Boolean);
  if (!first) return null;
  try {
    const parsed = JSON.parse(first) as { type?: string; id?: string };
    return parsed.type === "session" && typeof parsed.id === "string" ? parsed.id : null;
  } catch {
    return null;
  }
}

describe("Member chat session resilience", () => {
  let server: Server;
  let mockOrigin = "";
  let savedRewriteLocalhost: string | undefined;
  let replyDelayMs = 0;
  let activeRequests = 0;
  let maxActiveRequests = 0;
  let replySeq = 0;
  const TEAM = createMaterializedTempTeam("member-chat-resilience");

  before(async () => {
    savedRewriteLocalhost = process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
    process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = "0";
    server = createServer((req, res: ServerResponse) => {
      void (async () => {
        activeRequests += 1;
        maxActiveRequests = Math.max(maxActiveRequests, activeRequests);
        try {
          const body = await readJsonBody(req);
          const messages = (body.messages as unknown[] | undefined) || [];
          if (replyDelayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, replyDelayMs));
          }
          replySeq += 1;
          const reply = `Reply ${replySeq} to: ${lastUserText(messages).slice(0, 80)}`;
          const chunk = {
            id: `chatcmpl-resilience-${replySeq}`,
            object: "chat.completion.chunk",
            created: 1700000000,
            model: String(body.model || "mock-model"),
            choices: [{ index: 0, delta: { role: "assistant", content: reply }, finish_reason: null }],
          };
          const done = {
            ...chunk,
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
          };
          res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
          res.write(sseChunk(chunk));
          res.write(sseChunk(done));
          res.write("data: [DONE]\n\n");
          res.end();
        } finally {
          activeRequests -= 1;
        }
      })();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address() as AddressInfo;
    mockOrigin = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    registerHarnessAdapter(cursorHarnessAdapter);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (savedRewriteLocalhost === undefined) delete process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
    else process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = savedRewriteLocalhost;
    removeTempTeam(TEAM);
  });

  function configureDeepseek() {
    updateTeam({
      settings: {
        enabled_providers: ["deepseek"],
        default_provider: "deepseek",
        provider_priority: ["deepseek"],
        deepseek: { base_url: `${mockOrigin}/v1` },
        providers: { deepseek: { harness_enabled: true } },
      },
    });
    updateTeamSecrets({ DEEPSEEK_API_KEY: "sk-resilience" });
  }

  it("recovers from a headerless/corrupt Pi session file and reseeds from chat history", async () => {
    await withTeam(TEAM, async () => {
      configureDeepseek();
      await createMember({
        id: "resilient-member",
        name: "Resilient Member",
        description: "Tests corrupt session recovery.",
        provider: "deepseek",
        model: "deepseek-flash",
      });
      const chat = createChat("resilient-member");
      const first = await sendChatMessage("resilient-member", chat.id, "First question", {
        skipHostShortcuts: true,
      });
      const firstReply = first.messages[first.messages.length - 1]?.content || "";
      const sessionFile = piSessionPath("resilient-member", chat.id);
      assert.ok(sessionHeaderId(sessionFile));

      // Simulate the crash/race artifact: append-only entries with no header.
      writeFileSync(
        sessionFile,
        `${JSON.stringify({
          type: "message",
          id: "orphan",
          parentId: "missing",
          timestamp: new Date().toISOString(),
          message: { role: "assistant", content: [{ type: "text", text: "orphaned entry" }] },
        })}\n`,
        "utf8",
      );
      assert.equal(sessionHeaderId(sessionFile), null);

      const second = await sendChatMessage("resilient-member", chat.id, "Second question", {
        skipHostShortcuts: true,
      });
      const secondReply = second.messages[second.messages.length - 1]?.content || "";
      assert.match(secondReply, /Reply \d+ to: Second question/);
      assert.ok(sessionHeaderId(sessionFile), "session file should be rewritten with a valid header");
      const raw = readFileSync(sessionFile, "utf8");
      assert.equal(raw.includes("orphaned entry"), false);
      assert.ok(raw.includes(firstReply.slice(0, 30)), "previous chat turn should be re-seeded");
      assert.ok(raw.includes("Second question"), "new turn should be persisted");
    });
  });

  it("serializes concurrent turns on the same chat so the Pi session is not corrupted", async () => {
    await withTeam(TEAM, async () => {
      configureDeepseek();
      await createMember({
        id: "serialized-member",
        name: "Serialized Member",
        description: "Tests per-chat turn serialization.",
        provider: "deepseek",
        model: "deepseek-flash",
      });
      const chat = createChat("serialized-member");
      replyDelayMs = 120;
      activeRequests = 0;
      maxActiveRequests = 0;
      try {
        const [a, b] = await Promise.all([
          sendChatMessage("serialized-member", chat.id, "Turn A", { skipHostShortcuts: true }),
          sendChatMessage("serialized-member", chat.id, "Turn B", { skipHostShortcuts: true }),
        ]);
        assert.equal(maxActiveRequests, 1, "concurrent turns must not overlap on the same chat");
        const roles = b.messages.map((message) => message.role);
        assert.deepEqual(roles, ["user", "assistant", "user", "assistant"]);
        assert.equal(b.messages[0]?.content, "Turn A");
        assert.equal(b.messages[2]?.content, "Turn B");
        assert.match(a.messages[1]?.content || "", /Reply \d+ to: Turn A/);
        assert.match(b.messages[3]?.content || "", /Reply \d+ to: Turn B/);
        const sessionFile = piSessionPath("serialized-member", chat.id);
        assert.ok(sessionHeaderId(sessionFile));
        const raw = readFileSync(sessionFile, "utf8");
        assert.ok(raw.includes("Turn A"));
        assert.ok(raw.includes("Turn B"));
      } finally {
        replyDelayMs = 0;
      }
    });
  });

  it("keeps the Pi transcript when a failed Cursor attempt falls back to Pi", async () => {
    registerHarnessAdapter(fakeFailingCursorAdapter);
    try {
      await withTeam(TEAM, async () => {
        updateTeam({
          settings: {
            enabled_providers: ["cursor", "deepseek"],
            default_provider: "cursor",
            provider_priority: ["cursor", "deepseek"],
            deepseek: { base_url: `${mockOrigin}/v1` },
            providers: {
              cursor: { harness_enabled: true },
              deepseek: { harness_enabled: true },
            },
          },
        });
        updateTeamSecrets({
          CURSOR_API_KEY: "sk-resilience-cursor",
          DEEPSEEK_API_KEY: "sk-resilience",
        });
        await createMember({
          id: "fallback-member",
          name: "Fallback Member",
          description: "Tests Cursor -> Pi fallback session preservation.",
          provider: "cursor",
          model: "auto",
        });
        const chat = createChat("fallback-member");
        // First turn runs on Pi via an explicit deepseek override to create a session.
        await sendChatMessage("fallback-member", chat.id, "Build the Pi transcript", {
          skipHostShortcuts: true,
          provider: "deepseek",
          model: "deepseek-flash",
        });
        const sessionFile = piSessionPath("fallback-member", chat.id);
        const originalHeaderId = sessionHeaderId(sessionFile);
        assert.ok(originalHeaderId);

        // Member's primary provider is Cursor, whose attempt fails and falls back to Pi.
        const second = await sendChatMessage("fallback-member", chat.id, "Continue after fallback", {
          skipHostShortcuts: true,
        });
        assert.match(second.messages[second.messages.length - 1]?.content || "", /Continue after fallback/);
        assert.equal(
          sessionHeaderId(sessionFile),
          originalHeaderId,
          "a failed Cursor attempt must not delete the existing Pi session file",
        );
        const raw = readFileSync(sessionFile, "utf8");
        assert.ok(raw.includes("Build the Pi transcript"));
        assert.ok(raw.includes("Continue after fallback"));
      });
    } finally {
      registerHarnessAdapter(cursorHarnessAdapter);
    }
  });
});

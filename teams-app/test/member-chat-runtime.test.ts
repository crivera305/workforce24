import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createChat, sendChatMessage } from "../bot/lib/member-chat.js";
import { createMember } from "../bot/lib/team.js";
import { updateTeam, updateTeamSecrets } from "../bot/lib/team-settings.js";
import { memberWorkspaceDir, withTeam } from "../bot/lib/paths.js";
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

describe("Member chat unified Pi runtime", () => {
  let server: Server;
  let mockOrigin = "";
  let savedRewriteLocalhost: string | undefined;
  let requests: Array<{ url?: string; auth?: string; model?: string; messages?: unknown }> = [];
  let replyText = "Member reply via Pi";
  const TEAM = createMaterializedTempTeam("member-chat-runtime");

  before(async () => {
    savedRewriteLocalhost = process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
    process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = "0";
    server = createServer((req, res: ServerResponse) => {
      void (async () => {
        const body = await readJsonBody(req);
        requests.push({
          url: req.url,
          auth: String(req.headers.authorization || ""),
          model: String(body.model || ""),
          messages: body.messages,
        });
        const chunk = {
          id: "chatcmpl-member-runtime",
          object: "chat.completion.chunk",
          created: 1700000000,
          model: String(body.model || "mock-model"),
          choices: [
            { index: 0, delta: { role: "assistant", content: replyText }, finish_reason: null },
          ],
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
      })();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address() as AddressInfo;
    mockOrigin = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (savedRewriteLocalhost === undefined) delete process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
    else process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = savedRewriteLocalhost;
    removeTempTeam(TEAM);
  });

  it("runs member chat on Pi and rejects member chat when Harness is disabled", async () => {
    requests = [];
    replyText = "Member reply via Pi";
    await withTeam(TEAM, async () => {
      updateTeam({
        settings: {
          enabled_providers: ["deepseek"],
          default_provider: "deepseek",
          provider_priority: ["deepseek"],
          deepseek: { base_url: `${mockOrigin}/v1` },
        },
      });
      updateTeamSecrets({ DEEPSEEK_API_KEY: "sk-member-chat" });
      await createMember({
        id: "runtime-member",
        name: "Runtime Member",
        description: "Tests the unified member chat runtime.",
        provider: "deepseek",
        model: "deepseek-flash",
      });
      const chat = createChat("runtime-member");
      const updated = await sendChatMessage("runtime-member", chat.id, "Hello from member chat.", {
        skipHostShortcuts: true,
      });
      const last = updated.messages[updated.messages.length - 1];
      assert.equal(last.role, "assistant");
      assert.equal(last.content, "Member reply via Pi");
      assert.equal(requests.length, 1);
      assert.equal(requests[0].url, "/v1/chat/completions");
      assert.equal(requests[0].auth, "Bearer sk-member-chat");
      assert.equal(requests[0].model, "deepseek-flash");

      updateTeam({
        settings: {
          providers: { deepseek: { harness_enabled: false } },
        },
      });
      await assert.rejects(
        () => sendChatMessage("runtime-member", chat.id, "Second message", { skipHostShortcuts: true }),
        /Harness is disabled for provider "deepseek"/,
      );
      assert.equal(requests.length, 1);
    });
  });

  it("persists uploaded chat images and includes attachment context in the model prompt", async () => {
    requests = [];
    replyText = "Attachment reply";
    const memberId = "attachment-runtime-member";
    const pngBytes = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from("runtime-attachment"),
    ]);
    await withTeam(TEAM, async () => {
      updateTeam({
        settings: {
          enabled_providers: ["deepseek"],
          default_provider: "deepseek",
          provider_priority: ["deepseek"],
          deepseek: { base_url: `${mockOrigin}/v1` },
          providers: { deepseek: { harness_enabled: true } },
        },
      });
      updateTeamSecrets({ DEEPSEEK_API_KEY: "sk-member-chat" });
      await createMember({
        id: memberId,
        name: "Attachment Runtime Member",
        description: "Tests attachments in member chat runtime.",
        provider: "deepseek",
        model: "deepseek-flash",
      });
      const workspace = memberWorkspaceDir(memberId);
      mkdirSync(join(workspace, "chat-uploads"), { recursive: true });
      writeFileSync(join(workspace, "chat-uploads/reference.png"), pngBytes);

      const chat = createChat(memberId);
      const updated = await sendChatMessage(
        memberId,
        chat.id,
        "Please improve this image",
        {
          skipHostShortcuts: true,
          attachments: [{ path: "chat-uploads/reference.png", name: "My Reference.png" }],
        },
      );
      const userMessage = updated.messages.find((message) => message.role === "user");
      assert.ok(userMessage);
      assert.equal(userMessage.attachments?.length, 1);
      assert.equal(userMessage.attachments?.[0]?.path, "chat-uploads/reference.png");
      assert.equal(userMessage.attachments?.[0]?.mime, "image/png");
      assert.equal(userMessage.attachments?.[0]?.size, pngBytes.length);
      assert.equal(updated.messages[updated.messages.length - 1]?.content, "Attachment reply");
      assert.equal(requests.length, 1);
      const promptPayload = JSON.stringify(requests[0]?.messages);
      assert.match(promptPayload, /\[Image attachments\]/);
      assert.match(promptPayload, /chat-uploads\/reference\.png/);
      assert.match(promptPayload, /openai_generate_image/);
      assert.match(promptPayload, /reference_images/);
    });
  });
});

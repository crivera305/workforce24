import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { piHarnessAdapter } from "../bot/lib/harness/pi-adapter.js";

function sseChunk(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function chatChunk(delta: Record<string, unknown>, finishReason: string | null) {
  return {
    id: "chatcmpl-mock",
    object: "chat.completion.chunk",
    created: 1700000000,
    model: "mock-model",
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };
}

function textFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((block) =>
        block && typeof block === "object" && typeof (block as { text?: unknown }).text === "string"
          ? (block as { text: string }).text
          : "",
      )
      .join("\n");
  }
  return "";
}

function extractToken(messages: Array<{ role?: string; content?: unknown }>): string {
  const userTexts = messages
    .filter((message) => message.role === "user")
    .map((message) => textFromContent(message.content));
  for (const text of userTexts.reverse()) {
    const match = text.match(/TOKEN-([a-z0-9-]+)/i);
    if (match) return match[1];
  }
  return "unknown";
}

describe("Pi harness concurrency", () => {
  let server: Server;
  let baseUrl = "";

  before(async () => {
    server = createServer((req, res) => {
      if (req.method !== "POST" || !req.url?.endsWith("/chat/completions")) {
        res.writeHead(404).end();
        return;
      }
      let raw = "";
      req.on("data", (chunk) => {
        raw += chunk;
      });
      req.on("end", () => {
        const body = JSON.parse(raw) as {
          messages?: Array<{ role?: string; content?: unknown }>;
        };
        const messages = body.messages || [];
        const token = extractToken(messages);
        const hasToolResult = messages.some((message) => message.role === "tool");
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        if (!hasToolResult) {
          res.write(
            sseChunk(
              chatChunk(
                {
                  role: "assistant",
                  tool_calls: [
                    {
                      index: 0,
                      id: `call_${token}`,
                      type: "function",
                      function: {
                        name: "app_tool",
                        arguments: JSON.stringify({ text: token }),
                      },
                    },
                  ],
                },
                null,
              ),
            ),
          );
          res.write(
            sseChunk({
              ...chatChunk({}, "tool_calls"),
              usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
            }),
          );
        } else {
          res.write(
            sseChunk(chatChunk({ role: "assistant", content: `Echo: TOKEN-${token}` }, null)),
          );
          res.write(
            sseChunk({
              ...chatChunk({}, "stop"),
              usage: { prompt_tokens: 16, completion_tokens: 5, total_tokens: 21 },
            }),
          );
        }
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("mock server did not bind");
    baseUrl = `http://127.0.0.1:${address.port}/v1`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  });

  it("runs multiple Pi sessions concurrently without cross-talk between workspaces", async () => {
    const concurrency = 4;
    const workspaces = Array.from({ length: concurrency }, (_, index) =>
      mkdtempSync(join(tmpdir(), `pi-concurrency-ws-${index}-`)),
    );
    const tokens = ["alpha", "bravo", "charlie", "delta"];
    try {
      const results = await Promise.all(
        tokens.map((token, index) =>
          piHarnessAdapter.run({
            provider: "local",
            model: "mock-model",
            memberId: `member-${index}`,
            memberName: `Tester ${index}`,
            systemPrompt: `You are test member ${index}.`,
            history: [],
            userMessage: `Please call the app tool with TOKEN-${token}`,
            workspaceDir: workspaces[index],
            connection: { baseUrl, apiKey: "test-key" },
            timeoutMs: 20_000,
            onEvent: () => undefined,
            tools: [
              {
                name: "app_tool",
                description: "Return the provided text back as output.",
                parameters: {
                  type: "object",
                  properties: { text: { type: "string" } },
                  required: ["text"],
                },
                execute: async (input) => {
                  // Also touch the run's own workspace to prove files stay isolated.
                  const target = join(workspaces[index], "notes", "tool.txt");
                  const { mkdirSync, writeFileSync } = await import("node:fs");
                  mkdirSync(join(workspaces[index], "notes"), { recursive: true });
                  writeFileSync(target, String(input.text));
                  return { ok: true, echoed: input.text, member: index };
                },
              },
            ],
          }),
        ),
      );

      for (let index = 0; index < concurrency; index += 1) {
        const token = tokens[index];
        const result = results[index];
        assert.equal(result.reply, `Echo: TOKEN-${token}`);
        assert.equal(result.toolCalls.length, 1);
        assert.equal(result.toolCalls[0].name, "app_tool");
        assert.equal(result.toolCalls[0].status, "completed");
        assert.ok(result.analytics.usage.total_tokens > 0);

        for (let other = 0; other < concurrency; other += 1) {
          const toolFile = join(workspaces[other], "notes", "tool.txt");
          if (other <= index) {
            assert.equal(existsSync(toolFile), true);
            const content = readFileSync(toolFile, "utf8");
            assert.equal(content, tokens[other]);
          }
        }
      }
      // Ensure no run's file leaked into another run's workspace.
      for (let index = 0; index < concurrency; index += 1) {
        assert.equal(
          readFileSync(join(workspaces[index], "notes", "tool.txt"), "utf8"),
          tokens[index],
        );
      }
    } finally {
      for (const workspace of workspaces) {
        rmSync(workspace, { recursive: true, force: true });
      }
    }
  });
});

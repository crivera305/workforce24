import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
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

describe("Pi harness adapter", () => {
  let server: Server;
  let baseUrl = "";
  let toolCallRounds = 0;
  let offeredToolNames: string[][] = [];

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
          tools?: Array<{ function?: { name?: string } }>;
        };
        offeredToolNames.push(
          (body.tools || [])
            .map((tool) => tool?.function?.name)
            .filter((name): name is string => typeof name === "string" && name.length > 0),
        );
        const hasToolResult = (body.messages || []).some((m) => m.role === "tool");
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        if (!hasToolResult) {
          toolCallRounds += 1;
          res.write(
            sseChunk(
              chatChunk(
                {
                  role: "assistant",
                  tool_calls: [
                    {
                      index: 0,
                      id: "call_1",
                      type: "function",
                      function: { name: "app_tool", arguments: JSON.stringify({ text: "hello" }) },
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
              usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
            }),
          );
        } else {
          res.write(sseChunk(chatChunk({ role: "assistant", content: "Echo: " }, null)));
          res.write(sseChunk(chatChunk({ content: "hello from app tool" }, null)));
          res.write(
            sseChunk({
              ...chatChunk({}, "stop"),
              usage: { prompt_tokens: 20, completion_tokens: 6, total_tokens: 26 },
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

  it("runs a tool-calling turn through Pi with custom app tools and analytics", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "pi-harness-ws-"));
    const events: unknown[] = [];
    try {
      const result = await piHarnessAdapter.run({
        provider: "local",
        model: "mock-model",
        memberId: "member-1",
        memberName: "Tester",
        systemPrompt: "You are a helpful test member.",
        history: [{ role: "user", content: "Earlier question" }],
        userMessage: "Please call the app tool",
        workspaceDir: workspace,
        connection: { baseUrl, apiKey: "test-key" },
        timeoutMs: 20_000,
        onEvent: (event) => events.push(event),
        tools: [
          {
            name: "app_tool",
            description: "Return the provided text back as output.",
            parameters: {
              type: "object",
              properties: { text: { type: "string" } },
              required: ["text"],
            },
            execute: async (input) => ({ ok: true, echoed: input.text }),
          },
        ],
      });

      assert.equal(toolCallRounds, 1);
      assert.equal(result.harness, "pi");
      assert.match(result.reply, /Echo: hello from app tool/);
      assert.equal(result.toolCalls.length, 1);
      assert.equal(result.toolCalls[0].name, "app_tool");
      assert.equal(result.toolCalls[0].status, "completed");
      assert.equal(result.toolCalls[0].ok, true);
      assert.equal(result.analytics.provider, "local");
      assert.equal(result.analytics.cost_usd, 0);
      assert.ok(result.analytics.usage.total_tokens > 0);
      const toolEvents = events.filter(
        (event): event is { type: string; tool_call: { status?: string } } =>
          Boolean(event && typeof event === "object" && (event as { type?: string }).type === "tool_call"),
      );
      assert.ok(toolEvents.some((event) => event.tool_call.status === "running"));
      assert.ok(toolEvents.some((event) => event.tool_call.status === "completed"));
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it("runs Pi with only custom tools when built-in workspace tools are disabled", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "pi-harness-custom-only-"));
    offeredToolNames = [];
    try {
      const result = await piHarnessAdapter.run({
        provider: "local",
        model: "mock-model",
        memberId: "member-2",
        memberName: "Builder",
        systemPrompt: "You are a host-side assistant.",
        history: [],
        userMessage: "Call the app tool",
        workspaceDir: workspace,
        includeWorkspaceTools: false,
        connection: { baseUrl, apiKey: "test-key" },
        timeoutMs: 20_000,
        tools: [
          {
            name: "app_tool",
            description: "Return the provided text back as output.",
            parameters: {
              type: "object",
              properties: { text: { type: "string" } },
              required: ["text"],
            },
            execute: async (input) => ({ ok: true, echoed: input.text }),
          },
        ],
      });

      assert.match(result.reply, /Echo: hello from app tool/);
      assert.ok(offeredToolNames.length >= 1);
      for (const names of offeredToolNames) {
        assert.deepEqual(names, ["app_tool"]);
      }
      for (const builtin of ["read", "write", "edit", "bash", "grep", "find", "ls"]) {
        assert.equal(
          offeredToolNames.some((names) => names.includes(builtin)),
          false,
          `built-in tool ${builtin} should not be offered`,
        );
      }
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});

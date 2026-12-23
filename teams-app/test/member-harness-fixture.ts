import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { catalogAppsRoot } from "../bot/lib/paths.js";

// Unique per process so parallel test files never install or remove the same
// fixture app directory at the same time. Keeps the "-fixture" suffix that
// catalog-scanning tests use to ignore transient test apps.
export const HARNESS_FIXTURE_APP_ID = `harness-${process.pid}-fixture`;
export const HARNESS_FIXTURE_SECRET = "fixture_secret_token_987654321";

const fixtureAppDir = join(catalogAppsRoot, HARNESS_FIXTURE_APP_ID);

const FIXTURE_APP_YAML = `id: ${HARNESS_FIXTURE_APP_ID}
name: Harness Fixture
version: 1.0.0
description: Test-only app used by member harness evals.
software:
  - Harness Fixture
tools:
  - fixture.echo
  - fixture.secret
  - fixture.write
procedures: []
`;

const FIXTURE_PLUGIN_SOURCE = `import type {
  CatalogAppPlugin,
  MemberAppTool,
  MemberToolBuildContext,
} from "../../../bot/lib/app-plugin.js";
import { getAppPerms, hasCapability } from "../../../bot/lib/app-plugin.js";
import { resolveSecret } from "../../../bot/lib/team-settings.js";

function buildFixtureTools(ctx: MemberToolBuildContext): MemberAppTool[] {
  const perms = getAppPerms(ctx.apps, "${HARNESS_FIXTURE_APP_ID}");
  if (!perms) return [];
  const tools: MemberAppTool[] = [];
  if (hasCapability(perms, "fixture.echo")) {
    tools.push({
      name: "fixture_echo",
      description: "Echo text back to verify app tool execution.",
      parameters: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
      },
      execute: async (input) => ({ ok: true, echoed: String(input.text ?? "") }),
    });
    tools.push({
      name: "fixture_secret",
      description: "Fail with a runtime secret in the error message to verify redaction.",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        const secret = resolveSecret("HARNESS_FIXTURE_TOKEN") ?? "missing";
        throw new Error(\`fixture upstream rejected credential \${secret}\`);
      },
    });
  }
  if (hasCapability(perms, "fixture.write")) {
    tools.push({
      name: "fixture_write",
      description: "Write fixture text to verify write permission gating.",
      parameters: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
      },
      execute: async (input) => ({ ok: true, wrote: String(input.text ?? "") }),
    });
  }
  return tools;
}

const plugin: CatalogAppPlugin = {
  id: "${HARNESS_FIXTURE_APP_ID}",
  chatOrder: 90,
  secretKeys: ["HARNESS_FIXTURE_TOKEN"],
  buildMemberTools: buildFixtureTools,
};

export default plugin;
`;

export function installHarnessFixtureApp(): void {
  mkdirSync(fixtureAppDir, { recursive: true });
  writeFileSync(join(fixtureAppDir, "app.yaml"), FIXTURE_APP_YAML, "utf8");
  writeFileSync(join(fixtureAppDir, "plugin.ts"), FIXTURE_PLUGIN_SOURCE, "utf8");
}

export function removeHarnessFixtureApp(): void {
  rmSync(fixtureAppDir, { recursive: true, force: true });
}

export type MockLlmMessage = {
  role?: string;
  content?: unknown;
  tool_calls?: unknown;
};

export type MockLlmRequest = {
  url: string;
  model: string;
  offeredTools: string[];
  messages: MockLlmMessage[];
  rawBody: string;
};

export type ScriptedLlmServer = {
  origin: string;
  requests: MockLlmRequest[];
  reset: () => void;
  close: () => Promise<void>;
};

function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
          return (part as { text: string }).text;
        }
        return "";
      })
      .join("");
  }
  return content === undefined || content === null ? "" : JSON.stringify(content);
}

function splitText(text: string): [string, string] {
  const pivot = Math.max(1, Math.floor(text.length / 2));
  return [text.slice(0, pivot), text.slice(pivot)];
}

function sseChunk(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function chatChunk(delta: Record<string, unknown>, finishReason: string | null) {
  return {
    id: "chatcmpl-harness-eval",
    object: "chat.completion.chunk",
    created: 1700000000,
    model: "mock-model",
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };
}

type ToolScenario = {
  tool: "fixture_echo" | "fixture_secret" | "fixture_write";
  args: Record<string, unknown>;
  finalText: (toolText: string) => string;
};

function scenarioFor(userText: string): ToolScenario | null {
  if (userText.includes("CALL_ECHO")) {
    return {
      tool: "fixture_echo",
      args: { text: "alpha" },
      finalText: () => "Echo complete.",
    };
  }
  if (userText.includes("CALL_SECRET")) {
    return {
      tool: "fixture_secret",
      args: {},
      finalText: (toolText) => `Handled: ${toolText}`,
    };
  }
  if (userText.includes("CALL_WRITE")) {
    return {
      tool: "fixture_write",
      args: { text: "beta" },
      finalText: () => "Write complete.",
    };
  }
  return null;
}

export async function startScriptedLlmServer(opts?: {
  host?: string;
  port?: number;
}): Promise<ScriptedLlmServer> {
  const requests: MockLlmRequest[] = [];
  const server: Server = createServer((req, res: ServerResponse) => {
    void (async () => {
      if (req.method !== "POST" || !req.url?.endsWith("/chat/completions")) {
        res.writeHead(404).end();
        return;
      }
      const rawBody = await (async () => {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        return Buffer.concat(chunks).toString("utf8");
      })();
      const body = rawBody.trim() ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
      const messages = Array.isArray(body.messages) ? (body.messages as MockLlmMessage[]) : [];
      const offeredTools = Array.isArray(body.tools)
        ? (body.tools as Array<{ function?: { name?: string } }>)
            .map((tool) => tool?.function?.name)
            .filter((name): name is string => typeof name === "string" && name.length > 0)
        : [];
      const model = String(body.model || "mock-model");
      requests.push({ url: req.url, model, offeredTools, messages, rawBody });

      let lastUserIndex = -1;
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        if (messages[i]?.role === "user") {
          lastUserIndex = i;
          break;
        }
      }
      const userText = lastUserIndex >= 0 ? messageText(messages[lastUserIndex]?.content) : "";
      const afterUser = lastUserIndex >= 0 ? messages.slice(lastUserIndex + 1) : [];
      const lastToolMessage = [...afterUser].reverse().find((message) => message.role === "tool");
      const toolText = lastToolMessage ? messageText(lastToolMessage.content) : "";
      const scenario = scenarioFor(userText);

      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });

      if (scenario && !lastToolMessage && offeredTools.includes(scenario.tool)) {
        res.write(
          sseChunk(
            chatChunk(
              {
                role: "assistant",
                tool_calls: [
                  {
                    index: 0,
                    id: `call_${scenario.tool}`,
                    type: "function",
                    function: {
                      name: scenario.tool,
                      arguments: JSON.stringify(scenario.args),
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
            usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
          }),
        );
      } else {
        let finalText: string;
        if (scenario && !lastToolMessage) {
          finalText = "Requested tool is unavailable.";
        } else if (scenario) {
          finalText = scenario.finalText(toolText);
        } else if (userText.includes("SECOND_TURN")) {
          finalText = "Second turn reply";
        } else {
          finalText = "Direct reply";
        }
        const [first, second] = splitText(finalText);
        res.write(sseChunk(chatChunk({ role: "assistant", content: first }, null)));
        res.write(sseChunk(chatChunk({ content: second }, null)));
        res.write(
          sseChunk({
            ...chatChunk({}, "stop"),
            usage: { prompt_tokens: 20, completion_tokens: 6, total_tokens: 26 },
          }),
        );
      }
      res.write("data: [DONE]\n\n");
      res.end();
    })().catch((err) => {
      if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" });
      if (!res.writableEnded) res.end(String(err));
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts?.port ?? 0, opts?.host ?? "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${address.port}`,
    requests,
    reset: () => {
      requests.length = 0;
    },
    close: async () => {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    },
  };
}

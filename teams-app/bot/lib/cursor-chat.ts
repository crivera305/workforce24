import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent, type SDKCustomTool, type SDKJsonValue } from "@cursor/sdk";
import { resolveApiKeySync } from "@grok/agent-sdk";
import { cursorModelSelection } from "./models.js";
import { resolveSecret } from "./team-settings.js";

export type CursorChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export type CursorChatArgs = {
  model: string;
  system: string;
  history: CursorChatMessage[];
  userMessage: string;
  /** Human-readable caller name used in errors, e.g. "Workflow assistant". */
  label?: string;
};

function requireCursorApiKey(label: string): string {
  const apiKey = resolveSecret("CURSOR_API_KEY") || resolveApiKeySync({})?.apiKey;
  if (!apiKey) {
    throw new Error(`Add CURSOR_API_KEY in Team Settings to use ${label.toLowerCase()}.`);
  }
  return apiKey;
}

function buildCursorPrompt(args: {
  system: string;
  history: CursorChatMessage[];
  userMessage: string;
}): string {
  const transcript = args.history
    .map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.content}`)
    .join("\n\n");
  return `${args.system}\n\n## Conversation so far\n${transcript || "(none)"}\n\n## User message\n${args.userMessage}`;
}

/** One-shot, tool-free Cursor Agent SDK completion. */
export async function runCursorChat(args: CursorChatArgs): Promise<{ reply: string }> {
  const label = args.label || "Cursor chat";
  const apiKey = requireCursorApiKey(label);
  const cwd = mkdtempSync(join(tmpdir(), "cursor-chat-"));
  const agent = await Agent.create({
    apiKey,
    model: cursorModelSelection(args.model),
    tools: [] as [],
    local: { cwd },
  });
  try {
    const prompt = buildCursorPrompt(args);
    const run = await agent.send(prompt, { local: { force: true } });
    const result = await run.wait();
    if (result.status !== "finished") {
      throw new Error(
        `${label} failed (${result.status}). ${result.error?.message ?? ""}`.trim(),
      );
    }
    return { reply: String(result.result || "") };
  } finally {
    agent.close();
    rmSync(cwd, { recursive: true, force: true });
  }
}

export type CursorToolCallTrace = {
  name: string;
  input: Record<string, unknown>;
  ok: boolean;
  output: unknown;
};

export type CursorToolSpec = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (
    input: Record<string, unknown>,
  ) => Promise<{ ok: boolean; output: unknown; modelContent?: string }>;
};

/**
 * One tool-using Cursor Agent SDK turn with custom host tools. Cursor stays the
 * native adapter for Cursor models; non-Cursor providers run the same tools
 * through Pi's agent loop.
 */
export async function runCursorToolChat(args: {
  model: string;
  system: string;
  history: CursorChatMessage[];
  userMessage: string;
  tools: CursorToolSpec[];
  label?: string;
}): Promise<{ reply: string; toolCalls: CursorToolCallTrace[] }> {
  const label = args.label || "Cursor chat";
  const apiKey = requireCursorApiKey(label);
  const cwd = mkdtempSync(join(tmpdir(), "cursor-tools-"));
  const traces: CursorToolCallTrace[] = [];

  const customTools: Record<string, SDKCustomTool> = {};
  for (const tool of args.tools) {
    customTools[tool.name] = {
      description: tool.description,
      inputSchema: tool.parameters as Record<string, SDKJsonValue>,
      execute: async (toolArgs) => {
        const input =
          toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs)
            ? (toolArgs as Record<string, unknown>)
            : {};
        try {
          const res = await tool.execute(input);
          traces.push({ name: tool.name, input, ok: res.ok, output: res.output });
          return {
            content: [
              {
                type: "text",
                text: res.modelContent ?? JSON.stringify(res.output ?? null),
              },
            ],
          };
        } catch (err) {
          const payload = {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          };
          traces.push({ name: tool.name, input, ok: false, output: payload });
          return {
            isError: true,
            content: [{ type: "text", text: JSON.stringify(payload) }],
          };
        }
      },
    };
  }

  const agent = await Agent.create({
    apiKey,
    model: cursorModelSelection(args.model),
    name: label,
    tools: [] as [],
    local: { cwd, ...(Object.keys(customTools).length ? { customTools } : {}) },
  });
  try {
    const prompt = buildCursorPrompt(args);
    const run = await agent.send(prompt, {
      local: { force: true, ...(Object.keys(customTools).length ? { customTools } : {}) },
    });
    const result = await run.wait();
    if (result.status !== "finished") {
      throw new Error(
        `${label} failed (${result.status}). ${result.error?.message ?? ""}`.trim(),
      );
    }
    return { reply: String(result.result || ""), toolCalls: traces };
  } finally {
    agent.close();
    rmSync(cwd, { recursive: true, force: true });
  }
}

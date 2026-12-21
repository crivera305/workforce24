import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "@cursor/sdk";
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

/** One-shot, tool-free Cursor Agent SDK completion. */
export async function runCursorChat(args: CursorChatArgs): Promise<{ reply: string }> {
  const label = args.label || "Cursor chat";
  const apiKey = resolveSecret("CURSOR_API_KEY") || resolveApiKeySync({})?.apiKey;
  if (!apiKey) {
    throw new Error(`Add CURSOR_API_KEY in Team Settings to use ${label.toLowerCase()}.`);
  }
  const cwd = mkdtempSync(join(tmpdir(), "cursor-chat-"));
  const agent = await Agent.create({
    apiKey,
    model: cursorModelSelection(args.model),
    tools: [] as [],
    local: { cwd },
  });
  try {
    const transcript = args.history
      .map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.content}`)
      .join("\n\n");
    const prompt = `${args.system}\n\n## Conversation so far\n${transcript || "(none)"}\n\n## User message\n${args.userMessage}`;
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

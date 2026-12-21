import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "@cursor/sdk";
import { resolveApiKeySync } from "@grok/agent-sdk";
import { pickLoadedModelId } from "./local-backends.js";
import { cursorModelSelection, defaultModelForProvider } from "./models.js";
import { readJsonSafe } from "./safe-json.js";
import { getProviderBaseUrl, requireSecret, resolveSecret } from "./team-settings.js";
import type { ModelProvider } from "./types.js";

export type ToolSchema = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type RunnerMessage = {
  role: "user" | "assistant";
  content: string;
};

export type ToolCallTrace = {
  name: string;
  input: Record<string, unknown>;
  ok: boolean;
  output: unknown;
};

export type ToolLoopResult = {
  reply: string;
  tool_calls: ToolCallTrace[];
  paused_by_tool: string | null;
};

export type ToolExecutor = (
  name: string,
  input: Record<string, unknown>,
) => Promise<{ ok: boolean; output: unknown; pauseTurn?: boolean; assistantMessage?: string }>;

function safeJsonParse(raw: string): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

async function runOpenAiCompatibleToolLoop(args: {
  baseUrl: string;
  apiKey?: string | null;
  model: string;
  system: string;
  messages: RunnerMessage[];
  tools: ToolSchema[];
  maxRounds: number;
  executeTool: ToolExecutor;
  providerLabel: string;
}): Promise<ToolLoopResult> {
  type Msg =
    | { role: "system" | "user"; content: string }
    | {
        role: "assistant";
        content: string | null;
        /** DeepSeek reasoner requires this echoed back on tool-calling turns. */
        reasoning_content?: string;
        tool_calls?: Array<{
          id: string;
          type: "function";
          function: { name: string; arguments: string };
        }>;
      }
    | { role: "tool"; tool_call_id: string; content: string };

  const messages: Msg[] = [
    { role: "system", content: args.system },
    ...args.messages.map((m) => ({ role: m.role, content: m.content })),
  ];

  const openAiTools = args.tools.map((t) => ({
    type: "function" as const,
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));

  const headers: Record<string, string> = { "content-type": "application/json" };
  if (args.apiKey) headers.authorization = `Bearer ${args.apiKey}`;

  const traces: ToolCallTrace[] = [];

  for (let round = 0; round < args.maxRounds; round += 1) {
    const isLastRound = round === args.maxRounds - 1;
    const body: Record<string, unknown> = {
      model: args.model,
      messages,
    };
    if (!/reasoner/i.test(args.model)) body.temperature = 0.2;
    if (!isLastRound && openAiTools.length > 0) {
      body.tools = openAiTools;
      body.tool_choice = "auto";
    }

    const res = await fetch(`${args.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    const data = await readJsonSafe<{
      error?: { message?: string } | string;
      choices?: Array<{
        message?: {
          content?: string | null;
          reasoning_content?: string | null;
          tool_calls?: Array<{
            id: string;
            type: "function";
            function: { name: string; arguments: string };
          }>;
        };
      }>;
    }>(res, `${args.providerLabel} chat completions`);

    if (!res.ok) {
      const errMsg = typeof data.error === "string" ? data.error : data.error?.message;
      throw new Error(errMsg || `${args.providerLabel} request failed (${res.status})`);
    }

    const msg = data.choices?.[0]?.message;
    const toolCalls = msg?.tool_calls;

    if (!isLastRound && Array.isArray(toolCalls) && toolCalls.length > 0) {
      messages.push({
        role: "assistant",
        content: msg?.content ?? null,
        ...(msg?.reasoning_content ? { reasoning_content: msg.reasoning_content } : {}),
        tool_calls: toolCalls,
      });

      let pausedBy: string | null = null;
      let pauseReply: string | null = null;

      for (const tc of toolCalls) {
        const name = tc.function?.name || "";
        const input = safeJsonParse(tc.function?.arguments || "");
        const executed = await args.executeTool(name, input);
        traces.push({ name, input, ok: executed.ok, output: executed.output });
        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: JSON.stringify(executed.output),
        });
        if (executed.pauseTurn && !pausedBy) {
          pausedBy = name;
          pauseReply = executed.assistantMessage || (msg?.content ? msg.content.trim() : null);
        }
      }

      if (pausedBy) {
        return {
          reply: pauseReply || (msg?.content?.trim() || "Please complete the prompt below to continue."),
          tool_calls: traces,
          paused_by_tool: pausedBy,
        };
      }
      continue;
    }

    const content = (msg?.content || "").trim();
    return {
      reply: content || "Done.",
      tool_calls: traces,
      paused_by_tool: null,
    };
  }

  return {
    reply: "I completed the steps above. Let me know what you'd like to adjust or test next.",
    tool_calls: traces,
    paused_by_tool: null,
  };
}

async function runAnthropicToolLoop(args: {
  baseUrl: string;
  apiKey: string;
  model: string;
  system: string;
  messages: RunnerMessage[];
  tools: ToolSchema[];
  maxRounds: number;
  executeTool: ToolExecutor;
}): Promise<ToolLoopResult> {
  type ContentBlock =
    | { type: "text"; text: string }
    | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
    | { type: "tool_result"; tool_use_id: string; content: string };

  type Msg = { role: "user" | "assistant"; content: string | ContentBlock[] };

  const messages: Msg[] = args.messages.map((m) => ({ role: m.role, content: m.content }));
  const anthropicTools = args.tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
  }));
  const traces: ToolCallTrace[] = [];

  for (let round = 0; round < args.maxRounds; round += 1) {
    const isLastRound = round === args.maxRounds - 1;
    const body: Record<string, unknown> = {
      model: args.model,
      max_tokens: 4096,
      system: args.system,
      messages,
      temperature: 0.2,
    };
    if (!isLastRound && anthropicTools.length > 0) {
      body.tools = anthropicTools;
    }

    const res = await fetch(`${args.baseUrl.replace(/\/$/, "")}/v1/messages`, {
      method: "POST",
      headers: {
        "x-api-key": args.apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });

    const data = await readJsonSafe<{
      error?: { message?: string };
      content?: ContentBlock[];
    }>(res, "Anthropic messages");
    if (!res.ok) {
      throw new Error(data.error?.message || `Anthropic request failed (${res.status})`);
    }

    const blocks = Array.isArray(data.content) ? data.content : [];
    const textParts = blocks
      .filter((b): b is { type: "text"; text: string } => b.type === "text" && Boolean(b.text))
      .map((b) => b.text)
      .join("\n")
      .trim();
    const toolUses = blocks.filter(
      (b): b is { type: "tool_use"; id: string; name: string; input: Record<string, unknown> } =>
        b.type === "tool_use",
    );

    if (!isLastRound && toolUses.length > 0) {
      messages.push({ role: "assistant", content: blocks });
      const results: ContentBlock[] = [];
      let pausedBy: string | null = null;
      let pauseReply: string | null = null;

      for (const tu of toolUses) {
        const input = tu.input && typeof tu.input === "object" ? tu.input : {};
        const executed = await args.executeTool(tu.name, input);
        traces.push({ name: tu.name, input, ok: executed.ok, output: executed.output });
        results.push({
          type: "tool_result",
          tool_use_id: tu.id,
          content: JSON.stringify(executed.output),
        });
        if (executed.pauseTurn && !pausedBy) {
          pausedBy = tu.name;
          pauseReply = executed.assistantMessage || textParts || null;
        }
      }

      messages.push({ role: "user", content: results });

      if (pausedBy) {
        return {
          reply: pauseReply || "Please complete the prompt below to continue.",
          tool_calls: traces,
          paused_by_tool: pausedBy,
        };
      }
      continue;
    }

    return {
      reply: textParts || "Done.",
      tool_calls: traces,
      paused_by_tool: null,
    };
  }

  return {
    reply: "I completed the steps above. Let me know what you'd like to adjust or test next.",
    tool_calls: traces,
    paused_by_tool: null,
  };
}

function parseJsonProtocolBlock(raw: string): {
  reply?: string;
  tool_calls?: Array<{ name: string; input?: Record<string, unknown> }>;
} | null {
  const fenced = raw.match(/```json\s*([\s\S]*?)```/i);
  const candidate = fenced
    ? fenced[1]
    : raw.includes("{") && raw.includes("}")
      ? raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)
      : "";
  if (!candidate.trim()) return null;
  try {
    const parsed = JSON.parse(candidate) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as {
      reply?: string;
      tool_calls?: Array<{ name: string; input?: Record<string, unknown> }>;
    };
  } catch {
    return null;
  }
}

async function runCursorJsonToolLoop(args: {
  model: string;
  system: string;
  messages: RunnerMessage[];
  tools: ToolSchema[];
  maxRounds: number;
  executeTool: ToolExecutor;
}): Promise<ToolLoopResult> {
  const apiKey = resolveSecret("CURSOR_API_KEY") || resolveApiKeySync({})?.apiKey;
  if (!apiKey) {
    throw new Error("Add CURSOR_API_KEY (or switch to OpenAI/Anthropic/DeepSeek/Local in Team Settings) to use the AI Builder.");
  }

  const toolSpecText = args.tools
    .map((t) => `- ${t.name}: ${t.description}\n  parameters: ${JSON.stringify(t.parameters)}`)
    .join("\n");

  const protocolInstruction = [
    "## Tool Calling Protocol",
    "You have access to the following tools:",
    toolSpecText,
    "",
    "Respond ONLY with a single ```json code block of shape:",
    '{"reply": "concise message to user", "tool_calls": [{"name": "tool_name", "input": {...}}]}',
    'If no tools are needed, set "tool_calls": [].',
  ].join("\n");

  const transcript: string[] = args.messages.map(
    (m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content}`,
  );
  const traces: ToolCallTrace[] = [];

  for (let round = 0; round < args.maxRounds; round += 1) {
    const cwd = mkdtempSync(join(tmpdir(), "teams-builder-"));
    const agent = await Agent.create({
      apiKey,
      model: cursorModelSelection(args.model),
      tools: [] as [],
      local: { cwd },
    });

    let raw = "";
    try {
      const prompt = [
        args.system,
        "",
        protocolInstruction,
        "",
        "## Conversation",
        transcript.join("\n\n"),
      ].join("\n");
      const run = await agent.send(prompt, { local: { force: true } });
      const result = await run.wait();
      if (result.status !== "finished") {
        throw new Error(`Cursor builder turn failed (${result.status}). ${result.error?.message ?? ""}`.trim());
      }
      raw = String(result.result || "");
    } finally {
      agent.close();
    }

    const parsed = parseJsonProtocolBlock(raw);
    const toolCalls = Array.isArray(parsed?.tool_calls) ? parsed!.tool_calls : [];

    if (toolCalls.length === 0 || round === args.maxRounds - 1) {
      return {
        reply: (parsed?.reply || raw).trim() || "Done.",
        tool_calls: traces,
        paused_by_tool: null,
      };
    }

    let pausedBy: string | null = null;
    let pauseReply: string | null = null;
    const roundResults: Array<{ name: string; ok: boolean; output: unknown }> = [];

    for (const tc of toolCalls) {
      if (!tc || typeof tc.name !== "string") continue;
      const input = tc.input && typeof tc.input === "object" ? tc.input : {};
      const executed = await args.executeTool(tc.name, input);
      traces.push({ name: tc.name, input, ok: executed.ok, output: executed.output });
      roundResults.push({ name: tc.name, ok: executed.ok, output: executed.output });
      if (executed.pauseTurn && !pausedBy) {
        pausedBy = tc.name;
        pauseReply = executed.assistantMessage || parsed?.reply || null;
      }
    }

    if (pausedBy) {
      return {
        reply: pauseReply || "Please complete the prompt below to continue.",
        tool_calls: traces,
        paused_by_tool: pausedBy,
      };
    }

    transcript.push(
      `Assistant tool_calls: ${JSON.stringify(toolCalls)}\nTool results: ${JSON.stringify(roundResults)}`,
    );
  }

  return {
    reply: "I completed the steps above.",
    tool_calls: traces,
    paused_by_tool: null,
  };
}

async function resolveLoadedLocalModel(
  baseUrl: string,
  apiKey: string | null,
  preferredModel: string,
): Promise<string> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const headers: Record<string, string> = {};
    if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/models`, {
      headers,
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    if (!res.ok) return preferredModel;
    const payload = await readJsonSafe<{
      data?: Array<{ id?: string }>;
    }>(res, "local model list");
    const ids = (payload.data || [])
      .map((m) => String(m?.id || "").trim())
      .filter((id) => id && !/embed/i.test(id));
    if (!ids.length) return preferredModel;
    return pickLoadedModelId(preferredModel, ids) || ids[0] || preferredModel;
  } catch {
    return preferredModel;
  }
}

export async function runToolLoop(args: {
  provider: ModelProvider;
  model?: string;
  system: string;
  messages: RunnerMessage[];
  tools: ToolSchema[];
  maxRounds?: number;
  executeTool: ToolExecutor;
}): Promise<ToolLoopResult> {
  const model = args.model?.trim() || defaultModelForProvider(args.provider);
  const maxRounds = args.maxRounds ?? 10;

  if (args.provider === "openai") {
    return runOpenAiCompatibleToolLoop({
      baseUrl: getProviderBaseUrl("openai"),
      apiKey: requireSecret("OPENAI_API_KEY"),
      model,
      system: args.system,
      messages: args.messages,
      tools: args.tools,
      maxRounds,
      executeTool: args.executeTool,
      providerLabel: "OpenAI",
    });
  }

  if (args.provider === "deepseek") {
    return runOpenAiCompatibleToolLoop({
      baseUrl: getProviderBaseUrl("deepseek"),
      apiKey: requireSecret("DEEPSEEK_API_KEY"),
      model,
      system: args.system,
      messages: args.messages,
      tools: args.tools,
      maxRounds,
      executeTool: args.executeTool,
      providerLabel: "DeepSeek",
    });
  }

  if (args.provider === "anthropic") {
    return runAnthropicToolLoop({
      baseUrl: getProviderBaseUrl("anthropic"),
      apiKey: requireSecret("ANTHROPIC_API_KEY"),
      model,
      system: args.system,
      messages: args.messages,
      tools: args.tools,
      maxRounds,
      executeTool: args.executeTool,
    });
  }

  if (args.provider === "local") {
    const baseUrl = getProviderBaseUrl("local");
    const apiKey = resolveSecret("LOCAL_API_KEY") || null;
    const resolvedModel = await resolveLoadedLocalModel(baseUrl, apiKey, model);
    return runOpenAiCompatibleToolLoop({
      baseUrl,
      apiKey,
      model: resolvedModel,
      system: args.system,
      messages: args.messages,
      tools: args.tools,
      maxRounds,
      executeTool: args.executeTool,
      providerLabel: "Local model",
    });
  }

  return runCursorJsonToolLoop({
    model,
    system: args.system,
    messages: args.messages,
    tools: args.tools,
    maxRounds,
    executeTool: args.executeTool,
  });
}

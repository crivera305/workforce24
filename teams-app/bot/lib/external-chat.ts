import { exec } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, normalize, resolve } from "node:path";
import { promisify } from "node:util";
import { normalizeTokenUsage, type TokenUsageCounts } from "./ai-analytics.js";
import { readJsonSafe } from "./safe-json.js";
import { getProviderBaseUrl, requireSecret, resolveSecret } from "./team-settings.js";

const execAsync = promisify(exec);

export type ExternalChatTool = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (input: Record<string, unknown>) => Promise<unknown>;
};

export type ExternalChatToolCall = {
  id?: string;
  name: string;
  ok: boolean;
  status?: "running" | "completed" | "error";
  input?: unknown;
  output?: unknown;
};

export type ExternalChatResult = {
  reply: string;
  usage: TokenUsageCounts;
  toolCalls?: ExternalChatToolCall[];
};

const MAX_TOOL_STRING_CHARS = 4_000;
const MAX_TOOL_JSON_CHARS = 8_000;

function truncateToolPayload(value: unknown): unknown {
  if (value === undefined || value === null) return value;
  if (typeof value === "string") {
    return value.length > MAX_TOOL_STRING_CHARS
      ? `${value.slice(0, MAX_TOOL_STRING_CHARS)}…`
      : value;
  }
  try {
    const serialized = JSON.stringify(value);
    if (serialized.length <= MAX_TOOL_JSON_CHARS) return value;
    return `${serialized.slice(0, MAX_TOOL_JSON_CHARS)}…`;
  } catch {
    return String(value).slice(0, MAX_TOOL_STRING_CHARS);
  }
}

function parseMaybeJson(raw: string): unknown {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return {};
  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed;
  }
}

type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  at?: string;
};

function toOpenAiMessages(
  system: string,
  history: ChatMessage[],
  userMessage: string,
): Array<{ role: "system" | "user" | "assistant"; content: string }> {
  const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
    { role: "system", content: system },
  ];
  for (const message of history) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    messages.push({ role: message.role, content: message.content });
  }
  messages.push({ role: "user", content: userMessage });
  return messages;
}

export type ExternalChatArgs = {
  model: string;
  system: string;
  history: ChatMessage[];
  userMessage: string;
  extraTools?: ExternalChatTool[];
  onToolCall?: (toolCall: ExternalChatToolCall) => void;
};

async function runOpenAiCompatibleChat(
  args: ExternalChatArgs & {
    providerLabel: string;
    baseUrl: string;
    apiKey: string;
  },
): Promise<ExternalChatResult> {
  const extraToolMap = new Map((args.extraTools || []).map((t) => [t.name, t]));
  const openAiTools = (args.extraTools || []).map((t) => ({
    type: "function" as const,
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));

  type OpenAiMessage =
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

  const messages: OpenAiMessage[] = toOpenAiMessages(args.system, args.history, args.userMessage);
  const recordedToolCalls: ExternalChatToolCall[] = [];
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let reasoningTokens = 0;
  let totalTokens = 0;
  const maxRounds = openAiTools.length > 0 ? 12 : 1;
  const baseUrl = args.baseUrl.replace(/\/$/, "");

  for (let round = 0; round < maxRounds; round += 1) {
    const allowTools = openAiTools.length > 0 && round < maxRounds - 1;
    const body: Record<string, unknown> = {
      model: args.model,
      messages,
      temperature: 0.3,
    };
    if (allowTools) {
      body.tools = openAiTools;
      body.tool_choice = "auto";
    }

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${args.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const data = await readJsonSafe<{
      error?: { message?: string };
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
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
        /** DeepSeek reports cache hits separately instead of prompt_tokens_details. */
        prompt_cache_hit_tokens?: number;
        prompt_cache_miss_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number };
        completion_tokens_details?: { reasoning_tokens?: number };
      };
    }>(res, `${args.providerLabel} chat completions`);
    if (!res.ok) {
      throw new Error(
        data.error?.message || `${args.providerLabel} request failed (${res.status})`,
      );
    }
    const cached =
      data.usage?.prompt_cache_hit_tokens ?? data.usage?.prompt_tokens_details?.cached_tokens ?? 0;
    const promptTokens = data.usage?.prompt_tokens ?? 0;
    const cacheMissTokens = data.usage?.prompt_cache_miss_tokens;
    const uncachedInput =
      typeof cacheMissTokens === "number" ? cacheMissTokens : Math.max(0, promptTokens - cached);
    const compTokens = data.usage?.completion_tokens ?? 0;
    inputTokens += Math.max(0, uncachedInput);
    outputTokens += compTokens;
    cacheReadTokens += cached;
    reasoningTokens += data.usage?.completion_tokens_details?.reasoning_tokens ?? 0;
    totalTokens += data.usage?.total_tokens ?? promptTokens + compTokens;

    const msg = data.choices?.[0]?.message;
    const toolCalls = msg?.tool_calls;
    if (allowTools && Array.isArray(toolCalls) && toolCalls.length > 0) {
      messages.push({
        role: "assistant",
        content: msg?.content ?? null,
        ...(msg?.reasoning_content ? { reasoning_content: msg.reasoning_content } : {}),
        tool_calls: toolCalls,
      });
      for (const tc of toolCalls) {
        const toolName = tc.function?.name || "tool";
        const parsedInput = parseMaybeJson(tc.function?.arguments || "");
        const inputObj =
          parsedInput && typeof parsedInput === "object" && !Array.isArray(parsedInput)
            ? (parsedInput as Record<string, unknown>)
            : {};
        args.onToolCall?.({
          id: tc.id,
          name: toolName,
          ok: true,
          status: "running",
          input: truncateToolPayload(inputObj),
        });
        const customTool = extraToolMap.get(toolName);
        let resultPayload: unknown;
        let ok = true;
        if (!customTool) {
          ok = false;
          resultPayload = { ok: false, error: `Unknown tool: ${toolName}` };
        } else {
          try {
            resultPayload = await customTool.execute(inputObj);
          } catch (err) {
            ok = false;
            resultPayload = { ok: false, error: err instanceof Error ? err.message : String(err) };
          }
        }
        const finishedCall: ExternalChatToolCall = {
          id: tc.id,
          name: toolName,
          ok,
          status: ok ? "completed" : "error",
          input: truncateToolPayload(inputObj),
          output: truncateToolPayload(resultPayload),
        };
        recordedToolCalls.push(finishedCall);
        args.onToolCall?.(finishedCall);
        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: JSON.stringify(resultPayload),
        });
      }
      continue;
    }

    const content = msg?.content?.trim();
    if (!content) throw new Error(`${args.providerLabel} returned an empty reply.`);
    const usage = normalizeTokenUsage({
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      cache_read_tokens: cacheReadTokens,
      cache_write_tokens: 0,
      reasoning_tokens: reasoningTokens,
      total_tokens: totalTokens,
    });
    return {
      reply: content,
      usage,
      ...(recordedToolCalls.length ? { toolCalls: recordedToolCalls } : {}),
    };
  }

  throw new Error(`${args.providerLabel} exceeded maximum tool-calling rounds.`);
}

export async function runOpenAiChat(args: ExternalChatArgs): Promise<ExternalChatResult> {
  return runOpenAiCompatibleChat({
    ...args,
    providerLabel: "OpenAI",
    baseUrl: getProviderBaseUrl("openai"),
    apiKey: requireSecret("OPENAI_API_KEY"),
  });
}

export async function runDeepSeekChat(args: ExternalChatArgs): Promise<ExternalChatResult> {
  return runOpenAiCompatibleChat({
    ...args,
    providerLabel: "DeepSeek",
    baseUrl: getProviderBaseUrl("deepseek"),
    apiKey: requireSecret("DEEPSEEK_API_KEY"),
  });
}

export type ExternalProviderCredentialCheck = {
  ok: boolean;
  base_url: string;
  models?: string[];
  error?: string;
};

/**
 * Validate DeepSeek credentials against the provider's /models endpoint
 * without saving anything. Falls back to the team's saved key when `apiKey`
 * is omitted or blank.
 */
export async function verifyDeepSeekCredentials(args: {
  apiKey?: string;
  baseUrl?: string;
}): Promise<ExternalProviderCredentialCheck> {
  const baseUrl = (args.baseUrl?.trim() || getProviderBaseUrl("deepseek")).replace(/\/$/, "");
  const apiKey = (args.apiKey?.trim() || resolveSecret("DEEPSEEK_API_KEY") || "").trim();
  if (!baseUrl) {
    return { ok: false, base_url: baseUrl, error: "DeepSeek base URL is required." };
  }
  if (!apiKey) {
    return { ok: false, base_url: baseUrl, error: "DeepSeek API key is required." };
  }
  try {
    const res = await fetch(`${baseUrl}/models`, {
      headers: { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(6000),
    });
    const data = await readJsonSafe<{
      data?: Array<{ id?: string }>;
      error?: { message?: string } | string;
      message?: string;
    }>(res, "DeepSeek credentials check");
    if (!res.ok) {
      const msg =
        typeof data.error === "string" ? data.error : data.error?.message || data.message;
      return {
        ok: false,
        base_url: baseUrl,
        error: msg || `DeepSeek responded with HTTP ${res.status} at ${baseUrl}/models`,
      };
    }
    const models = (Array.isArray(data.data) ? data.data : [])
      .map((model) => String(model?.id || "").trim())
      .filter(Boolean);
    return { ok: true, base_url: baseUrl, models };
  } catch (err) {
    return {
      ok: false,
      base_url: baseUrl,
      error: `Could not reach DeepSeek at ${baseUrl}/models (${err instanceof Error ? err.message : String(err)})`,
    };
  }
}

const WORKSPACE_TOOLS = [
  {
    type: "function",
    function: {
      name: "list_files",
      description: "List files and directories inside your workspace directory.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "Optional relative subdirectory inside workspace (default '.').",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read a UTF-8 text file inside your workspace directory.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative path inside your workspace." },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "Create or overwrite a UTF-8 file inside your workspace directory.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative path inside your workspace." },
          content: { type: "string", description: "Full UTF-8 file contents to write." },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_command",
      description:
        "Run a shell command inside your workspace directory (e.g. python3 scripts to create/modify PDFs, inspect files, run tools). 30s timeout.",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "Shell command to execute in the workspace." },
        },
        required: ["command"],
      },
    },
  },
] as const;

function resolveWorkspacePath(workspaceDir: string, relPath: string): string {
  const root = resolve(workspaceDir);
  const safeRel = normalize(relPath || ".")
    .replace(/^(\.\.[\/\\])+/, "")
    .replace(/^\/+/, "");
  const full = resolve(root, safeRel || ".");
  if (full !== root && !full.startsWith(`${root}/`)) {
    throw new Error("Path must stay inside the member workspace.");
  }
  return full;
}

async function executeWorkspaceTool(
  workspaceDir: string,
  name: string,
  rawArgs: string,
): Promise<string> {
  let args: Record<string, unknown> = {};
  try {
    args = rawArgs ? (JSON.parse(rawArgs) as Record<string, unknown>) : {};
  } catch {
    return JSON.stringify({ error: "Invalid JSON arguments." });
  }

  try {
    if (name === "list_files") {
      const target = resolveWorkspacePath(workspaceDir, String(args.path || "."));
      if (!existsSync(target)) return JSON.stringify({ error: "Directory not found." });
      const entries = readdirSync(target, { withFileTypes: true }).map((d) => ({
        name: d.name,
        type: d.isDirectory() ? "dir" : "file",
        size: d.isFile() ? statSync(resolve(target, d.name)).size : undefined,
      }));
      return JSON.stringify({ entries });
    }
    if (name === "read_file") {
      const target = resolveWorkspacePath(workspaceDir, String(args.path || ""));
      if (!existsSync(target) || !statSync(target).isFile()) {
        return JSON.stringify({ error: "File not found." });
      }
      const st = statSync(target);
      if (st.size > 100_000) {
        return JSON.stringify({ error: `File too large (${st.size} bytes; max 100KB).` });
      }
      return JSON.stringify({ path: String(args.path), size: st.size, content: readFileSync(target, "utf8") });
    }
    if (name === "write_file") {
      const rel = String(args.path || "").trim();
      if (!rel) return JSON.stringify({ error: "path is required." });
      const target = resolveWorkspacePath(workspaceDir, rel);
      mkdirSync(dirname(target), { recursive: true });
      const content = String(args.content ?? "");
      writeFileSync(target, content, "utf8");
      return JSON.stringify({ ok: true, path: rel, bytes: Buffer.byteLength(content, "utf8") });
    }
    if (name === "run_command") {
      const command = String(args.command || "").trim();
      if (!command) return JSON.stringify({ error: "command is required." });
      const { stdout, stderr } = await execAsync(command, {
        cwd: workspaceDir,
        timeout: 30_000,
        maxBuffer: 1024 * 1024,
      });
      return JSON.stringify({
        ok: true,
        stdout: stdout.slice(0, 12_000),
        stderr: stderr.slice(0, 4_000),
      });
    }
    return JSON.stringify({ error: `Unknown tool: ${name}` });
  } catch (err) {
    const e = err as { message?: string; stdout?: string; stderr?: string };
    return JSON.stringify({
      ok: false,
      error: e.message || String(err),
      stdout: e.stdout ? String(e.stdout).slice(0, 4_000) : undefined,
      stderr: e.stderr ? String(e.stderr).slice(0, 4_000) : undefined,
    });
  }
}

export async function runLocalChat(args: {
  model: string;
  system: string;
  history: ChatMessage[];
  userMessage: string;
  workspaceDir?: string;
  /** When omitted, uses team primary local base URL (LM Studio / Ollama). */
  baseUrl?: string;
  extraTools?: ExternalChatTool[];
  onToolCall?: (toolCall: ExternalChatToolCall) => void;
}): Promise<ExternalChatResult> {
  const apiKey = resolveSecret("LOCAL_API_KEY");
  const baseUrl = (args.baseUrl || getProviderBaseUrl("local")).replace(/\/$/, "");
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (apiKey) {
    headers.authorization = `Bearer ${apiKey}`;
  }

  const extraToolMap = new Map((args.extraTools || []).map((t) => [t.name, t]));
  const combinedTools = [
    ...(args.workspaceDir ? WORKSPACE_TOOLS : []),
    ...(args.extraTools || []).map((t) => ({
      type: "function" as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    })),
  ];

  type LocalMessage =
    | { role: "system" | "user"; content: string }
    | {
        role: "assistant";
        content: string | null;
        tool_calls?: Array<{
          id: string;
          type: "function";
          function: { name: string; arguments: string };
        }>;
      }
    | { role: "tool"; tool_call_id: string; content: string };

  const messages: LocalMessage[] = toOpenAiMessages(args.system, args.history, args.userMessage);
  const recordedToolCalls: ExternalChatToolCall[] = [];
  let useTools = combinedTools.length > 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let reasoningTokens = 0;
  let totalTokens = 0;
  let toolRounds = 0;
  /** Workspace exploration (repro / inspect) often needs more than a handful of tool hops. */
  const maxRounds = 24;

  for (let round = 0; round < maxRounds; round += 1) {
    const isLastRound = round === maxRounds - 1;
    // On the final round, stop offering tools so the model must write an answer
    // instead of looping until we throw.
    const allowTools = useTools && !isLastRound;
    if (isLastRound && useTools && toolRounds > 0) {
      messages.push({
        role: "user",
        content:
          "You have used the available tool rounds. Stop calling tools and give your final answer now based on what you already observed.",
      });
    }

    const body: Record<string, unknown> = {
      model: args.model,
      messages,
    };
    // DeepSeek reasoner ignores/rejects sampling parameters.
    if (!/reasoner/i.test(args.model)) body.temperature = 0.3;
    if (allowTools) {
      body.tools = combinedTools;
      body.tool_choice = "auto";
    }

    let res: Response;
    try {
      res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Could not reach local model server at ${baseUrl}/chat/completions (${detail}). If this is a Splash model, start Splash with: splash serve --model ${args.model}`,
      );
    }
    const data = await readJsonSafe<{
      error?: { message?: string } | string;
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{
            id: string;
            type: "function";
            function: { name: string; arguments: string };
          }>;
        };
      }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number };
        completion_tokens_details?: { reasoning_tokens?: number };
      };
    }>(res, "local model server");

    if (!res.ok) {
      const errMsg = typeof data.error === "string" ? data.error : data.error?.message;
      // Fallback gracefully if the local model server does not support tool calling.
      if (useTools && round === 0 && res.status === 400) {
        useTools = false;
        continue;
      }
      throw new Error(errMsg || `Local model request failed (${res.status}) at ${baseUrl}`);
    }

    const cached = data.usage?.prompt_tokens_details?.cached_tokens ?? 0;
    const promptTokens = data.usage?.prompt_tokens ?? 0;
    const compTokens = data.usage?.completion_tokens ?? 0;
    inputTokens += Math.max(0, promptTokens - cached);
    outputTokens += compTokens;
    cacheReadTokens += cached;
    reasoningTokens += data.usage?.completion_tokens_details?.reasoning_tokens ?? 0;
    totalTokens += data.usage?.total_tokens ?? promptTokens + compTokens;

    const msg = data.choices?.[0]?.message;
    const toolCalls = msg?.tool_calls;
    if (allowTools && Array.isArray(toolCalls) && toolCalls.length > 0) {
      toolRounds += 1;
      messages.push({
        role: "assistant",
        content: msg?.content ?? null,
        tool_calls: toolCalls,
      });
      for (const tc of toolCalls) {
        const toolName = tc.function?.name || "tool";
        const parsedRawInput = parseMaybeJson(tc.function?.arguments || "");
        const parsedInput = truncateToolPayload(parsedRawInput);
        args.onToolCall?.({
          id: tc.id,
          name: toolName,
          ok: true,
          status: "running",
          input: parsedInput,
        });
        const customTool = extraToolMap.get(toolName);
        let result: string;
        if (customTool) {
          const inputObj =
            parsedRawInput && typeof parsedRawInput === "object" && !Array.isArray(parsedRawInput)
              ? (parsedRawInput as Record<string, unknown>)
              : {};
          try {
            const out = await customTool.execute(inputObj);
            result = JSON.stringify(out);
          } catch (err) {
            result = JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        } else if (args.workspaceDir) {
          result = await executeWorkspaceTool(
            args.workspaceDir,
            toolName,
            tc.function?.arguments || "",
          );
        } else {
          result = JSON.stringify({ ok: false, error: `Unknown tool: ${toolName}` });
        }
        const parsedOutput = parseMaybeJson(result);
        const ok = !(
          parsedOutput &&
          typeof parsedOutput === "object" &&
          !Array.isArray(parsedOutput) &&
          ((parsedOutput as { ok?: unknown }).ok === false ||
            Boolean((parsedOutput as { error?: unknown }).error))
        );
        const finishedCall: ExternalChatToolCall = {
          id: tc.id,
          name: toolName,
          ok,
          status: ok ? "completed" : "error",
          input: parsedInput,
          output: truncateToolPayload(parsedOutput),
        };
        recordedToolCalls.push(finishedCall);
        args.onToolCall?.(finishedCall);
        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: result,
        });
      }
      continue;
    }

    const content = msg?.content?.trim();
    if (!content) throw new Error("Local model returned an empty reply.");
    const usage = normalizeTokenUsage({
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      cache_read_tokens: cacheReadTokens,
      cache_write_tokens: 0,
      reasoning_tokens: reasoningTokens,
      total_tokens: totalTokens,
    });
    return {
      reply: content,
      usage,
      ...(recordedToolCalls.length ? { toolCalls: recordedToolCalls } : {}),
    };
  }

  throw new Error(
    `Local model exceeded maximum tool-calling rounds (${toolRounds} tool rounds / ${maxRounds} max). Try a shorter task or a model that finishes after exploring.`,
  );
}

export async function runAnthropicChat(args: {
  model: string;
  system: string;
  history: ChatMessage[];
  userMessage: string;
  extraTools?: ExternalChatTool[];
  onToolCall?: (toolCall: ExternalChatToolCall) => void;
}): Promise<ExternalChatResult> {
  const apiKey = requireSecret("ANTHROPIC_API_KEY");
  const baseUrl = getProviderBaseUrl("anthropic");
  const extraToolMap = new Map((args.extraTools || []).map((t) => [t.name, t]));
  const anthropicTools = (args.extraTools || []).map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
  }));

  type AnthropicBlock =
    | { type: "text"; text: string }
    | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
    | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };

  const messages: Array<{ role: "user" | "assistant"; content: string | AnthropicBlock[] }> = [
    ...args.history
      .filter((m) => m.role === "user" || m.role === "assistant")
      .map((m) => ({ role: m.role, content: m.content })),
    { role: "user" as const, content: args.userMessage },
  ];

  const recordedToolCalls: ExternalChatToolCall[] = [];
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  const maxRounds = anthropicTools.length > 0 ? 12 : 1;

  for (let round = 0; round < maxRounds; round += 1) {
    const allowTools = anthropicTools.length > 0 && round < maxRounds - 1;
    const body: Record<string, unknown> = {
      model: args.model,
      max_tokens: 2048,
      system: args.system,
      messages,
      temperature: 0.3,
    };
    if (allowTools) {
      body.tools = anthropicTools;
    }

    const res = await fetch(`${baseUrl}/v1/messages`, {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const data = await readJsonSafe<{
      error?: { message?: string };
      content?: AnthropicBlock[];
      usage?: {
        input_tokens?: number;
        output_tokens?: number;
        cache_read_input_tokens?: number;
        cache_creation_input_tokens?: number;
      };
    }>(res, "Anthropic messages");
    if (!res.ok) {
      throw new Error(data.error?.message || `Anthropic request failed (${res.status})`);
    }

    inputTokens += data.usage?.input_tokens ?? 0;
    outputTokens += data.usage?.output_tokens ?? 0;
    cacheReadTokens += data.usage?.cache_read_input_tokens ?? 0;
    cacheWriteTokens += data.usage?.cache_creation_input_tokens ?? 0;

    const blocks = data.content || [];
    const toolUses = blocks.filter(
      (b): b is Extract<AnthropicBlock, { type: "tool_use" }> => b.type === "tool_use",
    );

    if (allowTools && toolUses.length > 0) {
      messages.push({ role: "assistant", content: blocks });
      const results: AnthropicBlock[] = [];
      for (const tu of toolUses) {
        const inputObj = tu.input && typeof tu.input === "object" ? tu.input : {};
        args.onToolCall?.({
          id: tu.id,
          name: tu.name,
          ok: true,
          status: "running",
          input: truncateToolPayload(inputObj),
        });
        const customTool = extraToolMap.get(tu.name);
        let resultPayload: unknown;
        let ok = true;
        if (!customTool) {
          ok = false;
          resultPayload = { ok: false, error: `Unknown tool: ${tu.name}` };
        } else {
          try {
            resultPayload = await customTool.execute(inputObj);
          } catch (err) {
            ok = false;
            resultPayload = { ok: false, error: err instanceof Error ? err.message : String(err) };
          }
        }
        const finishedCall: ExternalChatToolCall = {
          id: tu.id,
          name: tu.name,
          ok,
          status: ok ? "completed" : "error",
          input: truncateToolPayload(inputObj),
          output: truncateToolPayload(resultPayload),
        };
        recordedToolCalls.push(finishedCall);
        args.onToolCall?.(finishedCall);
        results.push({
          type: "tool_result",
          tool_use_id: tu.id,
          content: JSON.stringify(resultPayload),
          ...(ok ? {} : { is_error: true }),
        });
      }
      messages.push({ role: "user", content: results });
      continue;
    }

    const text = blocks
      .filter((part): part is Extract<AnthropicBlock, { type: "text" }> => part.type === "text" && Boolean(part.text))
      .map((part) => part.text)
      .join("\n")
      .trim();
    if (!text) throw new Error("Anthropic returned an empty reply.");
    const usage = normalizeTokenUsage({
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      cache_read_tokens: cacheReadTokens,
      cache_write_tokens: cacheWriteTokens,
      reasoning_tokens: 0,
    });
    return {
      reply: text,
      usage,
      ...(recordedToolCalls.length ? { toolCalls: recordedToolCalls } : {}),
    };
  }

  throw new Error("Anthropic exceeded maximum tool-calling rounds.");
}

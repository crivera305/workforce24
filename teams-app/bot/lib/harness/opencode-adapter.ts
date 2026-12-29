import { execFile, spawn, type ChildProcessByStdio } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import type { Readable } from "node:stream";
import { buildAiAnalytics } from "../ai-analytics.js";
import type { MemberAppTool } from "../app-plugin.js";
import { projectRoot, teamPaths } from "../paths.js";
import { resolveSecret } from "../team-settings.js";
import { truncateToolValue } from "./tool-output.js";
import type {
  HarnessAdapter,
  HarnessEvent,
  HarnessHistoryMessage,
  HarnessImage,
  HarnessRunArgs,
  HarnessRunResult,
  HarnessToolCall,
} from "./types.js";

const DEFAULT_CHAT_RUN_TIMEOUT_MS = 180_000;
const DEFAULT_OPENCODE_MODEL = "opencode/big-pickle";
const HISTORY_TURNS_LIMIT = 8;
const TOOL_VALUE_MAX_CHARS = 4_000;
const AGENT_PREFIX = "opencode:";

function defaultRunTimeoutMs(): number {
  return Number(process.env.AGENT_CHAT_RUN_TIMEOUT_MS) || DEFAULT_CHAT_RUN_TIMEOUT_MS;
}

function chatTimeoutError(timeoutMs: number): Error {
  return new Error(
    `Member chat timed out after ${Math.round(timeoutMs / 1000)}s. Send the message again.`,
  );
}

/** Pull a human-readable message out of an OpenCode CLI `error` event payload. */
export function extractOpenCodeErrorText(error: unknown): string {
  if (error == null) return "";
  if (typeof error === "string") return error.trim();
  if (typeof error === "number" || typeof error === "boolean") return String(error);
  if (typeof error !== "object") return "";
  const record = error as Record<string, unknown>;
  const data =
    record.data && typeof record.data === "object" && !Array.isArray(record.data)
      ? (record.data as Record<string, unknown>)
      : null;
  const candidates: unknown[] = [
    record.message,
    data?.message,
    record.error,
    data?.error,
    typeof record.data === "string" ? record.data : undefined,
    record.name,
  ];
  for (const candidate of candidates) {
    if (candidate === error) continue;
    const text = extractOpenCodeErrorText(candidate);
    if (text) return text;
  }
  try {
    const serialized = JSON.stringify(error);
    return serialized && serialized !== "{}" && serialized !== "[]" ? serialized : "";
  } catch {
    return "";
  }
}

function extractOpenCodeErrorRef(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  const record = error as Record<string, unknown>;
  const data =
    record.data && typeof record.data === "object" && !Array.isArray(record.data)
      ? (record.data as Record<string, unknown>)
      : null;
  for (const candidate of [record.ref, data?.ref]) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return "";
}

/** Normalize a model id for `opencode run --model` (bare ids default to the OpenCode gateway). */
export function normalizeOpenCodeModel(model: string | null | undefined): string {
  const raw = String(model || "").trim() || DEFAULT_OPENCODE_MODEL;
  return raw.includes("/") ? raw : `opencode/${raw}`;
}

/** Extract a resumable OpenCode session id from a stored agent id (`opencode:ses_...`). */
export function extractOpenCodeSessionId(agentId: string | null | undefined): string | null {
  if (!agentId || !agentId.startsWith(AGENT_PREFIX)) return null;
  const value = agentId.slice(AGENT_PREFIX.length);
  return /^ses_[A-Za-z0-9_-]+$/.test(value) ? value : null;
}

/** Prompt for a brand-new session: recent chat history plus the current message. */
export function buildOpenCodeFreshPrompt(args: {
  history: HarnessHistoryMessage[];
  userMessage: string;
  memberName: string;
}): string {
  const priorHistory = (args.history || [])
    .filter(
      (message) =>
        (message.role === "user" || message.role === "assistant") &&
        String(message.content || "").trim(),
    )
    .slice(-HISTORY_TURNS_LIMIT);
  const historyBlock = priorHistory.length
    ? `## Recent conversation\n${priorHistory
        .map(
          (message) =>
            `${message.role === "user" ? "User" : args.memberName}: ${message.content}`,
        )
        .join("\n\n")}\n\n`
    : "";
  return `${historyBlock}## User message\n${args.userMessage}`;
}

/** V1 OpenCode config injected via `OPENCODE_CONFIG_CONTENT`. */
export function buildOpenCodeConfig(args: {
  model: string;
  systemPrompt: string;
}): Record<string, unknown> {
  return {
    model: normalizeOpenCodeModel(args.model),
    share: "disabled",
    autoupdate: false,
    snapshot: false,
    agent: {
      build: {
        prompt: args.systemPrompt,
      },
    },
    permission: {
      external_directory: "deny",
      webfetch: "deny",
    },
  };
}

/** Resolve the OpenCode CLI executable: explicit override, bundled bin, then PATH. */
export function resolveOpenCodeBinary(options?: {
  binPath?: string;
  env?: NodeJS.ProcessEnv;
}): string | null {
  const explicit = options?.binPath?.trim();
  if (explicit) return explicit;
  const env = options?.env ?? process.env;
  const fromEnv = env.OPENCODE_BIN?.trim();
  if (fromEnv) return fromEnv;

  const binName = process.platform === "win32" ? "opencode.cmd" : "opencode";
  const bundled = join(projectRoot, "node_modules", ".bin", binName);
  if (existsSync(bundled)) return bundled;

  for (const dir of String(env.PATH || "").split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, binName);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function zodExpressionForSchema(schema: unknown): string {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    return "tool.schema.any()";
  }
  const node = schema as Record<string, unknown>;
  let expression = "tool.schema.any()";
  if (Array.isArray(node.enum) && node.enum.length) {
    const values = node.enum.map((value) => JSON.stringify(String(value))).join(", ");
    expression = `tool.schema.enum([${values}])`;
  } else if (typeof node.type === "string") {
    switch (node.type) {
      case "string":
        expression = "tool.schema.string()";
        break;
      case "number":
        expression = "tool.schema.number()";
        break;
      case "integer":
        expression = "tool.schema.number().int()";
        break;
      case "boolean":
        expression = "tool.schema.boolean()";
        break;
      case "array":
        expression = `tool.schema.array(${zodExpressionForSchema(node.items)})`;
        break;
      case "object": {
        const properties =
          node.properties && typeof node.properties === "object" && !Array.isArray(node.properties)
            ? (node.properties as Record<string, unknown>)
            : {};
        const required = new Set(
          Array.isArray(node.required) ? node.required.map((key) => String(key)) : [],
        );
        const entries = Object.entries(properties).map(([key, property]) => {
          let valueExpr = zodExpressionForSchema(property);
          if (!required.has(key)) valueExpr += ".optional()";
          return `${JSON.stringify(key)}: ${valueExpr}`;
        });
        expression = `tool.schema.object({ ${entries.join(", ")} })`;
        break;
      }
      case "null":
        expression = "tool.schema.null()";
        break;
      default:
        expression = "tool.schema.any()";
    }
  }
  const description =
    typeof node.description === "string" && node.description.trim()
      ? node.description.trim()
      : "";
  if (description) expression += `.describe(${JSON.stringify(description)})`;
  return expression;
}

/** Generate an OpenCode custom tool module that forwards calls to the host bridge. */
export function buildOpenCodeToolSource(
  tool: MemberAppTool,
  bridgeUrl: string,
  bridgeToken: string,
): string {
  const parameters =
    tool.parameters && typeof tool.parameters === "object" && !Array.isArray(tool.parameters)
      ? (tool.parameters as Record<string, unknown>)
      : { type: "object", properties: {} };
  const properties =
    parameters.properties &&
    typeof parameters.properties === "object" &&
    !Array.isArray(parameters.properties)
      ? (parameters.properties as Record<string, unknown>)
      : {};
  const required = new Set(
    Array.isArray(parameters.required) ? parameters.required.map((key) => String(key)) : [],
  );
  const argEntries = Object.entries(properties).map(([key, property]) => {
    let expression = zodExpressionForSchema(property);
    if (!required.has(key)) expression += ".optional()";
    return `    ${JSON.stringify(key)}: ${expression},`;
  });
  const endpoint = `${bridgeUrl}/tool/${encodeURIComponent(tool.name)}`;
  return `import { tool } from "@opencode-ai/plugin"

export default tool({
  description: ${JSON.stringify(tool.description || tool.name)},
  args: {
${argEntries.join("\n")}
  },
  async execute(args) {
    const res = await fetch(${JSON.stringify(endpoint)}, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + ${JSON.stringify(bridgeToken)},
      },
      body: JSON.stringify({ arguments: args ?? {} }),
    })
    const payload = await res.json().catch(() => null)
    if (!res.ok || !payload || payload.ok === false) {
      throw new Error((payload && payload.error) || "OpenCode bridge tool failed (HTTP " + res.status + ")")
    }
    const result = payload.result
    if (typeof result === "string") return result || "{}"
    return JSON.stringify(result === undefined ? null : result)
  },
})
`;
}

export type OpenCodeToolBridge = {
  url: string;
  token: string;
  close: () => Promise<void>;
};

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    req.on("error", rejectBody);
  });
}

function sendBridgeJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** Ephemeral localhost HTTP bridge that executes host `MemberAppTool`s for OpenCode. */
export async function startOpenCodeToolBridge(
  tools: MemberAppTool[],
): Promise<OpenCodeToolBridge> {
  const toolMap = new Map(tools.filter((tool) => tool?.name).map((tool) => [tool.name, tool]));
  const token = randomBytes(24).toString("hex");
  const server: Server = createServer((req, res) => {
    void (async () => {
      if (req.method !== "POST") {
        sendBridgeJson(res, 405, { ok: false, error: "Method not allowed." });
        return;
      }
      if (req.headers.authorization !== `Bearer ${token}`) {
        sendBridgeJson(res, 401, { ok: false, error: "Unauthorized." });
        return;
      }
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const match = /^\/tool\/(.+)$/.exec(url.pathname);
      if (!match) {
        sendBridgeJson(res, 404, { ok: false, error: "Not found." });
        return;
      }
      let toolName = "";
      try {
        toolName = decodeURIComponent(match[1]);
      } catch {
        sendBridgeJson(res, 400, { ok: false, error: "Invalid tool name." });
        return;
      }
      const tool = toolMap.get(toolName);
      if (!tool) {
        sendBridgeJson(res, 404, { ok: false, error: `Unknown tool "${toolName}".` });
        return;
      }
      try {
        const raw = await readRequestBody(req);
        const payload = raw.trim() ? (JSON.parse(raw) as { arguments?: unknown }) : {};
        const input =
          payload.arguments &&
          typeof payload.arguments === "object" &&
          !Array.isArray(payload.arguments)
            ? (payload.arguments as Record<string, unknown>)
            : {};
        const result = await tool.execute(input);
        sendBridgeJson(res, 200, { ok: true, result });
      } catch (err) {
        sendBridgeJson(res, 500, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();
  });
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => resolveListen());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    token,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
        server.closeAllConnections?.();
      }),
  };
}

function sanitizeToolFileName(name: string): string {
  const cleaned = String(name || "").replace(/[^A-Za-z0-9_-]/g, "_");
  return cleaned || "tool";
}

/**
 * Shared OpenCode cache directory. Some gateway models (for example
 * opencode/muse-ember-1.1-free) resolve from the models.dev catalog cached at
 * `$XDG_CACHE_HOME/opencode/models.json`; a per-run empty cache makes those
 * models fail before streaming. Runs therefore share the default cache that
 * `opencode models` warms instead of overriding XDG_CACHE_HOME.
 */
export function openCodeSharedCacheRoot(env: NodeJS.ProcessEnv = process.env): string {
  const configured = String(env.XDG_CACHE_HOME || "").trim();
  if (configured) return configured;
  const home = String(env.HOME || env.USERPROFILE || "").trim() || homedir();
  return join(home, ".cache");
}

export function openCodeSharedModelsCachePath(env: NodeJS.ProcessEnv = process.env): string {
  return join(openCodeSharedCacheRoot(env), "opencode", "models.json");
}

/**
 * Warm the shared OpenCode model catalog cache when it is missing. Uses the
 * same cache path as `opencode models` / `listOpenCodeModelsLive` and is
 * best-effort: a failed warm-up leaves the run's own error handling intact.
 */
export async function ensureOpenCodeModelCache(args: {
  bin: string;
  env: NodeJS.ProcessEnv;
  timeoutMs?: number;
}): Promise<void> {
  const cachePath = openCodeSharedModelsCachePath(args.env);
  if (existsSync(cachePath)) return;
  await new Promise<void>((resolveWarm) => {
    try {
      execFile(
        args.bin,
        ["models", "opencode"],
        {
          env: args.env,
          timeout: Math.max(10, args.timeoutMs ?? 45_000),
          killSignal: "SIGTERM",
          maxBuffer: 1024 * 1024,
          windowsHide: true,
          encoding: "utf8",
        },
        () => resolveWarm(),
      );
    } catch {
      resolveWarm();
    }
  });
}

export function buildOpenCodeEnv(args: {
  baseEnv?: NodeJS.ProcessEnv;
  config: Record<string, unknown>;
  dataRoot: string;
  configHome: string;
  stateHome: string;
  apiKey?: string | null;
  bridgeUrl?: string;
  bridgeToken?: string;
}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...(args.baseEnv ?? process.env) };
  env.OPENCODE_CONFIG_CONTENT = JSON.stringify(args.config);
  env.XDG_DATA_HOME = args.dataRoot;
  env.XDG_CONFIG_HOME = args.configHome;
  // Deliberately leave XDG_CACHE_HOME alone so OpenCode shares the warmed
  // models.dev catalog cache with listOpenCodeModelsLive().
  env.XDG_STATE_HOME = args.stateHome;
  if (args.apiKey) env.OPENCODE_API_KEY = args.apiKey;
  else delete env.OPENCODE_API_KEY;
  if (args.bridgeUrl) env.TEAMS_OPENCODE_BRIDGE_URL = args.bridgeUrl;
  else delete env.TEAMS_OPENCODE_BRIDGE_URL;
  if (args.bridgeToken) env.TEAMS_OPENCODE_BRIDGE_TOKEN = args.bridgeToken;
  else delete env.TEAMS_OPENCODE_BRIDGE_TOKEN;
  return env;
}

export function buildOpenCodeCliArgs(args: {
  model: string;
  sessionId?: string | null;
  workspaceDir: string;
  imageFiles?: string[];
  prompt: string;
}): string[] {
  const cliArgs = [
    "run",
    "--format",
    "json",
    "--auto",
    "--model",
    normalizeOpenCodeModel(args.model),
  ];
  if (args.sessionId) cliArgs.push("--session", args.sessionId);
  cliArgs.push("--dir", args.workspaceDir);
  for (const imageFile of args.imageFiles || []) cliArgs.push("-f", imageFile);
  cliArgs.push(args.prompt);
  return cliArgs;
}

function imageFileExtension(mimeType: string | undefined): string {
  const normalized = String(mimeType || "").toLowerCase();
  if (normalized.includes("png")) return ".png";
  if (normalized.includes("jpeg") || normalized.includes("jpg")) return ".jpg";
  if (normalized.includes("webp")) return ".webp";
  if (normalized.includes("gif")) return ".gif";
  return ".img";
}

function truncateText(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

type ParsedTokens = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
  total: number;
};

type OpenCodeProcessArgs = {
  bin: string;
  model: string;
  sessionId: string | null;
  prompt: string;
  workspaceDir: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  imageFiles: string[];
  onEvent?: (event: HarnessEvent) => void;
};

type OpenCodeProcessResult = {
  sessionId: string | null;
  reply: string;
  toolCalls: HarnessToolCall[];
  tokens: ParsedTokens;
  costUsd: number | null;
};

function runOpenCodeProcess(args: OpenCodeProcessArgs): Promise<OpenCodeProcessResult> {
  const cliArgs = buildOpenCodeCliArgs({
    model: args.model,
    sessionId: args.sessionId,
    workspaceDir: args.workspaceDir,
    imageFiles: args.imageFiles,
    prompt: args.prompt,
  });
  return new Promise<OpenCodeProcessResult>((resolveRun, rejectRun) => {
    let child: ChildProcessByStdio<null, Readable, Readable>;
    try {
      child = spawn(args.bin, cliArgs, {
        cwd: args.workspaceDir,
        env: args.env,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      rejectRun(
        new Error(
          `OpenCode CLI failed to start: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
      return;
    }

    let settled = false;
    let timedOut = false;
    let stdoutBuffer = "";
    let stdoutTail = "";
    let stderrTail = "";
    let sessionId: string | null = args.sessionId;
    const errorTexts: string[] = [];
    const textByMessage = new Map<string, Map<string, string>>();
    let lastMessageId = "";
    const toolCalls: HarnessToolCall[] = [];
    const toolById = new Map<string, HarnessToolCall>();
    const tokens: ParsedTokens = {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 0,
      total: 0,
    };
    let costTotal = 0;
    let sawCost = false;
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const cleanupTimers = () => {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
    };

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanupTimers();
      rejectRun(error);
    };

    const succeed = (result: OpenCodeProcessResult) => {
      if (settled) return;
      settled = true;
      cleanupTimers();
      resolveRun(result);
    };

    const handleToolUse = (part: Record<string, unknown>) => {
      const state =
        part.state && typeof part.state === "object" && !Array.isArray(part.state)
          ? (part.state as Record<string, unknown>)
          : {};
      const toolName = String(part.tool || "tool");
      const callId = String(part.callID || part.callId || `${toolName}:${toolCalls.length}`);
      const rawStatus = String(state.status || "running");
      const status: HarnessToolCall["status"] =
        rawStatus === "completed"
          ? "completed"
          : rawStatus === "error"
            ? "error"
            : "running";
      const existing = toolById.get(callId);
      const rawOutput = state.output !== undefined ? state.output : state.error;
      const call: HarnessToolCall = {
        id: callId,
        name: toolName || existing?.name || "tool",
        ok: status !== "error",
        status,
        input:
          state.input !== undefined
            ? truncateToolValue(state.input, TOOL_VALUE_MAX_CHARS)
            : existing?.input,
        output:
          rawOutput !== undefined
            ? truncateToolValue(rawOutput, TOOL_VALUE_MAX_CHARS)
            : existing?.output,
      };
      if (existing) {
        Object.assign(existing, call);
      } else {
        toolById.set(callId, call);
        toolCalls.push(call);
      }
      args.onEvent?.({ type: "tool_call", tool_call: { ...call } });
    };

    const handleText = (part: Record<string, unknown>) => {
      if (typeof part.text !== "string") return;
      const messageId = String(part.messageID || part.messageId || "assistant");
      const partId = String(part.id || "text");
      let parts = textByMessage.get(messageId);
      if (!parts) {
        parts = new Map<string, string>();
        textByMessage.set(messageId, parts);
      }
      const previous = parts.get(partId) || "";
      const delta = part.text.startsWith(previous)
        ? part.text.slice(previous.length)
        : part.text;
      parts.set(partId, part.text);
      lastMessageId = messageId;
      if (delta) args.onEvent?.({ type: "text_delta", delta });
    };

    const handleStepFinish = (part: Record<string, unknown>) => {
      const rawTokens =
        part.tokens && typeof part.tokens === "object" && !Array.isArray(part.tokens)
          ? (part.tokens as Record<string, unknown>)
          : null;
      if (rawTokens) {
        const cache =
          rawTokens.cache && typeof rawTokens.cache === "object"
            ? (rawTokens.cache as Record<string, unknown>)
            : {};
        const stepInput = Number(rawTokens.input) || 0;
        const stepOutput = Number(rawTokens.output) || 0;
        const stepReasoning = Number(rawTokens.reasoning) || 0;
        const stepCacheRead = Number(cache.read) || 0;
        const stepCacheWrite = Number(cache.write) || 0;
        const stepTotal =
          Number(rawTokens.total) ||
          stepInput + stepOutput + stepReasoning + stepCacheRead + stepCacheWrite;
        tokens.input += stepInput;
        tokens.output += stepOutput;
        tokens.reasoning += stepReasoning;
        tokens.cacheRead += stepCacheRead;
        tokens.cacheWrite += stepCacheWrite;
        tokens.total += stepTotal;
      }
      if (part.cost !== undefined && Number.isFinite(Number(part.cost))) {
        costTotal += Number(part.cost);
        sawCost = true;
      }
    };

    const handleEvent = (event: unknown) => {
      if (!event || typeof event !== "object") return;
      const record = event as Record<string, unknown>;
      if (typeof record.sessionID === "string" && record.sessionID) {
        sessionId = record.sessionID;
      }
      const part =
        record.part && typeof record.part === "object" && !Array.isArray(record.part)
          ? (record.part as Record<string, unknown>)
          : null;
      switch (record.type) {
        case "text":
          if (part) handleText(part);
          break;
        case "tool_use":
          if (part) handleToolUse(part);
          break;
        case "step_finish":
          handleStepFinish(part || {});
          break;
        case "error": {
          const error = record.error;
          const message =
            extractOpenCodeErrorText(error) ||
            extractOpenCodeErrorText(record.message) ||
            (error !== undefined ? extractOpenCodeErrorText({ error }) : "");
          const ref = extractOpenCodeErrorRef(error);
          if (message) errorTexts.push(ref ? `${message} (ref: ${ref})` : message);
          break;
        }
        default:
          break;
      }
    };

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        handleEvent(JSON.parse(trimmed) as unknown);
      } catch {
        // Ignore non-JSON log lines on stdout.
      }
    };

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdoutTail = truncateText(stdoutTail + chunk, 20_000);
      stdoutBuffer += chunk;
      let newlineIndex = stdoutBuffer.indexOf("\n");
      while (newlineIndex >= 0) {
        const line = stdoutBuffer.slice(0, newlineIndex);
        stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
        handleLine(line);
        newlineIndex = stdoutBuffer.indexOf("\n");
      }
    });

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderrTail = truncateText(stderrTail + chunk, 20_000);
    });

    child.on("error", (err) => {
      fail(
        new Error(
          `OpenCode CLI failed to start: ${err.message}. Check OPENCODE_BIN or reinstall dependencies.`,
        ),
      );
    });

    child.on("close", (code, signal) => {
      if (stdoutBuffer.trim()) {
        handleLine(stdoutBuffer);
        stdoutBuffer = "";
      }
      if (settled) return;
      if (timedOut) {
        fail(chatTimeoutError(args.timeoutMs));
        return;
      }
      if (code !== 0) {
        const detail = [
          ...errorTexts,
          stderrTail.trim(),
          code !== null ? "" : stdoutTail.trim(),
        ]
          .filter(Boolean)
          .join(" | ");
        const exitLabel = code !== null ? `exit ${code}` : `signal ${signal}`;
        fail(
          new Error(
            `OpenCode run failed (${exitLabel}). ${
              detail || "Check OPENCODE_BIN, OPENCODE_API_KEY, and the selected model."
            }`.trim(),
          ),
        );
        return;
      }
      const finalParts = lastMessageId ? textByMessage.get(lastMessageId) : undefined;
      const reply =
        (finalParts ? [...finalParts.values()].join("\n").trim() : "") ||
        "I could not produce a reply.";
      const finalToolCalls = toolCalls.map((call) =>
        call.status === "running"
          ? {
              ...call,
              ok: false,
              status: "error" as const,
              output: call.output ?? "Tool did not finish.",
            }
          : call,
      );
      succeed({
        sessionId,
        reply,
        toolCalls: finalToolCalls,
        tokens,
        costUsd: sawCost ? Number(costTotal.toFixed(6)) : null,
      });
    });

    timeoutTimer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      try {
        child.kill("SIGTERM");
      } catch {
        // ignore
      }
      killTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          try {
            child.kill("SIGKILL");
          } catch {
            // ignore
          }
        }
      }, 500);
      fail(chatTimeoutError(args.timeoutMs));
    }, Math.max(10, args.timeoutMs));
  });
}

/** Injection seam so harness parity tests can drive the OpenCode path deterministically. */
export type OpenCodeRuntimeDeps = {
  binPath?: string;
  env?: NodeJS.ProcessEnv;
  dataRoot?: string;
  tempBaseDir?: string;
  resolveApiKey?: () => string | null;
};

export type OpenCodeReplyArgs = {
  memberId: string;
  memberName: string;
  model: string;
  systemPrompt: string;
  history: HarnessHistoryMessage[];
  userMessage: string;
  userImages?: HarnessImage[];
  workspaceDir: string;
  tools?: MemberAppTool[];
  resumableAgentId?: string | null;
  timeoutMs?: number;
  onEvent?: (event: HarnessEvent) => void;
  deps?: OpenCodeRuntimeDeps;
};

export async function runOpenCodeReply(args: OpenCodeReplyArgs): Promise<HarnessRunResult> {
  const started = Date.now();
  const workspaceDir = resolve(args.workspaceDir);
  const timeoutMs = Math.max(10, args.timeoutMs ?? defaultRunTimeoutMs());
  const model = normalizeOpenCodeModel(args.model);
  const appTools = (args.tools || []).filter((tool) => tool?.name);
  const dataRoot = resolve(
    args.deps?.dataRoot ?? join(teamPaths().runtimeRoot, "opencode"),
  );
  mkdirSync(dataRoot, { recursive: true });
  const tempRoot = mkdtempSync(join(args.deps?.tempBaseDir ?? tmpdir(), "teams-opencode-"));
  const configHome = join(tempRoot, "config");
  const stateHome = join(tempRoot, "state");
  mkdirSync(configHome, { recursive: true });
  mkdirSync(stateHome, { recursive: true });

  let bridge: OpenCodeToolBridge | null = null;
  try {
    if (appTools.length) {
      bridge = await startOpenCodeToolBridge(appTools);
      const toolsDir = join(configHome, "opencode", "tools");
      mkdirSync(toolsDir, { recursive: true });
      const usedFileNames = new Map<string, number>();
      for (const tool of appTools) {
        const baseName = sanitizeToolFileName(tool.name);
        const count = usedFileNames.get(baseName) || 0;
        usedFileNames.set(baseName, count + 1);
        const fileName = count === 0 ? baseName : `${baseName}_${count + 1}`;
        writeFileSync(
          join(toolsDir, `${fileName}.ts`),
          buildOpenCodeToolSource(tool, bridge.url, bridge.token),
          "utf8",
        );
      }
    }

    const apiKey = args.deps?.resolveApiKey
      ? args.deps.resolveApiKey()
      : resolveSecret("OPENCODE_API_KEY");
    const config = buildOpenCodeConfig({ model, systemPrompt: args.systemPrompt });
    const env = buildOpenCodeEnv({
      ...(args.deps?.env ? { baseEnv: args.deps.env } : {}),
      config,
      dataRoot,
      configHome,
      stateHome,
      apiKey,
      bridgeUrl: bridge?.url,
      bridgeToken: bridge?.token,
    });

    const bin = resolveOpenCodeBinary({
      binPath: args.deps?.binPath,
      env: args.deps?.env,
    });
    if (!bin) {
      throw new Error(
        "OpenCode CLI not found. Install the opencode-ai package (npm install) or set OPENCODE_BIN.",
      );
    }
    await ensureOpenCodeModelCache({ bin, env });

    const imageFiles: string[] = [];
    if (args.userImages?.length) {
      const imagesDir = join(tempRoot, "images");
      mkdirSync(imagesDir, { recursive: true });
      args.userImages.forEach((image, index) => {
        const filePath = join(
          imagesDir,
          `image-${index + 1}${imageFileExtension(image.mimeType)}`,
        );
        writeFileSync(filePath, Buffer.from(String(image.data || ""), "base64"));
        imageFiles.push(filePath);
      });
    }

    const resumableSessionId = extractOpenCodeSessionId(args.resumableAgentId);
    const freshPrompt = buildOpenCodeFreshPrompt({
      history: args.history,
      userMessage: args.userMessage,
      memberName: args.memberName,
    });
    const runAttempt = (sessionId: string | null, prompt: string) =>
      runOpenCodeProcess({
        bin,
        model,
        sessionId,
        prompt,
        workspaceDir,
        env,
        timeoutMs,
        imageFiles,
        onEvent: args.onEvent,
      });

    let outcome: OpenCodeProcessResult;
    if (resumableSessionId) {
      try {
        outcome = await runAttempt(resumableSessionId, args.userMessage);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (/not found/i.test(message)) {
          outcome = await runAttempt(null, freshPrompt);
        } else {
          throw err;
        }
      }
    } else {
      outcome = await runAttempt(null, freshPrompt);
    }

    const analytics = buildAiAnalytics({
      provider: "opencode",
      model,
      usage: {
        input_tokens: outcome.tokens.input,
        output_tokens: outcome.tokens.output,
        cache_read_tokens: outcome.tokens.cacheRead,
        cache_write_tokens: outcome.tokens.cacheWrite,
        reasoning_tokens: outcome.tokens.reasoning,
        total_tokens: outcome.tokens.total,
      },
      providerCostUsd: outcome.costUsd,
      duration_ms: Date.now() - started,
    });

    return {
      reply: outcome.reply,
      agentId: `${AGENT_PREFIX}${outcome.sessionId || ""}`,
      toolCalls: outcome.toolCalls,
      analytics,
      harness: "opencode",
    };
  } finally {
    try {
      await bridge?.close();
    } catch {
      // ignore
    }
    try {
      rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

async function run(args: HarnessRunArgs): Promise<HarnessRunResult> {
  return runOpenCodeReply({
    memberId: args.memberId,
    memberName: args.memberName,
    model: args.model,
    systemPrompt: args.systemPrompt,
    history: args.history,
    userMessage: args.userMessage,
    userImages: args.userImages,
    workspaceDir: args.workspaceDir,
    tools: args.tools,
    resumableAgentId: args.conversation?.resumableAgentId,
    timeoutMs: args.timeoutMs,
    onEvent: args.onEvent,
  });
}

export const openCodeHarnessAdapter: HarnessAdapter = {
  id: "opencode",
  supports(provider) {
    return provider === "opencode";
  },
  capabilities: {
    tools: true,
    streaming: true,
    resume: true,
    usage: true,
    // Skills are injected as prompt guidance by member-chat-runtime so the
    // adapter does not depend on OpenCode's skill loader.
    skills: false,
    extensions: false,
    sessionFile: false,
  },
  get defaultTimeoutMs() {
    return defaultRunTimeoutMs();
  },
  run,
};

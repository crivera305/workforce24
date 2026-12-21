#!/usr/bin/env node
/**
 * A/B harness comparison.
 *
 * Runs the same prompt through the direct-API runtime (before) and the
 * provider's harness runtime (after; Pi in Phase 1) and reports tool calls,
 * workspace file changes, tokens, cost, and duration.
 *
 * Default mode starts an in-process mock OpenAI-compatible server so the
 * comparison is deterministic and offline. Use --live to run against the real
 * provider credentials copied from an existing team (the source team is never
 * modified).
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { AiStepAnalytics } from "../bot/lib/ai-analytics.js";
import { resolveHarnessForProvider } from "../bot/lib/harness/registry.js";
import { KNOWN_SPLASH_MODEL_IDS } from "../bot/lib/local-backends.js";
import {
  createChat,
  sendChatMessage,
  type ChatSession,
  type ChatStreamEvent,
  type ChatToolCall,
} from "../bot/lib/member-chat.js";
import {
  currentTeamId,
  memberWorkspaceDir,
  teamPaths,
  withTeam,
} from "../bot/lib/paths.js";
import {
  getProviderDefinition,
  normalizeProvider,
  type ModelProvider,
} from "../bot/lib/providers.js";
import { createMember } from "../bot/lib/team.js";
import {
  createTeam,
  deleteTeam,
  ensureInstalledPackageLists,
  readTeam,
  readTeamSecrets,
  resolveSecret,
  updateTeam,
  updateTeamSecrets,
} from "../bot/lib/team-settings.js";
import type {
  ProviderRuntimeSettings,
  TeamSecrets,
  TeamSettings,
} from "../bot/lib/types.js";
import { readYamlFile, writeYamlFile } from "../bot/lib/yaml.js";

export const DEFAULT_AB_PROMPT =
  "Create notes/ab-result.md in my workspace, then read it back and confirm what it contains.";

const MOCK_MODEL_IDS: Record<Exclude<ModelProvider, "cursor" | "anthropic">, string> = {
  deepseek: "deepseek-flash",
  openai: "gpt-4.1-mini",
  local: "mock-local-model",
};

export type AbMode = "api" | "harness";

export type AbVariantResult = {
  mode: AbMode;
  /** Runtime that actually executed the turn, e.g. "api:deepseek" or "harness:pi". */
  runtime: string;
  provider: ModelProvider;
  model: string;
  memberId: string;
  workspaceDir: string;
  reply: string;
  toolCalls: Array<{
    name: string;
    ok: boolean;
    status?: string;
  }>;
  analytics?: AiStepAnalytics;
  files: AbFileChange[];
  durationMs: number;
  error?: string;
};

export type AbFileChange = {
  kind: "added" | "modified" | "deleted";
  path: string;
  bytes: number;
  preview?: string;
};

export type AbComparison = {
  provider: ModelProvider;
  model: string;
  prompt: string;
  mock: boolean;
  teamId: string;
  kept: boolean;
  variants: {
    api: AbVariantResult;
    harness: AbVariantResult;
  };
  insights: string[];
};

export type AbOptions = {
  provider: ModelProvider | string;
  model?: string;
  prompt?: string;
  /** Defaults to true (offline deterministic mock server). */
  mock?: boolean;
  /** Source team whose provider settings and secrets are copied in live mode. */
  teamId?: string;
  /** Keep the temporary team and workspaces on disk for inspection. */
  keep?: boolean;
};

type MockUsage = { prompt_tokens: number; completion_tokens: number; total_tokens: number };

type MockServer = {
  baseUrl: string;
  modelId: string;
  close: () => Promise<void>;
};

function sha1(buffer: Buffer): string {
  return createHash("sha1").update(buffer).digest("hex");
}

function previewText(text: string, maxChars = 600): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, maxChars)}…`;
}

type WorkspaceSnapshot = Map<string, { bytes: number; sha1: string; content: string }>;

function snapshotWorkspace(root: string): WorkspaceSnapshot {
  const snapshot: WorkspaceSnapshot = new Map();
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
      } else if (entry.isFile()) {
        const buffer = readFileSync(abs);
        const rel = relative(root, abs).split("\\").join("/");
        snapshot.set(rel, {
          bytes: buffer.length,
          sha1: sha1(buffer),
          content: buffer.toString("utf8"),
        });
      }
    }
  };
  walk(root);
  return snapshot;
}

function diffWorkspaces(before: WorkspaceSnapshot, after: WorkspaceSnapshot): AbFileChange[] {
  const changes: AbFileChange[] = [];
  for (const [path, file] of after) {
    const previous = before.get(path);
    if (!previous) {
      changes.push({
        kind: "added",
        path,
        bytes: file.bytes,
        preview: previewText(file.content),
      });
    } else if (previous.sha1 !== file.sha1) {
      changes.push({
        kind: "modified",
        path,
        bytes: file.bytes,
        preview: previewText(file.content),
      });
    }
  }
  for (const [path, file] of before) {
    if (!after.has(path)) {
      changes.push({ kind: "deleted", path, bytes: file.bytes });
    }
  }
  return changes.sort((a, b) => a.path.localeCompare(b.path));
}

type MockMessage = {
  role?: string;
  content?: unknown;
  tool_calls?: Array<{
    function?: { name?: string };
  }>;
};

type MockToolDef = {
  type?: string;
  function?: { name?: string };
};

type MockAction =
  | { kind: "tool"; name: string; args: Record<string, unknown> }
  | { kind: "text"; content: string };

/**
 * Deterministic mock model policy. It inspects the tool definitions offered in
 * the request and uses the workspace file tools when (and only when) the
 * runtime exposes them.
 */
function planMockAction(body: {
  model?: string;
  tools?: MockToolDef[];
  messages?: MockMessage[];
}): MockAction {
  const toolNames = (body.tools || [])
    .map((tool) => tool?.function?.name)
    .filter((name): name is string => typeof name === "string" && name.length > 0);
  const messages = body.messages || [];
  const priorToolNames = messages.flatMap((message) =>
    Array.isArray(message.tool_calls)
      ? message.tool_calls
          .map((call) => call?.function?.name)
          .filter((name): name is string => typeof name === "string")
      : [],
  );

  const writeTool = toolNames.includes("write")
    ? "write"
    : toolNames.includes("write_file")
      ? "write_file"
      : null;
  const readTool = toolNames.includes("read")
    ? "read"
    : toolNames.includes("read_file")
      ? "read_file"
      : null;

  if (!writeTool) {
    return {
      kind: "text",
      content: `I cannot create workspace files because this runtime exposes no workspace file tools. Tools offered: ${
        toolNames.length ? toolNames.join(", ") : "(none)"
      }.`,
    };
  }
  if (!priorToolNames.includes("write") && !priorToolNames.includes("write_file")) {
    return {
      kind: "tool",
      name: writeTool,
      args: {
        path: "notes/ab-result.md",
        content: `# A/B result\n\nWritten by the mock model through \`${writeTool}\`.\n`,
      },
    };
  }
  if (readTool && !priorToolNames.includes("read") && !priorToolNames.includes("read_file")) {
    return {
      kind: "tool",
      name: readTool,
      args: { path: "notes/ab-result.md" },
    };
  }
  return {
    kind: "text",
    content: readTool
      ? "Created notes/ab-result.md and read it back."
      : "Created notes/ab-result.md.",
  };
}

function sseChunk(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function streamChunk(delta: Record<string, unknown>, finishReason: string | null, model: string) {
  return {
    id: "chatcmpl-ab-mock",
    object: "chat.completion.chunk",
    created: 1700000000,
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };
}

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, rejectBody) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => resolveBody(raw));
    req.on("error", rejectBody);
  });
}

function writeJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(payload));
}

function respondStreamingToolCall(
  res: ServerResponse,
  model: string,
  callId: string,
  action: Extract<MockAction, { kind: "tool" }>,
  usage: MockUsage,
): void {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  res.write(
    sseChunk(
      streamChunk(
        {
          role: "assistant",
          tool_calls: [
            {
              index: 0,
              id: callId,
              type: "function",
              function: { name: action.name, arguments: JSON.stringify(action.args) },
            },
          ],
        },
        null,
        model,
      ),
    ),
  );
  res.write(
    sseChunk({
      ...streamChunk({}, "tool_calls", model),
      usage,
    }),
  );
  res.write("data: [DONE]\n\n");
  res.end();
}

function respondStreamingText(
  res: ServerResponse,
  model: string,
  content: string,
  usage: MockUsage,
): void {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  res.write(sseChunk(streamChunk({ role: "assistant", content }, null, model)));
  res.write(
    sseChunk({
      ...streamChunk({}, "stop", model),
      usage,
    }),
  );
  res.write("data: [DONE]\n\n");
  res.end();
}

function respondNonStreaming(
  res: ServerResponse,
  model: string,
  action: MockAction,
  callId: string,
  usage: MockUsage,
): void {
  const message =
    action.kind === "tool"
      ? {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: callId,
              type: "function",
              function: { name: action.name, arguments: JSON.stringify(action.args) },
            },
          ],
        }
      : { role: "assistant", content: action.content };
  writeJson(res, 200, {
    id: "chatcmpl-ab-mock",
    object: "chat.completion",
    created: 1700000000,
    model,
    choices: [
      {
        index: 0,
        message,
        finish_reason: action.kind === "tool" ? "tool_calls" : "stop",
      },
    ],
    usage,
  });
}

/** Start the offline OpenAI-compatible mock server used by mock mode. */
async function startMockServer(localModelId: string): Promise<MockServer> {
  let requestCounter = 0;
  const server: Server = createServer((req, res) => {
    const url = req.url || "";
    if (req.method === "GET" && url.endsWith("/models")) {
      writeJson(res, 200, {
        object: "list",
        data: [{ id: localModelId, object: "model", owned_by: "ab-mock" }],
      });
      return;
    }
    if (req.method !== "POST" || !url.endsWith("/chat/completions")) {
      writeJson(res, 404, { error: { message: "not found" } });
      return;
    }
    void readRequestBody(req)
      .then((raw) => {
        let body: {
          model?: string;
          stream?: boolean;
          tools?: MockToolDef[];
          messages?: MockMessage[];
        };
        try {
          body = JSON.parse(raw) as typeof body;
        } catch {
          writeJson(res, 400, { error: { message: "invalid JSON body" } });
          return;
        }
        requestCounter += 1;
        const model = body.model || localModelId;
        const action = planMockAction(body);
        const usage: MockUsage = {
          prompt_tokens: 12 + requestCounter,
          completion_tokens: 5,
          total_tokens: 17 + requestCounter,
        };
        const callId = `call_${requestCounter}`;
        if (body.stream === true) {
          if (action.kind === "tool") {
            respondStreamingToolCall(res, model, callId, action, usage);
          } else {
            respondStreamingText(res, model, action.content, usage);
          }
        } else {
          respondNonStreaming(res, model, action, callId, usage);
        }
      })
      .catch((err) => {
        writeJson(res, 500, {
          error: { message: err instanceof Error ? err.message : String(err) },
        });
      });
  });
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => resolveListen());
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Mock server did not bind to a TCP port.");
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    modelId: localModelId,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.close((err) => (err ? rejectClose(err) : resolveClose()));
      }),
  };
}

function createTempTeam(teamId: string): void {
  createTeam({
    id: teamId,
    name: `AB Harness ${teamId}`,
    description: "Temporary team for A/B harness comparison",
  });
  withTeam(teamId, () => {
    const path = teamPaths(teamId).teamPath;
    const team = readYamlFile<{ settings?: Record<string, unknown> }>(path);
    const settings = { ...(team.settings || {}) };
    delete settings.installed_apps;
    delete settings.installed_members;
    delete settings.installed_workflows;
    writeYamlFile(path, { ...team, settings });
    ensureInstalledPackageLists();
  });
}

function providerSettingsPatch(
  provider: ModelProvider,
  patch: { baseUrl?: string; sourceSettings?: Partial<TeamSettings> },
): Partial<TeamSettings> {
  if (provider === "local") {
    if (patch.baseUrl) {
      return {
        local: {
          base_url: patch.baseUrl,
          splash: { base_url: patch.baseUrl },
        },
      };
    }
    return patch.sourceSettings?.local ? { local: patch.sourceSettings.local } : {};
  }
  if (provider === "openai") {
    return patch.baseUrl
      ? { openai: { base_url: patch.baseUrl } }
      : patch.sourceSettings?.openai
        ? { openai: patch.sourceSettings.openai }
        : {};
  }
  if (provider === "anthropic") {
    return patch.baseUrl
      ? { anthropic: { base_url: patch.baseUrl } }
      : patch.sourceSettings?.anthropic
        ? { anthropic: patch.sourceSettings.anthropic }
        : {};
  }
  if (provider === "deepseek") {
    return patch.baseUrl
      ? { deepseek: { base_url: patch.baseUrl } }
      : patch.sourceSettings?.deepseek
        ? { deepseek: patch.sourceSettings.deepseek }
        : {};
  }
  return {};
}

function runtimeSettingsForMode(mode: AbMode): ProviderRuntimeSettings {
  return {
    api_enabled: true,
    harness_enabled: mode === "harness",
    harness: "default",
  };
}

function summarizeToolCalls(calls: ChatToolCall[] | undefined): AbVariantResult["toolCalls"] {
  return (calls || []).map((call) => ({
    name: call.name,
    ok: call.ok,
    ...(call.status ? { status: call.status } : {}),
  }));
}

function formatToolCalls(result: AbVariantResult): string {
  if (!result.toolCalls.length) return "(none)";
  return result.toolCalls
    .map((call) => `${call.name}${call.ok ? " ✓" : " ✗"}${call.status ? ` [${call.status}]` : ""}`)
    .join(", ");
}

function formatFiles(result: AbVariantResult): string {
  if (!result.files.length) return "(none)";
  return result.files
    .map((file) => {
      const sign = file.kind === "added" ? "+" : file.kind === "modified" ? "~" : "-";
      return `${sign} ${file.path} (${file.bytes} B)`;
    })
    .join(", ");
}

function formatLatency(result: AbVariantResult): string {
  return `${result.durationMs} ms`;
}

function formatUsage(result: AbVariantResult): string {
  if (!result.analytics) return "tokens: (none)";
  const cost = result.analytics.cost_usd;
  const costLabel = cost === null ? "n/a" : `$${cost.toFixed(4)} (${result.analytics.cost_source})`;
  return `tokens: ${result.analytics.usage.total_tokens} (in ${result.analytics.usage.input_tokens}, out ${result.analytics.usage.output_tokens}), cost: ${costLabel}`;
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values)];
}

function buildInsights(comparison: Pick<AbComparison, "variants">): string[] {
  const { api, harness } = comparison.variants;
  const insights: string[] = [];
  if (api.error) insights.push(`API (before) variant failed: ${api.error}`);
  if (harness.error) insights.push(`Harness (after) variant failed: ${harness.error}`);

  const apiTools = api.toolCalls.map((call) => call.name);
  const harnessTools = harness.toolCalls.map((call) => call.name);

  if (!apiTools.length && harnessTools.length) {
    insights.push(
      `Harness executed ${harnessTools.length} tool call(s) (${uniqueStrings(harnessTools).join(", ")}); API executed none.`,
    );
  } else if (harnessTools.length) {
    const harnessOnly = uniqueStrings(harnessTools.filter((name) => !apiTools.includes(name)));
    if (harnessOnly.length) {
      insights.push(`Tools used only by Harness: ${harnessOnly.join(", ")}.`);
    }
  }

  if (harness.files.length && !api.files.length) {
    insights.push(
      `Harness changed ${harness.files.length} workspace file(s); API changed none.`,
    );
  } else if (harness.files.length && api.files.length) {
    const harnessPaths = new Set(harness.files.map((f) => f.path));
    const missing = api.files.filter((f) => !harnessPaths.has(f.path)).map((f) => f.path);
    if (missing.length) {
      insights.push(`Files created by API but not Harness: ${missing.join(", ")}.`);
    }
  }

  if (api.reply && !api.files.length && /cannot|unable|no workspace/i.test(api.reply)) {
    insights.push("API runtime replied that it cannot modify workspace files (no workspace tools exposed).");
  }

  if (api.analytics && harness.analytics) {
    insights.push(
      `Tokens — API: ${api.analytics.usage.total_tokens}, Harness: ${harness.analytics.usage.total_tokens}; ` +
        `duration — API: ${formatLatency(api)}, Harness: ${formatLatency(harness)}.`,
    );
  }
  return insights;
}

/** Format a comparison report for terminal output. */
export function formatAbComparison(result: AbComparison): string {
  const { api, harness } = result.variants;
  const lines: string[] = [];
  lines.push("A/B Harness Comparison");
  lines.push(
    `Provider: ${result.provider}   Model: ${result.model}   Mode: ${
      result.mock ? "mock (offline deterministic)" : "live"
    }`,
  );
  lines.push(`Prompt: ${result.prompt}`);
  lines.push("");
  lines.push("Results");
  lines.push(`  API (before)     [${api.runtime}]`);
  lines.push(`    reply     : ${api.error ? `ERROR: ${api.error}` : api.reply || "(empty)"}`);
  lines.push(`    tool calls: ${formatToolCalls(api)}`);
  lines.push(`    files     : ${formatFiles(api)}`);
  lines.push(`    usage     : ${formatUsage(api)}`);
  lines.push(`    duration  : ${formatLatency(api)}`);
  lines.push(`  Harness (after)  [${harness.runtime}]`);
  lines.push(`    reply     : ${harness.error ? `ERROR: ${harness.error}` : harness.reply || "(empty)"}`);
  lines.push(`    tool calls: ${formatToolCalls(harness)}`);
  lines.push(`    files     : ${formatFiles(harness)}`);
  lines.push(`    usage     : ${formatUsage(harness)}`);
  lines.push(`    duration  : ${formatLatency(harness)}`);

  lines.push("");
  lines.push("Workspace file changes");
  for (const [label, variant] of [
    ["API    ", api],
    ["Harness", harness],
  ] as const) {
    if (!variant.files.length) {
      lines.push(`  ${label}: ${variant.error ? `(failed: ${variant.error})` : "(none)"}`);
      continue;
    }
    for (const file of variant.files) {
      const sign = file.kind === "added" ? "+" : file.kind === "modified" ? "~" : "-";
      lines.push(`  ${label}: ${sign} ${file.path} (${file.bytes} B)`);
      if (file.preview) {
        for (const previewLine of file.preview.split("\n")) {
          lines.push(`    | ${previewLine}`);
        }
      }
    }
  }

  lines.push("");
  lines.push("Key differences");
  if (!result.insights.length) {
    lines.push("  (no observable differences)");
  } else {
    for (const insight of result.insights) {
      lines.push(`  - ${insight}`);
    }
  }
  if (result.kept) {
    lines.push("");
    lines.push(
      `Kept temp team "${result.teamId}" — workspaces: ${api.workspaceDir}, ${harness.workspaceDir}`,
    );
  }
  return lines.join("\n");
}

/**
 * Run the same prompt through both runtimes for one provider/model and return
 * a structured comparison. Temporary team and members are removed unless
 * `keep` is set.
 */
export async function runAbComparison(options: AbOptions): Promise<AbComparison> {
  const provider = normalizeProvider(options.provider);
  if (provider === "cursor") {
    throw new Error(
      'Cursor always runs on its native harness (there is no separate API vs harness split), so choose another provider for the A/B comparison.',
    );
  }
  const mock = options.mock !== false;
  if (mock && provider === "anthropic") {
    throw new Error(
      "Mock mode supports OpenAI-compatible providers (deepseek, openai, local). Run with --live for anthropic.",
    );
  }
  const prompt = options.prompt?.trim() || DEFAULT_AB_PROMPT;
  const def = getProviderDefinition(provider);
  if (!def) throw new Error(`Unknown provider "${provider}".`);
  const secretName = def.secret;

  const previousRewriteEnv = process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
  let mockServer: MockServer | null = null;
  let teamId = "";
  let sourceTeamId = options.teamId?.trim() || "";

  const memberIds = { api: "ab-api", harness: "ab-harness" } as const;
  const keep = Boolean(options.keep);

  try {
    if (mock) {
      // Keep loopback mock traffic inside this process even when the app runs in Docker.
      process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = "0";
      const defaultMockModel =
        provider === "local" ? MOCK_MODEL_IDS.local : MOCK_MODEL_IDS[provider as "deepseek" | "openai"];
      mockServer = await startMockServer(defaultMockModel);
    }

    let model = options.model?.trim() || "";
    if (!model) {
      if (mock) {
        model =
          provider === "local"
            ? mockServer!.modelId
            : MOCK_MODEL_IDS[provider as "deepseek" | "openai"];
      } else if (provider === "local") {
        if (!sourceTeamId) sourceTeamId = currentTeamId();
        model =
          withTeam(sourceTeamId, () => readTeam().settings?.local?.default_model?.trim()) ||
          KNOWN_SPLASH_MODEL_IDS[0];
      } else {
        model = def.defaultModel;
      }
    }
    if (!model) {
      throw new Error(`No model resolved for "${provider}". Pass --model <id>.`);
    }

    teamId = `ab-${provider}-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
    createTempTeam(teamId);

    if (mock) {
      const mockUrl = mockServer!.baseUrl;
      const secretPatch: TeamSecrets = { [secretName]: "mock-key" };
      withTeam(teamId, () => {
        updateTeam({
          settings: {
            enabled_providers: [provider],
            default_provider: provider,
            provider_priority: [provider],
            ...providerSettingsPatch(provider, { baseUrl: mockUrl }),
            providers: {
              [provider]: runtimeSettingsForMode("harness"),
            },
          },
        });
        updateTeamSecrets(secretPatch);
      });
    } else {
      if (!sourceTeamId) sourceTeamId = currentTeamId();
      const source = withTeam(sourceTeamId, () => {
        const team = readTeam();
        const secrets = readTeamSecrets();
        const secretValue = resolveSecret(secretName);
        return {
          settings: team.settings,
          secret: secretValue ? { [secretName]: secretValue } : {},
          secrets,
        };
      });
      if (!source.secret[secretName]) {
        throw new Error(
          `Live A/B requires ${secretName} configured in source team "${sourceTeamId}" (or the environment).`,
        );
      }
      withTeam(teamId, () => {
        updateTeam({
          settings: {
            enabled_providers: [provider],
            default_provider: provider,
            provider_priority: [provider],
            ...providerSettingsPatch(provider, { sourceSettings: source.settings }),
            providers: {
              [provider]: runtimeSettingsForMode("harness"),
            },
          },
        });
        updateTeamSecrets(source.secret as TeamSecrets);
      });
    }

    const harnessResolution = resolveHarnessForProvider(provider, "default");
    const variantOrder: AbMode[] = ["api", "harness"];
    const results: Partial<Record<AbMode, AbVariantResult>> = {};

    for (const mode of variantOrder) {
      const memberId = memberIds[mode];
      withTeam(teamId, () => {
        updateTeam({
          settings: {
            providers: {
              [provider]: runtimeSettingsForMode(mode),
            },
          },
        });
      });

      await withTeam(teamId, () =>
        createMember({
          id: memberId,
          name: `AB ${mode === "api" ? "API" : "Harness"} Member`,
          description: "Temporary member for A/B harness comparison",
          provider,
          model,
        }),
      );
      const chat = withTeam(teamId, () => createChat(memberId));
      const workspaceDir = withTeam(teamId, () => memberWorkspaceDir(memberId));
      mkdirSync(join(workspaceDir, "notes"), { recursive: true });
      writeFileSync(
        join(workspaceDir, "notes", "seed.md"),
        "# Seed file\n\nThis file exists before the A/B run.\n",
      );
      const beforeSnapshot = snapshotWorkspace(workspaceDir);

      const events: ChatStreamEvent[] = [];
      const startedAt = Date.now();
      let chatAfter: ChatSession | null = null;
      let error: string | undefined;
      try {
        chatAfter = await withTeam(teamId, () =>
          sendChatMessage(memberId, chat.id, prompt, {
            skipHostShortcuts: true,
            onEvent: (event) => {
              events.push(event);
            },
          }),
        );
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      const durationMs = Date.now() - startedAt;
      const afterSnapshot = snapshotWorkspace(workspaceDir);
      const files = diffWorkspaces(beforeSnapshot, afterSnapshot);

      const lastMessage = chatAfter?.messages[chatAfter.messages.length - 1];
      const assistant = lastMessage && lastMessage.role === "assistant" ? lastMessage : undefined;
      const reply = assistant?.content?.trim() || "";
      const toolCalls = summarizeToolCalls(assistant?.tool_calls);
      const analytics = assistant?.analytics;

      results[mode] = {
        mode,
        runtime:
          mode === "api"
            ? `api:${provider}`
            : `harness:${harnessResolution.id}${harnessResolution.fellBack ? ` (fallback from ${harnessResolution.requested})` : ""}`,
        provider,
        model,
        memberId,
        workspaceDir,
        reply,
        toolCalls,
        ...(analytics ? { analytics } : {}),
        files,
        durationMs,
        ...(error ? { error } : {}),
      };
    }

    const api = results.api!;
    const harness = results.harness!;
    const comparison: AbComparison = {
      provider,
      model,
      prompt,
      mock,
      teamId,
      kept: keep,
      variants: { api, harness },
      insights: [],
    };
    comparison.insights = buildInsights({ variants: comparison.variants });
    return comparison;
  } finally {
    if (!keep) {
      try {
        if (teamId) deleteTeam(teamId);
      } catch {
        // Team may not have been created if setup failed early.
      }
    }
    if (mockServer) {
      await mockServer.close().catch(() => undefined);
    }
    if (previousRewriteEnv === undefined) {
      delete process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
    } else {
      process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = previousRewriteEnv;
    }
  }
}

type CliOptions = AbOptions & { json: boolean; help: boolean };

function parseCliArgs(argv: string[]): CliOptions {
  const options: CliOptions = { provider: "deepseek", json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--mock") {
      options.mock = true;
      continue;
    }
    if (arg === "--live") {
      options.mock = false;
      continue;
    }
    if (arg === "--json") {
      options.json = true;
      continue;
    }
    if (arg === "--keep") {
      options.keep = true;
      continue;
    }
    if (arg === "--provider" || arg === "--model" || arg === "--prompt" || arg === "--team") {
      const value = argv[i + 1];
      if (!value) throw new Error(`Missing value for ${arg}`);
      i += 1;
      if (arg === "--provider") options.provider = value;
      else if (arg === "--model") options.model = value;
      else if (arg === "--prompt") options.prompt = value;
      else if (arg === "--team") options.teamId = value;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function usageText(): string {
  return [
    "Usage: npm run harness:ab -- [options]",
    "",
    "Options:",
    "  --provider <id>   deepseek (default) | openai | local | anthropic (live only)",
    "  --model <id>      Model id (defaults to provider/mock default)",
    "  --prompt <text>   Prompt sent to both runtimes",
    "  --mock            Use the offline deterministic mock server (default)",
    "  --live            Use real provider credentials from --team (default team otherwise)",
    "  --team <id>       Source team for live credentials/settings (never modified)",
    "  --json            Print the structured comparison as JSON",
    "  --keep            Keep the temporary team and workspaces for inspection",
    "  --help            Show this help",
    "",
    "Examples:",
    "  npm run harness:ab -- --provider deepseek",
    "  npm run harness:ab -- --provider local",
    "  npm run harness:ab -- --provider deepseek --live --team 1",
    "  npm run harness:ab -- --provider openai --live --model gpt-4.1-mini --keep",
  ].join("\n");
}

async function main(): Promise<void> {
  let options: CliOptions;
  try {
    options = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    console.error(usageText());
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(usageText());
    return;
  }
  try {
    const comparison = await runAbComparison(options);
    if (options.json) {
      console.log(JSON.stringify(comparison, null, 2));
    } else {
      console.log(formatAbComparison(comparison));
    }
  } catch (err) {
    console.error(`A/B comparison failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
const isEntry = invokedPath !== "" && invokedPath === fileURLToPath(import.meta.url);
if (isEntry) {
  void main();
}

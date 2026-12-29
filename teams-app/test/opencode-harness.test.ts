import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import {
  buildOpenCodeConfig,
  buildOpenCodeEnv,
  buildOpenCodeFreshPrompt,
  buildOpenCodeToolSource,
  extractOpenCodeSessionId,
  normalizeOpenCodeModel,
  openCodeSharedModelsCachePath,
  resolveOpenCodeBinary,
  runOpenCodeReply,
  startOpenCodeToolBridge,
} from "../bot/lib/harness/opencode-adapter.js";
import type { HarnessEvent } from "../bot/lib/harness/types.js";
import { createChat, sendChatMessage } from "../bot/lib/member-chat.js";
import {
  assertSupportedModel,
  clearModelsCache,
  defaultModelForProvider,
  listSupportedModels,
} from "../bot/lib/models.js";
import { piSessionPath } from "../bot/lib/member-chat-store.js";
import { withTeam } from "../bot/lib/paths.js";
import { verifyOpenCodeCredentials } from "../bot/lib/provider-verify.js";
import { runProviderOneShot } from "../bot/lib/provider-routing.js";
import { createMember } from "../bot/lib/team.js";
import {
  getProviderBaseUrl,
  listConfiguredEnabledProviders,
  providerCatalog,
  readTeam,
  updateTeam,
  updateTeamSecrets,
} from "../bot/lib/team-settings.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

type MockInvocation = {
  argv: string[];
  prompt: string;
  cwd: string;
  dirArg: string | null;
  sessionArg: string | null;
  config: Record<string, unknown> | null;
  env: Record<string, string | null>;
  toolFiles: Array<{ name: string; content: string }>;
  imageFiles: Array<{ path: string; exists: boolean; content: string | null }>;
};

const MOCK_SCRIPT = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");

const scenario = process.env.OPENCODE_MOCK_SCENARIO || "success";
const logFile = process.env.OPENCODE_MOCK_LOG || "";
const argv = process.argv.slice(2);

if (argv[0] === "models") {
  process.stdout.write("opencode/big-pickle\\nopencode/muse-ember-1.1-free\\n");
  process.exit(0);
}

function option(name) {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : null;
}

const sessionArg = option("--session");
const dirArg = option("--dir");
const prompt = argv[argv.length - 1];
let config = null;
try {
  config = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT || "null");
} catch {}

const toolFiles = [];
try {
  const toolsDir = path.join(process.env.XDG_CONFIG_HOME || "", "opencode", "tools");
  if (fs.existsSync(toolsDir)) {
    for (const fileName of fs.readdirSync(toolsDir).sort()) {
      toolFiles.push({
        name: fileName,
        content: fs.readFileSync(path.join(toolsDir, fileName), "utf8"),
      });
    }
  }
} catch {}

const imageFiles = [];
for (let index = 0; index < argv.length; index += 1) {
  if (argv[index] === "-f" && argv[index + 1]) {
    const filePath = argv[index + 1];
    imageFiles.push({
      path: filePath,
      exists: fs.existsSync(filePath),
      content: fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : null,
    });
  }
}

if (logFile) {
  fs.appendFileSync(
    logFile,
    JSON.stringify({
      argv,
      prompt,
      cwd: process.cwd(),
      dirArg,
      sessionArg,
      config,
      env: {
        OPENCODE_API_KEY: process.env.OPENCODE_API_KEY || null,
        XDG_DATA_HOME: process.env.XDG_DATA_HOME || null,
        XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME || null,
        XDG_CACHE_HOME: process.env.XDG_CACHE_HOME || null,
        XDG_STATE_HOME: process.env.XDG_STATE_HOME || null,
        TEAMS_OPENCODE_BRIDGE_URL: process.env.TEAMS_OPENCODE_BRIDGE_URL || null,
        TEAMS_OPENCODE_BRIDGE_TOKEN: process.env.TEAMS_OPENCODE_BRIDGE_TOKEN || null,
      },
      toolFiles,
      imageFiles,
    }) + "\\n",
  );
}

function emit(event) {
  process.stdout.write(JSON.stringify(event) + "\\n");
}

function emitSuccess(reply, sessionID) {
  emit({ type: "step_start", sessionID });
  emit({
    type: "tool_use",
    sessionID,
    part: {
      type: "tool",
      tool: "fixture_echo",
      callID: "call_1",
      state: { status: "running", input: { message: "hi" } },
    },
  });
  emit({
    type: "tool_use",
    sessionID,
    part: {
      type: "tool",
      tool: "fixture_echo",
      callID: "call_1",
      state: {
        status: "completed",
        input: { message: "hi" },
        output: "echo:hi",
        title: "Echo",
      },
    },
  });
  emit({
    type: "step_finish",
    sessionID,
    part: {
      type: "step-finish",
      reason: "tool",
      tokens: {
        total: 10,
        input: 6,
        output: 4,
        reasoning: 1,
        cache: { read: 1, write: 0 },
      },
      cost: 0.0123,
    },
  });
  emit({
    type: "text",
    sessionID,
    part: { type: "text", id: "p0", messageID: "m0", text: "Thinking..." },
  });
  emit({ type: "step_start", sessionID });
  emit({
    type: "text",
    sessionID,
    part: { type: "text", id: "p1", messageID: "m1", text: "Hello " },
  });
  emit({
    type: "text",
    sessionID,
    part: { type: "text", id: "p1", messageID: "m1", text: reply },
  });
  emit({
    type: "step_finish",
    sessionID,
    part: {
      type: "step-finish",
      reason: "stop",
      tokens: {
        total: 20,
        input: 10,
        output: 10,
        reasoning: 2,
        cache: { read: 3, write: 4 },
      },
      cost: 0.02,
    },
  });
}

async function main() {
  if (scenario === "timeout") {
    if (logFile) fs.appendFileSync(logFile + ".signal", "STARTED\\n");
    process.on("SIGTERM", () => {
      if (logFile) fs.appendFileSync(logFile + ".signal", "SIGTERM\\n");
      process.exit(143);
    });
    setInterval(() => {}, 1000);
    return;
  }
  if (scenario === "nonzero") {
    process.stderr.write("boom model failed\\n");
    process.exit(7);
  }
  if (scenario === "not-found-retry" && sessionArg) {
    process.stderr.write("Error: Session " + sessionArg + " not found\\n");
    process.exit(1);
  }
  if (scenario === "bridge") {
    const url = process.env.TEAMS_OPENCODE_BRIDGE_URL + "/tool/echo_tool";
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + process.env.TEAMS_OPENCODE_BRIDGE_TOKEN,
      },
      body: JSON.stringify({ arguments: { message: "from-open-code" } }),
    });
    const payload = await res.json();
    const sessionID = sessionArg || "ses_bridge_1";
    emit({ type: "step_start", sessionID });
    emit({
      type: "tool_use",
      sessionID,
      part: {
        type: "tool",
        tool: "echo_tool",
        callID: "call_bridge",
        state: {
          status: "completed",
          input: { message: "from-open-code" },
          output: JSON.stringify(payload.result),
        },
      },
    });
    emit({
      type: "step_finish",
      sessionID,
      part: {
        type: "step-finish",
        reason: "stop",
        tokens: {
          total: 5,
          input: 3,
          output: 2,
          reasoning: 0,
          cache: { read: 0, write: 0 },
        },
        cost: 0.001,
      },
    });
    emit({
      type: "text",
      sessionID,
      part: {
        type: "text",
        id: "p1",
        messageID: "m1",
        text: "Bridge result: " + JSON.stringify(payload.result),
      },
    });
    return;
  }
  if (scenario === "silent") {
    process.exit(0);
  }
  emitSuccess(
    "Hello world",
    sessionArg || (scenario === "not-found-retry" ? "ses_retry_1" : "ses_fresh_1"),
  );
}

main().catch((err) => {
  process.stderr.write(String(err));
  process.exit(1);
});
`;

function parseLog(logFile: string): MockInvocation[] {
  if (!existsSync(logFile)) return [];
  return readFileSync(logFile, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as MockInvocation);
}

async function waitFor(predicate: () => boolean, timeoutMs = 1_500): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolveWait) => setTimeout(resolveWait, 25));
  }
  return predicate();
}

describe("OpenCode harness adapter, bridge, and provider routing", () => {
  let tempRoot = "";
  let workspaceDir = "";
  let dataRoot = "";
  let mockBin = "";
  let logSeq = 0;
  let savedOpenCodeKey: string | undefined;
  let savedOpenCodeBin: string | undefined;
  let savedRewriteLocalhost: string | undefined;

  before(() => {
    savedOpenCodeKey = process.env.OPENCODE_API_KEY;
    savedOpenCodeBin = process.env.OPENCODE_BIN;
    savedRewriteLocalhost = process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
    delete process.env.OPENCODE_API_KEY;
    delete process.env.OPENCODE_BIN;
    process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = "0";
    tempRoot = mkdtempSync(join(tmpdir(), "opencode-adapter-test-"));
    workspaceDir = join(tempRoot, "workspace");
    mkdirSync(workspaceDir, { recursive: true });
    dataRoot = join(tempRoot, "opencode-data");
    mockBin = join(tempRoot, "opencode-mock.cjs");
    writeFileSync(mockBin, MOCK_SCRIPT);
    chmodSync(mockBin, 0o755);
  });

  after(() => {
    rmSync(tempRoot, { recursive: true, force: true });
    if (savedOpenCodeKey === undefined) delete process.env.OPENCODE_API_KEY;
    else process.env.OPENCODE_API_KEY = savedOpenCodeKey;
    if (savedOpenCodeBin === undefined) delete process.env.OPENCODE_BIN;
    else process.env.OPENCODE_BIN = savedOpenCodeBin;
    if (savedRewriteLocalhost === undefined) delete process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
    else process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = savedRewriteLocalhost;
  });

  function nextLogFile(label = "log"): string {
    logSeq += 1;
    return join(tempRoot, `${label}-${logSeq}.ndjson`);
  }

  function runMock(overrides: {
    scenario?: string;
    logFile?: string;
    history?: Array<{ role: "user" | "assistant"; content: string }>;
    userMessage?: string;
    resumableAgentId?: string | null;
    tools?: Parameters<typeof runOpenCodeReply>[0]["tools"];
    userImages?: Parameters<typeof runOpenCodeReply>[0]["userImages"];
    timeoutMs?: number;
    onEvent?: (event: HarnessEvent) => void;
    resolveApiKey?: () => string | null;
    extraEnv?: Record<string, string>;
  } = {}) {
    const logFile = overrides.logFile ?? nextLogFile();
    const promise = runOpenCodeReply({
      memberId: "opencode-test-member",
      memberName: "Test Member",
      model: "opencode/big-pickle",
      systemPrompt: "SYSTEM PROMPT",
      history: overrides.history ?? [],
      userMessage: overrides.userMessage ?? "Hello there",
      userImages: overrides.userImages,
      workspaceDir,
      tools: overrides.tools,
      resumableAgentId: overrides.resumableAgentId,
      timeoutMs: overrides.timeoutMs ?? 10_000,
      onEvent: overrides.onEvent,
      deps: {
        binPath: mockBin,
        dataRoot,
        resolveApiKey: overrides.resolveApiKey,
        env: {
          ...process.env,
          OPENCODE_MOCK_SCENARIO: overrides.scenario ?? "success",
          OPENCODE_MOCK_LOG: logFile,
          ...(overrides.extraEnv ?? {}),
        },
      },
    });
    return { logFile, promise };
  }

  it("exports deterministic model, session, config, and prompt helpers", () => {
    assert.equal(normalizeOpenCodeModel("big-pickle"), "opencode/big-pickle");
    assert.equal(normalizeOpenCodeModel("opencode/big-pickle"), "opencode/big-pickle");
    assert.equal(normalizeOpenCodeModel(""), "opencode/big-pickle");
    assert.equal(normalizeOpenCodeModel("openai/gpt-4.1"), "openai/gpt-4.1");

    assert.equal(extractOpenCodeSessionId("opencode:ses_abc-123"), "ses_abc-123");
    assert.equal(extractOpenCodeSessionId("deepseek:ses_abc-123"), null);
    assert.equal(extractOpenCodeSessionId("opencode:not-a-session"), null);
    assert.equal(extractOpenCodeSessionId(null), null);

    const config = buildOpenCodeConfig({ model: "big-pickle", systemPrompt: "You are member." });
    assert.deepEqual(config, {
      model: "opencode/big-pickle",
      share: "disabled",
      autoupdate: false,
      snapshot: false,
      agent: { build: { prompt: "You are member." } },
      permission: { external_directory: "deny", webfetch: "deny" },
    });

    const freshPrompt = buildOpenCodeFreshPrompt({
      history: [
        { role: "user", content: "Earlier question" },
        { role: "assistant", content: "Earlier answer" },
      ],
      userMessage: "Current question",
      memberName: "Test Member",
    });
    assert.match(freshPrompt, /## Recent conversation/);
    assert.match(freshPrompt, /Earlier question/);
    assert.match(freshPrompt, /Test Member: Earlier answer/);
    assert.match(freshPrompt, /## User message\nCurrent question/);

    assert.equal(
      resolveOpenCodeBinary({ binPath: "/custom/opencode", env: { OPENCODE_BIN: "/env/opencode" } }),
      "/custom/opencode",
    );
    assert.equal(resolveOpenCodeBinary({ env: { OPENCODE_BIN: "/env/opencode" } }), "/env/opencode");

    const source = buildOpenCodeToolSource(
      {
        name: "echo_tool",
        description: "Echo a message.",
        parameters: {
          type: "object",
          properties: {
            message: { type: "string", description: "Text to echo" },
            count: { type: "integer" },
          },
          required: ["message"],
        },
        execute: async () => null,
      },
      "http://127.0.0.1:9999",
      "secret-token",
    );
    assert.match(source, /import \{ tool \} from "@opencode-ai\/plugin"/);
    assert.match(source, /description: "Echo a message\."/);
    assert.match(source, /"message": tool\.schema\.string\(\)\.describe\("Text to echo"\),/);
    assert.match(source, /"count": tool\.schema\.number\(\)\.int\(\)\.optional\(\),/);
    assert.match(source, /Bearer " \+ "secret-token"/);
    assert.match(source, /http:\/\/127\.0\.0\.1:9999\/tool\/echo_tool/);
  });

  it("runs headless OpenCode with injected config, streaming, tool calls, usage, images, and fresh history", async () => {
    const events: HarnessEvent[] = [];
    const logFile = nextLogFile("success");
    const { promise } = runMock({
      logFile,
      history: [
        { role: "user", content: "Earlier question" },
        { role: "assistant", content: "Earlier answer" },
      ],
      userMessage: "Current question",
      userImages: [{ data: Buffer.from("image-bytes").toString("base64"), mimeType: "image/png" }],
      tools: [
        {
          name: "echo_tool",
          description: "Echo a message.",
          parameters: {
            type: "object",
            properties: { message: { type: "string", description: "Text to echo" } },
            required: ["message"],
          },
          execute: async (input) => ({ echo: input.message }),
        },
      ],
      onEvent: (event) => events.push(event),
    });

    const result = await promise;
    assert.equal(result.harness, "opencode");
    assert.equal(result.reply, "Hello world");
    assert.equal(result.agentId, "opencode:ses_fresh_1");
    assert.equal(result.toolCalls.length, 1);
    assert.equal(result.toolCalls[0].id, "call_1");
    assert.equal(result.toolCalls[0].name, "fixture_echo");
    assert.equal(result.toolCalls[0].status, "completed");
    assert.equal(result.toolCalls[0].ok, true);
    assert.deepEqual(result.toolCalls[0].input, { message: "hi" });
    assert.equal(result.toolCalls[0].output, "echo:hi");
    assert.equal(result.analytics.provider, "opencode");
    assert.equal(result.analytics.model, "opencode/big-pickle");
    assert.equal(result.analytics.usage.input_tokens, 16);
    assert.equal(result.analytics.usage.output_tokens, 14);
    assert.equal(result.analytics.usage.cache_read_tokens, 4);
    assert.equal(result.analytics.usage.cache_write_tokens, 4);
    assert.equal(result.analytics.usage.reasoning_tokens, 3);
    // normalizeTokenUsage floors total_tokens at input + output + cache read + cache write.
    assert.equal(result.analytics.usage.total_tokens, 38);
    assert.equal(result.analytics.cost_usd, 0.0323);
    assert.equal(result.analytics.cost_source, "provider");
    assert.equal(typeof result.analytics.duration_ms, "number");

    const deltas = events
      .filter((event): event is Extract<HarnessEvent, { type: "text_delta" }> => event.type === "text_delta")
      .map((event) => event.delta);
    assert.deepEqual(deltas, ["Thinking...", "Hello ", "world"]);
    const toolEvents = events.filter(
      (event): event is Extract<HarnessEvent, { type: "tool_call" }> => event.type === "tool_call",
    );
    assert.ok(toolEvents.some((event) => event.tool_call.status === "running"));
    assert.ok(toolEvents.some((event) => event.tool_call.status === "completed"));

    const [invocation] = parseLog(logFile);
    assert.ok(invocation);
    assert.equal(invocation.argv[0], "run");
    assert.ok(invocation.argv.includes("--format"));
    assert.equal(invocation.argv[invocation.argv.indexOf("--format") + 1], "json");
    assert.ok(invocation.argv.includes("--auto"));
    assert.equal(invocation.argv[invocation.argv.indexOf("--model") + 1], "opencode/big-pickle");
    assert.equal(invocation.argv.includes("--session"), false);
    assert.equal(invocation.argv[invocation.argv.indexOf("--dir") + 1], resolve(workspaceDir));
    assert.equal(invocation.dirArg, resolve(workspaceDir));
    assert.equal(invocation.cwd, realpathSync(workspaceDir));
    assert.equal(invocation.argv[invocation.argv.length - 1], invocation.prompt);
    assert.match(invocation.prompt, /## Recent conversation/);
    assert.match(invocation.prompt, /Earlier question/);
    assert.match(invocation.prompt, /Test Member: Earlier answer/);
    assert.match(invocation.prompt, /## User message\nCurrent question/);
    assert.equal(invocation.config?.model, "opencode/big-pickle");
    assert.equal(invocation.config?.share, "disabled");
    assert.equal(invocation.config?.autoupdate, false);
    assert.equal(invocation.config?.snapshot, false);
    assert.deepEqual(invocation.config?.agent, { build: { prompt: "SYSTEM PROMPT" } });
    assert.deepEqual(invocation.config?.permission, {
      external_directory: "deny",
      webfetch: "deny",
    });
    assert.equal(invocation.env.XDG_DATA_HOME, resolve(dataRoot));
    assert.ok(invocation.env.XDG_CONFIG_HOME);
    // Runs share the default OpenCode model cache instead of an ephemeral temp cache.
    assert.equal(invocation.env.XDG_CACHE_HOME, process.env.XDG_CACHE_HOME || null);
    assert.ok(invocation.env.XDG_STATE_HOME);
    assert.equal(invocation.env.OPENCODE_API_KEY, null);
    assert.equal(invocation.toolFiles.length, 1);
    assert.equal(invocation.toolFiles[0].name, "echo_tool.ts");
    assert.match(invocation.toolFiles[0].content, /@opencode-ai\/plugin/);
    assert.match(invocation.toolFiles[0].content, /Text to echo/);
    assert.equal(invocation.imageFiles.length, 1);
    assert.equal(invocation.imageFiles[0].exists, true);
    assert.equal(invocation.imageFiles[0].content, "image-bytes");
    assert.equal(existsSync(invocation.env.XDG_CONFIG_HOME || ""), false);
    assert.equal(existsSync(invocation.env.XDG_STATE_HOME || ""), false);
    assert.equal(existsSync(resolve(dataRoot)), true);
  });

  it("does not override XDG_CACHE_HOME and resolves the shared models.dev cache path", () => {
    const args = {
      config: { model: "opencode/muse-ember-1.1-free" },
      dataRoot: "/state/team/1/opencode",
      configHome: "/tmp/teams-opencode/config",
      stateHome: "/tmp/teams-opencode/state",
    };
    const env = buildOpenCodeEnv({ ...args, baseEnv: { HOME: "/home/node" } });
    assert.equal("XDG_CACHE_HOME" in env, false);
    assert.equal(env.XDG_CONFIG_HOME, args.configHome);
    assert.equal(env.XDG_STATE_HOME, args.stateHome);
    assert.equal(env.XDG_DATA_HOME, args.dataRoot);
    assert.equal(openCodeSharedModelsCachePath(env), "/home/node/.cache/opencode/models.json");

    const inherited = buildOpenCodeEnv({
      ...args,
      baseEnv: { HOME: "/home/node", XDG_CACHE_HOME: "/shared/cache" },
    });
    assert.equal(inherited.XDG_CACHE_HOME, "/shared/cache");
    assert.equal(openCodeSharedModelsCachePath(inherited), "/shared/cache/opencode/models.json");
  });

  it("passes OPENCODE_API_KEY to the CLI when configured", async () => {
    process.env.OPENCODE_API_KEY = "sk-opencode-env-test";
    try {
      const logFile = nextLogFile("api-key");
      const { promise } = runMock({ logFile });
      await promise;
      const [invocation] = parseLog(logFile);
      assert.equal(invocation.env.OPENCODE_API_KEY, "sk-opencode-env-test");
    } finally {
      delete process.env.OPENCODE_API_KEY;
    }
  });

  it("resumes sessions by stripping opencode: and retries fresh when a session is not found", async () => {
    const firstLog = nextLogFile("fresh");
    const first = await runMock({
      logFile: firstLog,
      history: [
        { role: "user", content: "Turn zero" },
        { role: "assistant", content: "Reply zero" },
      ],
      userMessage: "Turn one",
    }).promise;
    assert.equal(first.agentId, "opencode:ses_fresh_1");
    const [freshCall] = parseLog(firstLog);
    assert.equal(freshCall.argv.includes("--session"), false);
    assert.match(freshCall.prompt, /Turn zero/);
    assert.match(freshCall.prompt, /Turn one/);

    const resumeLog = nextLogFile("resume");
    const resumed = await runMock({
      logFile: resumeLog,
      resumableAgentId: first.agentId,
      history: [
        { role: "user", content: "Turn one" },
        { role: "assistant", content: "Hello world" },
      ],
      userMessage: "Turn two",
    }).promise;
    assert.equal(resumed.agentId, "opencode:ses_fresh_1");
    const [resumeCall] = parseLog(resumeLog);
    assert.equal(resumeCall.sessionArg, "ses_fresh_1");
    assert.equal(resumeCall.argv[resumeCall.argv.indexOf("--session") + 1], "ses_fresh_1");
    assert.equal(resumeCall.prompt, "Turn two");

    const retryLog = nextLogFile("retry");
    const retried = await runMock({
      logFile: retryLog,
      scenario: "not-found-retry",
      resumableAgentId: "opencode:ses_missing",
      history: [{ role: "user", content: "Old question" }],
      userMessage: "Retry me",
    }).promise;
    assert.equal(retried.reply, "Hello world");
    assert.equal(retried.agentId, "opencode:ses_retry_1");
    const retryCalls = parseLog(retryLog);
    assert.equal(retryCalls.length, 2);
    assert.equal(retryCalls[0].sessionArg, "ses_missing");
    assert.equal(retryCalls[1].sessionArg, null);
    assert.match(retryCalls[1].prompt, /## Recent conversation/);
    assert.match(retryCalls[1].prompt, /Old question/);
    assert.match(retryCalls[1].prompt, /Retry me/);
  });

  it("generates and executes member app tools through the localhost bridge", async () => {
    const capturedInputs: Array<Record<string, unknown>> = [];
    const logFile = nextLogFile("bridge");
    const result = await runMock({
      logFile,
      scenario: "bridge",
      tools: [
        {
          name: "echo_tool",
          description: "Echo a message.",
          parameters: {
            type: "object",
            properties: { message: { type: "string" } },
            required: ["message"],
          },
          execute: async (input) => {
            capturedInputs.push(input);
            return { echo: input.message };
          },
        },
      ],
    }).promise;
    assert.deepEqual(capturedInputs, [{ message: "from-open-code" }]);
    assert.equal(result.reply, 'Bridge result: {"echo":"from-open-code"}');
    assert.equal(result.toolCalls.length, 1);
    assert.equal(result.toolCalls[0].name, "echo_tool");
    assert.equal(result.toolCalls[0].status, "completed");
    assert.equal(result.toolCalls[0].output, '{"echo":"from-open-code"}');
    const [invocation] = parseLog(logFile);
    assert.ok(invocation.env.TEAMS_OPENCODE_BRIDGE_URL);
    assert.ok(invocation.env.TEAMS_OPENCODE_BRIDGE_TOKEN);
    assert.equal(invocation.toolFiles.length, 1);
    assert.match(invocation.toolFiles[0].content, /echo_tool/);
    assert.ok(invocation.toolFiles[0].content.includes(invocation.env.TEAMS_OPENCODE_BRIDGE_URL!));
    assert.ok(invocation.toolFiles[0].content.includes(invocation.env.TEAMS_OPENCODE_BRIDGE_TOKEN!));
  });

  it("enforces bridge auth and maps tool failures", async () => {
    const bridge = await startOpenCodeToolBridge([
      {
        name: "echo_tool",
        description: "Echo.",
        parameters: { type: "object", properties: {} },
        execute: async (input) => ({ input }),
      },
      {
        name: "failing_tool",
        description: "Fails.",
        parameters: { type: "object", properties: {} },
        execute: async () => {
          throw new Error("tool exploded");
        },
      },
    ]);
    try {
      const unauthorized = await fetch(`${bridge.url}/tool/echo_tool`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      assert.equal(unauthorized.status, 401);

      const unknown = await fetch(`${bridge.url}/tool/missing_tool`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${bridge.token}`,
        },
        body: JSON.stringify({ arguments: {} }),
      });
      assert.equal(unknown.status, 404);

      const ok = await fetch(`${bridge.url}/tool/echo_tool`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${bridge.token}`,
        },
        body: JSON.stringify({ arguments: { value: 42 } }),
      });
      assert.equal(ok.status, 200);
      assert.deepEqual(await ok.json(), { ok: true, result: { input: { value: 42 } } });

      const failing = await fetch(`${bridge.url}/tool/failing_tool`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${bridge.token}`,
        },
        body: JSON.stringify({ arguments: {} }),
      });
      assert.equal(failing.status, 500);
      assert.deepEqual(await failing.json(), { ok: false, error: "tool exploded" });
    } finally {
      await bridge.close();
    }
  });

  it("surfaces nonzero exits, timeouts, and empty replies safely", async () => {
    const failedLog = nextLogFile("failed");
    await assert.rejects(
      () => runMock({ logFile: failedLog, scenario: "nonzero" }).promise,
      /OpenCode run failed \(exit 7\)\. boom model failed/,
    );

    const timeoutLog = nextLogFile("timeout");
    const timeoutStarted = Date.now();
    await assert.rejects(
      () => runMock({ logFile: timeoutLog, scenario: "timeout", timeoutMs: 150 }).promise,
      /Member chat timed out after/,
    );
    assert.ok(Date.now() - timeoutStarted < 3_000);
    const signalLog = `${timeoutLog}.signal`;
    assert.equal(
      await waitFor(() => {
        if (!existsSync(signalLog)) return false;
        return readFileSync(signalLog, "utf8").includes("SIGTERM");
      }),
      true,
    );

    const silentLog = nextLogFile("silent");
    const silent = await runMock({ logFile: silentLog, scenario: "silent" }).promise;
    assert.equal(silent.reply, "I could not produce a reply.");
  });

  it("routes host one-shot completions through Pi's OpenCode runtime and validates credentials", async () => {
    assert.equal(defaultModelForProvider("opencode"), "opencode/big-pickle");
    const savedBin = process.env.OPENCODE_BIN;
    // Force the static fallback path so this test stays deterministic offline.
    process.env.OPENCODE_BIN = join(tempRoot, "missing-opencode-models-bin");
    clearModelsCache();
    try {
      const listed = await listSupportedModels("opencode");
      assert.equal(listed.source, "static");
      assert.equal(listed.models[0]?.id, "opencode/big-pickle");
      assert.ok(listed.models.some((model) => model.id === "opencode/deepseek-v4.1-flash-free"));
      assert.ok(listed.models.some((model) => model.id === "opencode/muse-ember-1.1-free"));
      assert.equal(await assertSupportedModel("opencode/big-pickle", "opencode"), "opencode/big-pickle");
      await assert.rejects(
        () => assertSupportedModel("opencode/unknown-model", "opencode"),
        /Unsupported opencode model/,
      );
    } finally {
      if (savedBin === undefined) delete process.env.OPENCODE_BIN;
      else process.env.OPENCODE_BIN = savedBin;
      clearModelsCache();
    }

    const requests: Array<{
      url?: string;
      auth?: string;
      body: Record<string, unknown>;
    }> = [];
    const seenAuth: string[] = [];
    const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
      void (async () => {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        const raw = Buffer.concat(chunks).toString("utf8");
        const body = raw.trim() ? (JSON.parse(raw) as Record<string, unknown>) : {};
        if (req.method === "GET" && req.url === "/v1/models") {
          seenAuth.push(String(req.headers.authorization || ""));
          if (req.headers.authorization === "Bearer bad") {
            res.writeHead(401, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: { message: "Invalid key" } }));
            return;
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              object: "list",
              data: [{ id: "opencode/big-pickle" }, { id: "opencode/beam-free" }],
            }),
          );
          return;
        }
        if (req.method === "POST" && req.url === "/v1/chat/completions") {
          requests.push({
            url: req.url,
            auth: String(req.headers.authorization || ""),
            body,
          });
          const chunk = {
            id: "chatcmpl-opencode",
            object: "chat.completion.chunk",
            created: 1700000000,
            model: String(body.model || "mock-model"),
            choices: [
              { index: 0, delta: { role: "assistant", content: "opencode routed reply" }, finish_reason: null },
            ],
          };
          const done = {
            ...chunk,
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 7, completion_tokens: 4, total_tokens: 11 },
          };
          res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
          res.write(`data: ${JSON.stringify(chunk)}\n\n`);
          res.write(`data: ${JSON.stringify(done)}\n\n`);
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Not found" } }));
      })();
    });
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
    const address = server.address() as AddressInfo;
    const mockOrigin = `http://127.0.0.1:${address.port}`;
    const teamId = createMaterializedTempTeam("opencode-provider");
    try {
      await withTeam(teamId, async () => {
        assert.equal(
          readTeam().settings?.opencode?.base_url,
          "https://opencode.ai/inference/openai/v1",
        );
        updateTeam({
          settings: {
            enabled_providers: ["opencode"],
            default_provider: "opencode",
            provider_priority: ["opencode"],
            opencode: { base_url: `${mockOrigin}/v1` },
          },
        });
        updateTeamSecrets({ OPENCODE_API_KEY: "-" });
        assert.equal(getProviderBaseUrl("opencode"), `${mockOrigin}/v1`);
        assert.equal(providerCatalog().some((provider) => provider.id === "opencode"), true);
        assert.equal(listConfiguredEnabledProviders().includes("opencode"), true);

        const first = await runProviderOneShot({
          system: "You are a helper.",
          userMessage: "Hello via OpenCode",
        });
        assert.equal(first.provider, "opencode");
        assert.equal(first.model, "opencode/big-pickle");
        assert.equal(first.reply, "opencode routed reply");
        assert.equal(requests.length, 1);
        assert.equal(requests[0].url, "/v1/chat/completions");
        assert.equal(requests[0].auth, "Bearer public");
        assert.equal(requests[0].body.model, "big-pickle");
        assert.match(JSON.stringify(requests[0].body.messages), /Hello via OpenCode/);

        updateTeamSecrets({ OPENCODE_API_KEY: "sk-opencode-routing" });
        const second = await runProviderOneShot({
          system: "You are a helper.",
          userMessage: "Second call",
        });
        assert.equal(second.provider, "opencode");
        assert.equal(requests.length, 2);
        assert.equal(requests[1].auth, "Bearer sk-opencode-routing");
        updateTeamSecrets({ OPENCODE_API_KEY: "-" });

        const publicCheck = await verifyOpenCodeCredentials({ baseUrl: `${mockOrigin}/v1` });
        assert.equal(publicCheck.ok, true);
        assert.deepEqual(publicCheck.models, ["opencode/big-pickle", "opencode/beam-free"]);
        assert.equal(seenAuth[0], "Bearer public");

        const keyCheck = await verifyOpenCodeCredentials({
          baseUrl: `${mockOrigin}/v1`,
          apiKey: "sk-opencode-valid",
        });
        assert.equal(keyCheck.ok, true);
        assert.equal(seenAuth[1], "Bearer sk-opencode-valid");

        const badCheck = await verifyOpenCodeCredentials({
          baseUrl: `${mockOrigin}/v1`,
          apiKey: "bad",
        });
        assert.equal(badCheck.ok, false);
        assert.match(badCheck.error || "", /Invalid key/);
      });
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      removeTempTeam(teamId);
    }
  });

  it("runs OpenCode through the member-chat runtime, persists agent_id, and resumes with --session", async () => {
    const savedScenario = process.env.OPENCODE_MOCK_SCENARIO;
    const savedLog = process.env.OPENCODE_MOCK_LOG;
    process.env.OPENCODE_BIN = mockBin;
    process.env.OPENCODE_MOCK_SCENARIO = "success";
    const logFile = nextLogFile("member-chat");
    process.env.OPENCODE_MOCK_LOG = logFile;
    const teamId = createMaterializedTempTeam("opencode-member-chat");
    try {
      await withTeam(teamId, async () => {
        updateTeam({
          settings: {
            enabled_providers: ["opencode"],
            default_provider: "opencode",
            provider_priority: ["opencode"],
          },
        });
        await createMember({
          id: "opencode-member",
          name: "OpenCode Member",
          description: "Tests the native OpenCode member-chat harness.",
          provider: "opencode",
          model: "opencode/big-pickle",
        });
        const chat = createChat("opencode-member");
        const updated = await sendChatMessage("opencode-member", chat.id, "Hello member chat", {
          skipHostShortcuts: true,
        });
        const assistant = updated.messages[updated.messages.length - 1];
        assert.equal(assistant.role, "assistant");
        assert.equal(assistant.content, "Hello world");
        assert.equal(assistant.analytics?.provider, "opencode");
        assert.equal(assistant.analytics?.model, "opencode/big-pickle");
        assert.equal(assistant.analytics?.cost_usd, 0.0323);
        assert.equal(updated.agent_id, "opencode:ses_fresh_1");
        assert.equal(existsSync(piSessionPath("opencode-member", chat.id)), false);

        const firstCalls = parseLog(logFile);
        assert.equal(firstCalls.length, 1);
        assert.equal(firstCalls[0].argv[firstCalls[0].argv.indexOf("--model") + 1], "opencode/big-pickle");
        assert.match(String(firstCalls[0].config?.agent ? (firstCalls[0].config?.agent as { build?: { prompt?: string } }).build?.prompt : ""), /OpenCode Member/);
        assert.ok(firstCalls[0].toolFiles.length > 0);
        assert.ok(firstCalls[0].env.TEAMS_OPENCODE_BRIDGE_URL);

        const second = await sendChatMessage("opencode-member", chat.id, "Second member turn", {
          skipHostShortcuts: true,
        });
        assert.equal(second.messages[second.messages.length - 1]?.content, "Hello world");
        const allCalls = parseLog(logFile);
        assert.equal(allCalls.length, 2);
        assert.equal(allCalls[1].sessionArg, "ses_fresh_1");
        assert.equal(allCalls[1].prompt, "Second member turn");
      });
    } finally {
      removeTempTeam(teamId);
      if (savedScenario === undefined) delete process.env.OPENCODE_MOCK_SCENARIO;
      else process.env.OPENCODE_MOCK_SCENARIO = savedScenario;
      if (savedLog === undefined) delete process.env.OPENCODE_MOCK_LOG;
      else process.env.OPENCODE_MOCK_LOG = savedLog;
      delete process.env.OPENCODE_BIN;
    }
  });
});

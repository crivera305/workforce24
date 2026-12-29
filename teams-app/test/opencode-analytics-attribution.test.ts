import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { createChat, getChat, getMemberAnalytics, sendChatMessage } from "../bot/lib/member-chat.js";
import { listMemberLogs } from "../bot/lib/member-logs.js";
import { withTeam } from "../bot/lib/paths.js";
import { createMember } from "../bot/lib/team.js";
import { updateTeam, updateTeamSecrets } from "../bot/lib/team-settings.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

function extractClientFunction(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `function ${name} not found`);
  const open = source.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`unterminated function ${name}`);
}

const MOCK_OPENCODE_SCRIPT = `#!/usr/bin/env node
const scenario = process.env.OPENCODE_MOCK_SCENARIO || "success";
if (process.argv[2] === "models") {
  process.stdout.write("opencode/big-pickle\\nopencode/muse-ember-1.1-free\\n");
  process.exit(0);
}
function emit(event) {
  process.stdout.write(JSON.stringify(event) + "\\n");
}
if (scenario === "error") {
  emit({
    type: "error",
    sessionID: "ses_err_1",
    error: {
      name: "UnknownError",
      data: {
        message: "Model muse-ember-1.1-free is unavailable on the gateway",
        ref: "err_dcb94f95",
      },
    },
  });
  process.stderr.write("AI_APICallError: model unavailable\\n");
  process.exit(1);
}
const sessionID = "ses_attr_1";
emit({ type: "step_start", sessionID });
emit({
  type: "text",
  sessionID,
  part: {
    type: "text",
    id: "p1",
    messageID: "m1",
    text: "OpenCode attribution reply",
  },
});
emit({
  type: "step_finish",
  sessionID,
  part: {
    type: "step-finish",
    reason: "stop",
    tokens: {
      total: 12,
      input: 8,
      output: 4,
      reasoning: 0,
      cache: { read: 0, write: 0 },
    },
    cost: 0.01,
  },
});
`;

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function sseChunk(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function configureProviders(mockOrigin: string): void {
  updateTeam({
    settings: {
      enabled_providers: ["opencode", "deepseek"],
      default_provider: "opencode",
      provider_priority: ["opencode", "deepseek"],
      deepseek: { base_url: `${mockOrigin}/v1` },
    },
  });
  updateTeamSecrets({ DEEPSEEK_API_KEY: "sk-deepseek-attribution" });
}

describe("OpenCode chat and analytics provider attribution", () => {
  let tempRoot = "";
  let mockBin = "";
  let server: Server;
  let mockOrigin = "";
  let savedOpenCodeBin: string | undefined;
  let savedOpenCodeScenario: string | undefined;
  let savedRewriteLocalhost: string | undefined;

  before(async () => {
    savedOpenCodeBin = process.env.OPENCODE_BIN;
    savedOpenCodeScenario = process.env.OPENCODE_MOCK_SCENARIO;
    savedRewriteLocalhost = process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
    process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = "0";
    tempRoot = mkdtempSync(join(tmpdir(), "opencode-attribution-test-"));
    mockBin = join(tempRoot, "opencode-mock.cjs");
    writeFileSync(mockBin, MOCK_OPENCODE_SCRIPT);
    chmodSync(mockBin, 0o755);
    server = createServer((req, res: ServerResponse) => {
      void (async () => {
        const body = await readJsonBody(req);
        const chunk = {
          id: "chatcmpl-deepseek-attribution",
          object: "chat.completion.chunk",
          created: 1700000000,
          model: String(body.model || "deepseek-flash"),
          choices: [
            {
              index: 0,
              delta: { role: "assistant", content: "DeepSeek attribution reply" },
              finish_reason: null,
            },
          ],
        };
        const done = {
          ...chunk,
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        };
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        res.write(sseChunk(chunk));
        res.write(sseChunk(done));
        res.write("data: [DONE]\n\n");
        res.end();
      })();
    });
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
    const address = server.address() as AddressInfo;
    mockOrigin = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    rmSync(tempRoot, { recursive: true, force: true });
    if (savedOpenCodeBin === undefined) delete process.env.OPENCODE_BIN;
    else process.env.OPENCODE_BIN = savedOpenCodeBin;
    if (savedOpenCodeScenario === undefined) delete process.env.OPENCODE_MOCK_SCENARIO;
    else process.env.OPENCODE_MOCK_SCENARIO = savedOpenCodeScenario;
    if (savedRewriteLocalhost === undefined) delete process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
    else process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = savedRewriteLocalhost;
  });

  function setOpenCodeScenario(scenario: "success" | "error"): void {
    process.env.OPENCODE_BIN = mockBin;
    process.env.OPENCODE_MOCK_SCENARIO = scenario;
  }

  it("attributes successful OpenCode and DeepSeek chat turns to their actual providers", async () => {
    setOpenCodeScenario("success");
    const teamId = createMaterializedTempTeam("opencode-attribution-ok");
    try {
      await withTeam(teamId, async () => {
        configureProviders(mockOrigin);
        await createMember({
          id: "opencode-attribution-member",
          name: "OpenCode Attribution Member",
          description: "Runs chat through the OpenCode harness.",
          provider: "opencode",
          model: "opencode/big-pickle",
        });
        await createMember({
          id: "deepseek-attribution-member",
          name: "DeepSeek Attribution Member",
          description: "Runs chat through DeepSeek.",
          provider: "deepseek",
          model: "deepseek-flash",
        });

        const openChat = createChat("opencode-attribution-member");
        const openUpdated = await sendChatMessage(
          "opencode-attribution-member",
          openChat.id,
          "Hello OpenCode",
          { skipHostShortcuts: true },
        );
        const openAssistant = openUpdated.messages[openUpdated.messages.length - 1];
        assert.equal(openAssistant?.role, "assistant");
        assert.equal(openAssistant?.content, "OpenCode attribution reply");
        assert.equal(openAssistant?.analytics?.provider, "opencode");
        assert.equal(openAssistant?.analytics?.model, "opencode/big-pickle");
        assert.equal(openAssistant?.fallback_from, undefined);

        const deepChat = createChat("deepseek-attribution-member");
        const deepUpdated = await sendChatMessage(
          "deepseek-attribution-member",
          deepChat.id,
          "Hello DeepSeek",
          { skipHostShortcuts: true },
        );
        const deepAssistant = deepUpdated.messages[deepUpdated.messages.length - 1];
        assert.equal(deepAssistant?.role, "assistant");
        assert.equal(deepAssistant?.content, "DeepSeek attribution reply");
        assert.equal(deepAssistant?.analytics?.provider, "deepseek");
        assert.equal(deepAssistant?.analytics?.model, "deepseek-flash");
        assert.equal(deepAssistant?.fallback_from, undefined);

        const openAnalytics = getMemberAnalytics("opencode-attribution-member");
        assert.equal(openAnalytics.summary.turns, 1);
        const openByModel = openAnalytics.by_model as Array<Record<string, unknown>>;
        assert.equal(openByModel.length, 1);
        assert.equal(openByModel[0]?.provider, "opencode");
        assert.equal(openByModel[0]?.model, "opencode/big-pickle");
        assert.equal(openByModel[0]?.turns, 1);
        const openRecent = openAnalytics.recent_turns as Array<Record<string, unknown>>;
        assert.equal(openRecent[0]?.provider, "opencode");
        assert.equal(openRecent[0]?.model, "opencode/big-pickle");

        const deepAnalytics = getMemberAnalytics("deepseek-attribution-member");
        assert.equal(deepAnalytics.summary.turns, 1);
        const deepByModel = deepAnalytics.by_model as Array<Record<string, unknown>>;
        assert.equal(deepByModel.length, 1);
        assert.equal(deepByModel[0]?.provider, "deepseek");
        assert.equal(deepByModel[0]?.model, "deepseek-flash");
        assert.equal(deepByModel[0]?.turns, 1);
        const deepRecent = deepAnalytics.recent_turns as Array<Record<string, unknown>>;
        assert.equal(deepRecent[0]?.provider, "deepseek");
        assert.equal(deepRecent[0]?.model, "deepseek-flash");
      });
    } finally {
      removeTempTeam(teamId);
    }
  });

  it("records fallback provenance and readable OpenCode errors when the selected model fails", async () => {
    setOpenCodeScenario("error");
    const teamId = createMaterializedTempTeam("opencode-attribution-fallback");
    try {
      await withTeam(teamId, async () => {
        configureProviders(mockOrigin);
        await createMember({
          id: "opencode-fallback-member",
          name: "OpenCode Fallback Member",
          description: "Falls back when the selected OpenCode model fails.",
          provider: "opencode",
          model: "opencode/muse-ember-1.1-free",
        });

        const chat = createChat("opencode-fallback-member");
        const updated = await sendChatMessage(
          "opencode-fallback-member",
          chat.id,
          "Try the unavailable model",
          { skipHostShortcuts: true },
        );
        const assistant = updated.messages[updated.messages.length - 1];
        assert.equal(assistant?.role, "assistant");
        assert.equal(assistant?.content, "DeepSeek attribution reply");
        // Analytics stays truthful to what actually answered the turn.
        assert.equal(assistant?.analytics?.provider, "deepseek");
        assert.equal(assistant?.analytics?.model, "deepseek-flash");
        assert.deepEqual(assistant?.fallback_from, {
          provider: "opencode",
          model: "opencode/muse-ember-1.1-free",
        });
        // Fallback provenance survives the encrypted on-disk chat store.
        const reloaded = getChat("opencode-fallback-member", chat.id);
        const reloadedAssistant = reloaded.messages[reloaded.messages.length - 1];
        assert.deepEqual(reloadedAssistant?.fallback_from, {
          provider: "opencode",
          model: "opencode/muse-ember-1.1-free",
        });
        assert.equal(reloadedAssistant?.analytics?.provider, "deepseek");

        const fallbackLog = listMemberLogs("opencode-fallback-member", 50).find(
          (entry) => entry.source === "chat.fallback",
        );
        assert.ok(fallbackLog);
        assert.match(fallbackLog.message, /Provider opencode failed; falling back to deepseek/);
        const errorText = String(fallbackLog.details?.error || "");
        assert.match(
          errorText,
          /Model muse-ember-1\.1-free is unavailable on the gateway \(ref: err_dcb94f95\)/,
        );
        assert.equal(errorText.includes("[object Object]"), false);
        assert.equal(fallbackLog.details?.failed_model, "opencode/muse-ember-1.1-free");
        assert.equal(fallbackLog.details?.fallback_model, "deepseek-flash");

        const analytics = getMemberAnalytics("opencode-fallback-member");
        assert.equal(analytics.summary.turns, 1);
        const byModel = analytics.by_model as Array<Record<string, unknown>>;
        assert.equal(byModel.length, 1);
        assert.equal(byModel[0]?.provider, "deepseek");
        assert.equal(byModel[0]?.model, "deepseek-flash");
        const recent = analytics.recent_turns as Array<Record<string, unknown>>;
        assert.equal(recent[0]?.provider, "deepseek");
        assert.equal(recent[0]?.model, "deepseek-flash");
      });
    } finally {
      removeTempTeam(teamId);
    }
  });

  it("renders actual per-message provider/model metadata and fallback provenance in chat UI", async () => {
    const { readClientAsset } = await import("../ui/client-source.js");
    const app = readClientAsset("app.js").text;
    const styles = readClientAsset("styles.css").text;
    assert.match(app, /function chatMessageRuntimeMeta\(m\)/);
    assert.match(app, /fallback_from/);
    assert.match(app, /data-msg-provider=/);
    assert.match(app, /data-msg-model=/);
    assert.match(app, /chatMessageRuntimeMeta\(m\)/);
    assert.match(app, /function chatFallbackCueHtml\(/);
    assert.match(app, /const fallbackCueHtml = chatFallbackCueHtml\(m\);/);
    assert.match(app, /\$\{toolHtml\}\s*\$\{fallbackCueHtml\}/);
    assert.match(styles, /\.chat-fallback-cue\s*\{[^}]*background: var\(--ag-warn-bg\);/s);
    assert.match(styles, /\.chat-fallback-cue\s*\{[^}]*color: var\(--ag-warn-ink\);/s);
  });

  it("renders an unmistakable fallback cue for stored and legacy-derived fallback turns", async () => {
    const { readClientAsset } = await import("../ui/client-source.js");
    const appSource = readClientAsset("app.js").text;
    const helpers = [
      "escapeHtml",
      "chatProviderDisplayLabel",
      "resolveChatMessageFallback",
      "chatFallbackCueHtml",
      "chatRuntimeModelLabel",
      "chatMessageRuntimeMeta",
    ]
      .map((name) => extractClientFunction(appSource, name))
      .join("\n");
    const client = new Function(
      `${helpers}
      return { chatFallbackCueHtml, resolveChatMessageFallback, chatMessageRuntimeMeta };`,
    )() as {
      chatFallbackCueHtml: (
        message: Record<string, unknown>,
        configured?: { provider?: string; model?: string },
      ) => string;
      resolveChatMessageFallback: (
        message: Record<string, unknown>,
        configured?: { provider?: string; model?: string },
      ) => { provider: string; model: string } | null;
      chatMessageRuntimeMeta: (message: Record<string, unknown>) => string;
    };

    const configured = { provider: "opencode", model: "opencode/muse-ember-1.1-free" };
    const storedFallback = {
      role: "assistant",
      content: "Reply from DeepSeek",
      analytics: { provider: "deepseek", model: "deepseek-flash" },
      fallback_from: { provider: "opencode", model: "opencode/muse-ember-1.1-free" },
    };
    const cue = client.chatFallbackCueHtml(storedFallback, configured);
    assert.match(cue, /class="chat-fallback-cue"/);
    assert.match(cue, /role="alert"/);
    assert.match(cue, /⚠/);
    assert.match(cue, /<strong>Fallback used:<\/strong>/);
    assert.match(cue, /OpenCode \(opencode\/muse-ember-1\.1-free\) was unavailable/);
    assert.match(cue, /this reply came from DeepSeek \(deepseek-flash\)\./);
    assert.match(cue, /data-fallback-from-provider="opencode"/);
    assert.match(cue, /data-fallback-from-model="opencode\/muse-ember-1\.1-free"/);
    assert.match(cue, /data-fallback-provider="deepseek"/);
    assert.match(cue, /data-fallback-model="deepseek-flash"/);

    // Older turns without stored fallback_from derive the cue from analytics.
    const legacyTurn = {
      role: "assistant",
      content: "Old reply",
      analytics: { provider: "deepseek", model: "deepseek-flash" },
    };
    assert.deepEqual(client.resolveChatMessageFallback(legacyTurn, configured), configured);
    assert.match(client.chatFallbackCueHtml(legacyTurn, configured), /chat-fallback-cue/);

    // Normal turns on the configured provider do not show a fallback cue.
    const normalTurn = {
      role: "assistant",
      content: "Normal reply",
      analytics: { provider: "opencode", model: "opencode/big-pickle" },
    };
    assert.equal(client.resolveChatMessageFallback(normalTurn, configured), null);
    assert.equal(
      client.chatFallbackCueHtml(normalTurn, { provider: "opencode", model: "opencode/big-pickle" }),
      "",
    );
    const meta = client.chatMessageRuntimeMeta(normalTurn);
    assert.match(meta, /data-msg-provider="opencode"/);
    assert.match(meta, /opencode \/ opencode\/big-pickle/);
    assert.equal(meta.includes("(fallback)"), false);

    // Values are HTML-escaped before interpolation.
    const escaped = client.chatFallbackCueHtml(
      {
        role: "assistant",
        analytics: { provider: "deepseek", model: "<script>alert(1)</script>" },
        fallback_from: { provider: "opencode", model: 'x" onmouseover="y' },
      },
      configured,
    );
    assert.equal(escaped.includes("<script>"), false);
    assert.match(escaped, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(escaped, /&quot; onmouseover=&quot;/);
  });
});

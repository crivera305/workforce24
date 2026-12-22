import assert from "node:assert/strict";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBuilderSession, deleteBuilderSession, sendBuilderMessage } from "../bot/lib/builder-agent.js";
import { piHarnessAdapter } from "../bot/lib/harness/pi-adapter.js";
import { verifyDeepSeekCredentials } from "../bot/lib/provider-verify.js";
import {
  assertSupportedModel,
  defaultModelForProvider,
  listSupportedModels,
} from "../bot/lib/models.js";
import { withTeam } from "../bot/lib/paths.js";
import { getProviderDefinition, isModelProvider, type ModelProvider } from "../bot/lib/providers.js";
import {
  allProvidersCatalog,
  createTeam,
  deleteTeam,
  getProviderBaseUrl,
  getSecretStatus,
  listConfiguredEnabledProviders,
  providerCatalog,
  updateTeam,
  updateTeamSecrets,
} from "../bot/lib/team-settings.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

const TEMP_TEAM_PREFIX = "test-deepseek";

function listen(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<{ server: Server; baseUrl: string }> {
  return new Promise((resolve, reject) => {
    const server = createServer(handler);
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as AddressInfo;
      resolve({ server, baseUrl: `http://127.0.0.1:${address.port}` });
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
}

function sseChunk(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function chatChunk(delta: Record<string, unknown>, finishReason: string | null, model: string) {
  return {
    id: "chatcmpl-deepseek-mock",
    object: "chat.completion.chunk",
    created: 1700000000,
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };
}

describe("DeepSeek provider", () => {
  let teamId = "";
  let savedRewrite: string | undefined;
  let savedDeepSeekKey: string | undefined;

  before(() => {
    savedRewrite = process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
    savedDeepSeekKey = process.env.DEEPSEEK_API_KEY;
    process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = "0";
    delete process.env.DEEPSEEK_API_KEY;
    teamId = createMaterializedTempTeam(TEMP_TEAM_PREFIX);
  });

  after(() => {
    removeTempTeam(teamId);
    if (savedRewrite === undefined) delete process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
    else process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = savedRewrite;
    if (savedDeepSeekKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = savedDeepSeekKey;
  });

  it("registers DeepSeek with static models including flash and v4 pro", async () => {
    const def = getProviderDefinition("deepseek");
    assert.ok(def);
    assert.equal(def?.label, "DeepSeek");
    assert.equal(def?.secret, "DEEPSEEK_API_KEY");
    assert.equal(def?.defaultModel, "deepseek-flash");
    assert.equal(isModelProvider("deepseek"), true);
    assert.equal(defaultModelForProvider("deepseek"), "deepseek-flash");

    const listed = await listSupportedModels("deepseek");
    assert.equal(listed.source, "static");
    assert.deepEqual(
      listed.models.map((m) => m.id),
      ["deepseek-flash", "deepseek-v4-pro"],
    );
    assert.equal(await assertSupportedModel("deepseek-flash", "deepseek"), "deepseek-flash");
    assert.equal(await assertSupportedModel("deepseek-v4-pro", "deepseek"), "deepseek-v4-pro");
    await assert.rejects(
      () => assertSupportedModel("deepseek-unknown", "deepseek"),
      /Unsupported deepseek model/,
    );
  });

  it("validates DeepSeek credentials before saving", async () => {
    const seenAuth: string[] = [];
    const { server, baseUrl } = await listen((req, res) => {
      seenAuth.push(String(req.headers.authorization || ""));
      res.setHeader("content-type", "application/json");
      if (req.url !== "/v1/models") {
        res.statusCode = 404;
        res.end(JSON.stringify({ error: { message: "Not found" } }));
        return;
      }
      if (req.headers.authorization !== "Bearer sk-valid") {
        res.statusCode = 401;
        res.end(JSON.stringify({ error: { message: "Authentication Fails" } }));
        return;
      }
      res.end(
        JSON.stringify({
          object: "list",
          data: [{ id: "deepseek-flash" }, { id: "deepseek-v4-pro" }],
        }),
      );
    });

    try {
      await withTeam(teamId, async () => {
        updateTeamSecrets({ DEEPSEEK_API_KEY: "-" });

        const missing = await verifyDeepSeekCredentials({ baseUrl: `${baseUrl}/v1` });
        assert.equal(missing.ok, false);
        assert.match(missing.error || "", /API key is required/);

        const valid = await verifyDeepSeekCredentials({
          apiKey: "sk-valid",
          baseUrl: `${baseUrl}/v1`,
        });
        assert.equal(valid.ok, true);
        assert.deepEqual(valid.models, ["deepseek-flash", "deepseek-v4-pro"]);

        const invalid = await verifyDeepSeekCredentials({
          apiKey: "sk-invalid",
          baseUrl: `${baseUrl}/v1`,
        });
        assert.equal(invalid.ok, false);
        assert.match(invalid.error || "", /Authentication Fails/);

        // Blank key falls back to the team's saved secret.
        updateTeamSecrets({ DEEPSEEK_API_KEY: "sk-valid" });
        const saved = await verifyDeepSeekCredentials({ baseUrl: `${baseUrl}/v1` });
        assert.equal(saved.ok, true);
        updateTeamSecrets({ DEEPSEEK_API_KEY: "-" });
      });
    } finally {
      await closeServer(server);
    }
    assert.ok(seenAuth.includes("Bearer sk-valid"));
    assert.ok(seenAuth.includes("Bearer sk-invalid"));
  });

  it("wires team settings, secret status, and provider catalog", async () => {
    const freshId = `${TEMP_TEAM_PREFIX}-fresh-${Date.now()}`;
    const created = createTeam({ id: freshId, name: "Fresh DeepSeek Team" });
    try {
      assert.equal(created.settings?.enabled_providers.includes("deepseek"), true);
      const status = await withTeam(freshId, async () => getSecretStatus());
      assert.equal(status.DEEPSEEK_API_KEY, false);
    } finally {
      deleteTeam(freshId);
    }

    await withTeam(teamId, async () => {
      updateTeam({
        settings: {
          enabled_providers: ["cursor", "deepseek"],
          default_provider: "deepseek",
          deepseek: { base_url: "https://proxy.example.com/v1" },
        },
      });
      assert.equal(getProviderBaseUrl("deepseek"), "https://proxy.example.com/v1");
      assert.equal(getSecretStatus().DEEPSEEK_API_KEY, false);
      assert.equal(listConfiguredEnabledProviders().includes("deepseek"), false);
      assert.equal(providerCatalog().some((p) => p.id === "deepseek"), false);

      updateTeamSecrets({ DEEPSEEK_API_KEY: "sk-deepseek-test-key" });
      assert.equal(getSecretStatus().DEEPSEEK_API_KEY, true);
      assert.equal(listConfiguredEnabledProviders().includes("deepseek"), true);
      assert.equal(providerCatalog().some((p) => p.id === "deepseek"), true);

      const catalogEntry = allProvidersCatalog().find((p) => p.id === "deepseek");
      assert.equal(catalogEntry?.secret, "DEEPSEEK_API_KEY");
      assert.equal(catalogEntry?.default_model, "deepseek-flash");
      assert.equal(catalogEntry?.default_base_url, "https://api.deepseek.com/v1");
    });
  });

  it("runs a DeepSeek chat tool turn through the Pi harness", async () => {
    const requests: Array<{
      url?: string;
      auth?: string;
      body: Record<string, unknown>;
    }> = [];
    let callCount = 0;
    const { server, baseUrl } = await listen(async (req, res) => {
      const body = await readJsonBody(req);
      requests.push({ url: req.url, auth: req.headers.authorization, body });
      callCount += 1;
      const hasToolResult = Array.isArray(body.messages)
        ? (body.messages as Array<{ role?: string }>).some((m) => m.role === "tool")
        : false;
      res.setHeader("content-type", "text/event-stream");
      res.setHeader("cache-control", "no-cache");
      if (!hasToolResult) {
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
                    function: { name: "lookup_order", arguments: '{"id":"A1"}' },
                  },
                ],
              },
              null,
              "deepseek-v4-pro",
            ),
          ),
        );
        res.write(
          sseChunk({
            ...chatChunk({}, "tool_calls", "deepseek-v4-pro"),
            usage: {
              prompt_tokens: 100,
              completion_tokens: 10,
              total_tokens: 110,
              prompt_cache_hit_tokens: 40,
              prompt_cache_miss_tokens: 60,
            },
          }),
        );
      } else {
        res.write(
          sseChunk(
            chatChunk({ role: "assistant", content: "Order A1 is shipped." }, null, "deepseek-v4-pro"),
          ),
        );
        res.write(
          sseChunk({
            ...chatChunk({}, "stop", "deepseek-v4-pro"),
            usage: {
              prompt_tokens: 200,
              completion_tokens: 20,
              total_tokens: 220,
              prompt_cache_hit_tokens: 50,
              prompt_cache_miss_tokens: 150,
            },
          }),
        );
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const workspace = mkdtempSync(join(tmpdir(), "deepseek-pi-ws-"));
    try {
      await withTeam(teamId, async () => {
        updateTeam({ settings: { deepseek: { base_url: `${baseUrl}/v1` } } });
        updateTeamSecrets({ DEEPSEEK_API_KEY: "sk-deepseek-test-key" });

        const result = await piHarnessAdapter.run({
          provider: "deepseek",
          model: "deepseek-v4-pro",
          memberId: "deepseek-member",
          memberName: "Support agent",
          systemPrompt: "You are a support agent.",
          history: [{ role: "user", content: "Where is order A1?" }],
          userMessage: "Check it now.",
          workspaceDir: workspace,
          connection: { baseUrl: `${baseUrl}/v1` },
          timeoutMs: 20_000,
          tools: [
            {
              name: "lookup_order",
              description: "Look up an order by id.",
              parameters: { type: "object", properties: { id: { type: "string" } } },
              execute: async (input) => ({ id: input.id, status: "shipped" }),
            },
          ],
        });

        assert.equal(callCount, 2);
        assert.equal(result.reply, "Order A1 is shipped.");
        assert.equal(result.harness, "pi");
        assert.equal(result.toolCalls.length, 1);
        assert.equal(result.toolCalls[0].name, "lookup_order");
        assert.equal(result.toolCalls[0].ok, true);
        assert.equal(result.analytics.provider, "deepseek");
        assert.ok(result.analytics.usage.total_tokens > 0);

        assert.equal(requests.length, 2);
        assert.equal(requests[0].url, "/v1/chat/completions");
        assert.equal(requests[0].auth, "Bearer sk-deepseek-test-key");
        assert.equal(requests[0].body.model, "deepseek-v4-pro");
        assert.equal(requests[1].auth, "Bearer sk-deepseek-test-key");

        const secondMessages = requests[1].body.messages as Array<Record<string, unknown>>;
        const toolMsg = secondMessages.find((m) => m.role === "tool");
        assert.equal(toolMsg?.tool_call_id, "call_1");
        assert.equal(toolMsg?.content, '{"id":"A1","status":"shipped"}');
      });
    } finally {
      rmSync(workspace, { recursive: true, force: true });
      await closeServer(server);
    }
  });

  it("pauses a Pi builder turn when ask_questions runs", async () => {
    let requests = 0;
    const { server, baseUrl } = await listen(async (req, res) => {
      requests += 1;
      await readJsonBody(req);
      res.setHeader("content-type", "text/event-stream");
      res.setHeader("cache-control", "no-cache");
      res.write(
        sseChunk(
          chatChunk(
            {
              role: "assistant",
              tool_calls: [
                {
                  index: 0,
                  id: "call_questions",
                  type: "function",
                  function: {
                    name: "ask_questions",
                    arguments: JSON.stringify({
                      title: "Quick questions",
                      questions: [
                        { id: "q1", prompt: "Which app?", type: "single" },
                      ],
                    }),
                  },
                },
              ],
            },
            null,
            "deepseek-flash",
          ),
        ),
      );
      res.write(
        sseChunk({
          ...chatChunk({}, "tool_calls", "deepseek-flash"),
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        }),
      );
      res.write("data: [DONE]\n\n");
      res.end();
    });

    try {
      await withTeam(teamId, async () => {
        updateTeam({
          settings: {
            enabled_providers: ["cursor", "deepseek"],
            default_provider: "deepseek",
            deepseek: { base_url: `${baseUrl}/v1` },
          },
        });
        updateTeamSecrets({ DEEPSEEK_API_KEY: "sk-deepseek-builder-key" });
        const session = createBuilderSession({ title: "DeepSeek Pause Builder" });
        try {
          const result = await sendBuilderMessage({
            sessionId: session.id,
            message: "Help me build a support agent.",
            provider: "deepseek",
          });
          assert.equal(result.reply, "I have 1 quick question before I generate your member and workflows:");
          assert.equal(result.session.pending_questions?.questions.length, 1);
          assert.deepEqual(
            result.tool_calls.map((call) => [call.name, call.ok]),
            [["ask_questions", true]],
          );
          assert.equal(requests, 1);
        } finally {
          deleteBuilderSession(session.id);
        }
      });
    } finally {
      await closeServer(server);
    }
  });

  it("routes the builder tool loop through DeepSeek via Pi", async () => {
    const seen: Array<{ url?: string; auth?: string; model?: string }> = [];
    const { server, baseUrl } = await listen(async (req, res) => {
      const body = await readJsonBody(req);
      seen.push({
        url: req.url,
        auth: String(req.headers.authorization || ""),
        model: String(body.model || ""),
      });
      res.setHeader("content-type", "text/event-stream");
      res.setHeader("cache-control", "no-cache");
      res.write(
        sseChunk(
          chatChunk({ role: "assistant", content: "Builder reply from DeepSeek." }, null, "deepseek-flash"),
        ),
      );
      res.write(
        sseChunk({
          ...chatChunk({}, "stop", "deepseek-flash"),
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        }),
      );
      res.write("data: [DONE]\n\n");
      res.end();
    });

    try {
      await withTeam(teamId, async () => {
        updateTeam({
          settings: {
            enabled_providers: ["cursor", "deepseek"],
            default_provider: "deepseek",
            deepseek: { base_url: `${baseUrl}/v1` },
          },
        });
        updateTeamSecrets({ DEEPSEEK_API_KEY: "sk-deepseek-builder-key" });
        const session = createBuilderSession({ title: "DeepSeek Builder" });
        try {
          const result = await sendBuilderMessage({
            sessionId: session.id,
            message: "Build a workflow.",
            provider: "deepseek",
          });
          assert.equal(result.reply, "Builder reply from DeepSeek.");
          assert.equal(result.tool_calls.length, 0);
        } finally {
          deleteBuilderSession(session.id);
        }
      });
      assert.equal(seen.length, 1);
      assert.equal(seen[0].url, "/v1/chat/completions");
      assert.equal(seen[0].auth, "Bearer sk-deepseek-builder-key");
      assert.equal(seen[0].model, "deepseek-flash");
    } finally {
      await closeServer(server);
    }
  });
});

import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import {
  resolveProviderTargets,
  runProviderOneShot,
} from "../bot/lib/provider-routing.js";
import { createMember } from "../bot/lib/team.js";
import { updateTeam, updateTeamSecrets } from "../bot/lib/team-settings.js";
import { withTeam } from "../bot/lib/paths.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

let server: Server;
let mockOrigin = "";
let requestPaths: string[] = [];
let savedRewriteLocalhost: string | undefined;
const ENV_SECRET_KEYS = ["CURSOR_API_KEY", "DEEPSEEK_API_KEY", "OPENAI_API_KEY"] as const;
const savedEnvSecrets = new Map<string, string | undefined>();
const TEAM = createMaterializedTempTeam("provider-routing");

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

before(async () => {
  savedRewriteLocalhost = process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
  process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = "0";
  for (const key of ENV_SECRET_KEYS) {
    savedEnvSecrets.set(key, process.env[key]);
    delete process.env[key];
  }
  server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      requestPaths.push(url.pathname);
      await readJsonBody(req);
      if (url.pathname.endsWith("/fail/chat/completions")) {
        sendJson(res, 500, { error: { message: "Model failed to load." } });
        return;
      }
      if (url.pathname.endsWith("/chat/completions")) {
        const chunk = {
          id: "chatcmpl-routing",
          object: "chat.completion.chunk",
          created: 1700000000,
          model: "mock-model",
          choices: [{ index: 0, delta: { role: "assistant", content: "routed reply" }, finish_reason: null }],
        };
        const done = {
          ...chunk,
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 },
        };
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        res.write(`data: ${JSON.stringify(chunk)}\n\n`);
        res.write(`data: ${JSON.stringify(done)}\n\n`);
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }
      sendJson(res, 200, {
        id: "chatcmpl-routing",
        object: "chat.completion",
        choices: [
          { index: 0, message: { role: "assistant", content: "routed reply" }, finish_reason: "stop" },
        ],
        usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 },
      });
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address() as AddressInfo;
  mockOrigin = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (savedRewriteLocalhost === undefined) delete process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
  else process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = savedRewriteLocalhost;
  for (const key of ENV_SECRET_KEYS) {
    const saved = savedEnvSecrets.get(key);
    if (saved === undefined) delete process.env[key];
    else process.env[key] = saved;
  }
  removeTempTeam(TEAM);
});

describe("Provider routing", () => {
  it("orders targets by preferred/member provider, then team priority, then remaining configured", async () => {
    await withTeam(TEAM, async () => {
      updateTeam({
        settings: {
          enabled_providers: ["cursor", "deepseek", "local"],
          provider_priority: ["deepseek", "local", "cursor"],
          deepseek: { base_url: `${mockOrigin}/deepseek` },
          local: { base_url: `${mockOrigin}/local` },
        },
      });
      updateTeamSecrets({
        CURSOR_API_KEY: "sk-routing-cursor",
        DEEPSEEK_API_KEY: "sk-routing-deepseek",
      });
      await createMember({
        id: "routing-member",
        name: "Routing member",
        description: "Tests routing order.",
        provider: "cursor",
        model: "auto",
      });

      assert.deepEqual(
        resolveProviderTargets().map((t) => t.provider),
        ["deepseek", "local", "cursor"],
      );

      const withMember = resolveProviderTargets({ memberId: "routing-member" });
      assert.deepEqual(
        withMember.map((t) => t.provider),
        ["cursor", "deepseek", "local"],
      );
      assert.equal(withMember[0].model, "auto");
      assert.equal(withMember[1].model, "deepseek-flash");
    });
  });

  it("skips unconfigured providers and falls back to the next configured provider on failure", async () => {
    requestPaths = [];
    await withTeam(TEAM, async () => {
      updateTeam({
        settings: {
          enabled_providers: ["local", "deepseek", "openai"],
          provider_priority: ["local", "deepseek", "openai"],
          local: { base_url: `${mockOrigin}/fail` },
          deepseek: { base_url: `${mockOrigin}/deepseek` },
          openai: { base_url: `${mockOrigin}/openai` },
        },
      });
      updateTeamSecrets({
        CURSOR_API_KEY: "-",
        DEEPSEEK_API_KEY: "sk-routing-deepseek",
        OPENAI_API_KEY: "-",
      });

      // openai has no key configured, so it is not a candidate.
      assert.deepEqual(
        resolveProviderTargets().map((t) => t.provider),
        ["local", "deepseek"],
      );

      const result = await runProviderOneShot({
        system: "System prompt",
        userMessage: "Hello",
        label: "Routing test",
      });
      assert.equal(result.provider, "deepseek");
      assert.equal(result.model, "deepseek-flash");
      assert.equal(result.reply, "routed reply");
      assert.deepEqual(requestPaths, [
        "/fail/chat/completions",
        "/deepseek/chat/completions",
      ]);
    });
  });

  it("excludes providers whose API mode is disabled", async () => {
    await withTeam(TEAM, async () => {
      updateTeam({
        settings: {
          enabled_providers: ["local", "deepseek"],
          provider_priority: ["local", "deepseek"],
          local: { base_url: `${mockOrigin}/local` },
          deepseek: { base_url: `${mockOrigin}/deepseek` },
          providers: {
            local: { api_enabled: true },
            deepseek: { api_enabled: false },
          },
        },
      });
      updateTeamSecrets({ DEEPSEEK_API_KEY: "sk-routing-deepseek" });
      assert.deepEqual(
        resolveProviderTargets().map((t) => t.provider),
        ["local"],
      );
      updateTeam({ settings: { providers: { deepseek: { api_enabled: true } } } });
      assert.deepEqual(
        resolveProviderTargets().map((t) => t.provider),
        ["local", "deepseek"],
      );
    });
  });

  it("throws when no configured provider is available", async () => {
    await withTeam(TEAM, async () => {
      updateTeam({
        settings: {
          enabled_providers: ["deepseek"],
          provider_priority: ["deepseek"],
          deepseek: { base_url: `${mockOrigin}/deepseek` },
        },
      });
      updateTeamSecrets({ DEEPSEEK_API_KEY: "-" });
      await assert.rejects(
        () => runProviderOneShot({ system: "s", userMessage: "u" }),
        /No enabled AI provider with credentials is available/,
      );
    });
  });
});

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { after, afterEach, describe, it } from "node:test";
import {
  defaultPlatformSecretsPath,
  getPlatformSecretStatus,
  resolvePlatformSecret,
  updatePlatformSecrets,
} from "../bot/lib/platform-secrets.js";
import { resolveSecret, updateTeamSecrets } from "../bot/lib/team-settings.js";
import { withTeam } from "../bot/lib/paths.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";
import { handlePlatformRoutes } from "../ui/routes/platform.js";

const originalFetch = globalThis.fetch;
const TEAM = createMaterializedTempTeam("platform-integrations");

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function fakeReq(method: string, body?: unknown): IncomingMessage {
  const req = Readable.from(
    body === undefined ? [] : [Buffer.from(JSON.stringify(body), "utf8")],
  ) as unknown as IncomingMessage;
  (req as unknown as { method: string }).method = method;
  (req as unknown as { headers: Record<string, string> }).headers = {
    host: "teams.example",
    "content-type": "application/json",
  };
  return req;
}

async function invokePlatformRoute(input: {
  method: string;
  pathname: string;
  body?: unknown;
  superAdmin?: boolean;
}): Promise<{ status: number; body: Record<string, unknown>; handled: boolean }> {
  const state = { statusCode: 0, payload: "" };
  const res = {
    writeHead(status: number) {
      state.statusCode = status;
      return this;
    },
    end(chunk?: string | Buffer) {
      state.payload = chunk ? String(chunk) : "";
      return this;
    },
  } as unknown as ServerResponse;
  const req = fakeReq(input.method, input.body);
  const handled = await handlePlatformRoutes({
    req,
    res,
    url: new URL(`http://teams.example${input.pathname}`),
    pathname: input.pathname,
    kv: {} as never,
    port: 0,
    publicDir: "",
    session: {
      userId: "admin",
      username: "admin",
      role: "team_admin",
      superAdmin: Boolean(input.superAdmin),
      teams: [],
    },
  } as never);
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(state.payload) as Record<string, unknown>;
  } catch {
    body = {};
  }
  return { status: state.statusCode, body, handled };
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  updatePlatformSecrets({ COMPOSIO_API_KEY: "-" });
  withTeam(TEAM, () => updateTeamSecrets({ COMPOSIO_API_KEY: "-" }));
});

after(() => {
  globalThis.fetch = originalFetch;
  removeTempTeam(TEAM);
});

describe("Platform integration secrets", () => {
  it("stores platform credentials encrypted at rest and can clear them", () => {
    const dir = mkdtempSync(join(tmpdir(), "teams-platform-secrets-"));
    const path = join(dir, "platform-secrets.json");
    try {
      updatePlatformSecrets({ COMPOSIO_API_KEY: "ak_platform_secret" }, path);
      const raw = readFileSync(path, "utf8");
      assert.equal(raw.includes("ak_platform_secret"), false);
      assert.equal(resolvePlatformSecret("COMPOSIO_API_KEY", path), "ak_platform_secret");
      assert.equal(getPlatformSecretStatus(path).COMPOSIO_API_KEY.configured, true);
      assert.equal(getPlatformSecretStatus(path).COMPOSIO_API_KEY.source, "platform");

      updatePlatformSecrets({ COMPOSIO_API_KEY: "-" }, path);
      assert.equal(resolvePlatformSecret("COMPOSIO_API_KEY", path), null);
      assert.equal(getPlatformSecretStatus(path).COMPOSIO_API_KEY.configured, false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects unknown platform credential keys", () => {
    const dir = mkdtempSync(join(tmpdir(), "teams-platform-secrets-"));
    try {
      assert.throws(
        () => updatePlatformSecrets({ RANDOM_KEY: "value" }, join(dir, "secrets.json")),
        /Unknown platform integration credential/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("prefers the super-admin platform key over legacy team secrets", () => {
    assert.equal(defaultPlatformSecretsPath().includes("platform-secrets"), true);
    withTeam(TEAM, () => updateTeamSecrets({ COMPOSIO_API_KEY: "ak_team_legacy" }));
    assert.equal(withTeam(TEAM, () => resolveSecret("COMPOSIO_API_KEY")), "ak_team_legacy");

    updatePlatformSecrets({ COMPOSIO_API_KEY: "ak_platform_shared" });
    assert.equal(withTeam(TEAM, () => resolveSecret("COMPOSIO_API_KEY")), "ak_platform_shared");

    updatePlatformSecrets({ COMPOSIO_API_KEY: "-" });
    assert.equal(withTeam(TEAM, () => resolveSecret("COMPOSIO_API_KEY")), "ak_team_legacy");
  });
});

describe("Platform integrations API", () => {
  it("requires a platform super admin", async () => {
    const result = await invokePlatformRoute({
      method: "GET",
      pathname: "/api/platform/integrations",
      superAdmin: false,
    });
    assert.equal(result.handled, true);
    assert.equal(result.status, 403);
  });

  it("lists and saves the platform-level Composio API key for all teams", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if ((init?.method ?? "GET") === "GET" && url.pathname.endsWith("/auth_configs")) {
        return jsonResponse({ items: [] });
      }
      return jsonResponse({ error: { message: "not found" } }, 404);
    }) as typeof fetch;

    const before = await invokePlatformRoute({
      method: "GET",
      pathname: "/api/platform/integrations",
      superAdmin: true,
    });
    assert.equal(before.status, 200);
    const integrations = before.body.integrations as Array<{
      id: string;
      configured: boolean;
    }>;
    const composioBefore = integrations.find((item) => item.id === "composio");
    assert.ok(composioBefore);
    assert.equal(composioBefore.configured, false);

    const saved = await invokePlatformRoute({
      method: "POST",
      pathname: "/api/platform/integrations/composio",
      body: { api_key: "ak_shared_key" },
      superAdmin: true,
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.ok, true);
    assert.equal(withTeam(TEAM, () => resolveSecret("COMPOSIO_API_KEY")), "ak_shared_key");

    const afterSave = await invokePlatformRoute({
      method: "GET",
      pathname: "/api/platform/integrations",
      superAdmin: true,
    });
    const composioAfter = (afterSave.body.integrations as Array<{
      id: string;
      configured: boolean;
      source: string | null;
    }>).find((item) => item.id === "composio");
    assert.equal(composioAfter?.configured, true);
    assert.equal(composioAfter?.source, "platform");

    const cleared = await invokePlatformRoute({
      method: "POST",
      pathname: "/api/platform/integrations/composio",
      body: { api_key: "-" },
      superAdmin: true,
    });
    assert.equal(cleared.status, 200);
    assert.equal(resolvePlatformSecret("COMPOSIO_API_KEY"), null);
  });

  it("rejects an invalid Composio key without saving it", async () => {
    globalThis.fetch = (async () =>
      jsonResponse({ error: { message: "Invalid API key" } }, 401)) as typeof fetch;
    const result = await invokePlatformRoute({
      method: "POST",
      pathname: "/api/platform/integrations/composio",
      body: { api_key: "ak_bad_key" },
      superAdmin: true,
    });
    assert.equal(result.status, 400);
    assert.match(String(result.body.error || ""), /Invalid API key/);
    assert.equal(resolvePlatformSecret("COMPOSIO_API_KEY"), null);
  });
});

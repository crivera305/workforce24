import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { isSameOriginMutation } from "../ui/auth.js";
import { safeErrorMessage } from "../ui/http.js";
import {
  apiRateLimitRules,
  checkRequestRateLimit,
  FixedWindowRateLimiter,
} from "../ui/rate-limit.js";
import {
  loginUi,
  startUiServer,
  TEST_UI_PASSWORD,
  TEST_UI_USERNAME,
  waitForHealthy,
} from "./ui-server-support.js";

function fakeReq(method: string, headers: Record<string, string>): IncomingMessage {
  return { method, headers } as unknown as IncomingMessage;
}

describe("request rate limiting primitives", () => {
  it("allows up to the limit, then rejects with a retry delay until the window resets", () => {
    const limiter = new FixedWindowRateLimiter();
    const now = 1_700_000_000_000;
    assert.deepEqual(limiter.consume("key", 2, 60_000, now), { allowed: true });
    assert.deepEqual(limiter.consume("key", 2, 60_000, now + 100), { allowed: true });
    const blocked = limiter.consume("key", 2, 60_000, now + 200);
    assert.equal(blocked.allowed, false);
    if (!blocked.allowed) assert.equal(blocked.retryAfterSec, 60);
    assert.deepEqual(limiter.consume("other-key", 2, 60_000, now + 200), { allowed: true });
    assert.deepEqual(limiter.consume("key", 2, 60_000, now + 60_000), { allowed: true });
  });

  it("matches tight buckets for TTS, turns, and webhooks, and exempts health checks", () => {
    const rules = apiRateLimitRules({
      TEAMS_RATE_LIMIT_API_PER_MIN: "2",
      TEAMS_RATE_LIMIT_TTS_PER_MIN: "1",
      TEAMS_RATE_LIMIT_TURNS_PER_MIN: "1",
      TEAMS_RATE_LIMIT_WEBHOOKS_PER_MIN: "1",
    } as NodeJS.ProcessEnv);
    const limiter = new FixedWindowRateLimiter();
    const now = 1_700_000_000_000;

    assert.equal(
      checkRequestRateLimit(limiter, rules, "POST", "/api/team/1/tts", "ip", now),
      null,
    );
    const ttsBlocked = checkRequestRateLimit(limiter, rules, "POST", "/api/team/1/tts", "ip", now + 1);
    assert.equal(ttsBlocked?.ruleId, "tts");

    assert.equal(
      checkRequestRateLimit(
        limiter,
        rules,
        "POST",
        "/api/team/1/members/m1/chats/c1/messages",
        "turn-ip",
        now,
      ),
      null,
    );
    const turnBlocked = checkRequestRateLimit(
      limiter,
      rules,
      "POST",
      "/api/team/1/members/m1/chats/c1/messages",
      "turn-ip",
      now + 1,
    );
    assert.equal(turnBlocked?.ruleId, "turns");

    assert.equal(
      checkRequestRateLimit(limiter, rules, "POST", "/api/webhooks/team/1/members/m1", "wh-ip", now),
      null,
    );
    const webhookBlocked = checkRequestRateLimit(
      limiter,
      rules,
      "POST",
      "/api/webhooks/team/1/members/m1",
      "wh-ip",
      now + 1,
    );
    assert.equal(webhookBlocked?.ruleId, "webhooks");

    for (let i = 0; i < 20; i += 1) {
      assert.equal(
        checkRequestRateLimit(limiter, rules, "GET", "/api/health", "health-ip", now + i),
        null,
      );
      assert.equal(
        checkRequestRateLimit(limiter, rules, "GET", "/api/metrics", "metrics-ip", now + i),
        null,
      );
    }
  });
});

describe("error sanitization", () => {
  it("maps filesystem errors to generic messages instead of leaking absolute paths", () => {
    const enoent = Object.assign(
      new Error("ENOENT: no such file or directory, open '/Users/alice/team/1/secrets.json'"),
      { code: "ENOENT" },
    );
    assert.equal(safeErrorMessage(enoent), "File not found.");

    const eacces = Object.assign(new Error("EACCES: permission denied, open '/state/team/1/x'"), {
      code: "EACCES",
    });
    assert.equal(safeErrorMessage(eacces), "Permission denied.");

    assert.equal(
      safeErrorMessage(new Error("could not read /Users/alice/Development/workforce24/team.yaml")),
      "could not read [path]",
    );
    assert.equal(safeErrorMessage(new Error("failed to open /state/team/1/x.json")), "failed to open [path]");
    assert.equal(safeErrorMessage("plain error"), "plain error");
  });
});

describe("same-origin mutation guard", () => {
  it("allows non-browser and same-origin mutations, and blocks cross-origin ones", () => {
    assert.equal(isSameOriginMutation(fakeReq("GET", { host: "127.0.0.1:3924" })), true);
    assert.equal(
      isSameOriginMutation(
        fakeReq("POST", { host: "127.0.0.1:3924", origin: "http://127.0.0.1:3924" }),
      ),
      true,
    );
    assert.equal(
      isSameOriginMutation(
        fakeReq("POST", { host: "127.0.0.1:3924", origin: "https://evil.example" }),
      ),
      false,
    );
    assert.equal(
      isSameOriginMutation(
        fakeReq("POST", { host: "127.0.0.1:3924", origin: "http://127.0.0.1:3924", "sec-fetch-site": "cross-site" }),
      ),
      false,
    );
    assert.equal(
      isSameOriginMutation(
        fakeReq("DELETE", { host: "127.0.0.1:3924", referer: "http://127.0.0.1:3924/team/1" }),
      ),
      true,
    );
    assert.equal(
      isSameOriginMutation(
        fakeReq("DELETE", { host: "127.0.0.1:3924", referer: "http://evil.example/page" }),
      ),
      false,
    );
    // Non-browser clients (curl, tests, webhook providers) omit Origin/Referer.
    assert.equal(isSameOriginMutation(fakeReq("POST", { host: "127.0.0.1:3924" })), true);
    // Embedded/sandboxed contexts can send an opaque Origin only with an
    // explicit same-origin fetch-site hint.
    assert.equal(
      isSameOriginMutation(
        fakeReq("POST", { host: "127.0.0.1:3924", origin: "null", "sec-fetch-site": "same-origin" }),
      ),
      true,
    );
    assert.equal(
      isSameOriginMutation(
        fakeReq("POST", { host: "127.0.0.1:3924", origin: "null", "sec-fetch-site": "same-site" }),
      ),
      false,
    );
    assert.equal(
      isSameOriginMutation(fakeReq("POST", { host: "127.0.0.1:3924", origin: "null" })),
      false,
    );
  });
});

describe("UI security (real server)", () => {
  it("sets security headers on portal HTML, static assets, and API responses", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-sec-headers-"));
    const server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
    });
    const base = `http://127.0.0.1:${server.port}`;
    try {
      await waitForHealthy(server);

      const health = await fetch(`${base}/api/health`);
      assert.equal(health.status, 200);
      assert.equal(health.headers.get("x-content-type-options"), "nosniff");
      assert.equal(health.headers.get("x-frame-options"), "DENY");
      assert.equal(health.headers.get("referrer-policy"), "no-referrer");
      assert.match(String(health.headers.get("content-security-policy")), /default-src 'none'/);

      const login = await fetch(`${base}/login`);
      assert.equal(login.status, 200);
      assert.equal(login.headers.get("x-content-type-options"), "nosniff");
      assert.equal(login.headers.get("x-frame-options"), "DENY");
      assert.equal(login.headers.get("referrer-policy"), "no-referrer");
      assert.match(String(login.headers.get("content-security-policy")), /frame-ancestors 'none'/);

      const cookie = await loginUi(server.port);

      const shell = await fetch(`${base}/`, { headers: { cookie } });
      assert.equal(shell.status, 200);
      assert.equal(shell.headers.get("x-content-type-options"), "nosniff");
      assert.equal(shell.headers.get("x-frame-options"), "DENY");
      assert.equal(shell.headers.get("referrer-policy"), "no-referrer");
      const shellCsp = String(shell.headers.get("content-security-policy"));
      assert.match(shellCsp, /script-src 'self'/);
      assert.match(shellCsp, /frame-ancestors 'none'/);
      assert.match(shellCsp, /object-src 'none'/);

      const appJs = await fetch(`${base}/app.js`, { headers: { cookie } });
      assert.equal(appJs.status, 200);
      assert.equal(appJs.headers.get("x-content-type-options"), "nosniff");
      assert.equal(appJs.headers.get("x-frame-options"), "DENY");
      assert.ok(appJs.headers.get("content-security-policy"));

      const api = await fetch(`${base}/api/team/1/team-settings`, { headers: { cookie } });
      assert.equal(api.status, 200);
      assert.equal(api.headers.get("x-content-type-options"), "nosniff");
      assert.equal(api.headers.get("x-frame-options"), "DENY");
      assert.equal(api.headers.get("referrer-policy"), "no-referrer");
      assert.ok(api.headers.get("content-security-policy"));
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });

  it("blocks cross-origin mutations, fails webhooks closed, and hides member ids", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-sec-origin-"));
    const server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
    });
    const base = `http://127.0.0.1:${server.port}`;
    try {
      await waitForHealthy(server);
      const cookie = await loginUi(server.port);

      const crossOrigin = await fetch(`${base}/api/team/1/tts`, {
        method: "POST",
        headers: {
          cookie,
          origin: "https://evil.example",
          "content-type": "application/json",
        },
        body: JSON.stringify({ text: "hello" }),
      });
      assert.equal(crossOrigin.status, 403);
      const crossBody = (await crossOrigin.json()) as { code?: string };
      assert.equal(crossBody.code, "cross_origin_blocked");

      const sameOrigin = await fetch(`${base}/api/team/1/tts`, {
        method: "POST",
        headers: {
          cookie,
          origin: base,
          "content-type": "application/json",
        },
        body: JSON.stringify({ text: "" }),
      });
      assert.equal(sameOrigin.status, 400);
      assert.equal((await sameOrigin.json()).error, "Text is required.");

      // Webhook providers are external and authenticate with bearer/provider auth
      // instead of browser cookies, so they skip the Origin check — but they fail
      // closed when no webhook secret is configured.
      const webhook = await fetch(`${base}/api/webhooks/team/1/members/secret-member-id`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://provider.example" },
        body: JSON.stringify({ message: "ping" }),
      });
      assert.equal(webhook.status, 401);
      const webhookBody = (await webhook.json()) as { error?: string; code?: string };
      assert.equal(webhookBody.code, "webhook_auth_not_configured");
      assert.equal(JSON.stringify(webhookBody).includes("secret-member-id"), false);

      const unknownTeam = await fetch(`${base}/api/webhooks/team/no-such-team/members/m1`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "ping" }),
      });
      assert.equal(unknownTeam.status, 404);
      assert.equal(((await unknownTeam.json()) as { error?: string }).error, "Not found.");
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });

  it("enforces HTTPS and Secure cookies when TEAMS_UI_REQUIRE_HTTPS=1", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-sec-https-"));
    const server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
      env: { TEAMS_UI_REQUIRE_HTTPS: "1", TEAMS_TRUST_PROXY: "1" },
    });
    const base = `http://127.0.0.1:${server.port}`;
    try {
      // Health checks stay reachable over plain HTTP for container probes.
      await waitForHealthy(server);

      const plainGet = await fetch(`${base}/`, { redirect: "manual" });
      assert.equal(plainGet.status, 308);
      assert.equal(plainGet.headers.get("location"), `https://127.0.0.1:${server.port}/`);

      const plainPost = await fetch(`${base}/login`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          username: TEST_UI_USERNAME,
          password: TEST_UI_PASSWORD,
          next: "/",
        }).toString(),
      });
      assert.equal(plainPost.status, 403);
      assert.equal(((await plainPost.json()) as { code?: string }).code, "https_required");

      const httpsHeaders = { "x-forwarded-proto": "https" };
      const loginPage = await fetch(`${base}/login`, { headers: httpsHeaders });
      assert.equal(loginPage.status, 200);
      assert.match(String(loginPage.headers.get("strict-transport-security")), /max-age=/);

      const login = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: {
          ...httpsHeaders,
          "content-type": "application/x-www-form-urlencoded",
          origin: `https://127.0.0.1:${server.port}`,
        },
        body: new URLSearchParams({
          username: TEST_UI_USERNAME,
          password: TEST_UI_PASSWORD,
          next: "/",
        }).toString(),
      });
      assert.equal(login.status, 303);
      const setCookie = String(login.headers.get("set-cookie") || "");
      assert.match(setCookie, /; Secure/);
      assert.match(setCookie, /HttpOnly/);

      const cookie = setCookie.split(";")[0];
      const authed = await fetch(`${base}/`, { headers: { ...httpsHeaders, cookie } });
      assert.equal(authed.status, 200);
      assert.match(String(authed.headers.get("strict-transport-security")), /max-age=/);
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });

  it("rate limits API requests with 429 and Retry-After", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-sec-rate-"));
    const server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
      env: { TEAMS_RATE_LIMIT_API_PER_MIN: "3" },
    });
    const base = `http://127.0.0.1:${server.port}`;
    try {
      await waitForHealthy(server);
      const cookie = await loginUi(server.port);
      for (let i = 0; i < 3; i += 1) {
        const res = await fetch(`${base}/api/team/1/team-settings`, { headers: { cookie } });
        assert.equal(res.status, 200);
      }
      const limited = await fetch(`${base}/api/team/1/team-settings`, { headers: { cookie } });
      assert.equal(limited.status, 429);
      assert.ok(Number(limited.headers.get("retry-after")) >= 1);
      const body = (await limited.json()) as { code?: string };
      assert.equal(body.code, "rate_limited");
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });
});

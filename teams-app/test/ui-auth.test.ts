import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  createSessionToken,
  loadUiAuthConfig,
  LoginRateLimiter,
  safeNextPath,
  verifySessionToken,
} from "../ui/auth.js";
import {
  loginUi,
  startUiServer,
  TEST_UI_PASSWORD,
  TEST_UI_USERNAME,
  waitForExit,
  waitForHealthy,
} from "./ui-server-support.js";

describe("UI auth primitives", () => {
  it("refuses to load without username and password", () => {
    assert.throws(() => loadUiAuthConfig({}), /TEAMS_UI_USERNAME/);
    assert.throws(
      () => loadUiAuthConfig({ TEAMS_UI_USERNAME: "admin", TEAMS_UI_PASSWORD: "   " }),
      /TEAMS_UI_PASSWORD/,
    );
    assert.throws(
      () =>
        loadUiAuthConfig({
          TEAMS_UI_USERNAME: "admin",
          TEAMS_UI_PASSWORD: "secret",
          TEAMS_UI_SESSION_TTL_HOURS: "nope",
        }),
      /TEAMS_UI_SESSION_TTL_HOURS/,
    );
  });

  it("signs sessions, rejects tampering, and expires them", () => {
    const config = loadUiAuthConfig({
      TEAMS_UI_USERNAME: "admin",
      TEAMS_UI_PASSWORD: "secret",
      TEAMS_UI_SESSION_TTL_HOURS: "1",
    });
    const now = 1_700_000_000_000;
    const token = createSessionToken(config, now);
    const session = verifySessionToken(config, token, now + 1_000);
    assert.equal(session?.username, "admin");
    assert.equal(session?.expiresAt, now + 3_600_000);
    assert.equal(verifySessionToken(config, `${token.slice(0, -1)}A`, now), null);
    assert.equal(verifySessionToken(config, token, now + 3_600_001), null);
    const otherConfig = loadUiAuthConfig({
      TEAMS_UI_USERNAME: "admin",
      TEAMS_UI_PASSWORD: "different-password",
    });
    assert.equal(verifySessionToken(otherConfig, token, now), null);
  });

  it("keeps post-login redirects local to the portal", () => {
    assert.equal(safeNextPath(null), "/");
    assert.equal(safeNextPath(""), "/");
    assert.equal(safeNextPath("/team/1/members?tab=apps"), "/team/1/members?tab=apps");
    assert.equal(safeNextPath("//evil.example/steal"), "/");
    assert.equal(safeNextPath("https://evil.example/"), "/");
    assert.equal(safeNextPath("/\\evil.example"), "/");
    assert.equal(safeNextPath("/login?next=/"), "/");
    assert.equal(safeNextPath("/logout"), "/");
  });

  it("rate limits repeated failed login attempts", () => {
    const limiter = new LoginRateLimiter(3, 1_000);
    const now = 5_000;
    assert.equal(limiter.isBlocked("ip", now), false);
    limiter.recordFailure("ip", now);
    limiter.recordFailure("ip", now + 100);
    limiter.recordFailure("ip", now + 200);
    assert.equal(limiter.isBlocked("ip", now + 300), true);
    assert.equal(limiter.isBlocked("ip", now + 1_001), false);
    limiter.recordFailure("ip", now);
    limiter.recordFailure("ip", now + 100);
    limiter.reset("ip");
    assert.equal(limiter.isBlocked("ip", now + 200), false);
  });
});

describe("UI portal login (real server)", () => {
  it("refuses to boot when portal credentials are missing", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-auth-missing-"));
    const server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
      env: { TEAMS_UI_USERNAME: "", TEAMS_UI_PASSWORD: "" },
    });
    try {
      const result = await waitForExit(server);
      assert.notEqual(result.code, 0);
      assert.match(server.logs(), /TEAMS_UI_USERNAME/);
      assert.match(server.logs(), /TEAMS_UI_PASSWORD/);
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });

  it("requires login, sets an HttpOnly session cookie, and protects the portal", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-auth-e2e-"));
    const server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
    });
    const base = `http://127.0.0.1:${server.port}`;
    try {
      await waitForHealthy(server);

      // Health stays public; everything else is gated.
      const health = await fetch(`${base}/api/health`);
      assert.equal(health.status, 200);

      const root = await fetch(`${base}/`, { redirect: "manual" });
      assert.equal(root.status, 302);
      assert.equal(root.headers.get("location"), "/login?next=%2F");

      const appJs = await fetch(`${base}/app.js`, { redirect: "manual" });
      assert.equal(appJs.status, 302);
      assert.match(String(appJs.headers.get("location")), /^\/login\?next=/);

      const api = await fetch(`${base}/api/team/1/team-settings`, { redirect: "manual" });
      assert.equal(api.status, 401);
      const apiBody = (await api.json()) as { error?: string; code?: string };
      assert.equal(apiBody.code, "unauthenticated");

      const marketplace = await fetch(`${base}/marketplace/v1/apps`, { redirect: "manual" });
      assert.equal(marketplace.status, 401);

      // Webhooks keep their own bearer/provider auth instead of portal cookies.
      const webhook = await fetch(`${base}/api/webhooks/team/1/members/does-not-exist`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      assert.notEqual(webhook.status, 401);
      assert.notEqual(webhook.status, 302);

      const loginPage = await fetch(`${base}/login?next=%2Fteam%2F1%2Fmembers`);
      assert.equal(loginPage.status, 200);
      const loginHtml = await loginPage.text();
      assert.match(loginHtml, /name="username"/);
      assert.match(loginHtml, /name="password"/);
      assert.match(loginHtml, /name="next" value="\/team\/1\/members"/);

      // Wrong password is rejected without setting a cookie.
      const badLogin = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          username: TEST_UI_USERNAME,
          password: "wrong-password",
          next: "/team/1",
        }).toString(),
      });
      assert.equal(badLogin.status, 401);
      assert.equal(badLogin.headers.get("set-cookie"), null);
      assert.match(await badLogin.text(), /Incorrect username or password/);

      // Correct credentials redirect to the requested local path and set a hardened cookie.
      const goodLogin = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          username: TEST_UI_USERNAME,
          password: TEST_UI_PASSWORD,
          next: "/team/1/members?tab=apps",
        }).toString(),
      });
      assert.equal(goodLogin.status, 303);
      assert.equal(goodLogin.headers.get("location"), "/team/1/members?tab=apps");
      const setCookie = String(goodLogin.headers.get("set-cookie") || "");
      assert.match(setCookie, /^teams_ui_session=/);
      assert.match(setCookie, /HttpOnly/);
      assert.match(setCookie, /SameSite=Lax/);
      assert.match(setCookie, /Path=\//);
      assert.match(setCookie, /Max-Age=604800/);

      const cookie = await loginUi(server.port);
      const authedRoot = await fetch(`${base}/`, { headers: { cookie } });
      assert.equal(authedRoot.status, 200);
      assert.match(await authedRoot.text(), /id="app-loader"/);

      const authedApi = await fetch(`${base}/api/team/1/team-settings`, {
        headers: { cookie },
      });
      assert.equal(authedApi.status, 200);

      const authedAppJs = await fetch(`${base}/app.js`, { headers: { cookie } });
      assert.equal(authedAppJs.status, 200);
      assert.match(String(authedAppJs.headers.get("content-type")), /javascript/);

      const alreadySignedIn = await fetch(`${base}/login?next=%2Fteam%2F1`, {
        headers: { cookie },
        redirect: "manual",
      });
      assert.equal(alreadySignedIn.status, 302);
      assert.equal(alreadySignedIn.headers.get("location"), "/team/1");

      // Tampered tokens are rejected.
      const token = cookie.slice("teams_ui_session=".length);
      const replacement = token.endsWith("A") ? "B" : "A";
      const tampered = `teams_ui_session=${token.slice(0, -1)}${replacement}`;
      const tamperedRes = await fetch(`${base}/api/team/1/team-settings`, {
        headers: { cookie: tampered },
        redirect: "manual",
      });
      assert.equal(tamperedRes.status, 401);

      // Open redirects are ignored after login.
      const openRedirect = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          username: TEST_UI_USERNAME,
          password: TEST_UI_PASSWORD,
          next: "//evil.example/steal",
        }).toString(),
      });
      assert.equal(openRedirect.status, 303);
      assert.equal(openRedirect.headers.get("location"), "/");

      // Logout clears the cookie and returns to the login page.
      const logout = await fetch(`${base}/logout`, {
        method: "POST",
        headers: { cookie },
        redirect: "manual",
      });
      assert.equal(logout.status, 303);
      assert.equal(logout.headers.get("location"), "/login");
      assert.match(String(logout.headers.get("set-cookie") || ""), /Max-Age=0/);
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });
});

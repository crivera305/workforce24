import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  isPublicPortalPath,
  loadUiAuthConfig,
  LoginRateLimiter,
  safeNextPath,
  signAuthToken,
  verifyAuthToken,
} from "../ui/auth.js";
import { totpCode } from "../bot/lib/totp.js";
import {
  loginUi,
  startUiServer,
  TEST_UI_PASSWORD,
  TEST_UI_USERNAME,
  waitForExit,
  waitForHealthy,
} from "./ui-server-support.js";
import { createSoftwareAuthenticator } from "./webauthn-authenticator.js";

function cookieHeaderFrom(res: Response): string {
  const setCookies =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : [res.headers.get("set-cookie") ?? ""];
  return setCookies
    .map((value) => value.split(";")[0].trim())
    .filter(Boolean)
    .join("; ");
}

function extractChallenge(html: string): string {
  const match = html.match(/name="challenge" value="([^"]+)"/);
  assert.ok(match, "MFA page should contain a signed challenge token");
  return match[1];
}

function rawGet(
  port: number,
  path: string,
  headers: Record<string, string>,
): Promise<{ status: number; body: string }> {
  return new Promise((resolveResponse, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method: "GET", headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolveResponse({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

describe("UI auth config and signed tokens", () => {
  it("refuses to load without bootstrap credentials and validates timeouts", () => {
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
    assert.throws(
      () =>
        loadUiAuthConfig({
          TEAMS_UI_USERNAME: "admin",
          TEAMS_UI_PASSWORD: "secret",
          TEAMS_UI_IDLE_TIMEOUT_MINUTES: "0",
        }),
      /TEAMS_UI_IDLE_TIMEOUT_MINUTES/,
    );
  });

  it("uses secure session defaults and parses overrides", () => {
    const defaults = loadUiAuthConfig({
      TEAMS_UI_USERNAME: "admin",
      TEAMS_UI_PASSWORD: "secret",
    });
    assert.equal(defaults.sessionTtlMs, 12 * 60 * 60 * 1000);
    assert.equal(defaults.idleTimeoutMs, 30 * 60 * 1000);
    assert.equal(defaults.cookieSecure, false);
    assert.equal(defaults.resetBootstrapAdmin, false);

    const custom = loadUiAuthConfig({
      TEAMS_UI_USERNAME: "admin",
      TEAMS_UI_PASSWORD: "secret",
      TEAMS_UI_SESSION_TTL_HOURS: "2",
      TEAMS_UI_IDLE_TIMEOUT_MINUTES: "15",
      TEAMS_UI_COOKIE_SECURE: "1",
      TEAMS_UI_REQUIRE_HTTPS: "true",
      TEAMS_UI_BOOTSTRAP_RESET: "1",
      TEAMS_REQUIRE_MFA_FOR_ADMINS: "true",
      TEAMS_MFA_ENROLLMENT_BREAK_GLASS: "1",
    });
    assert.equal(custom.sessionTtlMs, 2 * 60 * 60 * 1000);
    assert.equal(custom.idleTimeoutMs, 15 * 60 * 1000);
    assert.equal(custom.cookieSecure, true);
    assert.equal(custom.requireHttps, true);
    assert.equal(custom.resetBootstrapAdmin, true);
    assert.equal(custom.requireMfaForAdmins, true);
    assert.equal(custom.mfaEnrollmentBreakGlass, true);
    assert.equal(defaults.requireMfaForAdmins, false);
    assert.equal(defaults.mfaEnrollmentBreakGlass, false);
  });

  it("signs short-lived tokens, rejects tampering, wrong type, and expiry", () => {
    const config = loadUiAuthConfig({
      TEAMS_UI_USERNAME: "admin",
      TEAMS_UI_PASSWORD: "secret",
    });
    const now = 1_700_000_000_000;
    const token = signAuthToken(config, { typ: "mfa", uid: "u1", exp: now + 60_000 });
    assert.equal(verifyAuthToken(config, token, "mfa", now)?.uid, "u1");
    assert.equal(verifyAuthToken(config, `${token.slice(0, -1)}A`, "mfa", now), null);
    assert.equal(verifyAuthToken(config, token, "oidc_state", now), null);
    assert.equal(verifyAuthToken(config, token, "mfa", now + 60_001), null);
    const otherConfig = loadUiAuthConfig({
      TEAMS_UI_USERNAME: "admin",
      TEAMS_UI_PASSWORD: "different-password",
    });
    assert.equal(verifyAuthToken(otherConfig, token, "mfa", now), null);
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

  it("serves the marketing landing page publicly without exposing the portal shell", () => {
    assert.equal(isPublicPortalPath("/"), true);
    assert.equal(isPublicPortalPath("/landing"), true);
    assert.equal(isPublicPortalPath("/landing/"), true);
    assert.equal(isPublicPortalPath("/landing.html"), true);
    assert.equal(isPublicPortalPath("/landing/landing.css"), true);
    assert.equal(isPublicPortalPath("/landing/landing.js"), true);
    assert.equal(isPublicPortalPath("/landing/unknown"), true);
    assert.equal(isPublicPortalPath("/vs/sintra"), true);
    assert.equal(isPublicPortalPath("/vs/sintra/"), true);
    assert.equal(isPublicPortalPath("/vs/sintra.html"), true);
    assert.equal(isPublicPortalPath("/vs/sintra/other"), false);
    assert.equal(isPublicPortalPath("/framework"), true);
    assert.equal(isPublicPortalPath("/framework/"), true);
    assert.equal(isPublicPortalPath("/framework.html"), true);
    assert.equal(isPublicPortalPath("/framework/other"), false);
    assert.equal(isPublicPortalPath("/install.sh"), true);
    assert.equal(isPublicPortalPath("/install/source.tar.gz"), true);
    assert.equal(isPublicPortalPath("/login/mfa"), true);
    assert.equal(isPublicPortalPath("/auth/oidc/login"), true);
    assert.equal(isPublicPortalPath("/auth/oidc/callback"), true);
    assert.equal(isPublicPortalPath("/app.js"), false);
    assert.equal(isPublicPortalPath("/styles.css"), false);
    assert.equal(isPublicPortalPath("/index.html"), false);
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

describe("UI portal login and sessions (real server)", () => {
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

  it("requires login, sets a hardened cookie, and revokes sessions on logout", async () => {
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

      // Signed-out visitors get the public landing page at `/`; the portal shell,
      // its JS bundle, and every API stay gated.
      const root = await fetch(`${base}/`, { redirect: "manual" });
      assert.equal(root.status, 200);
      assert.match(String(root.headers.get("content-type")), /text\/html/);
      const landingHtml = await root.text();
      assert.match(landingHtml, /id="hero-title"/);
      assert.match(landingHtml, /Workforce24/);
      const landingSwitch = landingHtml.match(/<nav class="product-switch"[\s\S]*?<\/nav>/)?.[0] ?? "";
      assert.match(landingSwitch, /href="http:\/\/agents\.localhost"[^>]*>[\s\S]*?#ic-spark[\s\S]*?Agents/);
      assert.match(landingSwitch, /href="\/"[^>]*aria-current="page"[^>]*>[\s\S]*?#ic-users[\s\S]*?Teams/);
      assert.match(
        landingHtml,
        /<a class="brand" href="http:\/\/workforce\.localhost" aria-label="Workforce24 home">/,
        "landing brand links to the local Workforce24 site",
      );
      assert.match(
        landingHtml,
        /curl -fsSL http:\/\/teams\.localhost\/install\.sh \| sh/,
        "landing install command uses the local Teams reference",
      );
      assert.match(
        landingHtml,
        /<span class="hero-app-address">teams\.localhost\/workflows\/bug-ticket-triage<\/span>/,
        "landing hero address uses the local Teams reference",
      );
      const landingMobileNav = landingHtml.match(/<nav class="mobile-nav"[\s\S]*?<\/nav>/)?.[0] ?? "";
      assert.match(
        landingMobileNav,
        /href="http:\/\/agents\.localhost"[^>]*>[\s\S]*?#ic-spark[\s\S]*?Agents/,
        "Teams mobile menu matches the header product icon for Agents",
      );
      assert.match(
        landingMobileNav,
        /href="\/"[^>]*aria-current="page"[^>]*>[\s\S]*?#ic-users[\s\S]*?Teams/,
        "Teams mobile menu matches the header product icon for Teams",
      );
      assert.match(landingHtml, /\/landing\/landing\.css/);
      assert.match(landingHtml, /\/landing\/landing\.js/);
      assert.match(landingHtml, /<html lang="en" data-color-scheme="dark">/);
      assert.doesNotMatch(landingHtml, /theme-toggle|theme\.js|data-theme-pref/);
      const brandFonts = [
        "/landing/fonts/Inter-var.woff2",
        "/landing/fonts/InstrumentSerif-400.woff2",
        "/landing/fonts/InstrumentSerif-400-italic.woff2",
        "/landing/fonts/JetBrainsMono-var.woff2",
      ];
      assert.doesNotMatch(landingHtml, /fonts\.googleapis|fonts\.gstatic/);
      for (const font of brandFonts) {
        assert.ok(landingHtml.includes(`rel="preload" href="${font}"`), `landing should preload ${font}`);
      }
      assert.match(String(root.headers.get("content-security-policy")), /script-src 'self'/);
      assert.doesNotMatch(landingHtml, /id="app-loader"/);

      const landingRoute = await fetch(`${base}/landing`, { redirect: "manual" });
      assert.equal(landingRoute.status, 200);
      assert.match(await landingRoute.text(), /id="hero-title"/);

      const compareRoute = await fetch(`${base}/vs/sintra`, { redirect: "manual" });
      assert.equal(compareRoute.status, 200);
      assert.match(String(compareRoute.headers.get("content-type")), /text\/html/);
      const compareHtml = await compareRoute.text();
      assert.match(compareHtml, /id="hero-title"/);
      assert.match(compareHtml, /Sintra AI/);
      const compareSwitch = compareHtml.match(/<nav class="product-switch"[\s\S]*?<\/nav>/)?.[0] ?? "";
      assert.match(compareSwitch, /href="http:\/\/agents\.localhost"[^>]*>[\s\S]*?#ic-spark[\s\S]*?Agents/);
      assert.match(compareSwitch, /href="\/"[^>]*aria-current="page"[^>]*>[\s\S]*?#ic-users[\s\S]*?Teams/);
      const compareMobileNav = compareHtml.match(/<nav class="mobile-nav"[\s\S]*?<\/nav>/)?.[0] ?? "";
      assert.match(compareMobileNav, /href="http:\/\/agents\.localhost"[^>]*>[\s\S]*?#ic-spark[\s\S]*?Agents/);
      assert.match(compareMobileNav, /href="\/"[^>]*aria-current="page"[^>]*>[\s\S]*?#ic-users[\s\S]*?Teams/);
      assert.match(compareHtml, /\/landing\/compare\.css/);
      assert.match(compareHtml, /<html lang="en" data-color-scheme="dark">/);
      assert.doesNotMatch(compareHtml, /theme-toggle|theme\.js|data-theme-pref/);
      assert.doesNotMatch(compareHtml, /fonts\.googleapis|fonts\.gstatic/);
      for (const font of brandFonts) {
        assert.ok(compareHtml.includes(`rel="preload" href="${font}"`), `compare page should preload ${font}`);
      }
      assert.match(String(compareRoute.headers.get("content-security-policy")), /script-src 'self'/);
      assert.doesNotMatch(compareHtml, /id="app-loader"/);
      assert.equal((await fetch(`${base}/vs/sintra/`, { redirect: "manual" })).status, 200);

      const frameworkRoute = await fetch(`${base}/framework`, { redirect: "manual" });
      assert.equal(frameworkRoute.status, 200);
      assert.match(String(frameworkRoute.headers.get("content-type")), /text\/html/);
      const frameworkHtml = await frameworkRoute.text();
      assert.match(frameworkHtml, /id="hero-title"/);
      assert.match(frameworkHtml, /Multiplayer AI Teams Framework/);
      assert.match(frameworkHtml, /Framed in files you own/);
      assert.match(frameworkHtml, /id="vs-crewai"/);
      const frameworkSwitch = frameworkHtml.match(/<nav class="product-switch"[\s\S]*?<\/nav>/)?.[0] ?? "";
      assert.match(frameworkSwitch, /href="http:\/\/agents\.localhost"[^>]*>[\s\S]*?#ic-spark[\s\S]*?Agents/);
      assert.match(frameworkSwitch, /href="\/"[^>]*aria-current="page"[^>]*>[\s\S]*?#ic-users[\s\S]*?Teams/);
      const frameworkMobileNav = frameworkHtml.match(/<nav class="mobile-nav"[\s\S]*?<\/nav>/)?.[0] ?? "";
      assert.match(frameworkMobileNav, /href="http:\/\/agents\.localhost"[^>]*>[\s\S]*?#ic-spark[\s\S]*?Agents/);
      assert.match(frameworkMobileNav, /href="\/"[^>]*aria-current="page"[^>]*>[\s\S]*?#ic-users[\s\S]*?Teams/);
      assert.match(frameworkHtml, /\/landing\/framework\.css/);
      assert.match(frameworkHtml, /\/landing\/landing\.js/);
      assert.match(frameworkHtml, /<span id="copy-label">Copy file<\/span>/);
      assert.match(frameworkHtml, /Everything around the model is already built/);
      assert.match(frameworkHtml, /Choose Teams when/);
      assert.match(frameworkHtml, /Choose CrewAI when/);
      assert.match(frameworkHtml, /<html lang="en" data-color-scheme="dark">/);
      assert.doesNotMatch(frameworkHtml, /theme-toggle|theme\.js|data-theme-pref/);
      assert.doesNotMatch(frameworkHtml, /fonts\.googleapis|fonts\.gstatic/);
      for (const font of brandFonts) {
        assert.ok(frameworkHtml.includes(`rel="preload" href="${font}"`), `framework page should preload ${font}`);
      }
      assert.match(String(frameworkRoute.headers.get("content-security-policy")), /script-src 'self'/);
      assert.doesNotMatch(frameworkHtml, /id="app-loader"/);
      assert.match(
        frameworkHtml,
        /curl -fsSL http:\/\/teams\.localhost\/install\.sh \| sh/,
        "framework install command uses the local Teams reference",
      );
      assert.equal((await fetch(`${base}/framework/`, { redirect: "manual" })).status, 200);
      assert.equal((await fetch(`${base}/framework.html`, { redirect: "manual" })).status, 200);

      // Deployed hostnames render the deployed cross-product references.
      const deployedHeaders = {
        host: "teams.workforce24.dev",
        "x-forwarded-proto": "https",
      };
      const deployedLanding = await rawGet(server.port, "/", deployedHeaders);
      assert.equal(deployedLanding.status, 200);
      assert.match(
        deployedLanding.body,
        /<a class="brand" href="https:\/\/workforce24\.dev" aria-label="Workforce24 home">/,
        "deployed landing brand links to workforce24.dev",
      );
      assert.match(
        deployedLanding.body,
        /href="https:\/\/agents\.workforce24\.dev"[\s\S]*?#ic-spark[\s\S]*?Agents/,
        "deployed landing Agents switch links to agents.workforce24.dev",
      );
      assert.match(
        deployedLanding.body,
        /curl -fsSL https:\/\/teams\.workforce24\.dev\/install\.sh \| sh/,
        "deployed landing install command uses the deployed Teams reference",
      );
      assert.match(
        deployedLanding.body,
        /<span class="hero-app-address">teams\.workforce24\.dev\/workflows\/bug-ticket-triage<\/span>/,
        "deployed landing hero address uses the deployed Teams reference",
      );
      assert.doesNotMatch(deployedLanding.body, /(?:workforce|agents|teams)\.localhost/);

      const deployedLogin = await rawGet(server.port, "/login", deployedHeaders);
      assert.equal(deployedLogin.status, 200);
      assert.match(deployedLogin.body, /href="https:\/\/workforce24\.dev"/, "login brand/back links point to workforce24.dev");
      assert.match(deployedLogin.body, /href="https:\/\/agents\.workforce24\.dev"/, "login Agents switch points to agents.workforce24.dev");
      assert.doesNotMatch(deployedLogin.body, /(?:workforce|agents|teams)\.localhost/);

      const compareCss = await fetch(`${base}/landing/compare.css`);
      assert.equal(compareCss.status, 200);
      assert.match(String(compareCss.headers.get("content-type")), /text\/css/);

      const landingCss = await fetch(`${base}/landing/landing.css`);
      assert.equal(landingCss.status, 200);
      assert.match(String(landingCss.headers.get("content-type")), /text\/css/);

      const landingJs = await fetch(`${base}/landing/landing.js`);
      assert.equal(landingJs.status, 200);
      assert.match(String(landingJs.headers.get("content-type")), /javascript/);

      const themeCss = await fetch(`${base}/landing/theme.css`);
      assert.equal(themeCss.status, 200);
      const themeText = await themeCss.text();
      assert.doesNotMatch(themeText, /font-display:\s*swap/);
      assert.equal((themeText.match(/^\s*font-display:\s*block;/gm) ?? []).length, 4);
      for (const font of brandFonts) {
        const res = await fetch(`${base}${font}`);
        assert.equal(res.status, 200, `${font} should be served`);
        assert.match(String(res.headers.get("content-type")), /^font\/woff2/);
        assert.match(String(res.headers.get("cache-control")), /max-age=31536000/);
        await res.arrayBuffer();
      }

      const landingMissing = await fetch(`${base}/landing/unknown`);
      assert.equal(landingMissing.status, 404);

      const installScript = await fetch(`${base}/install.sh`, { redirect: "manual" });
      assert.equal(installScript.status, 200);
      assert.match(String(installScript.headers.get("content-type")), /shellscript/);
      const installBody = await installScript.text();
      assert.match(installBody, /WORKFORCE24_SOURCE_URL/);
      assert.ok(
        installBody.includes(
          `WORKFORCE24_SOURCE_URL="\${WORKFORCE24_SOURCE_URL:-${base}/install/source.tar.gz}"`,
        ),
      );
      assert.match(installBody, /__WORKFORCE24_SOURCE_URL__/, "keeps the sentinel case pattern");

      const sourceArchive = await fetch(`${base}/install/source.tar.gz`, {
        method: "HEAD",
        redirect: "manual",
      });
      assert.equal(sourceArchive.status, 200);
      assert.match(String(sourceArchive.headers.get("content-type")), /application\/gzip/);

      const indexHtml = await fetch(`${base}/index.html`, { redirect: "manual" });
      assert.equal(indexHtml.status, 302);
      assert.equal(indexHtml.headers.get("location"), "/login?next=%2Findex.html");

      const appJs = await fetch(`${base}/app.js`, { redirect: "manual" });
      assert.equal(appJs.status, 302);
      assert.match(String(appJs.headers.get("location")), /^\/login\?next=/);

      const api = await fetch(`${base}/api/team/1/team-settings`, { redirect: "manual" });
      assert.equal(api.status, 401);
      const apiBody = (await api.json()) as { error?: string; code?: string };
      assert.equal(apiBody.code, "unauthenticated");

      const marketplace = await fetch(`${base}/marketplace/v1/apps`, { redirect: "manual" });
      assert.equal(marketplace.status, 401);

      // Webhooks use their own bearer/provider auth and fail closed instead of
      // redirecting to the login page.
      const webhook = await fetch(`${base}/api/webhooks/team/1/members/does-not-exist`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      assert.equal(webhook.status, 401);
      assert.equal(webhook.headers.get("location"), null);
      const webhookBody = (await webhook.json()) as { code?: string };
      assert.equal(webhookBody.code, "webhook_auth_not_configured");

      const loginPage = await fetch(`${base}/login?next=%2Fteam%2F1%2Fmembers`);
      assert.equal(loginPage.status, 200);
      const loginHtml = await loginPage.text();
      assert.match(loginHtml, /name="username"/);
      assert.match(loginHtml, /name="password"/);
      assert.match(loginHtml, /name="next" value="\/team\/1\/members"/);
      assert.match(loginHtml, /<html lang="en" data-color-scheme="dark">/);
      assert.match(loginHtml, /href="http:\/\/workforce\.localhost"/, "login brand/back links point to the local Workforce24 site");
      assert.match(loginHtml, /href="http:\/\/agents\.localhost"/, "login Agents switch points to local Agents");
      assert.doesNotMatch(loginHtml, /theme-toggle|theme\.js|data-theme-pref/);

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
      assert.match(setCookie, /Max-Age=43200/);

      const cookie = cookieHeaderFrom(goodLogin);
      const authedRoot = await fetch(`${base}/`, { headers: { cookie } });
      assert.equal(authedRoot.status, 200);
      const authedRootHtml = await authedRoot.text();
      assert.match(authedRootHtml, /id="app-loader"/);
      assert.match(
        authedRootHtml,
        /<a class="hs-brand" href="http:\/\/workforce\.localhost" aria-label="Workforce24 home">\s*<span class="hs-brand-text">Workforce24<\/span>/,
        "Teams app top bar uses the Workforce24 wordmark",
      );
      const appSwitch = authedRootHtml.match(/<nav class="hs-product-switch"[\s\S]*?<\/nav>/)?.[0] ?? "";
      assert.match(
        appSwitch,
        /href="http:\/\/agents\.localhost"[^>]*>[\s\S]*?<path[^>]*>[\s\S]*?<\/svg>\s*Agents/,
        "Teams app top bar shows the spark icon before Agents",
      );
      assert.match(
        appSwitch,
        /href="\/"[^>]*aria-current="page"[^>]*>[\s\S]*?<circle[^>]*>[\s\S]*?<\/svg>\s*Teams/,
        "Teams app top bar shows the users icon before Teams",
      );

      const authedApi = await fetch(`${base}/api/team/1/team-settings`, {
        headers: { cookie },
      });
      assert.equal(authedApi.status, 200);

      const me = await fetch(`${base}/api/auth/me`, { headers: { cookie } });
      assert.equal(me.status, 200);
      const meBody = (await me.json()) as { user?: { username?: string; role?: string } };
      assert.equal(meBody.user?.username, TEST_UI_USERNAME);
      assert.equal(meBody.user?.role, "team_admin");
      assert.equal(JSON.stringify(meBody).includes("password_hash"), false);

      const authedAppJs = await fetch(`${base}/app.js`, { headers: { cookie } });
      assert.equal(authedAppJs.status, 200);
      assert.match(String(authedAppJs.headers.get("content-type")), /javascript/);

      const deployedApp = await rawGet(server.port, "/", {
        cookie,
        host: "teams.workforce24.dev",
        "x-forwarded-proto": "https",
      });
      assert.equal(deployedApp.status, 200);
      assert.match(deployedApp.body, /<a class="hs-brand" href="https:\/\/workforce24\.dev"/, "deployed app brand links to workforce24.dev");
      assert.match(deployedApp.body, /href="https:\/\/agents\.workforce24\.dev"[\s\S]*?Agents/, "deployed app Agents switch links to agents.workforce24.dev");
      assert.doesNotMatch(deployedApp.body, /(?:workforce|agents|teams)\.localhost/);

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

      // Logout clears the cookie, revokes the session server-side, and returns to login.
      const logout = await fetch(`${base}/logout`, {
        method: "POST",
        headers: { cookie },
        redirect: "manual",
      });
      assert.equal(logout.status, 303);
      assert.equal(logout.headers.get("location"), "/login");
      assert.match(String(logout.headers.get("set-cookie") || ""), /Max-Age=0/);
      const afterLogout = await fetch(`${base}/api/auth/me`, { headers: { cookie } });
      assert.equal(afterLogout.status, 401);
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });

  it("enforces per-user RBAC, live role changes, and session revocation", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-auth-rbac-"));
    const server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
    });
    const base = `http://127.0.0.1:${server.port}`;
    const adminCookie = async () => loginUi(server.port);
    try {
      await waitForHealthy(server);
      const admin = await adminCookie();

      const createdRes = await fetch(`${base}/api/auth/users`, {
        method: "POST",
        headers: { cookie: admin, "content-type": "application/json" },
        body: JSON.stringify({
          username: "engineer",
          name: "Engineer",
          email: "engineer@example.com",
          password: "member-password-123",
          role: "member",
          team_id: "1",
        }),
      });
      assert.equal(createdRes.status, 201);
      const created = (await createdRes.json()) as {
        user: {
          id: string;
          username: string;
          role: string;
          mfa_enabled: boolean;
          teams: Array<{ team_id: string; role: string }>;
        };
      };
      assert.equal(created.user.username, "engineer");
      assert.equal(created.user.role, "member");
      assert.deepEqual(created.user.teams, [{ team_id: "1", role: "member" }]);
      assert.equal(JSON.stringify(created).includes("password_hash"), false);

      const member = await loginUi(server.port, "engineer", "member-password-123");
      const memberMe = (await (await fetch(`${base}/api/auth/me`, { headers: { cookie: member } })).json()) as {
        user: { role: string };
      };
      assert.equal(memberMe.user.role, "member");

      // Members can read workspace data and use runtime actions.
      assert.equal(
        (await fetch(`${base}/api/team/1/members`, { headers: { cookie: member } })).status,
        200,
      );
      assert.equal(
        (await fetch(`${base}/api/team/1/team-settings`, { headers: { cookie: member } })).status,
        200,
      );
      const memberTts = await fetch(`${base}/api/team/1/tts`, {
        method: "POST",
        headers: { cookie: member, "content-type": "application/json" },
        body: JSON.stringify({ text: "" }),
      });
      assert.equal(memberTts.status, 400); // allowed route, validation error

      // Admin-only reads and mutations are denied.
      for (const [method, path, body] of [
        ["PATCH", "/api/team/1/team-settings", JSON.stringify({ name: "Nope" })],
        ["GET", "/api/team/1/team-settings/files", undefined],
        ["GET", "/api/team/1/team-settings/export", undefined],
        ["GET", "/api/auth/users", undefined],
        ["POST", "/api/team-settings/users", JSON.stringify({ name: "x", email: "x@y.co" })],
        [
          "POST",
          "/api/team/1/team-settings/users",
          JSON.stringify({ username: "nope", password: "member-password-123" }),
        ],
        ["POST", "/api/team/1/workflows", JSON.stringify({ name: "Slack: Nope" })],
        ["POST", "/api/team/1/members", JSON.stringify({ name: "Nope" })],
      ] as Array<[string, string, string | undefined]>) {
        const res = await fetch(`${base}${path}`, {
          method,
          headers: {
            cookie: member,
            ...(body ? { "content-type": "application/json" } : {}),
          },
          ...(body ? { body } : {}),
        });
        assert.equal(res.status, 403, `${method} ${path} should be forbidden for members`);
        assert.equal(((await res.json()) as { code?: string }).code, "forbidden");
      }

      // Role changes take effect immediately on existing sessions.
      const promote = await fetch(`${base}/api/auth/users/${created.user.id}`, {
        method: "PATCH",
        headers: { cookie: admin, "content-type": "application/json" },
        body: JSON.stringify({ role: "team_admin" }),
      });
      assert.equal(promote.status, 200);
      assert.equal(
        (await fetch(`${base}/api/team/1/team-settings/files`, { headers: { cookie: member } }))
          .status,
        200,
      );

      // Disabling an account revokes its sessions immediately.
      const demoteAndDisable = await fetch(`${base}/api/auth/users/${created.user.id}`, {
        method: "PATCH",
        headers: { cookie: admin, "content-type": "application/json" },
        body: JSON.stringify({ role: "member", disabled: true }),
      });
      assert.equal(demoteAndDisable.status, 200);
      assert.equal(
        (await fetch(`${base}/api/auth/me`, { headers: { cookie: member } })).status,
        401,
      );
      const disabledLogin = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          username: "engineer",
          password: "member-password-123",
        }).toString(),
      });
      assert.equal(disabledLogin.status, 401);

      // The last active admin cannot be demoted or deleted, and self-delete is refused.
      const adminMe = (await (await fetch(`${base}/api/auth/me`, { headers: { cookie: admin } })).json()) as {
        user: { id: string };
      };
      const demoteSelf = await fetch(`${base}/api/auth/users/${adminMe.user.id}`, {
        method: "PATCH",
        headers: { cookie: admin, "content-type": "application/json" },
        body: JSON.stringify({ role: "member" }),
      });
      assert.equal(demoteSelf.status, 400);
      const deleteSelf = await fetch(`${base}/api/auth/users/${adminMe.user.id}`, {
        method: "DELETE",
        headers: { cookie: admin },
      });
      assert.equal(deleteSelf.status, 400);

      // Deleting a user revokes their sessions.
      const second = (await (
        await fetch(`${base}/api/auth/users`, {
          method: "POST",
          headers: { cookie: admin, "content-type": "application/json" },
          body: JSON.stringify({
            username: "temp-user",
            password: "temp-password-123",
            role: "member",
          }),
        })
      ).json()) as { user: { id: string } };
      const tempCookie = await loginUi(server.port, "temp-user", "temp-password-123");
      assert.equal(
        (await fetch(`${base}/api/auth/me`, { headers: { cookie: tempCookie } })).status,
        200,
      );
      const deleteTemp = await fetch(`${base}/api/auth/users/${second.user.id}`, {
        method: "DELETE",
        headers: { cookie: admin },
      });
      assert.equal(deleteTemp.status, 200);
      assert.equal(
        (await fetch(`${base}/api/auth/me`, { headers: { cookie: tempCookie } })).status,
        401,
      );

      // Legacy team-scoped user management routes remain supported for existing clients.
      const legacyCreateRes = await fetch(`${base}/api/team/1/team-settings/users`, {
        method: "POST",
        headers: { cookie: admin, "content-type": "application/json" },
        body: JSON.stringify({
          username: "legacy-user",
          name: "Legacy User",
          email: "legacy@example.com",
          password: "legacy-password-123",
          role: "member",
        }),
      });
      assert.equal(legacyCreateRes.status, 201);
      const legacyUser = (await legacyCreateRes.json()) as { user: { id: string } };
      const legacyDisable = await fetch(
        `${base}/api/team/1/team-settings/users/${legacyUser.user.id}`,
        {
          method: "PATCH",
          headers: { cookie: admin, "content-type": "application/json" },
          body: JSON.stringify({ disabled: true }),
        },
      );
      assert.equal(legacyDisable.status, 200);
      const legacyDelete = await fetch(
        `${base}/api/team/1/team-settings/users/${legacyUser.user.id}`,
        {
          method: "DELETE",
          headers: { cookie: admin },
        },
      );
      assert.equal(legacyDelete.status, 200);
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });

  it("isolates portal users and team admins to the teams they belong to", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-auth-isolation-"));
    const server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
    });
    const base = `http://127.0.0.1:${server.port}`;
    try {
      await waitForHealthy(server);
      const superAdmin = await loginUi(server.port);

      // Platform admin lists every team; a team admin only lists their own.
      const allTeams = (await (
        await fetch(`${base}/api/team`, { headers: { cookie: superAdmin } })
      ).json()) as { teams: Array<{ id: string }>; default: string | null };
      assert.ok(allTeams.teams.some((team) => team.id === "1"));
      assert.ok(allTeams.teams.some((team) => team.id === "builderall"));

      // Create a team_admin and a member inside team 1 only.
      const teamAdminCreate = await fetch(`${base}/api/team/1/team-settings/users`, {
        method: "POST",
        headers: { cookie: superAdmin, "content-type": "application/json" },
        body: JSON.stringify({
          username: "team-one-admin",
          name: "Team One Admin",
          email: "team-one-admin@example.com",
          password: "team-one-admin-pass",
          role: "team_admin",
        }),
      });
      assert.equal(teamAdminCreate.status, 201);
      const teamAdminUser = (await teamAdminCreate.json()) as {
        user: { id: string; role: string; teams: Array<{ team_id: string; role: string }> };
      };
      assert.equal(teamAdminUser.user.role, "team_admin");
      assert.deepEqual(teamAdminUser.user.teams, [{ team_id: "1", role: "team_admin" }]);

      const memberCreate = await fetch(`${base}/api/team/1/team-settings/users`, {
        method: "POST",
        headers: { cookie: superAdmin, "content-type": "application/json" },
        body: JSON.stringify({
          username: "team-one-member",
          name: "Team One Member",
          email: "team-one-member@example.com",
          password: "team-one-member-pass",
          role: "member",
        }),
      });
      assert.equal(memberCreate.status, 201);
      const memberUser = (await memberCreate.json()) as { user: { id: string } };

      // Another team member created directly in builderall.
      const builderMemberCreate = await fetch(`${base}/api/team/builderall/team-settings/users`, {
        method: "POST",
        headers: { cookie: superAdmin, "content-type": "application/json" },
        body: JSON.stringify({
          username: "builder-member",
          name: "Builder Member",
          email: "builder-member@example.com",
          password: "builder-member-pass",
          role: "member",
        }),
      });
      assert.equal(builderMemberCreate.status, 201);

      // Duplicate usernames across teams are rejected instead of linking tenants.
      const crossTeamDuplicate = await fetch(`${base}/api/team/builderall/team-settings/users`, {
        method: "POST",
        headers: { cookie: superAdmin, "content-type": "application/json" },
        body: JSON.stringify({
          username: "team-one-member",
          name: "Copycat",
          email: "copycat@example.com",
          password: "copycat-member-pass",
          role: "member",
        }),
      });
      assert.equal(crossTeamDuplicate.status, 409);

      const member = await loginUi(server.port, "team-one-member", "team-one-member-pass");
      const memberMe = (await (
        await fetch(`${base}/api/auth/me`, { headers: { cookie: member } })
      ).json()) as {
        user: { role: string; super_admin: boolean; teams: Array<{ team_id: string }> };
      };
      assert.equal(memberMe.user.role, "member");
      assert.equal(memberMe.user.super_admin, false);
      assert.deepEqual(memberMe.user.teams.map((team) => team.team_id), ["1"]);

      // Member can use team 1 but is blocked from every other team.
      assert.equal(
        (await fetch(`${base}/api/team/1/members`, { headers: { cookie: member } })).status,
        200,
      );
      for (const path of [
        "/api/team/builderall/members",
        "/api/team/builderall/team-settings",
        "/api/team/builderall/team-settings/users",
        "/api/team/builderall/workflows",
      ]) {
        const res = await fetch(`${base}${path}`, { headers: { cookie: member } });
        assert.equal(res.status, 403, `${path} should be forbidden outside the member's team`);
        assert.equal(((await res.json()) as { code?: string }).code, "team_forbidden");
      }
      const teamsForMember = (await (
        await fetch(`${base}/api/team`, { headers: { cookie: member } })
      ).json()) as { teams: Array<{ id: string }>; default: string | null };
      assert.deepEqual(teamsForMember.teams.map((team) => team.id), ["1"]);
      assert.equal(teamsForMember.default, "1");

      // Team admin can manage team 1 users only.
      const teamAdmin = await loginUi(server.port, "team-one-admin", "team-one-admin-pass");
      const adminTeams = (await (
        await fetch(`${base}/api/team`, { headers: { cookie: teamAdmin } })
      ).json()) as { teams: Array<{ id: string }> };
      assert.deepEqual(adminTeams.teams.map((team) => team.id), ["1"]);

      const teamUsersRes = await fetch(`${base}/api/team/1/team-settings/users`, {
        headers: { cookie: teamAdmin },
      });
      assert.equal(teamUsersRes.status, 200);
      const teamUsers = (await teamUsersRes.json()) as {
        users: Array<{ username: string; teams: Array<{ team_id: string; role: string }> }>;
      };
      const usernames = teamUsers.users.map((user) => user.username).sort();
      assert.deepEqual(usernames, ["team-one-admin", "team-one-member"]);
      // Team-scoped responses never leak memberships in other teams.
      for (const user of teamUsers.users) {
        assert.deepEqual(
          [...new Set(user.teams.map((membership) => membership.team_id))],
          ["1"],
        );
      }

      const teamSettingsForAdmin = (await (
        await fetch(`${base}/api/team/1/team-settings`, { headers: { cookie: teamAdmin } })
      ).json()) as { users: Array<{ username: string }> };
      assert.deepEqual(
        teamSettingsForAdmin.users.map((user) => user.username).sort(),
        ["team-one-admin", "team-one-member"],
      );

      // Cross-team admin actions are blocked before touching the other team.
      for (const [method, path, body] of [
        ["GET", "/api/team/builderall/team-settings/users", undefined],
        ["POST", "/api/team/builderall/team-settings/users", JSON.stringify({
          username: "nope",
          name: "Nope",
          email: "nope@example.com",
          password: "nope-password-123",
          role: "member",
        })],
        ["PATCH", `/api/team/builderall/team-settings/users/${teamAdminUser.user.id}`, JSON.stringify({ role: "member" })],
        ["DELETE", "/api/team/builderall", undefined],
      ] as Array<[string, string, string | undefined]>) {
        const res = await fetch(`${base}${path}`, {
          method,
          headers: {
            cookie: teamAdmin,
            ...(body ? { "content-type": "application/json" } : {}),
          },
          ...(body ? { body } : {}),
        });
        assert.equal(res.status, 403, `${method} ${path} should be forbidden across teams`);
      }

      // Platform-level controls remain super-admin only.
      for (const [method, path, body] of [
        ["GET", "/api/auth/users", undefined],
        ["POST", "/api/auth/users", JSON.stringify({
          username: "nope",
          password: "nope-password-123",
        })],
        ["POST", "/api/team", JSON.stringify({ id: "nope-team", name: "Nope" })],
        ["DELETE", "/api/team/1", undefined],
        ["POST", "/api/catalog/apps", JSON.stringify({ id: "nope", name: "Nope" })],
      ] as Array<[string, string, string | undefined]>) {
        const res = await fetch(`${base}${path}`, {
          method,
          headers: {
            cookie: teamAdmin,
            ...(body ? { "content-type": "application/json" } : {}),
          },
          ...(body ? { body } : {}),
        });
        assert.equal(res.status, 403, `${method} ${path} should be forbidden for team admins`);
      }

      // Team-scoped user management only sees/mutates members of that team.
      const otherTeamUser = (await (
        await fetch(`${base}/api/team/builderall/team-settings/users`, {
          headers: { cookie: superAdmin },
        })
      ).json()) as { users: Array<{ id: string; username: string }> };
      const builderTarget = otherTeamUser.users.find(
        (user) => user.username === "builder-member",
      );
      assert.ok(builderTarget);
      const crossTeamPatch = await fetch(
        `${base}/api/team/1/team-settings/users/${builderTarget.id}`,
        {
          method: "PATCH",
          headers: { cookie: teamAdmin, "content-type": "application/json" },
          body: JSON.stringify({ role: "team_admin" }),
        },
      );
      assert.equal(crossTeamPatch.status, 404);

      // Role changes are per-team and take effect immediately.
      const promote = await fetch(
        `${base}/api/team/1/team-settings/users/${memberUser.user.id}`,
        {
          method: "PATCH",
          headers: { cookie: teamAdmin, "content-type": "application/json" },
          body: JSON.stringify({ role: "team_admin" }),
        },
      );
      assert.equal(promote.status, 200);
      assert.equal(
        (await fetch(`${base}/api/team/1/team-settings/files`, { headers: { cookie: member } }))
          .status,
        200,
      );
      assert.equal(
        (await fetch(`${base}/api/team/builderall/team-settings/files`, { headers: { cookie: member } }))
          .status,
        403,
      );

      // Removing a user from team 1 leaves them with no team access and invalidates them.
      const removeRes = await fetch(
        `${base}/api/team/1/team-settings/users/${memberUser.user.id}`,
        { method: "DELETE", headers: { cookie: teamAdmin } },
      );
      assert.equal(removeRes.status, 200);
      assert.equal(
        (await fetch(`${base}/api/auth/me`, { headers: { cookie: member } })).status,
        401,
      );
      const removedLogin = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          username: "team-one-member",
          password: "team-one-member-pass",
        }).toString(),
      });
      assert.equal(removedLogin.status, 401);
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });

  it("revokes other sessions, rotates on password change, and expires idle sessions", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-auth-sessions-"));
    const server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
      env: { TEAMS_UI_IDLE_TIMEOUT_MINUTES: "0.01" }, // 600ms idle timeout
    });
    const base = `http://127.0.0.1:${server.port}`;
    try {
      await waitForHealthy(server);
      const first = await loginUi(server.port);
      const second = await loginUi(server.port);
      const sessionsRes = await fetch(`${base}/api/auth/sessions`, {
        headers: { cookie: first },
      });
      assert.equal(sessionsRes.status, 200);
      const sessions = (await sessionsRes.json()) as {
        sessions: Array<{ id: string; current: boolean }>;
      };
      assert.equal(sessions.sessions.length, 2);
      assert.equal(sessions.sessions.filter((s) => s.current).length, 1);

      const revokeOthers = await fetch(`${base}/api/auth/sessions/revoke-others`, {
        method: "POST",
        headers: { cookie: first },
      });
      assert.equal(revokeOthers.status, 200);
      assert.equal(((await revokeOthers.json()) as { revoked_count: number }).revoked_count, 1);
      assert.equal(
        (await fetch(`${base}/api/auth/me`, { headers: { cookie: second } })).status,
        401,
      );
      assert.equal(
        (await fetch(`${base}/api/auth/me`, { headers: { cookie: first } })).status,
        200,
      );

      // Activity slides idle timeout: wait 350ms, touch, wait 350ms, touch, then idle past 600ms.
      await new Promise((resolve) => setTimeout(resolve, 350));
      assert.equal(
        (await fetch(`${base}/api/auth/me`, { headers: { cookie: first } })).status,
        200,
      );
      await new Promise((resolve) => setTimeout(resolve, 350));
      assert.equal(
        (await fetch(`${base}/api/auth/me`, { headers: { cookie: first } })).status,
        200,
      );
      await new Promise((resolve) => setTimeout(resolve, 750));
      assert.equal(
        (await fetch(`${base}/api/auth/me`, { headers: { cookie: first } })).status,
        401,
      );

      // Password change rotates the cookie and invalidates existing sessions.
      const oldCookie = await loginUi(server.port);
      const otherCookie = await loginUi(server.port);
      const changeRes = await fetch(`${base}/api/auth/password`, {
        method: "POST",
        headers: { cookie: oldCookie, "content-type": "application/json" },
        body: JSON.stringify({
          current_password: TEST_UI_PASSWORD,
          new_password: "new-admin-password-123",
        }),
      });
      assert.equal(changeRes.status, 200);
      const rotated = cookieHeaderFrom(changeRes);
      assert.ok(rotated);
      assert.equal(
        (await fetch(`${base}/api/auth/me`, { headers: { cookie: oldCookie } })).status,
        401,
      );
      assert.equal(
        (await fetch(`${base}/api/auth/me`, { headers: { cookie: otherCookie } })).status,
        401,
      );
      assert.equal(
        (await fetch(`${base}/api/auth/me`, { headers: { cookie: rotated } })).status,
        200,
      );
      const oldPasswordLogin = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          username: TEST_UI_USERNAME,
          password: TEST_UI_PASSWORD,
        }).toString(),
      });
      assert.equal(oldPasswordLogin.status, 401);
      const newCookie = await loginUi(server.port, TEST_UI_USERNAME, "new-admin-password-123");
      assert.equal(
        (await fetch(`${base}/api/auth/me`, { headers: { cookie: newCookie } })).status,
        200,
      );
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });

  it("enrolls TOTP MFA, challenges logins, and consumes single-use recovery codes", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-auth-mfa-"));
    const server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
    });
    const base = `http://127.0.0.1:${server.port}`;
    try {
      await waitForHealthy(server);
      const cookie = await loginUi(server.port);
      const enrollRes = await fetch(`${base}/api/auth/mfa/enroll`, {
        method: "POST",
        headers: { cookie },
      });
      assert.equal(enrollRes.status, 200);
      const enrollment = (await enrollRes.json()) as { secret: string; otpauth_url: string };
      assert.match(enrollment.secret, /^[A-Z2-7]{32}$/);
      assert.match(enrollment.otpauth_url, /^otpauth:\/\/totp\//);

      const badConfirm = await fetch(`${base}/api/auth/mfa/confirm`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ code: "000000" }),
      });
      assert.equal(badConfirm.status, 400);

      const confirmRes = await fetch(`${base}/api/auth/mfa/confirm`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ code: totpCode(enrollment.secret, Date.now()) }),
      });
      assert.equal(confirmRes.status, 200);
      const confirmed = (await confirmRes.json()) as {
        recovery_codes: string[];
        user: { mfa_enabled: boolean };
      };
      assert.equal(confirmed.recovery_codes.length, 8);
      assert.equal(confirmed.user.mfa_enabled, true);

      const logout = await fetch(`${base}/logout`, {
        method: "POST",
        headers: { cookie },
        redirect: "manual",
      });
      assert.equal(logout.status, 303);

      // Password alone no longer starts a session: an MFA challenge page is returned.
      const passwordStage = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          username: TEST_UI_USERNAME,
          password: TEST_UI_PASSWORD,
          next: "/team/1/members",
        }).toString(),
      });
      assert.equal(passwordStage.status, 200);
      assert.equal(passwordStage.headers.get("set-cookie"), null);
      const html = await passwordStage.text();
      assert.match(html, /action="\/login\/mfa"/);
      assert.match(html, /name="code"/);
      const challenge = extractChallenge(html);

      const wrongCode = await fetch(`${base}/login/mfa`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          challenge,
          code: "000000",
          next: "/team/1/members",
        }).toString(),
      });
      assert.equal(wrongCode.status, 401);
      assert.equal(wrongCode.headers.get("set-cookie"), null);
      const retryHtml = await wrongCode.text();
      assert.match(retryHtml, /Invalid authentication code/);
      const freshChallenge = extractChallenge(retryHtml);

      const totpLogin = await fetch(`${base}/login/mfa`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          challenge: freshChallenge,
          code: totpCode(enrollment.secret, Date.now()),
          next: "/team/1/members",
        }).toString(),
      });
      assert.equal(totpLogin.status, 303);
      assert.equal(totpLogin.headers.get("location"), "/team/1/members");
      const totpCookie = cookieHeaderFrom(totpLogin);
      assert.equal(
        (await fetch(`${base}/api/auth/me`, { headers: { cookie: totpCookie } })).status,
        200,
      );

      // A recovery code works once, then is consumed.
      const recoveryCode = confirmed.recovery_codes[0];
      const passwordStage2 = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          username: TEST_UI_USERNAME,
          password: TEST_UI_PASSWORD,
        }).toString(),
      });
      const challenge2 = extractChallenge(await passwordStage2.text());
      const recoveryLogin = await fetch(`${base}/login/mfa`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ challenge: challenge2, code: recoveryCode }).toString(),
      });
      assert.equal(recoveryLogin.status, 303);
      const recoveryCookie = cookieHeaderFrom(recoveryLogin);
      assert.equal(
        (await fetch(`${base}/api/auth/me`, { headers: { cookie: recoveryCookie } })).status,
        200,
      );

      const passwordStage3 = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          username: TEST_UI_USERNAME,
          password: TEST_UI_PASSWORD,
        }).toString(),
      });
      const challenge3 = extractChallenge(await passwordStage3.text());
      const reuse = await fetch(`${base}/login/mfa`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ challenge: challenge3, code: recoveryCode }).toString(),
      });
      assert.equal(reuse.status, 401);

      // Disabling MFA returns to single-step password login.
      const disableRes = await fetch(`${base}/api/auth/mfa/disable`, {
        method: "POST",
        headers: { cookie: recoveryCookie, "content-type": "application/json" },
        body: JSON.stringify({ password: TEST_UI_PASSWORD }),
      });
      assert.equal(disableRes.status, 200);
      const simpleLogin = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          username: TEST_UI_USERNAME,
          password: TEST_UI_PASSWORD,
        }).toString(),
      });
      assert.equal(simpleLogin.status, 303);
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });

  it("enforces MFA for admins with audited break-glass enrollment", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-auth-mfa-enforce-"));
    const server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
      env: { TEAMS_REQUIRE_MFA_FOR_ADMINS: "1" },
    });
    const base = `http://127.0.0.1:${server.port}`;
    try {
      await waitForHealthy(server);
      const blocked = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          username: TEST_UI_USERNAME,
          password: TEST_UI_PASSWORD,
        }).toString(),
      });
      assert.equal(blocked.status, 403);
      assert.match(await blocked.text(), /Multi-factor authentication is required/i);
      const setCookies =
        typeof blocked.headers.getSetCookie === "function"
          ? blocked.headers.getSetCookie()
          : [blocked.headers.get("set-cookie") ?? ""].filter(Boolean);
      assert.equal(setCookies.length, 0);
      const me = await fetch(`${base}/api/auth/me`);
      assert.equal(me.status, 401);
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }

    const breakGlassRoot = mkdtempSync(join(tmpdir(), "teams-auth-mfa-breakglass-"));
    const breakGlassServer = await startUiServer({
      stateRoot: breakGlassRoot,
      key: randomBytes(32).toString("base64"),
      env: { TEAMS_REQUIRE_MFA_FOR_ADMINS: "1", TEAMS_MFA_ENROLLMENT_BREAK_GLASS: "1" },
    });
    try {
      await waitForHealthy(breakGlassServer);
      const cookie = await loginUi(breakGlassServer.port);
      const eventsRes = await fetch(
        `http://127.0.0.1:${breakGlassServer.port}/api/team/1/data-protection/security/events?limit=20`,
        { headers: { cookie } },
      );
      assert.equal(eventsRes.status, 200);
      const payload = (await eventsRes.json()) as {
        events: Array<{ event: string; severity: string }>;
        verification: { ok: boolean };
      };
      assert.equal(payload.verification.ok, true);
      assert.equal(
        payload.events.some(
          (event) =>
            event.event === "auth.mfa_enrollment_break_glass_used" &&
            event.severity === "high",
        ),
        true,
      );
    } finally {
      await breakGlassServer.stop();
      rmSync(breakGlassRoot, { recursive: true, force: true });
    }
  });
});

describe("WebAuthn passkeys (real server)", () => {
  async function registerPasskey(opts: {
    base: string;
    cookie: string;
    name: string;
  }) {
    const optionsRes = await fetch(`${opts.base}/api/auth/passkeys/options`, {
      method: "POST",
      headers: { cookie: opts.cookie, "content-type": "application/json" },
      body: JSON.stringify({ password: TEST_UI_PASSWORD }),
    });
    assert.equal(optionsRes.status, 200);
    const start = (await optionsRes.json()) as {
      options: { challenge: string; rp: { id: string } };
      challengeToken: string;
    };
    const authenticator = createSoftwareAuthenticator({ rpID: start.options.rp.id });
    const response = authenticator.registrationResponse({
      challenge: start.options.challenge,
      origin: opts.base,
    });
    const verifyRes = await fetch(`${opts.base}/api/auth/passkeys/verify`, {
      method: "POST",
      headers: { cookie: opts.cookie, "content-type": "application/json" },
      body: JSON.stringify({
        challengeToken: start.challengeToken,
        response,
        name: opts.name,
      }),
    });
    assert.equal(verifyRes.status, 200);
    const payload = (await verifyRes.json()) as {
      passkey: { id: string; name: string };
      passkeys: Array<{ id: string; name: string }>;
      user: { passkey_count: number };
    };
    return { authenticator, payload };
  }

  it("enrolls, lists, uses for password+passkey and passwordless sign-in, and removes passkeys", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-passkeys-e2e-"));
    const key = randomBytes(32).toString("base64");
    const server = await startUiServer({ stateRoot, key, env: { TEAMS_LOG_LEVEL: "info" } });
    const base = `http://127.0.0.1:${server.port}`;
    try {
      await waitForHealthy(server);
      const cookie = await loginUi(server.port);

      // Enrollment requires the current password.
      const badOptions = await fetch(`${base}/api/auth/passkeys/options`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ password: "not-the-password" }),
      });
      assert.equal(badOptions.status, 400);

      const { authenticator, payload } = await registerPasskey({
        base,
        cookie,
        name: "Laptop Touch ID",
      });
      assert.equal(payload.passkey.name, "Laptop Touch ID");
      assert.equal(payload.user.passkey_count, 1);
      assert.equal(payload.passkeys.length, 1);

      // Only the encrypted store holds the credential, never plaintext.
      const rawUsers = readFileSync(join(stateRoot, "auth", "users.json"), "utf8");
      assert.equal(rawUsers.includes(authenticator.credentialIdB64), false);
      assert.equal(rawUsers.includes("Laptop Touch ID"), false);

      const listRes = await fetch(`${base}/api/auth/passkeys`, { headers: { cookie } });
      assert.equal(listRes.status, 200);
      const listed = (await listRes.json()) as { passkeys: Array<{ id: string }> };
      assert.equal(listed.passkeys[0].id, authenticator.credentialIdB64);

      const loginPage = await fetch(`${base}/login`);
      const loginHtml = await loginPage.text();
      assert.match(loginHtml, /Sign in with a passkey/);
      assert.match(
        String(loginPage.headers.get("content-security-policy")),
        /script-src 'nonce-/,
      );
      assert.doesNotMatch(loginHtml, /fonts\.googleapis|fonts\.gstatic/);
      for (const font of [
        "/landing/fonts/Inter-var.woff2",
        "/landing/fonts/InstrumentSerif-400.woff2",
        "/landing/fonts/InstrumentSerif-400-italic.woff2",
        "/landing/fonts/JetBrainsMono-var.woff2",
      ]) {
        assert.ok(loginHtml.includes(`rel="preload" href="${font}"`), `login should preload ${font}`);
      }

      // Password sign-in now requires the passkey as the second factor.
      const passwordStep = await fetch(`${base}/login`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          username: TEST_UI_USERNAME,
          password: TEST_UI_PASSWORD,
          next: "/team/1/members",
        }).toString(),
        redirect: "manual",
      });
      assert.equal(passwordStep.status, 200);
      const passkeyHtml = await passwordStep.text();
      assert.match(passkeyHtml, /Continue with a passkey/);
      const configMatch = passkeyHtml.match(/const config = (\{.*\});/);
      assert.ok(configMatch, "passkey page should embed signed challenge config");
      const embedded = JSON.parse(configMatch[1]) as {
        options: { challenge: string };
        challengeToken: string;
        next: string;
      };
      assert.equal(embedded.next, "/team/1/members");
      const boundAssertion = authenticator.assertionResponse({
        challenge: embedded.options.challenge,
        origin: base,
      });
      const boundVerify = await fetch(`${base}/auth/passkey/login/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          challengeToken: embedded.challengeToken,
          response: boundAssertion,
        }),
      });
      assert.equal(boundVerify.status, 200);
      const boundBody = (await boundVerify.json()) as { ok: boolean; redirect: string };
      assert.equal(boundBody.redirect, "/team/1/members");
      const boundCookie = cookieHeaderFrom(boundVerify);
      const me = await fetch(`${base}/api/auth/me`, { headers: { cookie: boundCookie } });
      assert.equal(me.status, 200);
      assert.equal(((await me.json()) as { user: { username: string } }).user.username, TEST_UI_USERNAME);

      // Passwordless discoverable sign-in.
      const optionsRes = await fetch(`${base}/auth/passkey/login/options`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ next: "/" }),
      });
      assert.equal(optionsRes.status, 200);
      const authStart = (await optionsRes.json()) as {
        options: { challenge: string; allowCredentials?: unknown[] };
        challengeToken: string;
      };
      assert.equal(authStart.options.allowCredentials, undefined);
      const assertion = authenticator.assertionResponse({
        challenge: authStart.options.challenge,
        origin: base,
      });
      const verifyRes = await fetch(`${base}/auth/passkey/login/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          challengeToken: authStart.challengeToken,
          response: assertion,
        }),
      });
      assert.equal(verifyRes.status, 200);
      const verifyBody = (await verifyRes.json()) as { ok: boolean; redirect: string };
      assert.equal(verifyBody.ok, true);
      assert.equal(verifyBody.redirect, "/");
      const passkeyCookie = cookieHeaderFrom(verifyRes);
      const passkeyMe = await fetch(`${base}/api/auth/me`, { headers: { cookie: passkeyCookie } });
      assert.equal(passkeyMe.status, 200);

      // The same challenge/assertion cannot be replayed.
      const replay = await fetch(`${base}/auth/passkey/login/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          challengeToken: authStart.challengeToken,
          response: assertion,
        }),
      });
      assert.equal(replay.status, 401);

      // Tampered responses are rejected.
      const badAssertion = {
        ...authenticator.assertionResponse({
          challenge: "wrong-challenge",
          origin: base,
        }),
      };
      const badVerify = await fetch(`${base}/auth/passkey/login/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          challengeToken: authStart.challengeToken,
          response: badAssertion,
        }),
      });
      assert.equal(badVerify.status, 401);

      // Security events record the passkey lifecycle.
      const eventsRes = await fetch(
        `${base}/api/team/1/data-protection/security/events?limit=50`,
        { headers: { cookie: passkeyCookie } },
      );
      assert.equal(eventsRes.status, 200);
      const eventsPayload = (await eventsRes.json()) as {
        events: Array<{ event: string; details?: Record<string, unknown> }>;
        verification: { ok: boolean };
      };
      assert.equal(eventsPayload.verification.ok, true);
      const names = eventsPayload.events.map((event) => event.event);
      assert.ok(names.includes("auth.passkey_registered"));
      assert.ok(names.includes("auth.passkey_login_failed"));
      assert.equal(
        eventsPayload.events.some(
          (event) =>
            event.event === "auth.login_succeeded" && event.details?.method === "passkey",
        ),
        true,
      );

      // Removal requires the password.
      const removeWrong = await fetch(
        `${base}/api/auth/passkeys/${encodeURIComponent(authenticator.credentialIdB64)}`,
        {
          method: "DELETE",
          headers: { cookie: passkeyCookie, "content-type": "application/json" },
          body: JSON.stringify({ password: "wrong-password" }),
        },
      );
      assert.equal(removeWrong.status, 400);
      const removeOk = await fetch(
        `${base}/api/auth/passkeys/${encodeURIComponent(authenticator.credentialIdB64)}`,
        {
          method: "DELETE",
          headers: { cookie: passkeyCookie, "content-type": "application/json" },
          body: JSON.stringify({ password: TEST_UI_PASSWORD }),
        },
      );
      assert.equal(removeOk.status, 200);
      const removedBody = (await removeOk.json()) as {
        passkeys: unknown[];
        user: { passkey_count: number };
      };
      assert.equal(removedBody.passkeys.length, 0);
      assert.equal(removedBody.user.passkey_count, 0);

      // With no second factor enrolled, password sign-in succeeds directly again.
      const direct = await fetch(`${base}/login`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          username: TEST_UI_USERNAME,
          password: TEST_UI_PASSWORD,
        }).toString(),
        redirect: "manual",
      });
      assert.equal(direct.status, 303);
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });

  it("counts passkeys toward admin MFA enforcement and protects the last passkey", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-passkeys-mfa-"));
    const key = randomBytes(32).toString("base64");
    const enrollServer = await startUiServer({
      stateRoot,
      key,
      env: { TEAMS_REQUIRE_MFA_FOR_ADMINS: "1", TEAMS_MFA_ENROLLMENT_BREAK_GLASS: "1" },
    });
    let registered: Awaited<ReturnType<typeof registerPasskey>> | null = null;
    try {
      await waitForHealthy(enrollServer);
      const cookie = await loginUi(enrollServer.port);
      registered = await registerPasskey({
        base: `http://127.0.0.1:${enrollServer.port}`,
        cookie,
        name: "Security key",
      });
    } finally {
      await enrollServer.stop();
    }
    assert.ok(registered);
    const credentialId = registered.authenticator.credentialIdB64;

    const enforceServer = await startUiServer({
      stateRoot,
      key,
      env: { TEAMS_REQUIRE_MFA_FOR_ADMINS: "1" },
    });
    const base = `http://127.0.0.1:${enforceServer.port}`;
    try {
      await waitForHealthy(enforceServer);
      const passwordStep = await fetch(`${base}/login`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          username: TEST_UI_USERNAME,
          password: TEST_UI_PASSWORD,
        }).toString(),
        redirect: "manual",
      });
      assert.equal(passwordStep.status, 200);
      const html = await passwordStep.text();
      assert.match(html, /Continue with a passkey/);
      const configMatch = html.match(/const config = (\{.*\});/);
      assert.ok(configMatch);
      const embedded = JSON.parse(configMatch[1]) as {
        options: { challenge: string };
        challengeToken: string;
      };
      assert.equal(typeof embedded.options.challenge, "string");

      const assertion = registered.authenticator.assertionResponse({
        challenge: embedded.options.challenge,
        origin: base,
      });
      const verify = await fetch(`${base}/auth/passkey/login/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          challengeToken: embedded.challengeToken,
          response: assertion,
        }),
      });
      assert.equal(verify.status, 200);
      const cookie = cookieHeaderFrom(verify);
      const me = await fetch(`${base}/api/auth/me`, { headers: { cookie } });
      assert.equal(me.status, 200);

      // Removing the last passkey is blocked while admin MFA enforcement is on
      // and no TOTP backup factor is enrolled.
      const remove = await fetch(
        `${base}/api/auth/passkeys/${encodeURIComponent(credentialId)}`,
        {
          method: "DELETE",
          headers: { cookie, "content-type": "application/json" },
          body: JSON.stringify({ password: TEST_UI_PASSWORD }),
        },
      );
      assert.equal(remove.status, 400);
      assert.match(
        ((await remove.json()) as { error?: string }).error || "",
        /Enroll TOTP before removing your last passkey/,
      );
    } finally {
      await enforceServer.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });
});

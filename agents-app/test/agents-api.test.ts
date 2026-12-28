import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

const teamsRoot = join(import.meta.dirname, "..", "..", "teams-app");
const serverEntry = join(import.meta.dirname, "..", "lib", "server.ts");
const PORT = 4300 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
const SECRETS_KEY = randomBytes(32).toString("base64");

let child: ChildProcess | null = null;
let stateDir = "";
let cookie = "";

async function waitForHealth(timeoutMs = 30_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("agents server did not become healthy in time");
}

async function api(
  path: string,
  opts: { method?: string; body?: unknown; useCookie?: boolean } = {},
): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.useCookie !== false && cookie) headers.cookie = cookie;
  const res = await fetch(`${BASE}${path}`, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const setCookie = res.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0]!;
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

function rawGet(path: string, host: string, extraHeaders: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  return new Promise((resolveResponse, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port: PORT,
        path,
        method: "GET",
        headers: { host, ...extraHeaders },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolveResponse({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

describe("Workforce24 Agents API", () => {
  before(async () => {
    stateDir = mkdtempSync(join(tmpdir(), "wf24-agents-test-"));
    // Keep in-process module imports pointed at the same state root as the server.
    process.env.AGENTS_STATE_ROOT = stateDir;
    process.env.TEAMS_SECRETS_KEY = SECRETS_KEY;
    // The platform admin configures DeepSeek once in the platform team; every
    // Agents workspace must inherit it without users entering provider keys.
    const { encryptSecretValuesWithKey, parseSecretsKeyMaterial } = await import(
      "../../teams-app/bot/lib/secrets-store.js"
    );
    mkdirSync(join(stateDir, "team", "1"), { recursive: true });
    writeFileSync(
      join(stateDir, "team", "1", "secrets.json"),
      JSON.stringify(
        encryptSecretValuesWithKey(
          { DEEPSEEK_API_KEY: "sk-test-platform-deepseek-key" },
          parseSecretsKeyMaterial(SECRETS_KEY),
        ),
      ),
      { mode: 0o600 },
    );
    child = spawn(
      process.execPath,
      ["--import", "tsx", serverEntry],
      {
        cwd: teamsRoot,
        env: {
          ...process.env,
          AGENTS_UI_PORT: String(PORT),
          AGENTS_UI_HOST: "127.0.0.1",
          AGENTS_STATE_ROOT: stateDir,
          // Agents must ignore Teams' state root even when it is present.
          TEAMS_STATE_ROOT: join(stateDir, "teams-state-unused"),
          TEAMS_SECRETS_KEY: SECRETS_KEY,
          // Keep the standalone test workspace independent of host provider keys.
          OPENAI_API_KEY: "",
          ANTHROPIC_API_KEY: "",
          DEEPSEEK_API_KEY: "",
          CURSOR_API_KEY: "",
          LOCAL_API_KEY: "",
          // Forces the zero-config demo billing provider in tests.
          STRIPE_SECRET_KEY: "",
          STRIPE_WEBHOOK_SECRET: "",
          AGENTS_SCHEDULER_INTERVAL_MS: "3600000",
          AGENTS_COOKIE_SECURE: "false",
          NODE_ENV: "test",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    child.stderr?.on("data", (chunk) => {
      const text = String(chunk);
      if (/error/i.test(text)) process.stderr.write(`[agents-test] ${text}`);
    });
    await waitForHealth();
  });

  after(() => {
    if (child && !child.killed) child.kill("SIGTERM");
    if (stateDir) rmSync(stateDir, { recursive: true, force: true });
  });

  it("requires auth for workspace APIs", async () => {
    const res = await api("/api/bootstrap", { useCookie: false });
    assert.equal(res.status, 401);
  });

  it("resolves the Teams URL from the request host for signed-out screens", async () => {
    const local = await api("/api/config", { useCookie: false });
    assert.equal(local.status, 200);
    assert.equal(typeof local.json.teamsUrl, "string");
    assert.equal(local.json.teamsUrl, "http://teams.localhost");
    assert.equal(local.json.workforceUrl, "http://workforce.localhost");

    const deployed = await rawGet("/api/config", "agents.workforce24.dev", {
      "x-forwarded-proto": "https",
    });
    assert.equal(deployed.status, 200);
    assert.equal(JSON.parse(deployed.body).teamsUrl, "https://teams.workforce24.dev");
    assert.equal(JSON.parse(deployed.body).workforceUrl, "https://workforce24.dev");
  });

  it("renders Agents sign-in in the shared Workforce24 auth template with Agents styling", async () => {
    const appJs = await (await fetch(`${BASE}/app.js`)).text();
    const auth = appJs.slice(appJs.indexOf("function renderAuth()"), appJs.indexOf("function renderOnboarding"));
    assert.match(auth, /class="auth-page"/, "auth uses the branded page shell");
    assert.match(auth, /class="auth-top"/, "auth includes the shared top bar");
    assert.match(auth, /class="header-brand"[\s\S]*?Workforce24[\s\S]*?class="product-switch"/, "top bar carries brand + product switch");
    assert.match(auth, /aria-current="page"[\s\S]*?#i-spark[\s\S]*?Agents/, "Agents is the active product tab");
    assert.match(auth, /href="\$\{esc\(teamsHref\)\}"[\s\S]*?#i-users[\s\S]*?Teams/, "Teams tab links to the configured Teams app");
    assert.match(auth, /Back to Workforce24/, "top bar links back to Workforce24");
    assert.match(auth, /class="auth-aside"/, "auth keeps the branded aside");
    assert.match(auth, /class="auth-points"/, "auth aside lists product points");
    assert.match(auth, /class="auth-card"[\s\S]*?<h1 id="auth-title">/, "auth card uses the template heading");
    assert.match(auth, /class="auth-foot"/, "auth includes the shared footer");
    assert.doesNotMatch(auth, /auth-screen|auth-mobile-brand/, "legacy split-screen auth markup is gone");

    const styles = await (await fetch(`${BASE}/styles.css`)).text();
    assert.match(styles, /\.auth-page\{[\s\S]*?--auth-bg:#fbf8f1;/, "auth uses the Agents landing palette");
    assert.match(styles, /\.auth-grid\{[\s\S]*?grid-template-columns:minmax\(0,1\.05fr\) minmax\(0,420px\)/, "auth geometry matches the Teams sign-in template");
    assert.match(styles, /\.auth-card h1\{[\s\S]*?font-family:var\(--font-serif\)/, "auth card heading matches the shared serif template");
  });

  it("renders local cross-product links locally and deployed links on deployed hosts", async () => {
    const localLanding = await rawGet("/", "agents.localhost");
    assert.equal(localLanding.status, 200);
    assert.match(localLanding.body, /<a class="brand" href="http:\/\/workforce\.localhost" aria-label="Workforce24 home">/);
    assert.match(localLanding.body, /href="http:\/\/teams\.localhost"/);
    assert.doesNotMatch(localLanding.body, /https:\/\/teams\.workforce24\.dev/);

    const deployedLanding = await rawGet("/", "agents.workforce24.dev", {
      "x-forwarded-proto": "https",
    });
    assert.equal(deployedLanding.status, 200);
    assert.match(deployedLanding.body, /<a class="brand" href="https:\/\/workforce24\.dev" aria-label="Workforce24 home">/);
    assert.match(deployedLanding.body, /href="https:\/\/teams\.workforce24\.dev"/);
    assert.doesNotMatch(deployedLanding.body, /(?:workforce|agents|teams)\.localhost/);
  });

  it("serves a product landing page at / for signed-out visitors and the app shell for auth routes", async () => {
    const landing = await fetch(`${BASE}/`);
    assert.equal(landing.status, 200);
    assert.match(landing.headers.get("content-type") || "", /text\/html/);
    const html = await landing.text();
    assert.match(html, /Hire your first AI employee/);
    assert.match(html, /href="\/login"/);
    assert.match(html, /href="\/signup"/);
    assert.match(html, /\/landing\.css/);
    assert.match(html, /\/landing\.js/);
    assert.match(html, /Hire AI employees who/);
    assert.match(html, /id="compare"/);
    const compareSection =
      html.match(/<section class="compare-section"[\s\S]*?<\/section>/)?.[0] ?? "";
    const compareTables = [...compareSection.matchAll(/<table[\s\S]*?<\/table>/g)].map((m) => m[0]);
    const compareTable = compareTables[0] ?? "";
    const featureTable = compareTables[1] ?? "";
    assert.equal(
      (compareSection.match(/class="compare-card"/g) ?? []).length,
      1,
      "pricing and feature comparisons share a single card",
    );
    assert.match(
      compareSection,
      /class="compare-tabs" role="tablist"[\s\S]*?data-compare-tab="features" class="is-active">Feature comparison<\/button>[\s\S]*?data-compare-tab="pricing" tabindex="-1">Pricing comparison<\/button>/,
      "feature comparison is the first tab and selected by default",
    );
    assert.match(
      compareSection,
      /class="compare-panel is-active" id="compare-panel-features"[^>]*data-compare-panel="features">[\s\S]*?class="compare-table compare-table--features"/,
      "feature comparison is visible by default",
    );
    assert.match(
      compareSection,
      /class="compare-panel" id="compare-panel-pricing"[^>]*data-compare-panel="pricing" hidden>[\s\S]*?<table class="compare-table">/,
      "pricing comparison lives in the hidden second tab panel",
    );
    assert.match(compareTable, /Sintra AI/, "comparison table includes Sintra AI");
    assert.match(compareTable, /Lindy/, "comparison table includes Lindy");
    assert.match(compareTable, /Marblism/, "comparison table includes Marblism");
    assert.match(compareTable, /Best overall/, "comparison marks Workforce24 as the winner");
    assert.match(compareTable, /\$48\.50\/mo/, "comparison cites Sintra's public monthly price");
    assert.match(compareTable, /<td class="col-us"><strong>\$48\.50\/mo<\/strong>/, "Workforce24 matches Sintra's $48.50/mo entry price");
    assert.match(compareTable, /<td class="col-us"><strong>\$23\.60\/mo<\/strong>/, "Workforce24 matches Sintra's $23.60/mo quarterly price");
    assert.match(compareTable, /<td class="col-us"><strong>\$15\.60\/mo<\/strong>/, "Workforce24 matches Sintra's $15.60/mo annual price");
    assert.match(compareTable, /Top-ups from \$19/, "comparison shows the repriced top-up entry point");
    assert.match(compareTable, /\$49\.99\/seat\/mo/, "comparison cites Lindy's public Team price");
    assert.match(compareTable, /\$44\/mo/, "comparison cites Marblism's public monthly price");
    assert.match(compareSection, /Feature comparison/, "compare section includes a feature comparison");
    assert.match(compareSection, /How Workforce24: Agents compares/);
    assert.match(compareTable, /Workforce24: Agents/, "pricing comparison names Workforce24: Agents");
    assert.match(featureTable, /Workforce24: Agents/, "feature comparison names Workforce24: Agents");
    assert.match(featureTable, /class="compare-table compare-table--features"/);
    assert.match(featureTable, /Sintra AI/, "feature comparison includes Sintra AI");
    assert.match(featureTable, /Lindy/, "feature comparison includes Lindy");
    assert.match(featureTable, /Marblism/, "feature comparison includes Marblism");
    assert.doesNotMatch(featureTable, /Upgrade your AI team as you grow/, "retired plan-tier growth row is removed");
    assert.doesNotMatch(featureTable, /3 → 10 → 30 employees/, "retired plan-tier ladder is removed");
    assert.doesNotMatch(featureTable, /Upgradable credit plans/, "upgradable credit plans row is removed");
    assert.match(compareSection, /One simple plan/);
    assert.match(compareSection, /Everything included\. No tiers to compare\./);
    assert.match(compareSection, /250 every month/);
    assert.match(compareSection, /All 32 AI employees/);
    assert.match(compareSection, /More credits anytime/);
    assert.match(compareSection, /One plan, nothing held back/);
    assert.doesNotMatch(compareSection, /Starter|Scale/, "retired tier names are gone from the compare section");
    assert.match(featureTable, /30\+ ready-made AI employees/);
    assert.match(featureTable, /Finance &amp; operations roles included/);
    assert.match(featureTable, /Build your own employee/);
    assert.match(featureTable, /Per-employee app access/);
    assert.match(featureTable, /Shared business memory/);
    assert.match(featureTable, /Approval before anything sends/);
    assert.match(featureTable, /Scheduled tasks &amp; automations/);
    assert.doesNotMatch(
      featureTable,
      /Three monthly credit plans|Free credits to start|Published top-up pricing|Monthly and annual billing/,
      "feature comparison covers product features, not pricing rows",
    );
    assert.match(featureTable, /32 specialist roles/);
    assert.match(featureTable, /17 role templates/);
    assert.match(featureTable, /Fixed 7-person roster/);
    assert.match(featureTable, /compare-mark--yes[\s\S]*#ic-check/, "feature comparison renders check marks");
    assert.match(featureTable, /compare-mark--no[\s\S]*#ic-x/, "feature comparison renders X marks");
    const featureRowsUs = featureTable.match(/<td class="col-us">[\s\S]*?<\/td>/g) ?? [];
    assert.equal(featureRowsUs.length, 7);
    assert.ok(
      featureRowsUs.every((cell) => cell.includes("compare-mark--yes")),
      "Workforce24 gets a check on every feature row",
    );
    const featureRowNames = [...featureTable.matchAll(/<th scope="row">([^<]+)<\/th>/g)].map((m) => m[1]);
    assert.deepEqual(
      featureRowNames,
      [
        "Shared business memory",
        "Approval before anything sends",
        "Scheduled tasks &amp; automations",
        "Build your own employee",
        "Finance &amp; operations roles included",
        "30+ ready-made AI employees",
        "Per-employee app access",
      ],
      "feature rows are ordered from basic to enterprise",
    );
    const competitorCheckCounts = [...featureTable.matchAll(/<tr>\s*<th scope="row">[\s\S]*?<\/tr>/g)].map(
      (row) =>
        row[0]
          .split('<td class="col-them">')
          .slice(1)
          .map((cell) => cell.split("</td>")[0] ?? "")
          .filter((cell) => cell.includes("#ic-check")).length,
    );
    assert.deepEqual(
      competitorCheckCounts,
      [3, 3, 3, 2, 1, 0, 0],
      "competitor checks taper from top to bottom and finish with X rows",
    );
    let outsideTables = html;
    for (const table of compareTables) outsideTables = outsideTables.split(table).join("");
    assert.doesNotMatch(outsideTables, /Sintra/i, "Sintra is only named inside the comparison tables");
    assert.match(html, /class="price-card/, "pricing cards are rendered server-side");
    assert.equal((html.match(/class="price-card/g) ?? []).length, 1, "one simple plan card is rendered");
    assert.match(html, /class="price-amount" data-price-monthly hidden>\$48\.50<\/span>/, "monthly pricing is hidden by default");
    assert.match(html, /class="price-amount" data-price-quarterly hidden>\$23\.60<\/span>/, "quarterly pricing is hidden by default");
    assert.match(html, /class="price-amount" data-price-annual>\$15\.60<\/span>/, "annual pricing is shown by default at the monthly rate");
    assert.match(html, /data-billing-interval="quarterly"[^>]*>Quarterly/);
    assert.match(html, /class="billing-toggle" role="group"[\s\S]*?data-billing-interval="annual" aria-pressed="true"/, "annual billing is selected by default");
    assert.match(html, /data-plan-cta[\s\S]*?data-interval="annual"/, "plan CTAs default to annual billing");
    assert.match(html, /class="price-period">\/month<\/span>/, "pricing cards always label the period as monthly");
    assert.doesNotMatch(html, /\$187\.20|\$374\.40|\$748\.80|\$70\.80|\/year\b|per year/i, "pricing never shows a yearly or quarterly total");
    assert.match(html, /class="topup-strip"/, "credit top-up packs are rendered server-side");
    assert.match(html, /data-demo-tab=/, "interactive task demo is present");
    const howSection =
      html.match(/<section[^>]*id="how-it-works"[\s\S]*?<\/section>/)?.[0] ?? "";
    assert.match(howSection, /Four simple steps\. Then it's <em>off your plate\.<\/em>/, "section heading reflects four steps");
    const stepTabs = [...howSection.matchAll(/data-step-tab="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(stepTabs, ["1", "2", "3", "4"], "four simple steps are clickable tabs");
    assert.match(
      howSection,
      /class="step-card reveal is-active" role="tab" id="how-step-tab-1" aria-selected="true" aria-controls="how-step-panel-1" data-step-tab="1"/,
      "step 1 is active by default",
    );
    assert.match(
      howSection,
      /class="step-panel is-active" id="how-step-panel-1" role="tabpanel" aria-labelledby="how-step-tab-1" data-step-panel="1">[\s\S]*?Your business profile[\s\S]*?Business profile saved/,
      "step 1 shows the business profile setup example",
    );
    assert.match(
      howSection,
      /class="step-panel" id="how-step-panel-2" role="tabpanel" aria-labelledby="how-step-tab-2" data-step-panel="2" hidden>[\s\S]*?Hire your AI employees[\s\S]*?Content Strategist[\s\S]*?Each one arrives with a clear brief/,
      "step 2 shows hiring ready-made AI employees",
    );
    assert.match(
      howSection,
      /class="step-panel step-panel--chat" id="how-step-panel-3" role="tabpanel" aria-labelledby="how-step-tab-3" data-step-panel="3" hidden>[\s\S]*?class="chat-window"[\s\S]*?class="chat-head"[\s\S]*?data-demo-tab="content"[\s\S]*?class="chat-composer"/,
      "step 3 shows hand-over-work as a chat interface",
    );
    assert.match(
      howSection,
      /class="step-panel" id="how-step-panel-4" role="tabpanel" aria-labelledby="how-step-tab-4" data-step-panel="4" hidden>[\s\S]*?Schedule &amp; automate work[\s\S]*?Weekday morning brief[\s\S]*?Weekly content plan[\s\S]*?Lead follow-ups[\s\S]*?Runs automatically/,
      "step 4 shows scheduled and automated work",
    );
    assert.match(
      howSection,
      /data-step-tab="4"[\s\S]*?Schedule &amp; automate work/,
      "step 4 tab advertises scheduling and automation",
    );
    assert.doesNotMatch(html, /<div id="app">/, "signed-out / must not be the bare login SPA");
    assert.doesNotMatch(html, /\{\{TEAMS_URL\}\}/, "Teams URL placeholder should be filled server-side");
    assert.doesNotMatch(html, /\{\{PRICING_(CARDS|TOPUPS)\}\}/, "pricing placeholders should be filled server-side");
    const cfg = await api("/api/config", { useCookie: false });
    assert.ok(html.includes(`href="${cfg.json.teamsUrl}"`), "landing links to the configured Teams app");
    const header = html.match(/<header class="site-header"[\s\S]*?<\/header>/)?.[0] ?? "";
    const brand = header.match(/<a class="brand"[\s\S]*?<\/a>/)?.[0] ?? "";
    assert.match(brand, /<span class="brand-name">Workforce24<\/span>/);
    assert.match(brand, /href="http:\/\/workforce\.localhost"/, "header brand links to the local Workforce24 site");
    assert.doesNotMatch(brand, /brand-mark|brand-badge|<svg/, "header brand is the wordmark only");
    const switcher = header.match(/<nav class="product-switch"[\s\S]*?<\/nav>/)?.[0] ?? "";
    assert.match(switcher, /href="\/"[^>]*aria-current="page"[^>]*>[\s\S]*?#ic-spark[\s\S]*?Agents/);
    assert.match(switcher, /href="[^"]+"[^>]*>[\s\S]*?#ic-users[\s\S]*?Teams/);
    assert.ok(switcher.includes(`href="${cfg.json.teamsUrl}"`), "top bar switch links to Teams");
    const headerNav = header.match(/<nav class="primary-nav"[\s\S]*?<\/nav>/)?.[0] ?? "";
    assert.match(headerNav, /href="#compare">Why Agents<\/a>/, "header nav uses the short Why Agents label");
    assert.doesNotMatch(headerNav, /Why Workforce24/, "header nav omits the long Why Workforce24 label");
    const mobileNav = header.match(/<nav aria-label="Mobile"[\s\S]*?<\/nav>/)?.[0] ?? "";
    assert.match(mobileNav, /href="#compare">Why Agents<\/a>/, "mobile header nav uses the short Why Agents label");
    assert.doesNotMatch(mobileNav, /Why Workforce24/, "mobile header nav omits the long Why Workforce24 label");
    assert.match(
      mobileNav,
      /href="\/"[^>]*aria-current="page"[^>]*>[\s\S]*?#ic-spark[\s\S]*?Agents/,
      "mobile menu product tab matches the header spark icon for Agents",
    );
    assert.match(
      mobileNav,
      /href="[^"]+"[^>]*>[\s\S]*?#ic-users[\s\S]*?Teams/,
      "mobile menu product tab matches the header users icon for Teams",
    );
    assert.equal((html.match(/Why Agents/g) ?? []).length, 2, "header and mobile nav use Why Agents");
    assert.equal((html.match(/Why Workforce24: Agents/g) ?? []).length, 1, "footer still links to Why Workforce24: Agents");
    assert.doesNotMatch(html, /Why Workforce24</, "old Why Workforce24 label is removed");

    const landingRedirect = await fetch(`${BASE}/landing?compare=features`, { redirect: "manual" });
    assert.equal(landingRedirect.status, 308, "the old /landing URL canonicalizes to the homepage");
    assert.equal(landingRedirect.headers.get("location"), "/?compare=features");

    const css = await fetch(`${BASE}/landing.css`);
    assert.equal(css.status, 200);
    assert.match(css.headers.get("content-type") || "", /text\/css/);
    const cssText = await css.text();
    assert.doesNotMatch(html, /fonts\.(googleapis|gstatic)\.com/, "landing does not depend on third-party font hosts");
    assert.match(cssText, /font-family: "Inter";[\s\S]*?url\("\/fonts\/Inter-var\.woff2"\)/, "Inter is self-hosted");
    assert.match(cssText, /font-family: "Instrument Serif";[\s\S]*?InstrumentSerif-400-italic\.woff2/, "Instrument Serif italic is self-hosted");
    for (const fontPath of ["/fonts/Inter-var.woff2", "/fonts/InstrumentSerif-400.woff2", "/fonts/InstrumentSerif-400-italic.woff2"]) {
      const font = await fetch(`${BASE}${fontPath}`);
      assert.equal(font.status, 200, fontPath);
      assert.match(font.headers.get("content-type") || "", /font\/woff2/, fontPath);
    }
    assert.match(cssText, /\.cta-card > :not\(\.cta-blob\)/, "CTA copy sits above decorative blobs without pushing them into flow");
    assert.doesNotMatch(cssText, /\.cta-card > \* \{/, "CTA blob elements stay absolutely positioned");
    assert.match(cssText, /@media \(min-width: 961px\) \{\s*\.demo-card \{\s*min-height: 440px;/, "demo card reserves a stable height in two-column layouts");
    assert.match(cssText, /\.compare-cta \.btn \{[\s\S]*?white-space: normal;/, "long compare CTA wraps on narrow phones instead of clipping");
    assert.match(cssText, /@media \(max-width: 360px\) \{\s*\.compare-tabs button \{/, "compare tabs tighten on very narrow screens");
    assert.match(html, /<h3>Product<\/h3>/, "footer headings continue the heading outline");
    assert.doesNotMatch(html, /<h4>/, "footer no longer skips heading levels");
    const appJs = await fetch(`${BASE}/app.js`);
    assert.equal(appJs.status, 200);
    const appJsText = await appJs.text();
    assert.match(appJsText, /history\.replaceState\(null, '', '\/app'\)/, "sign-in moves users to the /app workspace route");
    const js = await fetch(`${BASE}/landing.js`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get("content-type") || "", /javascript/);
    const jsText = await js.text();
    assert.match(jsText, /\[data-compare-tab\]/, "landing JS wires comparison tabs");
    assert.match(jsText, /\[data-compare-panel\]/, "landing JS toggles comparison panels");
    assert.match(jsText, /\[data-step-tab\]/, "landing JS wires the four steps");
    assert.match(jsText, /\[data-step-panel\]/, "landing JS swaps the step panels");
    assert.match(jsText, /const STEP_INTERVAL = 5000;/, "steps loop every 5 seconds");
    assert.match(jsText, /node\.style\.transitionDelay = "";/, "reveal stagger is cleared after animating");

    for (const path of ["/login", "/signup"]) {
      const auth = await fetch(`${BASE}${path}`);
      assert.equal(auth.status, 200, path);
      const authHtml = await auth.text();
      assert.match(authHtml, /<div id="app">/, `${path} should serve the SPA shell`);
      assert.match(authHtml, /\/app\.js/);
    }
  });

  it("registers an account with a seeded workspace and Brain", async () => {
    const res = await api("/api/auth/register", {
      body: { username: "founder", password: "supersecret123", name: "Founder", workspaceName: "Acme Labs" },
      useCookie: false,
    });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    assert.equal(res.json.user.username, "founder");
    assert.equal(res.json.workspace.name, "Acme Labs");
    assert.equal(res.json.workspace.onboarded, false);
    assert.equal(res.json.workspace.plan, "agents");
    assert.equal(res.json.workspace.credits, 250);
    assert.ok(res.json.workspace.brain.length >= 3);
    assert.ok(res.json.workspace.roster.length >= 20);
    assert.ok(res.json.workspace.apps.some((a: any) => a.id === "hubspot"));
    assert.equal(res.json.workspace.model.provider, "deepseek");
    assert.equal(res.json.workspace.model.needsSetup, false);
    assert.ok(res.json.workspace.model.configuredProviders.includes("deepseek"));
    assert.ok(res.json.workspace.model.providers.length >= 4);
    assert.ok(res.json.workspace.model.providers.some((p: any) => p.id === "deepseek" && p.configured === true && p.selected === true));
    assert.ok(cookie.startsWith("wf24_agents_session="));
  });

  it("keeps the landing homepage at / and serves the workspace shell at /app once signed in", async () => {
    const home = await fetch(`${BASE}/`, { headers: { cookie } });
    assert.equal(home.status, 200);
    const homeHtml = await home.text();
    assert.match(homeHtml, /Hire AI employees who/);
    assert.match(homeHtml, /\/landing\.css/);
    assert.doesNotMatch(homeHtml, /<div id="app">/, "signed-in visitors still get the public homepage at /");

    for (const path of ["/app", "/app/"]) {
      const res = await fetch(`${BASE}${path}`, { headers: { cookie } });
      assert.equal(res.status, 200, path);
      const html = await res.text();
      assert.match(html, /<div id="app">/);
      assert.match(html, /\/app\.js/);
      assert.doesNotMatch(html, /\/landing\.css/);
    }
  });

  it("rejects duplicate registration and bad logins", async () => {
    const dup = await api("/api/auth/register", {
      body: { username: "founder", password: "supersecret123" },
      useCookie: false,
    });
    assert.equal(dup.status, 409);
    const bad = await api("/api/auth/login", {
      body: { username: "founder", password: "wrong-password" },
      useCookie: false,
    });
    assert.equal(bad.status, 401);
  });

  it("completes onboarding with real provisioned members and starter automations", async () => {
    const res = await api("/api/workspace/onboarding", {
      body: { agents: ["content-strategist", "customer-support-specialist"] },
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const ws = res.json.workspace;
    assert.equal(ws.onboarded, true);
    assert.equal(ws.agents.length, 2);
    assert.equal(ws.automations.length, 2);
    assert.ok(ws.automations.every((a: any) => a.nextRunAt));

    const members = await api("/api/members");
    assert.equal(members.status, 200);
    const ids = members.json.members.map((m: any) => m.id);
    assert.ok(ids.includes("content-strategist"));
    assert.ok(ids.includes("customer-support-specialist"));
    // Agents plan = separate individual agents; Teams collaboration lives in the Teams app.
    assert.ok(!ids.includes("team-leader"));
  });

  it("runs workspace agents on the platform DeepSeek key and rejects user provider setup", async () => {
    const boot = await api("/api/bootstrap");
    assert.equal(boot.status, 200, JSON.stringify(boot.json));
    const ws = boot.json.workspace;
    assert.equal(ws.model.provider, "deepseek");
    assert.equal(ws.model.needsSetup, false);
    assert.ok(ws.model.configuredProviders.includes("deepseek"));
    const deepseek = ws.model.providers.find((p: any) => p.id === "deepseek");
    assert.equal(deepseek.configured, true);
    assert.equal(deepseek.enabled, true);
    assert.equal(deepseek.selected, true);
    for (const agent of ws.agents) {
      assert.equal(agent.provider, "deepseek");
      assert.equal(agent.model, "deepseek-flash");
    }

    const members = await api("/api/members");
    assert.equal(members.status, 200);
    for (const member of members.json.members) {
      assert.equal(member.provider, "deepseek");
      assert.equal(member.model, "deepseek-flash");
    }

    // The platform key is synced into the workspace's encrypted secrets store.
    const secrets = await api("/api/workspace/app-secrets");
    assert.equal(secrets.status, 200);
    assert.equal(secrets.json.secrets.DEEPSEEK_API_KEY, true);

    // Users spend credits and cannot overwrite the platform provider or keys.
    const blocked = await api("/api/workspace/ai-provider", {
      method: "PUT",
      body: { provider: "openai", apiKey: "sk-user-supplied-key" },
    });
    assert.equal(blocked.status, 404);
  });

  it("ships agency playbook helpers for personal brand, outreach, decks, SOPs, and lead magnets", async () => {
    const boot = await api("/api/bootstrap");
    const roster = boot.json.workspace.roster;
    const expected = [
      "personal-brand-assistant",
      "email-outreach-writer",
      "social-media-captioner",
      "ai-deck-builder",
      "sop-builder",
      "lead-magnet-helper",
      "blog-writer",
    ];
    for (const id of expected) {
      const role = roster.find((r: any) => r.id === id);
      assert.ok(role, `expected helper role ${id} in roster`);
      assert.ok(role.prompts.length >= 3, `${id} should ship starter prompts`);
      assert.ok(role.instructions.length > 40, `${id} should ship a real briefing`);
      assert.ok(role.skills.length >= 2, `${id} should list focused skills`);
    }
  });

  it("lets the owner edit a catalog agent's briefing (per-helper context memory)", async () => {
    const before = await api("/api/bootstrap");
    const original = before.json.workspace.agents.find((a: any) => a.id === "content-strategist");
    assert.ok(original, "content-strategist should be onboarded");
    const updated = await api("/api/workspace/agents/content-strategist", {
      method: "PATCH",
      body: { instructions: "You are our content lead. Always write in short, punchy sentences." },
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.json));
    const agent = updated.json.workspace.agents.find((a: any) => a.id === "content-strategist");
    assert.match(agent.instructions, /short, punchy sentences/);
    // Restore the template briefing so later tests see the shipped role.
    const restored = await api("/api/workspace/agents/content-strategist", {
      method: "PATCH",
      body: { instructions: original.instructions },
    });
    assert.equal(restored.status, 200, JSON.stringify(restored.json));
    const after = restored.json.workspace.agents.find((a: any) => a.id === "content-strategist");
    assert.equal(after.instructions, original.instructions);
  });

  it("has no Teams plan or in-app Teams collaboration endpoints", async () => {
    const boot = await api("/api/bootstrap");
    assert.equal(boot.json.workspace.plan, "agents");
    assert.equal(boot.json.workspace.teamChatAvailable, undefined);
    assert.equal(boot.json.workspace.workflows, undefined);
    assert.equal(boot.json.workspace.executions, undefined);
    assert.equal(typeof boot.json.teamsUrl, "string");
    assert.equal(boot.json.teamsUrl, "http://teams.localhost");

    const upgrade = await api("/api/workspace/upgrade", { body: {} });
    assert.equal(upgrade.status, 404);
    const plan = await api("/api/workspace/plan", { body: { plan: "teams" } });
    assert.equal(plan.status, 404);
    const teamChat = await api("/api/teamchat");
    assert.equal(teamChat.status, 404);
    const workflows = await api("/api/workflows");
    assert.equal(workflows.status, 404);
    const executions = await api("/api/executions");
    assert.equal(executions.status, 404);
  });

  it("creates, edits, and deletes a custom standalone agent", async () => {
    const created = await api("/api/workspace/agents/custom", {
      body: {
        name: "Atlas Researcher",
        category: "Operations",
        description: "Researches competitors and summarizes findings.",
        instructions: "You are Atlas. Always cite 3 sources and keep summaries under 120 words.",
        apps: ["github", "hubspot"],
        skills: ["Research", "Briefs"],
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const ws = created.json.workspace;
    assert.equal(ws.agents.length, 3);
    const agent = ws.agents.find((a: any) => a.name === "Atlas Researcher");
    assert.ok(agent, "custom agent should be listed");
    assert.equal(agent.custom, true);
    assert.equal(agent.provider, "deepseek");
    assert.equal(agent.id, "custom-atlas-researcher");
    assert.match(agent.instructions, /Always cite 3 sources/);
    assert.deepEqual(agent.skills, ["Research", "Briefs"]);
    assert.ok(agent.apps.includes("github"));
    assert.ok(agent.apps.includes("hubspot"));
    assert.ok(ws.roster.some((r: any) => r.id === agent.id && r.custom));

    const chat = await api(`/api/agents/${agent.id}/chat`);
    assert.equal(chat.status, 200, JSON.stringify(chat.json));
    assert.equal(chat.json.chat.memberId, agent.id);

    const edited = await api(`/api/workspace/agents/${agent.id}`, {
      method: "PATCH",
      body: {
        name: "Atlas",
        instructions: "You are Atlas. Always cite 5 sources.",
        apps: ["github"],
      },
    });
    assert.equal(edited.status, 200, JSON.stringify(edited.json));
    const editedAgent = edited.json.workspace.agents.find((a: any) => a.id === agent.id);
    assert.equal(editedAgent.name, "Atlas");
    assert.match(editedAgent.instructions, /cite 5 sources/);
    assert.ok(editedAgent.apps.includes("github"));
    assert.ok(!editedAgent.apps.includes("hubspot"));

    const members = await api("/api/members");
    const customMember = members.json.members.find((m: any) => m.id === agent.id);
    assert.ok(customMember, "custom agent should be provisioned as a real member");
    assert.equal(customMember.name, "Atlas");

    const removed = await api(`/api/workspace/agents/${agent.id}`, { method: "DELETE" });
    assert.equal(removed.status, 200, JSON.stringify(removed.json));
    assert.equal(removed.json.workspace.agents.length, 2);
    assert.ok(!removed.json.workspace.roster.some((r: any) => r.id === agent.id));
  });

  it("creates agent chats and returns chat history", async () => {
    const res = await api("/api/agents/content-strategist/chat");
    assert.equal(res.status, 200);
    assert.equal(res.json.chat.memberId, "content-strategist");
    assert.deepEqual(res.json.chat.messages, []);

    const boot = await api("/api/bootstrap");
    const agent = boot.json.workspace.agents.find((a: any) => a.id === "content-strategist");
    assert.equal(agent.chatId, res.json.chat.id);
  });

  it("supports Brain CRUD against the real memory store", async () => {
    const created = await api("/api/brain", {
      body: { title: "Pricing", content: "Pro plan is $49/seat.", tags: "pricing, plans" },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    assert.ok(created.json.brain.some((b: any) => b.title === "Pricing"));

    const searched = await api("/api/brain?q=Pricing");
    assert.equal(searched.status, 200);
    assert.ok(searched.json.items.some((b: any) => b.title === "Pricing"));

    const item = created.json.brain.find((b: any) => b.title === "Pricing");
    const deleted = await api(`/api/brain/${item.scope}/${item.id}`, { method: "DELETE" });
    assert.equal(deleted.status, 200);
    assert.ok(!deleted.json.brain.some((b: any) => b.id === item.id));
  });

  it("toggles app connections and agent app access", async () => {
    const disconnected = await api("/api/workspace/apps/hubspot", {
      method: "PATCH",
      body: { connected: false },
    });
    assert.equal(disconnected.status, 200);
    const hubspot = disconnected.json.workspace.apps.find((a: any) => a.id === "hubspot");
    assert.equal(hubspot.connected, false);
    const agent = disconnected.json.workspace.agents.find((a: any) => a.id === "content-strategist");
    assert.ok(!agent.apps.includes("hubspot"));

    const reconnected = await api("/api/workspace/apps/hubspot", {
      method: "PATCH",
      body: { connected: true },
    });
    const restored = reconnected.json.workspace.agents.find((a: any) => a.id === "content-strategist");
    assert.ok(restored.apps.includes("hubspot"));

    const removed = await api("/api/workspace/agents/content-strategist/apps", {
      method: "PATCH",
      body: { appId: "hubspot", allowed: false },
    });
    assert.equal(removed.status, 200);
    const afterRemove = removed.json.workspace.agents.find((a: any) => a.id === "content-strategist");
    assert.ok(!afterRemove.apps.includes("hubspot"));
  });

  it("serves app configuration metadata, assets, and workspace secrets", async () => {
    const manifest = await api("/api/integrations/manifest");
    assert.equal(manifest.status, 200, JSON.stringify(manifest.json));
    const ids = manifest.json.integrations.map((item: any) => item.id);
    for (const appId of ["hubspot", "slack", "github", "ftp", "openai", "twilio", "elevenlabs", "runway", "browser"]) {
      assert.ok(ids.includes(appId), `manifest missing ${appId}`);
    }
    const hubspotItem = manifest.json.integrations.find((item: any) => item.id === "hubspot");
    assert.match(hubspotItem.module, /^\/integrations\/hubspot\//);

    const moduleRes = await fetch(`${BASE}${hubspotItem.module}`);
    assert.equal(moduleRes.status, 200);
    assert.match(await moduleRes.text(), /teamSettings/);

    for (const [appId, fieldKey] of [["ftp", "FTP_HOST"], ["github", "GITHUB_TOKEN"]]) {
      const item = manifest.json.integrations.find((entry: any) => entry.id === appId);
      const res = await fetch(`${BASE}${item.module}`);
      assert.equal(res.status, 200);
      assert.match(await res.text(), new RegExp(fieldKey));
    }

    const registryRes = await fetch(`${BASE}/core/integration-registry.js`);
    assert.equal(registryRes.status, 200);
    assert.match(await registryRes.text(), /renderTeamAppConfigHtml/);

    const before = await api("/api/workspace/app-secrets");
    assert.equal(before.status, 200, JSON.stringify(before.json));
    assert.equal(before.json.secrets.HUBSPOT_ACCESS_TOKEN, false);
    assert.equal(before.json.secrets.GITHUB_TOKEN, false);
    assert.equal(before.json.secrets.FTP_HOST, false);

    const saved = await api("/api/team-settings/secrets", {
      method: "PUT",
      body: { HUBSPOT_ACCESS_TOKEN: "pat-test-token-123" },
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.equal(saved.json.configured.HUBSPOT_ACCESS_TOKEN, true);

    const afterSave = await api("/api/workspace/app-secrets");
    assert.equal(afterSave.status, 200);
    assert.equal(afterSave.json.secrets.HUBSPOT_ACCESS_TOKEN, true);
  });

  it("creates, updates, and deletes automations", async () => {
    const created = await api("/api/automations", {
      body: {
        name: "Weekly blog ideas",
        agent: "content-strategist",
        schedule: "Every Monday at 8:00",
        prompt: "List five blog ideas from the Brain.",
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const aut = created.json.automation;
    assert.equal(aut.schedule, "Every Monday at 8:00");
    assert.ok(aut.next_run_at);

    const paused = await api(`/api/automations/${aut.id}`, {
      method: "PATCH",
      body: { enabled: false },
    });
    assert.equal(paused.status, 200);
    assert.equal(paused.json.automation.enabled, false);
    assert.equal(paused.json.automation.next_run_at, null);

    const removed = await api(`/api/automations/${aut.id}`, { method: "DELETE" });
    assert.equal(removed.status, 200);
    assert.ok(!removed.json.workspace.automations.some((a: any) => a.id === aut.id));
  });

  it("fires event automations through the events endpoint", async () => {
    const created = await api("/api/automations", {
      body: {
        name: "Dependabot triage",
        agent: "content-strategist",
        schedule: "On new GitHub Dependabot alert",
        prompt: "Summarize the alert.",
        enabled: false,
      },
    });
    assert.equal(created.status, 201);
    const noMatch = await api("/api/automations/events", {
      body: { event: "github.dependabot.alert" },
    });
    assert.equal(noMatch.status, 200);
    assert.equal(noMatch.json.matched, 0);
  });

  it("enforces the Agents plan agent limit", async () => {
    const third = await api("/api/workspace/agents", { body: { roleId: "sales-representative" } });
    assert.equal(third.status, 201, JSON.stringify(third.json));
    assert.equal(third.json.workspace.agents.length, 3);

    const fourth = await api("/api/workspace/agents", { body: { roleId: "software-engineer" } });
    assert.equal(fourth.status, 400);
    assert.equal(fourth.json.code, "agent_limit");

    const custom = await api("/api/workspace/agents/custom", {
      body: { name: "Overflow Agent", category: "Operations", description: "Should not be created." },
    });
    assert.equal(custom.status, 400);
    assert.equal(custom.json.code, "agent_limit");
  });

  it("enforces the agent limit when two hires race concurrently", async () => {
    const drop = await api("/api/workspace/agents/sales-representative", { method: "DELETE" });
    assert.equal(drop.status, 200, JSON.stringify(drop.json));
    assert.equal(drop.json.workspace.agents.length, 2);

    const [a, b] = await Promise.all([
      api("/api/workspace/agents", { body: { roleId: "sales-representative" } }),
      api("/api/workspace/agents", { body: { roleId: "software-engineer" } }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [201, 400]);
    const limited = a.status === 400 ? a : b;
    assert.equal(limited.json.code, "agent_limit");

    const boot = await api("/api/bootstrap");
    assert.equal(boot.json.workspace.agents.length, 3);
  });

  it("repairs legacy workspaces that were stored with more than 3 agents", async () => {
    const boot = await api("/api/bootstrap");
    const wsId = boot.json.workspace.id;
    assert.ok(wsId);
    // Simulate a workspace created by an older build (Teams upgrade era).
    process.env.AGENTS_STATE_ROOT = stateDir;
    process.env.TEAMS_SECRETS_KEY = SECRETS_KEY;
    const store = await import("../lib/store.js");
    const legacy = store.readWorkspace(wsId);
    assert.ok(legacy);
    legacy.agents.push("product-manager");
    store.writeWorkspace(legacy);
    assert.equal(store.readWorkspace(wsId)!.agents.length, 4);

    const repaired = await api("/api/bootstrap");
    assert.equal(repaired.status, 200);
    assert.equal(repaired.json.workspace.agents.length, 3);
    assert.ok(!repaired.json.workspace.agents.some((a: any) => a.id === "product-manager"));
    assert.equal(store.readWorkspace(wsId)!.agents.length, 3);
    assert.ok(
      store.readWorkspace(wsId)!.activity.some((entry) => /over the 3-agent limit/.test(entry.text)),
    );

    const again = await api("/api/workspace/agents", { body: { roleId: "product-manager" } });
    assert.equal(again.status, 400);
    assert.equal(again.json.code, "agent_limit");
  });

  it("exposes one plan with monthly, quarterly, and annual pricing plus repriced credit top-up packs", async () => {
    const res = await api("/api/billing/pricing", { useCookie: false });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const { pricing, topups, trial, provider } = res.json;
    assert.equal(provider, "demo");
    assert.equal(pricing.length, 1, "one simple plan");
    assert.deepEqual(pricing.map((t: any) => t.id), ["agents"]);
    assert.deepEqual(pricing.map((t: any) => t.credits_per_month), [250]);
    assert.deepEqual(pricing.map((t: any) => t.max_agents), [32]);
    assert.deepEqual(pricing.map((t: any) => t.monthly_cents), [4850]);
    assert.deepEqual(pricing.map((t: any) => t.quarterly_cents), [7080]);
    assert.deepEqual(pricing.map((t: any) => t.annual_cents), [18720]);
    assert.equal(pricing[0].monthly_cents, 4850, "monthly price matches Sintra's $48.50/mo");
    assert.equal(pricing[0].quarterly_cents, 7080, "quarterly price matches $23.60/mo billed every three months");
    assert.equal(pricing[0].annual_cents, 18720, "annual price matches $15.60/mo billed yearly");
    assert.equal(topups.length, 3);
    assert.deepEqual(topups.map((p: any) => p.credits), [250, 1000, 3000]);
    assert.deepEqual(topups.map((p: any) => p.price_cents), [1900, 6900, 19500]);
    const annualCostPerCredit = pricing[0].annual_cents / (pricing[0].credits_per_month * 12);
    for (const pack of topups) {
      assert.ok(
        pack.price_cents / pack.credits > annualCostPerCredit,
        `${pack.id} top-up must cost more per credit than the annual plan`,
      );
    }
    assert.deepEqual(trial, { credits_per_month: 250, max_agents: 3 });
  });

  it("starts on the free trial and rejects invalid billing inputs", async () => {
    const billing = await api("/api/billing");
    assert.equal(billing.status, 200, JSON.stringify(billing.json));
    assert.equal(billing.json.billing.subscribed, false);
    assert.equal(billing.json.billing.tier, "trial");
    assert.equal(billing.json.billing.provider, "demo");

    const badTier = await api("/api/billing/checkout", {
      body: { tier: "enterprise", interval: "monthly" },
    });
    assert.equal(badTier.status, 400);
    assert.equal(badTier.json.code, "unknown_tier");

    const badInterval = await api("/api/billing/checkout", {
      body: { tier: "agents", interval: "weekly" },
    });
    assert.equal(badInterval.status, 400);
    assert.equal(badInterval.json.code, "invalid_interval");

    const badPack = await api("/api/billing/checkout", {
      body: { kind: "topup", pack_id: "credits-999999" },
    });
    assert.equal(badPack.status, 400);
    assert.equal(badPack.json.code, "unknown_pack");
  });

  it("tops up credits without losing them on subscription changes", async () => {
    const before = await api("/api/bootstrap");
    const creditsBefore = before.json.workspace.credits;

    const topup = await api("/api/billing/checkout", {
      body: { kind: "topup", pack_id: "credits-250" },
    });
    assert.equal(topup.status, 200, JSON.stringify(topup.json));
    assert.equal(topup.json.demo, true);
    assert.match(topup.json.url, /\/billing\?checkout=success&demo=1$/);
    assert.equal(topup.json.workspace.credits, creditsBefore + 250);
    assert.equal(topup.json.billing.topup_credits, 250);
    assert.ok(topup.json.billing.payments.some((p: any) => p.type === "topup" && p.credits === 250));

    const monthly = await api("/api/billing/checkout", {
      body: { tier: "agents", interval: "monthly" },
    });
    assert.equal(monthly.status, 200, JSON.stringify(monthly.json));
    assert.equal(monthly.json.demo, true);
    assert.equal(monthly.json.billing.tier, "agents");
    assert.equal(monthly.json.billing.interval, "monthly");
    assert.equal(monthly.json.billing.subscribed, true);
    assert.equal(monthly.json.billing.credits_per_month, 250);
    assert.equal(monthly.json.billing.max_agents, 32);
    // Plan credits reset to 250 while the 250 top-up credits carry over.
    assert.equal(monthly.json.workspace.credits, 500);
    assert.equal(monthly.json.billing.topup_credits, 250);
    assert.equal(monthly.json.workspace.maxAgents, 32);
    assert.ok(monthly.json.billing.payments.some((p: any) => p.type === "subscription" && p.amount_cents === 4850));

    const quarterly = await api("/api/billing/checkout", {
      body: { tier: "agents", interval: "quarterly" },
    });
    assert.equal(quarterly.status, 200, JSON.stringify(quarterly.json));
    assert.equal(quarterly.json.billing.tier, "agents");
    assert.equal(quarterly.json.billing.interval, "quarterly");
    assert.equal(quarterly.json.billing.topup_credits, 250);
    assert.ok(quarterly.json.billing.payments.some((p: any) => p.type === "subscription" && p.amount_cents === 7080));

    const annual = await api("/api/billing/checkout", {
      body: { tier: "agents", interval: "annual" },
    });
    assert.equal(annual.status, 200, JSON.stringify(annual.json));
    assert.equal(annual.json.billing.tier, "agents");
    assert.equal(annual.json.billing.interval, "annual");
    assert.equal(annual.json.billing.credits_per_month, 250);
    assert.equal(annual.json.billing.max_agents, 32);
    assert.equal(annual.json.workspace.maxAgents, 32);
    assert.equal(annual.json.billing.topup_credits, 250);
    assert.ok(annual.json.billing.payments.some((p: any) => p.type === "subscription" && p.amount_cents === 18720));

    // The plan unlocks all 32 employees beyond the 3-agent trial limit.
    const extra = await api("/api/workspace/agents", { body: { roleId: "product-manager" } });
    assert.equal(extra.status, 201, JSON.stringify(extra.json));
    assert.ok(extra.json.workspace.agents.length >= 4);

    // Retired tier ids from older links and workspaces resolve to the one plan.
    const legacy = await api("/api/billing/checkout", {
      body: { tier: "pro", interval: "monthly" },
    });
    assert.equal(legacy.status, 200, JSON.stringify(legacy.json));
    assert.equal(legacy.json.billing.tier, "agents");
    assert.equal(legacy.json.billing.max_agents, 32);
  });

  it("returns a billing portal URL and keeps payment history", async () => {
    const portal = await api("/api/billing/portal", { body: {} });
    assert.equal(portal.status, 200, JSON.stringify(portal.json));
    assert.equal(portal.json.demo, true);
    assert.equal(portal.json.url, `${BASE}/billing?portal=demo`);

    const billing = await api("/api/billing");
    assert.equal(billing.status, 200);
    const types = new Set(billing.json.billing.payments.map((p: any) => p.type));
    assert.ok(types.has("topup"));
    assert.ok(types.has("subscription"));
    assert.ok(billing.json.billing.payments.every((p: any) => p.status === "paid" && p.amount_cents > 0));
  });

  it("verifies Stripe signatures and funds top-ups idempotently from webhooks", async () => {
    const secret = "whsec_test_secret";
    const previous = process.env.STRIPE_WEBHOOK_SECRET;
    process.env.STRIPE_WEBHOOK_SECRET = secret;
    try {
      const { handleStripeWebhook, verifyStripeSignature } = await import("../lib/billing.js");
      const boot = await api("/api/bootstrap");
      const wsId = boot.json.workspace.id;
      assert.ok(wsId);
      const creditsBefore = boot.json.workspace.credits;
      const payload = JSON.stringify({
        id: "evt_test_topup_1",
        type: "checkout.session.completed",
        data: {
          object: {
            id: "cs_test_topup_1",
            mode: "payment",
            payment_status: "paid",
            amount_total: 6900,
            currency: "usd",
            metadata: {
              workspace_id: wsId,
              kind: "topup",
              pack_id: "credits-1000",
              credits: "1000",
            },
          },
        },
      });
      const t = Math.floor(Date.now() / 1000);
      const sign = (sig: string) => `t=${t},v1=${sig}`;
      const goodSig = sign(createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex"));
      const badSig = sign("deadbeef");
      assert.equal(verifyStripeSignature(payload, goodSig, secret), true);
      assert.equal(verifyStripeSignature(payload, badSig, secret), false);

      await assert.rejects(
        () => handleStripeWebhook(payload, badSig),
        /Invalid Stripe webhook signature/,
      );
      await handleStripeWebhook(payload, goodSig);

      const afterWebhook = await api("/api/bootstrap");
      assert.equal(afterWebhook.json.workspace.credits, creditsBefore + 1000);
      assert.ok(
        afterWebhook.json.workspace.billing.payments.some(
          (p: any) => p.id === "checkout_cs_test_topup_1" && p.type === "topup" && p.credits === 1000,
        ),
      );

      // Replaying the same Stripe event must not double-fund the workspace.
      await handleStripeWebhook(payload, goodSig);
      const afterReplay = await api("/api/bootstrap");
      assert.equal(afterReplay.json.workspace.credits, creditsBefore + 1000);
    } finally {
      if (previous === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
      else process.env.STRIPE_WEBHOOK_SECRET = previous;
    }
  });

  it("logs out and revokes the session", async () => {
    const out = await api("/api/auth/logout", { method: "POST", body: {} });
    assert.equal(out.status, 200);
    const after = await api("/api/bootstrap");
    assert.equal(after.status, 401);
  });

  it("onboards a new account with a custom agent from scratch", async () => {
    const reg = await api("/api/auth/register", {
      body: { username: "solo", password: "supersecret123", name: "Solo", workspaceName: "Solo Studio" },
      useCookie: false,
    });
    assert.equal(reg.status, 201, JSON.stringify(reg.json));
    const onboarded = await api("/api/workspace/onboarding", {
      body: {
        agents: ["__custom_0"],
        customAgents: [
          {
            name: "Nova Writer",
            category: "Marketing",
            description: "Writes sharp B2B copy.",
            instructions: "You are Nova. Write in short, punchy sentences.",
            apps: ["hubspot"],
          },
        ],
      },
    });
    assert.equal(onboarded.status, 200, JSON.stringify(onboarded.json));
    const ws = onboarded.json.workspace;
    assert.equal(ws.agents.length, 1);
    assert.equal(ws.agents[0].name, "Nova Writer");
    assert.equal(ws.agents[0].custom, true);
    assert.equal(ws.automations.length, 1);
    assert.equal(ws.plan, "agents");
    assert.equal(ws.teamChatAvailable, undefined);

    const chat = await api(`/api/agents/${ws.agents[0].id}/chat`);
    assert.equal(chat.status, 200, JSON.stringify(chat.json));
  });
});

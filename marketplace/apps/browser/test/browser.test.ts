import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { WebSocketServer, type WebSocket } from "ws";
import {
  browserClick,
  browserNavigate,
  browserPressKey,
  browserRead,
  browserScreenshot,
  browserScroll,
  browserType,
  browserWait,
  disposeAllBrowserStates,
  normalizeHttpUrl,
} from "../host/browser.js";
import {
  DEFAULT_CDP_ENDPOINT,
  getCdpVersion,
  normalizeCdpEndpoint,
  resolveCdpEndpoint,
  rewriteWebSocketUrl,
} from "../host/cdp.js";
import { validateBrowserCdp } from "../host/credentials.js";
import {
  clampSearchLimit,
  decodeSearchResultUrl,
  formatSearchSummary,
  parseBingResults,
  parseDuckDuckGoResults,
  webSearch,
} from "../host/search.js";
import { buildBrowserMemberTools } from "../host/member-tools.js";
import { executeAppWorkflowStep, workflowSteps } from "../host/workflow.js";
import { memberCanSearchWeb, memberCanUseBrowser, memberContextLines } from "../host/chat.js";
import plugin from "../plugin.js";
import { piHarnessAdapter } from "../../../../bot/lib/harness/pi-adapter.js";
import type { WorkflowExecuteHelpers } from "../../../../bot/lib/app-plugin.js";
import type { StepRunContext, WorkflowStep } from "../../../../bot/lib/types.js";
import { updateTeam, updateTeamSecrets } from "../../../../bot/lib/team-settings.js";
import { assignMemberApp, createMember } from "../../../../bot/lib/team.js";
import { memberWorkspaceDir, withTeam } from "../../../../bot/lib/paths.js";
import { workflowConfigString, workflowIsTruthyWhen } from "../../../../bot/lib/workflow-step-kit.js";
import { createMaterializedTempTeam, removeTempTeam } from "../../../../test/temp-team.js";

const DDG_SEARCH_FIXTURE = `<html><body>
<div class="result results_links">
  <h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fdocs%3Fa%3D1%26b%3D2&amp;rut=abc">Example <b>Docs</b></a></h2>
  <a class="result__snippet" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fdocs">Official &amp; <b>great</b> docs &#39;here&#39;</a>
</div>
<div class="result results_links">
  <a class="result__a" href="https://duckduckgo.com/y.js?ad_domain=ads.example&amp;u3=abc">Sponsored Ad</a>
  <a class="result__snippet">Buy now</a>
</div>
<div class="result results_links">
  <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fdocs%3Fa%3D1%26b%3D2">Duplicate Docs</a>
  <a class="result__snippet">Duplicate should drop</a>
</div>
<div class="result results_links">
  <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fmozilla.org%2Fen-US%2F">Mozilla</a>
  <a class="result__snippet">Browser maker</a>
</div>
</body></html>`;

const DDG_CHALLENGE_FIXTURE = `<html><body>
<div class="anomaly-modal">Please verify you are a human</div>
<form class="challenge-form" action="//duckduckgo.com/anomaly.js"></form>
</body></html>`;

const BING_TARGET_URL = "https://nodejs.org/en/";
const BING_ENCODED_URL = `a1${Buffer.from(BING_TARGET_URL).toString("base64url")}`;

const BING_SEARCH_FIXTURE = `<html><body><ol id="b_results">
<li class="b_algo">
  <h2><a target="_blank" href="https://www.bing.com/ck/a?!&amp;&amp;p=x&amp;u=${BING_ENCODED_URL}&amp;ntb=1"><strong>Node.js</strong> Documentation</a></h2>
  <div class="b_caption"><p class="b_lineclamp2">JavaScript runtime &amp; docs</p></div>
</li>
<li class="b_ad">
  <h2><a href="https://www.bing.com/ck/a?u=a1aHR0cHM6Ly9hZHMuZXhhbXBsZS8">Ad Result</a></h2>
  <div class="b_caption"><p>Sponsored</p></div>
</li>
<li class="b_algo b_ad">
  <h2><a href="https://www.bing.com/ck/a?u=a1aHR0cHM6Ly9hZHMuZXhhbXBsZS8">Ad Alg Result</a></h2>
  <div class="b_caption"><p>Sponsored</p></div>
</li>
<li class="b_algo">
  <h2><a target="_blank" href="https://example.org/guide">Guide &amp; Tips</a></h2>
  <div class="b_caption"><p>Full guide <span>here</span></p></div>
</li>
</ol></body></html>`;

const TEAM_ON = createMaterializedTempTeam("browser-on");
const TEAM_OFF = createMaterializedTempTeam("browser-off");
const MEMBER = "browser-tester";
const OTHER_MEMBER = "browser-other";

type FakeTarget = {
  targetId: string;
  browserContextId: string;
  url: string;
};

type FakeCdpServer = {
  server: Server;
  wss: WebSocketServer;
  origin: string;
  state: {
    contexts: string[];
    targets: Map<string, FakeTarget>;
    sessions: Map<string, string>;
    navigations: Array<{ sessionId: string; url: string }>;
    mouseEvents: Array<Record<string, unknown>>;
    keyEvents: Array<Record<string, unknown>>;
    insertedTexts: string[];
    closedTargets: string[];
    disposedContexts: string[];
    duckduckgoHtml: string;
    bingHtml: string;
  };
};

const fake: FakeCdpServer = {
  server: null as unknown as Server,
  wss: null as unknown as WebSocketServer,
  origin: "",
  state: {
    contexts: [],
    targets: new Map(),
    sessions: new Map(),
    navigations: [],
    mouseEvents: [],
    keyEvents: [],
    insertedTexts: [],
    closedTargets: [],
    disposedContexts: [],
    duckduckgoHtml: DDG_CHALLENGE_FIXTURE,
    bingHtml: BING_SEARCH_FIXTURE,
  },
};

function resetFakeState(): void {
  fake.state.contexts = [];
  fake.state.targets.clear();
  fake.state.sessions.clear();
  fake.state.navigations = [];
  fake.state.mouseEvents = [];
  fake.state.keyEvents = [];
  fake.state.insertedTexts = [];
  fake.state.closedTargets = [];
  fake.state.disposedContexts = [];
  fake.state.duckduckgoHtml = DDG_CHALLENGE_FIXTURE;
  fake.state.bingHtml = BING_SEARCH_FIXTURE;
}

function pageTitleFor(url: string): string {
  if (url.includes("example.com")) return "Example Domain";
  if (url.includes("bing.com")) return "Bing";
  if (url.includes("duckduckgo.com")) return "DuckDuckGo";
  return `Page ${url}`;
}

function htmlForUrl(url: string): string {
  if (url.startsWith("https://html.duckduckgo.com/html/")) {
    return fake.state.duckduckgoHtml;
  }
  if (url.startsWith("https://www.bing.com/search")) {
    return fake.state.bingHtml;
  }
  return `<html><head><title>${pageTitleFor(url)}</title></head><body>Generic page</body></html>`;
}

function sendCdp(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === 1) ws.send(JSON.stringify(payload));
}

function handleEvaluate(expression: string, target: FakeTarget): Record<string, unknown> {
  if (expression.includes("interactive.push")) {
    return {
      title: pageTitleFor(target.url),
      url: target.url,
      text: `Visible text for ${target.url}`,
      interactive: [
        {
          ref: "e1",
          tag: "a",
          type: null,
          label: "More information",
          href: "https://iana.org/domains/example",
        },
      ],
    };
  }
  if (expression.includes("outerHTML")) {
    return { html: htmlForUrl(target.url) };
  }
  if (expression.includes("getBoundingClientRect")) {
    if (expression.includes("#missing") || expression.includes('"e99"')) {
      return { found: false };
    }
    return {
      found: true,
      x: 100,
      y: 50,
      width: 80,
      height: 24,
      label: "More information",
    };
  }
  if (expression.includes(".focus()")) {
    return { found: !expression.includes("#missing") };
  }
  if (expression.includes("el.click()")) {
    return { ok: true };
  }
  if (expression.includes("scrollBy") || expression.includes("scrollTo")) {
    if (expression.includes("window.scrollTo(0, height)")) {
      return { scroll_y: 1800, scroll_height: 2400 };
    }
    if (expression.includes("window.scrollBy(0, -600)")) {
      return { scroll_y: 0, scroll_height: 2400 };
    }
    if (expression.includes("window.scrollBy(0, 600)")) {
      return { scroll_y: 600, scroll_height: 2400 };
    }
    return { scroll_y: 0, scroll_height: 2400 };
  }
  if (expression.includes("Boolean(document.querySelector(")) {
    if (expression.includes("missing")) return { found: false };
    return { found: true };
  }
  if (expression.includes("document.title ||") && expression.includes("location.href")) {
    return { title: pageTitleFor(target.url), url: target.url };
  }
  return { ok: true };
}

function wireFakeCdp(ws: WebSocket): void {
  ws.on("message", (raw) => {
    let message: {
      id?: number;
      method?: string;
      params?: Record<string, unknown>;
      sessionId?: string;
    };
    try {
      message = JSON.parse(String(raw)) as typeof message;
    } catch {
      return;
    }
    if (typeof message.id !== "number" || !message.method) return;
    const id = message.id;
    const method = message.method;
    const params = message.params || {};
    const sessionId = message.sessionId;
    const targetIdFromSession = sessionId ? fake.state.sessions.get(sessionId) : undefined;
    const target = targetIdFromSession ? fake.state.targets.get(targetIdFromSession) : undefined;

    const fail = (msg: string) =>
      sendCdp(ws, { id, error: { code: -32000, message: msg } });

    switch (method) {
      case "Target.createBrowserContext": {
        const contextId = `ctx-${fake.state.contexts.length + 1}`;
        fake.state.contexts.push(contextId);
        sendCdp(ws, { id, result: { browserContextId: contextId } });
        return;
      }
      case "Target.createTarget": {
        const targetId = `tgt-${fake.state.targets.size + 1}-${Math.random()
          .toString(16)
          .slice(2, 6)}`;
        fake.state.targets.set(targetId, {
          targetId,
          browserContextId: String(params.browserContextId || ""),
          url: String(params.url || "about:blank"),
        });
        sendCdp(ws, { id, result: { targetId } });
        return;
      }
      case "Target.attachToTarget": {
        const targetId = String(params.targetId || "");
        if (!fake.state.targets.has(targetId)) {
          fail("No target with given id");
          return;
        }
        const sessionIdOut = `ses-${targetId}`;
        fake.state.sessions.set(sessionIdOut, targetId);
        sendCdp(ws, { id, result: { sessionId: sessionIdOut } });
        return;
      }
      case "Target.closeTarget": {
        const targetId = String(params.targetId || "");
        fake.state.closedTargets.push(targetId);
        fake.state.targets.delete(targetId);
        sendCdp(ws, { id, result: {} });
        return;
      }
      case "Target.disposeBrowserContext": {
        fake.state.disposedContexts.push(String(params.browserContextId || ""));
        sendCdp(ws, { id, result: {} });
        return;
      }
      case "Page.enable":
      case "Runtime.enable": {
        sendCdp(ws, { id, result: {} });
        return;
      }
      case "Page.navigate": {
        if (!target) {
          fail("No target for session");
          return;
        }
        const url = String(params.url || "");
        target.url = url;
        fake.state.navigations.push({ sessionId: String(sessionId), url });
        sendCdp(ws, { id, result: { frameId: "frame-1" } });
        sendCdp(ws, {
          method: "Page.loadEventFired",
          params: { timestamp: Date.now() / 1000 },
          ...(sessionId ? { sessionId } : {}),
        });
        return;
      }
      case "Runtime.evaluate": {
        if (!target) {
          fail("No target for session");
          return;
        }
        const expression = String(params.expression || "");
        const value = JSON.stringify(handleEvaluate(expression, target));
        sendCdp(ws, { id, result: { result: { type: "string", value } } });
        return;
      }
      case "Input.dispatchMouseEvent": {
        fake.state.mouseEvents.push({ ...params, sessionId });
        sendCdp(ws, { id, result: {} });
        return;
      }
      case "Input.insertText": {
        const text = String(params.text || "");
        if (text === "FAIL") {
          fail("simulated input failure");
          return;
        }
        fake.state.insertedTexts.push(text);
        sendCdp(ws, { id, result: {} });
        return;
      }
      case "Input.dispatchKeyEvent": {
        fake.state.keyEvents.push({ ...params, sessionId });
        sendCdp(ws, { id, result: {} });
        return;
      }
      case "Page.captureScreenshot": {
        sendCdp(ws, {
          id,
          result: { data: Buffer.from("fakepng").toString("base64") },
        });
        return;
      }
      default: {
        if (!target && sessionId) {
          fail(`Unknown session for ${method}`);
          return;
        }
        sendCdp(ws, { id, result: {} });
      }
    }
  });
}

async function startFakeCdp(): Promise<void> {
  const server = createServer((req, res) => {
    if (req.url === "/json/version") {
      const address = server.address();
      const port = address && typeof address !== "string" ? address.port : 0;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          Browser: "FakeChrome/1.0",
          "Protocol-Version": "1.3",
          "User-Agent": "FakeChrome/1.0",
          webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/fake`,
        }),
      );
      return;
    }
    res.writeHead(404).end();
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    if (req.url !== "/devtools/browser/fake") {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
      wireFakeCdp(ws);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fake CDP server did not bind");
  fake.server = server;
  fake.wss = wss;
  fake.origin = `http://127.0.0.1:${address.port}`;
}

async function stopFakeCdp(): Promise<void> {
  for (const client of fake.wss.clients) {
    try {
      client.terminate();
    } catch {
      // ignore
    }
  }
  await new Promise<void>((resolve) => fake.wss.close(() => resolve()));
  await new Promise<void>((resolve, reject) =>
    fake.server.close((err) => (err ? reject(err) : resolve())),
  );
}

const fakeToolsContext = {
  memberId: MEMBER,
  secrets: { BROWSER_CDP_URL: true },
  apps: [
    {
      id: "browser",
      assignment: {
        permissions: {
          tools: [
            "browser.navigate",
            "browser.read",
            "browser.interact",
            "browser.search",
            "browser.screenshot",
          ],
          procedures: [
            "browser.open-page",
            "browser.read-page",
            "browser.interact-page",
            "browser.web-search",
            "browser.capture-screenshot",
          ],
        },
      },
    },
  ],
};

describe("Browser app", () => {
  const originalEnvEndpoint = process.env.BROWSER_CDP_URL;

  before(async () => {
    await startFakeCdp();
    delete process.env.BROWSER_CDP_URL;
    await withTeam(TEAM_ON, async () => {
      updateTeam({ settings: { enabled_apps: ["browser"], installed_apps: ["browser"] } });
      updateTeamSecrets({ BROWSER_CDP_URL: fake.origin });
      await createMember({
        id: MEMBER,
        name: "Browser Tester",
        description: "Tests the browser app.",
        provider: "cursor",
        model: "auto",
      });
      await createMember({
        id: OTHER_MEMBER,
        name: "Other Tester",
        description: "No browser app assigned.",
        provider: "cursor",
        model: "auto",
      });
      assignMemberApp(MEMBER, "browser", { tools: ["browser.search"], procedures: [] });
    });
    withTeam(TEAM_OFF, () => {
      updateTeam({ settings: { enabled_apps: [], installed_apps: [] } });
    });
  });

  beforeEach(() => {
    resetFakeState();
  });

  afterEach(async () => {
    await disposeAllBrowserStates();
  });

  after(async () => {
    await disposeAllBrowserStates();
    await stopFakeCdp();
    if (originalEnvEndpoint === undefined) delete process.env.BROWSER_CDP_URL;
    else process.env.BROWSER_CDP_URL = originalEnvEndpoint;
    removeTempTeam(TEAM_ON);
    removeTempTeam(TEAM_OFF);
  });

  it("registers the drop-in plugin and workflow step types", () => {
    assert.equal(plugin.id, "browser");
    assert.equal(typeof plugin.buildMemberTools, "function");
    assert.equal(typeof plugin.executeWorkflowStep, "function");
    assert.deepEqual(plugin.secretKeys, ["BROWSER_CDP_URL"]);
    const stepTypes = (plugin.workflowSteps || []).map((step) => step.type);
    assert.deepEqual(stepTypes, [
      "browser.navigate",
      "browser.read",
      "browser.web_search",
      "browser.screenshot",
    ]);
    assert.equal(workflowSteps.length, 4);
  });

  describe("endpoint resolution and normalization", () => {
    it("normalizes CDP endpoints and strips /json/version", () => {
      assert.equal(normalizeCdpEndpoint("browser:9222"), "http://browser:9222");
      assert.equal(normalizeCdpEndpoint("http://browser:9222/"), "http://browser:9222");
      assert.equal(
        normalizeCdpEndpoint("https://cdp.example.com/json/version"),
        "https://cdp.example.com",
      );
      assert.equal(normalizeCdpEndpoint("ws://127.0.0.1:9222/"), "http://127.0.0.1:9222");
      assert.equal(normalizeCdpEndpoint(""), DEFAULT_CDP_ENDPOINT);
    });

    it("rewrites loopback websocket URLs for remote endpoints", () => {
      assert.equal(
        rewriteWebSocketUrl(
          "ws://127.0.0.1:9222/devtools/browser/abc",
          "http://browser:9222",
        ),
        "ws://browser:9222/devtools/browser/abc",
      );
      assert.equal(
        rewriteWebSocketUrl(
          "wss://cdp.vendor.example/devtools/browser/abc",
          "https://cdp.vendor.example",
        ),
        "wss://cdp.vendor.example/devtools/browser/abc",
      );
    });

    it("resolves input > team/env secret > default", () => {
      assert.deepEqual(resolveCdpEndpoint("http://input:9222/"), {
        endpoint: "http://input:9222",
        source: "input",
      });
      withTeam(TEAM_ON, () => {
        assert.deepEqual(resolveCdpEndpoint(), {
          endpoint: fake.origin,
          source: "configured",
        });
      });
      withTeam(TEAM_OFF, () => {
        process.env.BROWSER_CDP_URL = "http://env-host:9333/";
        try {
          assert.deepEqual(resolveCdpEndpoint(), {
            endpoint: "http://env-host:9333",
            source: "configured",
          });
        } finally {
          delete process.env.BROWSER_CDP_URL;
        }
        assert.deepEqual(resolveCdpEndpoint(), {
          endpoint: DEFAULT_CDP_ENDPOINT,
          source: "default",
        });
      });
    });
  });

  describe("health and validation", () => {
    it("validates the saved CDP endpoint against /json/version", async () => {
      await withTeam(TEAM_ON, async () => {
        const result = await validateBrowserCdp();
        assert.equal(result.ok, true);
        assert.equal(result.browser, "FakeChrome/1.0");
        assert.equal(result.protocol_version, "1.3");
        assert.equal(result.endpoint, fake.origin);
        assert.equal(result.source, "configured");
        assert.equal(result.built_in, false);
      });
    });

    it("reports unreachable endpoints and invalid candidates", async () => {
      await withTeam(TEAM_ON, async () => {
        const invalid = await validateBrowserCdp("http://[bad");
        assert.equal(invalid.ok, false);
        assert.match(invalid.error || "", /Invalid browser CDP endpoint/);

        const unreachable = await validateBrowserCdp("http://127.0.0.1:1");
        assert.equal(unreachable.ok, false);
        assert.ok(unreachable.error && unreachable.error.length > 0);
      });
    });

    it("reads browser version metadata from a live CDP endpoint", async () => {
      const version = await getCdpVersion(fake.origin, 800);
      assert.equal(version.browser, "FakeChrome/1.0");
      assert.equal(version.protocol_version, "1.3");
      assert.match(version.websocket_url, /\/devtools\/browser\/fake$/);
    });

    it("rejects an unreachable CDP endpoint with a clear error", async () => {
      await assert.rejects(
        () => getCdpVersion("http://127.0.0.1:1", 500),
        /Could not reach browser/,
      );
    });
  });

  describe("URL safety", () => {
    it("rejects non-http(s) URLs", () => {
      assert.throws(() => normalizeHttpUrl("file:///etc/passwd"), /Only http/);
      assert.throws(() => normalizeHttpUrl("javascript:alert(1)"), /Only http/);
      assert.throws(() => normalizeHttpUrl("data:text/html,hi"), /Only http/);
      assert.throws(() => normalizeHttpUrl("not a url"), /Invalid URL/);
      assert.throws(() => normalizeHttpUrl(""), /URL is required/);
      assert.equal(normalizeHttpUrl("https://example.com"), "https://example.com/");
    });

    it("rejects non-http(s) navigation before touching the browser", async () => {
      await withTeam(TEAM_ON, async () => {
        await assert.rejects(() => browserNavigate(MEMBER, "file:///etc/passwd"), /Only http/);
        assert.equal(fake.state.contexts.length, 0);
      });
    });
  });

  describe("member tools and permissions", () => {
    it("gates browser tools by app assignment permissions", () => {
      withTeam(TEAM_ON, () => {
        assert.deepEqual(buildBrowserMemberTools({ ...fakeToolsContext, apps: [] }), []);
        const searchOnly = buildBrowserMemberTools({
          memberId: MEMBER,
          secrets: {},
          apps: [{ id: "browser", assignment: { permissions: { tools: ["browser.search"] } } }],
        }).map((tool) => tool.name);
        assert.deepEqual(searchOnly, ["browser_web_search"]);

        const procedureOnly = buildBrowserMemberTools({
          memberId: MEMBER,
          secrets: {},
          apps: [
            {
              id: "browser",
              assignment: { permissions: { procedures: ["browser.web-search"] } },
            },
          ],
        }).map((tool) => tool.name);
        assert.deepEqual(procedureOnly, ["browser_web_search"]);

        const all = buildBrowserMemberTools(fakeToolsContext).map((tool) => tool.name);
        assert.deepEqual(all, [
          "browser_navigate",
          "browser_read",
          "browser_click",
          "browser_type",
          "browser_press_key",
          "browser_scroll",
          "browser_wait",
          "browser_close",
          "browser_web_search",
          "browser_screenshot",
        ]);
      });
    });

    it("exposes no tools when the browser app is not enabled for the team", () => {
      withTeam(TEAM_OFF, () => {
        assert.deepEqual(buildBrowserMemberTools(fakeToolsContext), []);
      });
    });

    it("reports member context lines only for browser members", () => {
      withTeam(TEAM_ON, () => {
        assert.equal(memberCanUseBrowser(MEMBER), true);
        assert.equal(memberCanSearchWeb(MEMBER), true);
        const lines = memberContextLines(MEMBER);
        assert.ok(lines.some((line) => line.includes("browser_web_search")));
        assert.ok(lines.some((line) => /untrusted/i.test(line)));

        assert.equal(memberCanUseBrowser(OTHER_MEMBER), false);
        assert.equal(memberCanSearchWeb(OTHER_MEMBER), false);
        assert.deepEqual(memberContextLines(OTHER_MEMBER), []);
      });
    });
  });

  describe("browser actions over CDP", () => {
    it("navigates, reads, clicks, types, presses keys, scrolls, and waits", async () => {
      await withTeam(TEAM_ON, async () => {
        const nav = await browserNavigate(MEMBER, "https://example.com");
        assert.deepEqual(nav, {
          ok: true,
          url: "https://example.com/",
          title: "Example Domain",
        });
        assert.ok(fake.state.navigations.some((n) => n.url === "https://example.com/"));

        const read = await browserRead(MEMBER);
        assert.equal(read.ok, true);
        assert.equal(read.title, "Example Domain");
        assert.equal(read.url, "https://example.com/");
        assert.match(read.text, /Visible text/);
        assert.equal(read.interactive.length, 1);
        assert.equal(read.interactive[0].ref, "e1");

        const click = await browserClick(MEMBER, { ref: "e1" });
        assert.equal(click.ok, true);
        assert.equal(click.clicked, "More information");
        assert.ok(fake.state.mouseEvents.some((event) => event.type === "mousePressed"));
        assert.ok(fake.state.mouseEvents.some((event) => event.type === "mouseReleased"));
        await assert.rejects(() => browserClick(MEMBER, { ref: "e0x" }), /Invalid element ref/);
        await assert.rejects(() => browserClick(MEMBER, { selector: "#missing" }), /Could not find/);

        const typed = await browserType(MEMBER, {
          selector: "input[name=q]",
          text: "hello",
          clear: true,
          submit: true,
        });
        assert.equal(typed.ok, true);
        assert.equal(typed.characters, 5);
        assert.equal(typed.submitted, true);
        assert.deepEqual(fake.state.insertedTexts, ["hello"]);
        assert.ok(fake.state.keyEvents.some((event) => event.key === "Enter"));

        const pressed = await browserPressKey(MEMBER, "Escape");
        assert.equal(pressed.key, "Escape");
        await assert.rejects(() => browserPressKey(MEMBER, "NotAKey"), /Unsupported key/);

        const down = await browserScroll(MEMBER, { direction: "down", amount: 600 });
        assert.equal(down.scroll_y, 600);
        assert.equal(down.direction, "down");
        const up = await browserScroll(MEMBER, { direction: "up", amount: 600 });
        assert.equal(up.scroll_y, 0);
        const bottom = await browserScroll(MEMBER, { direction: "bottom" });
        assert.equal(bottom.scroll_y, 1800);
        const top = await browserScroll(MEMBER, { direction: "top" });
        assert.equal(top.scroll_y, 0);

        const waited = await browserWait(MEMBER, { selector: "#present", ms: 500 });
        assert.equal(waited.ok, true);
        assert.equal(waited.found, true);
        const timedOut = await browserWait(MEMBER, { selector: "#missing", ms: 100 });
        assert.equal(timedOut.ok, false);
        assert.equal(timedOut.timed_out, true);
        const paused = await browserWait(MEMBER, { ms: 10 });
        assert.equal(paused.ok, true);
      });
    });

    it("surfaces CDP command failures without poisoning the page state", async () => {
      await withTeam(TEAM_ON, async () => {
        await browserNavigate(MEMBER, "https://example.com");
        await assert.rejects(
          () => browserType(MEMBER, { selector: "input", text: "FAIL" }),
          /simulated input failure/,
        );
        const read = await browserRead(MEMBER);
        assert.equal(read.ok, true);
        assert.equal(read.url, "https://example.com/");
      });
    });

    it("isolates browser contexts per member", async () => {
      await withTeam(TEAM_ON, async () => {
        await browserNavigate(MEMBER, "https://example.com");
        await browserNavigate(OTHER_MEMBER, "https://example.org");

        const contexts = fake.state.contexts;
        assert.equal(contexts.length, 2);
        assert.equal(new Set(contexts).size, 2);

        const targets = [...fake.state.targets.values()];
        assert.equal(targets.length, 2);
        assert.equal(new Set(targets.map((t) => t.browserContextId)).size, 2);

        const readA = await browserRead(MEMBER);
        const readB = await browserRead(OTHER_MEMBER);
        assert.equal(readA.url, "https://example.com/");
        assert.equal(readB.url, "https://example.org/");

        const navCount = fake.state.navigations.length;
        await browserNavigate(MEMBER, "https://example.com/two");
        assert.equal(fake.state.navigations.length, navCount + 1);
        assert.equal(fake.state.targets.size, 2);
      });
    });

    it("saves screenshots inside the member workspace and returns a chat embed", async () => {
      await withTeam(TEAM_ON, async () => {
        await browserNavigate(MEMBER, "https://example.com");
        const shot = await browserScreenshot(MEMBER);
        assert.equal(shot.ok, true);
        assert.match(shot.path, /^browser\/screenshots\/screenshot-\d+\.png$/);
        assert.ok(!shot.path.includes(".."));
        assert.equal(shot.bytes, Buffer.byteLength("fakepng"));
        const absolute = join(memberWorkspaceDir(MEMBER), shot.path);
        assert.equal(existsSync(absolute), true);
        assert.equal(readFileSync(absolute, "utf8"), "fakepng");
        assert.equal(
          shot.embed_url,
          `/api/team/${TEAM_ON}/members/${MEMBER}/workspace/file?path=${encodeURIComponent(shot.path)}&raw=1`,
        );
        assert.equal(shot.markdown, `![Example Domain](${shot.embed_url})`);
      });
    });
  });

  describe("browser_web_search", () => {
    it("parses DuckDuckGo HTML results, decoding redirects and dropping ads/duplicates", () => {
      const results = parseDuckDuckGoResults(DDG_SEARCH_FIXTURE);
      assert.equal(results.length, 2);
      assert.equal(results[0].title, "Example Docs");
      assert.equal(results[0].url, "https://example.com/docs?a=1&b=2");
      assert.equal(results[0].snippet, "Official & great docs 'here'");
      assert.equal(results[1].title, "Mozilla");
      assert.equal(results[1].url, "https://mozilla.org/en-US/");
      assert.deepEqual(parseDuckDuckGoResults(DDG_CHALLENGE_FIXTURE), []);
    });

    it("parses Bing HTML results, decoding ck/a links and dropping ads", () => {
      const results = parseBingResults(BING_SEARCH_FIXTURE);
      assert.equal(results.length, 2);
      assert.equal(results[0].title, "Node.js Documentation");
      assert.equal(results[0].url, BING_TARGET_URL);
      assert.equal(results[0].snippet, "JavaScript runtime & docs");
      assert.equal(results[1].title, "Guide & Tips");
      assert.equal(results[1].url, "https://example.org/guide");
      assert.equal(results[1].snippet, "Full guide here");
    });

    it("decodes redirect links and rejects unsafe or tracking URLs", () => {
      assert.equal(
        decodeSearchResultUrl(
          "//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fpath%3Fx%3D1",
        ),
        "https://example.com/path?x=1",
      );
      assert.equal(decodeSearchResultUrl("https://duckduckgo.com/y.js?ad=1"), null);
      assert.equal(decodeSearchResultUrl("https://www.bing.com/search?q=x"), null);
      assert.equal(
        decodeSearchResultUrl("https://www.google.com/url?q=javascript%3Aalert(1)"),
        null,
      );
      assert.equal(decodeSearchResultUrl("ftp://example.com/file"), null);
    });

    it("clamps limits and formats summaries", () => {
      assert.equal(clampSearchLimit(undefined), 5);
      assert.equal(clampSearchLimit(0), 1);
      assert.equal(clampSearchLimit(100), 10);
      assert.equal(clampSearchLimit("3"), 3);
      assert.equal(clampSearchLimit(Number.NaN), 5);
      const summary = formatSearchSummary({
        query: "example",
        engine: "bing",
        results: [
          { title: "Example", url: "https://example.com/", snippet: "An example." },
        ],
      });
      assert.match(summary, /Web search results for "example" \(bing\)/);
      assert.match(summary, /1\. Example/);
      assert.match(summary, /https:\/\/example\.com\//);
      assert.match(
        formatSearchSummary({ query: "none", engine: null, results: [] }),
        /No web results found/,
      );
    });

    it("falls back from DuckDuckGo challenge pages to Bing", async () => {
      await withTeam(TEAM_ON, async () => {
        fake.state.duckduckgoHtml = DDG_CHALLENGE_FIXTURE;
        fake.state.bingHtml = BING_SEARCH_FIXTURE;
        const result = await webSearch(MEMBER, { query: "node docs", limit: 1 });
        assert.equal(result.ok, true);
        assert.equal(result.engine, "bing");
        assert.equal(result.count, 1);
        assert.equal(result.results[0].title, "Node.js Documentation");
        assert.match(result.summary, /node docs/);
        assert.ok(fake.state.navigations.some((n) => n.url.startsWith("https://html.duckduckgo.com/html/")));
        assert.ok(fake.state.navigations.some((n) => n.url.startsWith("https://www.bing.com/search")));
        // Transient search targets are closed and the member gains no active page.
        assert.ok(fake.state.closedTargets.length >= 2);
      });
    });

    it("uses DuckDuckGo when it returns results", async () => {
      await withTeam(TEAM_ON, async () => {
        fake.state.duckduckgoHtml = DDG_SEARCH_FIXTURE;
        const result = await webSearch(MEMBER, { query: "example docs" });
        assert.equal(result.engine, "duckduckgo");
        assert.equal(result.count, 2);
        assert.match(result.summary, /Example Docs/);
        assert.equal(
          fake.state.navigations.some((n) => n.url.startsWith("https://www.bing.com/")),
          false,
        );
      });
    });

    it("returns an empty result set when neither engine yields results", async () => {
      await withTeam(TEAM_ON, async () => {
        fake.state.duckduckgoHtml = DDG_CHALLENGE_FIXTURE;
        fake.state.bingHtml = "<html><body>No results</body></html>";
        const result = await webSearch(MEMBER, { query: "zzzz", limit: 3 });
        assert.equal(result.ok, true);
        assert.equal(result.engine, null);
        assert.equal(result.count, 0);
        assert.deepEqual(result.results, []);
        assert.match(result.summary, /No web results found/);
        await assert.rejects(() => webSearch(MEMBER, { query: "   " }), /query is required/);
      });
    });

    it("exposes browser_web_search tool output shape and logs failures", async () => {
      await withTeam(TEAM_ON, async () => {
        fake.state.duckduckgoHtml = DDG_CHALLENGE_FIXTURE;
        fake.state.bingHtml = BING_SEARCH_FIXTURE;
        const tools = buildBrowserMemberTools(fakeToolsContext);
        const searchTool = tools.find((tool) => tool.name === "browser_web_search");
        const navigateTool = tools.find((tool) => tool.name === "browser_navigate");
        assert.ok(searchTool);
        assert.ok(navigateTool);

        const search = (await searchTool.execute({ query: "node", limit: 2 })) as Record<
          string,
          unknown
        >;
        assert.equal(search.ok, true);
        assert.equal(search.query, "node");
        assert.equal(search.engine, "bing");
        assert.equal(search.count, 2);
        assert.ok(Array.isArray(search.results));
        assert.match(String(search.summary), /Node\.js Documentation/);

        await assert.rejects(
          () => navigateTool.execute({ url: "file:///etc/passwd" }),
          /Only http/,
        );
        const navResult = (await navigateTool.execute({ url: "https://example.com" })) as Record<
          string,
          unknown
        >;
        assert.equal(navResult.ok, true);
        assert.equal(navResult.title, "Example Domain");
      });
    });
  });

  describe("workflow steps", () => {
    const helpers: WorkflowExecuteHelpers = {
      configString: (step, key, ctx) => workflowConfigString(step, key, ctx),
      isTruthyWhen: workflowIsTruthyWhen,
      log: () => {},
    };
    const ctx: StepRunContext = {
      defaultMemberId: MEMBER,
      input: { url: "https://example.com" },
      previous: {},
      steps: {},
    };
    const step = (type: string, config: Record<string, unknown>): WorkflowStep => ({
      id: "step-1",
      name: "Step",
      type,
      config,
    });

    it("executes navigate, read, web_search, and screenshot steps", async () => {
      await withTeam(TEAM_ON, async () => {
        fake.state.duckduckgoHtml = DDG_SEARCH_FIXTURE;
        const nav = (await executeAppWorkflowStep(
          step("browser.navigate", { url: "{{input.url}}" }),
          ctx,
          helpers,
        )) as Record<string, unknown>;
        assert.equal(nav.url, "https://example.com/");
        assert.equal(nav.title, "Example Domain");
        assert.match(String(nav.text), /Example Domain/);

        const read = (await executeAppWorkflowStep(step("browser.read", {}), ctx, helpers)) as Record<
          string,
          unknown
        >;
        assert.equal(read.title, "Example Domain");
        assert.equal(read.interactive_count, 1);
        assert.match(String(read.text), /Visible text/);

        const search = (await executeAppWorkflowStep(
          step("browser.web_search", { query: "example docs", limit: "5" }),
          ctx,
          helpers,
        )) as Record<string, unknown>;
        assert.equal(search.count, 2);
        assert.equal(search.engine, "duckduckgo");
        assert.equal(search.url, "https://example.com/docs?a=1&b=2");
        assert.equal(search.title, "Example Docs");
        assert.match(String(search.snippet), /Official/);

        const shot = (await executeAppWorkflowStep(
          step("browser.screenshot", {}),
          ctx,
          helpers,
        )) as Record<string, unknown>;
        assert.match(String(shot.path), /^browser\/screenshots\//);
        assert.match(String(shot.text), /Saved screenshot/);
        assert.match(String(shot.markdown), /^!\[.*\]\(\/api\/team\/.+\/workspace\/file\?path=browser%2Fscreenshots%2F.+&raw=1\)$/);
        assert.ok(String(shot.text).includes(String(shot.markdown)));
        assert.equal(existsSync(join(memberWorkspaceDir(MEMBER), String(shot.path))), true);

        const unknown = await executeAppWorkflowStep(
          step("browser.unknown", {}),
          ctx,
          helpers,
        );
        assert.equal(unknown, undefined);
      });
    });

    it("requires a member context for browser workflow steps", async () => {
      await assert.rejects(
        () =>
          executeAppWorkflowStep(
            step("browser.navigate", { url: "https://example.com" }),
            { ...ctx, defaultMemberId: undefined },
            helpers,
          ),
        /needs a member context/,
      );
      await assert.rejects(
        () =>
          executeAppWorkflowStep(
            step("browser.web_search", { query: "x" }),
            { ...ctx, defaultMemberId: undefined },
            helpers,
          ),
        /needs a member context/,
      );
      await assert.rejects(
        () => executeAppWorkflowStep(step("browser.navigate", { url: "" }), ctx, helpers),
        /requires a URL/,
      );
      await assert.rejects(
        () =>
          executeAppWorkflowStep(step("browser.web_search", { query: "" }), ctx, helpers),
        /requires a query/,
      );
    });
  });

  describe("Pi harness exposure", () => {
    it("passes browser_web_search through as a Pi custom tool", async () => {
      const mock = createServer((req, res) => {
        if (req.method !== "POST" || !req.url?.endsWith("/chat/completions")) {
          res.writeHead(404).end();
          return;
        }
        let raw = "";
        req.on("data", (chunk) => {
          raw += chunk;
        });
        req.on("end", () => {
          const body = JSON.parse(raw) as { messages?: Array<{ role?: string }> };
          const hasToolResult = (body.messages || []).some((m) => m.role === "tool");
          res.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-cache",
            connection: "keep-alive",
          });
          const chunk = (delta: Record<string, unknown>, finishReason: string | null) => ({
            id: "chatcmpl-browser-mock",
            object: "chat.completion.chunk",
            created: 1700000000,
            model: "mock-model",
            choices: [{ index: 0, delta, finish_reason: finishReason }],
          });
          if (!hasToolResult) {
            res.write(
              `data: ${JSON.stringify(
                chunk(
                  {
                    role: "assistant",
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_search",
                        type: "function",
                        function: {
                          name: "browser_web_search",
                          arguments: JSON.stringify({ query: "node docs", limit: 1 }),
                        },
                      },
                    ],
                  },
                  null,
                ),
              )}\n\n`,
            );
            res.write(
              `data: ${JSON.stringify(
                chunk({}, "tool_calls"),
              )}\n\n`,
            );
          } else {
            res.write(
              `data: ${JSON.stringify(
                chunk({ role: "assistant", content: "Found Node.js Documentation." }, null),
              )}\n\n`,
            );
            res.write(`data: ${JSON.stringify(chunk({}, "stop"))}\n\n`);
          }
          res.write("data: [DONE]\n\n");
          res.end();
        });
      });
      await new Promise<void>((resolve) => mock.listen(0, "127.0.0.1", () => resolve()));
      const address = mock.address();
      if (!address || typeof address === "string") throw new Error("mock LLM server did not bind");
      const baseUrl = `http://127.0.0.1:${address.port}/v1`;
      const workspace = mkdtempSync(join(tmpdir(), "browser-pi-ws-"));
      try {
        fake.state.duckduckgoHtml = DDG_CHALLENGE_FIXTURE;
        fake.state.bingHtml = BING_SEARCH_FIXTURE;
        await withTeam(TEAM_ON, async () => {
          const tools = buildBrowserMemberTools({
            memberId: MEMBER,
            secrets: { BROWSER_CDP_URL: true },
            apps: [
              {
                id: "browser",
                assignment: { permissions: { tools: ["browser.search"] } },
              },
            ],
          });
          assert.deepEqual(
            tools.map((tool) => tool.name),
            ["browser_web_search"],
          );
          const result = await piHarnessAdapter.run({
            provider: "local",
            model: "mock-model",
            memberId: MEMBER,
            memberName: "Tester",
            systemPrompt: "You are a helpful test member.",
            history: [],
            userMessage: "Search the web for node docs",
            workspaceDir: workspace,
            connection: { baseUrl, apiKey: "test-key" },
            timeoutMs: 20_000,
            tools,
          });
          assert.equal(result.harness, "pi");
          assert.equal(result.toolCalls.length, 1);
          assert.equal(result.toolCalls[0].name, "browser_web_search");
          assert.equal(result.toolCalls[0].ok, true);
          assert.match(result.reply, /Found Node\.js Documentation/);
          assert.ok(
            fake.state.navigations.some((n) => n.url.startsWith("https://www.bing.com/search")),
          );
        });
      } finally {
        rmSync(workspace, { recursive: true, force: true });
        await new Promise<void>((resolve, reject) =>
          mock.close((err) => (err ? reject(err) : resolve())),
        );
      }
    });
  });
});

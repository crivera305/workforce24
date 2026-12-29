import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, afterEach, before, describe, it } from "node:test";
import { WebSocketServer, type WebSocket } from "ws";
import {
  createBuilderSession,
  deleteBuilderSession,
  executeBuilderTool,
} from "../bot/lib/builder-agent.js";
import {
  beginBuilderBrowserHandoff,
  BUILDER_BROWSER_VIEWPORT,
  closeBuilderBrowser,
  disposeAllBuilderBrowsers,
  getBuilderBrowserState,
  openBuilderBrowser,
  readBuilderBrowser,
  requestBuilderBrowserLogin,
  restoreBuilderBrowserAwaiting,
  sendBuilderBrowserInput,
  subscribeBuilderBrowser,
  type BuilderBrowserEvent,
} from "../bot/lib/builder-browser.js";
import { withTeam } from "../bot/lib/paths.js";
import { updateTeamSecrets } from "../bot/lib/team-settings.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

const TEAM_ID = createMaterializedTempTeam("builder-browser");
const LOGIN_URL = "https://login.example.test/sign-in";

type FakeHistoryEntry = {
  id: number;
  url: string;
  title: string;
};

type FakeTarget = {
  targetId: string;
  browserContextId: string;
  url: string;
  history: FakeHistoryEntry[];
  historyIndex: number;
};

type FakeCdp = {
  server: Server | null;
  wss: WebSocketServer | null;
  origin: string;
  state: {
    contexts: string[];
    contextCookies: Map<string, string[]>;
    targets: Map<string, FakeTarget>;
    sessions: Map<string, string>;
    navigations: Array<{ sessionId: string; url: string; targetId: string }>;
    mouseEvents: Array<Record<string, unknown>>;
    keyEvents: Array<Record<string, unknown>>;
    insertedTexts: string[];
    closedTargets: string[];
    activatedTargets: string[];
    bringToFrontCalls: number;
    disposedContexts: string[];
    metrics: Array<Record<string, unknown>>;
    screencastStarts: string[];
    screencastAcks: Array<Record<string, unknown>>;
    screenshots: number;
    screencastAvailable: boolean;
    stopCalls: number;
    navigateResolutions: number;
    nextHistoryEntryId: number;
    holdNavigations: boolean;
    heldNavigations: Array<() => void>;
  };
};

const fake: FakeCdp = {
  server: null,
  wss: null,
  origin: "",
  state: {
    contexts: [],
    contextCookies: new Map(),
    targets: new Map(),
    sessions: new Map(),
    navigations: [],
    mouseEvents: [],
    keyEvents: [],
    insertedTexts: [],
    closedTargets: [],
    activatedTargets: [],
    bringToFrontCalls: 0,
    disposedContexts: [],
    metrics: [],
    screencastStarts: [],
    screencastAcks: [],
    screenshots: 0,
    screencastAvailable: true,
    stopCalls: 0,
    navigateResolutions: 0,
    nextHistoryEntryId: 1,
    holdNavigations: false,
    heldNavigations: [],
  },
};

function resetFakeState(): void {
  fake.state.contexts = [];
  fake.state.contextCookies.clear();
  fake.state.targets.clear();
  fake.state.sessions.clear();
  fake.state.navigations = [];
  fake.state.mouseEvents = [];
  fake.state.keyEvents = [];
  fake.state.insertedTexts = [];
  fake.state.closedTargets = [];
  fake.state.activatedTargets = [];
  fake.state.bringToFrontCalls = 0;
  fake.state.disposedContexts = [];
  fake.state.metrics = [];
  fake.state.screencastStarts = [];
  fake.state.screencastAcks = [];
  fake.state.screenshots = 0;
  fake.state.screencastAvailable = true;
  fake.state.stopCalls = 0;
  fake.state.navigateResolutions = 0;
  fake.state.nextHistoryEntryId = 1;
  fake.state.holdNavigations = false;
  fake.state.heldNavigations = [];
}

function targetById(id: string | undefined): FakeTarget | undefined {
  return id ? fake.state.targets.get(id) : undefined;
}

function cookiesFor(target: FakeTarget | undefined): string[] {
  if (!target) return [];
  return fake.state.contextCookies.get(target.browserContextId) ?? [];
}

function addCookie(target: FakeTarget, cookie: string): void {
  const existing = fake.state.contextCookies.get(target.browserContextId) ?? [];
  if (!existing.includes(cookie)) existing.push(cookie);
  fake.state.contextCookies.set(target.browserContextId, existing);
}

function isAuthenticated(target: FakeTarget): boolean {
  return target.url.includes("login.example.test") && cookiesFor(target).includes("auth=alice");
}

function pageTitleFor(target: FakeTarget): string {
  if (target.url === "about:blank") return "";
  if (target.url.includes("login.example.test")) {
    return isAuthenticated(target) ? "Account Dashboard" : "Sign in";
  }
  return "Example Domain";
}

function handleEvaluate(expression: string, target: FakeTarget): Record<string, unknown> {
  if (expression.includes("interactive.push")) {
    const authenticated = isAuthenticated(target);
    return {
      title: pageTitleFor(target),
      url: target.url,
      text: target.url.includes("login.example.test")
        ? authenticated
          ? "Visible text: Welcome back, alice"
          : "Visible text: Please sign in"
        : `Visible text for ${target.url}`,
      interactive: target.url.includes("login.example.test")
        ? authenticated
          ? [{ ref: "e1", tag: "button", type: null, label: "Sign out" }]
          : [
              { ref: "e1", tag: "input", type: "email", label: "Email" },
              { ref: "e2", tag: "input", type: "password", label: "Password" },
              { ref: "e3", tag: "button", type: "submit", label: "Sign in" },
            ]
        : [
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
    return { html: `<html><title>${pageTitleFor(target)}</title></html>` };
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
  if (expression.includes("scrollBy") || expression.includes("scrollTo")) {
    return { scroll_y: 600, scroll_height: 2400 };
  }
  if (expression.includes("Boolean(document.querySelector(")) {
    return { found: !expression.includes("missing") };
  }
  if (expression.includes("document.title ||") && expression.includes("location.href")) {
    return { title: pageTitleFor(target), url: target.url };
  }
  return { ok: true };
}

function sendCdp(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === 1) ws.send(JSON.stringify(payload));
}

function broadcastCdpEvent(method: string, params: Record<string, unknown>): void {
  for (const client of fake.wss?.clients ?? []) {
    sendCdp(client, { method, params });
  }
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
    const targetId = sessionId ? fake.state.sessions.get(sessionId) : undefined;
    const target = targetById(targetId);
    const fail = (msg: string) =>
      sendCdp(ws, { id, error: { code: -32000, message: msg } });

    switch (method) {
      case "Target.createBrowserContext": {
        const contextId = `ctx-${fake.state.contexts.length + 1}`;
        fake.state.contexts.push(contextId);
        fake.state.contextCookies.set(contextId, []);
        sendCdp(ws, { id, result: { browserContextId: contextId } });
        return;
      }
      case "Target.createTarget": {
        const targetIdOut = `tgt-${fake.state.targets.size + 1}`;
        const initialUrl = String(params.url || "about:blank");
        fake.state.targets.set(targetIdOut, {
          targetId: targetIdOut,
          browserContextId: String(params.browserContextId || ""),
          url: initialUrl,
          history: [
            {
              id: fake.state.nextHistoryEntryId++,
              url: initialUrl,
              title: initialUrl === "about:blank" ? "" : "Example Domain",
            },
          ],
          historyIndex: 0,
        });
        sendCdp(ws, { id, result: { targetId: targetIdOut } });
        return;
      }
      case "Target.attachToTarget": {
        const idOut = String(params.targetId || "");
        if (!fake.state.targets.has(idOut)) {
          fail("No target with given id");
          return;
        }
        const sessionOut = `ses-${idOut}`;
        fake.state.sessions.set(sessionOut, idOut);
        sendCdp(ws, { id, result: { sessionId: sessionOut } });
        return;
      }
      case "Target.activateTarget": {
        fake.state.activatedTargets.push(String(params.targetId || ""));
        sendCdp(ws, { id, result: {} });
        return;
      }
      case "Target.closeTarget": {
        const idOut = String(params.targetId || "");
        fake.state.closedTargets.push(idOut);
        fake.state.targets.delete(idOut);
        sendCdp(ws, { id, result: {} });
        return;
      }
      case "Target.disposeBrowserContext": {
        const contextId = String(params.browserContextId || "");
        fake.state.disposedContexts.push(contextId);
        fake.state.contextCookies.delete(contextId);
        sendCdp(ws, { id, result: {} });
        return;
      }
      case "Emulation.setDeviceMetricsOverride": {
        fake.state.metrics.push({ ...params, sessionId });
        sendCdp(ws, { id, result: {} });
        return;
      }
      case "Page.enable":
      case "Runtime.enable": {
        sendCdp(ws, { id, result: {} });
        return;
      }
      case "Page.bringToFront": {
        fake.state.bringToFrontCalls += 1;
        sendCdp(ws, { id, result: {} });
        return;
      }
      case "Page.navigate": {
        if (!target) {
          fail("No target for session");
          return;
        }
        const url = String(params.url || "");
        const finish = () => {
          target.url = url;
          const current = target.history[target.historyIndex];
          if (current && current.url === url) {
            current.title = pageTitleFor(target);
          } else {
            target.history = target.history.slice(0, target.historyIndex + 1);
            target.history.push({
              id: fake.state.nextHistoryEntryId++,
              url,
              title: pageTitleFor(target),
            });
            target.historyIndex = target.history.length - 1;
          }
          fake.state.navigations.push({
            sessionId: String(sessionId),
            url,
            targetId: target.targetId,
          });
          fake.state.navigateResolutions += 1;
          sendCdp(ws, { id, result: { frameId: `${target.targetId}-frame` } });
          sendCdp(ws, {
            method: "Page.loadEventFired",
            params: { timestamp: Date.now() / 1000 },
            ...(sessionId ? { sessionId } : {}),
          });
        };
        if (fake.state.holdNavigations) fake.state.heldNavigations.push(finish);
        else finish();
        return;
      }
      case "Page.getNavigationHistory": {
        if (!target) {
          fail("No target for session");
          return;
        }
        for (const entry of target.history) {
          if (entry.url === target.url) entry.title = pageTitleFor(target);
        }
        sendCdp(ws, {
          id,
          result: {
            currentIndex: target.historyIndex,
            entries: target.history.map((entry) => ({ ...entry })),
          },
        });
        return;
      }
      case "Page.navigateToHistoryEntry": {
        if (!target) {
          fail("No target for session");
          return;
        }
        const entryId = Number(params.entryId);
        const index = target.history.findIndex((entry) => entry.id === entryId);
        if (index < 0) {
          fail("No entry with given id");
          return;
        }
        target.historyIndex = index;
        target.url = target.history[index].url;
        target.history[index].title = pageTitleFor(target);
        sendCdp(ws, { id, result: {} });
        sendCdp(ws, {
          method: "Page.frameNavigated",
          params: { frame: { url: target.url } },
          ...(sessionId ? { sessionId } : {}),
        });
        sendCdp(ws, {
          method: "Page.loadEventFired",
          params: { timestamp: Date.now() / 1000 },
          ...(sessionId ? { sessionId } : {}),
        });
        return;
      }
      case "Page.stopLoading": {
        if (!target) {
          fail("No target for session");
          return;
        }
        fake.state.stopCalls += 1;
        sendCdp(ws, { id, result: {} });
        return;
      }
      case "Page.startScreencast": {
        if (!fake.state.screencastAvailable) {
          fail("simulated screencast failure");
          return;
        }
        fake.state.screencastStarts.push(String(sessionId));
        sendCdp(ws, { id, result: {} });
        sendCdp(ws, {
          method: "Page.screencastFrame",
          params: {
            data: Buffer.from("fake-jpeg-frame").toString("base64"),
            sessionId: 1,
            metadata: { deviceWidth: 1280, deviceHeight: 800 },
          },
          ...(sessionId ? { sessionId } : {}),
        });
        return;
      }
      case "Page.stopScreencast": {
        sendCdp(ws, { id, result: {} });
        return;
      }
      case "Page.screencastFrameAck": {
        fake.state.screencastAcks.push({ ...params, sessionId });
        sendCdp(ws, { id, result: {} });
        return;
      }
      case "Page.captureScreenshot": {
        fake.state.screenshots += 1;
        sendCdp(ws, {
          id,
          result: { data: Buffer.from("fake-png").toString("base64") },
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
        fake.state.insertedTexts.push(text);
        if (target && target.url.includes("login.example.test") && text === "hunter2") {
          addCookie(target, "auth=alice");
        }
        sendCdp(ws, { id, result: {} });
        return;
      }
      case "Input.dispatchKeyEvent": {
        fake.state.keyEvents.push({ ...params, sessionId });
        sendCdp(ws, { id, result: {} });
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
  for (const client of fake.wss?.clients ?? []) {
    try {
      client.terminate();
    } catch {
      // ignore
    }
  }
  if (fake.wss) await new Promise<void>((resolve) => fake.wss!.close(() => resolve()));
  if (fake.server) {
    await new Promise<void>((resolve, reject) =>
      fake.server!.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

async function waitFor<T>(
  label: string,
  fn: () => T | Promise<T>,
  timeoutMs = 5_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(
    `Timed out waiting for ${label}${lastError ? `: ${String(lastError)}` : ""}`,
  );
}

describe("Builder Browser with login handoff", () => {
  const originalEnvEndpoint = process.env.BROWSER_CDP_URL;

  before(async () => {
    await startFakeCdp();
    delete process.env.BROWSER_CDP_URL;
    withTeam(TEAM_ID, () => {
      updateTeamSecrets({ BROWSER_CDP_URL: fake.origin });
    });
  });

  afterEach(async () => {
    await disposeAllBuilderBrowsers();
    resetFakeState();
  });

  after(async () => {
    await disposeAllBuilderBrowsers();
    await stopFakeCdp();
    if (originalEnvEndpoint === undefined) delete process.env.BROWSER_CDP_URL;
    else process.env.BROWSER_CDP_URL = originalEnvEndpoint;
    removeTempTeam(TEAM_ID);
  });

  it("opens, reads, clicks, types, and rejects non-http URLs", async () => {
    await withTeam(TEAM_ID, async () => {
      const session = createBuilderSession({ title: "Browser basics" });
      try {
        const blocked = await executeBuilderTool(session, "browser_open", {
          url: "file:///etc/passwd",
        });
        assert.equal(blocked.ok, false);
        assert.match(String((blocked.output as { error?: string }).error), /Only http:\/\/ and https:\/\//);
        assert.equal(fake.state.contexts.length, 0);

        const opened = await executeBuilderTool(session, "browser_open", {
          url: "https://example.com/",
        });
        assert.equal(opened.ok, true);
        assert.equal((opened.output as { url?: string }).url, "https://example.com/");
        assert.equal(session.browser?.status, "open");
        const openedTarget = [...fake.state.targets.values()][0];
        assert.ok(openedTarget);
        assert.equal(
          fake.state.activatedTargets.includes(openedTarget.targetId),
          true,
          "expected Builder browser target to be foregrounded",
        );
        assert.equal(session.browser?.url, "https://example.com/");
        const metrics = fake.state.metrics.find(
          (entry) => entry.width === BUILDER_BROWSER_VIEWPORT.width,
        );
        assert.ok(metrics, "expected a fixed Builder viewport override");
        assert.equal(metrics.height, BUILDER_BROWSER_VIEWPORT.height);
        assert.equal(metrics.mobile, false);

        const read = await executeBuilderTool(session, "browser_read", {});
        assert.equal(read.ok, true);
        const snapshot = read.output as {
          title: string;
          interactive: Array<{ ref: string; label: string }>;
        };
        assert.equal(snapshot.title, "Example Domain");
        assert.equal(snapshot.interactive[0]?.ref, "e1");

        const clicked = await executeBuilderTool(session, "browser_click", { ref: "e1" });
        assert.equal(clicked.ok, true);
        assert.ok(fake.state.mouseEvents.some((event) => event.type === "mousePressed"));
        assert.ok(fake.state.mouseEvents.some((event) => event.type === "mouseReleased"));
        const pressed = fake.state.mouseEvents.find((event) => event.type === "mousePressed");
        assert.equal(pressed?.x, 100);
        assert.equal(pressed?.y, 50);

        const typed = await executeBuilderTool(session, "browser_type", {
          selector: 'input[name="email"]',
          text: "hello",
          clear: true,
          submit: true,
        });
        assert.equal(typed.ok, true);
        assert.deepEqual(fake.state.insertedTexts, ["hello"]);
        assert.ok(fake.state.keyEvents.some((event) => event.key === "Enter"));

        const keyed = await executeBuilderTool(session, "browser_press_key", { key: "Tab" });
        assert.equal(keyed.ok, true);
        const scrolled = await executeBuilderTool(session, "browser_scroll", {
          direction: "down",
          amount: 600,
        });
        assert.equal(scrolled.ok, true);
        const waited = await executeBuilderTool(session, "browser_wait", { ms: 10 });
        assert.equal(waited.ok, true);

        const closed = await executeBuilderTool(session, "browser_close", {});
        assert.equal(closed.ok, true);
        assert.equal(getBuilderBrowserState(TEAM_ID, session.id), null);
        assert.equal(session.browser, null);
        assert.ok(fake.state.closedTargets.length >= 1);
        assert.ok(fake.state.disposedContexts.length >= 1);
      } finally {
        deleteBuilderSession(session.id);
      }
    });
  });

  it("streams metadata and screencast frames and acknowledges them", async () => {
    await withTeam(TEAM_ID, async () => {
      const session = createBuilderSession({ title: "Browser stream" });
      try {
        await openBuilderBrowser(TEAM_ID, session.id, "https://example.com/");
        const events: BuilderBrowserEvent[] = [];
        const unsubscribe = subscribeBuilderBrowser(TEAM_ID, session.id, (event) => {
          events.push(event);
        });
        try {
          const state = events.find((event) => event.type === "state");
          assert.ok(state && state.type === "state");
          assert.equal(state.state.url, "https://example.com/");
          assert.equal(state.state.viewport.width, 1280);
          assert.equal(state.state.live, true);

          const frame = await waitFor(
            "screencast frame",
            () => events.find((event) => event.type === "frame" && event.mimeType === "image/jpeg"),
          );
          assert.ok(frame && frame.type === "frame");
          assert.equal(frame.data, Buffer.from("fake-jpeg-frame").toString("base64"));
          assert.equal(frame.width, 1280);
          assert.equal(frame.height, 800);
          await waitFor("screencast ack", () => fake.state.screencastAcks.length > 0);
          assert.ok(fake.state.screencastStarts.length >= 1);
        } finally {
          unsubscribe();
        }
      } finally {
        await closeBuilderBrowser(TEAM_ID, session.id);
        deleteBuilderSession(session.id);
      }
    });
  });

  it("falls back to screenshot polling when screencast is unavailable", async () => {
    await withTeam(TEAM_ID, async () => {
      const session = createBuilderSession({ title: "Browser fallback" });
      try {
        await openBuilderBrowser(TEAM_ID, session.id, "https://example.com/");
        fake.state.screencastAvailable = false;
        const events: BuilderBrowserEvent[] = [];
        const unsubscribe = subscribeBuilderBrowser(TEAM_ID, session.id, (event) => {
          events.push(event);
        });
        try {
          const frame = await waitFor(
            "fallback png frame",
            () => events.find((event) => event.type === "frame" && event.mimeType === "image/png"),
          );
          assert.ok(frame && frame.type === "frame");
          assert.ok(fake.state.screenshots >= 1);
        } finally {
          unsubscribe();
        }
      } finally {
        await closeBuilderBrowser(TEAM_ID, session.id);
        deleteBuilderSession(session.id);
      }
    });
  });

  it("never logs browser input payloads", async () => {
    await withTeam(TEAM_ID, async () => {
      const session = createBuilderSession({ title: "Browser input privacy" });
      const secret = "super-secret-login-payload";
      const captured: string[] = [];
      const original = {
        log: console.log,
        info: console.info,
        warn: console.warn,
        error: console.error,
        debug: console.debug,
      };
      try {
        await openBuilderBrowser(TEAM_ID, session.id, LOGIN_URL);
        await requestBuilderBrowserLogin(TEAM_ID, session.id, { instructions: "Sign in" });
        console.log = (...args: unknown[]) => captured.push(args.map(String).join(" "));
        console.info = (...args: unknown[]) => captured.push(args.map(String).join(" "));
        console.warn = (...args: unknown[]) => captured.push(args.map(String).join(" "));
        console.error = (...args: unknown[]) => captured.push(args.map(String).join(" "));
        console.debug = (...args: unknown[]) => captured.push(args.map(String).join(" "));
        await sendBuilderBrowserInput(TEAM_ID, session.id, { type: "text", text: secret });
        await sendBuilderBrowserInput(TEAM_ID, session.id, { type: "paste", text: `${secret}-2` });
      } finally {
        console.log = original.log;
        console.info = original.info;
        console.warn = original.warn;
        console.error = original.error;
        console.debug = original.debug;
        await closeBuilderBrowser(TEAM_ID, session.id);
        deleteBuilderSession(session.id);
      }
      assert.equal(captured.some((line) => line.includes(secret)), false);
    });
  });

  it("validates and maps user input, then keeps cookies and context across handoff", async () => {
    await withTeam(TEAM_ID, async () => {
      const session = createBuilderSession({ title: "Browser login" });
      try {
        await openBuilderBrowser(TEAM_ID, session.id, LOGIN_URL);
        await assert.rejects(
          () => sendBuilderBrowserInput(TEAM_ID, session.id, { type: "text", text: "nope" }),
          /only accepted while Builder is waiting/,
        );

        const awaiting = await requestBuilderBrowserLogin(TEAM_ID, session.id, {
          instructions: "Log in to login.example.test.",
        });
        assert.equal(awaiting.status, "awaiting_user");
        assert.equal(awaiting.handoff?.instructions, "Log in to login.example.test.");

        // Clamped/clamped/typed mouse dispatch + modifier mask.
        await sendBuilderBrowserInput(TEAM_ID, session.id, {
          type: "mouse",
          x: 99_999,
          y: -50,
          button: "left",
          modifiers: 255,
          clickCount: 1,
        });
        const press = fake.state.mouseEvents.find((event) => event.type === "mousePressed");
        assert.equal(press?.x, BUILDER_BROWSER_VIEWPORT.width);
        assert.equal(press?.y, 0);
        assert.equal(press?.modifiers, 15);

        await sendBuilderBrowserInput(TEAM_ID, session.id, {
          type: "wheel",
          x: 640,
          y: 400,
          deltaX: 0,
          deltaY: 120,
        });
        assert.ok(
          fake.state.mouseEvents.some(
            (event) => event.type === "mouseWheel" && event.deltaY === 120,
          ),
        );

        await sendBuilderBrowserInput(TEAM_ID, session.id, {
          type: "key",
          key: "Enter",
        });
        assert.ok(fake.state.keyEvents.some((event) => event.type === "keyDown" && event.key === "Enter"));
        assert.ok(fake.state.keyEvents.some((event) => event.type === "keyUp" && event.key === "Enter"));

        await sendBuilderBrowserInput(TEAM_ID, session.id, { type: "text", text: "alice" });
        await sendBuilderBrowserInput(TEAM_ID, session.id, { type: "paste", text: "hunter2" });
        assert.deepEqual(fake.state.insertedTexts, ["alice", "hunter2"]);
        assert.ok(
          fake.state.bringToFrontCalls > 0,
          "expected each input to foreground the owned tab first",
        );

        await assert.rejects(
          () => sendBuilderBrowserInput(TEAM_ID, session.id, { type: "bogus" }),
          /Unsupported browser input event/,
        );
        await assert.rejects(
          () => sendBuilderBrowserInput(TEAM_ID, session.id, { type: "key", key: "F13" }),
          /Unsupported key/,
        );
        await assert.rejects(
          () => sendBuilderBrowserInput(TEAM_ID, session.id, { type: "text", text: "x".repeat(10_001) }),
          /Text input is too long/,
        );

        const contextBefore = fake.state.contexts.length;
        const targetBefore = [...fake.state.targets.values()][0];
        assert.ok(targetBefore);
        assert.equal(contextBefore, 1);
        const navigationsBefore = fake.state.navigations.length;

        const claimed = beginBuilderBrowserHandoff(TEAM_ID, session.id);
        assert.equal(claimed.status, "open");
        assert.equal(claimed.handoff, null);
        assert.throws(
          () => beginBuilderBrowserHandoff(TEAM_ID, session.id),
          /not waiting for a login handoff/,
        );
        await assert.rejects(
          () => sendBuilderBrowserInput(TEAM_ID, session.id, { type: "text", text: "late" }),
          /only accepted while Builder is waiting/,
        );
        await assert.rejects(
          () => sendBuilderBrowserInput(TEAM_ID, session.id, { type: "back" }),
          /only accepted while Builder is waiting/,
        );
        await assert.rejects(
          () => sendBuilderBrowserInput(TEAM_ID, session.id, { type: "stop" }),
          /only accepted while Builder is waiting/,
        );

        // Same target and browser context remain alive with the login cookie.
        const after = await readBuilderBrowser(TEAM_ID, session.id);
        assert.equal(after.url, LOGIN_URL);
        assert.equal(after.title, "Account Dashboard");
        assert.match(after.text, /Welcome back, alice/);
        assert.equal(fake.state.contexts.length, contextBefore);
        assert.equal(fake.state.navigations.length, navigationsBefore);
        assert.equal([...fake.state.targets.values()][0]?.targetId, targetBefore.targetId);
        assert.equal([...fake.state.targets.values()][0]?.browserContextId, targetBefore.browserContextId);
      } finally {
        await closeBuilderBrowser(TEAM_ID, session.id);
        deleteBuilderSession(session.id);
      }
    });
  });

  it("supports URL navigation, back/forward, and stop during login handoff", async () => {
    await withTeam(TEAM_ID, async () => {
      const session = createBuilderSession({ title: "Browser navigation" });
      const target = () => [...fake.state.targets.values()][0];
      try {
        await openBuilderBrowser(TEAM_ID, session.id, "https://example.com/start");
        await requestBuilderBrowserLogin(TEAM_ID, session.id, { instructions: "Sign in" });

        assert.equal(getBuilderBrowserState(TEAM_ID, session.id)?.canGoBack, false);
        assert.equal(getBuilderBrowserState(TEAM_ID, session.id)?.canGoForward, false);
        await assert.rejects(
          () => sendBuilderBrowserInput(TEAM_ID, session.id, { type: "forward" }),
          /no next page/i,
        );
        await assert.rejects(
          () => sendBuilderBrowserInput(TEAM_ID, session.id, { type: "navigate", url: "" }),
          /A URL is required/,
        );
        await assert.rejects(
          () => sendBuilderBrowserInput(TEAM_ID, session.id, {
            type: "navigate",
            url: "file:///etc/passwd",
          }),
          /Only http:\/\/ and https:\/\//,
        );
        await assert.rejects(
          () => sendBuilderBrowserInput(TEAM_ID, session.id, {
            type: "navigate",
            url: `https://example.com/${"a".repeat(2_100)}`,
          }),
          /URL is too long/,
        );

        const navigated = await sendBuilderBrowserInput(TEAM_ID, session.id, {
          type: "navigate",
          url: "https://example.com/second",
        });
        assert.equal(navigated.url, "https://example.com/second");
        assert.equal(target()?.url, "https://example.com/second");
        assert.equal(getBuilderBrowserState(TEAM_ID, session.id)?.url, "https://example.com/second");
        await waitFor(
          "canGoBack state after navigation",
          () => getBuilderBrowserState(TEAM_ID, session.id)?.canGoBack === true,
        );

        const back = await sendBuilderBrowserInput(TEAM_ID, session.id, { type: "back" });
        assert.equal(back.url, "https://example.com/start");
        assert.equal(target()?.url, "https://example.com/start");
        assert.equal(getBuilderBrowserState(TEAM_ID, session.id)?.url, "https://example.com/start");
        await waitFor(
          "canGoForward state after going back",
          () => getBuilderBrowserState(TEAM_ID, session.id)?.canGoForward === true,
        );

        const forward = await sendBuilderBrowserInput(TEAM_ID, session.id, { type: "forward" });
        assert.equal(forward.url, "https://example.com/second");
        assert.equal(target()?.url, "https://example.com/second");
        assert.equal(getBuilderBrowserState(TEAM_ID, session.id)?.url, "https://example.com/second");

        // Stop bypasses the serialized input queue while a navigation response is
        // still in flight, so a hanging page can always be interrupted.
        const resolutionsBeforeHold = fake.state.navigateResolutions;
        fake.state.holdNavigations = true;
        const pending = sendBuilderBrowserInput(TEAM_ID, session.id, {
          type: "navigate",
          url: "https://example.com/hangs",
        });
        await waitFor("held navigation", () => fake.state.heldNavigations.length === 1);
        await sendBuilderBrowserInput(TEAM_ID, session.id, { type: "stop" });
        assert.equal(fake.state.stopCalls, 1);
        assert.equal(fake.state.navigateResolutions, resolutionsBeforeHold);
        fake.state.holdNavigations = false;
        fake.state.heldNavigations.shift()?.();
        await pending;
        assert.equal(fake.state.navigateResolutions, resolutionsBeforeHold + 1);
        assert.equal(target()?.url, "https://example.com/hangs");
      } finally {
        fake.state.holdNavigations = false;
        for (const release of fake.state.heldNavigations.splice(0)) release();
        await closeBuilderBrowser(TEAM_ID, session.id);
        deleteBuilderSession(session.id);
      }
    });
  });

  it("follows target=_blank popups in the owned tab instead of hiding it", async () => {
    await withTeam(TEAM_ID, async () => {
      const session = createBuilderSession({ title: "Browser popup" });
      const ownedTargetId = () => [...fake.state.targets.values()][0]?.targetId;
      try {
        await openBuilderBrowser(TEAM_ID, session.id, "https://example.com/");
        await requestBuilderBrowserLogin(TEAM_ID, session.id, { instructions: "Sign in" });
        const owned = [...fake.state.targets.values()][0];
        assert.ok(owned);
        const popupUrl = "https://login.example.test/from-popup";
        fake.state.targets.set("popup-tgt-1", {
          targetId: "popup-tgt-1",
          browserContextId: owned.browserContextId,
          url: popupUrl,
          history: [{ id: fake.state.nextHistoryEntryId++, url: popupUrl, title: "Popup" }],
          historyIndex: 0,
        });
        broadcastCdpEvent("Target.targetCreated", {
          targetInfo: {
            targetId: "popup-tgt-1",
            type: "page",
            url: popupUrl,
            browserContextId: owned.browserContextId,
          },
        });
        await waitFor(
          "popup navigated into the owned tab",
          () =>
            fake.state.closedTargets.includes("popup-tgt-1") &&
            fake.state.targets.get(owned.targetId)?.url === popupUrl,
        );
        const state = getBuilderBrowserState(TEAM_ID, session.id);
        assert.equal(state?.url, popupUrl);
        assert.equal(fake.state.targets.size, 1);
        assert.equal(ownedTargetId(), owned.targetId);
      } finally {
        await closeBuilderBrowser(TEAM_ID, session.id);
        deleteBuilderSession(session.id);
      }
    });
  });

  it("isolates two Builder sessions and emits closed on close", async () => {
    await withTeam(TEAM_ID, async () => {
      const first = createBuilderSession({ title: "Browser A" });
      const second = createBuilderSession({ title: "Browser B" });
      try {
        await openBuilderBrowser(TEAM_ID, first.id, LOGIN_URL);
        await requestBuilderBrowserLogin(TEAM_ID, first.id, { instructions: "Sign in A" });
        await sendBuilderBrowserInput(TEAM_ID, first.id, { type: "text", text: "hunter2" });
        await openBuilderBrowser(TEAM_ID, second.id, LOGIN_URL);
        await requestBuilderBrowserLogin(TEAM_ID, second.id, { instructions: "Sign in B" });

        const firstRead = await readBuilderBrowser(TEAM_ID, first.id);
        const secondRead = await readBuilderBrowser(TEAM_ID, second.id);
        assert.equal(firstRead.title, "Account Dashboard");
        assert.equal(secondRead.title, "Sign in");
        assert.equal(fake.state.contexts.length, 2);

        const closedEvents: BuilderBrowserEvent[] = [];
        const unsubscribe = subscribeBuilderBrowser(TEAM_ID, first.id, (event) => {
          closedEvents.push(event);
        });
        await closeBuilderBrowser(TEAM_ID, first.id);
        unsubscribe();
        assert.ok(closedEvents.some((event) => event.type === "closed"));
        assert.equal(getBuilderBrowserState(TEAM_ID, first.id), null);
        assert.equal(getBuilderBrowserState(TEAM_ID, second.id)?.status, "awaiting_user");
        const secondStill = await readBuilderBrowser(TEAM_ID, second.id);
        assert.equal(secondStill.title, "Sign in");
      } finally {
        await closeBuilderBrowser(TEAM_ID, first.id);
        await closeBuilderBrowser(TEAM_ID, second.id);
        deleteBuilderSession(first.id);
        deleteBuilderSession(second.id);
      }
    });
  });

  it("pauses a Builder turn for browser_request_login and restores awaiting state", async () => {
    await withTeam(TEAM_ID, async () => {
      const session = createBuilderSession({ title: "Browser login tool" });
      try {
        const opened = await executeBuilderTool(session, "browser_request_login", {
          url: LOGIN_URL,
          instructions: "Sign in, then click I'm logged in — take over.",
        });
        assert.equal(opened.ok, true);
        assert.equal(opened.pauseTurn, true);
        assert.match(String(opened.assistantMessage), /I'm logged in — take over/);
        assert.match(String(opened.assistantMessage), /Sign in, then click/);

        assert.equal(session.browser?.status, "awaiting_user");
        assert.equal(session.browser?.url, LOGIN_URL);
        assert.equal(
          session.browser?.handoff?.instructions,
          "Sign in, then click I'm logged in — take over.",
        );

        const claimed = beginBuilderBrowserHandoff(TEAM_ID, session.id);
        assert.equal(claimed.status, "open");
        const restored = restoreBuilderBrowserAwaiting(TEAM_ID, session.id, {
          instructions: "Try again.",
          requested_at: new Date().toISOString(),
        });
        assert.equal(restored?.status, "awaiting_user");
        assert.equal(restored?.handoff?.instructions, "Try again.");
      } finally {
        await closeBuilderBrowser(TEAM_ID, session.id);
        deleteBuilderSession(session.id);
      }
    });
  });

  it("cleans up the browser and cookies when the Builder session is deleted", async () => {
    await withTeam(TEAM_ID, async () => {
      const session = createBuilderSession({ title: "Browser delete" });
      await openBuilderBrowser(TEAM_ID, session.id, LOGIN_URL);
      await requestBuilderBrowserLogin(TEAM_ID, session.id, { instructions: "Delete me" });
      const contextId = [...fake.state.targets.values()][0]?.browserContextId;
      assert.ok(contextId);
      deleteBuilderSession(session.id);
      await waitFor("disposed browser context", () =>
        fake.state.disposedContexts.includes(String(contextId)),
      );
      assert.equal(getBuilderBrowserState(TEAM_ID, session.id), null);
      assert.equal(fake.state.contextCookies.has(String(contextId)), false);
    });
  });
});

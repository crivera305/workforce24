import {
  CdpConnection,
  getCdpVersion,
  resolveCdpEndpoint,
  resolveConnectEndpoint,
  rewriteWebSocketUrl,
} from "./cdp.js";

export type BrowserInteractiveElement = {
  ref: string;
  tag: string;
  type: string | null;
  label: string;
  href?: string;
};

export type BrowserSnapshot = {
  title: string;
  url: string;
  text: string;
  interactive: BrowserInteractiveElement[];
};

export type BrowserViewport = {
  width: number;
  height: number;
  deviceScaleFactor?: number;
};

export type BrowserPageOptions = {
  viewport?: BrowserViewport;
};

export type BrowserPageState = {
  key: string;
  endpoint: string;
  connection: CdpConnection;
  browserContextId: string;
  targetId: string;
  sessionId: string;
  lastUrl: string;
  lastTitle: string;
  viewportKey: string;
};

export type BrowserPage = {
  key: string;
  endpoint: string;
  connection: CdpConnection;
  sessionId: string;
  state: BrowserPageState;
};

export type TransientBrowserPage = {
  key: string;
  endpoint: string;
  connection: CdpConnection;
  sessionId: string;
};

const states = new Map<string, BrowserPageState>();
const queues = new Map<string, Promise<unknown>>();
const viewports = new Map<string, BrowserViewport>();

const MAX_TEXT_CHARS = 12_000;
const MAX_ELEMENTS = 80;
const DEFAULT_NAV_TIMEOUT_MS = 30_000;

export function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function viewportKey(viewport?: BrowserViewport): string {
  if (!viewport) return "";
  const width = clampNumber(viewport.width, 1280, 320, 4096);
  const height = clampNumber(viewport.height, 800, 240, 4096);
  const scale = Number.isFinite(viewport.deviceScaleFactor)
    ? Number(viewport.deviceScaleFactor)
    : 1;
  return `${width}x${height}@${scale}`;
}

function enqueue<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(task);
  queues.set(key, next);
  return next.finally(() => {
    if (queues.get(key) === next) queues.delete(key);
  });
}

async function closeState(key: string): Promise<void> {
  const state = states.get(key);
  if (!state) return;
  states.delete(key);
  try {
    if (state.connection.isOpen) {
      await state.connection
        .send("Target.closeTarget", { targetId: state.targetId }, undefined, 2_000)
        .catch(() => undefined);
      await state.connection
        .send(
          "Target.disposeBrowserContext",
          { browserContextId: state.browserContextId },
          undefined,
          2_000,
        )
        .catch(() => undefined);
    }
  } finally {
    state.connection.close();
  }
}

/** Close cached browser sessions (optionally filtered by owner key prefix). */
export async function disposeBrowserStates(filter?: (key: string) => boolean): Promise<void> {
  const keys = [...new Set([...states.keys(), ...queues.keys()])].filter((key) =>
    filter ? filter(key) : true,
  );
  for (const key of keys) {
    await closeState(key).catch(() => undefined);
  }
  for (const key of keys) {
    queues.delete(key);
    viewports.delete(key);
  }
}

async function ensureState(
  key: string,
  options?: BrowserPageOptions,
): Promise<BrowserPageState> {
  const { endpoint } = resolveCdpEndpoint();
  if (options?.viewport) viewports.set(key, options.viewport);
  const configuredViewport = options?.viewport ?? viewports.get(key);
  const nextViewportKey = viewportKey(configuredViewport);
  const existing = states.get(key);
  if (
    existing &&
    existing.endpoint === endpoint &&
    existing.viewportKey === nextViewportKey &&
    existing.connection.isOpen
  ) {
    return existing;
  }
  if (existing) await closeState(key).catch(() => undefined);

  const version = await getCdpVersion(endpoint);
  if (!version.websocket_url) {
    throw new Error(
      `Browser endpoint ${endpoint} did not report a webSocketDebuggerUrl. Is this a Chrome DevTools Protocol endpoint?`,
    );
  }
  const connectEndpoint = await resolveConnectEndpoint(endpoint);
  const wsUrl = rewriteWebSocketUrl(version.websocket_url, connectEndpoint);
  const connection = await CdpConnection.connect(wsUrl);
  try {
    // Needed by Builder to observe and follow new tabs opened by target="_blank"
    // links (e.g. Google's "Sign in") back into the owned tab.
    await connection
      .send("Target.setDiscoverTargets", { discover: true }, undefined, 2_000)
      .catch(() => undefined);
    const createdContext = await connection.send<{ browserContextId?: string }>(
      "Target.createBrowserContext",
      { disposeOnDetach: false },
    );
    const browserContextId = createdContext.browserContextId;
    if (!browserContextId) {
      throw new Error("Browser did not return a browser context id.");
    }
    const createdTarget = await connection.send<{ targetId?: string }>(
      "Target.createTarget",
      { url: "about:blank", browserContextId, background: false },
    );
    const targetId = createdTarget.targetId;
    if (!targetId) {
      throw new Error("Browser did not create a page target.");
    }
    const attached = await connection.send<{ sessionId?: string }>(
      "Target.attachToTarget",
      { targetId, flatten: true },
    );
    const sessionId = attached.sessionId;
    if (!sessionId) {
      throw new Error("Browser did not attach to the page target.");
    }
    // Foreground the owned tab and make sure it is not lifecycle-frozen. A
    // hidden/backgrounded tab can be frozen by Chromium, which makes later CDP
    // calls hang even though the target is still listed.
    await connection
      .send("Target.activateTarget", { targetId }, undefined, 2_000)
      .catch(() => undefined);
    // Only Page is enabled here. Runtime.evaluate works without Runtime.enable,
    // and leaving Runtime disabled avoids an automation signal some sign-in
    // pages (notably Google accounts) use to reject browser sessions.
    await connection.send("Page.enable", {}, sessionId);
    await connection
      .send("Page.setWebLifecycleState", { state: "active" }, sessionId, 2_000)
      .catch(() => undefined);
    if (configuredViewport) {
      const width = clampNumber(configuredViewport.width, 1280, 320, 4096);
      const height = clampNumber(configuredViewport.height, 800, 240, 4096);
      const deviceScaleFactor = Number.isFinite(configuredViewport.deviceScaleFactor)
        ? Number(configuredViewport.deviceScaleFactor)
        : 1;
      await connection
        .send(
          "Emulation.setDeviceMetricsOverride",
          { width, height, deviceScaleFactor, mobile: false },
          sessionId,
          5_000,
        )
        .catch(() => undefined);
    }
    const state: BrowserPageState = {
      key,
      endpoint,
      connection,
      browserContextId,
      targetId,
      sessionId,
      lastUrl: "about:blank",
      lastTitle: "",
      viewportKey: nextViewportKey,
    };
    states.set(key, state);
    return state;
  } catch (err) {
    connection.close();
    throw err;
  }
}

export async function withBrowserPage<T>(
  ownerKey: string,
  task: (page: BrowserPage) => Promise<T>,
  options?: BrowserPageOptions,
): Promise<T> {
  const key = ownerKey;
  return enqueue(key, async () => {
    try {
      const state = await ensureState(key, options);
      const page: BrowserPage = {
        key,
        endpoint: state.endpoint,
        connection: state.connection,
        sessionId: state.sessionId,
        state,
      };
      return await task(page);
    } catch (err) {
      const state = states.get(key);
      if (!state || !state.connection.isOpen) {
        await closeState(key).catch(() => undefined);
      }
      throw err;
    }
  });
}

export async function withTransientBrowserPage<T>(
  ownerKey: string,
  task: (page: TransientBrowserPage) => Promise<T>,
): Promise<T> {
  const key = ownerKey;
  return enqueue(key, async () => {
    let state: BrowserPageState | null = null;
    try {
      state = await ensureState(key);
      const created = await state.connection.send<{ targetId?: string }>(
        "Target.createTarget",
        { url: "about:blank", browserContextId: state.browserContextId },
      );
      const targetId = created.targetId;
      if (!targetId) throw new Error("Browser did not create a transient page.");
      try {
        const attached = await state.connection.send<{ sessionId?: string }>(
          "Target.attachToTarget",
          { targetId, flatten: true },
        );
        const sessionId = attached.sessionId;
        if (!sessionId) throw new Error("Browser did not attach to the transient page.");
        await state.connection.send("Page.enable", {}, sessionId);
        return await task({
          key,
          endpoint: state.endpoint,
          connection: state.connection,
          sessionId,
        });
      } finally {
        await state.connection
          .send("Target.closeTarget", { targetId }, undefined, 3_000)
          .catch(() => undefined);
      }
    } catch (err) {
      if (!state || !state.connection.isOpen) {
        await closeState(key).catch(() => undefined);
      }
      throw err;
    }
  });
}

/**
 * Bring an owned page to the foreground and thaw it if Chromium froze it in the
 * background. Safe to call frequently; failures are ignored.
 */
export async function activatePage(
  page: Pick<BrowserPage, "connection" | "sessionId" | "state">,
): Promise<void> {
  if (!page.connection.isOpen) return;
  const targetId = page.state?.targetId;
  if (targetId) {
    await page.connection
      .send("Target.activateTarget", { targetId }, undefined, 2_000)
      .catch(() => undefined);
  }
  // Under Xvfb a backgrounded tab becomes the "hidden" tab in the shared
  // Chromium window, and Input.* commands can stall for 10s+ on it. Bringing
  // the owned page to front before input keeps clicks/keystrokes responsive.
  await page.connection
    .send("Page.bringToFront", {}, page.sessionId, 2_000)
    .catch(() => undefined);
  await page.connection
    .send("Page.setWebLifecycleState", { state: "active" }, page.sessionId, 2_000)
    .catch(() => undefined);
}

export async function evaluateJson<T>(
  page: Pick<BrowserPage, "connection" | "sessionId">,
  expression: string,
  timeoutMs = 15_000,
): Promise<T> {
  const response = await page.connection.send<{
    result?: { value?: unknown };
    exceptionDetails?: { text?: string; exception?: { description?: string } };
  }>(
    "Runtime.evaluate",
    { expression, returnByValue: true, awaitPromise: true },
    page.sessionId,
    timeoutMs,
  );
  if (response.exceptionDetails) {
    const detail =
      response.exceptionDetails.exception?.description ||
      response.exceptionDetails.text ||
      "unknown error";
    throw new Error(`Page script failed: ${detail}`);
  }
  const raw = response.result?.value;
  if (typeof raw !== "string") return raw as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error("Page script returned an unexpected value.");
  }
}

export function normalizeHttpUrl(raw: string): string {
  const value = String(raw ?? "").trim();
  if (!value) throw new Error("A URL is required.");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Invalid URL "${value}". Use an http:// or https:// URL.`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(
      `Only http:// and https:// URLs are allowed (got "${url.protocol}").`,
    );
  }
  return url.toString();
}

export async function navigatePage(
  page: Pick<BrowserPage, "connection" | "sessionId">,
  url: string,
  timeoutMs = DEFAULT_NAV_TIMEOUT_MS,
): Promise<void> {
  const loaded = page.connection
    .waitForEvent("Page.loadEventFired", page.sessionId, Math.min(timeoutMs, 15_000))
    .catch(() => undefined);
  const result = await page.connection.send<{ errorText?: string }>(
    "Page.navigate",
    { url },
    page.sessionId,
    timeoutMs,
  );
  if (result.errorText) {
    throw new Error(`Could not open ${url}: ${result.errorText}`);
  }
  await loaded;
  await waitMs(200);
}

/**
 * Start a navigation without waiting for the load event, so an in-flight
 * navigation stays interruptible by Page.stopLoading.
 */
export async function startPageNavigation(
  page: Pick<BrowserPage, "connection" | "sessionId" | "state">,
  rawUrl: string,
  timeoutMs = 10_000,
): Promise<{ ok: true; url: string }> {
  const url = normalizeHttpUrl(rawUrl);
  const result = await page.connection.send<{ errorText?: string }>(
    "Page.navigate",
    { url },
    page.sessionId,
    timeoutMs,
  );
  if (result.errorText) {
    throw new Error(`Could not open ${url}: ${result.errorText}`);
  }
  page.state.lastUrl = url;
  return { ok: true, url };
}

export type PageHistoryDirection = "back" | "forward";

/** History entries the user can meaningfully traverse (skip about:blank et al.). */
export function isNavigableHistoryUrl(url: unknown): boolean {
  return typeof url === "string" && /^https?:\/\//i.test(url);
}

/** Move the page one entry back or forward in its own session history. */
export async function navigatePageHistory(
  page: Pick<BrowserPage, "connection" | "sessionId" | "state">,
  direction: PageHistoryDirection,
): Promise<{ ok: true; url: string }> {
  const history = await page.connection.send<{
    currentIndex?: number;
    entries?: Array<{ id?: number; url?: string; title?: string }>;
  }>("Page.getNavigationHistory", {}, page.sessionId, 5_000);
  const entries = Array.isArray(history.entries) ? history.entries : [];
  const index = typeof history.currentIndex === "number" ? history.currentIndex : -1;
  const step = direction === "back" ? -1 : 1;
  let nextIndex = index + step;
  while (
    nextIndex >= 0 &&
    nextIndex < entries.length &&
    !isNavigableHistoryUrl(entries[nextIndex]?.url)
  ) {
    nextIndex += step;
  }
  const entry = entries[nextIndex];
  if (!entry || typeof entry.id !== "number") {
    throw new Error(
      direction === "back"
        ? "There is no previous page in this browser session."
        : "There is no next page in this browser session.",
    );
  }
  await page.connection.send(
    "Page.navigateToHistoryEntry",
    { entryId: entry.id },
    page.sessionId,
    10_000,
  );
  const url = typeof entry.url === "string" && entry.url ? entry.url : page.state.lastUrl;
  page.state.lastUrl = url;
  return { ok: true, url };
}

export async function stopPageLoading(
  page: Pick<BrowserPage, "connection" | "sessionId">,
  timeoutMs = 5_000,
): Promise<{ ok: true }> {
  await page.connection.send("Page.stopLoading", {}, page.sessionId, timeoutMs);
  return { ok: true };
}

export async function readPageInfo(
  page: BrowserPage,
  fallbackUrl = "about:blank",
): Promise<{ title: string; url: string }> {
  try {
    const info = await evaluateJson<{ title?: string; url?: string }>(
      page,
      `JSON.stringify({ title: document.title || "", url: location.href || "" })`,
      8_000,
    );
    const url = typeof info?.url === "string" && info.url ? info.url : fallbackUrl;
    const title = typeof info?.title === "string" ? info.title : "";
    page.state.lastUrl = url;
    page.state.lastTitle = title;
    return { title, url };
  } catch {
    return { title: page.state.lastTitle, url: page.state.lastUrl || fallbackUrl };
  }
}

const SNAPSHOT_EXPRESSION = `(() => {
  try {
    document.querySelectorAll("[data-teams-browser-ref]").forEach((el) => {
      el.removeAttribute("data-teams-browser-ref");
    });
    const interactive = [];
    const nodes = Array.from(document.querySelectorAll('a[href], button, input, textarea, select, [role="button"], [role="link"], [contenteditable="true"]'));
    let index = 0;
    for (const el of nodes) {
      if (interactive.length >= ${MAX_ELEMENTS}) break;
      let visible = true;
      try {
        const style = window.getComputedStyle(el);
        if (style && (style.display === "none" || style.visibility === "hidden")) visible = false;
      } catch (err) {}
      if (!visible) continue;
      index += 1;
      const ref = "e" + index;
      el.setAttribute("data-teams-browser-ref", ref);
      const tag = (el.tagName || "element").toLowerCase();
      const text = (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim();
      const label = String(
        el.getAttribute("aria-label") ||
        el.getAttribute("placeholder") ||
        el.getAttribute("name") ||
        el.getAttribute("title") ||
        text ||
        el.value ||
        "",
      ).replace(/\\s+/g, " ").trim().slice(0, 160);
      const entry = {
        ref,
        tag,
        type: el.getAttribute("type") || null,
        label,
      };
      const href = el.getAttribute("href");
      if (href) entry.href = String(href).slice(0, 300);
      interactive.push(entry);
    }
    const bodyText = ((document.body && document.body.innerText) || "").replace(/\\n{3,}/g, "\\n\\n").trim();
    return JSON.stringify({
      title: document.title || "",
      url: location.href || "",
      text: bodyText.slice(0, ${MAX_TEXT_CHARS}),
      interactive,
    });
  } catch (err) {
    return JSON.stringify({ title: "", url: "", text: "", interactive: [] });
  }
})()`;

export async function takeSnapshot(page: BrowserPage): Promise<BrowserSnapshot> {
  const snapshot = await evaluateJson<Partial<BrowserSnapshot>>(
    page,
    SNAPSHOT_EXPRESSION,
    20_000,
  );
  const result: BrowserSnapshot = {
    title: typeof snapshot?.title === "string" ? snapshot.title : "",
    url: typeof snapshot?.url === "string" ? snapshot.url : page.state.lastUrl,
    text: typeof snapshot?.text === "string" ? snapshot.text.slice(0, MAX_TEXT_CHARS) : "",
    interactive: Array.isArray(snapshot?.interactive)
      ? snapshot.interactive.slice(0, MAX_ELEMENTS)
      : [],
  };
  page.state.lastUrl = result.url || page.state.lastUrl;
  page.state.lastTitle = result.title;
  return result;
}

export async function browserNavigate(
  ownerKey: string,
  rawUrl: string,
): Promise<{ ok: true; url: string; title: string }> {
  const url = normalizeHttpUrl(rawUrl);
  return withBrowserPage(ownerKey, async (page) => {
    await navigatePage(page, url);
    const info = await readPageInfo(page, url);
    return { ok: true, url: info.url || url, title: info.title };
  });
}

/**
 * Load a page in a transient target inside the member's isolated browser
 * context and return its serialized HTML. Does not disturb the member's page.
 */
export async function loadPageHtml(
  ownerKey: string,
  rawUrl: string,
  options?: { waitForSelector?: string; timeoutMs?: number },
): Promise<string> {
  const url = normalizeHttpUrl(rawUrl);
  const waitForSelector = options?.waitForSelector?.trim() || "";
  const timeoutMs = options?.timeoutMs ?? 6_000;
  return withTransientBrowserPage(ownerKey, async (page) => {
    await navigatePage(page, url, Math.max(timeoutMs + 4_000, DEFAULT_NAV_TIMEOUT_MS));
    if (waitForSelector) {
      const deadline = Date.now() + Math.min(timeoutMs, 12_000);
      while (Date.now() < deadline) {
        try {
          const found = await evaluateJson<{ found?: boolean }>(
            page,
            `JSON.stringify({ found: Boolean(document.querySelector(${JSON.stringify(waitForSelector)})) })`,
            3_000,
          );
          if (found?.found) break;
        } catch {
          // Page may still be navigating.
        }
        await waitMs(200);
      }
    }
    const result = await evaluateJson<{ html?: string }>(
      page,
      `JSON.stringify({ html: (document.documentElement && document.documentElement.outerHTML) || "" })`,
      15_000,
    );
    return typeof result?.html === "string" ? result.html : "";
  });
}

export async function browserRead(ownerKey: string): Promise<{ ok: true } & BrowserSnapshot> {
  return withBrowserPage(ownerKey, async (page) => {
    const snapshot = await takeSnapshot(page);
    return { ok: true, ...snapshot };
  });
}

export type BrowserTarget = {
  ref?: string;
  selector?: string;
};

function buildLocator(target: BrowserTarget): string {
  const ref = typeof target.ref === "string" ? target.ref.trim() : "";
  const selector = typeof target.selector === "string" ? target.selector.trim() : "";
  if (ref) {
    if (!/^e\d{1,4}$/.test(ref)) {
      throw new Error(
        `Invalid element ref "${ref}". Use a ref from browser_read (for example "e3").`,
      );
    }
    return `document.querySelector('[data-teams-browser-ref="${ref}"]')`;
  }
  if (selector) {
    if (selector.length > 300) throw new Error("CSS selector is too long.");
    return `document.querySelector(${JSON.stringify(selector)})`;
  }
  throw new Error("Provide a ref from browser_read or a CSS selector.");
}

function describeTarget(target: BrowserTarget): string {
  if (target.ref) return `ref ${target.ref}`;
  if (target.selector) return `selector ${target.selector}`;
  return "the element";
}

export async function browserClick(
  ownerKey: string,
  target: BrowserTarget,
): Promise<{
  ok: true;
  clicked: string;
  title: string;
  url: string;
}> {
  const locator = buildLocator(target);
  return withBrowserPage(ownerKey, async (page) => {
    await activatePage(page);
    const lookup = `(() => {
      try {
        const el = ${locator};
        if (!el) return JSON.stringify({ found: false });
        el.scrollIntoView({ block: "center", inline: "center" });
        const rect = el.getBoundingClientRect();
        const label = String(el.getAttribute("aria-label") || el.innerText || el.textContent || el.getAttribute("href") || el.tagName || "").replace(/\\s+/g, " ").trim().slice(0, 120);
        return JSON.stringify({ found: true, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, width: rect.width, height: rect.height, label });
      } catch (err) {
        return JSON.stringify({ found: false });
      }
    })()`;
    const info = await evaluateJson<{
      found: boolean;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      label?: string;
    }>(page, lookup);
    if (!info?.found) {
      throw new Error(
        `Could not find an element matching ${describeTarget(target)}. Call browser_read for fresh element refs.`,
      );
    }
    const loaded = page.connection
      .waitForEvent("Page.loadEventFired", page.sessionId, 4_000)
      .catch(() => undefined);
    if (
      typeof info.width === "number" &&
      typeof info.height === "number" &&
      info.width > 0 &&
      info.height > 0 &&
      Number.isFinite(info.x) &&
      Number.isFinite(info.y)
    ) {
      const x = info.x as number;
      const y = info.y as number;
      await page.connection.send(
        "Input.dispatchMouseEvent",
        { type: "mouseMoved", x, y },
        page.sessionId,
      );
      await page.connection.send(
        "Input.dispatchMouseEvent",
        {
          type: "mousePressed",
          x,
          y,
          button: "left",
          buttons: 1,
          clickCount: 1,
        },
        page.sessionId,
      );
      await page.connection.send(
        "Input.dispatchMouseEvent",
        {
          type: "mouseReleased",
          x,
          y,
          button: "left",
          buttons: 0,
          clickCount: 1,
        },
        page.sessionId,
      );
    } else {
      await evaluateJson(
        page,
        `(() => { const el = ${locator}; if (el) el.click(); return JSON.stringify({ ok: true }); })()`,
      );
    }
    await Promise.race([loaded, waitMs(1_200)]);
    await waitMs(150);
    const current = await readPageInfo(page, page.state.lastUrl);
    const clicked = typeof info.label === "string" && info.label ? info.label : describeTarget(target);
    return { ok: true, clicked, title: current.title, url: current.url };
  });
}

export async function browserType(
  ownerKey: string,
  input: {
    ref?: string;
    selector?: string;
    text: string;
    clear?: boolean;
    submit?: boolean;
  },
): Promise<{
  ok: true;
  characters: number;
  submitted: boolean;
  title: string;
  url: string;
}> {
  const text = String(input?.text ?? "");
  if (text.length > 10_000) throw new Error("Text to type is too long.");
  const locator = buildLocator({ ref: input.ref, selector: input.selector });
  const clear = Boolean(input.clear);
  return withBrowserPage(ownerKey, async (page) => {
    await activatePage(page);
    const focusExpr = `(() => {
      try {
        const el = ${locator};
        if (!el) return JSON.stringify({ found: false });
        el.scrollIntoView({ block: "center", inline: "center" });
        if (typeof el.focus === "function") el.focus();
        ${
          clear
            ? `if ("value" in el) {
          el.value = "";
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        } else if (el.isContentEditable) {
          el.textContent = "";
        }`
            : ""
        }
        return JSON.stringify({ found: true });
      } catch (err) {
        return JSON.stringify({ found: false });
      }
    })()`;
    const info = await evaluateJson<{ found: boolean }>(page, focusExpr);
    if (!info?.found) {
      throw new Error(
        `Could not find an element matching ${describeTarget({ ref: input.ref, selector: input.selector })}. Call browser_read for fresh element refs.`,
      );
    }
    if (text) {
      await page.connection.send(
        "Input.insertText",
        { text },
        page.sessionId,
        15_000,
      );
    }
    let submitted = false;
    let loaded: Promise<unknown> | null = null;
    if (input.submit) {
      submitted = true;
      loaded = page.connection
        .waitForEvent("Page.loadEventFired", page.sessionId, 4_000)
        .catch(() => undefined);
      await sendKey(page, "Enter");
    }
    if (loaded) await Promise.race([loaded, waitMs(1_200)]);
    await waitMs(150);
    const current = await readPageInfo(page, page.state.lastUrl);
    return {
      ok: true,
      characters: text.length,
      submitted,
      title: current.title,
      url: current.url,
    };
  });
}

const KEY_DEFS: Record<
  string,
  { key: string; code: string; keyCode: number; text?: string }
> = {
  Enter: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  Tab: { key: "Tab", code: "Tab", keyCode: 9 },
  Escape: { key: "Escape", code: "Escape", keyCode: 27 },
  Backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  Delete: { key: "Delete", code: "Delete", keyCode: 46 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  PageDown: { key: "PageDown", code: "PageDown", keyCode: 34 },
  PageUp: { key: "PageUp", code: "PageUp", keyCode: 33 },
  Home: { key: "Home", code: "Home", keyCode: 36 },
  End: { key: "End", code: "End", keyCode: 35 },
  Space: { key: " ", code: "Space", keyCode: 32, text: " " },
};

const KEY_ALIASES: Record<string, string> = {
  return: "Enter",
  esc: "Escape",
  del: "Delete",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  " ": "Space",
};

export function normalizeKeyName(raw: unknown): string {
  const value = String(raw ?? "").trim();
  if (!value) throw new Error("A key name is required.");
  const lower = value.toLowerCase();
  if (KEY_ALIASES[lower]) return KEY_ALIASES[lower];
  for (const name of Object.keys(KEY_DEFS)) {
    if (name.toLowerCase() === lower) return name;
  }
  if (value.length === 1) return value;
  throw new Error(
    `Unsupported key "${value}". Supported keys: ${Object.keys(KEY_DEFS).join(", ")}.`,
  );
}

export async function sendKey(page: BrowserPage, rawKey: string): Promise<void> {
  const name = normalizeKeyName(rawKey);
  const def = KEY_DEFS[name];
  if (!def) {
    const char = name;
    const upper = char.toUpperCase();
    const code = /^[a-z]$/i.test(char)
      ? `Key${upper}`
      : /^[0-9]$/.test(char)
        ? `Digit${char}`
        : "";
    const keyCode = char.length === 1 ? upper.charCodeAt(0) : 0;
    await page.connection.send(
      "Input.dispatchKeyEvent",
      {
        type: "keyDown",
        key: char,
        code,
        text: char,
        unmodifiedText: char,
        windowsVirtualKeyCode: keyCode,
        nativeVirtualKeyCode: keyCode,
      },
      page.sessionId,
    );
    await page.connection.send(
      "Input.dispatchKeyEvent",
      {
        type: "keyUp",
        key: char,
        code,
        windowsVirtualKeyCode: keyCode,
        nativeVirtualKeyCode: keyCode,
      },
      page.sessionId,
    );
    return;
  }
  await page.connection.send(
    "Input.dispatchKeyEvent",
    {
      type: def.text ? "keyDown" : "rawKeyDown",
      key: def.key,
      code: def.code,
      windowsVirtualKeyCode: def.keyCode,
      nativeVirtualKeyCode: def.keyCode,
      ...(def.text ? { text: def.text, unmodifiedText: def.text } : {}),
    },
    page.sessionId,
  );
  await page.connection.send(
    "Input.dispatchKeyEvent",
    {
      type: "keyUp",
      key: def.key,
      code: def.code,
      windowsVirtualKeyCode: def.keyCode,
      nativeVirtualKeyCode: def.keyCode,
    },
    page.sessionId,
  );
}

export async function browserPressKey(
  ownerKey: string,
  rawKey: string,
): Promise<{ ok: true; key: string; title: string; url: string }> {
  const key = normalizeKeyName(rawKey);
  return withBrowserPage(ownerKey, async (page) => {
    await activatePage(page);
    await sendKey(page, key);
    await waitMs(200);
    const current = await readPageInfo(page, page.state.lastUrl);
    return { ok: true, key, title: current.title, url: current.url };
  });
}

export async function browserScroll(
  ownerKey: string,
  input: { direction?: string; amount?: number },
): Promise<{
  ok: true;
  direction: string;
  scroll_y: number;
  scroll_height: number;
}> {
  const directionRaw = String(input?.direction ?? "down").trim().toLowerCase();
  const direction =
    directionRaw === "up" || directionRaw === "top" || directionRaw === "bottom"
      ? directionRaw
      : "down";
  const amount = clampNumber(input?.amount, 600, 50, 10_000);
  return withBrowserPage(ownerKey, async (page) => {
    const expression =
      direction === "top"
        ? `(() => {
            window.scrollTo(0, 0);
            return JSON.stringify({ scroll_y: Math.round(window.scrollY || 0), scroll_height: Math.round((document.documentElement && document.documentElement.scrollHeight) || 0) });
          })()`
        : direction === "bottom"
          ? `(() => {
              const height = (document.documentElement && document.documentElement.scrollHeight) || 0;
              window.scrollTo(0, height);
              return JSON.stringify({ scroll_y: Math.round(window.scrollY || 0), scroll_height: Math.round(height) });
            })()`
          : `(() => {
              window.scrollBy(0, ${direction === "up" ? -amount : amount});
              return JSON.stringify({ scroll_y: Math.round(window.scrollY || 0), scroll_height: Math.round((document.documentElement && document.documentElement.scrollHeight) || 0) });
            })()`;
    const result = await evaluateJson<{ scroll_y?: number; scroll_height?: number }>(
      page,
      expression,
    );
    await waitMs(100);
    return {
      ok: true,
      direction,
      scroll_y: Number(result?.scroll_y) || 0,
      scroll_height: Number(result?.scroll_height) || 0,
    };
  });
}

export async function browserWait(
  ownerKey: string,
  input: { ms?: number; selector?: string },
): Promise<{
  ok: boolean;
  selector?: string;
  found?: boolean;
  timed_out?: boolean;
  waited_ms: number;
  title?: string;
  url?: string;
}> {
  const selector = typeof input?.selector === "string" ? input.selector.trim() : "";
  const started = Date.now();
  if (selector) {
    if (selector.length > 300) throw new Error("CSS selector is too long.");
    const timeoutMs = clampNumber(input?.ms, 5_000, 100, 30_000);
    return withBrowserPage(ownerKey, async (page) => {
      const deadline = Date.now() + timeoutMs;
      let found = false;
      while (Date.now() < deadline) {
        try {
          const result = await evaluateJson<{ found?: boolean }>(
            page,
            `JSON.stringify({ found: Boolean(document.querySelector(${JSON.stringify(selector)})) })`,
            3_000,
          );
          if (result?.found) {
            found = true;
            break;
          }
        } catch {
          // Page may be navigating; keep polling until the bounded timeout.
        }
        await waitMs(200);
      }
      const current = await readPageInfo(page, page.state.lastUrl);
      return {
        ok: found,
        selector,
        found,
        timed_out: !found,
        waited_ms: Date.now() - started,
        title: current.title,
        url: current.url,
      };
    });
  }
  const ms = clampNumber(input?.ms, 500, 0, 30_000);
  await waitMs(ms);
  return withBrowserPage(ownerKey, async (page) => {
    const current = await readPageInfo(page, page.state.lastUrl);
    return {
      ok: true,
      waited_ms: Date.now() - started,
      title: current.title,
      url: current.url,
    };
  });
}

/** Capture the current page as base64 PNG without writing it to disk. */
export async function capturePagePng(
  ownerKey: string,
  options: { timeoutMs?: number; activate?: boolean } = {},
): Promise<{
  ok: true;
  data: string;
  bytes: number;
  title: string;
  url: string;
}> {
  return withBrowserPage(ownerKey, async (page) => {
    if (options.activate) await activatePage(page);
    const shot = await page.connection.send<{ data?: string }>(
      "Page.captureScreenshot",
      { format: "png", fromSurface: true },
      page.sessionId,
      options.timeoutMs ?? 30_000,
    );
    if (!shot?.data) throw new Error("Browser did not return screenshot data.");
    const current = await readPageInfo(page, page.state.lastUrl);
    return {
      ok: true,
      data: shot.data,
      bytes: Buffer.from(shot.data, "base64").length,
      title: current.title,
      url: current.url,
    };
  });
}

export async function closeBrowserOwner(ownerKey: string): Promise<{ ok: true; closed: true }> {
  return enqueue(ownerKey, async () => {
    await closeState(ownerKey);
    return { ok: true, closed: true };
  });
}

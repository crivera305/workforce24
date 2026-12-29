import { withTeam } from "./paths.js";
import {
  browserClick,
  browserNavigate,
  browserPressKey,
  browserRead,
  browserScroll,
  browserType,
  browserWait,
  activatePage,
  capturePagePng,
  closeBrowserOwner,
  disposeBrowserStates,
  isNavigableHistoryUrl,
  navigatePage,
  navigatePageHistory,
  normalizeHttpUrl,
  readPageInfo,
  startPageNavigation,
  stopPageLoading,
  withBrowserPage,
  type BrowserPage,
  type BrowserSnapshot,
  type BrowserTarget,
  type BrowserViewport,
} from "./browser/session.js";

export const BUILDER_BROWSER_VIEWPORT: BrowserViewport = {
  width: 1280,
  height: 800,
  deviceScaleFactor: 1,
};

const IDLE_MS = Number(process.env.TEAMS_BUILDER_BROWSER_IDLE_MS) || 30 * 60 * 1000;
const FRAME_POLL_INTERVAL_MS = 800;
const FRAME_STALE_MS = 1_500;

export type BuilderBrowserStatus = "open" | "awaiting_user";

export type BuilderBrowserHandoff = {
  instructions: string;
  requested_at: string;
};

export type BuilderBrowserMetadata = {
  status: BuilderBrowserStatus;
  url: string;
  title: string;
  handoff?: BuilderBrowserHandoff;
};

export type BuilderBrowserPublicState = {
  status: BuilderBrowserStatus;
  url: string;
  title: string;
  handoff: BuilderBrowserHandoff | null;
  viewport: { width: number; height: number };
  live: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
};

export type BuilderBrowserEvent =
  | { type: "state"; state: BuilderBrowserPublicState }
  | {
      type: "frame";
      data: string;
      mimeType: string;
      width: number;
      height: number;
    }
  | { type: "closed" };

type RuntimeSession = {
  teamId: string;
  sessionId: string;
  ownerKey: string;
  status: BuilderBrowserStatus;
  url: string;
  title: string;
  handoff: BuilderBrowserHandoff | null;
  canGoBack: boolean;
  canGoForward: boolean;
  opened: boolean;
  lastActivityAt: number;
  listeners: Set<(event: BuilderBrowserEvent) => void>;
  pageRef: BrowserPage | null;
  boundConnection: BrowserPage["connection"] | null;
  boundSessionId: string | null;
  screencastStarted: boolean;
  lastFrameAt: number;
  capturing: boolean;
  pollTimer: NodeJS.Timeout | null;
  refreshTimer: NodeJS.Timeout | null;
  lastStateRefreshAt: number;
};

const sessions = new Map<string, RuntimeSession>();
let sweeper: NodeJS.Timeout | null = null;

function runtimeKey(teamId: string, sessionId: string): string {
  return `${teamId}:${sessionId}`;
}

function ownerKeyFor(teamId: string, sessionId: string): string {
  return `builder:${teamId}:${sessionId}`;
}

function ensureSweeper(): void {
  if (sweeper) return;
  sweeper = setInterval(() => sweepIdleBrowsers(), 60_000);
  sweeper.unref?.();
}

function publicState(session: RuntimeSession): BuilderBrowserPublicState {
  return {
    status: session.status,
    url: session.url,
    title: session.title,
    handoff: session.handoff,
    viewport: {
      width: BUILDER_BROWSER_VIEWPORT.width,
      height: BUILDER_BROWSER_VIEWPORT.height,
    },
    live: Boolean(session.pageRef?.connection.isOpen),
    canGoBack: session.canGoBack,
    canGoForward: session.canGoForward,
  };
}

async function readNavigationFlags(
  page: Pick<BrowserPage, "connection" | "sessionId">,
): Promise<{ canGoBack: boolean; canGoForward: boolean } | null> {
  try {
    const history = await page.connection.send<{
      currentIndex?: number;
      entries?: unknown[];
    }>("Page.getNavigationHistory", {}, page.sessionId, 4_000);
    const entries = Array.isArray(history.entries) ? history.entries : [];
    const index = typeof history.currentIndex === "number" ? history.currentIndex : -1;
    const entryUrl = (entry: unknown): string => {
      if (!entry || typeof entry !== "object") return "";
      const url = (entry as { url?: unknown }).url;
      return typeof url === "string" ? url : "";
    };
    let canGoBack = false;
    for (let i = index - 1; i >= 0; i -= 1) {
      if (isNavigableHistoryUrl(entryUrl(entries[i]))) {
        canGoBack = true;
        break;
      }
    }
    let canGoForward = false;
    for (let i = index + 1; i < entries.length; i += 1) {
      if (isNavigableHistoryUrl(entryUrl(entries[i]))) {
        canGoForward = true;
        break;
      }
    }
    return { canGoBack, canGoForward };
  } catch {
    return null;
  }
}

function emit(session: RuntimeSession, event: BuilderBrowserEvent): void {
  for (const listener of [...session.listeners]) {
    try {
      listener(event);
    } catch {
      // A broken SSE subscriber must never break the browser runtime.
    }
  }
}

function broadcastState(session: RuntimeSession): void {
  emit(session, { type: "state", state: publicState(session) });
}

function broadcastFrame(
  session: RuntimeSession,
  frame: { data: string; mimeType: string; width: number; height: number },
): void {
  emit(session, { type: "frame", ...frame });
}

function stopTimers(session: RuntimeSession): void {
  if (session.pollTimer) {
    clearInterval(session.pollTimer);
    session.pollTimer = null;
  }
  if (session.refreshTimer) {
    clearTimeout(session.refreshTimer);
    session.refreshTimer = null;
  }
}

function stopScreencast(session: RuntimeSession): void {
  const page = session.pageRef;
  const wasStarted = session.screencastStarted;
  session.screencastStarted = false;
  if (!wasStarted || !page || !page.connection.isOpen) return;
  void page.connection
    .send("Page.stopScreencast", {}, page.sessionId, 2_000)
    .catch(() => undefined);
}

function cleanupRuntime(session: RuntimeSession): void {
  stopTimers(session);
  stopScreencast(session);
  session.listeners.clear();
}

function closeRuntime(session: RuntimeSession): void {
  emit(session, { type: "closed" });
  cleanupRuntime(session);
}

function sweepIdleBrowsers(): void {
  const now = Date.now();
  for (const [key, session] of sessions) {
    if (session.listeners.size > 0) continue;
    if (now - session.lastActivityAt < IDLE_MS) continue;
    sessions.delete(key);
    closeRuntime(session);
    void withTeam(session.teamId, () =>
      closeBrowserOwner(ownerKeyFor(session.teamId, session.sessionId)),
    ).catch(() => undefined);
  }
}

function ensureRuntime(teamId: string, sessionId: string): RuntimeSession {
  ensureSweeper();
  sweepIdleBrowsers();
  const key = runtimeKey(teamId, sessionId);
  const existing = sessions.get(key);
  if (existing) {
    existing.lastActivityAt = Date.now();
    return existing;
  }
  const created: RuntimeSession = {
    teamId,
    sessionId,
    ownerKey: ownerKeyFor(teamId, sessionId),
    status: "open",
    url: "",
    title: "",
    handoff: null,
    canGoBack: false,
    canGoForward: false,
    opened: false,
    lastActivityAt: Date.now(),
    listeners: new Set(),
    pageRef: null,
    boundConnection: null,
    boundSessionId: null,
    screencastStarted: false,
    lastFrameAt: 0,
    capturing: false,
    pollTimer: null,
    refreshTimer: null,
    lastStateRefreshAt: 0,
  };
  sessions.set(key, created);
  return created;
}

function requireRuntime(teamId: string, sessionId: string): RuntimeSession {
  sweepIdleBrowsers();
  const session = sessions.get(runtimeKey(teamId, sessionId));
  if (!session) {
    throw new Error(
      "No live browser session for this Builder session. It may have expired — ask Builder to reopen the page.",
    );
  }
  session.lastActivityAt = Date.now();
  return session;
}

async function followPopupTarget(
  session: RuntimeSession,
  popupTargetId: string,
  url: string,
  ownedTargetId: string,
): Promise<void> {
  await withTeam(session.teamId, async () => {
    let navigatedUrl: string | null = null;
    try {
      await withBrowserPage(
        session.ownerKey,
        async (page) => {
          if (page.state.targetId !== ownedTargetId) return;
          // Close the popup first so focus returns to the Builder tab, then
          // navigate that same tab to the popup's destination. This keeps a
          // single visible tab and prevents the owned page from becoming
          // hidden (where Chromium can stall Input.* events).
          await page.connection
            .send("Target.closeTarget", { targetId: popupTargetId }, undefined, 2_000)
            .catch(() => undefined);
          await activatePage(page);
          try {
            const result = await startPageNavigation(page, url);
            navigatedUrl = result.url;
          } catch {
            // Navigation may be interrupted by the popup closing; next refresh
            // will reconcile state.
          }
        },
        { viewport: BUILDER_BROWSER_VIEWPORT },
      );
      if (navigatedUrl && session.url !== navigatedUrl) {
        session.url = navigatedUrl;
        broadcastState(session);
      }
      session.lastActivityAt = Date.now();
      scheduleStateRefresh(session, 150);
    } catch {
      // Popup follow-up is best effort.
    }
  });
}

function attachPageListeners(session: RuntimeSession, page: BrowserPage): void {
  session.pageRef = page;
  if (
    session.boundConnection === page.connection &&
    session.boundSessionId === page.sessionId
  ) {
    return;
  }
  session.boundConnection = page.connection;
  session.boundSessionId = page.sessionId;
  session.screencastStarted = false;
  const connection = page.connection;
  const pageSessionId = page.sessionId;
  const ownedTargetId = page.state.targetId;
  const browserContextId = page.state.browserContextId;
  const handledPopups = new Set<string>();
  const handlePopupInfo = (rawInfo: unknown) => {
    if (!rawInfo || typeof rawInfo !== "object") return;
    const info = rawInfo as {
      targetId?: unknown;
      type?: unknown;
      url?: unknown;
      browserContextId?: unknown;
    };
    const popupTargetId = typeof info.targetId === "string" ? info.targetId : "";
    if (!popupTargetId || popupTargetId === ownedTargetId) return;
    if (info.type !== "page") return;
    if (info.browserContextId !== browserContextId) return;
    const url = typeof info.url === "string" ? info.url : "";
    if (!/^https?:\/\//i.test(url)) return;
    if (handledPopups.has(popupTargetId)) return;
    handledPopups.add(popupTargetId);
    void followPopupTarget(session, popupTargetId, url, ownedTargetId);
  };
  connection.on("Target.targetCreated", (params) => handlePopupInfo(params.targetInfo));
  connection.on("Target.targetInfoChanged", (params) => handlePopupInfo(params.targetInfo));
  connection.on("Page.screencastFrame", (params, eventSession) => {
    if (eventSession !== pageSessionId || !connection.isOpen) return;
    const data = typeof params.data === "string" ? params.data : "";
    if (!data) return;
    const frameSessionId = params.sessionId;
    void connection
      .send(
        "Page.screencastFrameAck",
        { sessionId: frameSessionId },
        pageSessionId,
        3_000,
      )
      .catch(() => undefined);
    const metadata =
      params.metadata && typeof params.metadata === "object"
        ? (params.metadata as { deviceWidth?: unknown; deviceHeight?: unknown })
        : null;
    session.lastFrameAt = Date.now();
    const width =
      typeof metadata?.deviceWidth === "number" && metadata.deviceWidth > 0
        ? metadata.deviceWidth
        : BUILDER_BROWSER_VIEWPORT.width;
    const height =
      typeof metadata?.deviceHeight === "number" && metadata.deviceHeight > 0
        ? metadata.deviceHeight
        : BUILDER_BROWSER_VIEWPORT.height;
    broadcastFrame(session, {
      data,
      mimeType: "image/jpeg",
      width,
      height,
    });
    scheduleStateRefresh(session);
  });
  connection.on("Page.frameNavigated", (_params, eventSession) => {
    if (eventSession === pageSessionId) scheduleStateRefresh(session);
  });
  connection.on("Page.loadEventFired", (_params, eventSession) => {
    if (eventSession === pageSessionId) scheduleStateRefresh(session);
  });
}

async function ensureScreencast(session: RuntimeSession, page: BrowserPage): Promise<void> {
  if (session.listeners.size === 0) return;
  if (!page.connection.isOpen) return;
  if (session.screencastStarted) return;
  try {
    await page.connection.send(
      "Page.startScreencast",
      {
        format: "jpeg",
        quality: 70,
        maxWidth: BUILDER_BROWSER_VIEWPORT.width,
        maxHeight: BUILDER_BROWSER_VIEWPORT.height,
        everyNthFrame: 1,
      },
      page.sessionId,
      5_000,
    );
    session.screencastStarted = true;
  } catch {
    session.screencastStarted = false;
  }
}

async function captureFallbackFrame(session: RuntimeSession): Promise<void> {
  if (session.capturing || session.listeners.size === 0) return;
  const page = session.pageRef;
  if (!page || !page.connection.isOpen) return;
  session.capturing = true;
  try {
    // Wake the tab and capture in one queued operation so a slow screenshot
    // cannot sit in the input queue for the full 30s default timeout.
    const shot = await withTeam(session.teamId, () =>
      capturePagePng(session.ownerKey, { timeoutMs: 8_000, activate: true }),
    );
    if (session.listeners.size === 0) return;
    session.lastFrameAt = Date.now();
    broadcastFrame(session, {
      data: shot.data,
      mimeType: "image/png",
      width: BUILDER_BROWSER_VIEWPORT.width,
      height: BUILDER_BROWSER_VIEWPORT.height,
    });
    if (shot.url !== session.url || shot.title !== session.title) {
      session.url = shot.url;
      session.title = shot.title;
      broadcastState(session);
    }
  } catch {
    // Fallback capture is best effort; the next poll retries.
  } finally {
    session.capturing = false;
  }
}

function ensurePollTimer(session: RuntimeSession): void {
  if (session.pollTimer) return;
  session.pollTimer = setInterval(() => {
    if (session.listeners.size === 0) {
      stopViewer(session);
      return;
    }
    if (Date.now() - session.lastFrameAt < FRAME_STALE_MS) return;
    void captureFallbackFrame(session);
  }, FRAME_POLL_INTERVAL_MS);
  session.pollTimer.unref?.();
}

function stopViewer(session: RuntimeSession): void {
  if (session.pollTimer) {
    clearInterval(session.pollTimer);
    session.pollTimer = null;
  }
  stopScreencast(session);
}

function startViewer(session: RuntimeSession): void {
  if (session.listeners.size === 0) return;
  ensurePollTimer(session);
  const page = session.pageRef;
  if (page && page.connection.isOpen) {
    void withTeam(session.teamId, async () => {
      await ensureScreencast(session, page);
      await captureFallbackFrame(session);
    }).catch(() => undefined);
  }
}

function scheduleStateRefresh(session: RuntimeSession, delayMs = 150): void {
  if (session.refreshTimer) return;
  session.refreshTimer = setTimeout(() => {
    session.refreshTimer = null;
    void refreshState(session);
  }, delayMs);
  session.refreshTimer.unref?.();
}

async function refreshState(session: RuntimeSession): Promise<void> {
  const page = session.pageRef;
  if (!page || !page.connection.isOpen) return;
  const now = Date.now();
  if (now - session.lastStateRefreshAt < 1_000) {
    scheduleStateRefresh(session, 1_000);
    return;
  }
  session.lastStateRefreshAt = now;
  try {
    const info = await withTeam(session.teamId, () =>
      withBrowserPage(
        session.ownerKey,
        async (latest) => {
          attachPageListeners(session, latest);
          const pageInfo = await readPageInfo(latest, latest.state.lastUrl);
          const navigation = await readNavigationFlags(latest);
          return { ...pageInfo, navigation };
        },
        { viewport: BUILDER_BROWSER_VIEWPORT },
      ),
    );
    let changed = false;
    if (info.url !== session.url) {
      session.url = info.url;
      changed = true;
    }
    if (info.title !== session.title) {
      session.title = info.title;
      changed = true;
    }
    if (info.navigation) {
      if (info.navigation.canGoBack !== session.canGoBack) {
        session.canGoBack = info.navigation.canGoBack;
        changed = true;
      }
      if (info.navigation.canGoForward !== session.canGoForward) {
        session.canGoForward = info.navigation.canGoForward;
        changed = true;
      }
    }
    if (changed) broadcastState(session);
  } catch {
    // Page may be navigating or closing; the next event refreshes state.
  }
}

async function refreshSessionPage(session: RuntimeSession): Promise<void> {
  await withTeam(session.teamId, () =>
    withBrowserPage(
      session.ownerKey,
      async (page) => {
        attachPageListeners(session, page);
        await activatePage(page);
        if (session.listeners.size > 0) {
          await ensureScreencast(session, page);
        }
      },
      { viewport: BUILDER_BROWSER_VIEWPORT },
    ),
  );
}

function updateFromResult(
  session: RuntimeSession,
  result: { url?: unknown; title?: unknown },
): void {
  let changed = false;
  if (typeof result.url === "string" && result.url && result.url !== session.url) {
    session.url = result.url;
    changed = true;
  }
  if (typeof result.title === "string" && result.title !== session.title) {
    session.title = result.title;
    changed = true;
  }
  if (changed) broadcastState(session);
}

export function builderBrowserMetadata(
  teamId: string,
  sessionId: string,
): BuilderBrowserMetadata | null {
  const session = sessions.get(runtimeKey(teamId, sessionId));
  if (!session) return null;
  return {
    status: session.status,
    url: session.url,
    title: session.title,
    ...(session.handoff ? { handoff: session.handoff } : {}),
  };
}

export function getBuilderBrowserState(
  teamId: string,
  sessionId: string,
): BuilderBrowserPublicState | null {
  const session = sessions.get(runtimeKey(teamId, sessionId));
  return session ? publicState(session) : null;
}

export async function openBuilderBrowser(
  teamId: string,
  sessionId: string,
  rawUrl: string,
): Promise<{ ok: true; url: string; title: string }> {
  const url = normalizeHttpUrl(rawUrl);
  const session = ensureRuntime(teamId, sessionId);
  return withTeam(teamId, async () => {
    const result = await withBrowserPage(
      session.ownerKey,
      async (page) => {
        attachPageListeners(session, page);
        await activatePage(page);
        await navigatePage(page, url);
        const info = await readPageInfo(page, url);
        const navigation = await readNavigationFlags(page);
        return {
          ok: true as const,
          url: info.url || url,
          title: info.title,
          canGoBack: navigation?.canGoBack ?? false,
          canGoForward: navigation?.canGoForward ?? false,
        };
      },
      { viewport: BUILDER_BROWSER_VIEWPORT },
    );
    session.opened = true;
    session.status = "open";
    session.handoff = null;
    session.url = result.url;
    session.title = result.title;
    session.canGoBack = result.canGoBack;
    session.canGoForward = result.canGoForward;
    session.lastActivityAt = Date.now();
    broadcastState(session);
    const page = session.pageRef;
    if (page && page.connection.isOpen && session.listeners.size > 0) {
      await ensureScreencast(session, page);
      void captureFallbackFrame(session);
    }
    return result;
  });
}

export async function readBuilderBrowser(
  teamId: string,
  sessionId: string,
): Promise<{ ok: true } & BrowserSnapshot> {
  const session = requireRuntime(teamId, sessionId);
  return withTeam(teamId, async () => {
    const result = await browserRead(session.ownerKey);
    updateFromResult(session, result);
    await refreshSessionPage(session);
    return result;
  });
}

export async function clickBuilderBrowser(
  teamId: string,
  sessionId: string,
  target: BrowserTarget,
): Promise<{ ok: true; clicked: string; title: string; url: string }> {
  const session = requireRuntime(teamId, sessionId);
  return withTeam(teamId, async () => {
    const result = await browserClick(session.ownerKey, target);
    updateFromResult(session, result);
    await refreshSessionPage(session);
    return result;
  });
}

export async function typeBuilderBrowser(
  teamId: string,
  sessionId: string,
  input: { ref?: string; selector?: string; text: string; clear?: boolean; submit?: boolean },
): Promise<{
  ok: true;
  characters: number;
  submitted: boolean;
  title: string;
  url: string;
}> {
  const session = requireRuntime(teamId, sessionId);
  return withTeam(teamId, async () => {
    const result = await browserType(session.ownerKey, input);
    updateFromResult(session, result);
    await refreshSessionPage(session);
    return result;
  });
}

export async function pressKeyBuilderBrowser(
  teamId: string,
  sessionId: string,
  key: string,
): Promise<{ ok: true; key: string; title: string; url: string }> {
  const session = requireRuntime(teamId, sessionId);
  return withTeam(teamId, async () => {
    const result = await browserPressKey(session.ownerKey, key);
    updateFromResult(session, result);
    await refreshSessionPage(session);
    return result;
  });
}

export async function scrollBuilderBrowser(
  teamId: string,
  sessionId: string,
  input: { direction?: string; amount?: number },
): Promise<{
  ok: true;
  direction: string;
  scroll_y: number;
  scroll_height: number;
}> {
  const session = requireRuntime(teamId, sessionId);
  return withTeam(teamId, async () => {
    const result = await browserScroll(session.ownerKey, input);
    await refreshSessionPage(session);
    return result;
  });
}

export async function waitBuilderBrowser(
  teamId: string,
  sessionId: string,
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
  const session = requireRuntime(teamId, sessionId);
  return withTeam(teamId, async () => {
    const result = await browserWait(session.ownerKey, input);
    updateFromResult(session, result);
    await refreshSessionPage(session);
    return result;
  });
}

export async function requestBuilderBrowserLogin(
  teamId: string,
  sessionId: string,
  input: { url?: string; instructions: string },
): Promise<BuilderBrowserPublicState> {
  const instructions = String(input.instructions ?? "").trim();
  if (!instructions) {
    throw new Error("instructions is required to request a login handoff.");
  }
  const url = typeof input.url === "string" ? input.url.trim() : "";
  if (url) {
    await openBuilderBrowser(teamId, sessionId, url);
  }
  const session = requireRuntime(teamId, sessionId);
  if (!session.pageRef || !session.pageRef.connection.isOpen) {
    throw new Error("No browser page is open. Call browser_open first or pass a url.");
  }
  session.status = "awaiting_user";
  session.handoff = {
    instructions,
    requested_at: new Date().toISOString(),
  };
  session.lastActivityAt = Date.now();
  broadcastState(session);
  return publicState(session);
}

/**
 * Claim a pending login handoff. Synchronous by design so duplicate takeover
 * clicks cannot both pass validation.
 */
export function beginBuilderBrowserHandoff(
  teamId: string,
  sessionId: string,
): BuilderBrowserPublicState {
  const session = requireRuntime(teamId, sessionId);
  if (session.status !== "awaiting_user") {
    throw new Error("Builder is not waiting for a login handoff.");
  }
  if (!session.pageRef || !session.pageRef.connection.isOpen) {
    throw new Error(
      "The browser session expired. Ask Builder to reopen the site in chat.",
    );
  }
  session.status = "open";
  session.handoff = null;
  session.lastActivityAt = Date.now();
  broadcastState(session);
  return publicState(session);
}

/** Restore the awaiting state if a handoff turn fails before the model starts. */
export function restoreBuilderBrowserAwaiting(
  teamId: string,
  sessionId: string,
  handoff: BuilderBrowserHandoff,
): BuilderBrowserPublicState | null {
  const session = sessions.get(runtimeKey(teamId, sessionId));
  if (!session) return null;
  session.status = "awaiting_user";
  session.handoff = { ...handoff };
  session.lastActivityAt = Date.now();
  broadcastState(session);
  return publicState(session);
}

export async function closeBuilderBrowser(
  teamId: string,
  sessionId: string,
): Promise<{ ok: true; closed: true }> {
  const key = runtimeKey(teamId, sessionId);
  const session = sessions.get(key);
  if (session) {
    sessions.delete(key);
    closeRuntime(session);
  }
  await withTeam(teamId, () => closeBrowserOwner(ownerKeyFor(teamId, sessionId)));
  return { ok: true, closed: true };
}

export function subscribeBuilderBrowser(
  teamId: string,
  sessionId: string,
  listener: (event: BuilderBrowserEvent) => void,
): () => void {
  const session = requireRuntime(teamId, sessionId);
  session.listeners.add(listener);
  session.lastActivityAt = Date.now();
  try {
    listener({ type: "state", state: publicState(session) });
  } catch {
    // ignore subscriber error
  }
  startViewer(session);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    session.listeners.delete(listener);
    if (session.listeners.size === 0) stopViewer(session);
  };
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function clampModifiers(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(15, Math.round(num)));
}

function clampText(value: unknown, max: number): string {
  const text = typeof value === "string" ? value : "";
  if (text.length > max) {
    throw new Error(`Text input is too long (max ${max} characters).`);
  }
  return text;
}

type KeyDef = { key: string; code: string; keyCode: number; text?: string };

const SPECIAL_KEYS: Record<string, KeyDef> = {
  Enter: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  Tab: { key: "Tab", code: "Tab", keyCode: 9 },
  Escape: { key: "Escape", code: "Escape", keyCode: 27 },
  Backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  Delete: { key: "Delete", code: "Delete", keyCode: 46 },
  Insert: { key: "Insert", code: "Insert", keyCode: 45 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  PageDown: { key: "PageDown", code: "PageDown", keyCode: 34 },
  PageUp: { key: "PageUp", code: "PageUp", keyCode: 33 },
  Home: { key: "Home", code: "Home", keyCode: 36 },
  End: { key: "End", code: "End", keyCode: 35 },
  " ": { key: " ", code: "Space", keyCode: 32, text: " " },
  Space: { key: " ", code: "Space", keyCode: 32, text: " " },
};

function resolveKeyDef(rawKey: string): KeyDef {
  if (SPECIAL_KEYS[rawKey]) return SPECIAL_KEYS[rawKey];
  const alias: Record<string, string> = {
    return: "Enter",
    esc: "Escape",
    del: "Delete",
    up: "ArrowUp",
    down: "ArrowDown",
    left: "ArrowLeft",
    right: "ArrowRight",
  };
  const mapped = alias[rawKey.toLowerCase()];
  if (mapped) return SPECIAL_KEYS[mapped];
  for (const name of Object.keys(SPECIAL_KEYS)) {
    if (name.toLowerCase() === rawKey.toLowerCase()) return SPECIAL_KEYS[name];
  }
  const char = rawKey;
  if (char.length !== 1) {
    throw new Error(
      `Unsupported key "${rawKey}". Use a single character or a navigation/editing key.`,
    );
  }
  const upper = char.toUpperCase();
  const code = /^[a-z]$/i.test(char)
    ? `Key${upper}`
    : /^[0-9]$/.test(char)
      ? `Digit${char}`
      : "";
  const keyCode = upper.charCodeAt(0) || 0;
  return { key: char, code, keyCode, text: char };
}

async function dispatchKeyInput(
  page: BrowserPage,
  raw: Record<string, unknown>,
): Promise<void> {
  const key = typeof raw.key === "string" ? raw.key : "";
  if (!key) throw new Error("key is required.");
  if (key.length > 40) throw new Error("key is too long.");
  const modifiers = clampModifiers(raw.modifiers);
  const action = raw.action === "down" || raw.action === "up" ? raw.action : "press";
  const def = resolveKeyDef(key);
  const shortcut = (modifiers & (1 | 2 | 4)) !== 0;
  const text =
    !shortcut && def.text !== undefined
      ? def.text
      : !shortcut && def.key.length === 1
        ? def.key
        : undefined;
  if (action === "press" || action === "down") {
    await page.connection.send(
      "Input.dispatchKeyEvent",
      {
        type: text ? "keyDown" : "rawKeyDown",
        key: def.key,
        code: def.code,
        windowsVirtualKeyCode: def.keyCode,
        nativeVirtualKeyCode: def.keyCode,
        modifiers,
        ...(text ? { text, unmodifiedText: text } : {}),
      },
      page.sessionId,
      5_000,
    );
  }
  if (action === "press" || action === "up") {
    await page.connection.send(
      "Input.dispatchKeyEvent",
      {
        type: "keyUp",
        key: def.key,
        code: def.code,
        windowsVirtualKeyCode: def.keyCode,
        nativeVirtualKeyCode: def.keyCode,
        modifiers,
      },
      page.sessionId,
      5_000,
    );
  }
}

async function dispatchMouseInput(
  page: BrowserPage,
  raw: Record<string, unknown>,
): Promise<void> {
  const x = clampNumber(raw.x, 0, 0, BUILDER_BROWSER_VIEWPORT.width);
  const y = clampNumber(raw.y, 0, 0, BUILDER_BROWSER_VIEWPORT.height);
  const button =
    raw.button === "right" ? "right" : raw.button === "middle" ? "middle" : "left";
  const buttonMask = button === "left" ? 1 : button === "right" ? 2 : 4;
  const modifiers = clampModifiers(raw.modifiers);
  const clickCount = Math.max(
    1,
    Math.min(3, Math.round(clampNumber(raw.clickCount, 1, 1, 3))),
  );
  const action =
    raw.action === "move" || raw.action === "down" || raw.action === "up"
      ? raw.action
      : "click";
  if (action === "move") {
    await page.connection.send(
      "Input.dispatchMouseEvent",
      { type: "mouseMoved", x, y, modifiers },
      page.sessionId,
      5_000,
    );
    return;
  }
  if (action === "down") {
    await page.connection.send(
      "Input.dispatchMouseEvent",
      {
        type: "mousePressed",
        x,
        y,
        button,
        buttons: buttonMask,
        clickCount,
        modifiers,
      },
      page.sessionId,
      5_000,
    );
    return;
  }
  if (action === "up") {
    await page.connection.send(
      "Input.dispatchMouseEvent",
      {
        type: "mouseReleased",
        x,
        y,
        button,
        buttons: 0,
        clickCount,
        modifiers,
      },
      page.sessionId,
      5_000,
    );
    return;
  }
  await page.connection.send(
    "Input.dispatchMouseEvent",
    { type: "mouseMoved", x, y, modifiers },
    page.sessionId,
    5_000,
  );
  await page.connection.send(
    "Input.dispatchMouseEvent",
    {
      type: "mousePressed",
      x,
      y,
      button,
      buttons: buttonMask,
      clickCount,
      modifiers,
    },
    page.sessionId,
    5_000,
  );
  await page.connection.send(
    "Input.dispatchMouseEvent",
    {
      type: "mouseReleased",
      x,
      y,
      button,
      buttons: 0,
      clickCount,
      modifiers,
    },
    page.sessionId,
    5_000,
  );
}

/**
 * Forward one typed UI input event into the page while the user is signing in.
 * Input payloads are never logged or persisted.
 */
export async function sendBuilderBrowserInput(
  teamId: string,
  sessionId: string,
  raw: unknown,
): Promise<{ ok: true; url?: string }> {
  const session = requireRuntime(teamId, sessionId);
  if (session.status !== "awaiting_user") {
    throw new Error(
      "Browser input is only accepted while Builder is waiting for you to sign in.",
    );
  }
  if (!session.pageRef || !session.pageRef.connection.isOpen) {
    throw new Error(
      "The browser session expired. Ask Builder to reopen the site in chat.",
    );
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Invalid browser input event.");
  }
  const event = raw as Record<string, unknown>;
  const type = typeof event.type === "string" ? event.type : "";

  // Stop must bypass the per-owner queue so it can interrupt a hung navigation
  // that is still waiting on a CDP response.
  if (type === "stop") {
    await stopPageLoading(session.pageRef);
    session.lastActivityAt = Date.now();
    scheduleStateRefresh(session, 150);
    return { ok: true as const };
  }

  return withTeam(teamId, async () => {
    let navigatedUrl: string | null = null;
    await withBrowserPage(
      session.ownerKey,
      async (page) => {
        attachPageListeners(session, page);
        if (!page.connection.isOpen) {
          throw new Error("The browser session expired. Ask Builder to reopen the site.");
        }
        // Always foreground the owned tab before dispatching input: a hidden
        // tab can silently stall Input.* commands until their timeout.
        await activatePage(page);
        if (type === "mouse") {
          await dispatchMouseInput(page, event);
        } else if (type === "wheel") {
          const x = clampNumber(event.x, 0, 0, BUILDER_BROWSER_VIEWPORT.width);
          const y = clampNumber(event.y, 0, 0, BUILDER_BROWSER_VIEWPORT.height);
          const deltaX = clampNumber(event.deltaX, 0, -5_000, 5_000);
          const deltaY = clampNumber(event.deltaY, 0, -5_000, 5_000);
          await page.connection.send(
            "Input.dispatchMouseEvent",
            {
              type: "mouseWheel",
              x,
              y,
              deltaX,
              deltaY,
              modifiers: clampModifiers(event.modifiers),
            },
            page.sessionId,
            5_000,
          );
        } else if (type === "key") {
          await dispatchKeyInput(page, event);
        } else if (type === "text" || type === "paste") {
          const text = clampText(event.text, 10_000);
          if (text) {
            await page.connection.send(
              "Input.insertText",
              { text },
              page.sessionId,
              8_000,
            );
          }
        } else if (type === "navigate") {
          const rawUrl = typeof event.url === "string" ? event.url.trim() : "";
          if (!rawUrl) throw new Error("A URL is required.");
          if (rawUrl.length > 2_048) throw new Error("URL is too long.");
          await activatePage(page);
          const result = await startPageNavigation(page, rawUrl);
          navigatedUrl = result.url;
        } else if (type === "back" || type === "forward") {
          await activatePage(page);
          const result = await navigatePageHistory(page, type);
          navigatedUrl = result.url;
        } else {
          throw new Error(`Unsupported browser input event "${type}".`);
        }
      },
      { viewport: BUILDER_BROWSER_VIEWPORT },
    );
    if (navigatedUrl) {
      if (session.url !== navigatedUrl) {
        session.url = navigatedUrl;
        broadcastState(session);
      }
    }
    session.lastActivityAt = Date.now();
    scheduleStateRefresh(session, 150);
    return navigatedUrl ? { ok: true as const, url: navigatedUrl } : { ok: true as const };
  });
}

export async function disposeAllBuilderBrowsers(): Promise<void> {
  for (const session of sessions.values()) {
    cleanupRuntime(session);
  }
  sessions.clear();
  if (sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
  await disposeBrowserStates((key) => key.startsWith("builder:"));
}

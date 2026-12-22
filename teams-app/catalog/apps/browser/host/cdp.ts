import { lookup } from "node:dns/promises";
import WebSocket from "ws";
import { resolveSecret } from "../../../../bot/lib/team-settings.js";

export const DEFAULT_CDP_ENDPOINT = "http://127.0.0.1:9222";

export type CdpEndpointSource = "input" | "configured" | "default";

export type CdpVersionInfo = {
  browser: string | null;
  protocol_version: string | null;
  websocket_url: string;
  user_agent: string | null;
};

type PendingRequest = {
  method: string;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
};

type CdpEventListener = (
  params: Record<string, unknown>,
  sessionId: string | undefined,
) => void;

/** Normalize a user-supplied CDP endpoint to an http(s) base URL. */
export function normalizeCdpEndpoint(raw: string): string {
  const trimmed = String(raw ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_CDP_ENDPOINT;
  let candidate = trimmed;
  if (/^ws:\/\//i.test(candidate)) candidate = `http://${candidate.slice(5)}`;
  else if (/^wss:\/\//i.test(candidate)) candidate = `https://${candidate.slice(6)}`;
  if (!/^https?:\/\//i.test(candidate)) candidate = `http://${candidate}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error(
      `Invalid browser CDP endpoint "${trimmed}". Use an http:// or https:// URL.`,
    );
  }
  if (!url.hostname) {
    throw new Error(
      `Invalid browser CDP endpoint "${trimmed}". Use an http:// or https:// URL.`,
    );
  }
  const pathname = url.pathname.replace(/\/+$/, "").replace(/\/json\/version$/i, "");
  return `${url.protocol}//${url.host}${pathname}`;
}

/** Resolve the CDP endpoint: explicit input > team/env secret > local default. */
export function resolveCdpEndpoint(candidate?: string | null): {
  endpoint: string;
  source: CdpEndpointSource;
} {
  const typed = String(candidate ?? "").trim();
  if (typed) {
    return { endpoint: normalizeCdpEndpoint(typed), source: "input" };
  }
  const configured = resolveSecret("BROWSER_CDP_URL")?.trim();
  if (configured) {
    return { endpoint: normalizeCdpEndpoint(configured), source: "configured" };
  }
  return { endpoint: DEFAULT_CDP_ENDPOINT, source: "default" };
}

export function httpCdpBase(endpoint: string): string {
  const normalized = normalizeCdpEndpoint(endpoint);
  return normalized
    .replace(/^ws:\/\//i, "http://")
    .replace(/^wss:\/\//i, "https://");
}

function isLoopbackHost(host: string): boolean {
  return /^(127\.0\.0\.1|localhost|\[::1\]|::1)$/i.test(host);
}

function isIpLiteral(host: string): boolean {
  return (
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) ||
    (host.startsWith("[") && host.endsWith("]"))
  );
}

/**
 * Chrome rejects DevTools HTTP requests whose Host header is not an IP or
 * localhost ("Host header is specified and is not an IP address or localhost").
 * Docker Compose reaches the sidecar by service name (`browser`), so resolve
 * single-label http hosts to their container IP before connecting.
 */
export async function resolveConnectEndpoint(endpoint: string): Promise<string> {
  const base = httpCdpBase(endpoint).replace(/\/+$/, "");
  try {
    const url = new URL(base);
    if (
      url.protocol === "https:" ||
      isIpLiteral(url.hostname) ||
      isLoopbackHost(url.hostname) ||
      url.hostname.includes(".")
    ) {
      return base;
    }
    const { address } = await lookup(url.hostname);
    url.hostname = address;
    return `${url.protocol}//${url.host}`;
  } catch {
    return base;
  }
}

/** Rewrite a loopback websocket URL reported by a remote CDP host to the endpoint host. */
export function rewriteWebSocketUrl(wsUrl: string, endpoint: string): string {
  if (!wsUrl) return "";
  try {
    const base = new URL(httpCdpBase(endpoint));
    const ws = new URL(wsUrl);
    if (isLoopbackHost(ws.hostname) && !isLoopbackHost(base.hostname)) {
      ws.hostname = base.hostname;
      ws.port = base.port || ws.port;
      ws.protocol = base.protocol === "https:" ? "wss:" : "ws:";
    }
    return ws.toString();
  } catch {
    return wsUrl;
  }
}

/** Read browser version metadata from `GET /json/version`. */
export async function getCdpVersion(
  endpoint: string,
  timeoutMs = 3_500,
): Promise<CdpVersionInfo> {
  const base = await resolveConnectEndpoint(endpoint);
  let response: Response;
  try {
    response = await fetch(`${base}/json/version`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Could not reach browser at ${base}: ${message}`);
  }
  if (!response.ok) {
    throw new Error(`Browser endpoint ${base} returned HTTP ${response.status}.`);
  }
  let data: Record<string, unknown>;
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    throw new Error(`Browser endpoint ${base} did not return JSON.`);
  }
  if (!data || typeof data !== "object") {
    throw new Error(`Browser endpoint ${base} returned an invalid response.`);
  }
  return {
    browser: typeof data.Browser === "string" ? data.Browser : null,
    protocol_version:
      typeof data["Protocol-Version"] === "string" ? data["Protocol-Version"] : null,
    websocket_url:
      typeof data.webSocketDebuggerUrl === "string" ? data.webSocketDebuggerUrl : "",
    user_agent: typeof data["User-Agent"] === "string" ? data["User-Agent"] : null,
  };
}

/** Minimal Chrome DevTools Protocol client with id-based requests and timeouts. */
export class CdpConnection {
  private readonly ws: WebSocket;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly listeners = new Map<string, Set<CdpEventListener>>();
  private closed = false;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on("message", (data) => this.handleMessage(data));
    ws.on("close", () => this.handleClose(new Error("Browser CDP connection closed.")));
    ws.on("error", (err) => {
      const message = err instanceof Error ? err.message : String(err);
      this.handleClose(new Error(`Browser CDP connection error: ${message}`));
    });
  }

  static connect(wsUrl: string, timeoutMs = 10_000): Promise<CdpConnection> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(wsUrl, { perMessageDeflate: false });
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          ws.terminate();
        } catch {
          // ignore
        }
        reject(new Error("Timed out connecting to the browser CDP websocket."));
      }, timeoutMs);
      ws.once("open", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(new CdpConnection(ws));
      });
      ws.once("error", (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(
          new Error(
            `Could not connect to browser CDP websocket: ${
              err instanceof Error ? err.message : String(err)
            }`,
          ),
        );
      });
    });
  }

  get isOpen(): boolean {
    return !this.closed;
  }

  send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
    timeoutMs = 20_000,
  ): Promise<T> {
    if (this.closed) {
      return Promise.reject(new Error("Browser CDP connection is closed."));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          new Error(
            `Browser command ${method} timed out after ${Math.max(1, Math.round(timeoutMs / 1000))}s.`,
          ),
        );
      }, timeoutMs);
      this.pending.set(id, {
        method,
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });
      const payload: Record<string, unknown> = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      try {
        this.ws.send(JSON.stringify(payload));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(
          new Error(
            `Failed to send browser command ${method}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          ),
        );
      }
    });
  }

  on(method: string, listener: CdpEventListener): () => void {
    let set = this.listeners.get(method);
    if (!set) {
      set = new Set();
      this.listeners.set(method, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) this.listeners.delete(method);
    };
  }

  waitForEvent(
    method: string,
    sessionId: string | undefined,
    timeoutMs: number,
    predicate?: (params: Record<string, unknown>) => boolean,
  ): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      let done = false;
      const finish = (fn: () => void) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        unsubscribe();
        fn();
      };
      const timer = setTimeout(() => {
        finish(() => reject(new Error(`Timed out waiting for browser event ${method}.`)));
      }, timeoutMs);
      const unsubscribe = this.on(method, (params, eventSession) => {
        if (sessionId !== undefined && eventSession !== sessionId) return;
        if (predicate && !predicate(params)) return;
        finish(() => resolve(params));
      });
    });
  }

  close(): void {
    this.handleClose(new Error("Browser CDP connection closed."));
    try {
      this.ws.close();
    } catch {
      // ignore
    }
    try {
      this.ws.terminate();
    } catch {
      // ignore
    }
  }

  private handleMessage(data: WebSocket.RawData): void {
    let message: {
      id?: number;
      method?: string;
      params?: Record<string, unknown>;
      sessionId?: string;
      result?: unknown;
      error?: { code?: number; message?: string };
    };
    try {
      const text = typeof data === "string" ? data : data.toString("utf8");
      message = JSON.parse(text) as typeof message;
    } catch {
      return;
    }
    if (!message || typeof message !== "object") return;
    if (typeof message.id === "number") {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(message.id);
      if (message.error) {
        const code = message.error.code !== undefined ? ` (${message.error.code})` : "";
        pending.reject(
          new Error(
            `Browser command ${pending.method} failed${code}: ${
              message.error.message || "unknown CDP error"
            }`,
          ),
        );
      } else {
        pending.resolve(message.result ?? {});
      }
      return;
    }
    if (typeof message.method === "string") {
      const handlers = this.listeners.get(message.method);
      if (!handlers) return;
      for (const handler of [...handlers]) {
        try {
          handler(message.params || {}, message.sessionId);
        } catch {
          // Listener errors must never break the socket loop.
        }
      }
    }
  }

  private handleClose(error: Error): void {
    if (this.closed) return;
    this.closed = true;
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      this.pending.delete(id);
    }
    this.listeners.clear();
  }
}

import { resolveSecret } from "./team-settings.js";

export type HttpAuthMode = "none" | "bearer" | "api_key" | "basic";

export type HttpRequestOptions = {
  method?: string | null;
  url: string;
  headers?: Record<string, string> | string | null;
  query?: Record<string, unknown> | string | null;
  body?: string | null;
  auth?: string | null;
  /** Name of a team secret or environment variable holding the token/password. */
  auth_secret?: string | null;
  /** Header name override for api_key auth (default X-API-Key). */
  auth_header?: string | null;
  /** Basic-auth username. The password comes from `auth_secret`. */
  auth_username?: string | null;
  response_path?: string | null;
  timeout_ms?: number | string | null;
  max_bytes?: number | null;
};

export type HttpRequestResult = {
  status: number;
  status_text: string;
  ok: boolean;
  headers: Record<string, string>;
  body: unknown;
  text: string;
  value: unknown;
  url: string;
  method: string;
  duration_ms: number;
  bytes: number;
  truncated: boolean;
};

export const HTTP_DEFAULT_TIMEOUT_MS = 30_000;
export const HTTP_MIN_TIMEOUT_MS = 100;
export const HTTP_MAX_TIMEOUT_MS = 120_000;
export const HTTP_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

const SUPPORTED_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
const SECRET_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const BODY_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function normalizeHttpMethod(raw: string | null | undefined): string {
  const method = String(raw ?? "").trim().toUpperCase() || "GET";
  if (!SUPPORTED_METHODS.has(method)) {
    throw new Error(
      `Unsupported HTTP method "${raw}". Use one of: ${[...SUPPORTED_METHODS].join(", ")}.`,
    );
  }
  return method;
}

export function normalizeHttpAuth(raw: string | null | undefined): HttpAuthMode {
  const mode = String(raw ?? "").trim().toLowerCase().replace(/-/g, "_");
  if (!mode || mode === "none") return "none";
  if (mode === "bearer" || mode === "api_key" || mode === "basic") return mode;
  throw new Error(`Unsupported HTTP auth mode "${raw}". Use none, bearer, api_key, or basic.`);
}

function parseHttpUrl(raw: string): URL {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) throw new Error("An HTTP URL is required.");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid HTTP URL "${trimmed}". Use an absolute http:// or https:// URL.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`HTTP URL must use http:// or https:// (got "${parsed.protocol}").`);
  }
  return parsed;
}

export function parseHeadersSpec(raw: unknown): Record<string, string> {
  if (raw == null || raw === "") return {};
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return normalizeHeadersObject(raw as Record<string, unknown>);
  }
  if (typeof raw !== "string") {
    throw new Error("HTTP headers must be a JSON object or one Name: value per line.");
  }
  const trimmed = raw.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error("HTTP headers JSON is invalid.");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("HTTP headers must be a JSON object.");
    }
    return normalizeHeadersObject(parsed as Record<string, unknown>);
  }
  const headers: Record<string, string> = {};
  for (const line of trimmed.split(/\r?\n/)) {
    const entry = line.trim();
    if (!entry || entry.startsWith("#")) continue;
    const colon = entry.indexOf(":");
    if (colon <= 0) {
      throw new Error(`Invalid HTTP header line "${entry}". Use Name: value.`);
    }
    const name = entry.slice(0, colon).trim();
    const value = entry.slice(colon + 1).trim();
    assertHeaderName(name);
    setHeader(headers, name, value);
  }
  return headers;
}

function normalizeHeadersObject(raw: Record<string, unknown>): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw)) {
    if (value === undefined || value === null) continue;
    const headerName = name.trim();
    assertHeaderName(headerName);
    if (typeof value === "object") {
      throw new Error(`HTTP header "${headerName}" must be a string.`);
    }
    setHeader(headers, headerName, String(value));
  }
  return headers;
}

function assertHeaderName(name: string): void {
  if (!name || !HEADER_NAME_RE.test(name)) {
    throw new Error(`Invalid HTTP header name "${name}".`);
  }
}

function assertHeaderValue(name: string, value: string): void {
  if (/[\r\n]/.test(value)) {
    throw new Error(`HTTP header "${name}" contains a newline.`);
  }
}

function setHeader(headers: Record<string, string>, name: string, value: string): void {
  assertHeaderName(name);
  assertHeaderValue(name, value);
  const lower = name.toLowerCase();
  for (const existing of Object.keys(headers)) {
    if (existing.toLowerCase() === lower) delete headers[existing];
  }
  headers[name] = value;
}

export function parseQuerySpec(raw: unknown): Record<string, unknown> {
  if (raw == null || raw === "") return {};
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw !== "string") {
    throw new Error("HTTP query parameters must be a JSON object or a query string.");
  }
  const trimmed = raw.trim().replace(/^\?/, "");
  if (!trimmed) return {};
  if (trimmed.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error("HTTP query parameters JSON is invalid.");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("HTTP query parameters must be a JSON object.");
    }
    return parsed as Record<string, unknown>;
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of new URLSearchParams(trimmed)) out[key] = value;
  return out;
}

function applyQuery(target: URL, query: Record<string, unknown>): void {
  for (const [key, rawValue] of Object.entries(query)) {
    if (rawValue === undefined || rawValue === null) continue;
    const values = Array.isArray(rawValue) ? rawValue : [rawValue];
    for (const value of values) {
      if (value === undefined || value === null) continue;
      target.searchParams.append(
        key,
        typeof value === "object" ? JSON.stringify(value) : String(value),
      );
    }
  }
}

function parseTimeout(raw: number | string | null | undefined): number {
  if (raw == null || raw === "") return HTTP_DEFAULT_TIMEOUT_MS;
  const value = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(
      `Invalid HTTP timeout "${raw}". Use milliseconds between ${HTTP_MIN_TIMEOUT_MS} and ${HTTP_MAX_TIMEOUT_MS}.`,
    );
  }
  return Math.max(HTTP_MIN_TIMEOUT_MS, Math.min(HTTP_MAX_TIMEOUT_MS, Math.round(value)));
}

function resolveNamedSecret(rawName: string | null | undefined): { name: string; value: string } {
  const name = String(rawName ?? "").trim();
  if (!name) {
    throw new Error(
      "auth_secret is required for authenticated HTTP requests. Set it to the name of a team secret or environment variable.",
    );
  }
  if (!SECRET_NAME_RE.test(name)) {
    throw new Error(
      `Invalid auth_secret name "${name}". Use a secret or environment variable name like STRIPE_API_KEY.`,
    );
  }
  const value = resolveSecret(name);
  if (!value) {
    throw new Error(
      `Secret "${name}" is not configured. Add it to team secrets or set the ${name} environment variable.`,
    );
  }
  return { name, value };
}

function buildAuthHeaders(
  auth: HttpAuthMode,
  options: Pick<HttpRequestOptions, "auth_secret" | "auth_header" | "auth_username">,
): Record<string, string> {
  if (auth === "none") return {};
  const secret = resolveNamedSecret(options.auth_secret);
  if (auth === "bearer") {
    return { Authorization: `Bearer ${secret.value}` };
  }
  if (auth === "api_key") {
    const headerName = String(options.auth_header ?? "").trim() || "X-API-Key";
    assertHeaderName(headerName);
    return { [headerName]: secret.value };
  }
  const username = String(options.auth_username ?? "").trim();
  if (!username) {
    throw new Error("auth_username is required when auth is basic.");
  }
  if (username.includes(":")) {
    throw new Error("auth_username must not contain a colon.");
  }
  const encoded = Buffer.from(`${username}:${secret.value}`, "utf8").toString("base64");
  return { Authorization: `Basic ${encoded}` };
}

export function extractResponsePath(root: unknown, path: string): unknown {
  const trimmed = path.trim().replace(/^\.+/, "");
  if (!trimmed) return root;
  const tokens: Array<string | number> = [];
  for (const match of trimmed.matchAll(/([^.[\]]+)|\[(\d+)\]/g)) {
    if (match[1] !== undefined) tokens.push(match[1]);
    else if (match[2] !== undefined) tokens.push(Number(match[2]));
  }
  let current: unknown = root;
  for (const token of tokens) {
    if (current == null) return null;
    if (typeof token === "number") {
      if (!Array.isArray(current) || token < 0 || token >= current.length) return null;
      current = current[token];
    } else {
      if (typeof current !== "object" || Array.isArray(current)) return null;
      if (!Object.prototype.hasOwnProperty.call(current, token)) return null;
      current = (current as Record<string, unknown>)[token];
    }
  }
  return current === undefined ? null : current;
}

function parseResponseBody(text: string, contentType: string): unknown {
  if (!text) return null;
  const type = contentType.toLowerCase();
  const looksJson = /^\s*[[{]/.test(text);
  if (type.includes("json") || type.includes("+json") || looksJson) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

async function readResponseBytes(
  response: Response,
  maxBytes: number,
): Promise<{ buffer: Buffer; truncated: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) return { buffer: Buffer.alloc(0), truncated: false };
  const chunks: Buffer[] = [];
  let total = 0;
  let truncated = false;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.byteLength === 0) continue;
    const remaining = maxBytes - total;
    if (value.byteLength > remaining) {
      if (remaining > 0) chunks.push(Buffer.from(value.slice(0, remaining)));
      total += Math.max(0, remaining);
      truncated = true;
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(Buffer.from(value));
    total += value.byteLength;
  }
  return { buffer: Buffer.concat(chunks), truncated };
}

export async function httpRequest(options: HttpRequestOptions): Promise<HttpRequestResult> {
  const method = normalizeHttpMethod(options.method);
  const auth = normalizeHttpAuth(options.auth);
  const target = parseHttpUrl(options.url);
  const query = parseQuerySpec(options.query);
  applyQuery(target, query);

  const body = options.body == null ? "" : String(options.body);
  if (body && !BODY_METHODS.has(method)) {
    throw new Error(`${method} requests cannot include a request body.`);
  }

  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(buildAuthHeaders(auth, options))) {
    setHeader(headers, name, value);
  }
  for (const [name, value] of Object.entries(parseHeadersSpec(options.headers ?? {}))) {
    setHeader(headers, name, value);
  }
  if (body && !Object.keys(headers).some((name) => name.toLowerCase() === "content-type")) {
    const trimmed = body.trim();
    if (/^[[{]/.test(trimmed)) {
      try {
        JSON.parse(trimmed);
        setHeader(headers, "Content-Type", "application/json");
      } catch {
        // Leave content type to the caller when the body is not valid JSON.
      }
    }
  }

  const timeoutMs = parseTimeout(options.timeout_ms);
  const maxBytes = Math.max(
    1024,
    Math.min(HTTP_MAX_RESPONSE_BYTES, Math.floor(options.max_bytes ?? HTTP_MAX_RESPONSE_BYTES)),
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    let response: Response;
    try {
      response = await fetch(target, {
        method,
        headers,
        body: body || undefined,
        signal: controller.signal,
        redirect: "follow",
      });
    } catch (err) {
      if (controller.signal.aborted) {
        throw new Error(`HTTP request timed out after ${timeoutMs} ms.`);
      }
      const cause = (err as { cause?: unknown })?.cause;
      const detail =
        cause instanceof Error
          ? cause.message
          : err instanceof Error
            ? err.message
            : String(err);
      throw new Error(`HTTP request failed: ${detail}`);
    }

    let bytes: Buffer = Buffer.alloc(0);
    let truncated = false;
    try {
      const read = await readResponseBytes(response, maxBytes);
      bytes = read.buffer;
      truncated = read.truncated;
    } catch (err) {
      if (controller.signal.aborted) {
        throw new Error(`HTTP request timed out after ${timeoutMs} ms.`);
      }
      throw new Error(
        `Failed to read HTTP response body: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const text = bytes.toString("utf8");
    const responseHeaders: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      responseHeaders[key] = value;
    });
    const parsedBody = parseResponseBody(text, response.headers.get("content-type") ?? "");
    const responsePath = String(options.response_path ?? "").trim();
    const value = responsePath ? extractResponsePath(parsedBody, responsePath) : parsedBody;

    return {
      status: response.status,
      status_text: response.statusText,
      ok: response.ok,
      headers: responseHeaders,
      body: parsedBody,
      text:
        text ||
        (response.statusText
          ? `HTTP ${response.status} ${response.statusText}`
          : `HTTP ${response.status}`),
      value,
      url: response.url || target.toString(),
      method,
      duration_ms: Math.max(0, Date.now() - started),
      bytes: bytes.length,
      truncated,
    };
  } finally {
    clearTimeout(timer);
  }
}

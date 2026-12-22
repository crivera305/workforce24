import { loadPageHtml } from "./browser.js";

export type WebSearchEngine = "duckduckgo" | "bing";

export type WebSearchResultItem = {
  title: string;
  url: string;
  snippet: string;
};

export type WebSearchResponse = {
  ok: true;
  query: string;
  engine: WebSearchEngine | null;
  count: number;
  results: WebSearchResultItem[];
  summary: string;
};

const MAX_TITLE_CHARS = 200;
const MAX_SNIPPET_CHARS = 500;
const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 10;

export function clampSearchLimit(raw: unknown): number {
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(num)));
}

function safeCodePoint(code: number): string {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return "";
  try {
    return String.fromCodePoint(code);
  } catch {
    return "";
  }
}

export function decodeHtmlEntities(input: string): string {
  return String(input ?? "")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      safeCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) => safeCodePoint(Number.parseInt(dec, 10)))
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

export function stripHtml(input: string): string {
  return decodeHtmlEntities(
    String(input ?? "")
      .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6])\b[^>]*>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeText(input: string, maxChars: number): string {
  const text = stripHtml(input);
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 1).trimEnd()}…`;
}

function extractAttr(tagOrAttrs: string, name: string): string | null {
  const re = new RegExp(
    `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    "i",
  );
  const match = re.exec(tagOrAttrs);
  if (!match) return null;
  return decodeHtmlEntities(match[1] ?? match[2] ?? match[3] ?? "");
}

function classTokens(attrs: string): string[] {
  const cls = extractAttr(attrs, "class") || "";
  return cls.split(/\s+/).filter(Boolean);
}

function hasClassToken(classAttr: string | null, token: string): boolean {
  if (!classAttr) return false;
  return classAttr.split(/\s+/).filter(Boolean).includes(token);
}

function isSearchEngineHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "duckduckgo.com" ||
    host.endsWith(".duckduckgo.com") ||
    host === "bing.com" ||
    host.endsWith(".bing.com") ||
    host === "google.com" ||
    host.endsWith(".google.com")
  );
}

/** Decode a search result href, unwrapping engine redirect links and dropping ads/tracking. */
export function decodeSearchResultUrl(
  rawHref: string,
  baseUrl = "https://duckduckgo.com/",
): string | null {
  let href = decodeHtmlEntities(String(rawHref ?? "").trim());
  if (!href) return null;
  if (href.startsWith("//")) href = `https:${href}`;
  let parsed: URL;
  try {
    parsed = new URL(href, baseUrl);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (host === "duckduckgo.com" || host.endsWith(".duckduckgo.com")) {
    if (parsed.pathname.startsWith("/l/")) {
      const target = parsed.searchParams.get("uddg");
      if (!target) return null;
      try {
        parsed = new URL(decodeURIComponent(target));
      } catch {
        try {
          parsed = new URL(target);
        } catch {
          return null;
        }
      }
    } else {
      return null;
    }
  } else if (host === "bing.com" || host.endsWith(".bing.com")) {
    if (parsed.pathname.startsWith("/ck/a")) {
      const encoded = parsed.searchParams.get("u");
      if (!encoded) return null;
      let target = encoded;
      if (/^a1/i.test(target)) target = target.slice(2);
      target = target.replace(/-/g, "+").replace(/_/g, "/");
      const pad = target.length % 4;
      if (pad) target += "=".repeat(4 - pad);
      try {
        const decoded = Buffer.from(target, "base64").toString("utf8").trim();
        if (!/^https?:\/\//i.test(decoded)) return null;
        parsed = new URL(decoded);
      } catch {
        return null;
      }
    } else {
      return null;
    }
  } else if (host === "google.com" || host.endsWith(".google.com")) {
    if (parsed.pathname === "/url") {
      const target = parsed.searchParams.get("q") || parsed.searchParams.get("url");
      if (!target) return null;
      try {
        parsed = new URL(target);
      } catch {
        return null;
      }
    } else {
      return null;
    }
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (isSearchEngineHost(parsed.hostname)) return null;
  if (/\/(?:aclick|y\.js)\b/i.test(parsed.pathname)) return null;
  return parsed.toString();
}

function dedupeResults(results: WebSearchResultItem[]): WebSearchResultItem[] {
  const seen = new Set<string>();
  const out: WebSearchResultItem[] = [];
  for (const item of results) {
    if (!item.url || seen.has(item.url)) continue;
    seen.add(item.url);
    out.push(item);
  }
  return out;
}

export function looksLikeSearchChallenge(html: string): boolean {
  const source = String(html ?? "");
  return /\b(captcha|unusual traffic|verify you are (?:a )?human|are you a robot|challenge-form|anomaly-modal|blocked by)\b/i.test(
    source,
  );
}

/** Parse DuckDuckGo HTML endpoint results. */
export function parseDuckDuckGoResults(html: string): WebSearchResultItem[] {
  const source = String(html ?? "");
  if (!source || looksLikeSearchChallenge(source)) return [];
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  const anchors = [...source.matchAll(anchorRe)].filter((match) =>
    hasClassToken(extractAttr(match[1], "class"), "result__a"),
  );
  if (!anchors.length) return [];
  const results: WebSearchResultItem[] = [];
  for (let i = 0; i < anchors.length; i++) {
    const match = anchors[i];
    const href = extractAttr(match[1], "href") || "";
    const url = decodeSearchResultUrl(href, "https://duckduckgo.com/");
    if (!url) continue;
    const title = normalizeText(match[2], MAX_TITLE_CHARS);
    if (!title) continue;
    const start = (match.index ?? 0) + match[0].length;
    const end =
      i + 1 < anchors.length
        ? (anchors[i + 1].index ?? source.length)
        : Math.min(source.length, start + 8_000);
    const between = source.slice(start, end);
    const snippetMatch =
      /<[^>]*\bclass\s*=\s*["'][^"']*\bresult__snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/i.exec(
        between,
      ) ||
      /<[^>]*\bclass\s*=\s*["'][^"']*\bresult__snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(
        between,
      );
    const snippet = normalizeText(snippetMatch?.[1] || "", MAX_SNIPPET_CHARS);
    results.push({ title, url, snippet });
  }
  return dedupeResults(results);
}

/** Parse Bing search results. */
export function parseBingResults(html: string): WebSearchResultItem[] {
  const source = String(html ?? "");
  if (!source || looksLikeSearchChallenge(source)) return [];
  const liOpenRe = /<li\b([^>]*)>/gi;
  const starts: Array<{ index: number; attrs: string }> = [];
  for (const match of source.matchAll(liOpenRe)) {
    const tokens = classTokens(match[1]);
    if (!tokens.includes("b_algo")) continue;
    if (tokens.some((token) => /^b_ad/i.test(token) || token === "b_adTop")) continue;
    starts.push({ index: match.index ?? 0, attrs: match[1] });
  }
  if (!starts.length) return [];
  const results: WebSearchResultItem[] = [];
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i].index;
    const end = i + 1 < starts.length ? starts[i + 1].index : Math.min(source.length, start + 12_000);
    const block = source.slice(start, end);
    const h2 = /<h2\b[^>]*>[\s\S]*?<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(block);
    let href = "";
    let titleHtml = "";
    if (h2) {
      href = extractAttr(h2[1], "href") || "";
      titleHtml = h2[2];
    } else {
      const anyAnchor = /<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(block);
      if (anyAnchor) {
        href = extractAttr(anyAnchor[1], "href") || "";
        titleHtml = anyAnchor[2];
      }
    }
    const url = decodeSearchResultUrl(href, "https://www.bing.com/");
    if (!url) continue;
    const title = normalizeText(titleHtml, MAX_TITLE_CHARS);
    if (!title) continue;
    const caption = /<[^>]*\bclass\s*=\s*["'][^"']*\bb_caption\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(block);
    const paragraph = /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(caption?.[1] || block);
    const snippet = normalizeText(
      paragraph?.[1] || caption?.[1] || "",
      MAX_SNIPPET_CHARS,
    );
    results.push({ title, url, snippet });
  }
  return dedupeResults(results);
}

export function formatSearchSummary(response: {
  query: string;
  engine: WebSearchEngine | null;
  results: WebSearchResultItem[];
}): string {
  if (!response.results.length) {
    return `No web results found for "${response.query}".`;
  }
  const lines = [
    `Web search results for "${response.query}" (${response.engine || "browser"}):`,
  ];
  response.results.forEach((item, index) => {
    lines.push(`${index + 1}. ${item.title}`);
    lines.push(`   ${item.url}`);
    if (item.snippet) lines.push(`   ${item.snippet}`);
  });
  return lines.join("\n");
}

/** Search the web through the member's isolated headless browser context. */
export async function webSearch(
  memberId: string,
  options: { query: string; limit?: number },
): Promise<WebSearchResponse> {
  const query = String(options?.query ?? "").trim();
  if (!query) throw new Error("A search query is required.");
  if (query.length > 400) throw new Error("Search query is too long (max 400 characters).");
  const limit = clampSearchLimit(options?.limit);
  const errors: string[] = [];
  const encoded = encodeURIComponent(query);

  for (const engine of ["duckduckgo", "bing"] as const) {
    const url =
      engine === "duckduckgo"
        ? `https://html.duckduckgo.com/html/?q=${encoded}`
        : `https://www.bing.com/search?q=${encoded}&setlang=en-us`;
    const selector = engine === "duckduckgo" ? ".result__a" : "li.b_algo";
    try {
      const html = await loadPageHtml(memberId, url, {
        waitForSelector: selector,
        timeoutMs: 6_000,
      });
      const parsed =
        engine === "duckduckgo"
          ? parseDuckDuckGoResults(html)
          : parseBingResults(html);
      const results = parsed.slice(0, limit);
      if (results.length > 0) {
        const response: WebSearchResponse = {
          ok: true,
          query,
          engine,
          count: results.length,
          results,
          summary: "",
        };
        response.summary = formatSearchSummary(response);
        return response;
      }
    } catch (err) {
      errors.push(`${engine}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (errors.length === 2) {
    throw new Error(
      `Web search failed because the browser could not load results. ${errors.join("; ")}`,
    );
  }
  const empty: WebSearchResponse = {
    ok: true,
    query,
    engine: null,
    count: 0,
    results: [],
    summary: "",
  };
  empty.summary = formatSearchSummary(empty);
  return empty;
}

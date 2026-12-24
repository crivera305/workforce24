import {
  KNOWLEDGE_MAX_ARCHIVE_BYTES,
  KNOWLEDGE_MAX_FILE_BYTES,
  KNOWLEDGE_MAX_TEXT_CHARS,
  createKnowledgeDirectory,
  deleteKnowledgeDirectory,
  deleteKnowledgeDocument,
  isZipArchiveFile,
  listKnowledge,
  moveKnowledgeDocuments,
  normalizeKnowledgeDirectory,
  readKnowledgeDocument,
  readKnowledgeFileBytes,
  retrieveKnowledgeForScope,
  saveKnowledgeArchive,
  saveKnowledgeDocument,
  type KnowledgeScope,
  type KnowledgeTier,
} from "../../bot/lib/knowledge-base.js";
import { readBody, readRawBuffer, safeErrorMessage, sendJson, type RouteContext } from "../http.js";
import {
  getResourceUsageSummary,
  recordUsageReference,
  recordUsageSearch,
} from "../../bot/lib/resource-usage.js";
import { parseByteRange } from "./members.js";

function errorStatus(err: unknown): number {
  const message = err instanceof Error ? err.message : String(err);
  if (/not found|Unknown member|Unknown document/i.test(message)) return 404;
  if (/Invalid|required|Unsupported|exceeds|already exists|not empty|escapes|cannot|Cannot/i.test(message)) {
    return 400;
  }
  if (err instanceof SyntaxError) return 400;
  return 400;
}

function parseTierScope(raw: unknown): KnowledgeTier {
  return raw === "team" || raw === "member"
    ? raw
    : (() => {
        throw new Error('Invalid scope: use "team" or "member".');
      })();
}

function parseListingScope(raw: unknown): KnowledgeScope {
  if (raw === "team" || raw === "member" || raw === "all" || raw === undefined || raw === null || raw === "") {
    return (raw || "all") as KnowledgeScope;
  }
  throw new Error('Invalid scope: use "all", "team", or "member".');
}

function requireMemberId(scope: KnowledgeTier, memberId: string | null): string | null {
  if (scope === "member" && !memberId) throw new Error("member_id is required for member scope.");
  return memberId;
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringParam(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function contentDisposition(fileName: string, inline = false): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

export async function handleKnowledgeRoutes({ req, res, url, pathname }: RouteContext): Promise<boolean> {
  if (!pathname.startsWith("/api/knowledge-base")) return false;
  const method = req.method ?? "GET";

  try {
    // Listing ---------------------------------------------------------------
    if (method === "GET" && pathname === "/api/knowledge-base") {
      const scope = parseListingScope(url.searchParams.get("scope"));
      const memberId = stringParam(url.searchParams.get("member_id"));
      if (scope === "member" && !memberId) throw new Error("member_id is required for member scope.");
      const listing = listKnowledge({
        scope,
        memberId,
        directory: url.searchParams.get("directory"),
      });
      sendJson(res, 200, listing);
      return true;
    }

    // Usage analytics -------------------------------------------------------
    if (method === "GET" && pathname === "/api/knowledge-base/usage") {
      const recentRaw = Number(url.searchParams.get("recent_limit") ?? "");
      const recentLimit = Number.isFinite(recentRaw) && recentRaw > 0 ? recentRaw : 12;
      sendJson(
        res,
        200,
        getResourceUsageSummary({ resourceType: "knowledge", recentLimit }),
      );
      return true;
    }

    // Directory creation ----------------------------------------------------
    if (method === "POST" && pathname === "/api/knowledge-base/directories") {
      const body = asObject(await readBody(req));
      const scope = parseTierScope(body.scope);
      const memberId = requireMemberId(scope, stringParam(body.member_id));
      const directory = stringParam(body.directory);
      const name = stringParam(body.name);
      if (!name) throw new Error("Directory name is required.");
      const created = createKnowledgeDirectory({
        scope,
        memberId,
        directory,
        name,
      });
      sendJson(res, 201, { directory: created });
      return true;
    }

    // Directory deletion ----------------------------------------------------
    if (method === "DELETE" && pathname === "/api/knowledge-base/directories") {
      const scope = parseTierScope(url.searchParams.get("scope"));
      const memberId = requireMemberId(scope, stringParam(url.searchParams.get("member_id")));
      const path = stringParam(url.searchParams.get("path"));
      if (!path) throw new Error("Directory path is required.");
      const recursive = url.searchParams.get("recursive") === "1" || url.searchParams.get("recursive") === "true";
      const result = deleteKnowledgeDirectory({ scope, memberId, path, recursive });
      sendJson(res, 200, result);
      return true;
    }

    // Multi-file upload (raw body per file, or a ZIP archive to unpack) -----
    if (method === "POST" && pathname === "/api/knowledge-base/upload") {
      const scope = parseTierScope(url.searchParams.get("scope"));
      const memberId = requireMemberId(scope, stringParam(url.searchParams.get("member_id")));
      const directory = normalizeKnowledgeDirectory(url.searchParams.get("directory"));
      const fileName =
        url.searchParams.get("filename") || String(req.headers["x-filename"] || "");
      if (!fileName) throw new Error("filename query parameter is required.");
      const isArchive = isZipArchiveFile(fileName);
      const maxBytes = isArchive ? KNOWLEDGE_MAX_ARCHIVE_BYTES : KNOWLEDGE_MAX_FILE_BYTES;
      const buffer = await readRawBuffer(req, maxBytes + 1);
      if (buffer.length > maxBytes) {
        throw new Error(
          `${isArchive ? "Archive" : "File"} exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`,
        );
      }
      if (isArchive) {
        const archive = saveKnowledgeArchive({
          scope,
          memberId,
          directory,
          fileName,
          content: buffer,
        });
        sendJson(res, 201, { archive });
        return true;
      }
      const document = saveKnowledgeDocument({
        scope,
        memberId,
        directory,
        fileName,
        content: buffer,
      });
      sendJson(res, 201, { document });
      return true;
    }

    // Move documents between tiers (team <-> member) -------------------------
    if (method === "POST" && pathname === "/api/knowledge-base/move") {
      const body = asObject(await readBody(req));
      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (!rawItems.length) throw new Error("items must contain at least one document.");
      const items = rawItems.map((entry) => {
        const item = asObject(entry);
        const scope = parseTierScope(item.scope);
        const memberId = requireMemberId(scope, stringParam(item.member_id));
        const path = stringParam(item.path);
        if (!path) throw new Error("path is required for each item.");
        return { scope, memberId, path };
      });
      const targetBody = asObject(body.target);
      const targetScope = parseTierScope(targetBody.scope);
      const targetMemberId = requireMemberId(targetScope, stringParam(targetBody.member_id));
      const result = moveKnowledgeDocuments({
        items,
        target: { scope: targetScope, memberId: targetMemberId },
      });
      sendJson(res, 200, result);
      return true;
    }

    // Preview (extracted text) ----------------------------------------------
    if (method === "GET" && pathname === "/api/knowledge-base/file") {
      const scope = parseTierScope(url.searchParams.get("scope"));
      const memberId = requireMemberId(scope, stringParam(url.searchParams.get("member_id")));
      const path = stringParam(url.searchParams.get("path"));
      if (!path) throw new Error("path is required.");
      const maxRaw = Number(url.searchParams.get("max_chars") ?? "");
      const maxChars = Number.isFinite(maxRaw) && maxRaw > 0 ? Math.min(maxRaw, 100_000) : 50_000;
      const result = readKnowledgeDocument({ scope, memberId, path, maxChars });
      recordUsageReference({
        resourceType: "knowledge",
        source: "operator",
        target: {
          scope: result.document.scope,
          memberId: result.document.member_id,
          path: result.document.path,
          name: result.document.name,
        },
      });
      sendJson(res, 200, { ...result, max_chars: Math.min(maxChars, KNOWLEDGE_MAX_TEXT_CHARS) });
      return true;
    }

    // Raw download ----------------------------------------------------------
    if (method === "GET" && pathname === "/api/knowledge-base/download") {
      const scope = parseTierScope(url.searchParams.get("scope"));
      const memberId = requireMemberId(scope, stringParam(url.searchParams.get("member_id")));
      const path = stringParam(url.searchParams.get("path"));
      if (!path) throw new Error("path is required.");
      const file = readKnowledgeFileBytes({ scope, memberId, path });
      const size = file.size;
      const inline = url.searchParams.get("inline") === "1" || url.searchParams.get("inline") === "true";
      if (inline) {
        // Inline view (used by the preview modal's PDF iframe): allow framing
        // from the same origin and support range requests for the PDF viewer.
        res.setHeader("x-frame-options", "SAMEORIGIN");
        res.setHeader("content-security-policy", "frame-ancestors 'self'");
        const rangeHeader = typeof req.headers.range === "string" ? req.headers.range : undefined;
        const range = parseByteRange(rangeHeader, size);
        if (range === "invalid") {
          res.writeHead(416, {
            "content-range": `bytes */${size}`,
            "accept-ranges": "bytes",
          });
          res.end();
          return true;
        }
        if (range) {
          res.writeHead(206, {
            "content-type": file.contentType,
            "content-disposition": contentDisposition(file.fileName, true),
            "content-length": String(range.end - range.start + 1),
            "content-range": `bytes ${range.start}-${range.end}/${size}`,
            "accept-ranges": "bytes",
            "cache-control": "no-store",
          });
          res.end(file.buffer.subarray(range.start, range.end + 1));
          return true;
        }
        res.writeHead(200, {
          "content-type": file.contentType,
          "content-disposition": contentDisposition(file.fileName, true),
          "content-length": String(size),
          "accept-ranges": "bytes",
          "cache-control": "no-store",
        });
        res.end(file.buffer);
        return true;
      }
      res.writeHead(200, {
        "content-type": file.contentType,
        "content-length": String(size),
        "content-disposition": contentDisposition(file.fileName),
        "cache-control": "no-store",
      });
      res.end(file.buffer);
      return true;
    }

    // Delete document -------------------------------------------------------
    if (method === "DELETE" && pathname === "/api/knowledge-base/file") {
      const scope = parseTierScope(url.searchParams.get("scope"));
      const memberId = requireMemberId(scope, stringParam(url.searchParams.get("member_id")));
      const path = stringParam(url.searchParams.get("path"));
      if (!path) throw new Error("path is required.");
      const result = deleteKnowledgeDocument({ scope, memberId, path });
      sendJson(res, 200, result);
      return true;
    }

    // Retrieval test --------------------------------------------------------
    if (method === "POST" && pathname === "/api/knowledge-base/retrieve") {
      const body = asObject(await readBody(req));
      const query = stringParam(body.query);
      if (!query) throw new Error("query is required.");
      const scope = parseListingScope(body.scope);
      const memberId = stringParam(body.member_id);
      if (scope === "member" && !memberId) throw new Error("member_id is required for member scope.");
      const limitRaw = typeof body.limit === "number" ? body.limit : Number(body.limit);
      const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 8;
      const result = retrieveKnowledgeForScope({ query, scope, memberId, limit });
      recordUsageSearch({
        resourceType: "knowledge",
        source: "operator",
        query,
        searchScope: scope,
        hits: result.hits.map((hit) => ({
          scope: hit.scope,
          memberId: hit.member_id,
          path: hit.path,
          name: hit.name,
          score: hit.score,
        })),
      });
      sendJson(res, 200, result);
      return true;
    }

    sendJson(res, 404, { error: "not_found" });
    return true;
  } catch (err) {
    const message = safeErrorMessage(err);
    const status = errorStatus(err);
    sendJson(res, status, { error: message });
    return true;
  }
}

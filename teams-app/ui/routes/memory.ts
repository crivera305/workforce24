import {
  deleteMemory,
  getMemory,
  listMemories,
  moveMemories,
  retrieveMemoriesForScope,
  saveMemory,
  type MemoryScope,
  type MemoryTier,
} from "../../bot/lib/memory.js";
import { readBody, safeErrorMessage, sendJson, type RouteContext } from "../http.js";
import {
  getResourceUsageSummary,
  recordUsageReference,
  recordUsageSearch,
} from "../../bot/lib/resource-usage.js";

function errorStatus(err: unknown): number {
  const message = err instanceof Error ? err.message : String(err);
  if (/not found|Unknown member|Invalid member id/i.test(message)) return 404;
  if (/Invalid|required|exceeds|already exists|Select at least|Too many/i.test(message)) return 400;
  if (err instanceof SyntaxError) return 400;
  return 400;
}

function parseTierScope(raw: unknown): MemoryTier {
  if (raw === "team" || raw === "member") return raw;
  throw new Error('Invalid scope: use "team" or "member".');
}

function parseListingScope(raw: unknown): MemoryScope {
  if (raw === "team" || raw === "member" || raw === "all" || raw === undefined || raw === null || raw === "") {
    return (raw || "all") as MemoryScope;
  }
  throw new Error('Invalid scope: use "all", "team", or "member".');
}

function requireMemberId(scope: MemoryTier, memberId: string | null): string | null {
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

export async function handleMemoryRoutes({ req, res, url, pathname }: RouteContext): Promise<boolean> {
  if (!pathname.startsWith("/api/memory")) return false;
  const method = req.method ?? "GET";

  try {
    // Listing ---------------------------------------------------------------
    if (method === "GET" && pathname === "/api/memory") {
      const scope = parseListingScope(url.searchParams.get("scope"));
      const memberId = stringParam(url.searchParams.get("member_id"));
      if (scope === "member" && !memberId) throw new Error("member_id is required for member scope.");
      const listing = listMemories({
        scope,
        memberId,
        query: url.searchParams.get("q"),
      });
      sendJson(res, 200, listing);
      return true;
    }

    // Usage analytics -------------------------------------------------------
    if (method === "GET" && pathname === "/api/memory/usage") {
      const recentRaw = Number(url.searchParams.get("recent_limit") ?? "");
      const recentLimit = Number.isFinite(recentRaw) && recentRaw > 0 ? recentRaw : 12;
      sendJson(
        res,
        200,
        getResourceUsageSummary({ resourceType: "memory", recentLimit }),
      );
      return true;
    }

    // Save (create or update) -----------------------------------------------
    if (method === "POST" && pathname === "/api/memory") {
      const body = asObject(await readBody(req));
      const scope = parseTierScope(body.scope);
      const memberId = requireMemberId(scope, stringParam(body.member_id));
      const content = typeof body.content === "string" ? body.content : "";
      const saved = saveMemory({
        scope,
        memberId,
        id: stringParam(body.id),
        title: stringParam(body.title),
        content,
        tags:
          Array.isArray(body.tags) || typeof body.tags === "string"
            ? (body.tags as string[] | string)
            : null,
        authorMemberId: stringParam(body.author_member_id),
        authorName: stringParam(body.author_name),
      });
      sendJson(res, 201, { memory: saved });
      return true;
    }

    // Read one entry --------------------------------------------------------
    if (method === "GET" && pathname === "/api/memory/entry") {
      const scope = parseTierScope(url.searchParams.get("scope"));
      const memberId = requireMemberId(scope, stringParam(url.searchParams.get("member_id")));
      const id = stringParam(url.searchParams.get("id"));
      if (!id) throw new Error("id is required.");
      const memory = getMemory({ scope, memberId, id });
      recordUsageReference({
        resourceType: "memory",
        source: "operator",
        target: {
          scope: memory.scope,
          memberId: memory.member_id,
          id: memory.id,
          name: memory.title,
        },
      });
      sendJson(res, 200, { memory });
      return true;
    }

    // Delete ----------------------------------------------------------------
    if (method === "DELETE" && pathname === "/api/memory/entry") {
      const scope = parseTierScope(url.searchParams.get("scope"));
      const memberId = requireMemberId(scope, stringParam(url.searchParams.get("member_id")));
      const id = stringParam(url.searchParams.get("id"));
      if (!id) throw new Error("id is required.");
      const result = deleteMemory({ scope, memberId, id });
      sendJson(res, 200, result);
      return true;
    }

    // Move memories between tiers (member -> team, team -> member) -----------
    if (method === "POST" && pathname === "/api/memory/move") {
      const body = asObject(await readBody(req));
      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (!rawItems.length) throw new Error("items must contain at least one memory.");
      const items = rawItems.map((entry) => {
        const item = asObject(entry);
        const scope = parseTierScope(item.scope);
        const memberId = requireMemberId(scope, stringParam(item.member_id));
        const id = stringParam(item.id);
        if (!id) throw new Error("id is required for each item.");
        return { scope, memberId, id };
      });
      const targetBody = asObject(body.target);
      const targetScope = parseTierScope(targetBody.scope);
      const targetMemberId = requireMemberId(targetScope, stringParam(targetBody.member_id));
      const result = moveMemories({
        items,
        target: { scope: targetScope, memberId: targetMemberId },
      });
      sendJson(res, 200, result);
      return true;
    }

    // Retrieval test --------------------------------------------------------
    if (method === "POST" && pathname === "/api/memory/retrieve") {
      const body = asObject(await readBody(req));
      const query = stringParam(body.query);
      if (!query) throw new Error("query is required.");
      const scope = parseListingScope(body.scope);
      const memberId = stringParam(body.member_id);
      if (scope === "member" && !memberId) throw new Error("member_id is required for member scope.");
      const limitRaw = typeof body.limit === "number" ? body.limit : Number(body.limit);
      const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 8;
      const result = retrieveMemoriesForScope({ query, scope, memberId, limit });
      recordUsageSearch({
        resourceType: "memory",
        source: "operator",
        query,
        searchScope: scope,
        hits: result.hits.map((hit) => ({
          scope: hit.scope,
          memberId: hit.member_id,
          id: hit.id,
          name: hit.title,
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

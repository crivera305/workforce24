/**
 * Usage analytics for Knowledge Base documents and Memories.
 *
 * We record two kinds of activity so teams can tell which documents and
 * memories are actually useful:
 * - `search`: a retrieval/search query plus the ranked results it returned
 *   (each result is an "impression" for that document or memory).
 * - `reference`: an explicit read/reference of one specific document or memory
 *   (for example an agent calling `knowledge_base_read` / `memory_read`).
 *
 * Events are stored in the team's runtime SQLite database. Each event carries a
 * `source`:
 * - `agent`: a member's agent using Knowledge Base / Memory tools.
 * - `operator`: portal activity (retrieval test, document/memory preview).
 *
 * Agent activity drives usefulness scores; operator activity is tracked and
 * reported separately so portal browsing does not skew what members find
 * useful.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { encryptField, readField } from "./data-crypto.js";
import { currentTeamId, teamPaths } from "./paths.js";
import { getDbEntry } from "./runtime-db/store.js";

export type UsageResourceType = "knowledge" | "memory";
export type UsageSource = "agent" | "operator";
export type UsageScope = "team" | "member";

export type UsageTarget = {
  scope: UsageScope;
  memberId?: string | null;
  path?: string | null;
  id?: string | null;
  name?: string | null;
  score?: number;
};

export type UsageItemSummary = {
  key: string;
  scope: UsageScope;
  member_id: string | null;
  member_name: string | null;
  path: string | null;
  id: string | null;
  name: string;
  /** Number of member-agent search results that included this item. */
  impressions: number;
  /** Number of operator retrieval-test results that included this item. */
  operator_impressions: number;
  /** Number of explicit member-agent references (reads). */
  references: number;
  /** Number of explicit operator previews/references. */
  operator_references: number;
  unique_members: number;
  unique_member_ids: string[];
  last_searched_at: string | null;
  last_referenced_at: string | null;
  /** Agent usefulness score: references weigh 5x search impressions. */
  usefulness: number;
};

export type RecentUsageSearch = {
  id: number;
  at: string;
  source: UsageSource;
  actor_member_id: string | null;
  actor_name: string | null;
  query: string;
  scope: string;
  result_count: number;
  top_hits: Array<{
    scope: UsageScope;
    member_id: string | null;
    path: string | null;
    id: string | null;
    name: string;
    score: number;
  }>;
};

export type RecentUsageReference = {
  at: string;
  source: UsageSource;
  actor_member_id: string | null;
  actor_name: string | null;
  scope: UsageScope;
  member_id: string | null;
  path: string | null;
  id: string | null;
  name: string;
};

export type ResourceUsageSummary = {
  resource_type: UsageResourceType;
  totals: {
    agent_searches: number;
    operator_searches: number;
    agent_references: number;
    operator_references: number;
    zero_result_searches: number;
    unique_members: number;
    last_search_at: string | null;
    last_reference_at: string | null;
  };
  items: UsageItemSummary[];
  recent_searches: RecentUsageSearch[];
  recent_references: RecentUsageReference[];
};

type NormalizedTarget = {
  scope: UsageScope;
  memberId: string | null;
  path: string | null;
  id: string | null;
  name: string | null;
  score: number;
};

type ItemAccumulator = UsageItemSummary & {
  _members: Set<string>;
  _nameAt: string;
};

function isResourceType(value: unknown): value is UsageResourceType {
  return value === "knowledge" || value === "memory";
}

function normalizeSource(value: unknown): UsageSource {
  return value === "operator" ? "operator" : "agent";
}

function cleanText(value: unknown, max: number): string {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function cleanKey(value: unknown, max: number): string | null {
  const text = String(value ?? "").trim();
  return text ? text.slice(0, max) : null;
}

function normalizeActor(value: unknown): string | null {
  return cleanKey(value, 120);
}

function normalizeTarget(input: UsageTarget): NormalizedTarget | null {
  if (!input || typeof input !== "object") return null;
  const scope: UsageScope | null =
    input.scope === "member" ? "member" : input.scope === "team" ? "team" : null;
  if (!scope) return null;
  const memberId = scope === "member" ? normalizeActor(input.memberId) : null;
  if (scope === "member" && !memberId) return null;
  const path = cleanKey(input.path, 500);
  const id = cleanKey(input.id, 140);
  if (!path && !id) return null;
  const scoreRaw = Number(input.score);
  return {
    scope,
    memberId,
    path,
    id,
    name: cleanText(input.name, 300) || null,
    score: Number.isFinite(scoreRaw) ? scoreRaw : 0,
  };
}

function itemKey(
  resourceType: UsageResourceType,
  target: { scope: string; memberId?: string | null; path?: string | null; id?: string | null },
): string {
  const location = resourceType === "knowledge" ? target.path || target.id || "" : target.id || target.path || "";
  return `${target.scope}:${target.scope === "member" ? target.memberId || "" : ""}:${location}`;
}

function memberDisplayName(memberId: string | null, teamId: string): string | null {
  if (!memberId) return null;
  try {
    const yaml = readFileSync(join(teamPaths(teamId).membersRoot, memberId, "member.yaml"), "utf8");
    const match = /^name:\s*(.+)$/m.exec(yaml);
    if (match) return match[1].trim().replace(/^["']|["']$/g, "");
  } catch {
    // Fall back to the id when the member config is missing.
  }
  return memberId;
}

function emptySummary(resourceType: UsageResourceType): ResourceUsageSummary {
  return {
    resource_type: resourceType,
    totals: {
      agent_searches: 0,
      operator_searches: 0,
      agent_references: 0,
      operator_references: 0,
      zero_result_searches: 0,
      unique_members: 0,
      last_search_at: null,
      last_reference_at: null,
    },
    items: [],
    recent_searches: [],
    recent_references: [],
  };
}

/** Record one knowledge/memory search together with its ranked result hits. Best-effort. */
export function recordUsageSearch(input: {
  teamId?: string;
  resourceType: UsageResourceType;
  source?: UsageSource;
  actorMemberId?: string | null;
  query?: string | null;
  searchScope?: string | null;
  hits: UsageTarget[];
}): number | null {
  if (!isResourceType(input?.resourceType)) return null;
  try {
    const teamId = input.teamId ?? currentTeamId();
    const db = getDbEntry(teamId).db;
    const source = normalizeSource(input.source);
    // Operator activity is never attributed to a member so it cannot inflate
    // per-member usefulness analytics.
    const actor = source === "agent" ? normalizeActor(input.actorMemberId) : null;
    const hits = (Array.isArray(input.hits) ? input.hits : [])
      .map((hit) => normalizeTarget(hit))
      .filter((hit): hit is NormalizedTarget => hit !== null)
      .slice(0, 50);
    const at = new Date().toISOString();
    const query = cleanText(input.query, 500);
    const searchScope = cleanKey(input.searchScope, 20) || "all";

    let searchId = 0;
    db.exec("BEGIN");
    try {
      const inserted = db
        .prepare(
          `INSERT INTO usage_searches
             (at, resource_type, source, actor_member_id, query, search_scope, result_count)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(at, input.resourceType, source, actor, encryptField(query), searchScope, hits.length);
      searchId = Number(inserted.lastInsertRowid);
      const insertHit = db.prepare(
        `INSERT INTO usage_search_hits
           (search_id, rank, resource_type, target_scope, target_member_id, target_path, target_id, target_name, score)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      hits.forEach((hit, index) => {
        insertHit.run(
          searchId,
          index,
          input.resourceType,
          hit.scope,
          hit.memberId,
          hit.path,
          hit.id,
          hit.name ? encryptField(hit.name) : null,
          hit.score,
        );
      });
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    return searchId;
  } catch {
    // Usage analytics is best-effort and must never break a search.
    return null;
  }
}

/** Record one explicit reference/read of a specific document or memory. Best-effort. */
export function recordUsageReference(input: {
  teamId?: string;
  resourceType: UsageResourceType;
  source?: UsageSource;
  actorMemberId?: string | null;
  target: UsageTarget;
}): number | null {
  if (!isResourceType(input?.resourceType)) return null;
  const target = normalizeTarget(input.target);
  if (!target) return null;
  try {
    const teamId = input.teamId ?? currentTeamId();
    const db = getDbEntry(teamId).db;
    const source = normalizeSource(input.source);
    const actor = source === "agent" ? normalizeActor(input.actorMemberId) : null;
    const at = new Date().toISOString();
    const inserted = db
      .prepare(
        `INSERT INTO usage_references
           (at, resource_type, source, actor_member_id, target_scope, target_member_id, target_path, target_id, target_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        at,
        input.resourceType,
        source,
        actor,
        target.scope,
        target.memberId,
        target.path,
        target.id,
        target.name ? encryptField(target.name) : null,
      );
    return Number(inserted.lastInsertRowid);
  } catch {
    return null;
  }
}

/**
 * Keep usage history attached to a document/memory after it moves between
 * tiers (team <-> member) or between members.
 */
export function migrateUsageTarget(input: {
  teamId?: string;
  resourceType: UsageResourceType;
  from: { scope: UsageScope; memberId?: string | null; path?: string | null; id?: string | null };
  to: { scope: UsageScope; memberId?: string | null; path?: string | null; id?: string | null };
}): void {
  if (!isResourceType(input?.resourceType)) return;
  const from = normalizeTarget({ ...input.from, name: null });
  const to = normalizeTarget({ ...input.to, name: null });
  if (!from || !to) return;
  try {
    const teamId = input.teamId ?? currentTeamId();
    const db = getDbEntry(teamId).db;
    const matches =
      "resource_type = ? AND target_scope = ? AND COALESCE(target_member_id, '') = ? AND COALESCE(target_path, '') = ? AND COALESCE(target_id, '') = ?";
    const args = [
      input.resourceType,
      from.scope,
      from.memberId ?? "",
      from.path ?? "",
      from.id ?? "",
    ];
    for (const table of ["usage_references", "usage_search_hits"]) {
      db.prepare(
        `UPDATE ${table}
            SET target_scope = ?, target_member_id = ?, target_path = ?, target_id = ?
          WHERE ${matches}`,
      ).run(to.scope, to.memberId, to.path, to.id, ...args);
    }
  } catch {
    // Moving the resource must still succeed even if analytics cannot update.
  }
}

/** Aggregate recorded usage for a team into totals, per-item stats, and recent activity. */
export function getResourceUsageSummary(options: {
  teamId?: string;
  resourceType: UsageResourceType;
  recentLimit?: number;
}): ResourceUsageSummary {
  const resourceType = isResourceType(options?.resourceType) ? options.resourceType : "knowledge";
  try {
    const teamId = options.teamId ?? currentTeamId();
    const db = getDbEntry(teamId).db;
    const recentLimitRaw = Number(options.recentLimit);
    const recentLimit =
      Number.isFinite(recentLimitRaw) && recentLimitRaw > 0
        ? Math.min(Math.floor(recentLimitRaw), 50)
        : 12;

    type SearchRow = {
      id: number;
      at: string;
      source: string;
      actor_member_id: string | null;
      query: string;
      search_scope: string;
      result_count: number;
    };
    type HitRow = {
      search_id: number;
      rank: number;
      target_scope: string;
      target_member_id: string | null;
      target_path: string | null;
      target_id: string | null;
      target_name: string | null;
      score: number;
      search_at: string;
      search_source: string;
      search_actor_id: string | null;
    };
    type ReferenceRow = {
      id: number;
      at: string;
      source: string;
      actor_member_id: string | null;
      target_scope: string;
      target_member_id: string | null;
      target_path: string | null;
      target_id: string | null;
      target_name: string | null;
    };

    const searches = db
      .prepare(
        `SELECT id, at, source, actor_member_id, query, search_scope, result_count
           FROM usage_searches
          WHERE resource_type = ?
          ORDER BY at DESC, id DESC`,
      )
      .all(resourceType) as unknown as SearchRow[];
    const hits = db
      .prepare(
        `SELECT h.search_id, h.rank, h.target_scope, h.target_member_id, h.target_path,
                h.target_id, h.target_name, h.score,
                s.at AS search_at, s.source AS search_source, s.actor_member_id AS search_actor_id
           FROM usage_search_hits h
           JOIN usage_searches s ON s.id = h.search_id
          WHERE h.resource_type = ?
          ORDER BY h.search_id DESC, h.rank ASC`,
      )
      .all(resourceType) as unknown as HitRow[];
    const references = db
      .prepare(
        `SELECT id, at, source, actor_member_id, target_scope, target_member_id,
                target_path, target_id, target_name
           FROM usage_references
          WHERE resource_type = ?
          ORDER BY at DESC, id DESC`,
      )
      .all(resourceType) as unknown as ReferenceRow[];

    const actorNames = new Map<string, string | null>();
    const actorName = (memberId: string | null): string | null => {
      if (!memberId) return null;
      if (!actorNames.has(memberId)) actorNames.set(memberId, memberDisplayName(memberId, teamId));
      return actorNames.get(memberId) ?? memberId;
    };

    const items = new Map<string, ItemAccumulator>();
    const ensureItem = (
      scopeRaw: string,
      memberId: string | null,
      path: string | null,
      id: string | null,
      name: string | null,
      at: string,
    ): ItemAccumulator => {
      const scope: UsageScope = scopeRaw === "member" ? "member" : "team";
      const normalizedMember = scope === "member" ? memberId : null;
      const key = itemKey(resourceType, {
        scope,
        memberId: normalizedMember,
        path,
        id,
      });
      let item = items.get(key);
      if (!item) {
        item = {
          key,
          scope,
          member_id: normalizedMember,
          member_name:
            scope === "member" ? memberDisplayName(normalizedMember, teamId) : null,
          path,
          id,
          name: "",
          impressions: 0,
          operator_impressions: 0,
          references: 0,
          operator_references: 0,
          unique_members: 0,
          unique_member_ids: [],
          last_searched_at: null,
          last_referenced_at: null,
          usefulness: 0,
          _members: new Set<string>(),
          _nameAt: "",
        };
        items.set(key, item);
      }
      if (name && at >= item._nameAt) {
        item.name = name;
        item._nameAt = at;
      }
      return item;
    };

    const activeMembers = new Set<string>();
    let agentSearches = 0;
    let operatorSearches = 0;
    let zeroResultSearches = 0;
    let lastSearchAt: string | null = null;
    const hitsBySearchId = new Map<number, RecentUsageSearch["top_hits"]>();
    for (const hit of hits) {
      const scope: UsageScope = hit.target_scope === "member" ? "member" : "team";
      const source = normalizeSource(hit.search_source);
      const hitName = hit.target_name ? readField(hit.target_name) : null;
      const item = ensureItem(
        scope,
        hit.target_member_id,
        hit.target_path,
        hit.target_id,
        hitName,
        hit.search_at,
      );
      if (source === "agent") {
        item.impressions += 1;
        if (hit.search_actor_id) item._members.add(hit.search_actor_id);
      } else {
        item.operator_impressions += 1;
      }
      if (!item.last_searched_at || hit.search_at > item.last_searched_at) {
        item.last_searched_at = hit.search_at;
      }
      const list = hitsBySearchId.get(hit.search_id) ?? [];
      list.push({
        scope,
        member_id: scope === "member" ? hit.target_member_id : null,
        path: hit.target_path,
        id: hit.target_id,
        name: hitName || hit.target_path || hit.target_id || "Untitled",
        score: Number(hit.score) || 0,
      });
      hitsBySearchId.set(hit.search_id, list);
    }

    for (const search of searches) {
      const source = normalizeSource(search.source);
      if (source === "agent") {
        agentSearches += 1;
        if (Number(search.result_count) === 0) zeroResultSearches += 1;
        if (search.actor_member_id) activeMembers.add(search.actor_member_id);
      } else {
        operatorSearches += 1;
      }
      if (!lastSearchAt || search.at > lastSearchAt) lastSearchAt = search.at;
    }

    let agentReferences = 0;
    let operatorReferences = 0;
    let lastReferenceAt: string | null = null;
    for (const ref of references) {
      const scope: UsageScope = ref.target_scope === "member" ? "member" : "team";
      const source = normalizeSource(ref.source);
      const refName = ref.target_name ? readField(ref.target_name) : null;
      const item = ensureItem(
        scope,
        ref.target_member_id,
        ref.target_path,
        ref.target_id,
        refName,
        ref.at,
      );
      if (source === "agent") {
        item.references += 1;
        agentReferences += 1;
        if (ref.actor_member_id) {
          item._members.add(ref.actor_member_id);
          activeMembers.add(ref.actor_member_id);
        }
      } else {
        item.operator_references += 1;
        operatorReferences += 1;
      }
      if (!item.last_referenced_at || ref.at > item.last_referenced_at) {
        item.last_referenced_at = ref.at;
      }
      if (!lastReferenceAt || ref.at > lastReferenceAt) lastReferenceAt = ref.at;
    }

    const itemSummaries: UsageItemSummary[] = [...items.values()]
      .map((item) => {
        const { _members, _nameAt, ...rest } = item;
        const memberIds = [..._members].filter(Boolean).sort();
        rest.unique_member_ids = memberIds;
        rest.unique_members = memberIds.length;
        rest.name = rest.name || rest.path || rest.id || "Untitled";
        rest.usefulness = rest.references * 5 + rest.impressions;
        return rest;
      })
      .sort(
        (a, b) =>
          b.usefulness - a.usefulness ||
          b.references - a.references ||
          b.impressions - a.impressions ||
          a.name.localeCompare(b.name),
      );

    const recentSearches: RecentUsageSearch[] = searches.slice(0, recentLimit).map((search) => {
      const source = normalizeSource(search.source);
      const actor = source === "agent" ? search.actor_member_id ?? null : null;
      return {
        id: Number(search.id),
        at: search.at,
        source,
        actor_member_id: actor,
        actor_name: actorName(actor),
        query: readField(search.query) || "",
        scope: search.search_scope || "all",
        result_count: Number(search.result_count) || 0,
        top_hits: (hitsBySearchId.get(Number(search.id)) ?? []).slice(0, 5),
      };
    });

    const recentReferences: RecentUsageReference[] = references.slice(0, recentLimit).map((ref) => {
      const source = normalizeSource(ref.source);
      const actor = source === "agent" ? ref.actor_member_id ?? null : null;
      const scope: UsageScope = ref.target_scope === "member" ? "member" : "team";
      return {
        at: ref.at,
        source,
        actor_member_id: actor,
        actor_name: actorName(actor),
        scope,
        member_id: scope === "member" ? ref.target_member_id : null,
        path: ref.target_path,
        id: ref.target_id,
        name: readField(ref.target_name) || ref.target_path || ref.target_id || "Untitled",
      };
    });

    return {
      resource_type: resourceType,
      totals: {
        agent_searches: agentSearches,
        operator_searches: operatorSearches,
        agent_references: agentReferences,
        operator_references: operatorReferences,
        zero_result_searches: zeroResultSearches,
        unique_members: activeMembers.size,
        last_search_at: lastSearchAt,
        last_reference_at: lastReferenceAt,
      },
      items: itemSummaries,
      recent_searches: recentSearches,
      recent_references: recentReferences,
    };
  } catch {
    return emptySummary(resourceType);
  }
}

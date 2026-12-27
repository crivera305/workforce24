/**
 * Shared helpers for two-tier stores (Team tier + per-member tier).
 *
 * Both Knowledge Base and Memory keep documents under the runtime state root,
 * validate tier references the same way, and rank search hits with the same
 * tokenization, scoring, and snippet logic. This module owns that behavior so
 * each store only supplies its directory resolvers and field semantics.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { assertMemberId, currentTeamId, teamPaths } from "./paths.js";

export type TierScope = "team" | "member";
export type TierScopeWithAll = TierScope | "all";

export type TierRef = { scope: TierScope; memberId: string | null; teamId: string };

export type TierDirs = {
  team: (teamId: string) => string;
  member: (memberId: string, teamId: string) => string;
};

export type RetrievalOptions = {
  limit?: number;
  maxSnippetChars?: number;
};

export type ScoredField = {
  text: string;
  weight: number;
  cap?: number;
  phraseWeight?: number;
};

/* -------------------------------------------------------------------------- */
/* Member + tier helpers                                                      */
/* -------------------------------------------------------------------------- */

export function memberExistsInTeam(memberId: string, teamId: string): boolean {
  try {
    assertMemberId(memberId);
  } catch {
    return false;
  }
  return existsSync(join(teamPaths(teamId).membersRoot, memberId, "member.yaml"));
}

export function memberDisplayName(memberId: string, teamId: string): string {
  try {
    const yaml = readFileSync(join(teamPaths(teamId).membersRoot, memberId, "member.yaml"), "utf8");
    const match = /^name:\s*(.+)$/m.exec(yaml);
    if (match) return match[1].trim().replace(/^["']|["']$/g, "");
  } catch {
    // fall through to id
  }
  return memberId;
}

export function makeTierRef(
  scope: TierScope,
  memberId: string | null | undefined,
  teamId: string = currentTeamId(),
): TierRef {
  if (scope === "member") {
    const member = assertMemberId(memberId ?? "");
    if (!memberExistsInTeam(member, teamId)) {
      throw new Error(`Unknown member "${member}".`);
    }
    return { scope: "member", memberId: member, teamId };
  }
  return { scope: "team", memberId: null, teamId };
}

export function tierRoot(ref: TierRef, dirs: TierDirs): string {
  return ref.scope === "team" ? dirs.team(ref.teamId) : dirs.member(ref.memberId as string, ref.teamId);
}

/** Tiers a specific member can search: team tier plus their own tier. */
export function memberAccessibleTiers(memberId: string, teamId: string): TierRef[] {
  assertMemberId(memberId);
  const tiers: TierRef[] = [{ scope: "team", memberId: null, teamId }];
  if (memberExistsInTeam(memberId, teamId)) {
    tiers.push({ scope: "member", memberId, teamId });
  }
  return tiers;
}

/** Tiers accessible from a member-facing tool for the requested scope. */
export function memberTiersForScope(
  scope: TierScopeWithAll,
  memberId: string,
  teamId: string,
): TierRef[] {
  const tiers: TierRef[] = [];
  if (scope === "team" || scope === "all") tiers.push({ scope: "team", memberId: null, teamId });
  if ((scope === "member" || scope === "all") && memberExistsInTeam(memberId, teamId)) {
    tiers.push({ scope: "member", memberId, teamId });
  }
  return tiers;
}

/** Operator-portal search tiers for "team", "member", or "all" scope. */
export function resolveSearchTiers(options: {
  scope?: string | null;
  memberId?: string | null;
  teamId: string;
}): TierRef[] {
  const { teamId } = options;
  const scope: TierScopeWithAll =
    options.scope === "team" || options.scope === "member" || options.scope === "all"
      ? options.scope
      : "all";
  const tiers: TierRef[] = [];
  if (scope === "team") {
    tiers.push({ scope: "team", memberId: null, teamId });
  } else if (scope === "member") {
    tiers.push({ scope: "member", memberId: assertMemberId(options.memberId ?? ""), teamId });
  } else {
    tiers.push({ scope: "team", memberId: null, teamId });
    if (options.memberId) {
      assertMemberId(options.memberId);
      if (memberExistsInTeam(options.memberId, teamId)) {
        tiers.push({ scope: "member", memberId: options.memberId, teamId });
      }
    }
  }
  return tiers;
}

/** Ordered tiers for a member tool read/delete lookup. */
export function memberLookupTiers(options: {
  scope?: string | null;
  memberId: string;
  teamId: string;
  fallbackOrder?: "team-first" | "member-first";
}): TierRef[] {
  const scope = options.scope ?? "";
  const teamRef: TierRef = { scope: "team", memberId: null, teamId: options.teamId };
  const memberRef: TierRef = { scope: "member", memberId: options.memberId, teamId: options.teamId };
  const hasMember = memberExistsInTeam(options.memberId, options.teamId);
  if (scope === "team") return [teamRef];
  if (scope === "member") {
    if (!hasMember) throw new Error(`Unknown member "${options.memberId}".`);
    return [memberRef];
  }
  if (!hasMember) return [teamRef];
  return options.fallbackOrder === "member-first" ? [memberRef, teamRef] : [teamRef, memberRef];
}

/* -------------------------------------------------------------------------- */
/* Path containment                                                           */
/* -------------------------------------------------------------------------- */

export function resolvePathInRoot(root: string, relPath: string, escapeMessage: string): string {
  const rootResolved = resolve(root);
  const full = resolve(rootResolved, relPath);
  if (full !== rootResolved && !full.startsWith(rootResolved + sep)) {
    throw new Error(escapeMessage);
  }
  return full;
}

export function isInsideRoot(root: string, full: string): boolean {
  const rootResolved = resolve(root);
  const target = resolve(full);
  return target === rootResolved || target.startsWith(rootResolved + sep);
}

/* -------------------------------------------------------------------------- */
/* Retrieval                                                                  */
/* -------------------------------------------------------------------------- */

export const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "have", "has",
  "had", "what", "which", "who", "whom", "how", "when", "where", "why", "does", "did", "can",
  "could", "should", "would", "will", "shall", "about", "into", "onto", "our", "your", "their",
  "its", "is", "of", "to", "in", "on", "a", "an", "be", "by", "or", "as", "at", "it", "we",
  "you", "they", "i", "me", "my", "not", "but", "if", "then", "than", "so", "do", "tell",
  "give", "show", "find", "please", "any", "all", "there", "here",
]);

export function tokenizeQuery(query: string): string[] {
  const raw = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2);
  const filtered = raw.filter((token) => !STOP_WORDS.has(token));
  return [...new Set(filtered.length ? filtered : raw)];
}

export function countOccurrences(
  haystack: string,
  needle: string,
  cap = 20,
): { count: number; first: number } {
  let count = 0;
  let first = -1;
  let from = 0;
  while (count < cap) {
    const idx = haystack.indexOf(needle, from);
    if (idx < 0) break;
    if (first < 0) first = idx;
    count += 1;
    from = idx + needle.length;
  }
  return { count, first };
}

export function buildSnippet(text: string, tokens: string[], phrase: string, maxChars: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return "";
  const lower = flat.toLowerCase();
  let idx = phrase ? lower.indexOf(phrase) : -1;
  if (idx < 0) {
    for (const token of tokens) {
      const found = lower.indexOf(token);
      if (found >= 0 && (idx < 0 || found < idx)) idx = found;
    }
  }
  if (idx < 0) return flat.length > maxChars ? `${flat.slice(0, maxChars - 1)}…` : flat;
  const start = Math.max(0, idx - Math.floor(maxChars * 0.35));
  const end = Math.min(flat.length, start + maxChars);
  const slice = flat.slice(start, end);
  return `${start > 0 ? "…" : ""}${slice}${end < flat.length ? "…" : ""}`;
}

/**
 * Score an entry over weighted text fields. Each token contributes
 * `hits * weight` (hits capped per field); distinct matched terms get a
 * coverage bonus, and an exact phrase gets any configured phrase weights.
 */
export function scoreFields(fields: ScoredField[], tokens: string[], phrase: string): number {
  const lowers = fields.map((field) => field.text.toLowerCase());
  let score = 0;
  let matched = 0;
  for (const token of tokens) {
    let tokenMatched = false;
    fields.forEach((field, index) => {
      const hits = countOccurrences(lowers[index], token, field.cap ?? 20).count;
      if (hits > 0) tokenMatched = true;
      score += hits * field.weight;
    });
    if (tokenMatched) matched += 1;
  }
  if (phrase && phrase.length >= 4) {
    fields.forEach((field, index) => {
      if (field.phraseWeight && lowers[index].includes(phrase)) score += field.phraseWeight;
    });
  }
  if (matched === 0) return 0;
  return score + matched * 4;
}

export type TierHit = { score: number };

export function retrieveFromTiers<TEntry, THit extends TierHit>(spec: {
  tiers: TierRef[];
  query: string;
  options?: RetrievalOptions;
  list: (ref: TierRef) => Array<{ entry: TEntry; text: string }>;
  score: (entry: TEntry, text: string, tokens: string[], phrase: string) => number;
  toHit: (input: {
    entry: TEntry;
    text: string;
    score: number;
    tokens: string[];
    phrase: string;
    maxSnippetChars: number;
  }) => THit;
  tieBreak: (a: THit, b: THit) => number;
}): { query: string; hits: THit[] } {
  const cleanQuery = String(spec.query ?? "").trim();
  if (!cleanQuery) return { query: cleanQuery, hits: [] };
  const tokens = tokenizeQuery(cleanQuery);
  if (!tokens.length) return { query: cleanQuery, hits: [] };
  const phrase = cleanQuery.toLowerCase().replace(/\s+/g, " ");
  const limit =
    typeof spec.options?.limit === "number" && Number.isFinite(spec.options.limit)
      ? Math.max(1, Math.min(Math.floor(spec.options.limit), 25))
      : 8;
  const maxSnippetChars =
    typeof spec.options?.maxSnippetChars === "number" && Number.isFinite(spec.options.maxSnippetChars)
      ? Math.max(80, Math.min(Math.floor(spec.options.maxSnippetChars), 1000))
      : 260;

  const hits: THit[] = [];
  for (const rawRef of spec.tiers) {
    let ref: TierRef;
    try {
      ref = makeTierRef(rawRef.scope, rawRef.memberId, rawRef.teamId);
    } catch {
      continue;
    }
    for (const { entry, text } of spec.list(ref)) {
      const score = spec.score(entry, text, tokens, phrase);
      if (score <= 0) continue;
      hits.push(spec.toHit({ entry, text, score, tokens, phrase, maxSnippetChars }));
    }
  }
  hits.sort((a, b) => b.score - a.score || spec.tieBreak(a, b));
  return { query: cleanQuery, hits: hits.slice(0, limit) };
}

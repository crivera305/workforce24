/**
 * Two-tier Memory.
 *
 * Memory is written and read by members (agents), unlike the Knowledge Base
 * which humans curate. It has the same two tiers:
 * - Team tier (`team`): shared with every member of the team.
 * - Member tier (`member`): private to a single member and their agent.
 *
 * Each memory is a small self-contained JSON document stored under the runtime
 * state root:
 *   <state>/team/<teamId>/memory/<memoryId>.json
 *   <state>/team/<teamId>/member/<memberId>/memory/<memoryId>.json
 *
 * Members can search/read/list and save/delete memories through tools, and
 * operators can review them and promote member memories to team memory.
 */
import { randomBytes, randomUUID } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { readEncryptedTextFile, writeEncryptedJsonFile } from "./data-crypto.js";
import type { MemberAppTool } from "./app-plugin.js";
import {
  assertMemberId,
  currentTeamId,
  listMemberConfigIds,
  memberMemoryDir,
  teamMemoryDir,
  teamPaths,
} from "./paths.js";
import {
  migrateUsageTarget,
  recordUsageReference,
  recordUsageSearch,
} from "./resource-usage.js";

export type MemoryTier = "team" | "member";
export type MemoryScope = "all" | "team" | "member";

export type MemoryEntry = {
  id: string;
  scope: MemoryTier;
  member_id: string | null;
  member_name?: string | null;
  title: string;
  content: string;
  tags: string[];
  author_member_id: string | null;
  author_name: string | null;
  created_at: string;
  updated_at: string;
  chars: number;
};

export type MemorySummary = Omit<MemoryEntry, "content"> & {
  preview: string;
};

export type MemoryListing = {
  scope: MemoryScope;
  member_id: string | null;
  query: string;
  entries: MemorySummary[];
  counts: { team: number; member: number; total: number };
};

export type MemoryHit = {
  scope: MemoryTier;
  member_id: string | null;
  member_name?: string | null;
  id: string;
  title: string;
  tags: string[];
  score: number;
  snippet: string;
  updated_at: string;
};

export type MemorySearchResult = {
  query: string;
  hits: MemoryHit[];
};

export type MemoryMoveItem = {
  scope: MemoryTier | string;
  memberId?: string | null;
  id: string;
};

export type MemoryMovedEntry = {
  from: { scope: MemoryTier; member_id: string | null; id: string };
  to: { scope: MemoryTier; member_id: string | null; id: string };
  memory: MemoryEntry;
};

export type MemoryMoveSkipped = {
  scope: MemoryTier | string;
  member_id: string | null;
  id: string;
  reason: string;
};

export type MemoryMoveResult = {
  moved: MemoryMovedEntry[];
  skipped: MemoryMoveSkipped[];
  counts: { moved: number; skipped: number };
};

export const MEMORY_MAX_CONTENT_CHARS = 200_000;
export const MEMORY_MAX_TITLE_CHARS = 200;
export const MEMORY_MAX_TAGS = 20;
export const MEMORY_MAX_TAG_CHARS = 40;
export const MEMORY_MAX_MOVE_ITEMS = 500;

type TierRef = { scope: MemoryTier; memberId: string | null; teamId: string };

type StoredMemoryFile = {
  version?: number;
  id: string;
  title: string;
  content: string;
  tags?: string[];
  author_member_id?: string | null;
  author_name?: string | null;
  created_at?: string;
  updated_at?: string;
};

const MEMORY_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,100}$/;

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function memberExistsInTeam(memberId: string, teamId: string): boolean {
  try {
    assertMemberId(memberId);
  } catch {
    return false;
  }
  return existsSync(join(teamPaths(teamId).membersRoot, memberId, "member.yaml"));
}

function memberDisplayName(memberId: string, teamId: string): string {
  try {
    const yaml = readFileSync(join(teamPaths(teamId).membersRoot, memberId, "member.yaml"), "utf8");
    const match = /^name:\s*(.+)$/m.exec(yaml);
    if (match) return match[1].trim().replace(/^["']|["']$/g, "");
  } catch {
    // fall through to id
  }
  return memberId;
}

function normalizeTier(input: unknown, label = "scope"): MemoryTier {
  if (input === "team" || input === "member") return input;
  throw new Error(`Invalid ${label} "${String(input)}": use "team" or "member".`);
}

function makeTierRef(
  scope: MemoryTier,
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

function tierRoot(ref: TierRef): string {
  return ref.scope === "team"
    ? teamMemoryDir(ref.teamId)
    : memberMemoryDir(ref.memberId as string, ref.teamId);
}

export function validateMemoryId(input: unknown): string {
  const id = String(input ?? "").trim();
  if (!MEMORY_ID_PATTERN.test(id)) {
    throw new Error("Invalid memory id.");
  }
  return id;
}

function resolveInRoot(root: string, id: string): string {
  validateMemoryId(id);
  const rootResolved = resolve(root);
  const full = resolve(rootResolved, `${id}.json`);
  if (full !== rootResolved && !full.startsWith(rootResolved + sep)) {
    throw new Error("Path escapes the memory root.");
  }
  return full;
}

function sanitizeTitle(input: unknown, content: string): string {
  let title = String(input ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!title) {
    const firstLine =
      content
        .split(/\r?\n/)
        .map((line) => line.replace(/^#+\s*/, "").trim())
        .find(Boolean) || "";
    title = firstLine.slice(0, 80);
  }
  if (!title) title = "Untitled memory";
  if (title.length > MEMORY_MAX_TITLE_CHARS) {
    title = `${title.slice(0, MEMORY_MAX_TITLE_CHARS - 1)}…`;
  }
  return title;
}

export function normalizeMemoryTags(input: unknown): string[] {
  let raw: unknown[] = [];
  if (Array.isArray(input)) raw = input;
  else if (typeof input === "string") raw = input.split(/[,\n]/);
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const item of raw) {
    const clean = String(item ?? "")
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .trim()
      .replace(/^#+/, "")
      .replace(/\s+/g, " ")
      .slice(0, MEMORY_MAX_TAG_CHARS);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(clean);
    if (tags.length >= MEMORY_MAX_TAGS) break;
  }
  return tags;
}

function previewText(content: string, maxChars = 220): string {
  const flat = content.replace(/\s+/g, " ").trim();
  if (flat.length <= maxChars) return flat;
  return `${flat.slice(0, maxChars - 1)}…`;
}

function toMemoryEntry(ref: TierRef, file: StoredMemoryFile): MemoryEntry {
  const created =
    typeof file.created_at === "string" && file.created_at ? file.created_at : new Date().toISOString();
  const updated = typeof file.updated_at === "string" && file.updated_at ? file.updated_at : created;
  const content = String(file.content ?? "");
  const entry: MemoryEntry = {
    id: file.id,
    scope: ref.scope,
    member_id: ref.scope === "member" ? ref.memberId : null,
    title: String(file.title ?? "").trim() || sanitizeTitle("", content),
    content,
    tags: normalizeMemoryTags(file.tags),
    author_member_id: file.author_member_id ?? null,
    author_name: file.author_name ?? null,
    created_at: created,
    updated_at: updated,
    chars: content.length,
  };
  if (ref.scope === "member") {
    entry.member_name = memberDisplayName(ref.memberId as string, ref.teamId);
  }
  return entry;
}

function toSummary(entry: MemoryEntry): MemorySummary {
  const { content: _content, ...rest } = entry;
  return { ...rest, preview: previewText(entry.content) };
}

function readStoredFile(fullPath: string, fallbackId: string): StoredMemoryFile | null {
  try {
    const raw = JSON.parse(readEncryptedTextFile(fullPath)) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    const id = typeof obj.id === "string" && obj.id ? obj.id : fallbackId;
    if (typeof obj.content !== "string") return null;
    const stored: StoredMemoryFile = {
      version: typeof obj.version === "number" ? obj.version : 1,
      id,
      title: typeof obj.title === "string" ? obj.title : "",
      content: obj.content,
      tags: Array.isArray(obj.tags) ? obj.tags.map(String) : [],
      author_member_id: typeof obj.author_member_id === "string" ? obj.author_member_id : null,
      author_name: typeof obj.author_name === "string" ? obj.author_name : null,
      created_at: typeof obj.created_at === "string" ? obj.created_at : undefined,
      updated_at: typeof obj.updated_at === "string" ? obj.updated_at : undefined,
    };
    return stored;
  } catch {
    return null;
  }
}

function writeStoredFile(fullPath: string, stored: StoredMemoryFile): void {
  // Memory content is customer data and always encrypted at rest.
  writeEncryptedJsonFile(fullPath, stored);
}

function readTierEntries(ref: TierRef): MemoryEntry[] {
  const root = tierRoot(ref);
  mkdirSync(root, { recursive: true });
  let entries: string[];
  try {
    entries = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.startsWith(".") && entry.name.endsWith(".json"))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
  const out: MemoryEntry[] = [];
  for (const fileName of entries) {
    const fallbackId = fileName.slice(0, -".json".length);
    if (!MEMORY_ID_PATTERN.test(fallbackId)) continue;
    const full = resolveInRoot(root, fallbackId);
    let stat;
    try {
      stat = statSync(full);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    const stored = readStoredFile(full, fallbackId);
    if (!stored) continue;
    out.push(toMemoryEntry(ref, { ...stored, id: fallbackId }));
  }
  return out.sort(
    (a, b) => String(b.updated_at).localeCompare(String(a.updated_at)) || a.title.localeCompare(b.title),
  );
}

function uniqueMemoryId(root: string): string {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const stamp = Date.now().toString(36);
    const suffix = randomBytes(4).toString("hex");
    const id = `mem-${stamp}-${suffix}`;
    if (!existsSync(resolveInRoot(root, id))) return id;
  }
  return `mem-${randomUUID()}`;
}

/* -------------------------------------------------------------------------- */
/* Listing                                                                    */
/* -------------------------------------------------------------------------- */

function normalizeQuery(input: unknown): string {
  return String(input ?? "").trim().toLowerCase();
}

function queryTokens(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2);
}

function entryMatchesQuery(entry: MemoryEntry, query: string): boolean {
  if (!query) return true;
  const tokens = queryTokens(query);
  if (!tokens.length) {
    return `${entry.title} ${entry.content}`.toLowerCase().includes(query);
  }
  const haystack = [entry.title, entry.content, entry.tags.join(" "), entry.author_name || ""]
    .join(" ")
    .toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

function countAllMemberMemories(teamId: string): number {
  let count = 0;
  for (const memberId of listMemberConfigIds(teamId)) {
    try {
      const ref = makeTierRef("member", memberId, teamId);
      count += readTierEntries(ref).length;
    } catch {
      // ignore malformed member
    }
  }
  return count;
}

export function listMemories(
  options: {
    scope?: MemoryScope;
    memberId?: string | null;
    query?: string | null;
    teamId?: string;
  } = {},
): MemoryListing {
  const teamId = options.teamId ?? currentTeamId();
  const scope: MemoryScope =
    options.scope === "team" || options.scope === "member" || options.scope === "all"
      ? options.scope
      : "all";
  const query = normalizeQuery(options.query);
  const teamRef = makeTierRef("team", null, teamId);
  const sortSummaries = (list: MemorySummary[]) =>
    list.sort(
      (a, b) => String(b.updated_at).localeCompare(String(a.updated_at)) || a.title.localeCompare(b.title),
    );

  if (scope === "team" || scope === "member") {
    const ref = makeTierRef(scope, options.memberId, teamId);
    const entries = readTierEntries(ref);
    const filtered = entries.filter((entry) => entryMatchesQuery(entry, query));
    const teamEntries = scope === "team" ? entries : readTierEntries(teamRef);
    const teamFiltered = teamEntries.filter((entry) => entryMatchesQuery(entry, query));
    const memberCount =
      scope === "member" ? entries.length : countAllMemberMemories(teamId);
    return {
      scope,
      member_id: ref.memberId,
      query,
      entries: sortSummaries(filtered.map(toSummary)),
      counts: {
        team: teamFiltered.length,
        member: memberCount,
        total: teamFiltered.length + memberCount,
      },
    };
  }

  const teamEntries = readTierEntries(teamRef);
  const all: MemoryEntry[] = [...teamEntries];
  let memberCount = 0;
  for (const memberId of listMemberConfigIds(teamId)) {
    try {
      const ref = makeTierRef("member", memberId, teamId);
      const memberEntries = readTierEntries(ref);
      memberCount += memberEntries.length;
      all.push(...memberEntries);
    } catch {
      continue;
    }
  }
  const filtered = all.filter((entry) => entryMatchesQuery(entry, query));
  return {
    scope: "all",
    member_id: null,
    query,
    entries: sortSummaries(filtered.map(toSummary)),
    counts: {
      team: teamEntries.filter((entry) => entryMatchesQuery(entry, query)).length,
      member: all.filter((entry) => entry.scope === "member" && entryMatchesQuery(entry, query)).length,
      total: filtered.length,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Read / save / delete                                                       */
/* -------------------------------------------------------------------------- */

export function getMemory(options: {
  scope: MemoryTier | string;
  memberId?: string | null;
  id: string;
  teamId?: string;
}): MemoryEntry {
  const teamId = options.teamId ?? currentTeamId();
  const scope = normalizeTier(options.scope);
  const ref = makeTierRef(scope, options.memberId, teamId);
  const id = validateMemoryId(options.id);
  const root = tierRoot(ref);
  const full = resolveInRoot(root, id);
  if (!existsSync(full) || !statSync(full).isFile()) {
    throw new Error(`Memory not found: ${id}`);
  }
  const stored = readStoredFile(full, id);
  if (!stored) throw new Error(`Memory not found: ${id}`);
  return toMemoryEntry(ref, { ...stored, id });
}

export function saveMemory(options: {
  scope: MemoryTier | string;
  memberId?: string | null;
  id?: string | null;
  title?: string | null;
  content: string;
  tags?: string[] | string | null;
  authorMemberId?: string | null;
  authorName?: string | null;
  teamId?: string;
}): MemoryEntry {
  const teamId = options.teamId ?? currentTeamId();
  const scope = normalizeTier(options.scope);
  const ref = makeTierRef(scope, options.memberId, teamId);
  const content = String(options.content ?? "").trim();
  if (!content) throw new Error("Memory content is required.");
  if (content.length > MEMORY_MAX_CONTENT_CHARS) {
    throw new Error(
      `Memory content exceeds the ${MEMORY_MAX_CONTENT_CHARS.toLocaleString("en-US")} character limit.`,
    );
  }
  const title = sanitizeTitle(options.title, content);
  const tags = normalizeMemoryTags(options.tags);

  let authorMemberId: string | null = null;
  let authorName: string | null = null;
  if (
    options.authorMemberId !== undefined &&
    options.authorMemberId !== null &&
    String(options.authorMemberId).trim()
  ) {
    authorMemberId = assertMemberId(String(options.authorMemberId).trim());
    authorName =
      (typeof options.authorName === "string" && options.authorName.trim()) ||
      (memberExistsInTeam(authorMemberId, teamId) ? memberDisplayName(authorMemberId, teamId) : authorMemberId);
  } else if (typeof options.authorName === "string" && options.authorName.trim()) {
    authorName = options.authorName.trim();
  }

  const root = tierRoot(ref);
  mkdirSync(root, { recursive: true });
  const requestedId = options.id ? validateMemoryId(options.id) : "";
  const id = requestedId || uniqueMemoryId(root);
  const full = resolveInRoot(root, id);
  const existing = existsSync(full) && statSync(full).isFile() ? readStoredFile(full, id) : null;
  const now = new Date().toISOString();
  const stored: StoredMemoryFile = {
    version: 1,
    id,
    title,
    content,
    tags,
    author_member_id: authorMemberId ?? existing?.author_member_id ?? null,
    author_name: authorName ?? existing?.author_name ?? null,
    created_at: existing?.created_at || now,
    updated_at: now,
  };
  writeStoredFile(full, stored);
  return toMemoryEntry(ref, stored);
}

export function deleteMemory(options: {
  scope: MemoryTier | string;
  memberId?: string | null;
  id: string;
  teamId?: string;
}): { deleted: true; scope: MemoryTier; member_id: string | null; id: string } {
  const teamId = options.teamId ?? currentTeamId();
  const scope = normalizeTier(options.scope);
  const ref = makeTierRef(scope, options.memberId, teamId);
  const id = validateMemoryId(options.id);
  const root = tierRoot(ref);
  const full = resolveInRoot(root, id);
  if (!existsSync(full) || !statSync(full).isFile()) {
    throw new Error(`Memory not found: ${id}`);
  }
  rmSync(full, { force: true });
  return { deleted: true, scope: ref.scope, member_id: ref.memberId, id };
}

/**
 * Move one or more memories between tiers (member -> team, team -> member, or
 * member -> another member). Memory ids are preserved; collisions are skipped.
 */
export function moveMemories(options: {
  items: MemoryMoveItem[];
  target: { scope: MemoryTier | string; memberId?: string | null };
  teamId?: string;
}): MemoryMoveResult {
  const teamId = options.teamId ?? currentTeamId();
  const targetScope = normalizeTier(options.target?.scope, "target scope");
  const targetRef = makeTierRef(targetScope, options.target?.memberId, teamId);
  const targetRoot = tierRoot(targetRef);
  const rawItems = Array.isArray(options.items) ? options.items : [];
  if (!rawItems.length) throw new Error("Select at least one memory to move.");
  if (rawItems.length > MEMORY_MAX_MOVE_ITEMS) {
    throw new Error(`Too many memories selected to move at once (max ${MEMORY_MAX_MOVE_ITEMS}).`);
  }

  type MovePlan = { sourceRef: TierRef; id: string; sourceFull: string };
  const plans: MovePlan[] = [];
  const skipped: MemoryMoveSkipped[] = [];
  const seen = new Set<string>();
  const planned = new Set<string>();

  for (const raw of rawItems) {
    const sourceScope = normalizeTier(raw?.scope);
    const rawMemberId = sourceScope === "member" ? raw.memberId ?? null : null;
    const rawId = typeof raw?.id === "string" ? raw.id : "";
    let id: string;
    let sourceRef: TierRef;
    try {
      id = validateMemoryId(rawId);
      sourceRef = makeTierRef(sourceScope, rawMemberId, teamId);
    } catch (err) {
      skipped.push({
        scope: sourceScope,
        member_id: rawMemberId,
        id: rawId,
        reason: err instanceof Error ? err.message : "Invalid memory.",
      });
      continue;
    }
    const sourceKey = `${sourceRef.scope}:${sourceRef.memberId ?? ""}:${id}`;
    if (seen.has(sourceKey)) {
      skipped.push({
        scope: sourceRef.scope,
        member_id: sourceRef.memberId,
        id,
        reason: "Duplicate selection.",
      });
      continue;
    }
    seen.add(sourceKey);
    if (sourceRef.scope === targetRef.scope && sourceRef.memberId === targetRef.memberId) {
      skipped.push({
        scope: sourceRef.scope,
        member_id: sourceRef.memberId,
        id,
        reason: "Already in the destination memory.",
      });
      continue;
    }
    const sourceRoot = tierRoot(sourceRef);
    const sourceFull = resolveInRoot(sourceRoot, id);
    let sourceStat;
    try {
      sourceStat = statSync(sourceFull);
    } catch {
      sourceStat = null;
    }
    if (!sourceStat || !sourceStat.isFile()) {
      skipped.push({
        scope: sourceRef.scope,
        member_id: sourceRef.memberId,
        id,
        reason: "Memory not found.",
      });
      continue;
    }
    const destFull = resolveInRoot(targetRoot, id);
    if (existsSync(destFull)) {
      skipped.push({
        scope: sourceRef.scope,
        member_id: sourceRef.memberId,
        id,
        reason: "A memory with this id already exists in the destination.",
      });
      continue;
    }
    const destKey = `${targetRef.scope}:${targetRef.memberId ?? ""}:${id}`;
    if (planned.has(destKey)) {
      skipped.push({
        scope: sourceRef.scope,
        member_id: sourceRef.memberId,
        id,
        reason: "Another selected memory would move to the same destination.",
      });
      continue;
    }
    planned.add(destKey);
    plans.push({ sourceRef, id, sourceFull });
  }

  const moved: MemoryMovedEntry[] = [];
  for (const plan of plans) {
    const destFull = resolveInRoot(targetRoot, plan.id);
    try {
      mkdirSync(dirname(destFull), { recursive: true });
      try {
        renameSync(plan.sourceFull, destFull);
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== "EXDEV") throw err;
        copyFileSync(plan.sourceFull, destFull);
        rmSync(plan.sourceFull, { force: true });
      }
      const stored = readStoredFile(destFull, plan.id) ?? {
        id: plan.id,
        title: "",
        content: "",
      };
      const entry = toMemoryEntry(targetRef, { ...stored, id: plan.id });
      moved.push({
        from: { scope: plan.sourceRef.scope, member_id: plan.sourceRef.memberId, id: plan.id },
        to: { scope: targetRef.scope, member_id: targetRef.memberId, id: plan.id },
        memory: entry,
      });
      migrateUsageTarget({
        teamId,
        resourceType: "memory",
        from: { scope: plan.sourceRef.scope, memberId: plan.sourceRef.memberId, id: plan.id },
        to: { scope: targetRef.scope, memberId: targetRef.memberId, id: plan.id },
      });
    } catch (err) {
      skipped.push({
        scope: plan.sourceRef.scope,
        member_id: plan.sourceRef.memberId,
        id: plan.id,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return { moved, skipped, counts: { moved: moved.length, skipped: skipped.length } };
}

/* -------------------------------------------------------------------------- */
/* Search                                                                     */
/* -------------------------------------------------------------------------- */

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "have", "has",
  "had", "what", "which", "who", "whom", "how", "when", "where", "why", "does", "did", "can",
  "could", "should", "would", "will", "shall", "about", "into", "onto", "our", "your", "their",
  "its", "is", "of", "to", "in", "on", "a", "an", "be", "by", "or", "as", "at", "it", "we",
  "you", "they", "i", "me", "my", "not", "but", "if", "then", "than", "so", "do", "tell",
  "give", "show", "find", "please", "any", "all", "there", "here",
]);

export function tokenizeMemoryQuery(query: string): string[] {
  const raw = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2);
  const filtered = raw.filter((token) => !STOP_WORDS.has(token));
  return [...new Set(filtered.length ? filtered : raw)];
}

function countOccurrences(haystack: string, needle: string, cap = 20): { count: number; first: number } {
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

function buildSnippet(text: string, tokens: string[], phrase: string, maxChars: number): string {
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

function scoreMemory(entry: MemoryEntry, tokens: string[], phrase: string): number {
  const titleLower = entry.title.toLowerCase();
  const tagsLower = entry.tags.join(" ").toLowerCase();
  const contentLower = entry.content.toLowerCase();
  let score = 0;
  let matched = 0;
  for (const token of tokens) {
    const titleHits = countOccurrences(titleLower, token, 3).count;
    const tagHits = countOccurrences(tagsLower, token, 3).count;
    const contentHits = countOccurrences(contentLower, token, 20).count;
    if (titleHits || tagHits || contentHits) matched += 1;
    score += titleHits * 8 + tagHits * 4 + contentHits;
  }
  if (phrase && phrase.length >= 4) {
    if (titleLower.includes(phrase)) score += 20;
    if (contentLower.includes(phrase)) score += 12;
  }
  if (matched === 0) return 0;
  score += matched * 4;
  return score;
}

function retrieveFromTiers(
  tiers: TierRef[],
  query: string,
  options?: { limit?: number; maxSnippetChars?: number },
): MemorySearchResult {
  const cleanQuery = String(query ?? "").trim();
  if (!cleanQuery) return { query: cleanQuery, hits: [] };
  const tokens = tokenizeMemoryQuery(cleanQuery);
  if (!tokens.length) return { query: cleanQuery, hits: [] };
  const phrase = cleanQuery.toLowerCase().replace(/\s+/g, " ");
  const limit =
    typeof options?.limit === "number" && Number.isFinite(options.limit)
      ? Math.max(1, Math.min(Math.floor(options.limit), 25))
      : 8;
  const maxSnippetChars =
    typeof options?.maxSnippetChars === "number" && Number.isFinite(options.maxSnippetChars)
      ? Math.max(80, Math.min(Math.floor(options.maxSnippetChars), 1000))
      : 260;

  const hits: MemoryHit[] = [];
  for (const rawRef of tiers) {
    let ref: TierRef;
    try {
      ref = makeTierRef(rawRef.scope, rawRef.memberId, rawRef.teamId);
    } catch {
      continue;
    }
    const entries = readTierEntries(ref);
    for (const entry of entries) {
      const score = scoreMemory(entry, tokens, phrase);
      if (score <= 0) continue;
      const hit: MemoryHit = {
        scope: entry.scope,
        member_id: entry.member_id,
        id: entry.id,
        title: entry.title,
        tags: entry.tags,
        score,
        snippet: buildSnippet(entry.content, tokens, phrase, maxSnippetChars),
        updated_at: entry.updated_at,
      };
      if (entry.member_name !== undefined) hit.member_name = entry.member_name;
      hits.push(hit);
    }
  }
  hits.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  return { query: cleanQuery, hits: hits.slice(0, limit) };
}

/** Search the tiers a member can see: team memory plus their own member memory. */
export function retrieveMemoriesForMember(
  memberId: string,
  query: string,
  options?: { limit?: number; maxSnippetChars?: number; teamId?: string },
): MemorySearchResult {
  const teamId = options?.teamId ?? currentTeamId();
  assertMemberId(memberId);
  const tiers: TierRef[] = [{ scope: "team", memberId: null, teamId }];
  if (memberExistsInTeam(memberId, teamId)) {
    tiers.push({ scope: "member", memberId, teamId });
  }
  return retrieveFromTiers(tiers, query, options);
}

/** Operator-portal search across a specific tier (or team + one member). */
export function retrieveMemoriesForScope(options: {
  query: string;
  scope?: MemoryScope;
  memberId?: string | null;
  limit?: number;
  teamId?: string;
}): MemorySearchResult {
  const teamId = options.teamId ?? currentTeamId();
  const scope: MemoryScope =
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
  return retrieveFromTiers(tiers, options.query, { limit: options.limit });
}

/* -------------------------------------------------------------------------- */
/* Agent tools                                                                */
/* -------------------------------------------------------------------------- */

/** Whether an operator has left persistent Memory enabled for this member (default: enabled). */
export function isMemberMemoryEnabled(member: { memory_enabled?: boolean } | null | undefined): boolean {
  return member?.memory_enabled !== false;
}

export function buildMemoryMemberTools(memberId: string): MemberAppTool[] {
  return [
    {
      name: "memory_list",
      description:
        "List memories available to this member: Team Memory (shared with every member) and this member's own private memory. Returns ids, titles, tags, timestamps, and a short preview. Use memory_read to read full content.",
      parameters: {
        type: "object",
        properties: {
          scope: {
            type: "string",
            enum: ["all", "team", "member"],
            description: "Which accessible tier to list. Defaults to all (team + this member's private memory).",
          },
        },
      },
      execute: async (input) => {
        const scopeRaw = typeof input.scope === "string" ? input.scope : "all";
        const scope: MemoryScope = scopeRaw === "team" || scopeRaw === "member" ? scopeRaw : "all";
        const teamId = currentTeamId();
        const tiers: TierRef[] = [];
        if (scope === "team" || scope === "all") tiers.push({ scope: "team", memberId: null, teamId });
        if ((scope === "member" || scope === "all") && memberExistsInTeam(memberId, teamId)) {
          tiers.push({ scope: "member", memberId, teamId });
        }
        const memories: MemorySummary[] = [];
        for (const rawRef of tiers) {
          const ref = makeTierRef(rawRef.scope, rawRef.memberId, teamId);
          for (const entry of readTierEntries(ref)) memories.push(toSummary(entry));
        }
        memories.sort(
          (a, b) =>
            String(b.updated_at).localeCompare(String(a.updated_at)) || a.title.localeCompare(b.title),
        );
        return {
          scope,
          count: memories.length,
          memories: memories.map((entry) => ({
            scope: entry.scope,
            id: entry.id,
            title: entry.title,
            tags: entry.tags,
            author_name: entry.author_name,
            created_at: entry.created_at,
            updated_at: entry.updated_at,
            preview: entry.preview,
          })),
        };
      },
    },
    {
      name: "memory_search",
      description:
        "Search the member's accessible memory (Team Memory and their own private memory) by keywords or a question. Returns ranked matches with snippets. Use this before answering when prior preferences, decisions, facts, or context may be stored in memory.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Keywords or a natural-language question." },
          limit: { type: "number", description: "Maximum number of results (1-25, default 8)." },
        },
        required: ["query"],
      },
      execute: async (input) => {
        const query = typeof input.query === "string" ? input.query : "";
        const limit =
          typeof input.limit === "number"
            ? input.limit
            : typeof input.limit === "string"
              ? Number(input.limit)
              : undefined;
        const result = retrieveMemoriesForMember(memberId, query, { limit });
        recordUsageSearch({
          teamId: currentTeamId(),
          resourceType: "memory",
          source: "agent",
          actorMemberId: memberId,
          query,
          searchScope: "all",
          hits: result.hits.map((hit) => ({
            scope: hit.scope,
            memberId: hit.member_id,
            id: hit.id,
            name: hit.title,
            score: hit.score,
          })),
        });
        return result;
      },
    },
    {
      name: "memory_read",
      description:
        "Read the full content of a single memory from Team Memory or this member's private memory. Call after memory_search or memory_list identifies the memory id.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "Memory id returned by memory_list or memory_search." },
          scope: {
            type: "string",
            enum: ["team", "member"],
            description: "Tier to read from. Defaults to team, then this member's private memory.",
          },
        },
        required: ["id"],
      },
      execute: async (input) => {
        const id = validateMemoryId(input.id);
        const requestedScope = typeof input.scope === "string" ? input.scope : "";
        const teamId = currentTeamId();
        const tiers: TierRef[] = [];
        if (requestedScope === "team") {
          tiers.push({ scope: "team", memberId: null, teamId });
        } else if (requestedScope === "member") {
          if (!memberExistsInTeam(memberId, teamId)) throw new Error(`Unknown member "${memberId}".`);
          tiers.push({ scope: "member", memberId, teamId });
        } else {
          tiers.push({ scope: "team", memberId: null, teamId });
          if (memberExistsInTeam(memberId, teamId)) tiers.push({ scope: "member", memberId, teamId });
        }
        for (const rawRef of tiers) {
          try {
            const entry = getMemory({ scope: rawRef.scope, memberId: rawRef.memberId, id, teamId });
            recordUsageReference({
              teamId,
              resourceType: "memory",
              source: "agent",
              actorMemberId: memberId,
              target: {
                scope: entry.scope,
                memberId: entry.member_id,
                id: entry.id,
                name: entry.title,
              },
            });
            return entry;
          } catch {
            continue;
          }
        }
        throw new Error(`Memory not found in your memory: ${id}`);
      },
    },
    {
      name: "memory_save",
      description:
        "Save a durable memory so it is available in future chats. By default saves to this member's private memory; pass scope 'team' only for information useful to the whole team. Provide id to update an existing memory. Store concise facts, user preferences, decisions, and reusable context — never secrets, passwords, or API keys.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short descriptive title for the memory." },
          content: { type: "string", description: "The full memory content to store." },
          tags: {
            type: "array",
            items: { type: "string" },
            description: "Optional tags for faster recall.",
          },
          scope: {
            type: "string",
            enum: ["member", "team"],
            description: "Where to save: 'member' (private, default) or 'team' (shared with every member).",
          },
          id: {
            type: "string",
            description: "Optional existing memory id to update in place.",
          },
        },
        required: ["content"],
      },
      execute: async (input) => {
        const scopeRaw = typeof input.scope === "string" ? input.scope : "member";
        const scope: MemoryTier = scopeRaw === "team" ? "team" : "member";
        const teamId = currentTeamId();
        const authorName = memberExistsInTeam(memberId, teamId)
          ? memberDisplayName(memberId, teamId)
          : memberId;
        const saved = saveMemory({
          scope,
          memberId: scope === "member" ? memberId : null,
          id: typeof input.id === "string" ? input.id : null,
          title: typeof input.title === "string" ? input.title : null,
          content: typeof input.content === "string" ? input.content : String(input.content ?? ""),
          tags:
            Array.isArray(input.tags) || typeof input.tags === "string"
              ? (input.tags as string[] | string)
              : null,
          authorMemberId: memberId,
          authorName,
          teamId,
        });
        return saved;
      },
    },
    {
      name: "memory_delete",
      description:
        "Delete an outdated or incorrect memory from this member's private memory or Team Memory.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "Memory id to delete." },
          scope: {
            type: "string",
            enum: ["member", "team"],
            description: "Tier to delete from. Defaults to member; falls back to team if not found.",
          },
        },
        required: ["id"],
      },
      execute: async (input) => {
        const id = validateMemoryId(input.id);
        const scopeRaw = typeof input.scope === "string" ? input.scope : "";
        const teamId = currentTeamId();
        const tiers: TierRef[] = [];
        if (scopeRaw === "team") {
          tiers.push({ scope: "team", memberId: null, teamId });
        } else if (scopeRaw === "member") {
          if (!memberExistsInTeam(memberId, teamId)) throw new Error(`Unknown member "${memberId}".`);
          tiers.push({ scope: "member", memberId, teamId });
        } else {
          if (memberExistsInTeam(memberId, teamId)) tiers.push({ scope: "member", memberId, teamId });
          tiers.push({ scope: "team", memberId: null, teamId });
        }
        for (const rawRef of tiers) {
          try {
            return deleteMemory({ scope: rawRef.scope, memberId: rawRef.memberId, id, teamId });
          } catch {
            continue;
          }
        }
        throw new Error(`Memory not found in your memory: ${id}`);
      },
    },
  ];
}

/** Context lines injected into the member system prompt. */
export function memoryPromptContextLines(memberId: string): string[] {
  try {
    const teamId = currentTeamId();
    const teamEntries = readTierEntries(makeTierRef("team", null, teamId));
    const memberEntries = memberExistsInTeam(memberId, teamId)
      ? readTierEntries(makeTierRef("member", memberId, teamId))
      : [];
    const format = (entries: MemoryEntry[]) => {
      const shown = entries
        .slice(0, 25)
        .map((entry) => `${entry.scope === "team" ? "team" : "member"}:${entry.id} (${entry.title})`);
      const more = entries.length > shown.length ? [`… +${entries.length - shown.length} more`] : [];
      const list = [...shown, ...more].join("; ") || "none";
      return `count=${entries.length} [${list}]`;
    };
    return [
      "## Memory",
      "- You have persistent memory across chats through tools: Team Memory (shared with every member) and your own Member Memory (private to you).",
      "- Memory is written and read by you (the member); the Knowledge Base is maintained by humans for reference documents. Do not confuse the two.",
      `- Team Memory: ${format(teamEntries)}`,
      `- Your Member Memory: ${format(memberEntries)}`,
      "- Before answering when prior context, user preferences, decisions, or facts may be relevant, call `memory_search` (or `memory_list`) and `memory_read` to recall what you already know.",
      "- When you learn durable information worth remembering in future chats (preferences, decisions, recurring facts, useful context), call `memory_save`. Default to your private Member Memory; use scope 'team' only for information useful to the whole team. Never store passwords, API keys, or secrets.",
      "- Never claim to remember something unless a memory_* tool returned it.",
      "",
    ];
  } catch (err) {
    return [
      "## Memory",
      "- Memory tools (`memory_list`, `memory_search`, `memory_read`, `memory_save`, `memory_delete`) are available but the memory store could not be summarized right now.",
      "",
    ];
  }
}

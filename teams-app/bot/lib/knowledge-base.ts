/**
 * Two-tier Knowledge Base.
 *
 * - Team tier (`team`): shared with every member of the team.
 * - Member tier (`member`): private to a single member; only that member (and
 *   the operator portal) can access it.
 *
 * Files live under the runtime state root:
 *   <state>/team/<teamId>/knowledge/
 *   <state>/team/<teamId>/member/<memberId>/knowledge/
 *
 * Each tier keeps its original uploaded files, extracted text sidecars under
 * `.knowledge-text/`, and a `.knowledge-manifest.json` index. Directory paths
 * are virtual (the same relative path under the tier root) and validated so no
 * request can escape the tier root.
 */
import { randomUUID } from "node:crypto";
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
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import {
  isFileEncrypted,
  readEncryptedFileBuffer,
  readEncryptedTextFile,
  writeEncryptedFileBuffer,
  writeEncryptedJsonFile,
  writeEncryptedTextFile,
} from "./data-crypto.js";
import type { MemberAppTool } from "./app-plugin.js";
import {
  ALLOWED_KNOWLEDGE_EXTENSIONS,
  classifyKnowledgeFile,
  extractKnowledgeText,
  isSupportedKnowledgeFile,
  isZipArchiveFile,
  knowledgeExtension,
  readZipEntries,
  type KnowledgeFileType,
} from "./knowledge-extract.js";
import {
  assertMemberId,
  currentTeamId,
  listMemberConfigIds,
  memberKnowledgeDir,
  teamKnowledgeDir,
  teamPaths,
} from "./paths.js";
import {
  migrateUsageTarget,
  recordUsageReference,
  recordUsageSearch,
} from "./resource-usage.js";

export {
  ALLOWED_KNOWLEDGE_EXTENSIONS,
  classifyKnowledgeFile,
  isSupportedKnowledgeFile,
  isZipArchiveFile,
};
export type { KnowledgeFileType };

export type KnowledgeTier = "team" | "member";
export type KnowledgeScope = "team" | "member" | "all";

export type KnowledgeDocument = {
  scope: KnowledgeTier;
  member_id: string | null;
  member_name?: string | null;
  /** Relative path within the tier root, always using `/` separators. */
  path: string;
  name: string;
  directory: string;
  ext: string;
  file_type: KnowledgeFileType;
  size: number;
  updated_at: string;
  uploaded_at: string;
  extraction_status: "extracted" | "empty" | "error";
  text_chars: number;
  error?: string;
};

export type KnowledgeDirectoryNode = {
  path: string;
  name: string;
  children: KnowledgeDirectoryNode[];
};

export type KnowledgeFolder = {
  scope: KnowledgeTier;
  member_id: string | null;
  path: string;
  name: string;
};

export type KnowledgeListing = {
  scope: KnowledgeScope;
  member_id: string | null;
  directory: string;
  documents: KnowledgeDocument[];
  tree: KnowledgeDirectoryNode[];
  folders: KnowledgeFolder[];
  counts: { team: number; member: number; total: number };
};

export type KnowledgeHit = {
  scope: KnowledgeTier;
  member_id: string | null;
  member_name?: string | null;
  path: string;
  name: string;
  directory: string;
  file_type: KnowledgeFileType;
  score: number;
  snippet: string;
  updated_at: string;
};

export type KnowledgeSearchResult = {
  query: string;
  hits: KnowledgeHit[];
};

type ManifestEntry = {
  extraction_status: "extracted" | "empty" | "error";
  text_chars: number;
  uploaded_at: string;
  error?: string;
  /** Plaintext document size in bytes (user-visible size). */
  size?: number;
  /** Encrypted on-disk size in bytes, used for freshness checks. */
  stored_size?: number;
  mtime_ms?: number;
  extractor_version?: number;
};

type KnowledgeManifest = Record<string, ManifestEntry>;

type TierRef = { scope: KnowledgeTier; memberId: string | null; teamId: string };

const MANIFEST_FILE = ".knowledge-manifest.json";
const TEXT_INDEX_DIR = ".knowledge-text";
/** Bump when extraction logic changes so stale text indexes are rebuilt. */
const KNOWLEDGE_EXTRACTOR_VERSION = 2;
export const KNOWLEDGE_MAX_FILE_BYTES = 50 * 1024 * 1024;
export const KNOWLEDGE_MAX_TEXT_CHARS = 400_000;
/** ZIP archives may be larger than a single document because they bundle many files. */
export const KNOWLEDGE_MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
export const KNOWLEDGE_MAX_ARCHIVE_ENTRIES = 500;
export const KNOWLEDGE_MAX_ARCHIVE_TOTAL_BYTES = 250 * 1024 * 1024;

export type KnowledgeArchiveSkippedEntry = {
  path: string;
  reason: string;
};

export type KnowledgeArchiveResult = {
  archive_name: string;
  scope: KnowledgeTier;
  member_id: string | null;
  directory: string;
  documents: KnowledgeDocument[];
  skipped: KnowledgeArchiveSkippedEntry[];
  counts: { imported: number; skipped: number };
};

export type KnowledgeMoveDocumentItem = {
  scope: KnowledgeTier | string;
  memberId?: string | null;
  path: string;
};

export type KnowledgeMovedDocument = {
  from: { scope: KnowledgeTier; member_id: string | null; path: string };
  to: { scope: KnowledgeTier; member_id: string | null; path: string };
  document: KnowledgeDocument;
};

export type KnowledgeMoveSkippedEntry = {
  scope: KnowledgeTier | string;
  member_id: string | null;
  path: string;
  reason: string;
};

export type KnowledgeMoveResult = {
  moved: KnowledgeMovedDocument[];
  skipped: KnowledgeMoveSkippedEntry[];
  counts: { moved: number; skipped: number };
};

/* -------------------------------------------------------------------------- */
/* Path validation                                                            */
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

function assertTierRef(ref: TierRef): TierRef {
  if (ref.scope === "member") {
    assertMemberId(ref.memberId ?? "");
    if (!memberExistsInTeam(ref.memberId ?? "", ref.teamId)) {
      throw new Error(`Unknown member "${ref.memberId ?? ""}".`);
    }
  }
  return ref;
}

function makeTierRef(
  scope: KnowledgeTier,
  memberId: string | null | undefined,
  teamId: string = currentTeamId(),
): TierRef {
  return assertTierRef({
    scope,
    memberId: scope === "member" ? assertMemberId(memberId ?? "") : null,
    teamId,
  });
}

function tierRoot(ref: TierRef): string {
  assertTierRef(ref);
  return ref.scope === "team"
    ? teamKnowledgeDir(ref.teamId)
    : memberKnowledgeDir(ref.memberId as string, ref.teamId);
}

function toPosix(input: string): string {
  return input.replace(/\\/g, "/");
}

function validateSegment(segment: string): string {
  if (!segment || segment === "." || segment === "..") throw new Error("Invalid path.");
  if (segment.startsWith(".")) throw new Error("Hidden names are reserved.");
  if (/[\u0000-\u001f\u007f]/.test(segment)) throw new Error("Path contains control characters.");
  if (segment.length > 200) throw new Error("Path segment is too long.");
  return segment;
}

/** Normalize a directory path. Throws on traversal or hidden segments. */
export function normalizeKnowledgeDirectory(input: unknown): string {
  if (input === undefined || input === null) return "";
  const raw = toPosix(String(input)).trim();
  if (!raw || raw === "/" || raw === ".") return "";
  const segments = raw.split("/").filter(Boolean).map(validateSegment);
  return segments.join("/");
}

/** Normalize a document path within a tier root. */
export function normalizeKnowledgePath(input: unknown): string {
  const raw = toPosix(String(input ?? "")).trim();
  if (!raw) throw new Error("File path is required.");
  const segments = raw.split("/").filter(Boolean).map(validateSegment);
  if (!segments.length) throw new Error("File path is required.");
  const fileName = segments[segments.length - 1];
  if (!isSupportedKnowledgeFile(fileName)) {
    throw new Error(`Unsupported file type "${extname(fileName) || "(none)"}".`);
  }
  return segments.join("/");
}

/** Sanitize an uploaded file name (drops any client-supplied directory part). */
export function sanitizeKnowledgeFileName(input: unknown): string {
  let name = toPosix(String(input ?? "")).trim();
  name = name.split("/").filter(Boolean).pop() ?? "";
  name = name
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[<>:"|?*]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "");
  if (!name || name === "." || name === "..") throw new Error("A valid file name is required.");
  if (name.length > 180) {
    const ext = extname(name);
    const stem = name.slice(0, name.length - ext.length);
    name = `${stem.slice(0, 180 - ext.length)}${ext}`;
  }
  if (!isSupportedKnowledgeFile(name)) {
    throw new Error(
      `Unsupported file type "${extname(name) || "(none)"}". Supported: ${ALLOWED_KNOWLEDGE_EXTENSIONS.map((e) => `.${e}`).join(", ")}.`,
    );
  }
  return name;
}

function sanitizeKnowledgeArchiveName(input: unknown): string {
  let name = toPosix(String(input ?? "")).trim();
  name = name.split("/").filter(Boolean).pop() ?? "";
  name = name
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[<>:"|?*]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "");
  if (!name || !isZipArchiveFile(name)) {
    throw new Error('Archive must be a ".zip" file.');
  }
  return name;
}

function sanitizeArchiveSegment(segment: string): string {
  return segment
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[<>:"|?*]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "");
}

/**
 * Convert a ZIP entry path into a safe relative document path.
 * Rejects traversal, absolute paths, hidden files, and unsupported types.
 */
function resolveArchiveEntryPath(
  entryName: string,
): { directory: string; fileName: string } | { reason: string } {
  const raw = toPosix(entryName).trim();
  if (!raw) return { reason: "Empty path." };
  if (raw.startsWith("/") || /^[a-zA-Z]:\//.test(raw)) {
    return { reason: "Absolute paths are not allowed." };
  }
  const parts = raw.split("/").filter((segment) => segment !== "" && segment !== ".");
  if (!parts.length) return { reason: "Empty path." };
  if (parts.some((segment) => segment === "..")) {
    return { reason: "Path traversal is not allowed." };
  }
  if (parts.some((segment) => segment === "__MACOSX")) {
    return { reason: "macOS archive metadata is skipped." };
  }
  if (parts.some((segment) => segment.trim().startsWith("."))) {
    return { reason: "Hidden files are reserved." };
  }
  const segments: string[] = [];
  for (const part of parts) {
    const clean = sanitizeArchiveSegment(part);
    if (!clean || clean === "." || clean === "..") return { reason: "Invalid path." };
    try {
      validateSegment(clean);
    } catch (err) {
      return { reason: err instanceof Error ? err.message : "Invalid path." };
    }
    segments.push(clean);
  }
  const rawFileName = segments.pop() as string;
  let fileName: string;
  try {
    fileName = sanitizeKnowledgeFileName(rawFileName);
  } catch (err) {
    return { reason: err instanceof Error ? err.message : "Invalid file name." };
  }
  return { directory: segments.join("/"), fileName };
}

function resolveInRoot(root: string, relPath: string): string {
  const rootResolved = resolve(root);
  const full = resolve(rootResolved, relPath);
  if (full !== rootResolved && !full.startsWith(rootResolved + sep)) {
    throw new Error("Path escapes the knowledge base root.");
  }
  return full;
}

function isInsideRoot(root: string, full: string): boolean {
  const rootResolved = resolve(root);
  const target = resolve(full);
  return target === rootResolved || target.startsWith(rootResolved + sep);
}

/* -------------------------------------------------------------------------- */
/* Manifest + text index                                                      */
/* -------------------------------------------------------------------------- */

function manifestPath(root: string): string {
  return join(root, MANIFEST_FILE);
}

function loadManifest(root: string): KnowledgeManifest {
  try {
    const raw = readEncryptedTextFile(manifestPath(root));
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as KnowledgeManifest)
      : {};
  } catch {
    return {};
  }
}

function saveManifest(root: string, manifest: KnowledgeManifest): void {
  mkdirSync(root, { recursive: true });
  writeEncryptedJsonFile(manifestPath(root), manifest);
}

function textIndexPath(root: string, relPath: string): string {
  const segments = relPath.split("/");
  const fileName = `${segments.pop()}.txt`;
  return join(root, TEXT_INDEX_DIR, ...segments, fileName);
}

function writeTextIndex(root: string, relPath: string, text: string): void {
  const target = textIndexPath(root, relPath);
  writeEncryptedTextFile(target, text);
}

function readTextIndex(root: string, relPath: string): string | null {
  const target = textIndexPath(root, relPath);
  if (!existsSync(target)) return null;
  try {
    return readEncryptedTextFile(target);
  } catch {
    return null;
  }
}

function removeTextIndex(root: string, relPath: string): void {
  const target = textIndexPath(root, relPath);
  if (existsSync(target)) rmSync(target, { force: true });
}

function isManifestFresh(entry: ManifestEntry | undefined, filePath: string): entry is ManifestEntry {
  if (!entry) return false;
  try {
    if (entry.extractor_version !== KNOWLEDGE_EXTRACTOR_VERSION) return false;
    const stat = statSync(filePath);
    if (entry.mtime_ms !== undefined && Math.abs(entry.mtime_ms - stat.mtimeMs) > 1) return false;
    if (entry.stored_size !== undefined) return entry.stored_size === stat.size;
    if (entry.size !== undefined && entry.size !== stat.size) {
      // Legacy manifest predating at-rest encryption: size is the plaintext
      // size while the file on disk is now larger; mtime already matched.
      return isFileEncrypted(filePath);
    }
    return true;
  } catch {
    return false;
  }
}

function indexDocumentAt(root: string, relPath: string, manifest: KnowledgeManifest): ManifestEntry {
  const full = resolveInRoot(root, relPath);
  const buf = readEncryptedFileBuffer(full);
  const stat = statSync(full);
  const extracted = extractKnowledgeText(basename(relPath), buf);
  const text = extracted.text.slice(0, KNOWLEDGE_MAX_TEXT_CHARS);
  if (extracted.status === "extracted" && text) {
    writeTextIndex(root, relPath, text);
  } else {
    removeTextIndex(root, relPath);
  }
  const status: ManifestEntry["extraction_status"] =
    extracted.status === "extracted" ? (text ? "extracted" : "empty") : extracted.status;
  const entry: ManifestEntry = {
    extraction_status: status,
    text_chars: text.length,
    uploaded_at: manifest[relPath]?.uploaded_at ?? new Date().toISOString(),
    size: buf.length,
    stored_size: stat.size,
    mtime_ms: stat.mtimeMs,
    extractor_version: KNOWLEDGE_EXTRACTOR_VERSION,
  };
  if (entry.extraction_status !== "extracted" && extracted.error) entry.error = extracted.error;
  manifest[relPath] = entry;
  return entry;
}

/** Ensure a document's extracted text exists and is current; returns the text. */
function ensureTextIndexed(root: string, relPath: string): {
  text: string;
  entry: ManifestEntry;
} {
  const full = resolveInRoot(root, relPath);
  if (!existsSync(full)) throw new Error(`Document not found: ${relPath}`);
  if (!statSync(full).isFile()) throw new Error(`Document not found: ${relPath}`);
  const manifest = loadManifest(root);
  let entry = manifest[relPath];
  const existingText = entry?.extraction_status === "extracted" ? readTextIndex(root, relPath) : null;
  if (!isManifestFresh(entry, full) || (entry.extraction_status === "extracted" && existingText === null)) {
    const previousUpload = manifest[relPath]?.uploaded_at;
    entry = indexDocumentAt(root, relPath, manifest);
    if (previousUpload) entry.uploaded_at = previousUpload;
    saveManifest(root, manifest);
  }
  const text = entry.extraction_status === "extracted" ? readTextIndex(root, relPath) ?? "" : "";
  return { text, entry };
}

/* -------------------------------------------------------------------------- */
/* Document metadata + walking                                                */
/* -------------------------------------------------------------------------- */

function buildDocument(
  ref: TierRef,
  root: string,
  relPath: string,
  manifest: KnowledgeManifest,
  memberName?: string | null,
): KnowledgeDocument | null {
  const full = resolveInRoot(root, relPath);
  let stat;
  try {
    stat = statSync(full);
  } catch {
    return null;
  }
  if (!stat.isFile()) return null;
  const name = basename(relPath);
  const fileType = classifyKnowledgeFile(name);
  if (!fileType) return null;
  const entry = isManifestFresh(manifest[relPath], full) ? manifest[relPath] : undefined;
  const dir = relPath.includes("/") ? relPath.slice(0, relPath.lastIndexOf("/")) : "";
  const uploadedAt = entry?.uploaded_at ?? stat.mtime.toISOString();
  const doc: KnowledgeDocument = {
    scope: ref.scope,
    member_id: ref.scope === "member" ? ref.memberId : null,
    path: relPath,
    name,
    directory: dir,
    ext: knowledgeExtension(name),
    file_type: fileType,
    size: entry?.size ?? stat.size,
    updated_at: stat.mtime.toISOString(),
    uploaded_at: uploadedAt,
    extraction_status: entry?.extraction_status ?? "empty",
    text_chars: entry?.text_chars ?? 0,
  };
  if (ref.scope === "member") doc.member_name = memberName ?? memberDisplayName(ref.memberId as string, ref.teamId);
  if (entry?.error) doc.error = entry.error;
  return doc;
}

function walkTier(
  root: string,
): { directories: string[]; files: string[] } {
  const directories: string[] = [];
  const files: string[] = [];
  const walk = (absDir: string, relDir: string) => {
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      if (entry.isSymbolicLink()) continue;
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      const abs = join(absDir, entry.name);
      if (!isInsideRoot(root, abs)) continue;
      if (entry.isDirectory()) {
        directories.push(rel);
        walk(abs, rel);
      } else if (entry.isFile() && isSupportedKnowledgeFile(entry.name)) {
        files.push(rel);
      }
    }
  };
  if (existsSync(root)) walk(root, "");
  return { directories, files };
}

function buildDirectoryTree(paths: string[]): KnowledgeDirectoryNode[] {
  const roots: KnowledgeDirectoryNode[] = [];
  const byPath = new Map<string, KnowledgeDirectoryNode>();
  const sorted = [...paths].sort((a, b) => a.localeCompare(b));
  for (const path of sorted) {
    const parts = path.split("/");
    let parentList = roots;
    let prefix = "";
    for (const part of parts) {
      prefix = prefix ? `${prefix}/${part}` : part;
      let node = byPath.get(prefix);
      if (!node) {
        node = { path: prefix, name: part, children: [] };
        byPath.set(prefix, node);
        parentList.push(node);
        parentList.sort((a, b) => a.name.localeCompare(b.name));
      }
      parentList = node.children;
    }
  }
  return roots;
}

function flattenFolders(ref: TierRef, paths: string[]): KnowledgeFolder[] {
  return [...paths]
    .sort((a, b) => a.localeCompare(b))
    .map((path) => ({
      scope: ref.scope,
      member_id: ref.scope === "member" ? ref.memberId : null,
      path,
      name: path.includes("/") ? path.slice(path.lastIndexOf("/") + 1) : path,
    }));
}

function listTierState(ref: TierRef): {
  root: string;
  directories: string[];
  documents: KnowledgeDocument[];
  memberName: string | null;
} {
  const root = tierRoot(ref);
  mkdirSync(root, { recursive: true });
  const { directories, files } = walkTier(root);
  const manifest = loadManifest(root);
  const memberName = ref.scope === "member" ? memberDisplayName(ref.memberId as string, ref.teamId) : null;
  const documents = files
    .map((rel) => buildDocument(ref, root, rel, manifest, memberName))
    .filter((doc): doc is KnowledgeDocument => doc !== null);
  return { root, directories, documents, memberName };
}

/* -------------------------------------------------------------------------- */
/* Listing + directory management                                             */
/* -------------------------------------------------------------------------- */

export function listKnowledge(options: {
  scope?: KnowledgeScope;
  memberId?: string | null;
  directory?: string | null;
  teamId?: string;
}): KnowledgeListing {
  const teamId = options.teamId ?? currentTeamId();
  const scope: KnowledgeScope =
    options.scope === "team" || options.scope === "member" || options.scope === "all"
      ? options.scope
      : "all";
  const directory = normalizeKnowledgeDirectory(options.directory);
  const teamRef = makeTierRef("team", null, teamId);

  if (scope === "team" || scope === "member") {
    const ref = makeTierRef(scope, options.memberId, teamId);
    const state = listTierState(ref);
    const teamCount = scope === "team" ? state.documents.length : listTierState(teamRef).documents.length;
    const memberCount =
      scope === "member" ? state.documents.length : countMemberDocuments(teamId);
    const documents =
      directory === ""
        ? state.documents
        : state.documents.filter((doc) => doc.directory === directory);
    return {
      scope,
      member_id: ref.memberId,
      directory,
      documents: documents.sort(sortDocuments),
      tree: buildDirectoryTree(state.directories),
      folders: flattenFolders(ref, state.directories),
      counts: {
        team: teamCount,
        member: memberCount,
        total: teamCount + memberCount,
      },
    };
  }

  // Operator "all" view: team tier + every member tier.
  const teamState = listTierState(teamRef);
  const documents: KnowledgeDocument[] = [...teamState.documents];
  const folders: KnowledgeFolder[] = flattenFolders(teamRef, teamState.directories);
  let memberCount = 0;
  for (const memberId of listMemberConfigIds(teamId)) {
    let ref: TierRef;
    try {
      ref = makeTierRef("member", memberId, teamId);
    } catch {
      continue;
    }
    const state = listTierState(ref);
    memberCount += state.documents.length;
    documents.push(...state.documents);
    folders.push(...flattenFolders(ref, state.directories));
  }
  return {
    scope: "all",
    member_id: null,
    directory: "",
    documents: documents.sort(sortDocuments),
    tree: buildDirectoryTree(teamState.directories),
    folders,
    counts: {
      team: teamState.documents.length,
      member: memberCount,
      total: teamState.documents.length + memberCount,
    },
  };
}

function countMemberDocuments(teamId: string): number {
  let count = 0;
  for (const memberId of listMemberConfigIds(teamId)) {
    try {
      const ref = makeTierRef("member", memberId, teamId);
      count += listTierState(ref).documents.length;
    } catch {
      // ignore malformed member
    }
  }
  return count;
}

function sortDocuments(a: KnowledgeDocument, b: KnowledgeDocument): number {
  return a.path.localeCompare(b.path, undefined, { sensitivity: "base" });
}

export function createKnowledgeDirectory(options: {
  scope: KnowledgeTier | string;
  memberId?: string | null;
  directory?: string | null;
  name: string;
  teamId?: string;
}): { scope: KnowledgeTier; member_id: string | null; path: string; name: string } {
  const teamId = options.teamId ?? currentTeamId();
  if (options.scope !== "team" && options.scope !== "member") {
    throw new Error(`Invalid knowledge scope "${String(options.scope)}".`);
  }
  const ref = makeTierRef(options.scope, options.memberId, teamId);
  const parent = normalizeKnowledgeDirectory(options.directory);
  const rawName = toPosix(String(options.name ?? "")).trim();
  if (rawName.includes("/")) throw new Error("Directory name cannot contain slashes.");
  const name = validateSegment(rawName);
  const path = parent ? `${parent}/${name}` : name;
  const root = tierRoot(ref);
  const full = resolveInRoot(root, path);
  if (existsSync(full)) {
    if (statSync(full).isDirectory()) throw new Error(`Directory "${path}" already exists.`);
    throw new Error(`A file named "${path}" already exists.`);
  }
  mkdirSync(full, { recursive: true });
  return {
    scope: ref.scope,
    member_id: ref.scope === "member" ? ref.memberId : null,
    path,
    name,
  };
}

export function deleteKnowledgeDirectory(options: {
  scope: KnowledgeTier | string;
  memberId?: string | null;
  path: string;
  recursive?: boolean;
  teamId?: string;
}): { deleted: true; path: string } {
  const teamId = options.teamId ?? currentTeamId();
  if (options.scope !== "team" && options.scope !== "member") {
    throw new Error(`Invalid knowledge scope "${String(options.scope)}".`);
  }
  const ref = makeTierRef(options.scope, options.memberId, teamId);
  const path = normalizeKnowledgeDirectory(options.path);
  if (!path) throw new Error("Cannot delete the knowledge base root.");
  const root = tierRoot(ref);
  const full = resolveInRoot(root, path);
  if (!existsSync(full) || !statSync(full).isDirectory()) {
    throw new Error(`Directory not found: ${path}`);
  }
  const { directories, files } = walkTier(root);
  const hasNested = directories.some((d) => d.startsWith(`${path}/`)) || files.some((f) => f.startsWith(`${path}/`));
  if (hasNested && !options.recursive) {
    throw new Error(`Directory "${path}" is not empty.`);
  }
  rmSync(full, { recursive: true, force: true });
  const manifest = loadManifest(root);
  let manifestChanged = false;
  for (const key of Object.keys(manifest)) {
    if (key === path || key.startsWith(`${path}/`)) {
      delete manifest[key];
      removeTextIndex(root, key);
      manifestChanged = true;
    }
  }
  if (manifestChanged) saveManifest(root, manifest);
  if (existsSync(join(root, TEXT_INDEX_DIR, ...path.split("/")))) {
    rmSync(join(root, TEXT_INDEX_DIR, ...path.split("/")), { recursive: true, force: true });
  }
  return { deleted: true, path };
}

/* -------------------------------------------------------------------------- */
/* Upload / read / delete documents                                           */
/* -------------------------------------------------------------------------- */

export function saveKnowledgeDocument(options: {
  scope: KnowledgeTier | string;
  memberId?: string | null;
  directory?: string | null;
  fileName: string;
  content: Buffer | Uint8Array | string;
  teamId?: string;
}): KnowledgeDocument {
  const teamId = options.teamId ?? currentTeamId();
  if (options.scope !== "team" && options.scope !== "member") {
    throw new Error(`Invalid knowledge scope "${String(options.scope)}".`);
  }
  const ref = makeTierRef(options.scope, options.memberId, teamId);
  const directory = normalizeKnowledgeDirectory(options.directory);
  const fileName = sanitizeKnowledgeFileName(options.fileName);
  const buf = Buffer.isBuffer(options.content)
    ? options.content
    : options.content instanceof Uint8Array
      ? Buffer.from(options.content)
      : Buffer.from(options.content, "utf8");
  if (buf.length > KNOWLEDGE_MAX_FILE_BYTES) {
    throw new Error(
      `File "${fileName}" exceeds the ${Math.round(KNOWLEDGE_MAX_FILE_BYTES / (1024 * 1024))} MB limit.`,
    );
  }
  const relPath = directory ? `${directory}/${fileName}` : fileName;
  const root = tierRoot(ref);
  const full = resolveInRoot(root, relPath);
  mkdirSync(root, { recursive: true });
  if (existsSync(full) && statSync(full).isDirectory()) {
    throw new Error(`A directory named "${relPath}" already exists.`);
  }
  mkdirSync(dirname(full), { recursive: true });
  const manifest = loadManifest(root);
  const uploadStamp = new Date().toISOString();
  // Write atomically as an encrypted envelope (never plaintext at rest).
  writeEncryptedFileBuffer(full, buf);
  const entry = indexDocumentAt(root, relPath, manifest);
  entry.uploaded_at = uploadStamp;
  manifest[relPath] = entry;
  saveManifest(root, manifest);
  const memberName = ref.scope === "member" ? memberDisplayName(ref.memberId as string, teamId) : null;
  const doc = buildDocument(ref, root, relPath, manifest, memberName);
  if (!doc) throw new Error(`Failed to store document "${relPath}".`);
  return doc;
}

/**
 * Unpack a ZIP archive into a knowledge tier. Directory structure inside the
 * archive is preserved under the optional target directory. Unsupported,
 * hidden, unsafe, or oversized entries are skipped.
 */
export function saveKnowledgeArchive(options: {
  scope: KnowledgeTier | string;
  memberId?: string | null;
  directory?: string | null;
  fileName: string;
  content: Buffer | Uint8Array | string;
  teamId?: string;
}): KnowledgeArchiveResult {
  const teamId = options.teamId ?? currentTeamId();
  if (options.scope !== "team" && options.scope !== "member") {
    throw new Error(`Invalid knowledge scope "${String(options.scope)}".`);
  }
  // Validate the tier/member and target directory before touching the archive.
  const ref = makeTierRef(options.scope, options.memberId, teamId);
  const targetDirectory = normalizeKnowledgeDirectory(options.directory);
  const archiveName = sanitizeKnowledgeArchiveName(options.fileName);
  const buf = Buffer.isBuffer(options.content)
    ? options.content
    : options.content instanceof Uint8Array
      ? Buffer.from(options.content)
      : Buffer.from(options.content, "utf8");
  if (buf.length > KNOWLEDGE_MAX_ARCHIVE_BYTES) {
    throw new Error(
      `Archive "${archiveName}" exceeds the ${Math.round(KNOWLEDGE_MAX_ARCHIVE_BYTES / (1024 * 1024))} MB limit.`,
    );
  }
  let entries: Map<string, Buffer>;
  try {
    entries = readZipEntries(buf, {
      maxEntries: KNOWLEDGE_MAX_ARCHIVE_ENTRIES,
      maxEntryBytes: KNOWLEDGE_MAX_FILE_BYTES,
      maxTotalBytes: KNOWLEDGE_MAX_ARCHIVE_TOTAL_BYTES,
    });
  } catch (err) {
    throw new Error(
      `Could not read ZIP archive: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!entries.size) throw new Error(`ZIP archive "${archiveName}" is empty.`);

  const documents: KnowledgeDocument[] = [];
  const skipped: KnowledgeArchiveSkippedEntry[] = [];
  for (const [entryName, data] of entries) {
    const resolved = resolveArchiveEntryPath(entryName);
    if ("reason" in resolved) {
      skipped.push({ path: entryName, reason: resolved.reason });
      continue;
    }
    if (data.length > KNOWLEDGE_MAX_FILE_BYTES) {
      skipped.push({
        path: entryName,
        reason: `Exceeds the ${Math.round(KNOWLEDGE_MAX_FILE_BYTES / (1024 * 1024))} MB file limit.`,
      });
      continue;
    }
    const directory = targetDirectory
      ? resolved.directory
        ? `${targetDirectory}/${resolved.directory}`
        : targetDirectory
      : resolved.directory;
    try {
      const document = saveKnowledgeDocument({
        scope: ref.scope,
        memberId: ref.memberId,
        directory,
        fileName: resolved.fileName,
        content: data,
        teamId,
      });
      documents.push(document);
    } catch (err) {
      skipped.push({
        path: entryName,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }
  if (!documents.length) {
    const details = skipped
      .slice(0, 3)
      .map((item) => `${item.path}: ${item.reason}`)
      .join("; ");
    throw new Error(
      `No supported documents were imported from "${archiveName}".${details ? ` ${details}` : ""}`,
    );
  }
  return {
    archive_name: archiveName,
    scope: ref.scope,
    member_id: ref.scope === "member" ? ref.memberId : null,
    directory: targetDirectory,
    documents,
    skipped,
    counts: { imported: documents.length, skipped: skipped.length },
  };
}

export function deleteKnowledgeDocument(options: {
  scope: KnowledgeTier | string;
  memberId?: string | null;
  path: string;
  teamId?: string;
}): { deleted: true; path: string } {
  const teamId = options.teamId ?? currentTeamId();
  if (options.scope !== "team" && options.scope !== "member") {
    throw new Error(`Invalid knowledge scope "${String(options.scope)}".`);
  }
  const ref = makeTierRef(options.scope, options.memberId, teamId);
  const relPath = normalizeKnowledgePath(options.path);
  const root = tierRoot(ref);
  const full = resolveInRoot(root, relPath);
  if (!existsSync(full) || !statSync(full).isFile()) {
    throw new Error(`Document not found: ${relPath}`);
  }
  rmSync(full, { force: true });
  removeTextIndex(root, relPath);
  const manifest = loadManifest(root);
  if (manifest[relPath]) {
    delete manifest[relPath];
    saveManifest(root, manifest);
  }
  return { deleted: true, path: relPath };
}

/**
 * Move one or more documents between knowledge tiers (team <-> member, or
 * member -> another member). Relative folder paths are preserved and each
 * moved document is re-indexed in the destination tier so agent retrieval
 * reflects the new visibility immediately.
 */
export function moveKnowledgeDocuments(options: {
  items: KnowledgeMoveDocumentItem[];
  target: { scope: KnowledgeTier | string; memberId?: string | null };
  teamId?: string;
}): KnowledgeMoveResult {
  const teamId = options.teamId ?? currentTeamId();
  if (options.target?.scope !== "team" && options.target?.scope !== "member") {
    throw new Error(`Invalid target scope "${String(options.target?.scope)}".`);
  }
  const targetRef = makeTierRef(options.target.scope, options.target.memberId, teamId);
  const targetRoot = tierRoot(targetRef);
  const rawItems = Array.isArray(options.items) ? options.items : [];
  if (!rawItems.length) throw new Error("Select at least one document to move.");
  if (rawItems.length > 500) throw new Error("Too many documents selected to move at once.");

  type MovePlan = {
    sourceRef: TierRef;
    relPath: string;
    sourceRoot: string;
    sourceFull: string;
  };
  const skipped: KnowledgeMoveSkippedEntry[] = [];
  const plans: MovePlan[] = [];
  const seen = new Set<string>();
  const plannedTargets = new Set<string>();

  for (const raw of rawItems) {
    const scope = raw?.scope === "member" ? "member" : raw?.scope === "team" ? "team" : null;
    if (!scope) throw new Error(`Invalid scope "${String(raw?.scope)}".`);
    const sourceRef = makeTierRef(scope, scope === "member" ? raw.memberId : null, teamId);
    const rawPath = typeof raw?.path === "string" ? raw.path : "";
    let relPath: string;
    try {
      relPath = normalizeKnowledgePath(rawPath);
    } catch (err) {
      skipped.push({
        scope: sourceRef.scope,
        member_id: sourceRef.memberId,
        path: rawPath,
        reason: err instanceof Error ? err.message : "Invalid path.",
      });
      continue;
    }
    const sourceKey = `${sourceRef.scope}:${sourceRef.memberId ?? ""}:${relPath}`;
    if (seen.has(sourceKey)) {
      skipped.push({
        scope: sourceRef.scope,
        member_id: sourceRef.memberId,
        path: relPath,
        reason: "Duplicate selection.",
      });
      continue;
    }
    seen.add(sourceKey);
    if (sourceRef.scope === targetRef.scope && sourceRef.memberId === targetRef.memberId) {
      skipped.push({
        scope: sourceRef.scope,
        member_id: sourceRef.memberId,
        path: relPath,
        reason: "Already in the destination knowledge base.",
      });
      continue;
    }
    const sourceRoot = tierRoot(sourceRef);
    const sourceFull = resolveInRoot(sourceRoot, relPath);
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
        path: relPath,
        reason: "Document not found.",
      });
      continue;
    }
    const destFull = resolveInRoot(targetRoot, relPath);
    if (existsSync(destFull)) {
      skipped.push({
        scope: sourceRef.scope,
        member_id: sourceRef.memberId,
        path: relPath,
        reason: "A document with this path already exists in the destination.",
      });
      continue;
    }
    const destKey = `${targetRef.scope}:${targetRef.memberId ?? ""}:${relPath}`;
    if (plannedTargets.has(destKey)) {
      skipped.push({
        scope: sourceRef.scope,
        member_id: sourceRef.memberId,
        path: relPath,
        reason: "Another selected document would move to the same destination path.",
      });
      continue;
    }
    plannedTargets.add(destKey);
    plans.push({ sourceRef, relPath, sourceRoot, sourceFull });
  }

  const moved: KnowledgeMovedDocument[] = [];
  for (const plan of plans) {
    const destFull = resolveInRoot(targetRoot, plan.relPath);
    try {
      mkdirSync(dirname(destFull), { recursive: true });
      try {
        renameSync(plan.sourceFull, destFull);
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== "EXDEV") throw err;
        copyFileSync(plan.sourceFull, destFull);
        rmSync(plan.sourceFull, { force: true });
      }

      const sourceManifest = loadManifest(plan.sourceRoot);
      const sourceEntry = sourceManifest[plan.relPath];
      const uploadedAt = sourceEntry?.uploaded_at ?? statSync(destFull).mtime.toISOString();
      if (sourceEntry) {
        delete sourceManifest[plan.relPath];
        saveManifest(plan.sourceRoot, sourceManifest);
      }
      removeTextIndex(plan.sourceRoot, plan.relPath);

      const targetManifest = loadManifest(targetRoot);
      const newEntry = indexDocumentAt(targetRoot, plan.relPath, targetManifest);
      newEntry.uploaded_at = uploadedAt;
      targetManifest[plan.relPath] = newEntry;
      saveManifest(targetRoot, targetManifest);

      const memberName =
        targetRef.scope === "member" ? memberDisplayName(targetRef.memberId as string, teamId) : null;
      const doc = buildDocument(targetRef, targetRoot, plan.relPath, targetManifest, memberName);
      if (!doc) throw new Error(`Failed to index moved document "${plan.relPath}".`);
      moved.push({
        from: {
          scope: plan.sourceRef.scope,
          member_id: plan.sourceRef.memberId,
          path: plan.relPath,
        },
        to: {
          scope: targetRef.scope,
          member_id: targetRef.memberId,
          path: plan.relPath,
        },
        document: doc,
      });
      migrateUsageTarget({
        teamId,
        resourceType: "knowledge",
        from: {
          scope: plan.sourceRef.scope,
          memberId: plan.sourceRef.memberId,
          path: plan.relPath,
        },
        to: {
          scope: targetRef.scope,
          memberId: targetRef.memberId,
          path: plan.relPath,
        },
      });
    } catch (err) {
      skipped.push({
        scope: plan.sourceRef.scope,
        member_id: plan.sourceRef.memberId,
        path: plan.relPath,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return { moved, skipped, counts: { moved: moved.length, skipped: skipped.length } };
}

export function readKnowledgeDocument(options: {
  scope: KnowledgeTier | string;
  memberId?: string | null;
  path: string;
  maxChars?: number;
  teamId?: string;
}): {
  document: KnowledgeDocument;
  text: string;
  total_chars: number;
  truncated: boolean;
  extraction_status: "extracted" | "empty" | "error";
  error?: string;
} {
  const teamId = options.teamId ?? currentTeamId();
  if (options.scope !== "team" && options.scope !== "member") {
    throw new Error(`Invalid knowledge scope "${String(options.scope)}".`);
  }
  const ref = makeTierRef(options.scope, options.memberId, teamId);
  const relPath = normalizeKnowledgePath(options.path);
  const root = tierRoot(ref);
  const { text, entry } = ensureTextIndexed(root, relPath);
  const manifest = loadManifest(root);
  const memberName = ref.scope === "member" ? memberDisplayName(ref.memberId as string, teamId) : null;
  const document = buildDocument(ref, root, relPath, manifest, memberName);
  if (!document) throw new Error(`Document not found: ${relPath}`);
  const cap =
    typeof options.maxChars === "number" && Number.isFinite(options.maxChars)
      ? Math.max(200, Math.min(Math.floor(options.maxChars), KNOWLEDGE_MAX_TEXT_CHARS))
      : KNOWLEDGE_MAX_TEXT_CHARS;
  const truncated = text.length > cap;
  const result: {
    document: KnowledgeDocument;
    text: string;
    total_chars: number;
    truncated: boolean;
    extraction_status: "extracted" | "empty" | "error";
    error?: string;
  } = {
    document,
    text: truncated ? text.slice(0, cap) : text,
    total_chars: text.length,
    truncated,
    extraction_status: entry.extraction_status,
  };
  const error = entry.error ?? document.error;
  if (error) result.error = error;
  return result;
}

/** Decrypted bytes for downloads (files are stored encrypted at rest). */
export function readKnowledgeFileBytes(options: {
  scope: KnowledgeTier | string;
  memberId?: string | null;
  path: string;
  teamId?: string;
}): { buffer: Buffer; size: number; fileName: string; contentType: string; document: KnowledgeDocument } {
  const teamId = options.teamId ?? currentTeamId();
  if (options.scope !== "team" && options.scope !== "member") {
    throw new Error(`Invalid knowledge scope "${String(options.scope)}".`);
  }
  const ref = makeTierRef(options.scope, options.memberId, teamId);
  const relPath = normalizeKnowledgePath(options.path);
  const root = tierRoot(ref);
  const full = resolveInRoot(root, relPath);
  if (!existsSync(full) || !statSync(full).isFile()) {
    throw new Error(`Document not found: ${relPath}`);
  }
  const manifest = loadManifest(root);
  const memberName = ref.scope === "member" ? memberDisplayName(ref.memberId as string, teamId) : null;
  const document = buildDocument(ref, root, relPath, manifest, memberName);
  if (!document) throw new Error(`Document not found: ${relPath}`);
  const buffer = readEncryptedFileBuffer(full);
  return {
    buffer,
    size: buffer.length,
    fileName: document.name,
    contentType: contentTypeForDocument(document),
    document,
  };
}

function contentTypeForDocument(doc: KnowledgeDocument): string {
  const ext = doc.ext;
  if (ext === "pdf") return "application/pdf";
  if (ext === "csv" || ext === "tsv") return "text/csv; charset=utf-8";
  if (doc.file_type === "txt") return "text/plain; charset=utf-8";
  if (ext === "docx") return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (ext === "xlsx" || ext === "xlsm") return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (ext === "doc") return "application/msword";
  if (ext === "xls") return "application/vnd.ms-excel";
  return "application/octet-stream";
}

/* -------------------------------------------------------------------------- */
/* Retrieval                                                                  */
/* -------------------------------------------------------------------------- */

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "have", "has",
  "had", "what", "which", "who", "whom", "how", "when", "where", "why", "does", "did", "can",
  "could", "should", "would", "will", "shall", "about", "into", "onto", "our", "your", "their",
  "its", "is", "of", "to", "in", "on", "a", "an", "be", "by", "or", "as", "at", "it", "we",
  "you", "they", "i", "me", "my", "not", "but", "if", "then", "than", "so", "do", "tell",
  "give", "show", "find", "please", "any", "all", "there", "here",
]);

export function tokenizeKnowledgeQuery(query: string): string[] {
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

function scoreDocument(
  doc: KnowledgeDocument,
  text: string,
  tokens: string[],
  phrase: string,
): { score: number; matched: number } {
  const nameLower = doc.name.toLowerCase();
  const pathLower = doc.path.toLowerCase();
  const textLower = text.toLowerCase();
  let score = 0;
  let matched = 0;
  for (const token of tokens) {
    const nameHits = countOccurrences(nameLower, token, 3).count;
    const pathHits = countOccurrences(pathLower, token, 3).count;
    const textHits = countOccurrences(textLower, token, 20).count;
    if (nameHits || pathHits || textHits) matched += 1;
    score += nameHits * 8 + pathHits * 3 + textHits;
  }
  if (phrase && phrase.length >= 4) {
    if (nameLower.includes(phrase)) score += 20;
    if (textLower.includes(phrase)) score += 12;
  }
  if (matched === 0) return { score: 0, matched: 0 };
  // Reward covering more distinct query terms.
  score += matched * 4;
  return { score, matched };
}

function retrieveFromTiers(
  tiers: TierRef[],
  query: string,
  options?: { limit?: number; maxSnippetChars?: number },
): KnowledgeSearchResult {
  const cleanQuery = String(query ?? "").trim();
  if (!cleanQuery) return { query: cleanQuery, hits: [] };
  const tokens = tokenizeKnowledgeQuery(cleanQuery);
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

  const hits: KnowledgeHit[] = [];
  for (const rawRef of tiers) {
    let ref: TierRef;
    try {
      ref = makeTierRef(rawRef.scope, rawRef.memberId, rawRef.teamId);
    } catch {
      continue;
    }
    const state = listTierState(ref);
    for (const doc of state.documents) {
      let text = "";
      try {
        const indexed = ensureTextIndexed(state.root, doc.path);
        text = indexed.text;
      } catch {
        text = "";
      }
      const { score } = scoreDocument(doc, text, tokens, phrase);
      if (score <= 0) continue;
      const hit: KnowledgeHit = {
        scope: doc.scope,
        member_id: doc.member_id,
        path: doc.path,
        name: doc.name,
        directory: doc.directory,
        file_type: doc.file_type,
        score,
        snippet: buildSnippet(text, tokens, phrase, maxSnippetChars),
        updated_at: doc.updated_at,
      };
      if (doc.member_name !== undefined) hit.member_name = doc.member_name;
      hits.push(hit);
    }
  }
  hits.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return { query: cleanQuery, hits: hits.slice(0, limit) };
}

/**
 * Retrieve from the tiers a specific member is allowed to see: the team tier
 * plus that member's own private tier. Never includes another member's files.
 */
export function retrieveKnowledgeForMember(
  memberId: string,
  query: string,
  options?: { limit?: number; maxSnippetChars?: number; teamId?: string },
): KnowledgeSearchResult {
  const teamId = options?.teamId ?? currentTeamId();
  assertMemberId(memberId);
  const tiers: TierRef[] = [{ scope: "team", memberId: null, teamId }];
  if (memberExistsInTeam(memberId, teamId)) {
    tiers.push({ scope: "member", memberId, teamId });
  }
  return retrieveFromTiers(tiers, query, options);
}

/**
 * Operator-portal retrieval:
 * - `team` searches only the team tier
 * - `member` searches only that member's tier (memberId required)
 * - `all` searches the team tier plus the selected member's tier when provided
 */
export function retrieveKnowledgeForScope(options: {
  query: string;
  scope?: KnowledgeScope;
  memberId?: string | null;
  limit?: number;
  teamId?: string;
}): KnowledgeSearchResult {
  const teamId = options.teamId ?? currentTeamId();
  const scope: KnowledgeScope =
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

export function buildKnowledgeMemberTools(memberId: string): MemberAppTool[] {
  return [
    {
      name: "knowledge_base_list",
      description:
        "List knowledge base folders and documents available to this member. Includes the team-level knowledge base (shared with all members) and this member's own private knowledge base. Optionally filter to a directory.",
      parameters: {
        type: "object",
        properties: {
          scope: {
            type: "string",
            enum: ["all", "team", "member"],
            description: "Which accessible tier to list. Defaults to all (team + this member's private tier).",
          },
          directory: {
            type: "string",
            description: "Optional directory path filter, e.g. 'policies' or 'policies/2026'.",
          },
        },
      },
      execute: async (input) => {
        const scopeRaw = typeof input.scope === "string" ? input.scope : "all";
        const scope = scopeRaw === "team" || scopeRaw === "member" ? scopeRaw : "all";
        const directory = normalizeKnowledgeDirectory(input.directory);
        const teamId = currentTeamId();
        const tiers: TierRef[] = [];
        if (scope === "team" || scope === "all") tiers.push({ scope: "team", memberId: null, teamId });
        if ((scope === "member" || scope === "all") && memberExistsInTeam(memberId, teamId)) {
          tiers.push({ scope: "member", memberId, teamId });
        }
        const documents: Array<Record<string, unknown>> = [];
        const directories: string[] = [];
        for (const rawRef of tiers) {
          const ref = makeTierRef(rawRef.scope, rawRef.memberId, teamId);
          const state = listTierState(ref);
          for (const dir of state.directories) {
            if (!directory || dir === directory || dir.startsWith(`${directory}/`)) {
              directories.push(`${ref.scope === "member" ? "member" : "team"}:${dir}`);
            }
          }
          for (const doc of state.documents) {
            if (directory && !(doc.directory === directory || doc.directory.startsWith(`${directory}/`))) continue;
            documents.push({
              scope: doc.scope,
              path: doc.path,
              directory: doc.directory,
              name: doc.name,
              file_type: doc.file_type,
              size: doc.size,
              updated_at: doc.updated_at,
              extraction_status: doc.extraction_status,
            });
          }
        }
        return {
          scope,
          directory,
          directories: [...new Set(directories)].sort(),
          count: documents.length,
          documents: documents.slice(0, 500),
        };
      },
    },
    {
      name: "knowledge_base_search",
      description:
        "Search the member's accessible knowledge base (team-level shared documents and their own private documents) by keywords or a question. Returns ranked matching documents with snippets. Use this whenever the user asks something that may be answered by team or personal reference documents.",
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
        const result = retrieveKnowledgeForMember(memberId, query, { limit });
        recordUsageSearch({
          teamId: currentTeamId(),
          resourceType: "knowledge",
          source: "agent",
          actorMemberId: memberId,
          query,
          searchScope: "all",
          hits: result.hits.map((hit) => ({
            scope: hit.scope,
            memberId: hit.member_id,
            path: hit.path,
            name: hit.name,
            score: hit.score,
          })),
        });
        return result;
      },
    },
    {
      name: "knowledge_base_read",
      description:
        "Read the extracted text of a document from the team-level knowledge base or this member's private knowledge base. Call this after knowledge_base_search or knowledge_base_list identifies the document path.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Document path returned by knowledge_base_list or knowledge_base_search." },
          scope: {
            type: "string",
            enum: ["team", "member"],
            description: "Tier to read from. Defaults to team, then falls back to this member's private tier.",
          },
          max_chars: { type: "number", description: "Maximum characters of text to return (default 12000, max 40000)." },
        },
        required: ["path"],
      },
      execute: async (input) => {
        const rawPath = normalizeKnowledgePath(input.path);
        const maxRaw = typeof input.max_chars === "number" ? input.max_chars : 12000;
        const maxChars = Math.max(200, Math.min(Math.floor(maxRaw), 40_000));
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
          const ref = makeTierRef(rawRef.scope, rawRef.memberId, teamId);
          const root = tierRoot(ref);
          const full = resolveInRoot(root, rawPath);
          if (!existsSync(full) || !statSync(full).isFile()) continue;
          const result = readKnowledgeDocument({
            scope: ref.scope,
            memberId: ref.memberId,
            path: rawPath,
            maxChars,
            teamId,
          });
          recordUsageReference({
            teamId,
            resourceType: "knowledge",
            source: "agent",
            actorMemberId: memberId,
            target: {
              scope: result.document.scope,
              memberId: result.document.member_id,
              path: result.document.path,
              name: result.document.name,
            },
          });
          return {
            scope: result.document.scope,
            member_id: result.document.member_id,
            path: result.document.path,
            name: result.document.name,
            file_type: result.document.file_type,
            extraction_status: result.extraction_status,
            total_chars: result.total_chars,
            truncated: result.truncated,
            text: result.text,
            ...(result.error ? { error: result.error } : {}),
          };
        }
        throw new Error(`Document not found in your knowledge base: ${rawPath}`);
      },
    },
  ];
}

/** Context lines injected into the member system prompt. */
export function knowledgeBasePromptContextLines(memberId: string): string[] {
  try {
    const teamId = currentTeamId();
    const teamRef = makeTierRef("team", null, teamId);
    const teamState = listTierState(teamRef);
    const memberHasTier = memberExistsInTeam(memberId, teamId);
    const memberState = memberHasTier
      ? listTierState(makeTierRef("member", memberId, teamId))
      : { documents: [] as KnowledgeDocument[], directories: [] as string[] };
    const format = (docs: KnowledgeDocument[], dirs: string[]) => {
      const shown = docs.slice(0, 40).map((doc) => `${doc.scope === "team" ? "team" : "member"}:${doc.path}`);
      const more = docs.length > shown.length ? [`… +${docs.length - shown.length} more`] : [];
      const list = [...shown, ...more].join("; ") || "none";
      return `files=${docs.length} [${list}], folders=${dirs.length ? dirs.join(", ") : "none"}`;
    };
    return [
      "## Knowledge Base",
      "- You have two knowledge tiers available through tools: the Team Knowledge Base (shared with every member) and your own Member Knowledge Base (private to you).",
      "- You cannot see other members' private knowledge bases. Never claim to have read a document unless a knowledge_base_* tool returned it.",
      `- Team Knowledge Base: ${format(teamState.documents, teamState.directories)}`,
      `- Your Member Knowledge Base: ${format(memberState.documents, memberState.directories)}`,
      "- Before answering questions about policies, procedures, reference material, uploaded documents, or anything likely stored in the knowledge base, call `knowledge_base_search` (or `knowledge_base_list`) and then `knowledge_base_read` on the relevant path. Base your answer on the retrieved text and cite the document name/path.",
      "",
    ];
  } catch (err) {
    return [
      "## Knowledge Base",
      "- Knowledge base tools (`knowledge_base_list`, `knowledge_base_search`, `knowledge_base_read`) are available but the index could not be summarized right now.",
      "",
    ];
  }
}

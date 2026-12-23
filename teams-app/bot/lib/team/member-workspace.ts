import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, normalize, resolve } from "node:path";
import { ensureMemberWorkspace } from "../paths.js";
import { memberExists } from "./members.js";
import type { MemberWorkspaceFile } from "../types.js";

/** Files in a member's workspace, newest first. Skips dot-dirs and supports optional path search. */
export function listMemberWorkspaceFiles(
  id: string,
  limit = 1000,
  query = "",
): {
  workspace: string;
  files: MemberWorkspaceFile[];
  total: number;
  truncated: boolean;
} {
  if (!memberExists(id)) throw new Error(`Unknown member "${id}".`);
  const root = ensureMemberWorkspace(id);
  const needle = query.trim().toLowerCase();
  const files: MemberWorkspaceFile[] = [];
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const relPath = full.slice(root.length + 1);
        if (needle && !relPath.toLowerCase().includes(needle)) continue;
        const st = statSync(full);
        files.push({
          path: relPath,
          size: st.size,
          modified_at: st.mtime.toISOString(),
        });
      }
    }
  };
  walk(root);
  files.sort((a, b) => b.modified_at.localeCompare(a.modified_at));
  return {
    workspace: root,
    files: files.slice(0, limit),
    total: files.length,
    truncated: files.length > limit,
  };
}

function resolveMemberWorkspaceFile(
  id: string,
  relPath: string,
): { root: string; safeRel: string; full: string; size: number } {
  if (!memberExists(id)) throw new Error(`Unknown member "${id}".`);
  const root = ensureMemberWorkspace(id);
  const safeRel = normalize(relPath).replace(/^(\.\.[\/\\])+/, "").replace(/^\/+/, "");
  if (!safeRel) throw new Error("File path is required.");
  const full = resolve(root, safeRel);
  if (!full.startsWith(root) || full === root) {
    throw new Error("Invalid file path.");
  }
  if (!existsSync(full) || !statSync(full).isFile()) {
    throw new Error(`File not found: ${safeRel}`);
  }
  return { root, safeRel, full, size: statSync(full).size };
}

/** Read metadata + absolute path for a workspace file (used for streaming/Range responses). */
export function statMemberWorkspaceFile(
  id: string,
  relPath: string,
): { path: string; size: number; full: string } {
  const resolved = resolveMemberWorkspaceFile(id, relPath);
  return { path: resolved.safeRel, size: resolved.size, full: resolved.full };
}

/** Read the text content of a file within a member's workspace. Safe against directory traversal. */
export function readMemberWorkspaceFile(
  id: string,
  relPath: string,
): { path: string; size: number; content: string } {
  const resolved = resolveMemberWorkspaceFile(id, relPath);
  if (resolved.size > 500_000) {
    throw new Error(`File is too large to preview (${resolved.size} bytes). Max 500KB.`);
  }
  const content = readFileSync(resolved.full, "utf8");
  return { path: resolved.safeRel, size: resolved.size, content };
}

/** Read raw binary bytes of a file within a member's workspace (for PDF/image preview). */
export function readMemberWorkspaceFileBytes(
  id: string,
  relPath: string,
): { path: string; size: number; bytes: Buffer } {
  const resolved = resolveMemberWorkspaceFile(id, relPath);
  if (resolved.size > 20_000_000) {
    throw new Error(`File is too large to preview (${resolved.size} bytes). Max 20MB.`);
  }
  return {
    path: resolved.safeRel,
    size: resolved.size,
    bytes: readFileSync(resolved.full),
  };
}

/** Delete a file or directory within a member's workspace. Safe against directory traversal. */
export function deleteMemberWorkspaceFile(
  id: string,
  relPath: string,
): { ok: boolean; path: string } {
  if (!memberExists(id)) throw new Error(`Unknown member "${id}".`);
  const root = ensureMemberWorkspace(id);
  const safeRel = normalize(relPath).replace(/^(\.\.[\/\\])+/, "").replace(/^\/+/, "");
  if (!safeRel) throw new Error("File path is required.");
  const full = resolve(root, safeRel);
  if (!full.startsWith(root) || full === root) {
    throw new Error("Invalid file path.");
  }
  if (!existsSync(full)) {
    throw new Error(`File not found: ${safeRel}`);
  }
  rmSync(full, { force: true, recursive: statSync(full).isDirectory() });
  return { ok: true, path: safeRel };
}

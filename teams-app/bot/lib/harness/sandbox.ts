import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

export type SandboxDecision = { block: true; reason: string } | undefined;

function realpathOrResolve(target: string): string {
  const absolute = resolve(target);
  try {
    return realpathSync(absolute);
  } catch {
    // File does not exist yet (for example a write target): resolve the nearest
    // existing ancestor so a symlinked directory cannot escape the workspace.
    const ancestors: string[] = [];
    let cursor = absolute;
    while (!existsSync(cursor)) {
      const parent = dirname(cursor);
      if (parent === cursor) return absolute;
      ancestors.unshift(relative(parent, cursor));
      cursor = parent;
    }
    try {
      return join(realpathSync(cursor), ...ancestors);
    } catch {
      return absolute;
    }
  }
}

function isWithinRoot(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel) && rel !== "..");
}

/**
 * True when `candidatePath` resolves inside `workspaceDir` (absolute or relative).
 * Home-directory shorthand (`~`) is always rejected.
 */
export function isPathWithinWorkspace(workspaceDir: string, candidatePath: string): boolean {
  const root = resolve(workspaceDir);
  const raw = String(candidatePath ?? "").trim();
  if (!raw) return true;
  if (raw === "~" || raw.startsWith("~/") || raw.startsWith("~\\")) return false;
  const full = isAbsolute(raw) ? resolve(raw) : resolve(root, raw);
  return isWithinRoot(root, full);
}

/** True when a path is lexically inside a root, after normalising `..` segments. */
function isPathLexicallyWithin(root: string, candidate: string): boolean {
  return isWithinRoot(resolve(root), resolve(candidate));
}

/** Resolve symlinks (or the nearest existing ancestor) for a path. */
export function resolveSandboxPath(workspaceDir: string, candidate: string): string {
  const root = resolve(workspaceDir);
  const raw = String(candidate ?? "").trim();
  if (!raw) return realpathOrResolve(root);
  if (raw === "~" || raw.startsWith("~/") || raw.startsWith("~\\")) {
    return resolve(root, raw);
  }
  const full = isAbsolute(raw) ? resolve(raw) : resolve(root, raw);
  return realpathOrResolve(full);
}

const READ_ONLY_TOOLS = new Set(["read", "grep", "find", "ls"]);

function isInsideRealReadOnlyRoot(candidate: string, readOnlyRoots: string[]): boolean {
  const real = realpathOrResolve(candidate);
  return readOnlyRoots.some((root) => {
    if (isWithinRoot(resolve(root), real)) return true;
    try {
      if (isWithinRoot(realpathSync(resolve(root)), real)) return true;
    } catch {
      // root may not exist (for example a temp wrapper created earlier)
    }
    return false;
  });
}

function isInsideLexicalReadOnlyRoot(candidate: string, readOnlyRoots: string[]): boolean {
  return readOnlyRoots.some((root) => isPathLexicallyWithin(root, candidate));
}

/** Enforce member workspace confinement for Pi's file tools (symlink-aware). */
export function checkToolPathAccess(
  workspaceDir: string,
  toolName: string,
  input: unknown,
  options?: { readOnlyPaths?: string[] },
): SandboxDecision {
  if (
    toolName !== "read" &&
    toolName !== "write" &&
    toolName !== "edit" &&
    toolName !== "grep" &&
    toolName !== "find" &&
    toolName !== "ls"
  ) {
    return undefined;
  }
  if (!input || typeof input !== "object") return undefined;
  const rawPath = (input as Record<string, unknown>).path;
  if (rawPath === undefined || rawPath === null || rawPath === "") return undefined;
  const candidate = String(rawPath);
  if (candidate.includes("\0")) {
    return { block: true, reason: "Invalid path: NUL bytes are not allowed." };
  }
  if (candidate === "~" || candidate.startsWith("~/") || candidate.startsWith("~\\")) {
    return {
      block: true,
      reason: "Home directory paths are outside the member workspace and are not allowed.",
    };
  }
  const root = resolve(workspaceDir);
  const realWorkspace = realpathOrResolve(root);
  const full = isAbsolute(candidate) ? resolve(candidate) : resolve(root, candidate);

  // Workspace access is decided on the symlink-resolved path, so a symlink
  // inside the workspace cannot point at state files or the host filesystem.
  if (isWithinRoot(realWorkspace, realpathOrResolve(full))) return undefined;

  const readOnlyRoots = options?.readOnlyPaths || [];
  if (READ_ONLY_TOOLS.has(toolName)) {
    // Assigned skill directories are read-only roots. A temporary skill wrapper
    // may contain symlinks to its source directory, so a lexical match inside the
    // trusted root is allowed as well as a real match.
    if (isInsideRealReadOnlyRoot(full, readOnlyRoots) || isInsideLexicalReadOnlyRoot(full, readOnlyRoots)) {
      return undefined;
    }
  }
  return {
    block: true,
    reason: `Path is outside the member workspace and cannot be accessed: ${candidate}`,
  };
}

/** Derive the directories the read-only file tools may access (resolving skill symlinks). */
export function expandReadOnlyRoots(paths: string[] | undefined): string[] {
  const roots = new Set<string>();
  const add = (target: string) => {
    if (!target) return;
    roots.add(resolve(target));
  };
  for (const raw of paths || []) {
    const value = String(raw || "").trim();
    if (!value) continue;
    const absolute = resolve(value);
    add(absolute);
    try {
      const real = realpathSync(absolute);
      add(real);
      // If the path points at a SKILL.md file, allow its directory.
      add(dirname(real));
      if (statSync(real).isDirectory()) {
        // Temporary skill wrappers symlink to their source directory; allow
        // reads of those targets too so shell and seatbelt can follow them.
        for (const entry of readdirSync(real)) {
          const child = join(real, entry);
          try {
            if (!lstatSync(child).isSymbolicLink()) continue;
            const target = realpathSync(child);
            add(target);
            add(dirname(target));
          } catch {
            // dangling symlink; ignore
          }
        }
      }
    } catch {
      // path does not exist yet (for example a prepared wrapper directory)
    }
  }
  return [...roots];
}

const SAFE_ABSOLUTE_PATHS = new Set(["/dev/null", "/dev/stdin", "/dev/stdout", "/dev/stderr"]);

/**
 * Fast lexical rejection for obviously out-of-workspace shell paths.
 *
 * This is defense-in-depth only, not the security boundary: shell expansion and
 * interpreters can bypass token checks. Real confinement for the member shell is
 * enforced by the OS sandbox wrapper in `confined-tools.ts` (bubblewrap on Linux,
 * sandbox-exec on macOS), which mounts only the workspace and system paths and
 * clears the environment so state files and secrets are unreachable.
 */
export function checkBashCommand(workspaceDir: string, command: unknown): SandboxDecision {
  const cmd = String(command ?? "").trim();
  if (!cmd) return undefined;
  const tokens = cmd.match(/[^\s"'`;&|<>()=]+/g) ?? [];
  for (const token of tokens) {
    if (token.startsWith("~")) {
      return {
        block: true,
        reason: "Home directory paths are outside the member workspace and are not allowed.",
      };
    }
    const looksAbsolute = token.startsWith("/");
    const hasTraversal = token.split("/").includes("..");
    if (!looksAbsolute && !hasTraversal) continue;
    if (SAFE_ABSOLUTE_PATHS.has(token)) continue;
    if (hasTraversal) {
      return {
        block: true,
        reason: `Parent-directory traversal is not allowed in the member workspace: ${token}`,
      };
    }
    if (!isPathWithinWorkspace(workspaceDir, token)) {
      return {
        block: true,
        reason: `Absolute path is outside the member workspace and is not allowed: ${token}`,
      };
    }
  }
  return undefined;
}
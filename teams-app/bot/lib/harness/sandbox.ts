import { isAbsolute, relative, resolve } from "node:path";

export type SandboxDecision = { block: true; reason: string } | undefined;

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
  const rel = relative(root, full);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** Enforce member workspace confinement for Pi's file tools. */
export function checkToolPathAccess(
  workspaceDir: string,
  toolName: string,
  input: unknown,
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
  if (!isPathWithinWorkspace(workspaceDir, candidate)) {
    return {
      block: true,
      reason: `Path is outside the member workspace and cannot be accessed: ${candidate}`,
    };
  }
  return undefined;
}

const SAFE_ABSOLUTE_PATHS = new Set(["/dev/null", "/dev/stdin", "/dev/stdout", "/dev/stderr"]);

/**
 * Best-effort confinement for Pi's bash tool: reject absolute paths outside the
 * member workspace, home-directory shorthand, and parent-directory traversal.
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

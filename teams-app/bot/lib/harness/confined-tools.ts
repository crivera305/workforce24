import { accessSync, constants, existsSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { projectRoot, stateRoot } from "../paths.js";
import {
  createBashToolDefinition,
  createEditToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createLocalBashOperations,
  createLsToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  type BashOperations,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import {
  checkBashCommand,
  checkToolPathAccess,
  expandReadOnlyRoots,
} from "./sandbox.js";

export type ShellSandboxMode = "auto" | "unsafe" | "off";
export type ShellSandboxBackend = "bwrap" | "sandbox-exec" | "none";

export type ShellSandboxConfig = {
  mode: ShellSandboxMode;
  backend: ShellSandboxBackend;
  executable?: string;
};

function findExecutable(name: string, pathEnv: string | undefined): string | undefined {
  if (name.includes("/")) {
    try {
      accessSync(name, constants.X_OK);
      return name;
    } catch {
      return undefined;
    }
  }
  const dirs = String(pathEnv || "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin")
    .split(delimiter)
    .filter(Boolean);
  for (const dir of dirs) {
    const candidate = join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // keep looking
    }
  }
  return undefined;
}

/**
 * Resolve how the member shell is confined.
 *
 * - `auto` (default): use bubblewrap or sandbox-exec when available; otherwise
 *   refuse to run shell commands (fail closed).
 * - `off`: never run member shell commands.
 * - `unsafe`: run with a sanitized environment but no OS sandbox. Explicit
 *   opt-in for trusted local development only.
 */
export function resolveShellSandboxConfig(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): ShellSandboxConfig {
  const raw = String(env.TEAMS_MEMBER_SANDBOX || "auto").trim().toLowerCase();
  const mode: ShellSandboxMode =
    raw === "off" || raw === "unsafe" ? raw : "auto";
  if (mode !== "auto") return { mode, backend: "none" };

  const pathEnv = env.PATH;
  for (const name of platform === "darwin" ? ["sandbox-exec", "bwrap"] : ["bwrap", "sandbox-exec"]) {
    const executable = findExecutable(name, pathEnv);
    if (executable) {
      return { mode, backend: name as ShellSandboxBackend, executable };
    }
  }
  return { mode, backend: "none" };
}

/** Minimal environment exposed to member shell commands; never includes app secrets. */
export function sanitizedShellEnv(
  workspaceDir: string,
  env: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const out: Record<string, string> = {
    PATH:
      env.PATH ||
      "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    HOME: resolve(workspaceDir),
    TMPDIR: "/tmp",
    LANG: env.LANG || "C.UTF-8",
    TERM: env.TERM || "dumb",
  };
  for (const key of ["LC_ALL", "LC_CTYPE", "TZ"]) {
    if (env[key]) out[key] = String(env[key]);
  }
  return out;
}

export function shellQuote(value: string): string {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function isInside(root: string, candidate: string): boolean {
  const rel = relative(resolve(root), resolve(candidate));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** Build bubblewrap arguments that expose only system paths, the workspace, and read-only skill roots. */
export function buildBwrapArgs(args: {
  workspaceDir: string;
  readOnlyRoots: string[];
  command: string;
  env: Record<string, string>;
}): string[] {
  const workspace = resolve(args.workspaceDir);
  const out: string[] = [
    "--unshare-user",
    "--unshare-pid",
    "--die-with-parent",
    "--new-session",
  ];
  for (const dir of ["/usr", "/bin", "/sbin", "/lib", "/lib64", "/etc", "/usr/local", "/opt"]) {
    if (existsSync(dir)) out.push("--ro-bind", dir, dir);
  }
  out.push("--dev", "/dev", "--tmpfs", "/tmp");
  out.push("--bind", workspace, workspace);
  const seen = new Set<string>();
  for (const root of args.readOnlyRoots) {
    if (!root || !existsSync(root)) continue;
    const absolute = resolve(root);
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    if (isInside(workspace, absolute)) continue;
    out.push("--ro-bind", absolute, absolute);
  }
  out.push("--chdir", workspace);
  out.push("--clearenv");
  for (const [key, value] of Object.entries(args.env)) {
    out.push("--setenv", key, value);
  }
  out.push("--", "/bin/bash", "-lc", args.command);
  return out;
}

function sbplString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function realOrResolved(target: string): string {
  try {
    return realpathSync(target);
  } catch {
    return resolve(target);
  }
}

/**
 * Build a macOS seatbelt profile. Seatbelt needs broad system reads for dyld and
 * shell startup, so sensitive roots are explicitly denied and only the workspace
 * (plus read-only skill roots) is re-allowed for reads and writes.
 */
export function buildSandboxExecProfile(
  workspaceDir: string,
  readOnlyRoots: string[],
): string {
  const workspace = resolve(workspaceDir);
  const realWorkspace = realOrResolved(workspace);
  const readable = new Set<string>([workspace, realWorkspace]);
  for (const root of expandReadOnlyRoots(readOnlyRoots)) {
    readable.add(root);
    readable.add(realOrResolved(root));
  }
  const denied = new Set<string>();
  // Deny the state root (which contains secrets.json and other members), the
  // control-plane checkout (.env.local), the home directory, and the workspace
  // parent directory; the workspace itself is re-allowed below.
  for (const sensitive of [stateRoot, projectRoot, homedir(), dirname(workspace), dirname(realWorkspace)]) {
    if (!sensitive) continue;
    denied.add(resolve(sensitive));
    denied.add(realOrResolved(sensitive));
  }
  const writePaths = new Set<string>([workspace, realWorkspace]);
  const subpaths = (paths: Iterable<string>) =>
    [...paths]
      .filter(Boolean)
      .map((p) => `(subpath ${sbplString(p)})`)
      .join(" ");
  const literals = ["/dev/null", "/dev/zero", "/dev/stdout", "/dev/stderr", "/dev/fd/1", "/dev/fd/2"]
    .map((p) => `(literal ${sbplString(p)})`)
    .join(" ");
  return [
    "(version 1)",
    "(deny default)",
    "(allow process*)",
    "(allow signal (target self))",
    "(allow sysctl-read)",
    "(allow mach-lookup)",
    "(allow network*)",
    "(allow file-read-metadata)",
    "(allow file-read*)",
    `(deny file-read* ${subpaths(denied)})`,
    `(allow file-read* ${subpaths(readable)})`,
    `(allow file-write* ${subpaths(writePaths)} ${literals})`,
  ].join("\n");
}

export type ConfinedToolOptions = {
  readOnlyPaths?: string[];
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
};

function shellDisabledMessage(): string {
  return (
    "Member shell is disabled because no OS sandbox (bubblewrap or sandbox-exec) is available. " +
    "Install bubblewrap or set TEAMS_MEMBER_SANDBOX=unsafe to allow an unconfined shell on a trusted machine."
  );
}

/** Pi bash operations that execute inside the OS sandbox (or fail closed). */
export function createConfinedBashOperations(
  workspaceDir: string,
  options: ConfinedToolOptions = {},
): BashOperations {
  const workspace = resolve(workspaceDir);
  const readOnlyRoots = expandReadOnlyRoots(options.readOnlyPaths);
  const localOps = createLocalBashOperations();
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;

  return {
    exec: async (command, cwd, execOptions) => {
      const sandbox = resolveShellSandboxConfig(env, platform);
      if (sandbox.mode === "off" || (sandbox.mode === "auto" && sandbox.backend === "none")) {
        throw new Error(shellDisabledMessage());
      }
      const resolvedCwd = resolve(cwd || workspace);
      if (!isInside(workspace, resolvedCwd)) {
        throw new Error(`Shell working directory is outside the member workspace: ${resolvedCwd}`);
      }
      const shellEnv = sanitizedShellEnv(workspace, env);
      if (sandbox.mode === "unsafe") {
        return localOps.exec(command, workspace, { ...execOptions, env: shellEnv });
      }
      if (sandbox.backend === "bwrap") {
        const executable = sandbox.executable || "bwrap";
        const args = buildBwrapArgs({
          workspaceDir: workspace,
          readOnlyRoots,
          command,
          env: shellEnv,
        });
        const wrapped = [executable, ...args].map(shellQuote).join(" ");
        return localOps.exec(wrapped, workspace, { ...execOptions, env: shellEnv });
      }
      const executable = sandbox.executable || "sandbox-exec";
      const profile = buildSandboxExecProfile(workspace, readOnlyRoots);
      const wrapped = `${shellQuote(executable)} -p ${shellQuote(profile)} /bin/bash -lc ${shellQuote(command)}`;
      return localOps.exec(wrapped, workspace, { ...execOptions, env: shellEnv });
    },
  };
}

type AnyToolDefinition = ToolDefinition<any, any, any>;

function withPathGuard(
  definition: AnyToolDefinition,
  toolName: string,
  workspaceDir: string,
  readOnlyRoots: string[],
): AnyToolDefinition {
  return {
    ...definition,
    execute: async (toolCallId, params, signal, onUpdate, ctx) => {
      const decision = checkToolPathAccess(workspaceDir, toolName, params, {
        readOnlyPaths: readOnlyRoots,
      });
      if (decision?.block) throw new Error(decision.reason);
      return definition.execute(toolCallId, params, signal, onUpdate, ctx);
    },
  } as AnyToolDefinition;
}

function withBashCommandGuard(
  definition: AnyToolDefinition,
  workspaceDir: string,
): AnyToolDefinition {
  return {
    ...definition,
    execute: async (toolCallId, params, signal, onUpdate, ctx) => {
      const command = (params as Record<string, unknown> | undefined)?.command;
      const decision = checkBashCommand(workspaceDir, command);
      if (decision?.block) throw new Error(decision.reason);
      return definition.execute(toolCallId, params, signal, onUpdate, ctx);
    },
  } as AnyToolDefinition;
}

/**
 * Confined replacements for Pi's built-in workspace tools. Registered as custom
 * tools (same names), so they override Pi's defaults while keeping the schemas
 * and prompt contributions the model expects.
 */
export function createConfinedWorkspaceTools(
  workspaceDir: string,
  options: ConfinedToolOptions = {},
): AnyToolDefinition[] {
  const workspace = resolve(workspaceDir);
  const readOnlyRoots = expandReadOnlyRoots(options.readOnlyPaths);
  const bashOperations = createConfinedBashOperations(workspace, {
    ...options,
    readOnlyPaths: readOnlyRoots,
  });
  return [
    withPathGuard(createReadToolDefinition(workspace), "read", workspace, readOnlyRoots),
    withPathGuard(createWriteToolDefinition(workspace), "write", workspace, readOnlyRoots),
    withPathGuard(createEditToolDefinition(workspace), "edit", workspace, readOnlyRoots),
    withPathGuard(createGrepToolDefinition(workspace), "grep", workspace, readOnlyRoots),
    withPathGuard(createFindToolDefinition(workspace), "find", workspace, readOnlyRoots),
    withPathGuard(createLsToolDefinition(workspace), "ls", workspace, readOnlyRoots),
    withBashCommandGuard(
      createBashToolDefinition(workspace, { operations: bashOperations }),
      workspace,
    ),
  ];
}

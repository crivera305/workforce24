import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** Agent SDK project root (`orchestrator/`). */
export const projectRoot = join(here, "..", "..");

/** Shared catalog in the main repo: apps, skills, workflows, and member templates. */
export const catalogRoot = join(projectRoot, "catalog");
export const catalogAppsRoot = join(catalogRoot, "apps");
export const catalogMembersRoot = join(catalogRoot, "members");

/**
 * Installable templates served as the local marketplace webservice.
 * Repo-root `marketplace/` today; later this can point at a remote service.
 */
export const marketplaceRoot =
  process.env.WORKFORCE_MARKETPLACE_ROOT?.trim() || join(projectRoot, "..", "marketplace");
export const marketplaceAppsRoot = join(marketplaceRoot, "apps");
export const marketplaceMembersRoot = join(marketplaceRoot, "members");
export const marketplaceWorkflowsRoot = join(marketplaceRoot, "workflows");
export const catalogSkillsRoot = join(catalogRoot, "skills");
export const catalogWorkflowsRoot = join(catalogRoot, "workflows");
export const catalogDefaultsPath = join(catalogRoot, "defaults.yaml");

/** Per-team configuration (committed). One Teams instance = one directory. */
export const teamRoot = join(projectRoot, "team");

/**
 * Runtime state root: secrets, KV, chats, logs, executions, builder sessions.
 * Override with `WORKFORCE_STATE_ROOT` (absolute path, `~/...`, or path relative
 * to `orchestrator/`) to keep mutable state outside the git checkout.
 */
function resolveStateRoot(): string {
  const raw = process.env.WORKFORCE_STATE_ROOT?.trim();
  if (!raw) return join(projectRoot, "runtime");
  const expanded = raw.startsWith("~/") ? join(homedir(), raw.slice(2)) : raw;
  return isAbsolute(expanded) ? expanded : resolve(projectRoot, expanded);
}

export const stateRoot = resolveStateRoot();

/** Per-team runtime state (mostly gitignored). */
export const runtimeTeamRoot = join(stateRoot, "team");

/** Cross-team registry (remote Teams connections). */
export const workforceRoot = join(stateRoot, "workforce");
export const workforceTeamsFile = join(workforceRoot, "teams.yaml");

export const teamIdPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Team used by agent tools and any request without an explicit team id.
 * Prefer `WORKFORCE_TEAM_ID`; `WORKFORCE_ORG_ID` is accepted as a legacy alias.
 */
export const DEFAULT_TEAM_ID =
  process.env.WORKFORCE_TEAM_ID?.trim() ||
  process.env.WORKFORCE_ORG_ID?.trim() ||
  "1";

const teamStore = new AsyncLocalStorage<string>();

export function currentTeamId(): string {
  return teamStore.getStore() ?? DEFAULT_TEAM_ID;
}

/** Run `fn` with every team-scoped path resolved against `teamId`. */
export function withTeam<T>(teamId: string, fn: () => T): T {
  if (!teamIdPattern.test(teamId)) throw new Error(`Invalid team id "${teamId}".`);
  return teamStore.run(teamId, fn);
}

export type TeamPaths = {
  teamId: string;
  root: string;
  /** `team/<id>/team.yaml` */
  teamPath: string;
  /** Config root: `team/<id>/member` (singular). */
  membersRoot: string;
  /** Alias for `membersRoot`. */
  memberRoot: string;
  workflowsRoot: string;
  appsRoot: string;
  skillsRoot: string;
  runtimeRoot: string;
  executionsRoot: string;
  /** Legacy team-level chats root; prefer `memberChatsDir`. */
  chatsRoot: string;
  secretsPath: string;
  kvPath: string;
  runtimeDbPath: string;
};

export function teamPaths(teamId: string = currentTeamId()): TeamPaths {
  const root = join(teamRoot, teamId);
  const runtime = join(runtimeTeamRoot, teamId);
  const memberRoot = join(root, "member");
  return {
    teamId,
    root,
    teamPath: join(root, "team.yaml"),
    membersRoot: memberRoot,
    memberRoot,
    workflowsRoot: join(root, "workflows"),
    appsRoot: join(root, "apps"),
    skillsRoot: join(root, "skills"),
    runtimeRoot: runtime,
    executionsRoot: join(runtime, "executions"),
    chatsRoot: join(runtime, "chats"),
    secretsPath: join(runtime, "secrets.json"),
    kvPath: join(runtime, "kv.json"),
    runtimeDbPath: join(runtime, "runtime.db"),
  };
}

/** Member ids are lowercase slugs; reject anything that could escape the workspaces root. */
const memberIdPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function assertMemberId(memberId: string): string {
  if (!memberIdPattern.test(memberId)) {
    throw new Error(`Invalid member id "${memberId}".`);
  }
  return memberId;
}

/** Config directory: `team/<teamId>/member/<memberId>/`. */
export function memberConfigDir(memberId: string, teamId: string = currentTeamId()): string {
  return join(teamPaths(teamId).memberRoot, assertMemberId(memberId));
}

/** Runtime directory: `runtime/team/<teamId>/member/<memberId>/`. */
export function memberRuntimeRoot(memberId: string, teamId: string = currentTeamId()): string {
  return join(teamPaths(teamId).runtimeRoot, "member", assertMemberId(memberId));
}

/**
 * One persistent workspace per member, shared by every chat and task that
 * member runs. Lives in runtime state (gitignored).
 */
export function memberWorkspaceDir(memberId: string, teamId: string = currentTeamId()): string {
  return join(memberRuntimeRoot(memberId, teamId), "workspace");
}

export function memberChatsDir(memberId: string, teamId: string = currentTeamId()): string {
  return join(memberRuntimeRoot(memberId, teamId), "chats");
}

export function memberLogsPath(memberId: string, teamId: string = currentTeamId()): string {
  return join(memberRuntimeRoot(memberId, teamId), "logs.ndjson");
}

function tryRename(from: string, to: string): void {
  if (!existsSync(from) || existsSync(to)) return;
  mkdirSync(dirname(to), { recursive: true });
  try {
    renameSync(from, to);
  } catch {
    // Ignore if cannot rename (cross-device, race, etc.)
  }
}

function tryRemoveEmptyDir(path: string): void {
  if (!existsSync(path)) return;
  try {
    if (readdirSync(path).length === 0) rmdirSync(path);
  } catch {
    // ignore
  }
}

/**
 * Move legacy scattered member paths into the encapsulated layout once.
 * Safe to call repeatedly.
 */
export function ensureMemberLayout(memberId: string, teamId: string = currentTeamId()): void {
  assertMemberId(memberId);
  const paths = teamPaths(teamId);
  const runtimeDir = memberRuntimeRoot(memberId, teamId);

  // Config: team/<id>/members/<m> → team/<id>/member/<m>
  tryRename(join(paths.root, "members", memberId), memberConfigDir(memberId, teamId));

  // Runtime bundle: member-workspaces/<m> → member/<m>
  // (already contains workspace/, github.json, ftp.json)
  const legacyWorkspaceBundle = join(paths.runtimeRoot, "member-workspaces", memberId);
  if (existsSync(legacyWorkspaceBundle)) {
    if (!existsSync(runtimeDir)) {
      tryRename(legacyWorkspaceBundle, runtimeDir);
    } else {
      for (const name of readdirSync(legacyWorkspaceBundle)) {
        tryRename(join(legacyWorkspaceBundle, name), join(runtimeDir, name));
      }
    }
  }

  // Chats: runtime/.../chats/<m> → runtime/.../member/<m>/chats
  const legacyChats = join(paths.chatsRoot, memberId);
  const chatsDir = memberChatsDir(memberId, teamId);
  if (existsSync(legacyChats)) {
    if (!existsSync(chatsDir)) {
      tryRename(legacyChats, chatsDir);
    } else {
      for (const name of readdirSync(legacyChats)) {
        tryRename(join(legacyChats, name), join(chatsDir, name));
      }
    }
  }

  // Logs: runtime/.../member-logs/<m>.ndjson → runtime/.../member/<m>/logs.ndjson
  tryRename(
    join(paths.runtimeRoot, "member-logs", `${memberId}.ndjson`),
    memberLogsPath(memberId, teamId),
  );

  // Ultra-legacy: chats/<m>/workspace → member/<m>/workspace
  tryRename(join(paths.chatsRoot, memberId, "workspace"), memberWorkspaceDir(memberId, teamId));

  // Drop empty legacy runtime roots left after a full move.
  tryRemoveEmptyDir(join(paths.runtimeRoot, "member-workspaces", memberId));
  tryRemoveEmptyDir(join(paths.runtimeRoot, "member-workspaces"));
  tryRemoveEmptyDir(join(paths.chatsRoot, memberId));
  tryRemoveEmptyDir(paths.chatsRoot);
  tryRemoveEmptyDir(join(paths.runtimeRoot, "member-logs"));
}

/**
 * Ensures the persistent workspace directory exists for the member.
 * Also runs layout migration from older path shapes.
 */
export function ensureMemberWorkspace(memberId: string, teamId: string = currentTeamId()): string {
  ensureMemberLayout(memberId, teamId);
  const target = memberWorkspaceDir(memberId, teamId);
  mkdirSync(target, { recursive: true });
  return target;
}

/**
 * List member ids from the config tree, migrating legacy `members/` entries first.
 */
export function listMemberConfigIds(teamId: string = currentTeamId()): string[] {
  const paths = teamPaths(teamId);
  const legacyRoot = join(paths.root, "members");
  if (existsSync(legacyRoot)) {
    for (const ent of readdirSync(legacyRoot, { withFileTypes: true })) {
      if (ent.isDirectory() && memberIdPattern.test(ent.name)) {
        ensureMemberLayout(ent.name, teamId);
      }
    }
    tryRemoveEmptyDir(legacyRoot);
  }
  if (!existsSync(paths.memberRoot)) return [];
  return readdirSync(paths.memberRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && memberIdPattern.test(d.name) && existsSync(join(paths.memberRoot, d.name, "member.yaml")))
    .map((d) => d.name)
    .sort();
}

export function teamExists(teamId: string): boolean {
  return teamIdPattern.test(teamId) && existsSync(join(teamRoot, teamId, "team.yaml"));
}

export function listTeamIds(): string[] {
  if (!existsSync(teamRoot)) return [];
  return readdirSync(teamRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && teamExists(d.name))
    .map((d) => d.name)
    .sort();
}

export function assertTeamPresent(teamId: string = currentTeamId()): void {
  if (!teamExists(teamId)) {
    throw new Error(`Team "${teamId}" not found under ${teamRoot}.`);
  }
}

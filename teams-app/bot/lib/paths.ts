import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** Agent SDK project root (`teams-app/`). */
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
  process.env.TEAMS_MARKETPLACE_ROOT?.trim() || join(projectRoot, "..", "marketplace");
export const marketplaceAppsRoot = join(marketplaceRoot, "apps");
export const marketplaceMembersRoot = join(marketplaceRoot, "members");
export const marketplaceWorkflowsRoot = join(marketplaceRoot, "workflows");
export const catalogSkillsRoot = join(catalogRoot, "skills");
export const catalogWorkflowsRoot = join(catalogRoot, "workflows");
export const catalogDefaultsPath = join(catalogRoot, "defaults.yaml");

/**
 * Per-team configuration root (`TEAMS_TEAM_ROOT`). Defaults to
 * `~/.local/state/teams-app-config`, outside the release checkout, so customer
 * and workspace team blueprints never churn the app repo or its secret scan.
 * Production mounts the host directory at `/team-config` and sets
 * `TEAMS_TEAM_ROOT=/team-config`. Accepts an absolute path, `~/...`, or a path
 * relative to `teams-app/`.
 */
function resolveTeamRoot(): string {
  const raw = process.env.TEAMS_TEAM_ROOT?.trim();
  if (!raw) return join(homedir(), ".local", "state", "teams-app-config");
  const expanded = raw.startsWith("~/") ? join(homedir(), raw.slice(2)) : raw;
  return isAbsolute(expanded) ? expanded : resolve(projectRoot, expanded);
}

/** Per-team configuration (portable blueprints). One Teams instance = one directory. */
export const teamRoot = resolveTeamRoot();

/**
 * Read-only seed team templates shipped with the release. On startup, any
 * missing seed team is copied into `teamRoot` (never overwriting existing
 * customer or workspace teams).
 */
export const seedTeamsRoot = join(projectRoot, "team-seeds");

/**
 * Runtime state root: secrets, KV, chats, logs, executions, builder sessions.
 * Teams uses `TEAMS_STATE_ROOT` (default `~/.local/state/teams-app`); Agents
 * uses its own `AGENTS_STATE_ROOT` (default `~/.local/state/agents-app`) so the
 * two products never share local runtime state. Overrides accept an absolute
 * path, `~/...`, or a path relative to `teams-app/`.
 */
function resolveStateRoot(): string {
  const agentsRaw = process.env.AGENTS_STATE_ROOT?.trim();
  const raw = agentsRaw || process.env.TEAMS_STATE_ROOT?.trim();
  if (!raw) {
    return join(homedir(), ".local", "state", agentsRaw !== undefined ? "agents-app" : "teams-app");
  }
  const expanded = raw.startsWith("~/") ? join(homedir(), raw.slice(2)) : raw;
  return isAbsolute(expanded) ? expanded : resolve(projectRoot, expanded);
}

export const stateRoot = resolveStateRoot();

/** Per-team runtime state (mostly gitignored). */
export const runtimeTeamRoot = join(stateRoot, "team");

export const teamIdPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Team used by agent tools and any request without an explicit team id.
 */
export const DEFAULT_TEAM_ID = process.env.TEAMS_TEAM_ID?.trim() || "1";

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
  workflowsRoot: string;
  appsRoot: string;
  skillsRoot: string;
  /** Committed schedule configuration: `team/<id>/schedules.yaml`. */
  schedulesPath: string;
  /** Team policy-as-code directory: `team/<id>/policies/`. */
  policiesRoot: string;
  /** Governance policy: `team/<id>/policies/governance.yaml`. */
  governancePolicyPath: string;
  /** Retention policy: `team/<id>/policies/retention.yaml`. */
  retentionPolicyPath: string;
  /** PII redaction policy: `team/<id>/policies/pii-redaction.yaml`. */
  piiRedactionPolicyPath: string;
  runtimeRoot: string;
  executionsRoot: string;
  /** Runtime schedule execution state: `<state root>/team/<id>/schedules-state.json`. */
  schedulesStatePath: string;
  secretsPath: string;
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
    workflowsRoot: join(root, "workflows"),
    appsRoot: join(root, "apps"),
    skillsRoot: join(root, "skills"),
    schedulesPath: join(root, "schedules.yaml"),
    policiesRoot: join(root, "policies"),
    governancePolicyPath: join(root, "policies", "governance.yaml"),
    retentionPolicyPath: join(root, "policies", "retention.yaml"),
    piiRedactionPolicyPath: join(root, "policies", "pii-redaction.yaml"),
    runtimeRoot: runtime,
    executionsRoot: join(runtime, "executions"),
    schedulesStatePath: join(runtime, "schedules-state.json"),
    secretsPath: join(runtime, "secrets.json"),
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

/** Runtime directory: `<state root>/team/<teamId>/member/<memberId>/`. */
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

/** Team-level Knowledge Base root: shared by all members of the team. */
export function teamKnowledgeDir(teamId: string = currentTeamId()): string {
  return join(teamPaths(teamId).runtimeRoot, "knowledge");
}

/** Member-level Knowledge Base root: private to one member. */
export function memberKnowledgeDir(memberId: string, teamId: string = currentTeamId()): string {
  return join(memberRuntimeRoot(memberId, teamId), "knowledge");
}

/** Team-level Memory root: shared by all members of the team. */
export function teamMemoryDir(teamId: string = currentTeamId()): string {
  return join(teamPaths(teamId).runtimeRoot, "memory");
}

/** Member-level Memory root: private to one member and their agent. */
export function memberMemoryDir(memberId: string, teamId: string = currentTeamId()): string {
  return join(memberRuntimeRoot(memberId, teamId), "memory");
}

/**
 * Ensures the persistent workspace directory exists for the member.
 */
export function ensureMemberWorkspace(memberId: string, teamId: string = currentTeamId()): string {
  const target = memberWorkspaceDir(memberId, teamId);
  mkdirSync(target, { recursive: true });
  return target;
}

/**
 * List member ids from the config tree.
 */
export function listMemberConfigIds(teamId: string = currentTeamId()): string[] {
  const paths = teamPaths(teamId);
  if (!existsSync(paths.membersRoot)) return [];
  return readdirSync(paths.membersRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && memberIdPattern.test(d.name) && existsSync(join(paths.membersRoot, d.name, "member.yaml")))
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

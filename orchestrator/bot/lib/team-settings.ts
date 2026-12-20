import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, normalize, resolve } from "node:path";
import { rewriteLoopbackForDocker } from "./local-backends.js";
import {
  catalogAppsRoot,
  catalogMembersRoot,
  catalogSkillsRoot,
  catalogWorkflowsRoot,
  listTeamIds,
  teamExists,
  teamIdPattern,
  teamPaths,
  withTeam,
} from "./paths.js";
import {
  listCatalogPluginSecretMetaSync,
  PLATFORM_SECRET_KEYS,
} from "./catalog-plugin-scan.js";
import { closeTeamRuntimeDb } from "./runtime-db.js";
import {
  DEFAULT_ENABLED_PROVIDER_IDS,
  DEFAULT_PROVIDER_ID,
  getProviderDefinition,
  listProviderRegistry,
  normalizeProvider,
  PROVIDER_REGISTRY,
  type ModelProvider,
  type ProviderCatalogItem,
} from "./providers.js";
import { readYamlFile, writeYamlFile } from "./yaml.js";

export type OrganizationRecord = {
  id: string;
  name: string;
  description: string;
  settings?: TeamSettings;
};

export type TeamSettings = {
  default_provider: ModelProvider;
  enabled_providers: ModelProvider[];
  /** Catalog app ids this team has enabled for members. */
  enabled_apps: string[];
  /** Catalog / SkillMD skill ids this team has enabled for members. */
  enabled_skills: string[];
  /** Installed workflow package ids this team has disabled. */
  disabled_workflows: string[];
  /** Installed member package ids this team has disabled. */
  disabled_members: string[];
  /** Catalog app ids this team has installed from Marketplace. */
  installed_apps: string[];
  /** Catalog member ids this team has installed from Marketplace. */
  installed_members: string[];
  /** Catalog workflow ids this team has installed from Marketplace. */
  installed_workflows: string[];
  openai?: {
    base_url?: string;
  };
  anthropic?: {
    base_url?: string;
  };
  local?: {
    /** LM Studio classic, Ollama, vLLM, etc. */
    base_url?: string;
    default_model?: string;
    /** Inco Splash (`splash serve` or LM Studio Bionic + Splash runtime). */
    splash?: {
      base_url?: string;
      default_model?: string;
    };
  };
};

export type OrgSecrets = {
  CURSOR_API_KEY?: string;
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  /** Optional bearer token for a local OpenAI-compatible model server (Ollama, LM Studio, vLLM, etc.). */
  LOCAL_API_KEY?: string;
  /** Secret for authenticating inbound webhook requests. */
  WEBHOOK_SECRET?: string;
  [key: string]: string | undefined;
};

function registryDefaultBaseUrl(id: ModelProvider): string {
  const def = getProviderDefinition(id);
  return def && "defaultBaseUrl" in def ? def.defaultBaseUrl : "";
}

const DEFAULT_SETTINGS: TeamSettings = {
  default_provider: DEFAULT_PROVIDER_ID,
  enabled_providers: [...DEFAULT_ENABLED_PROVIDER_IDS],
  enabled_apps: [],
  enabled_skills: [],
  disabled_workflows: [],
  disabled_members: [],
  installed_apps: [],
  installed_members: [],
  installed_workflows: [],
  openai: { base_url: registryDefaultBaseUrl("openai") },
  anthropic: { base_url: registryDefaultBaseUrl("anthropic") },
  local: { base_url: registryDefaultBaseUrl("local"), default_model: "" },
};

function asIdList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => String(item || "").trim()).filter(Boolean))];
}

function appIdExists(id: string): boolean {
  if (existsSync(join(catalogAppsRoot, id, "app.yaml"))) return true;
  try {
    return existsSync(join(teamPaths().appsRoot, id, "app.yaml"));
  } catch {
    return false;
  }
}

function skillIdExists(id: string): boolean {
  if (existsSync(join(catalogSkillsRoot, id, "skill.yaml"))) return true;
  try {
    return existsSync(join(teamPaths().skillsRoot, id, "skill.yaml"));
  } catch {
    return false;
  }
}

function listCatalogMarkerIds(root: string, marker: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, marker)))
    .map((entry) => entry.name)
    .sort();
}

function writeJsonSecure(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, path);
}

export function readOrganization(): OrganizationRecord {
  const org = readYamlFile<OrganizationRecord>(teamPaths().teamPath);
  return {
    ...org,
    // The directory name is the org id; the yaml copy can drift.
    id: teamPaths().teamId,
    settings: normalizeSettings(org.settings),
  };
}

export type OrganizationSummary = { id: string; name: string; description: string };

export function listOrganizations(): OrganizationSummary[] {
  return listTeamIds().map((id) => {
    const org = readYamlFile<OrganizationRecord>(teamPaths(id).teamPath);
    return { id, name: org.name || id, description: org.description || "" };
  });
}

export function createOrganization(input: {
  id: string;
  name: string;
  description?: string;
}): OrganizationRecord {
  const id = input.id.trim();
  if (!teamIdPattern.test(id)) {
    throw new Error(`Invalid team id "${input.id}". Use lowercase letters, numbers, and hyphens.`);
  }
  if (teamExists(id)) throw new Error(`Team "${id}" already exists.`);
  const name = input.name.trim();
  if (!name) throw new Error("team name is required");

  const paths = teamPaths(id);
  mkdirSync(paths.memberRoot, { recursive: true });
  mkdirSync(paths.workflowsRoot, { recursive: true });
  mkdirSync(paths.executionsRoot, { recursive: true });
  mkdirSync(join(paths.runtimeRoot, "member"), { recursive: true });
  const org: OrganizationRecord = {
    id,
    name,
    description: input.description?.trim() ?? "",
    settings: normalizeSettings({
      installed_apps: [],
      installed_members: [],
      installed_workflows: [],
    }),
  };
  writeYamlFile(paths.teamPath, org);
  return org;
}

export function getOrganization(id: string): OrganizationRecord {
  if (!teamExists(id)) throw new Error(`Team "${id}" not found.`);
  const org = readYamlFile<OrganizationRecord>(teamPaths(id).teamPath);
  return {
    ...org,
    id,
    settings: normalizeSettings(org.settings),
  };
}

export function updateOrganizationRecord(
  id: string,
  patch: { name?: string; description?: string },
): OrganizationRecord {
  if (!teamExists(id)) throw new Error(`Team "${id}" not found.`);
  const paths = teamPaths(id);
  const current = getOrganization(id);
  if (typeof patch.name === "string") {
    const name = patch.name.trim();
    if (!name) throw new Error("team name cannot be empty");
    current.name = name;
  }
  if (typeof patch.description === "string") {
    current.description = patch.description.trim();
  }
  writeYamlFile(paths.teamPath, current);
  return current;
}

/** Deletes org config and runtime. Cannot be undone. */
export function deleteOrganization(id: string): { deleted: true; id: string } {
  if (!teamExists(id)) throw new Error(`Team "${id}" not found.`);
  const paths = teamPaths(id);
  closeTeamRuntimeDb(id);
  rmSync(paths.root, { recursive: true, force: true });
  if (existsSync(paths.runtimeRoot)) {
    rmSync(paths.runtimeRoot, { recursive: true, force: true });
  }
  return { deleted: true, id };
}

export function normalizeSettings(input?: Partial<TeamSettings> | null): TeamSettings {
  const enabled = Array.isArray(input?.enabled_providers)
    ? input!.enabled_providers.map((v) => normalizeProvider(v))
    : [...DEFAULT_SETTINGS.enabled_providers];
  const uniqueEnabled = [...new Set(enabled)];
  if (!uniqueEnabled.length) uniqueEnabled.push("cursor");

  let defaultProvider = normalizeProvider(input?.default_provider ?? DEFAULT_SETTINGS.default_provider);
  if (!uniqueEnabled.includes(defaultProvider)) {
    defaultProvider = uniqueEnabled[0];
  }

  const rawApps = asIdList(input?.enabled_apps ?? DEFAULT_SETTINGS.enabled_apps);
  const rawSkills = asIdList(input?.enabled_skills ?? DEFAULT_SETTINGS.enabled_skills);
  const disabled_workflows = asIdList(input?.disabled_workflows ?? DEFAULT_SETTINGS.disabled_workflows);
  const disabled_members = asIdList(input?.disabled_members ?? DEFAULT_SETTINGS.disabled_members);
  const installed_apps = Array.isArray(input?.installed_apps)
    ? asIdList(input.installed_apps)
    : listCatalogMarkerIds(catalogAppsRoot, "app.yaml");
  const installed_members = Array.isArray(input?.installed_members)
    ? asIdList(input.installed_members)
    : listCatalogMarkerIds(catalogMembersRoot, "member.yaml");
  const installed_workflows = Array.isArray(input?.installed_workflows)
    ? asIdList(input.installed_workflows)
    : listCatalogMarkerIds(catalogWorkflowsRoot, "workflow.yaml");
  // Legacy: skill ids that were incorrectly stored under enabled_apps move to enabled_skills.
  const enabled_apps: string[] = [];
  const enabled_skills = new Set<string>(rawSkills);
  for (const id of rawApps) {
    if (appIdExists(id)) enabled_apps.push(id);
    else if (skillIdExists(id)) enabled_skills.add(id);
  }

  return {
    default_provider: defaultProvider,
    enabled_providers: uniqueEnabled,
    enabled_apps,
    enabled_skills: [...enabled_skills],
    disabled_workflows,
    disabled_members,
    installed_apps,
    installed_members,
    installed_workflows,
    openai: {
      base_url:
        input?.openai?.base_url?.trim() ||
        DEFAULT_SETTINGS.openai?.base_url ||
        "https://api.openai.com/v1",
    },
    anthropic: {
      base_url:
        input?.anthropic?.base_url?.trim() ||
        DEFAULT_SETTINGS.anthropic?.base_url ||
        "https://api.anthropic.com",
    },
    local: {
      base_url:
        input?.local?.base_url?.trim() ||
        DEFAULT_SETTINGS.local?.base_url ||
        "http://127.0.0.1:11434/v1",
      default_model: input?.local?.default_model?.trim() || "",
      splash: {
        base_url: input?.local?.splash?.base_url?.trim() || "",
        default_model: input?.local?.splash?.default_model?.trim() || "",
      },
    },
  };
}

export function listEnabledApps(): string[] {
  return normalizeSettings(readOrganization().settings).enabled_apps;
}

export function isAppEnabled(appId: string): boolean {
  return listEnabledApps().includes(appId);
}

export function listDisabledWorkflows(): string[] {
  return normalizeSettings(readOrganization().settings).disabled_workflows;
}

export function isWorkflowDisabled(workflowId: string): boolean {
  return listDisabledWorkflows().includes(workflowId);
}

export function listDisabledMembers(): string[] {
  return normalizeSettings(readOrganization().settings).disabled_members;
}

export function isMemberDisabled(memberId: string): boolean {
  return listDisabledMembers().includes(memberId);
}

function readTeamRecordSafe(teamId: string): OrganizationRecord | null {
  const path = teamPaths(teamId).teamPath;
  if (!existsSync(path)) return null;
  try {
    return readYamlFile<OrganizationRecord>(path) || null;
  } catch {
    return null;
  }
}

/** Snapshot shared catalog packages onto this team the first time Marketplace is team-scoped. */
export function ensureInstalledPackageLists(): void {
  const path = teamPaths().teamPath;
  const org = readTeamRecordSafe(teamPaths().teamId);
  if (!org) return;
  const settings = { ...(org.settings || {}) };
  let changed = false;
  if (!Array.isArray(settings.installed_apps)) {
    settings.installed_apps = listCatalogMarkerIds(catalogAppsRoot, "app.yaml");
    changed = true;
  }
  if (!Array.isArray(settings.installed_members)) {
    settings.installed_members = listCatalogMarkerIds(catalogMembersRoot, "member.yaml");
    changed = true;
  }
  if (!Array.isArray(settings.installed_workflows)) {
    settings.installed_workflows = listCatalogMarkerIds(catalogWorkflowsRoot, "workflow.yaml");
    changed = true;
  }
  if (!changed) return;
  writeYamlFile(path, { ...org, settings });
}

/** Freeze every existing team's catalog snapshot before one team installs a new package. */
export function ensureAllTeamsInstalledPackageLists(): void {
  for (const teamId of listTeamIds()) {
    withTeam(teamId, () => ensureInstalledPackageLists());
  }
}

export function listInstalledApps(): string[] {
  ensureAllTeamsInstalledPackageLists();
  return normalizeSettings(readOrganization().settings).installed_apps;
}

export function isAppInstalled(appId: string): boolean {
  return listInstalledApps().includes(appId) && existsSync(join(catalogAppsRoot, appId, "app.yaml"));
}

export function listInstalledMembers(): string[] {
  ensureAllTeamsInstalledPackageLists();
  return normalizeSettings(readOrganization().settings).installed_members;
}

export function isMemberInstalled(memberId: string): boolean {
  return listInstalledMembers().includes(memberId) && existsSync(join(catalogMembersRoot, memberId, "member.yaml"));
}

export function listInstalledWorkflows(): string[] {
  ensureAllTeamsInstalledPackageLists();
  return normalizeSettings(readOrganization().settings).installed_workflows;
}

export function isWorkflowInstalled(workflowId: string): boolean {
  return (
    listInstalledWorkflows().includes(workflowId) &&
    existsSync(join(catalogWorkflowsRoot, workflowId, "workflow.yaml"))
  );
}

export function setInstalledApps(ids: string[]): void {
  ensureAllTeamsInstalledPackageLists();
  updateOrganization({ settings: { installed_apps: asIdList(ids) } });
}

export function setInstalledMembers(ids: string[]): void {
  ensureAllTeamsInstalledPackageLists();
  updateOrganization({ settings: { installed_members: asIdList(ids) } });
}

export function setInstalledWorkflows(ids: string[]): void {
  ensureAllTeamsInstalledPackageLists();
  updateOrganization({ settings: { installed_workflows: asIdList(ids) } });
}

export function teamHasInstalledApp(appId: string): boolean {
  return listTeamIds().some((teamId) => {
    const settings = readTeamRecordSafe(teamId)?.settings;
    if (!settings) return false;
    if (!Array.isArray(settings.installed_apps)) {
      return existsSync(join(catalogAppsRoot, appId, "app.yaml"));
    }
    return settings.installed_apps.map(String).includes(appId);
  });
}

export function teamHasInstalledMember(memberId: string): boolean {
  return listTeamIds().some((teamId) => {
    const settings = readTeamRecordSafe(teamId)?.settings;
    if (!settings) return false;
    if (!Array.isArray(settings.installed_members)) {
      return existsSync(join(catalogMembersRoot, memberId, "member.yaml"));
    }
    return settings.installed_members.map(String).includes(memberId);
  });
}

export function teamHasInstalledWorkflow(workflowId: string): boolean {
  return listTeamIds().some((teamId) => {
    const settings = readTeamRecordSafe(teamId)?.settings;
    if (!settings) return false;
    if (!Array.isArray(settings.installed_workflows)) {
      return existsSync(join(catalogWorkflowsRoot, workflowId, "workflow.yaml"));
    }
    return settings.installed_workflows.map(String).includes(workflowId);
  });
}

export function listEnabledSkills(): string[] {
  return normalizeSettings(readOrganization().settings).enabled_skills;
}

export function isSkillEnabled(skillId: string): boolean {
  return listEnabledSkills().includes(skillId);
}

export function updateOrganization(patch: {
  name?: string;
  description?: string;
  settings?: Partial<TeamSettings>;
}): OrganizationRecord {
  const current = readOrganization();
  if (typeof patch.name === "string") {
    const name = patch.name.trim();
    if (!name) throw new Error("team name cannot be empty");
    current.name = name;
  }
  if (typeof patch.description === "string") {
    current.description = patch.description.trim();
  }
  if (patch.settings) {
    // Drop undefined keys so a partial settings PATCH (e.g. profile save)
    // cannot wipe enabled_apps / other fields that were omitted.
    const settingsPatch = Object.fromEntries(
      Object.entries(patch.settings).filter(([, value]) => value !== undefined),
    ) as Partial<TeamSettings>;
    current.settings = normalizeSettings({
      ...current.settings,
      ...settingsPatch,
      openai: {
        ...current.settings?.openai,
        ...settingsPatch.openai,
      },
      anthropic: {
        ...current.settings?.anthropic,
        ...settingsPatch.anthropic,
      },
      local: {
        ...current.settings?.local,
        ...settingsPatch.local,
      },
    });
  } else {
    current.settings = normalizeSettings(current.settings);
  }

  writeYamlFile(teamPaths().teamPath, current);
  return current;
}

export function readOrgSecrets(): OrgSecrets {
  const secretsPath = teamPaths().secretsPath;
  if (!existsSync(secretsPath)) return {};
  try {
    return JSON.parse(readFileSync(secretsPath, "utf8")) as OrgSecrets;
  } catch {
    return {};
  }
}

export function updateOrgSecrets(patch: OrgSecrets): {
  configured: OrgSecretStatus;
} {
  const current = readOrgSecrets();
  for (const key of Object.keys(patch)) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(key)) continue;
    if (typeof patch[key] !== "string") continue;
    const value = patch[key]!.trim();
    // Blank keeps the existing secret. "-" clears it.
    if (!value) continue;
    if (value === "-") {
      delete current[key];
      continue;
    }
    current[key] = value;
  }
  writeJsonSecure(teamPaths().secretsPath, current);
  return { configured: getSecretStatusFrom(current) };
}

/**
 * Which credentials are configured, plus the non-secret values the settings UI
 * needs to show. Passwords and tokens are reported only as booleans.
 */
export type OrgSecretStatus = Record<string, boolean | string>;

function secretOrEnv(secrets: OrgSecrets, name: string): string {
  return (secrets[name] || process.env[name]?.trim() || "").trim();
}

function getSecretStatusFrom(secrets: OrgSecrets): OrgSecretStatus {
  const status: OrgSecretStatus = {};
  const pluginMeta = listCatalogPluginSecretMetaSync();
  const keys = new Set<string>([...PLATFORM_SECRET_KEYS, ...pluginMeta.secretKeys]);
  for (const key of keys) {
    status[key] = Boolean(secretOrEnv(secrets, key));
  }
  for (const key of pluginMeta.publicSecretKeys) {
    status[`${key}_VALUE`] = secretOrEnv(secrets, key);
  }
  return status;
}

export function getSecretStatus(): OrgSecretStatus {
  return getSecretStatusFrom(readOrgSecrets());
}

export function resolveSecret(name: keyof OrgSecrets): string | null {
  const secrets = readOrgSecrets();
  const fromFile = secrets[name]?.trim();
  if (fromFile) return fromFile;
  const fromEnv = process.env[name]?.trim();
  return fromEnv || null;
}

export function requireSecret(name: keyof OrgSecrets): string {
  const value = resolveSecret(name);
  if (!value) {
    throw new Error(
      `${name} is not configured. Add it in Team Settings or set it in the environment.`,
    );
  }
  return value;
}

export function getProviderBaseUrl(provider: ModelProvider): string {
  const settings = (readOrganization().settings || DEFAULT_SETTINGS) as Record<string, unknown>;
  const def = getProviderDefinition(provider);
  const configured = (settings[provider] as { base_url?: string } | undefined)?.base_url?.trim();
  const envName = def && "baseUrlEnv" in def ? def.baseUrlEnv : undefined;
  const fromEnv = envName ? process.env[envName]?.trim() : undefined;
  const fallback = def && "defaultBaseUrl" in def ? def.defaultBaseUrl : "";
  const resolved = (configured || fromEnv || fallback).replace(/\/$/, "");
  return rewriteLoopbackForDocker(resolved);
}

export function listEnabledProviders(): ModelProvider[] {
  return normalizeSettings(readOrganization().settings).enabled_providers;
}

export function getDefaultProvider(): ModelProvider {
  return normalizeSettings(readOrganization().settings).default_provider;
}

function providerSecretConfigured(provider: ModelProvider): boolean {
  const def = getProviderDefinition(provider);
  if (!def) return false;
  if (!def.requiresSecret) {
    return provider === "local" ? Boolean(getProviderBaseUrl("local")) : true;
  }
  const secrets = getSecretStatus() as Record<string, boolean>;
  return Boolean(secrets[def.secret]);
}

/** Providers that are both enabled for the org and have credentials configured. */
export function listConfiguredEnabledProviders(): ModelProvider[] {
  return listEnabledProviders().filter(providerSecretConfigured);
}

/** Full registry of all supported AI providers (derived from `bot/lib/providers.ts`). */
export function allProvidersCatalog(): ProviderCatalogItem[] {
  return listProviderRegistry();
}

export function providerCatalog() {
  const available = new Set(listConfiguredEnabledProviders());
  return PROVIDER_REGISTRY.filter((p) => available.has(p.id)).map(({ id, label }) => ({
    id,
    label,
  }));
}

export type OrgUserRole = "org_admin" | "member";

export type OrgUser = {
  id: string;
  name: string;
  email: string;
  role: OrgUserRole;
  created_at: string;
};

function orgUsersPath(): string {
  return join(dirname(teamPaths().teamPath), "users.yaml");
}

function normalizeUserRole(value: unknown): OrgUserRole {
  return value === "org_admin" ? "org_admin" : "member";
}

export function listOrgUsers(): OrgUser[] {
  const path = orgUsersPath();
  if (!existsSync(path)) return [];
  const raw = readYamlFile<{ users?: Array<Partial<OrgUser>> }>(path);
  const rows = Array.isArray(raw?.users) ? raw.users : [];
  return rows
    .filter((u) => typeof u?.id === "string" && typeof u?.email === "string")
    .map((u) => ({
      id: String(u.id),
      name: String(u.name || u.email),
      email: String(u.email).trim().toLowerCase(),
      role: normalizeUserRole(u.role),
      created_at: String(u.created_at || new Date().toISOString()),
    }));
}

function writeOrgUsers(users: OrgUser[]): void {
  writeYamlFile(orgUsersPath(), { users });
}

export function addOrgUser(input: {
  name?: string;
  email?: string;
  role?: string;
}): OrgUser {
  const email = String(input.email || "").trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("A valid email address is required.");
  }
  const name = String(input.name || "").trim() || email.split("@")[0];
  const role = normalizeUserRole(input.role);
  const users = listOrgUsers();
  if (users.some((u) => u.email === email)) {
    throw new Error(`User "${email}" is already in this team.`);
  }
  const slugBase = email
    .split("@")[0]
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "user";
  let id = slugBase;
  let n = 2;
  while (users.some((u) => u.id === id)) {
    id = `${slugBase}-${n++}`;
  }
  const user: OrgUser = {
    id,
    name,
    email,
    role,
    created_at: new Date().toISOString(),
  };
  writeOrgUsers([...users, user]);
  return user;
}

export function updateOrgUserRole(userId: string, role: string): OrgUser {
  const users = listOrgUsers();
  const idx = users.findIndex((u) => u.id === userId);
  if (idx < 0) {
    throw new Error(`Unknown user "${userId}".`);
  }
  const updated: OrgUser = { ...users[idx], role: normalizeUserRole(role) };
  users[idx] = updated;
  writeOrgUsers(users);
  return updated;
}

export function removeOrgUser(userId: string): OrgUser[] {
  const users = listOrgUsers();
  const next = users.filter((u) => u.id !== userId);
  if (next.length === users.length) {
    throw new Error(`Unknown user "${userId}".`);
  }
  writeOrgUsers(next);
  return next;
}

export type OrgConfigFile = {
  path: string;
  size: number;
  modified_at: string;
};

/** Secret-bearing files that may appear in the tree but cannot be previewed. */
function isBlockedOrgPreviewPath(relPath: string): boolean {
  const base = basename(relPath);
  return base === "secrets.json" || base === "ftp.json";
}

/**
 * Resolve a File system path to an absolute file. Config lives under
 * `team/<id>/`; runtime under `runtime/team/<id>/`, exposed as `runtime/…`.
 */
function resolveOrgFilePath(relPath: string): { safeRel: string; full: string; root: string } {
  const paths = teamPaths();
  const safeRel = normalize(relPath)
    .replace(/\\/g, "/")
    .replace(/^(\.\.\/)+/, "")
    .replace(/^\/+/, "");
  if (!safeRel || safeRel === ".") {
    throw new Error("File path is required.");
  }

  if (safeRel === "runtime" || safeRel.startsWith("runtime/")) {
    const inner = safeRel === "runtime" ? "" : safeRel.slice("runtime/".length);
    if (!inner || inner.split("/").includes("..")) {
      throw new Error("Invalid file path.");
    }
    const root = paths.runtimeRoot;
    const full = resolve(root, inner);
    if (!full.startsWith(root) || full === root) {
      throw new Error("Invalid file path.");
    }
    return { safeRel: `runtime/${inner}`, full, root };
  }

  if (safeRel.split("/").includes("..")) {
    throw new Error("Invalid file path.");
  }
  const root = paths.root;
  const full = resolve(root, safeRel);
  if (!full.startsWith(root) || full === root) {
    throw new Error("Invalid file path.");
  }
  return { safeRel, full, root };
}

/**
 * Lists org File system entries: committed config under `team/<id>/` plus
 * runtime state under `runtime/team/<id>/` (shown with a `runtime/` prefix).
 * Secret files remain listed but cannot be opened via `readOrgConfigFile`.
 */
export function listOrgConfigFiles(
  limit = 2000,
  query = "",
): {
  root: string;
  runtime_root: string;
  relative_root: string;
  files: OrgConfigFile[];
  total: number;
  truncated: boolean;
} {
  const paths = teamPaths();
  const needle = query.trim().toLowerCase();
  const files: OrgConfigFile[] = [];

  const walk = (absRoot: string, prefix: string) => {
    if (!existsSync(absRoot)) return;
    const visit = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith(".")) continue;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          visit(full);
        } else if (entry.isFile()) {
          const relInside = full.slice(absRoot.length + 1).replace(/\\/g, "/");
          const relPath = prefix ? `${prefix}/${relInside}` : relInside;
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
    visit(absRoot);
  };

  walk(paths.root, "");
  walk(paths.runtimeRoot, "runtime");
  files.sort((a, b) => a.path.localeCompare(b.path));
  return {
    root: paths.root,
    runtime_root: paths.runtimeRoot,
    relative_root: `team/${paths.teamId}`,
    files: files.slice(0, limit),
    total: files.length,
    truncated: files.length > limit,
  };
}

/**
 * Read text content of a File system entry under config or `runtime/`.
 * Safe against directory traversal. Secret files are blocked.
 */
export function readOrgConfigFile(relPath: string): { path: string; size: number; content: string } {
  const { safeRel, full } = resolveOrgFilePath(relPath);
  if (isBlockedOrgPreviewPath(safeRel)) {
    throw new Error(`Preview blocked for secret file: ${safeRel}`);
  }
  if (!existsSync(full) || !statSync(full).isFile()) {
    throw new Error(`File not found: ${safeRel}`);
  }
  const st = statSync(full);
  if (st.size > 500_000) {
    throw new Error(`File is too large to preview (${st.size} bytes). Max 500KB.`);
  }
  return { path: safeRel, size: st.size, content: readFileSync(full, "utf8") };
}

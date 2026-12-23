import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join, normalize, resolve } from "node:path";
import { rewriteLoopbackForDocker } from "./local-backends.js";
import { readSecretJson, writeSecretJson } from "./secrets-store.js";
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
  listCatalogPluginCredentialFiles,
  listCatalogPluginSecretMeta,
  PLATFORM_SECRET_KEYS,
} from "./app-metadata.js";
import { closeTeamRuntimeDb } from "./runtime-db.js";
import {
  DEFAULT_ENABLED_PROVIDER_IDS,
  DEFAULT_PROVIDER_ID,
  getProviderDefinition,
  isModelProvider,
  listProviderRegistry,
  normalizeHarnessSelection,
  normalizeProvider,
  PROVIDER_REGISTRY,
  type ModelProvider,
  type ProviderCatalogItem,
} from "./providers.js";
import { readYamlFile, writeYamlFile } from "./yaml.js";
import type {
  TeamConfigFile,
  TeamRecord,
  TeamSummary,
  TeamSecrets,
  TeamSecretStatus,
  TeamUser,
  TeamUserRole,
  TeamSettings,
  ProviderRuntimeOverrides,
  ProviderRuntimeSettings,
} from "./types.js";

// Re-export the team settings types from the canonical contract in ./types.js.
export type {
  TeamConfigFile,
  TeamRecord,
  TeamSummary,
  TeamSecrets,
  TeamSecretStatus,
  TeamUser,
  TeamUserRole,
  TeamSettings,
  ProviderRuntimeSettings,
};

export function defaultProviderRuntimeSettings(): Record<ModelProvider, ProviderRuntimeSettings> {
  const out = {} as Record<ModelProvider, ProviderRuntimeSettings>;
  for (const entry of PROVIDER_REGISTRY) {
    out[entry.id] = { api_enabled: true, harness_enabled: true, harness: "default" };
  }
  return out;
}

export function normalizeProviderRuntimeSettings(
  provider: ModelProvider,
  input?: Partial<ProviderRuntimeSettings> | null,
): ProviderRuntimeSettings {
  return {
    api_enabled: input?.api_enabled !== false,
    harness_enabled: input?.harness_enabled !== false,
    harness: normalizeHarnessSelection(input?.harness, provider),
  };
}

export function normalizeProvidersRuntimeSettings(
  input?: ProviderRuntimeOverrides | null,
): Record<ModelProvider, ProviderRuntimeSettings> {
  const out = {} as Record<ModelProvider, ProviderRuntimeSettings>;
  for (const entry of PROVIDER_REGISTRY) {
    out[entry.id] = normalizeProviderRuntimeSettings(entry.id, input?.[entry.id]);
  }
  return out;
}

function registryDefaultBaseUrl(id: ModelProvider): string {
  const def = getProviderDefinition(id);
  return def && "defaultBaseUrl" in def ? def.defaultBaseUrl : "";
}

const DEFAULT_SETTINGS: TeamSettings = {
  default_provider: DEFAULT_PROVIDER_ID,
  enabled_providers: [...DEFAULT_ENABLED_PROVIDER_IDS],
  provider_priority: [...DEFAULT_ENABLED_PROVIDER_IDS],
  enabled_apps: [],
  enabled_skills: [],
  disabled_workflows: [],
  disabled_members: [],
  installed_apps: [],
  installed_members: [],
  installed_workflows: [],
  openai: { base_url: registryDefaultBaseUrl("openai") },
  anthropic: { base_url: registryDefaultBaseUrl("anthropic") },
  deepseek: { base_url: registryDefaultBaseUrl("deepseek") },
  local: { base_url: registryDefaultBaseUrl("local"), default_model: "" },
  providers: defaultProviderRuntimeSettings(),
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

export function readTeam(): TeamRecord {
  const team = readYamlFile<TeamRecord>(teamPaths().teamPath);
  return {
    ...team,
    // The directory name is the team id; the yaml copy can drift.
    id: teamPaths().teamId,
    settings: normalizeSettings(team.settings),
  };
}

export function listTeams(): TeamSummary[] {
  return listTeamIds().map((id) => {
    const team = readYamlFile<TeamRecord>(teamPaths(id).teamPath);
    return { id, name: team.name || id, description: team.description || "" };
  });
}

export function createTeam(input: {
  id: string;
  name: string;
  description?: string;
}): TeamRecord {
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
  const team: TeamRecord = {
    id,
    name,
    description: input.description?.trim() ?? "",
    settings: normalizeSettings({
      installed_apps: [],
      installed_members: [],
      installed_workflows: [],
    }),
  };
  writeYamlFile(paths.teamPath, team);
  return team;
}

export function getTeam(id: string): TeamRecord {
  if (!teamExists(id)) throw new Error(`Team "${id}" not found.`);
  const team = readYamlFile<TeamRecord>(teamPaths(id).teamPath);
  return {
    ...team,
    id,
    settings: normalizeSettings(team.settings),
  };
}

export function updateTeamRecord(
  id: string,
  patch: { name?: string; description?: string },
): TeamRecord {
  if (!teamExists(id)) throw new Error(`Team "${id}" not found.`);
  const paths = teamPaths(id);
  const current = getTeam(id);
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

/** Deletes team config and runtime. Cannot be undone. */
export function deleteTeam(id: string): { deleted: true; id: string } {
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

  // Keep only enabled providers, in the requested order, then append any enabled
  // providers that were not listed so every enabled provider has a position.
  const requestedPriority = Array.isArray(input?.provider_priority)
    ? input!.provider_priority.filter(isModelProvider)
    : [];
  const providerPriority = [...new Set([...requestedPriority, ...uniqueEnabled])].filter((id) =>
    uniqueEnabled.includes(id),
  );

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
  const enabled_apps = rawApps.filter((id) => appIdExists(id));
  const enabled_skills = [...new Set(rawSkills.filter((id) => skillIdExists(id)))];

  return {
    default_provider: defaultProvider,
    enabled_providers: uniqueEnabled,
    provider_priority: providerPriority,
    enabled_apps,
    enabled_skills,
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
    deepseek: {
      base_url:
        input?.deepseek?.base_url?.trim() ||
        DEFAULT_SETTINGS.deepseek?.base_url ||
        "https://api.deepseek.com/v1",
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
    providers: normalizeProvidersRuntimeSettings(input?.providers),
  };
}

export function listEnabledApps(): string[] {
  return normalizeSettings(readTeam().settings).enabled_apps;
}

export function isAppEnabled(appId: string): boolean {
  return listEnabledApps().includes(appId);
}

export function listDisabledWorkflows(): string[] {
  return normalizeSettings(readTeam().settings).disabled_workflows;
}

export function isWorkflowDisabled(workflowId: string): boolean {
  return listDisabledWorkflows().includes(workflowId);
}

export function listDisabledMembers(): string[] {
  return normalizeSettings(readTeam().settings).disabled_members;
}

export function isMemberDisabled(memberId: string): boolean {
  return listDisabledMembers().includes(memberId);
}

function readTeamRecordSafe(teamId: string): TeamRecord | null {
  const path = teamPaths(teamId).teamPath;
  if (!existsSync(path)) return null;
  try {
    return readYamlFile<TeamRecord>(path) || null;
  } catch (err) {
    console.warn(
      `[team-settings] could not read team ${teamId} config ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

/** Snapshot shared catalog packages onto this team the first time Marketplace is team-scoped. */
export function ensureInstalledPackageLists(): void {
  const path = teamPaths().teamPath;
  const team = readTeamRecordSafe(teamPaths().teamId);
  if (!team) return;
  const settings = { ...(team.settings || {}) };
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
  writeYamlFile(path, { ...team, settings });
}

/** Freeze every existing team's catalog snapshot before one team installs a new package. */
export function ensureAllTeamsInstalledPackageLists(): void {
  for (const teamId of listTeamIds()) {
    withTeam(teamId, () => ensureInstalledPackageLists());
  }
}

export function listInstalledApps(): string[] {
  ensureAllTeamsInstalledPackageLists();
  return normalizeSettings(readTeam().settings).installed_apps;
}

export function isAppInstalled(appId: string): boolean {
  return listInstalledApps().includes(appId) && existsSync(join(catalogAppsRoot, appId, "app.yaml"));
}

export function listInstalledMembers(): string[] {
  ensureAllTeamsInstalledPackageLists();
  return normalizeSettings(readTeam().settings).installed_members;
}

export function isMemberInstalled(memberId: string): boolean {
  return listInstalledMembers().includes(memberId) && existsSync(join(catalogMembersRoot, memberId, "member.yaml"));
}

export function listInstalledWorkflows(): string[] {
  ensureAllTeamsInstalledPackageLists();
  return normalizeSettings(readTeam().settings).installed_workflows;
}

export function isWorkflowInstalled(workflowId: string): boolean {
  return (
    listInstalledWorkflows().includes(workflowId) &&
    existsSync(join(catalogWorkflowsRoot, workflowId, "workflow.yaml"))
  );
}

export function setInstalledApps(ids: string[]): void {
  ensureAllTeamsInstalledPackageLists();
  updateTeam({ settings: { installed_apps: asIdList(ids) } });
}

export function setInstalledMembers(ids: string[]): void {
  ensureAllTeamsInstalledPackageLists();
  updateTeam({ settings: { installed_members: asIdList(ids) } });
}

export function setInstalledWorkflows(ids: string[]): void {
  ensureAllTeamsInstalledPackageLists();
  updateTeam({ settings: { installed_workflows: asIdList(ids) } });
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
  return normalizeSettings(readTeam().settings).enabled_skills;
}

export function isSkillEnabled(skillId: string): boolean {
  return listEnabledSkills().includes(skillId);
}

export function updateTeam(patch: {
  name?: string;
  description?: string;
  settings?: Partial<TeamSettings>;
}): TeamRecord {
  const current = readTeam();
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
    // Provider runtime toggles are nested per provider, so merge them field-by-field
    // instead of replacing the whole map.
    const mergedProviders: ProviderRuntimeOverrides = {
      ...(current.settings?.providers || {}),
    };
    if (settingsPatch.providers && typeof settingsPatch.providers === "object") {
      for (const [providerId, providerPatch] of Object.entries(settingsPatch.providers)) {
        if (!isModelProvider(providerId) || !providerPatch || typeof providerPatch !== "object") continue;
        mergedProviders[providerId] = {
          ...(mergedProviders[providerId] || {}),
          ...providerPatch,
        };
      }
    }
    current.settings = normalizeSettings({
      ...current.settings,
      ...settingsPatch,
      providers: mergedProviders,
      openai: {
        ...current.settings?.openai,
        ...settingsPatch.openai,
      },
      anthropic: {
        ...current.settings?.anthropic,
        ...settingsPatch.anthropic,
      },
      deepseek: {
        ...current.settings?.deepseek,
        ...settingsPatch.deepseek,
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

export function readTeamSecrets(): TeamSecrets {
  return readSecretJson<TeamSecrets>(teamPaths().secretsPath);
}

export function updateTeamSecrets(patch: TeamSecrets): {
  configured: TeamSecretStatus;
} {
  const current = readTeamSecrets();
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
  writeSecretJson(teamPaths().secretsPath, current);
  return { configured: getSecretStatusFrom(current) };
}

function secretOrEnv(secrets: TeamSecrets, name: string): string {
  return (secrets[name] || process.env[name]?.trim() || "").trim();
}

function getSecretStatusFrom(secrets: TeamSecrets): TeamSecretStatus {
  const status: TeamSecretStatus = {};
  const pluginMeta = listCatalogPluginSecretMeta();
  const keys = new Set<string>([...PLATFORM_SECRET_KEYS, ...pluginMeta.secretKeys]);
  for (const key of keys) {
    status[key] = Boolean(secretOrEnv(secrets, key));
  }
  for (const key of pluginMeta.publicSecretKeys) {
    status[`${key}_VALUE`] = secretOrEnv(secrets, key);
  }
  return status;
}

export function getSecretStatus(): TeamSecretStatus {
  return getSecretStatusFrom(readTeamSecrets());
}

export function resolveSecret(name: keyof TeamSecrets): string | null {
  const secrets = readTeamSecrets();
  const fromFile = secrets[name]?.trim();
  if (fromFile) return fromFile;
  const fromEnv = process.env[name]?.trim();
  return fromEnv || null;
}

export function requireSecret(name: keyof TeamSecrets): string {
  const value = resolveSecret(name);
  if (!value) {
    throw new Error(
      `${name} is not configured. Add it in Team Settings or set it in the environment.`,
    );
  }
  return value;
}

/** Per-provider runtime modes for the active team (defaults: API + harness on). */
export function getProviderRuntimeSettings(provider: ModelProvider): ProviderRuntimeSettings {
  const settings = normalizeSettings(readTeam().settings);
  return normalizeProviderRuntimeSettings(provider, settings.providers?.[provider]);
}

export function getProviderBaseUrl(provider: ModelProvider): string {
  const settings = (readTeam().settings || DEFAULT_SETTINGS) as Record<string, unknown>;
  const def = getProviderDefinition(provider);
  const configured = (settings[provider] as { base_url?: string } | undefined)?.base_url?.trim();
  const envName = def && "baseUrlEnv" in def ? def.baseUrlEnv : undefined;
  const fromEnv = envName ? process.env[envName]?.trim() : undefined;
  const fallback = def && "defaultBaseUrl" in def ? def.defaultBaseUrl : "";
  const resolved = (configured || fromEnv || fallback).replace(/\/$/, "");
  return rewriteLoopbackForDocker(resolved);
}

export function listEnabledProviders(): ModelProvider[] {
  return normalizeSettings(readTeam().settings).enabled_providers;
}

/** Enabled providers ordered by the team's configured fallback priority. */
export function listProviderPriority(): ModelProvider[] {
  return normalizeSettings(readTeam().settings).provider_priority;
}

export function getDefaultProvider(): ModelProvider {
  return normalizeSettings(readTeam().settings).default_provider;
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

/** Providers that are both enabled for the team and have credentials configured. */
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

function teamUsersPath(): string {
  return join(dirname(teamPaths().teamPath), "users.yaml");
}

function normalizeUserRole(value: unknown): TeamUserRole {
  return value === "team_admin" ? "team_admin" : "member";
}

export function listTeamUsers(): TeamUser[] {
  const path = teamUsersPath();
  if (!existsSync(path)) return [];
  const raw = readYamlFile<{ users?: Array<Partial<TeamUser>> }>(path);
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

function writeTeamUsers(users: TeamUser[]): void {
  writeYamlFile(teamUsersPath(), { users });
}

export function addTeamUser(input: {
  name?: string;
  email?: string;
  role?: string;
}): TeamUser {
  const email = String(input.email || "").trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("A valid email address is required.");
  }
  const name = String(input.name || "").trim() || email.split("@")[0];
  const role = normalizeUserRole(input.role);
  const users = listTeamUsers();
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
  const user: TeamUser = {
    id,
    name,
    email,
    role,
    created_at: new Date().toISOString(),
  };
  writeTeamUsers([...users, user]);
  return user;
}

export function updateTeamUserRole(userId: string, role: string): TeamUser {
  const users = listTeamUsers();
  const idx = users.findIndex((u) => u.id === userId);
  if (idx < 0) {
    throw new Error(`Unknown user "${userId}".`);
  }
  const updated: TeamUser = { ...users[idx], role: normalizeUserRole(role) };
  users[idx] = updated;
  writeTeamUsers(users);
  return updated;
}

export function removeTeamUser(userId: string): TeamUser[] {
  const users = listTeamUsers();
  const next = users.filter((u) => u.id !== userId);
  if (next.length === users.length) {
    throw new Error(`Unknown user "${userId}".`);
  }
  writeTeamUsers(next);
  return next;
}

/**
 * Secret-bearing files that may appear in the tree but cannot be previewed.
 * Covers core team secrets, app-declared member credential files (for example
 * `github.json` from the GitHub plugin), and generic per-member credential paths.
 */
function isBlockedTeamPreviewPath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, "/").replace(/^\.\/+/, "");
  const base = basename(normalized).toLowerCase();
  if (base === "secrets.json") return true;
  if (listCatalogPluginCredentialFiles().includes(base)) return true;
  // Any credential JSON directly under a member's runtime dir.
  if (/^runtime\/member\/[^/]+\/[^/]+\.json$/i.test(normalized)) return true;
  // Member-scoped app credentials: runtime/member/<memberId>/apps/<appId>.json
  if (/^runtime\/member\/[^/]+\/apps\/[^/]+$/i.test(normalized)) return true;
  return false;
}

/**
 * Resolve a File system path to an absolute file. Config lives under
 * `team/<id>/`; runtime under `<state root>/team/<id>/`, exposed as `runtime/…`.
 */
function resolveTeamFilePath(relPath: string): { safeRel: string; full: string; root: string } {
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
 * Runtime paths under `runtime/member/<id>/workspace` are per-member project
 * workspaces (often huge repository checkouts) with their own Workspace page.
 * They are excluded from the team File system listing so team config (including
 * workflows) is never crowded out by workspace noise.
 */
function isExcludedTeamRuntimePath(relInside: string): boolean {
  return /^member\/[^/]+\/workspace(?:\/|$)/.test(relInside);
}

/**
 * Lists team File system entries: committed config under `team/<id>/` plus
 * runtime state under `<state root>/team/<id>/` (shown with a `runtime/` prefix).
 * Member workspaces (`runtime/member/<id>/workspace/`) are excluded, and config
 * files are always listed before runtime files so they are never truncated.
 * Credential files are omitted from the listing and cannot be opened via
 * `readTeamConfigFile`.
 */
export function listTeamConfigFiles(
  limit = 2000,
  query = "",
): {
  root: string;
  runtime_root: string;
  relative_root: string;
  files: TeamConfigFile[];
  total: number;
  truncated: boolean;
} {
  const paths = teamPaths();
  const needle = query.trim().toLowerCase();
  const configFiles: TeamConfigFile[] = [];
  const runtimeFiles: TeamConfigFile[] = [];

  const walk = (absRoot: string, prefix: string, out: TeamConfigFile[]) => {
    if (!existsSync(absRoot)) return;
    const visit = (dir: string, relDir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith(".")) continue;
        const full = join(dir, entry.name);
        const relInside = relDir ? `${relDir}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          if (prefix === "runtime" && isExcludedTeamRuntimePath(relInside)) continue;
          visit(full, relInside);
        } else if (entry.isFile()) {
          const relPath = prefix ? `${prefix}/${relInside}` : relInside;
          // Never list credential files (neither name nor metadata) in the Files UI/API.
          if (isBlockedTeamPreviewPath(relPath)) continue;
          if (needle && !relPath.toLowerCase().includes(needle)) continue;
          const st = statSync(full);
          out.push({
            path: relPath,
            size: st.size,
            modified_at: st.mtime.toISOString(),
          });
        }
      }
    };
    visit(absRoot, "");
  };

  walk(paths.root, "", configFiles);
  walk(paths.runtimeRoot, "runtime", runtimeFiles);
  configFiles.sort((a, b) => a.path.localeCompare(b.path));
  runtimeFiles.sort((a, b) => a.path.localeCompare(b.path));
  const files = [...configFiles, ...runtimeFiles];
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
export function readTeamConfigFile(relPath: string): { path: string; size: number; content: string } {
  const { safeRel, full } = resolveTeamFilePath(relPath);
  if (isBlockedTeamPreviewPath(safeRel)) {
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

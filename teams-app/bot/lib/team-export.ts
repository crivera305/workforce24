import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { assertNoSecretsInConfig } from "./app-credentials.js";
import { isKnownWorkflowStepType, listCatalogPluginCredentialFiles } from "./app-metadata.js";
import { loadedCatalogAppPlugins } from "./app-registry.js";
import {
  catalogAppsRoot,
  catalogMembersRoot,
  catalogSkillsRoot,
  catalogWorkflowsRoot,
  currentTeamId,
  teamExists,
  teamIdPattern,
  teamPaths,
  teamRoot,
  withTeam,
} from "./paths.js";
import { listProviderRegistry } from "./providers.js";
import { TEAM_SCHEMA_VERSION } from "./types.js";
import { createZip, readZip } from "./zip-archive.js";
import { readYamlFile } from "./yaml.js";
import { dump, load as loadYaml } from "js-yaml";

export const TEAM_EXPORT_FORMAT = "teams-app/team-export";
export const TEAM_EXPORT_VERSION = 1;
export { TEAM_SCHEMA_VERSION };

const MANIFEST_NAME = "manifest.json";
const ALLOWED_FILES = new Set(["team.yaml", "schedules.yaml"]);
const ALLOWED_DIRS = ["member/", "workflows/", "apps/", "skills/", "policies/"] as const;
/**
 * Dead legacy artifact from an earlier layout. Portal memberships live in the
 * platform account store (`<state root>/auth/users.json`); `users.yaml` is
 * never exported and ignored when importing older zips.
 */
const LEGACY_IGNORED_FILES = new Set(["users.yaml"]);

const TEXT_EXTENSIONS = new Set([
  ".yaml",
  ".yml",
  ".md",
  ".json",
  ".txt",
  ".ts",
  ".js",
  ".mjs",
  ".css",
  ".html",
  ".xml",
  ".csv",
  ".sh",
]);

export type TeamExportDependencyKind = "app" | "member" | "workflow" | "skill";
export type TeamExportMissingKind = TeamExportDependencyKind | "workflow_step";

/** One pinned dependency in the export lock (`manifest.json` → `lock`). */
export type TeamExportLockEntry = {
  kind: TeamExportDependencyKind;
  id: string;
  version: string | null;
  /** SHA-256 over the package's sorted relative paths and file contents. */
  sha256: string | null;
  source: "catalog" | "team" | "missing";
};

export type TeamExportRequiredSecret = {
  key: string;
  kind: "app" | "provider";
  app?: string;
  provider?: string;
};

export type TeamExportRequiredMembership = {
  role: string;
  min: number;
};

export type TeamExportMissingDependency = {
  kind: TeamExportMissingKind;
  id: string;
  reason: string;
};

export type TeamExportManifest = {
  format: typeof TEAM_EXPORT_FORMAT;
  version: number;
  schema_version: number;
  exported_at: string;
  team_id: string;
  name: string;
  description: string;
  files: string[];
  lock: TeamExportLockEntry[];
  required_secrets: TeamExportRequiredSecret[];
  required_memberships: TeamExportRequiredMembership[];
};

export type TeamExportInspection = {
  manifest: TeamExportManifest;
  team_id: string;
  name: string;
  description: string;
  schema_version: number;
  file_count: number;
  files: string[];
  members: string[];
  workflows: string[];
  lock: TeamExportLockEntry[];
  required_secrets: TeamExportRequiredSecret[];
  required_memberships: TeamExportRequiredMembership[];
  missing_dependencies: TeamExportMissingDependency[];
  preflight_ok: boolean;
  exists: boolean;
};

export type TeamImportOptions = {
  /** Import under a different team id than the manifest default. */
  teamId?: string;
  /** Replace an existing team's configuration (runtime state is preserved). */
  overwrite?: boolean;
};

export type TeamImportResult = {
  action: "created" | "replaced";
  team_id: string;
  name: string;
  description: string;
  schema_version: number;
  file_count: number;
  files: string[];
  members: string[];
  workflows: string[];
  lock: TeamExportLockEntry[];
  required_secrets: TeamExportRequiredSecret[];
  required_memberships: TeamExportRequiredMembership[];
};

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function blockedBaseNames(): Set<string> {
  const blocked = new Set<string>(["secrets.json", ".ds_store"]);
  try {
    for (const name of listCatalogPluginCredentialFiles()) {
      if (name) blocked.add(name.toLowerCase());
    }
  } catch {
    // Metadata may be empty before plugins load; defaults still guard secrets.json.
  }
  return blocked;
}

function isBlockedRelPath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, "/");
  const base = basename(normalized).toLowerCase();
  if (base.startsWith(".")) return true;
  if (blockedBaseNames().has(base)) return true;
  if (normalized === "runtime" || normalized.startsWith("runtime/")) return true;
  return false;
}

function isTextFile(relPath: string): boolean {
  const lower = relPath.toLowerCase();
  for (const ext of TEXT_EXTENSIONS) {
    if (lower.endsWith(ext)) return true;
  }
  return false;
}

function scanForSecrets(relPath: string, content: string): void {
  try {
    assertNoSecretsInConfig(content, `team export (${relPath})`);
  } catch (err) {
    throw new Error(`Team export refused: ${relPath} contains a credential. ${errorMessage(err)}`);
  }
}

function isLegacyIgnoredRelPath(relPath: string): boolean {
  return LEGACY_IGNORED_FILES.has(relPath.replace(/\\/g, "/"));
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value
        .map((item) => (typeof item === "string" ? item.trim() : ""))
        .filter(Boolean),
    ),
  ];
}

function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function hashFileMap(prefix: string, files: Record<string, Buffer>): string {
  const hash = createHash("sha256");
  for (const rel of Object.keys(files).filter((name) => name.startsWith(prefix)).sort()) {
    hash.update(rel.slice(prefix.length));
    hash.update("\0");
    hash.update(files[rel]);
    hash.update("\0");
  }
  return hash.digest("hex");
}

function hashDirectory(root: string): string | null {
  if (!existsSync(root) || !statSync(root).isDirectory()) return null;
  const hash = createHash("sha256");
  const visit = (dir: string, relPrefix: string): void => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (entry.name === "node_modules" || entry.name === ".DS_Store") continue;
      const abs = join(dir, entry.name);
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        visit(abs, rel);
        continue;
      }
      if (!entry.isFile()) continue;
      hash.update(rel);
      hash.update("\0");
      hash.update(readFileSync(abs));
      hash.update("\0");
    }
  };
  visit(root, "");
  return hash.digest("hex");
}

function parseYamlObject(data: Buffer | undefined): Record<string, unknown> | null {
  if (!data) return null;
  try {
    const loaded = loadYaml(data.toString("utf8"));
    return loaded && typeof loaded === "object" && !Array.isArray(loaded)
      ? (loaded as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function packageVersion(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = (value as Record<string, unknown>).version;
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  if (typeof raw === "number" && Number.isFinite(raw)) return String(raw);
  return null;
}

function teamSettingsFrom(teamYaml: Record<string, unknown> | null): Record<string, unknown> {
  const raw = teamYaml?.settings;
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

const DEPENDENCY_META: Record<
  TeamExportDependencyKind,
  {
    marker: string;
    catalogRoot: string;
    localPrefix: string;
    localMarkerRegex: RegExp;
  }
> = {
  app: {
    marker: "app.yaml",
    catalogRoot: catalogAppsRoot,
    localPrefix: "apps/",
    localMarkerRegex: /^apps\/([^/]+)\/app\.yaml$/,
  },
  member: {
    marker: "member.yaml",
    catalogRoot: catalogMembersRoot,
    localPrefix: "member/",
    localMarkerRegex: /^member\/([^/]+)\/member\.yaml$/,
  },
  workflow: {
    marker: "workflow.yaml",
    catalogRoot: catalogWorkflowsRoot,
    localPrefix: "workflows/",
    localMarkerRegex: /^workflows\/([^/]+)\/workflow\.yaml$/,
  },
  skill: {
    marker: "skill.yaml",
    catalogRoot: catalogSkillsRoot,
    localPrefix: "skills/",
    localMarkerRegex: /^skills\/([^/]+)\/skill\.yaml$/,
  },
};

function localPackageIds(
  files: Record<string, Buffer>,
  kind: TeamExportDependencyKind,
): string[] {
  const meta = DEPENDENCY_META[kind];
  const ids: string[] = [];
  for (const rel of Object.keys(files)) {
    const match = meta.localMarkerRegex.exec(rel);
    if (match) ids.push(match[1]);
  }
  return ids;
}

function buildDependencyLock(
  files: Record<string, Buffer>,
  teamYaml: Record<string, unknown> | null,
): TeamExportLockEntry[] {
  const settings = teamSettingsFrom(teamYaml);
  const requested: Record<TeamExportDependencyKind, string[]> = {
    app: [
      ...stringList(settings.installed_apps),
      ...stringList(settings.enabled_apps),
      ...localPackageIds(files, "app"),
    ],
    member: [...stringList(settings.installed_members), ...localPackageIds(files, "member")],
    workflow: [
      ...stringList(settings.installed_workflows),
      ...localPackageIds(files, "workflow"),
    ],
    skill: [...stringList(settings.enabled_skills), ...localPackageIds(files, "skill")],
  };
  const lock: TeamExportLockEntry[] = [];
  for (const kind of ["app", "member", "workflow", "skill"] as TeamExportDependencyKind[]) {
    for (const id of [...new Set(requested[kind])].sort((a, b) => a.localeCompare(b))) {
      const meta = DEPENDENCY_META[kind];
      const catalogMarker = join(meta.catalogRoot, id, meta.marker);
      const localMarker = `${meta.localPrefix}${id}/${meta.marker}`;
      if (existsSync(catalogMarker)) {
        let version: string | null = null;
        try {
          version = packageVersion(readYamlFile<unknown>(catalogMarker));
        } catch {
          version = null;
        }
        lock.push({
          kind,
          id,
          version,
          sha256: hashDirectory(join(meta.catalogRoot, id)),
          source: "catalog",
        });
        continue;
      }
      if (files[localMarker]) {
        lock.push({
          kind,
          id,
          version: packageVersion(parseYamlObject(files[localMarker])),
          sha256: hashFileMap(`${meta.localPrefix}${id}/`, files),
          source: "team",
        });
        continue;
      }
      lock.push({ kind, id, version: null, sha256: null, source: "missing" });
    }
  }
  return lock;
}

function buildRequiredSecrets(
  files: Record<string, Buffer>,
  teamYaml: Record<string, unknown> | null,
): TeamExportRequiredSecret[] {
  const settings = teamSettingsFrom(teamYaml);
  const appIds = new Set<string>(stringList(settings.enabled_apps));
  for (const rel of Object.keys(files)) {
    const assigned = /^member\/[^/]+\/assigned-apps\/([^/]+)\.yaml$/.exec(rel);
    if (assigned) appIds.add(assigned[1]);
  }
  for (const rel of Object.keys(files)) {
    if (!/^member\/[^/]+\/member\.yaml$/.test(rel)) continue;
    const parsed = parseYamlObject(files[rel]);
    for (const appId of stringList(parsed?.apps)) appIds.add(appId);
  }

  const plugins = loadedCatalogAppPlugins();
  const pluginById = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  const out: TeamExportRequiredSecret[] = [];
  const seen = new Set<string>();
  const add = (entry: TeamExportRequiredSecret) => {
    const key = `${entry.kind}:${entry.key}:${entry.app ?? entry.provider ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(entry);
  };
  for (const appId of [...appIds].sort((a, b) => a.localeCompare(b))) {
    const plugin = pluginById.get(appId);
    for (const key of plugin?.secretKeys ?? []) {
      add({ key, kind: "app", app: appId });
    }
  }
  const enabledProviders = new Set(stringList(settings.enabled_providers));
  for (const provider of listProviderRegistry()) {
    if (!provider.requires_secret || !enabledProviders.has(provider.id)) continue;
    add({ key: provider.secret, kind: "provider", provider: provider.id });
  }
  return out.sort(
    (a, b) =>
      a.key.localeCompare(b.key) ||
      a.kind.localeCompare(b.kind) ||
      (a.app ?? a.provider ?? "").localeCompare(b.app ?? b.provider ?? ""),
  );
}

function buildRequiredMemberships(
  teamYaml: Record<string, unknown> | null,
): TeamExportRequiredMembership[] {
  const raw = teamYaml?.memberships;
  const out: TeamExportRequiredMembership[] = [];
  const seen = new Set<string>();
  const add = (role: string, min: number) => {
    if (!role || seen.has(role)) return;
    seen.add(role);
    out.push({ role, min: Math.max(0, Math.floor(min)) });
  };
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string" && item.trim()) {
        add(item.trim(), 1);
        continue;
      }
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const row = item as Record<string, unknown>;
      const role = typeof row.role === "string" ? row.role.trim() : "";
      if (!role) continue;
      const minRaw = typeof row.min === "number" && Number.isFinite(row.min) ? row.min : 1;
      add(role, minRaw);
    }
  }
  if (out.length === 0) out.push({ role: "team_admin", min: 1 });
  return out;
}

function walkConfigFiles(root: string, prefix = ""): Record<string, Buffer> {
  const files: Record<string, Buffer> = {};
  if (!existsSync(root)) return files;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    if (entry.name === "node_modules") continue;
    const abs = join(root, entry.name);
    const rel = prefix ? `${prefix}${entry.name}` : entry.name;
    if (isBlockedRelPath(rel)) continue;
    if (isLegacyIgnoredRelPath(rel)) continue;
    if (entry.isDirectory()) {
      Object.assign(files, walkConfigFiles(abs, `${rel}/`));
    } else if (entry.isFile()) {
      files[rel] = readFileSync(abs);
    }
  }
  return files;
}

function readTeamIdentity(teamId: string): { name: string; description: string } {
  return withTeam(teamId, () => {
    const path = teamPaths(teamId).teamPath;
    if (!existsSync(path)) return { name: teamId, description: "" };
    const team = readYamlFile<{ name?: string; description?: string }>(path) || {};
    return {
      name: typeof team.name === "string" && team.name.trim() ? team.name.trim() : teamId,
      description: typeof team.description === "string" ? team.description : "",
    };
  });
}

function collectMemberAndWorkflowIds(files: Record<string, Buffer>): {
  members: string[];
  workflows: string[];
} {
  const members = new Set<string>();
  const workflows = new Set<string>();
  for (const rel of Object.keys(files)) {
    const memberMatch = /^member\/([^/]+)\/member\.yaml$/.exec(rel);
    if (memberMatch) members.add(memberMatch[1]);
    const workflowMatch = /^workflows\/([^/]+)\/workflow\.yaml$/.exec(rel);
    if (workflowMatch) workflows.add(workflowMatch[1]);
  }
  return {
    members: [...members].sort((a, b) => a.localeCompare(b)),
    workflows: [...workflows].sort((a, b) => a.localeCompare(b)),
  };
}

/**
 * Build a portable zip of a team's configuration under `<team config root>/<id>/`.
 * Runtime state (secrets, chats, logs, executions) is never included, and the
 * export fails closed if any file contains a literal credential.
 */
export function exportTeamZip(teamId: string = currentTeamId()): Buffer {
  if (!teamIdPattern.test(teamId)) throw new Error(`Invalid team id "${teamId}".`);
  if (!teamExists(teamId)) throw new Error(`Team "${teamId}" not found.`);

  return withTeam(teamId, () => {
    const paths = teamPaths(teamId);
    const files = walkConfigFiles(paths.root);
    if (!files["team.yaml"]) throw new Error(`Team "${teamId}" is missing team.yaml.`);

    for (const [rel, data] of Object.entries(files)) {
      if (!isTextFile(rel)) continue;
      scanForSecrets(rel, data.toString("utf8"));
    }

    const identity = readTeamIdentity(teamId);
    const teamYaml = parseYamlObject(files["team.yaml"]);
    const manifest: TeamExportManifest = {
      format: TEAM_EXPORT_FORMAT,
      version: TEAM_EXPORT_VERSION,
      schema_version: TEAM_SCHEMA_VERSION,
      exported_at: new Date().toISOString(),
      team_id: teamId,
      name: identity.name,
      description: identity.description,
      files: Object.keys(files).sort((a, b) => a.localeCompare(b)),
      lock: buildDependencyLock(files, teamYaml),
      required_secrets: buildRequiredSecrets(files, teamYaml),
      required_memberships: buildRequiredMemberships(teamYaml),
    };

    return createZip({
      [MANIFEST_NAME]: `${JSON.stringify(manifest, null, 2)}\n`,
      ...files,
    });
  });
}

function parseLock(raw: unknown): TeamExportLockEntry[] {
  if (!Array.isArray(raw)) return [];
  const kinds = new Set<TeamExportDependencyKind>(["app", "member", "workflow", "skill"]);
  const out: TeamExportLockEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("Zip manifest has an invalid lock entry.");
    }
    const row = item as Record<string, unknown>;
    const kind = typeof row.kind === "string" ? row.kind : "";
    const id = typeof row.id === "string" ? row.id.trim() : "";
    if (!kinds.has(kind as TeamExportDependencyKind) || !id) {
      throw new Error("Zip manifest has an invalid lock entry.");
    }
    const source =
      row.source === "catalog" || row.source === "team" || row.source === "missing"
        ? row.source
        : "missing";
    out.push({
      kind: kind as TeamExportDependencyKind,
      id,
      version:
        typeof row.version === "string"
          ? row.version
          : row.version === null || row.version === undefined
            ? null
            : String(row.version),
      sha256: typeof row.sha256 === "string" ? row.sha256 : null,
      source,
    });
  }
  return out;
}

function parseRequiredSecrets(raw: unknown): TeamExportRequiredSecret[] {
  if (!Array.isArray(raw)) return [];
  const out: TeamExportRequiredSecret[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    const key = typeof row.key === "string" ? row.key.trim() : "";
    const kind = row.kind === "provider" ? "provider" : row.kind === "app" ? "app" : null;
    if (!key || !kind) continue;
    const entry: TeamExportRequiredSecret = { key, kind };
    if (typeof row.app === "string" && row.app.trim()) entry.app = row.app.trim();
    if (typeof row.provider === "string" && row.provider.trim()) {
      entry.provider = row.provider.trim();
    }
    out.push(entry);
  }
  return out;
}

function parseRequiredMemberships(raw: unknown): TeamExportRequiredMembership[] {
  if (!Array.isArray(raw)) return [];
  const out: TeamExportRequiredMembership[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) {
      out.push({ role: item.trim(), min: 1 });
      continue;
    }
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    const role = typeof row.role === "string" ? row.role.trim() : "";
    if (!role) continue;
    const min = typeof row.min === "number" && Number.isFinite(row.min) ? Math.max(0, Math.floor(row.min)) : 1;
    out.push({ role, min });
  }
  return out;
}

function parseManifest(entries: Record<string, Buffer>): TeamExportManifest {
  const raw = entries[MANIFEST_NAME];
  if (!raw) throw new Error("Zip is not a team export (missing manifest.json).");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new Error("Zip manifest.json is not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Zip manifest.json must be an object.");
  }
  const manifest = parsed as Partial<TeamExportManifest>;
  if (manifest.format !== TEAM_EXPORT_FORMAT) {
    throw new Error(`Unsupported team export format "${String(manifest.format ?? "")}".`);
  }
  if (manifest.version !== TEAM_EXPORT_VERSION) {
    throw new Error(`Unsupported team export version "${String(manifest.version ?? "")}".`);
  }
  const schemaVersion =
    manifest.schema_version === undefined || manifest.schema_version === null
      ? TEAM_SCHEMA_VERSION
      : manifest.schema_version;
  if (
    typeof schemaVersion !== "number" ||
    !Number.isInteger(schemaVersion) ||
    schemaVersion < 1
  ) {
    throw new Error(`Zip manifest schema_version "${String(schemaVersion)}" is invalid.`);
  }
  if (schemaVersion > TEAM_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported team schema version "${schemaVersion}" (this instance supports ${TEAM_SCHEMA_VERSION}).`,
    );
  }
  const teamId = typeof manifest.team_id === "string" ? manifest.team_id.trim() : "";
  if (!teamIdPattern.test(teamId)) {
    throw new Error(`Zip manifest team_id "${String(manifest.team_id ?? "")}" is invalid.`);
  }
  return {
    format: TEAM_EXPORT_FORMAT,
    version: TEAM_EXPORT_VERSION,
    schema_version: schemaVersion,
    exported_at: typeof manifest.exported_at === "string" ? manifest.exported_at : "",
    team_id: teamId,
    name: typeof manifest.name === "string" && manifest.name.trim() ? manifest.name.trim() : teamId,
    description: typeof manifest.description === "string" ? manifest.description : "",
    files: Array.isArray(manifest.files) ? manifest.files.map(String) : [],
    lock: parseLock(manifest.lock),
    required_secrets: parseRequiredSecrets(manifest.required_secrets),
    required_memberships: parseRequiredMemberships(manifest.required_memberships),
  };
}

function validateEntryPath(relPath: string): void {
  if (isBlockedRelPath(relPath)) {
    throw new Error(`Zip entry "${relPath}" is not allowed in a team export.`);
  }
  if (ALLOWED_FILES.has(relPath)) return;
  if (!ALLOWED_DIRS.some((dir) => relPath.startsWith(dir))) {
    throw new Error(`Zip entry "${relPath}" is outside the team configuration layout.`);
  }
  const parts = relPath.split("/");
  if (parts.length < 2 || parts.some((part) => !part || part === "." || part === "..")) {
    throw new Error(`Zip entry "${relPath}" has an invalid path.`);
  }
  if (parts[0] === "member" && parts.length > 2 && !teamIdPattern.test(parts[1])) {
    throw new Error(`Zip member folder "${parts[1]}" is invalid.`);
  }
  if (parts[0] === "workflows" && parts.length > 2 && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(parts[1])) {
    throw new Error(`Zip workflow folder "${parts[1]}" is invalid.`);
  }
}

function collectMissingDependencies(
  manifest: TeamExportManifest,
  files: Record<string, Buffer>,
  teamYaml: Record<string, unknown>,
): TeamExportMissingDependency[] {
  const settings = teamSettingsFrom(teamYaml);
  const { members: memberIds, workflows: workflowIds } = collectMemberAndWorkflowIds(files);
  const installedMembers = stringList(settings.installed_members);
  const installedWorkflows = stringList(settings.installed_workflows);
  const knownMemberIds = new Set([
    ...memberIds,
    ...installedMembers,
    ...localPackageIds(files, "member"),
  ]);
  const knownWorkflowIds = new Set([
    ...workflowIds,
    ...installedWorkflows,
    ...localPackageIds(files, "workflow"),
  ]);

  const missing: TeamExportMissingDependency[] = [];
  const seen = new Set<string>();
  const add = (kind: TeamExportMissingKind, id: string, reason: string) => {
    const key = `${kind}:${id}`;
    if (seen.has(key)) return;
    seen.add(key);
    missing.push({ kind, id, reason });
  };

  for (const entry of manifest.lock) {
    const meta = DEPENDENCY_META[entry.kind];
    const localMarker = `${meta.localPrefix}${entry.id}/${meta.marker}`;
    const localPresent = Boolean(files[localMarker]);
    const catalogPresent = existsSync(join(meta.catalogRoot, entry.id, meta.marker));
    if (entry.source === "team" && !localPresent) {
      add(entry.kind, entry.id, "package files are missing from the archive");
    } else if (entry.source === "missing" || (!localPresent && !catalogPresent)) {
      add(
        entry.kind,
        entry.id,
        entry.source === "missing"
          ? "not installed when the team was exported"
          : "package not installed in this instance",
      );
    }
  }

  const stepTypesKnown = loadedCatalogAppPlugins().length > 0;
  for (const [rel, data] of Object.entries(files)) {
    const workflowMatch = /^workflows\/([^/]+)\/workflow\.yaml$/.exec(rel);
    if (workflowMatch) {
      const workflowId = workflowMatch[1];
      const parsed = parseYamlObject(data);
      if (!parsed) continue;
      for (const memberId of stringList(parsed.members)) {
        if (!knownMemberIds.has(memberId)) {
          add("member", memberId, `referenced by workflow "${workflowId}" members`);
        }
      }
      if (stepTypesKnown && Array.isArray(parsed.steps)) {
        for (const rawStep of parsed.steps) {
          if (!rawStep || typeof rawStep !== "object" || Array.isArray(rawStep)) continue;
          const stepType = (rawStep as Record<string, unknown>).type;
          if (typeof stepType !== "string" || !stepType.trim()) continue;
          if (!isKnownWorkflowStepType(stepType.trim())) {
            add(
              "workflow_step",
              stepType.trim(),
              `workflow "${workflowId}" uses an unregistered step type`,
            );
          }
        }
      }
      continue;
    }
    const permissionMatch = /^member\/([^/]+)\/permissions\.yaml$/.exec(rel);
    if (permissionMatch) {
      const memberId = permissionMatch[1];
      const parsed = parseYamlObject(data);
      if (!parsed) continue;
      for (const workflowId of stringList(parsed.workflows)) {
        if (!knownWorkflowIds.has(workflowId)) {
          add("workflow", workflowId, `referenced by member "${memberId}" permissions`);
        }
      }
    }
  }

  if (files["schedules.yaml"]) {
    try {
      const parsed = loadYaml(files["schedules.yaml"].toString("utf8"));
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>).schedules
          : null;
      if (Array.isArray(list)) {
        for (const rawSchedule of list) {
          if (!rawSchedule || typeof rawSchedule !== "object" || Array.isArray(rawSchedule)) {
            continue;
          }
          const schedule = rawSchedule as Record<string, unknown>;
          const scheduleId = typeof schedule.id === "string" ? schedule.id : "schedule";
          const memberId = typeof schedule.member_id === "string" ? schedule.member_id.trim() : "";
          const workflowId =
            typeof schedule.workflow_id === "string" ? schedule.workflow_id.trim() : "";
          if (memberId && !knownMemberIds.has(memberId)) {
            add("member", memberId, `referenced by schedule "${scheduleId}"`);
          }
          if (workflowId && !knownWorkflowIds.has(workflowId)) {
            add("workflow", workflowId, `referenced by schedule "${scheduleId}"`);
          }
        }
      }
    } catch {
      // Invalid schedules are handled by the schedules parser on load.
    }
  }

  return missing;
}

/**
 * Validate a team export zip without writing anything.
 * Throws with a user-facing message on malformed archives, blocked paths,
 * missing team.yaml, or credentials inside shareable config.
 */
export function inspectTeamZip(zip: Buffer): TeamExportInspection {
  const entries = readZip(zip);
  const manifest = parseManifest(entries);

  const files: Record<string, Buffer> = {};
  for (const [rel, data] of Object.entries(entries)) {
    if (rel === MANIFEST_NAME) continue;
    if (isLegacyIgnoredRelPath(rel)) continue;
    validateEntryPath(rel);
    files[rel] = data;
  }
  if (!files["team.yaml"]) {
    throw new Error("Zip is missing team.yaml at its root.");
  }

  for (const [rel, data] of Object.entries(files)) {
    if (!isTextFile(rel)) continue;
    try {
      assertNoSecretsInConfig(data.toString("utf8"), `team import (${rel})`);
    } catch (err) {
      throw new Error(`Team import refused: ${rel} contains a credential. ${errorMessage(err)}`);
    }
  }

  let teamYaml: Record<string, unknown>;
  try {
    const loaded = loadYaml(files["team.yaml"].toString("utf8"));
    if (!loaded || typeof loaded !== "object" || Array.isArray(loaded)) {
      throw new Error("team.yaml must be a mapping.");
    }
    teamYaml = loaded as Record<string, unknown>;
  } catch (err) {
    if (err instanceof Error && err.message === "team.yaml must be a mapping.") throw err;
    throw new Error(`Zip team.yaml is not valid YAML: ${errorMessage(err)}`);
  }

  const memberIds = collectMemberAndWorkflowIds(files);
  for (const memberId of memberIds.members) {
    if (!teamIdPattern.test(memberId)) {
      throw new Error(`Zip member id "${memberId}" is invalid.`);
    }
  }
  for (const workflowId of memberIds.workflows) {
    if (!teamIdPattern.test(workflowId)) {
      throw new Error(`Zip workflow id "${workflowId}" is invalid.`);
    }
  }

  const name =
    typeof teamYaml.name === "string" && teamYaml.name.trim() ? teamYaml.name.trim() : manifest.name;
  const description =
    typeof teamYaml.description === "string" ? teamYaml.description : manifest.description;
  const missingDependencies = collectMissingDependencies(manifest, files, teamYaml);

  return {
    manifest,
    team_id: manifest.team_id,
    name,
    description,
    schema_version: manifest.schema_version,
    file_count: Object.keys(files).length,
    files: Object.keys(files).sort((a, b) => a.localeCompare(b)),
    members: memberIds.members,
    workflows: memberIds.workflows,
    lock: manifest.lock,
    required_secrets: manifest.required_secrets,
    required_memberships: manifest.required_memberships,
    missing_dependencies: missingDependencies,
    preflight_ok: missingDependencies.length === 0,
    exists: teamExists(manifest.team_id),
  };
}

/**
 * Import a team export zip into `team/<id>/`.
 * - Creates a new team by default; refuses to clobber an existing team unless
 *   `overwrite` is true.
 * - Replaces only team configuration. Runtime state under the state root
 *   (secrets, chats, logs, executions) is never touched.
 */
export function importTeamZip(zip: Buffer, options: TeamImportOptions = {}): TeamImportResult {
  const inspection = inspectTeamZip(zip);
  if (inspection.missing_dependencies.length > 0) {
    const summary = inspection.missing_dependencies
      .map((dep) => `${dep.kind}:${dep.id}`)
      .join(", ");
    throw new Error(
      `Team import blocked by preflight: missing dependencies (${summary}). Install the required packages and retry.`,
    );
  }
  const entries = readZip(zip);

  const targetId = (options.teamId?.trim() || inspection.team_id).trim();
  if (!teamIdPattern.test(targetId)) {
    throw new Error(`Invalid team id "${targetId}". Use lowercase letters, numbers, and hyphens.`);
  }
  const existed = teamExists(targetId);
  if (existed && !options.overwrite) {
    throw new Error(
      `Team "${targetId}" already exists. Import under a different team id or enable overwrite to replace its configuration.`,
    );
  }

  const parent = teamRoot;
  const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const staging = join(parent, `.import-${targetId}-${suffix}`);
  const backup = join(parent, `.import-backup-${targetId}-${suffix}`);
  const dest = teamPaths(targetId).root;

  mkdirSync(staging, { recursive: true });
  try {
    for (const [rel, data] of Object.entries(entries)) {
      if (rel === MANIFEST_NAME) continue;
      if (isLegacyIgnoredRelPath(rel)) continue;
      if (rel === "team.yaml") {
        const parsed = (loadYaml(data.toString("utf8")) as Record<string, unknown>) || {};
        const body = dump(
          { ...parsed, id: targetId, schema_version: TEAM_SCHEMA_VERSION },
          { lineWidth: 100, noRefs: true },
        );
        const target = join(staging, rel);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, body, "utf8");
        continue;
      }
      const target = resolve(staging, rel);
      if (!target.startsWith(staging)) throw new Error(`Unsafe zip entry "${rel}".`);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, data);
    }

    // Ensure runtime directories exist for the imported team; never copy runtime state.
    const targetPaths = teamPaths(targetId);
    mkdirSync(join(targetPaths.runtimeRoot, "member"), { recursive: true });
    mkdirSync(targetPaths.executionsRoot, { recursive: true });

    if (existed) {
      renameSync(dest, backup);
      try {
        renameSync(staging, dest);
      } catch (err) {
        if (existsSync(backup) && !existsSync(dest)) renameSync(backup, dest);
        throw err;
      }
      rmSync(backup, { recursive: true, force: true });
    } else {
      renameSync(staging, dest);
    }
  } catch (err) {
    if (existsSync(staging)) rmSync(staging, { recursive: true, force: true });
    throw err;
  }

  return {
    action: existed ? "replaced" : "created",
    team_id: targetId,
    name: inspection.name,
    description: inspection.description,
    schema_version: inspection.schema_version,
    file_count: inspection.file_count,
    files: inspection.files,
    members: inspection.members,
    workflows: inspection.workflows,
    lock: inspection.lock,
    required_secrets: inspection.required_secrets,
    required_memberships: inspection.required_memberships,
  };
}

/** Byte size of an existing team's config tree (used for status display). */
export function teamConfigSizeBytes(teamId: string = currentTeamId()): number {
  const root = teamPaths(teamId).root;
  if (!existsSync(root) || !statSync(root).isDirectory()) return 0;
  let total = 0;
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) visit(abs);
      else if (entry.isFile()) total += statSync(abs).size;
    }
  };
  visit(root);
  return total;
}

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
import { listCatalogPluginCredentialFiles } from "./app-metadata.js";
import {
  currentTeamId,
  teamExists,
  teamIdPattern,
  teamPaths,
  teamRoot,
  withTeam,
} from "./paths.js";
import { createZip, readZip } from "./zip-archive.js";
import { readYamlFile } from "./yaml.js";
import { dump, load as loadYaml } from "js-yaml";

export const TEAM_EXPORT_FORMAT = "teams-app/team-export";
export const TEAM_EXPORT_VERSION = 1;

const MANIFEST_NAME = "manifest.json";
const ALLOWED_FILES = new Set(["team.yaml", "users.yaml"]);
const ALLOWED_DIRS = ["member/", "workflows/", "apps/", "skills/"] as const;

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

export type TeamExportManifest = {
  format: typeof TEAM_EXPORT_FORMAT;
  version: number;
  exported_at: string;
  team_id: string;
  name: string;
  description: string;
  files: string[];
};

export type TeamExportInspection = {
  manifest: TeamExportManifest;
  team_id: string;
  name: string;
  description: string;
  file_count: number;
  files: string[];
  members: string[];
  workflows: string[];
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
  file_count: number;
  files: string[];
  members: string[];
  workflows: string[];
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

function walkConfigFiles(root: string, prefix = ""): Record<string, Buffer> {
  const files: Record<string, Buffer> = {};
  if (!existsSync(root)) return files;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    if (entry.name === "node_modules") continue;
    const abs = join(root, entry.name);
    const rel = prefix ? `${prefix}${entry.name}` : entry.name;
    if (isBlockedRelPath(rel)) continue;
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
 * Build a portable zip of a team's committed configuration under `team/<id>/`.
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
    const manifest: TeamExportManifest = {
      format: TEAM_EXPORT_FORMAT,
      version: TEAM_EXPORT_VERSION,
      exported_at: new Date().toISOString(),
      team_id: teamId,
      name: identity.name,
      description: identity.description,
      files: Object.keys(files).sort((a, b) => a.localeCompare(b)),
    };

    return createZip({
      [MANIFEST_NAME]: `${JSON.stringify(manifest, null, 2)}\n`,
      ...files,
    });
  });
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
  const teamId = typeof manifest.team_id === "string" ? manifest.team_id.trim() : "";
  if (!teamIdPattern.test(teamId)) {
    throw new Error(`Zip manifest team_id "${String(manifest.team_id ?? "")}" is invalid.`);
  }
  return {
    format: TEAM_EXPORT_FORMAT,
    version: TEAM_EXPORT_VERSION,
    exported_at: typeof manifest.exported_at === "string" ? manifest.exported_at : "",
    team_id: teamId,
    name: typeof manifest.name === "string" && manifest.name.trim() ? manifest.name.trim() : teamId,
    description: typeof manifest.description === "string" ? manifest.description : "",
    files: Array.isArray(manifest.files) ? manifest.files.map(String) : [],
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

  return {
    manifest,
    team_id: manifest.team_id,
    name,
    description,
    file_count: Object.keys(files).length,
    files: Object.keys(files).sort((a, b) => a.localeCompare(b)),
    members: memberIds.members,
    workflows: memberIds.workflows,
    exists: teamExists(manifest.team_id),
  };
}

/**
 * Import a team export zip into `team/<id>/`.
 * - Creates a new team by default; refuses to clobber an existing team unless
 *   `overwrite` is true.
 * - Replaces only committed configuration. Runtime state under the state root
 *   (secrets, chats, logs, executions) is never touched.
 */
export function importTeamZip(zip: Buffer, options: TeamImportOptions = {}): TeamImportResult {
  const inspection = inspectTeamZip(zip);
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
      if (rel === "team.yaml") {
        const parsed = (loadYaml(data.toString("utf8")) as Record<string, unknown>) || {};
        const body = dump({ ...parsed, id: targetId }, { lineWidth: 100, noRefs: true });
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
    file_count: inspection.file_count,
    files: inspection.files,
    members: inspection.members,
    workflows: inspection.workflows,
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

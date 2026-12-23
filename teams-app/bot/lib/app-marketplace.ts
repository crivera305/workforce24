import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { validateAppPlugin } from "./app-plugin.js";
import { invalidateCatalogAppPlugins } from "./app-registry.js";
import { deleteCatalogApp, getCatalogApp, listCatalogApps } from "./catalog.js";
import { listMarketplaceAssets, packMarketplaceApp } from "./marketplace-store.js";
import { catalogAppsRoot, catalogRoot, marketplaceAppsRoot } from "./paths.js";
import {
  ensureAllTeamsInstalledPackageLists,
  isAppEnabled,
  isAppInstalled,
  listEnabledApps,
  listInstalledApps,
  setInstalledApps,
  teamHasInstalledApp,
  updateTeam,
} from "./team-settings.js";
import { readYamlFile } from "./yaml.js";
import { createZip, readZip, type ZipEntries } from "./zip-archive.js";

const APP_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const REQUIRED_FILES = ["app.yaml", "instructions.md", "plugin.ts"];

export type MarketplaceApp = {
  id: string;
  name: string;
  description: string;
  software: string[];
  tools: string[];
  procedures: string[];
  package: string;
  installed: boolean;
  enabled: boolean;
  installed_version: string | null;
  available_version: string | null;
  source: "catalog" | "marketplace";
};

export type MarketplaceAppStateResult = {
  id: string;
  installed: boolean;
  enabled: boolean;
};

export type UninstallAppResult = {
  id: string;
  deleted: true;
};

export type InstallAppZipResult = {
  id: string;
  action: "installed" | "updated";
  version: string;
  path: string;
};

function versionOf(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function walkFiles(root: string, prefix: string, files: Record<string, Buffer>): void {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.name === ".DS_Store" || entry.name === "node_modules") continue;
    const abs = join(root, entry.name);
    const rel = `${prefix}${entry.name}`;
    if (entry.isDirectory()) walkFiles(abs, `${rel}/`, files);
    else if (entry.isFile()) files[rel] = readFileSync(abs);
  }
}

export function packCatalogApp(id: string): Buffer {
  if (!APP_ID.test(id)) throw new Error(`Invalid app id "${id}".`);
  const root = join(catalogAppsRoot, id);
  if (!existsSync(join(root, "app.yaml"))) throw new Error(`Unknown app "${id}".`);
  const files: Record<string, Buffer> = {};
  walkFiles(root, `${id}/`, files);
  return createZip(files);
}

function inspectPackage(entries: ZipEntries): {
  id: string;
  version: string;
  name: string;
  description: string;
  software: string[];
  tools: string[];
  procedures: string[];
} {
  const names = Object.keys(entries);
  if (!names.length) throw new Error("Zip is empty.");
  const roots = new Set(names.map((name) => name.split("/")[0]));
  if (roots.size !== 1) throw new Error("Zip must contain one app folder.");
  const id = [...roots][0];
  if (!APP_ID.test(id)) throw new Error(`Invalid app folder "${id}".`);
  for (const file of REQUIRED_FILES) {
    if (!entries[`${id}/${file}`]) throw new Error(`Zip is missing ${id}/${file}.`);
  }
  const yaml = readYamlFromBuffer(entries[`${id}/app.yaml`]);
  const yamlId = String(yaml.id || "").trim();
  if (yamlId !== id) throw new Error(`Zip folder "${id}" must match app.yaml id "${yamlId || ""}".`);
  const version = versionOf(yaml.version);
  if (!version) throw new Error(`app.yaml for "${id}" must include a version.`);
  return {
    id,
    version,
    name: String(yaml.name || id),
    description: String(yaml.description || ""),
    software: Array.isArray(yaml.software) ? yaml.software.map(String) : [],
    tools: Array.isArray(yaml.tools) ? yaml.tools.map(String) : [],
    procedures: Array.isArray(yaml.procedures) ? yaml.procedures.map(String) : [],
  };
}

function readYamlFromBuffer(buf: Buffer): Record<string, unknown> {
  const tmp = join(tmpdir(), `app-inspect-${Date.now()}-${Math.random().toString(16).slice(2)}.yaml`);
  writeFileSync(tmp, buf);
  try {
    return readYamlFile<Record<string, unknown>>(tmp) || {};
  } finally {
    rmSync(tmp, { force: true });
  }
}

function extractEntries(entries: ZipEntries, destRoot: string): void {
  for (const [name, data] of Object.entries(entries)) {
    const target = join(destRoot, name);
    if (!target.startsWith(destRoot)) throw new Error(`Invalid zip entry "${name}".`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
  }
}

const IMPORT_SPECIFIER = /\b(?:from|import|require)\s*\(?\s*["']([^"']+)["']/g;
const CODE_FILE = /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/;

function isInsideDir(root: string, candidate: string): boolean {
  return candidate === root || candidate.startsWith(`${root}/`);
}

/**
 * Reject packages that reach into a sibling app package at runtime. An app
 * owns its own files and may import platform modules (`teams-app/bot/...`),
 * but must never import another installed or marketplace app.
 */
function assertNoCrossAppImports(stagedDir: string, finalDir: string, id: string): void {
  const ownRoot = resolve(finalDir);
  const forbiddenRoots = [resolve(catalogAppsRoot), resolve(marketplaceAppsRoot)];
  const files: string[] = [];
  const collect = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".DS_Store") continue;
      const rel = `${prefix}${entry.name}`;
      if (entry.isDirectory()) collect(join(dir, entry.name), `${rel}/`);
      else if (entry.isFile() && CODE_FILE.test(entry.name)) files.push(rel);
    }
  };
  collect(stagedDir, "");
  for (const rel of files) {
    const source = readFileSync(join(stagedDir, rel), "utf8");
    // Resolve imports as if the package already lived at its final catalog path.
    const fileDir = dirname(join(ownRoot, rel));
    for (const match of source.matchAll(IMPORT_SPECIFIER)) {
      const specifier = match[1];
      if (!specifier.startsWith(".")) continue;
      const target = resolve(fileDir, specifier);
      const insideOwn = target === ownRoot || target.startsWith(`${ownRoot}/`);
      if (!insideOwn && forbiddenRoots.some((root) => isInsideDir(root, target))) {
        throw new Error(
          `App "${id}" must not import another app package: "${specifier}" in ${id}/${rel}.`,
        );
      }
    }
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Load the staged plugin and enforce the same explicit extension contract
 * (`validateAppPlugin`) that the runtime registry enforces on boot, before the
 * package is moved into the catalog.
 */
async function validateStagedPlugin(stagedDir: string, id: string): Promise<void> {
  const pluginFile = join(stagedDir, "plugin.ts");
  if (!existsSync(pluginFile)) throw new Error(`Zip is missing ${id}/plugin.ts.`);
  const url = pathToFileURL(pluginFile);
  // Unique query bypasses Node's ESM cache so reinstalls validate the staged copy.
  url.searchParams.set("install", `${Date.now()}-${Math.random().toString(16).slice(2)}`);
  let mod: { default?: unknown };
  try {
    mod = (await import(url.href)) as { default?: unknown };
  } catch (err) {
    throw new Error(`App "${id}" plugin.ts failed to load: ${errorMessage(err)}`);
  }
  try {
    validateAppPlugin(mod?.default, id);
  } catch (err) {
    throw new Error(
      `App "${id}" plugin.ts violates the extension contract: ${errorMessage(err)}`,
    );
  }
}

export async function installAppZip(
  zip: Buffer,
  options: { update?: boolean } = {},
): Promise<InstallAppZipResult> {
  ensureAllTeamsInstalledPackageLists();
  const entries = readZip(zip);
  const meta = inspectPackage(entries);
  const dest = join(catalogAppsRoot, meta.id);
  const alreadyOnTeam = isAppInstalled(meta.id);
  const alreadyInCatalog = existsSync(join(dest, "app.yaml"));
  if (alreadyOnTeam && !options.update) {
    throw new Error(`App "${meta.id}" is already installed. Update it to replace the package.`);
  }
  if (alreadyInCatalog && !options.update) {
    const installed = new Set(listInstalledApps());
    installed.add(meta.id);
    setInstalledApps([...installed]);
    return {
      id: meta.id,
      action: "installed",
      version: meta.version,
      path: `apps/${meta.id}/`,
    };
  }
  const already = alreadyInCatalog;
  mkdirSync(catalogAppsRoot, { recursive: true });
  // Stage under `catalog/` (not `catalog/apps/`) so the staged package folder
  // sits at the same depth as `catalog/apps/<id>/`; relative imports in
  // plugin.ts then resolve exactly as they will once installed.
  const stagingRoot = join(catalogRoot, `.install-${meta.id}-${Date.now()}`);
  const backup = join(catalogAppsRoot, `.backup-${meta.id}-${Date.now()}`);
  try {
    extractEntries(entries, stagingRoot);
    const staged = join(stagingRoot, meta.id);
    assertNoCrossAppImports(staged, dest, meta.id);
    await validateStagedPlugin(staged, meta.id);
    if (already) renameSync(dest, backup);
    renameSync(staged, dest);
    if (already) rmSync(backup, { recursive: true, force: true });
  } catch (err) {
    if (already && existsSync(backup) && !existsSync(dest)) renameSync(backup, dest);
    throw err;
  } finally {
    rmSync(stagingRoot, { recursive: true, force: true });
    if (existsSync(backup) && existsSync(dest)) rmSync(backup, { recursive: true, force: true });
  }
  const installed = new Set(listInstalledApps());
  installed.add(meta.id);
  setInstalledApps([...installed]);
  invalidateCatalogAppPlugins();
  return {
    id: meta.id,
    action: already ? "updated" : "installed",
    version: meta.version,
    path: `apps/${meta.id}/`,
  };
}

export function listMarketplaceApps(): MarketplaceApp[] {
  const byId = new Map<string, MarketplaceApp>();
  for (const app of listCatalogApps()) {
    const installed = isAppInstalled(app.id);
    if (!installed) continue;
    byId.set(app.id, {
      id: app.id,
      name: app.name,
      description: app.description,
      software: app.software,
      tools: app.tools,
      procedures: app.procedures,
      package: `${app.id}.zip`,
      installed: true,
      enabled: isAppEnabled(app.id),
      installed_version: app.version || null,
      available_version: app.version || null,
      source: "catalog",
    });
  }
  for (const asset of listMarketplaceAssets()) {
    const current = byId.get(asset.id);
    const installed = isAppInstalled(asset.id) && Boolean(getCatalogApp(asset.id));
    byId.set(asset.id, {
      id: asset.id,
      name: asset.name,
      description: asset.description,
      software: asset.software,
      tools: asset.tools,
      procedures: asset.procedures,
      package: asset.package,
      installed,
      enabled: installed && isAppEnabled(asset.id),
      installed_version: current?.installed_version ?? null,
      available_version: asset.version,
      source: installed ? "catalog" : "marketplace",
    });
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function readMarketplacePackage(id: string): Buffer {
  if (!APP_ID.test(id)) throw new Error(`Invalid app id "${id}".`);
  try {
    return packMarketplaceApp(id);
  } catch (err) {
    if (getCatalogApp(id)) return packCatalogApp(id);
    throw err;
  }
}

export async function installMarketplaceApp(
  id: string,
  options: { update?: boolean } = {},
): Promise<InstallAppZipResult> {
  const result = await installAppZip(readMarketplacePackage(id), options);
  if (result.action === "installed") enableMarketplaceApp(result.id);
  return result;
}

function requireInstalledApp(id: string): void {
  if (!APP_ID.test(id)) throw new Error(`Invalid app id "${id}".`);
  if (!isAppInstalled(id) || !getCatalogApp(id)) throw new Error(`App "${id}" is not installed.`);
}

export function enableMarketplaceApp(id: string): MarketplaceAppStateResult {
  requireInstalledApp(id);
  const enabled = new Set(listEnabledApps());
  enabled.add(id);
  updateTeam({ settings: { enabled_apps: [...enabled] } });
  return { id, installed: true, enabled: true };
}

export function disableMarketplaceApp(id: string): MarketplaceAppStateResult {
  requireInstalledApp(id);
  updateTeam({
    settings: { enabled_apps: listEnabledApps().filter((appId) => appId !== id) },
  });
  return { id, installed: true, enabled: false };
}

export function uninstallMarketplaceApp(id: string): UninstallAppResult {
  requireInstalledApp(id);
  disableMarketplaceApp(id);
  setInstalledApps(listInstalledApps().filter((appId) => appId !== id));
  if (!teamHasInstalledApp(id)) {
    deleteCatalogApp(id);
    invalidateCatalogAppPlugins();
  }
  return { id, deleted: true };
}

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { marketplaceAppsRoot, marketplaceMembersRoot, marketplaceWorkflowsRoot } from "./paths.js";
import { readYamlFile } from "./yaml.js";
import { createZip, readZip } from "./zip-archive.js";

const APP_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const REQUIRED_FILES = ["app.yaml", "instructions.md", "plugin.ts"];

export type MarketplaceAsset = {
  id: string;
  name: string;
  description: string;
  version: string;
  software: string[];
  tools: string[];
  procedures: string[];
  package: string;
  kind: "app";
};

export type MarketplaceMember = {
  id: string;
  name: string;
  description: string;
  version: string;
  apps: string[];
  skills: string[];
  package: string;
  kind: "member";
};

export type MarketplaceWorkflow = {
  id: string;
  name: string;
  description: string;
  version: string;
  package: string;
  kind: "workflow";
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

function inspectYaml(
  id: string,
  yaml: Record<string, unknown>,
  files: { plugin: string; has: (name: string) => boolean },
): MarketplaceAsset {
  const yamlId = String(yaml.id || "").trim();
  if (yamlId !== id) throw new Error(`Marketplace app "${id}" must match app.yaml id "${yamlId || ""}".`);
  for (const file of REQUIRED_FILES) {
    if (!files.has(file)) throw new Error(`Marketplace app "${id}" is missing ${file}.`);
  }
  if (!files.plugin.includes(`id: "${id}"`) && !files.plugin.includes(`id: '${id}'`) && !files.plugin.includes(`id:"${id}"`)) {
    throw new Error(`plugin.ts id must match "${id}".`);
  }
  const version = versionOf(yaml.version);
  if (!version) throw new Error(`app.yaml for "${id}" must include a version.`);
  return {
    id,
    name: String(yaml.name || id),
    description: String(yaml.description || ""),
    version,
    software: Array.isArray(yaml.software) ? yaml.software.map(String) : [],
    tools: Array.isArray(yaml.tools) ? yaml.tools.map(String) : [],
    procedures: Array.isArray(yaml.procedures) ? yaml.procedures.map(String) : [],
    package: `${id}.zip`,
    kind: "app",
  };
}

function parseYamlBuffer(buf: Buffer): Record<string, unknown> {
  mkdirSync(tmpdir(), { recursive: true });
  const tmp = join(tmpdir(), `marketplace-inspect-${Date.now()}-${Math.random().toString(16).slice(2)}.yaml`);
  writeFileSync(tmp, buf);
  try {
    return readYamlFile<Record<string, unknown>>(tmp) || {};
  } finally {
    rmSync(tmp, { force: true });
  }
}

function directoryPackage(id: string): string | null {
  const dir = join(marketplaceAppsRoot, id);
  if (existsSync(join(dir, "app.yaml")) && statSync(dir).isDirectory()) return dir;
  return null;
}

function zipPackage(id: string): string | null {
  const zip = join(marketplaceAppsRoot, `${id}.zip`);
  if (existsSync(zip) && statSync(zip).isFile()) return zip;
  return null;
}

function inspectDirectory(id: string): MarketplaceAsset {
  const root = join(marketplaceAppsRoot, id);
  const yaml = readYamlFile<Record<string, unknown>>(join(root, "app.yaml")) || {};
  const pluginPath = join(root, "plugin.ts");
  return inspectYaml(id, yaml, {
    plugin: existsSync(pluginPath) ? readFileSync(pluginPath, "utf8") : "",
    has: (name) => existsSync(join(root, name)),
  });
}

function inspectZip(id: string, zip: Buffer): MarketplaceAsset {
  const entries = readZip(zip);
  const yamlBuf = entries[`${id}/app.yaml`];
  if (!yamlBuf) throw new Error(`Zip is missing ${id}/app.yaml.`);
  return inspectYaml(id, parseYamlBuffer(yamlBuf), {
    plugin: entries[`${id}/plugin.ts`]?.toString("utf8") || "",
    has: (name) => Boolean(entries[`${id}/${name}`]),
  });
}

export function packMarketplaceApp(id: string): Buffer {
  if (!APP_ID.test(id)) throw new Error(`Invalid app id "${id}".`);
  const dir = directoryPackage(id);
  if (dir) {
    inspectDirectory(id);
    const files: Record<string, Buffer> = {};
    walkFiles(dir, `${id}/`, files);
    return createZip(files);
  }
  const zipPath = zipPackage(id);
  if (zipPath) {
    const zip = readFileSync(zipPath);
    inspectZip(id, zip);
    return zip;
  }
  throw new Error(`Unknown marketplace package "${id}".`);
}

export function getMarketplaceAsset(id: string): MarketplaceAsset | null {
  if (!APP_ID.test(id)) return null;
  try {
    if (directoryPackage(id)) return inspectDirectory(id);
    const zipPath = zipPackage(id);
    if (zipPath) return inspectZip(id, readFileSync(zipPath));
  } catch (err) {
    console.warn(
      `[marketplace] could not inspect app package ${id}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
  return null;
}

export function listMarketplaceAssets(): MarketplaceAsset[] {
  if (!existsSync(marketplaceAppsRoot)) return [];
  const ids = new Set<string>();
  for (const entry of readdirSync(marketplaceAppsRoot, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    if (entry.isDirectory() && APP_ID.test(entry.name) && existsSync(join(marketplaceAppsRoot, entry.name, "app.yaml"))) {
      ids.add(entry.name);
    } else if (entry.isFile() && entry.name.endsWith(".zip")) {
      const id = entry.name.slice(0, -4);
      if (APP_ID.test(id)) ids.add(id);
    }
  }
  return [...ids]
    .map((id) => getMarketplaceAsset(id))
    .filter((asset): asset is MarketplaceAsset => asset !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

function listPackageIds(root: string, marker: string): string[] {
  if (!existsSync(root)) return [];
  const ids = new Set<string>();
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    if (entry.isDirectory() && APP_ID.test(entry.name) && existsSync(join(root, entry.name, marker))) {
      ids.add(entry.name);
    } else if (entry.isFile() && entry.name.endsWith(".zip")) {
      const id = entry.name.slice(0, -4);
      if (APP_ID.test(id)) ids.add(id);
    }
  }
  return [...ids];
}

function inspectMemberYaml(id: string, yaml: Record<string, unknown>, hasInstructions: boolean): MarketplaceMember {
  const yamlId = String(yaml.id || "").trim();
  if (yamlId !== id) throw new Error(`Marketplace member "${id}" must match member.yaml id "${yamlId || ""}".`);
  if (!hasInstructions) throw new Error(`Marketplace member "${id}" is missing instructions.md.`);
  return {
    id,
    name: String(yaml.name || id),
    description: String(yaml.description || ""),
    version: versionOf(yaml.version) || "1.0.0",
    apps: Array.isArray(yaml.apps) ? yaml.apps.map(String) : [],
    skills: Array.isArray(yaml.skills) ? yaml.skills.map(String) : [],
    package: `${id}.zip`,
    kind: "member",
  };
}

function inspectWorkflowYaml(id: string, yaml: Record<string, unknown>): MarketplaceWorkflow {
  const yamlId = String(yaml.id || "").trim();
  if (yamlId !== id) throw new Error(`Marketplace workflow "${id}" must match workflow.yaml id "${yamlId || ""}".`);
  return {
    id,
    name: String(yaml.name || id),
    description: String(yaml.description || ""),
    version: versionOf(yaml.version) || "1.0.0",
    package: `${id}.zip`,
    kind: "workflow",
  };
}

function packDirectory(root: string, id: string): Buffer {
  const files: Record<string, Buffer> = {};
  walkFiles(join(root, id), `${id}/`, files);
  return createZip(files);
}

export function getMarketplaceMember(id: string): MarketplaceMember | null {
  if (!APP_ID.test(id)) return null;
  try {
    const dir = join(marketplaceMembersRoot, id);
    if (existsSync(join(dir, "member.yaml"))) {
      const yaml = readYamlFile<Record<string, unknown>>(join(dir, "member.yaml")) || {};
      return inspectMemberYaml(id, yaml, existsSync(join(dir, "instructions.md")));
    }
    const zipPath = join(marketplaceMembersRoot, `${id}.zip`);
    if (existsSync(zipPath)) {
      const entries = readZip(readFileSync(zipPath));
      const yamlBuf = entries[`${id}/member.yaml`];
      if (!yamlBuf) return null;
      return inspectMemberYaml(id, parseYamlBuffer(yamlBuf), Boolean(entries[`${id}/instructions.md`]));
    }
  } catch (err) {
    console.warn(
      `[marketplace] could not inspect member package ${id}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
  return null;
}

export function getMarketplaceWorkflow(id: string): MarketplaceWorkflow | null {
  if (!APP_ID.test(id)) return null;
  try {
    const dir = join(marketplaceWorkflowsRoot, id);
    if (existsSync(join(dir, "workflow.yaml"))) {
      const yaml = readYamlFile<Record<string, unknown>>(join(dir, "workflow.yaml")) || {};
      return inspectWorkflowYaml(id, yaml);
    }
    const zipPath = join(marketplaceWorkflowsRoot, `${id}.zip`);
    if (existsSync(zipPath)) {
      const entries = readZip(readFileSync(zipPath));
      const yamlBuf = entries[`${id}/workflow.yaml`];
      if (!yamlBuf) return null;
      return inspectWorkflowYaml(id, parseYamlBuffer(yamlBuf));
    }
  } catch (err) {
    console.warn(
      `[marketplace] could not inspect workflow package ${id}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
  return null;
}

export function packMarketplaceMember(id: string): Buffer {
  if (!APP_ID.test(id)) throw new Error(`Invalid member id "${id}".`);
  if (existsSync(join(marketplaceMembersRoot, id, "member.yaml"))) {
    if (!getMarketplaceMember(id)) throw new Error(`Unknown marketplace member "${id}".`);
    return packDirectory(marketplaceMembersRoot, id);
  }
  const zipPath = join(marketplaceMembersRoot, `${id}.zip`);
  if (existsSync(zipPath)) {
    const zip = readFileSync(zipPath);
    if (!getMarketplaceMember(id)) throw new Error(`Unknown marketplace member "${id}".`);
    return zip;
  }
  throw new Error(`Unknown marketplace member "${id}".`);
}

export function packMarketplaceWorkflow(id: string): Buffer {
  if (!APP_ID.test(id)) throw new Error(`Invalid workflow id "${id}".`);
  if (existsSync(join(marketplaceWorkflowsRoot, id, "workflow.yaml"))) {
    if (!getMarketplaceWorkflow(id)) throw new Error(`Unknown marketplace workflow "${id}".`);
    return packDirectory(marketplaceWorkflowsRoot, id);
  }
  const zipPath = join(marketplaceWorkflowsRoot, `${id}.zip`);
  if (existsSync(zipPath)) {
    const zip = readFileSync(zipPath);
    if (!getMarketplaceWorkflow(id)) throw new Error(`Unknown marketplace workflow "${id}".`);
    return zip;
  }
  throw new Error(`Unknown marketplace workflow "${id}".`);
}

export function listMarketplaceMembers(): MarketplaceMember[] {
  return listPackageIds(marketplaceMembersRoot, "member.yaml")
    .map((id) => getMarketplaceMember(id))
    .filter((asset): asset is MarketplaceMember => asset !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function listMarketplaceWorkflows(): MarketplaceWorkflow[] {
  return listPackageIds(marketplaceWorkflowsRoot, "workflow.yaml")
    .map((id) => getMarketplaceWorkflow(id))
    .filter((asset): asset is MarketplaceWorkflow => asset !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function marketplaceServiceIndex(): { name: string; assets: string[] } {
  return { name: "marketplace", assets: ["apps", "members", "workflows"] };
}

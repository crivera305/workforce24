import { existsSync, readdirSync, readFileSync, type Dirent } from "node:fs";
import { join } from "node:path";
import { catalogAppsRoot } from "./paths.js";

const CORE_STEP_TYPES = new Set([
  "set_value",
  "workflow.exit",
  "team.activity_digest",
  "team.member_roster",
  "team.usage_report",
  "team.execution_lookup",
  "team.schedule_health",
  "ai.run",
]);

export const PLATFORM_SECRET_KEYS = [
  "CURSOR_API_KEY",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "DEEPSEEK_API_KEY",
  "LOCAL_API_KEY",
  "WEBHOOK_SECRET",
] as const;

/**
 * Read a catalog file, tolerating a package that disappears mid-scan when an
 * app is installed, updated, or removed while another request is listing the
 * catalog.
 */
function readTextIfPresent(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return null;
    throw err;
  }
}

function pluginSource(appId: string): string | null {
  const tsPath = join(catalogAppsRoot, appId, "plugin.ts");
  const jsPath = join(catalogAppsRoot, appId, "plugin.js");
  if (existsSync(tsPath)) return readTextIfPresent(tsPath);
  if (existsSync(jsPath)) return readTextIfPresent(jsPath);
  return null;
}

function quotedKeys(block: string): string[] {
  return [...block.matchAll(/["']([A-Z][A-Z0-9_]*)["']/g)].map((match) => match[1]);
}

function arrayField(raw: string, field: string): string[] {
  const match = raw.match(new RegExp(`${field}:\\s*\\[([^\\]]*)\\]`));
  return match ? quotedKeys(match[1]) : [];
}

export function listCatalogAppPluginIds(): string[] {
  if (!existsSync(catalogAppsRoot)) return [];
  return readdirSync(catalogAppsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && pluginSource(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
}

export function listCatalogPluginSecretMetaSync(): {
  secretKeys: string[];
  publicSecretKeys: string[];
} {
  const secretKeys = new Set<string>();
  const publicSecretKeys = new Set<string>();
  for (const appId of listCatalogAppPluginIds()) {
    const raw = pluginSource(appId);
    if (!raw) continue;
    for (const key of arrayField(raw, "secretKeys")) secretKeys.add(key);
    for (const key of arrayField(raw, "publicSecretKeys")) publicSecretKeys.add(key);
  }
  return {
    secretKeys: [...secretKeys],
    publicSecretKeys: [...publicSecretKeys],
  };
}

export function listCatalogWorkflowStepTypesSync(): Set<string> {
  const types = new Set<string>(CORE_STEP_TYPES);
  if (!existsSync(catalogAppsRoot)) return types;
  let entries: Dirent[];
  try {
    entries = readdirSync(catalogAppsRoot, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return types;
    throw err;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const workflowTs = join(catalogAppsRoot, entry.name, "host", "workflow.ts");
    const workflowJs = join(catalogAppsRoot, entry.name, "host", "workflow.js");
    const file = existsSync(workflowTs) ? workflowTs : existsSync(workflowJs) ? workflowJs : null;
    if (!file) continue;
    const raw = readTextIfPresent(file);
    if (!raw) continue;
    for (const match of raw.matchAll(/\btype:\s*"([a-z0-9]+(?:[.-][a-z0-9_]+)+)"/g)) {
      types.add(match[1]);
    }
  }
  return types;
}

export function isKnownWorkflowStepType(type: string): boolean {
  return listCatalogWorkflowStepTypesSync().has(type);
}

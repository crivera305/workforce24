import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { catalogAppsRoot } from "./paths.js";

const CORE_STEP_TYPES = new Set(["set_value", "workflow.exit", "ai.run", "app.action"]);

export const PLATFORM_SECRET_KEYS = [
  "CURSOR_API_KEY",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "LOCAL_API_KEY",
  "WEBHOOK_SECRET",
] as const;

function pluginSource(appId: string): string | null {
  const tsPath = join(catalogAppsRoot, appId, "plugin.ts");
  const jsPath = join(catalogAppsRoot, appId, "plugin.js");
  const file = existsSync(tsPath) ? tsPath : existsSync(jsPath) ? jsPath : null;
  return file ? readFileSync(file, "utf8") : null;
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
  for (const entry of readdirSync(catalogAppsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const workflowTs = join(catalogAppsRoot, entry.name, "host", "workflow.ts");
    const workflowJs = join(catalogAppsRoot, entry.name, "host", "workflow.js");
    const file = existsSync(workflowTs) ? workflowTs : existsSync(workflowJs) ? workflowJs : null;
    if (!file) continue;
    const raw = readFileSync(file, "utf8");
    for (const match of raw.matchAll(/\btype:\s*"([a-z0-9]+(?:[.-][a-z0-9_]+)+)"/g)) {
      types.add(match[1]);
    }
  }
  return types;
}

export function isKnownWorkflowStepType(type: string): boolean {
  return listCatalogWorkflowStepTypesSync().has(type);
}

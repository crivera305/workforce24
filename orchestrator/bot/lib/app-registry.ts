import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  isKnownWorkflowStepType as scanKnownWorkflowStepType,
  listCatalogWorkflowStepTypesSync as scanCatalogWorkflowStepTypes,
} from "./catalog-plugin-scan.js";
import { catalogAppsRoot } from "./paths.js";
import type {
  CatalogAppPlugin,
  HostChatArgs,
  HostChatResult,
  MemberAppTool,
  MemberToolBuildContext,
  StepRunContext,
  WorkflowExecuteHelpers,
  WorkflowStepTypeDef,
} from "./app-plugin.js";
import type { WorkflowStep } from "./types.js";

let plugins: CatalogAppPlugin[] | null = null;
let loading: Promise<CatalogAppPlugin[]> | null = null;

function pluginFile(appId: string): string | null {
  const tsPath = join(catalogAppsRoot, appId, "plugin.ts");
  const jsPath = join(catalogAppsRoot, appId, "plugin.js");
  if (existsSync(tsPath)) return tsPath;
  if (existsSync(jsPath)) return jsPath;
  return null;
}

export function listCatalogAppIds(): string[] {
  if (!existsSync(catalogAppsRoot)) return [];
  return readdirSync(catalogAppsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && pluginFile(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
}

export async function loadCatalogAppPlugins(): Promise<CatalogAppPlugin[]> {
  if (plugins) return plugins;
  if (loading) return loading;
  loading = (async () => {
    const loaded: CatalogAppPlugin[] = [];
    for (const appId of listCatalogAppIds()) {
      const file = pluginFile(appId);
      if (!file) continue;
      const mod = (await import(pathToFileURL(file).href)) as { default?: CatalogAppPlugin };
      if (mod?.default && typeof mod.default === "object" && mod.default.id) {
        loaded.push(mod.default);
      }
    }
    loaded.sort((a, b) => (a.chatOrder ?? 100) - (b.chatOrder ?? 100) || a.id.localeCompare(b.id));
    plugins = loaded;
    return loaded;
  })();
  return loading;
}

export function loadedCatalogAppPlugins(): CatalogAppPlugin[] {
  return plugins ?? [];
}

export async function reloadCatalogAppPlugins(): Promise<CatalogAppPlugin[]> {
  plugins = null;
  loading = null;
  return loadCatalogAppPlugins();
}

export function listPluginSecretKeys(): string[] {
  const keys = new Set<string>();
  for (const plugin of loadedCatalogAppPlugins()) {
    for (const key of plugin.secretKeys || []) keys.add(key);
  }
  return [...keys];
}

export function listPluginPublicSecretKeys(): string[] {
  const keys = new Set<string>();
  for (const plugin of loadedCatalogAppPlugins()) {
    for (const key of plugin.publicSecretKeys || []) keys.add(key);
  }
  return [...keys];
}

export function listPluginWorkflowStepTypes(): WorkflowStepTypeDef[] {
  return loadedCatalogAppPlugins().flatMap((plugin) => plugin.workflowSteps || []);
}

/** Sync catalog scan so workflow YAML can be read before plugins finish loading. */
export function listCatalogWorkflowStepTypesSync(): Set<string> {
  return scanCatalogWorkflowStepTypes();
}

export function isKnownWorkflowStepType(type: string): boolean {
  if (listPluginWorkflowStepTypes().some((def) => def.type === type)) return true;
  return scanKnownWorkflowStepType(type);
}

export async function executePluginWorkflowStep(
  step: WorkflowStep,
  ctx: StepRunContext,
  helpers: WorkflowExecuteHelpers,
): Promise<unknown | undefined> {
  await loadCatalogAppPlugins();
  for (const plugin of loadedCatalogAppPlugins()) {
    if (!plugin.executeWorkflowStep) continue;
    if (!(plugin.workflowSteps || []).some((def) => def.type === step.type)) continue;
    return plugin.executeWorkflowStep(step, ctx, helpers);
  }
  return undefined;
}

export async function buildPluginMemberTools(ctx: MemberToolBuildContext): Promise<MemberAppTool[]> {
  await loadCatalogAppPlugins();
  const tools: MemberAppTool[] = [];
  for (const plugin of loadedCatalogAppPlugins()) {
    if (!plugin.buildMemberTools) continue;
    tools.push(...plugin.buildMemberTools(ctx));
  }
  return tools;
}

export async function tryPluginHostChat(args: HostChatArgs): Promise<HostChatResult | null> {
  await loadCatalogAppPlugins();
  for (const plugin of loadedCatalogAppPlugins()) {
    if (!plugin.tryHostChat) continue;
    const hosted = await plugin.tryHostChat(args);
    if (hosted) return hosted;
  }
  return null;
}

export async function pluginMemberContextLines(memberId: string): Promise<string[]> {
  await loadCatalogAppPlugins();
  const lines: string[] = [];
  for (const plugin of loadedCatalogAppPlugins()) {
    if (!plugin.memberContextLines) continue;
    lines.push(...(await plugin.memberContextLines(memberId)));
  }
  return lines;
}

await loadCatalogAppPlugins();

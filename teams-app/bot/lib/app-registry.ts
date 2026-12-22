import { existsSync, readdirSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  resetCatalogAppMetadata,
  setCatalogAppMetadata,
} from "./app-metadata.js";
import type {
  AppRouteContext,
  AppWebhookAdapter,
  CatalogAppPlugin,
  HostChatArgs,
  HostChatResult,
  MemberAppTool,
  MemberToolBuildContext,
  MemberTurnRecord,
  StepRunContext,
  WorkflowExecuteHelpers,
  WorkflowStepTypeDef,
} from "./app-plugin.js";
import { catalogAppsRoot } from "./paths.js";
import type { WorkflowStep } from "./types.js";

let plugins: CatalogAppPlugin[] | null = null;
let loading: Promise<CatalogAppPlugin[]> | null = null;
let loadGeneration = 0;
let invalidationEpoch = 0;

function pluginFile(appId: string): string | null {
  const tsPath = join(catalogAppsRoot, appId, "plugin.ts");
  const jsPath = join(catalogAppsRoot, appId, "plugin.js");
  if (existsSync(tsPath)) return tsPath;
  if (existsSync(jsPath)) return jsPath;
  return null;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isValidPlugin(value: unknown, appId: string): value is CatalogAppPlugin {
  if (!value || typeof value !== "object") return false;
  const plugin = value as Partial<CatalogAppPlugin>;
  return typeof plugin.id === "string" && plugin.id === appId;
}

async function importCatalogAppPlugin(
  appId: string,
  file: string,
  generation: number,
): Promise<CatalogAppPlugin | null> {
  try {
    const url = pathToFileURL(file);
    // A fresh URL per load bypasses Node's ESM cache after reinstall/update.
    url.searchParams.set("generation", String(generation));
    const mod = (await import(url.href)) as { default?: unknown };
    if (!isValidPlugin(mod?.default, appId)) {
      console.warn(
        `[app-registry] skipping catalog app "${appId}": plugin must default-export an object with id "${appId}".`,
      );
      return null;
    }
    return mod.default;
  } catch (err) {
    console.warn(`[app-registry] skipping catalog app "${appId}": ${errorMessage(err)}`);
    return null;
  }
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
  const generation = ++loadGeneration;
  const epoch = invalidationEpoch;
  const current = (async () => {
    const loaded: CatalogAppPlugin[] = [];
    for (const appId of listCatalogAppIds()) {
      const file = pluginFile(appId);
      if (!file) continue;
      const plugin = await importCatalogAppPlugin(appId, file, generation);
      if (plugin) loaded.push(plugin);
    }
    loaded.sort((a, b) => (a.chatOrder ?? 100) - (b.chatOrder ?? 100) || a.id.localeCompare(b.id));
    if (epoch === invalidationEpoch) {
      plugins = loaded;
      setCatalogAppMetadata(loaded);
    }
    return loaded;
  })();
  loading = current;
  try {
    return await current;
  } finally {
    if (loading === current) loading = null;
  }
}

export function loadedCatalogAppPlugins(): CatalogAppPlugin[] {
  return plugins ?? [];
}

/**
 * Mark the cached plugin registry stale without awaiting a reload.
 * File-changing mutators (marketplace install/update/uninstall, catalog delete)
 * call this so the next async registry access sees the new package set.
 */
export function invalidateCatalogAppPlugins(): void {
  invalidationEpoch += 1;
  plugins = null;
  loading = null;
  resetCatalogAppMetadata();
}

export async function reloadCatalogAppPlugins(): Promise<CatalogAppPlugin[]> {
  invalidateCatalogAppPlugins();
  return loadCatalogAppPlugins();
}

export function listPluginWorkflowStepTypes(): WorkflowStepTypeDef[] {
  return loadedCatalogAppPlugins().flatMap((plugin) => plugin.workflowSteps || []);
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

export async function buildPluginPiExtensions(
  ctx: MemberToolBuildContext,
): Promise<ExtensionFactory[]> {
  await loadCatalogAppPlugins();
  const extensions: ExtensionFactory[] = [];
  for (const plugin of loadedCatalogAppPlugins()) {
    if (!plugin.buildPiExtensions) continue;
    extensions.push(...plugin.buildPiExtensions(ctx));
  }
  return extensions;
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

export async function pluginMemberContextLines(
  memberId: string,
  message?: string,
): Promise<string[]> {
  await loadCatalogAppPlugins();
  const lines: string[] = [];
  for (const plugin of loadedCatalogAppPlugins()) {
    if (!plugin.memberContextLines) continue;
    lines.push(...(await plugin.memberContextLines(memberId, message)));
  }
  return lines;
}

export async function runPluginAfterMemberTurn(turn: MemberTurnRecord): Promise<void> {
  await loadCatalogAppPlugins();
  for (const plugin of loadedCatalogAppPlugins()) {
    if (!plugin.afterMemberTurn) continue;
    try {
      await plugin.afterMemberTurn(turn);
    } catch (err) {
      console.warn(
        `[app-registry] ${plugin.id} afterMemberTurn failed: ${errorMessage(err)}`,
      );
    }
  }
}

export async function dispatchIntegrationTeamRoutes(ctx: AppRouteContext): Promise<boolean> {
  await loadCatalogAppPlugins();
  for (const plugin of loadedCatalogAppPlugins()) {
    if (!plugin.handleTeamRoute) continue;
    if (await plugin.handleTeamRoute(ctx)) return true;
  }
  return false;
}

export async function findIntegrationWebhookAdapter(
  req: IncomingMessage,
  body: Record<string, unknown>,
  isWorkflowWebhook: boolean,
): Promise<AppWebhookAdapter | null> {
  await loadCatalogAppPlugins();
  for (const plugin of loadedCatalogAppPlugins()) {
    if (plugin.webhookAdapter?.matches(req, body, isWorkflowWebhook)) {
      return plugin.webhookAdapter;
    }
  }
  return null;
}

export async function runIntegrationBootHooks(): Promise<void> {
  await loadCatalogAppPlugins();
  for (const plugin of loadedCatalogAppPlugins()) {
    if (!plugin.onBoot) continue;
    try {
      await plugin.onBoot();
    } catch (err) {
      console.warn(`[app-registry] ${plugin.id} onBoot failed: ${errorMessage(err)}`);
    }
  }
}

export async function notifyIntegrationTeamSecretsUpdated(teamId: string): Promise<void> {
  await loadCatalogAppPlugins();
  for (const plugin of loadedCatalogAppPlugins()) {
    if (!plugin.onTeamSecretsUpdated) continue;
    try {
      await plugin.onTeamSecretsUpdated(teamId);
    } catch (err) {
      console.warn(
        `[app-registry] ${plugin.id} onTeamSecretsUpdated failed: ${errorMessage(err)}`,
      );
    }
  }
}

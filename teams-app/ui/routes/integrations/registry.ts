import { existsSync, readdirSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { catalogAppsRoot } from "../../../bot/lib/paths.js";
import type { RouteContext } from "../../http.js";

export type WebhookAuthContext = {
  req: IncomingMessage;
  rawBody: string;
  body: Record<string, unknown>;
  teamId: string;
  bearerValid: boolean;
  configuredBearerSecret: string;
};

export type WebhookAuthResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

export type WebhookWorkflowPrepareContext = {
  req: IncomingMessage;
  body: Record<string, unknown>;
  url: URL;
  teamId: string;
  workflowId: string;
  stageOverride?: string;
};

export type WebhookWorkflowPrepareResult =
  | {
      kind: "respond";
      status: number;
      body: Record<string, unknown>;
    }
  | {
      kind: "run";
      input: Record<string, unknown>;
      asyncAck: boolean;
      responseMeta?: Record<string, unknown>;
      isDuplicate?: () => Record<string, unknown> | null;
    };

export type IntegrationWebhookAdapter = {
  matches: (req: IncomingMessage, body: Record<string, unknown>, isWorkflowWebhook: boolean) => boolean;
  authorize: (ctx: WebhookAuthContext) => WebhookAuthResult;
  prepareWorkflow: (ctx: WebhookWorkflowPrepareContext) => WebhookWorkflowPrepareResult;
};

export type IntegrationRoutePlugin = {
  id: string;
  handleTeamRoute?: (ctx: RouteContext) => Promise<boolean>;
  webhookAdapter?: IntegrationWebhookAdapter;
  onBoot?: () => void | Promise<void>;
  onTeamSecretsUpdated?: (teamId: string) => void | Promise<void>;
};

const plugins: IntegrationRoutePlugin[] = [];
let loaded = false;

async function importPlugin(filePath: string): Promise<void> {
  const mod = (await import(pathToFileURL(filePath).href)) as { default?: IntegrationRoutePlugin };
  if (mod?.default && typeof mod.default === "object" && mod.default.id) {
    plugins.push(mod.default);
  }
}

export async function reloadIntegrationRoutePlugins(): Promise<IntegrationRoutePlugin[]> {
  loaded = false;
  plugins.length = 0;
  return loadIntegrationRoutePlugins();
}

export async function loadIntegrationRoutePlugins(): Promise<IntegrationRoutePlugin[]> {
  if (loaded) return plugins;
  loaded = true;

  if (existsSync(catalogAppsRoot)) {
    for (const entry of readdirSync(catalogAppsRoot, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      if (!entry.isDirectory()) continue;
      const tsPath = join(catalogAppsRoot, entry.name, "ui", "routes.ts");
      const jsPath = join(catalogAppsRoot, entry.name, "ui", "routes.js");
      if (existsSync(tsPath)) await importPlugin(tsPath);
      else if (existsSync(jsPath)) await importPlugin(jsPath);
    }
  }

  // Legacy: leftover route plugins under ui/routes/integrations/.
  const dir = fileURLToPath(new URL(".", import.meta.url));
  const files = readdirSync(dir)
    .filter((f) => (f.endsWith(".ts") || f.endsWith(".js")) && !f.startsWith("registry.") && !f.endsWith(".d.ts"))
    .sort((a, b) => a.localeCompare(b));

  for (const file of files) {
    await importPlugin(join(dir, file));
  }
  return plugins;
}

export async function dispatchIntegrationTeamRoutes(ctx: RouteContext): Promise<boolean> {
  for (const plugin of plugins) {
    if (!plugin.handleTeamRoute) continue;
    if (await plugin.handleTeamRoute(ctx)) return true;
  }
  return false;
}

export function findIntegrationWebhookAdapter(
  req: IncomingMessage,
  body: Record<string, unknown>,
  isWorkflowWebhook: boolean,
): IntegrationWebhookAdapter | null {
  for (const plugin of plugins) {
    if (plugin.webhookAdapter?.matches(req, body, isWorkflowWebhook)) {
      return plugin.webhookAdapter;
    }
  }
  return null;
}

export async function runIntegrationBootHooks(): Promise<void> {
  for (const plugin of plugins) {
    if (plugin.onBoot) await plugin.onBoot();
  }
}

export async function notifyIntegrationTeamSecretsUpdated(teamId: string): Promise<void> {
  for (const plugin of plugins) {
    if (plugin.onTeamSecretsUpdated) await plugin.onTeamSecretsUpdated(teamId);
  }
}

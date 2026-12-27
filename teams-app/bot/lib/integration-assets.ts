import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { catalogAppsRoot } from "./paths.js";

const APP_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export type IntegrationManifestItem = {
  id: string;
  module: string;
  styles?: string;
};

/** Folder holding a catalog app's browser integration module (`ui/index.js`, optional styles). */
export function catalogAppUiDir(appId: string): string | null {
  if (!APP_ID_PATTERN.test(appId)) return null;
  const dir = join(catalogAppsRoot, appId, "ui");
  return existsSync(dir) ? dir : null;
}

/**
 * Browser integration manifest shared by Workforce24 Teams and Agents so both
 * apps load the same per-app configuration and credential forms.
 */
export function listIntegrationManifest(): IntegrationManifestItem[] {
  const integrations: IntegrationManifestItem[] = [];
  if (!existsSync(catalogAppsRoot)) return integrations;
  for (const entry of readdirSync(catalogAppsRoot, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    if (!entry.isDirectory()) continue;
    const id = entry.name;
    const uiDir = catalogAppUiDir(id);
    if (!uiDir) continue;
    const modulePath = join(uiDir, "index.js");
    if (!existsSync(modulePath)) continue;
    const modVer = Math.floor(statSync(modulePath).mtimeMs).toString(36);
    const item: IntegrationManifestItem = {
      id,
      module: `/integrations/${encodeURIComponent(id)}/index.js?v=${modVer}`,
    };
    const stylesPath = join(uiDir, "styles.css");
    if (existsSync(stylesPath)) {
      const cssVer = Math.floor(statSync(stylesPath).mtimeMs).toString(36);
      item.styles = `/integrations/${encodeURIComponent(id)}/styles.css?v=${cssVer}`;
    }
    integrations.push(item);
  }
  return integrations;
}

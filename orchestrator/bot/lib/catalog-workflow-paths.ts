import { existsSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { catalogAppsRoot, catalogWorkflowsRoot, projectRoot } from "./paths.js";

export type CatalogWorkflowSource = {
  id: string;
  dir: string;
  app: string | null;
  configRef: string;
};

function listDirIds(root: string, file: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((id) => existsSync(join(root, id, file)))
    .sort();
}

function toConfigRef(dir: string): string {
  return `${relative(projectRoot, dir).split("\\").join("/")}/workflow.yaml`;
}

/** Shared `catalog/workflows/` plus workflows shipped inside installed app packages. */
export function listCatalogWorkflowSources(): CatalogWorkflowSource[] {
  const sources: CatalogWorkflowSource[] = [];
  const seen = new Set<string>();

  for (const id of listDirIds(catalogWorkflowsRoot, "workflow.yaml")) {
    sources.push({
      id,
      dir: join(catalogWorkflowsRoot, id),
      app: null,
      configRef: toConfigRef(join(catalogWorkflowsRoot, id)),
    });
    seen.add(id);
  }

  for (const appId of listDirIds(catalogAppsRoot, "app.yaml")) {
    const workflowsRoot = join(catalogAppsRoot, appId, "workflows");
    for (const id of listDirIds(workflowsRoot, "workflow.yaml")) {
      if (seen.has(id)) continue;
      sources.push({
        id,
        dir: join(workflowsRoot, id),
        app: appId,
        configRef: toConfigRef(join(workflowsRoot, id)),
      });
      seen.add(id);
    }
  }

  return sources.sort((a, b) => a.id.localeCompare(b.id));
}

export function resolveCatalogWorkflowSource(id: string): CatalogWorkflowSource | null {
  return listCatalogWorkflowSources().find((source) => source.id === id) ?? null;
}

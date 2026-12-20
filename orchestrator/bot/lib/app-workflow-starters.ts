import { existsSync } from "node:fs";
import { join } from "node:path";
import { listCatalogWorkflowSources } from "./catalog-workflow-paths.js";
import {
  normalizeWorkflowInputs,
  normalizeWorkflowStepsInput,
  serializeWorkflowStepsForYaml,
} from "./team.js";
import { teamPaths } from "./paths.js";
import { listEnabledApps } from "./team-settings.js";
import type { WorkflowDef } from "./types.js";
import { readYamlFile, writeYamlFile } from "./yaml.js";

type StarterState = {
  dismissed: string[];
};

function startersPath(): string {
  return join(teamPaths().root, "workflow-starters.yaml");
}

function readStarterState(): StarterState {
  const path = startersPath();
  if (!existsSync(path)) return { dismissed: [] };
  const raw = readYamlFile<Partial<StarterState>>(path);
  return {
    dismissed: Array.isArray(raw.dismissed) ? raw.dismissed.map(String).filter(Boolean) : [],
  };
}

function writeStarterState(state: StarterState): void {
  writeYamlFile(startersPath(), {
    dismissed: [...new Set(state.dismissed)].sort(),
  });
}

export function dismissAppWorkflowStarter(id: string): void {
  const source = listCatalogWorkflowSources().find((item) => item.id === id);
  if (!source?.app) return;
  const state = readStarterState();
  if (state.dismissed.includes(id)) return;
  state.dismissed.push(id);
  writeStarterState(state);
}

/** Copy enabled app workflow templates onto this team so they can be run immediately. */
export function ensureEnabledAppWorkflows(): { added: string[] } {
  const enabled = new Set(listEnabledApps());
  const dismissed = new Set(readStarterState().dismissed);
  const added: string[] = [];

  for (const source of listCatalogWorkflowSources()) {
    if (!source.app || !enabled.has(source.app) || dismissed.has(source.id)) continue;
    const dest = join(teamPaths().workflowsRoot, source.id, "workflow.yaml");
    if (existsSync(dest)) continue;
    const raw = readYamlFile<Partial<WorkflowDef>>(join(source.dir, "workflow.yaml"));
    const inputs = normalizeWorkflowInputs(raw.inputs);
    const steps = normalizeWorkflowStepsInput(raw.steps ?? [], false);
    writeYamlFile(dest, {
      id: source.id,
      name: String(raw.name || source.id),
      description: String(raw.description || ""),
      members: [],
      ...(inputs.length ? { inputs } : {}),
      steps: serializeWorkflowStepsForYaml(steps),
    });
    added.push(source.id);
  }

  return { added };
}

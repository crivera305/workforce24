import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createTeam, deleteTeam, ensureInstalledPackageLists } from "../bot/lib/team-settings.js";
import {
  catalogAppsRoot,
  catalogMembersRoot,
  catalogWorkflowsRoot,
  teamPaths,
  withTeam,
} from "../bot/lib/paths.js";
import { readYamlFile, writeYamlFile } from "../bot/lib/yaml.js";

function snapshotIds(root: string, marker: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, marker)))
    .map((entry) => entry.name)
    // Parallel suites install transient "*-fixture" packages into the shared
    // catalog/marketplace trees; they are not part of the team's snapshot.
    .filter((id) => !id.endsWith("-fixture"))
    .sort();
}

export function createMaterializedTempTeam(prefix: string): string {
  const id = `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  createTeam({ id, name: id });
  withTeam(id, () => {
    const path = teamPaths(id).teamPath;
    const team = readYamlFile<{ settings?: Record<string, unknown> }>(path);
    // Seed the installed-package snapshot in a single atomic write. Removing
    // the arrays first leaves a window where concurrent test processes see a
    // legacy team with no installed lists and treat every catalog app as
    // installed on it.
    const settings = {
      ...(team.settings || {}),
      installed_apps: snapshotIds(catalogAppsRoot, "app.yaml"),
      installed_members: snapshotIds(catalogMembersRoot, "member.yaml"),
      installed_workflows: snapshotIds(catalogWorkflowsRoot, "workflow.yaml"),
    };
    writeYamlFile(path, { ...team, settings });
    ensureInstalledPackageLists();
  });
  return id;
}

export function removeTempTeam(id: string): void {
  try {
    deleteTeam(id);
  } catch {
    // already removed
  }
}

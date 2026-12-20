import { createTeam, deleteTeam, ensureInstalledPackageLists } from "../bot/lib/team-settings.js";
import { teamPaths, withTeam } from "../bot/lib/paths.js";
import { readYamlFile, writeYamlFile } from "../bot/lib/yaml.js";

export function createMaterializedTempTeam(prefix: string): string {
  const id = `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  createTeam({ id, name: id });
  withTeam(id, () => {
    const path = teamPaths(id).teamPath;
    const team = readYamlFile<{ settings?: Record<string, unknown> }>(path);
    const settings = { ...(team.settings || {}) };
    delete settings.installed_apps;
    delete settings.installed_members;
    delete settings.installed_workflows;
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

import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { seedTeamsRoot, teamExists, teamIdPattern, teamRoot } from "./paths.js";

/**
 * Copy shipped seed team templates into the configured team configuration
 * root when they are missing. Existing teams are never overwritten, so this is
 * safe to run on every startup and when Teams and Agents share one mount.
 */
export function ensureSeedTeams(): string[] {
  if (!existsSync(seedTeamsRoot)) return [];
  if (!existsSync(teamRoot)) mkdirSync(teamRoot, { recursive: true, mode: 0o700 });

  const seeded: string[] = [];
  for (const entry of readdirSync(seedTeamsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const id = entry.name;
    if (!teamIdPattern.test(id) || teamExists(id)) continue;

    const source = join(seedTeamsRoot, id);
    const destination = join(teamRoot, id);
    if (!existsSync(join(source, "team.yaml"))) continue;

    const staging = join(
      teamRoot,
      `.seed-${id}-${process.pid}-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 8)}`,
    );
    try {
      cpSync(source, staging, { recursive: true });
      // Another process (e.g. Agents and Teams starting together) may have
      // seeded the same team while we copied; keep the existing directory.
      if (existsSync(destination)) {
        rmSync(staging, { recursive: true, force: true });
        continue;
      }
      renameSync(staging, destination);
      seeded.push(id);
    } catch (err) {
      rmSync(staging, { recursive: true, force: true });
      if (teamExists(id)) continue;
      throw err;
    }
  }
  return seeded;
}

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const memberIdPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Subdirectories of `root` that contain `file`, sorted. */
export function listDirIds(root: string, file: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .filter((id) => existsSync(join(root, id, file)))
    .sort();
}

/**
 * Resolve a skill or workflow id: this team's copy wins, then the shared catalog.
 * Returns the directory it lives in, or null.
 */
export function resolveCatalogDir(
  teamRoot: string,
  catalogRoot: string,
  id: string,
  file: string,
): { dir: string; source: "team" | "catalog" } | null {
  const teamDir = join(teamRoot, id);
  if (existsSync(join(teamDir, file))) return { dir: teamDir, source: "team" };
  const catalogDir = join(catalogRoot, id);
  if (existsSync(join(catalogDir, file))) return { dir: catalogDir, source: "catalog" };
  return null;
}

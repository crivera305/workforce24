import { join } from "node:path";
import { catalogAppsRoot, catalogSkillsRoot, teamPaths } from "../paths.js";
import { readYamlFile } from "../yaml.js";
import { listDirIds, resolveCatalogDir } from "./shared.js";
import type { AppSummary, SkillSummary } from "../types.js";

export function resolveSkillDir(id: string) {
  return resolveCatalogDir(teamPaths().skillsRoot, catalogSkillsRoot, id, "skill.yaml");
}

export function resolveAppDir(id: string) {
  return resolveCatalogDir(teamPaths().appsRoot, catalogAppsRoot, id, "app.yaml");
}

export function readSkill(id: string): SkillSummary | null {
  const resolved = resolveSkillDir(id);
  if (!resolved) return null;
  const skill = readYamlFile<Partial<SkillSummary> & { id?: string }>(join(resolved.dir, "skill.yaml"));
  return {
    id: skill.id ?? id,
    name: skill.name ?? id,
    description: skill.description ?? "",
    software: Array.isArray(skill.software) ? skill.software.map(String) : [],
    tools: Array.isArray(skill.tools) ? skill.tools.map(String) : [],
    procedures: Array.isArray(skill.procedures) ? skill.procedures.map(String) : [],
    source: resolved.source,
  };
}

export function readApp(id: string): AppSummary | null {
  const resolved = resolveAppDir(id);
  if (!resolved) return null;
  const app = readYamlFile<Partial<AppSummary> & { id?: string }>(join(resolved.dir, "app.yaml"));
  return {
    id: app.id ?? id,
    name: app.name ?? id,
    description: app.description ?? "",
    software: Array.isArray(app.software) ? app.software.map(String) : [],
    tools: Array.isArray(app.tools) ? app.tools.map(String) : [],
    procedures: Array.isArray(app.procedures) ? app.procedures.map(String) : [],
    ...(app.ui && typeof app.ui === "object" ? { ui: app.ui } : {}),
    ...(typeof app.version === "string" && app.version.trim()
      ? { version: app.version.trim() }
      : typeof app.version === "number" && Number.isFinite(app.version)
        ? { version: String(app.version) }
        : {}),
    source: resolved.source,
  };
}

export function listSkillIds(): string[] {
  return [
    ...new Set([
      ...listDirIds(teamPaths().skillsRoot, "skill.yaml"),
      ...listDirIds(catalogSkillsRoot, "skill.yaml"),
    ]),
  ].sort();
}

export function listAppIds(): string[] {
  return [
    ...new Set([
      ...listDirIds(teamPaths().appsRoot, "app.yaml"),
      ...listDirIds(catalogAppsRoot, "app.yaml"),
    ]),
  ].sort();
}

export function listSkills(): SkillSummary[] {
  return listSkillIds()
    .map(readSkill)
    .filter((s): s is SkillSummary => s !== null);
}

export function listApps(): AppSummary[] {
  return listAppIds()
    .map(readApp)
    .filter((a): a is AppSummary => a !== null);
}

export function searchApps(query = ""): AppSummary[] {
  const q = query.trim().toLowerCase();
  const apps = listApps();
  if (!q) return apps;
  return apps.filter((a) => {
    const haystack = [
      a.id,
      a.name,
      a.description,
      ...(a.software || []),
      ...(a.tools || []),
      ...(a.procedures || []),
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function searchSkills(query = ""): SkillSummary[] {
  const q = query.trim().toLowerCase();
  const skills = listSkills();
  if (!q) return skills;
  return skills.filter((s) => {
    const haystack = [
      s.id,
      s.name,
      s.description,
      ...(s.software || []),
      ...(s.tools || []),
      ...(s.procedures || []),
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
}

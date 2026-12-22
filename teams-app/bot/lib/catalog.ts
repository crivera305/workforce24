import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { invalidateCatalogAppPlugins } from "./app-registry.js";
import { listCatalogWorkflowSources, resolveCatalogWorkflowSource } from "./catalog-workflow-paths.js";
import {
  catalogAppsRoot,
  catalogDefaultsPath,
  catalogMembersRoot,
  catalogSkillsRoot,
  catalogWorkflowsRoot,
} from "./paths.js";
import { isModelProvider, normalizeProvider } from "./providers.js";
import { assertWorkflowName } from "./workflow-naming.js";
import type { AppUiConfig, MemberDef, WorkflowDef, WorkflowInput, WorkflowStep } from "./types.js";
import { normalizeMemberCategory } from "./member-categories.js";
import {
  normalizeWorkflowInputs,
  normalizeWorkflowStepsInput,
  serializeWorkflowStepsForYaml,
} from "./team.js";
import { readYamlFile, writeTextFile, writeYamlFile } from "./yaml.js";

const idPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function assertId(id: string, kind: string): string {
  const value = id.trim();
  if (!idPattern.test(value)) {
    throw new Error(`Invalid ${kind} id "${id}". Use lowercase letters, numbers, and hyphens.`);
  }
  return value;
}

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(String).map((s) => s.trim()).filter(Boolean))];
}

function catalogAppVersion(value: unknown, fallback = ""): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string" && value.trim()) return value.trim();
  return fallback;
}

export type CatalogDefaults = {
  default_member_template: string | null;
  default_apps: string[];
  default_skills: string[];
};

/** Where an imported skill came from and what was pinned at import time. */
export type CatalogSkillSource = {
  provider: "skillmd";
  slug: string;
  title: string;
  license: string;
  verified: boolean;
  source_repo: string | null;
  commit_sha: string | null;
  raw_sha256: string;
  imported_at: string;
  /** Companion scripts that were deliberately not imported. */
  skipped_scripts: string[];
  /** Other companion files that were not imported. */
  skipped_files: string[];
};

export type CatalogApp = {
  id: string;
  name: string;
  description: string;
  software: string[];
  tools: string[];
  procedures: string[];
  ui?: AppUiConfig;
  version: string;
  is_default: boolean;
};

export type CatalogSkill = {
  id: string;
  name: string;
  description: string;
  software: string[];
  tools: string[];
  procedures: string[];
  is_default: boolean;
  source: CatalogSkillSource | null;
};

export function readCatalogSkillSource(id: string): CatalogSkillSource | null {
  const path = join(catalogSkillsRoot, id, "source.json");
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as CatalogSkillSource;
  } catch (err) {
    console.warn(
      `[catalog] could not read skill source.json for ${id}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

export function writeCatalogSkillSource(id: string, source: CatalogSkillSource): void {
  writeTextFile(join(catalogSkillsRoot, id, "source.json"), `${JSON.stringify(source, null, 2)}\n`);
}

export type CatalogMemberTemplate = {
  id: string;
  name: string;
  description: string;
  category: string;
  provider?: string;
  model?: string;
  apps: string[];
  skills: string[];
  autonomous?: boolean;
  instructions?: string;
  is_default: boolean;
};

const defaultsPath = catalogDefaultsPath;

function listDirIds(root: string, file: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .filter((id) => existsSync(join(root, id, file)))
    .sort();
}

export function readCatalogDefaults(): CatalogDefaults {
  if (!existsSync(defaultsPath)) {
    return { default_member_template: null, default_apps: [], default_skills: [] };
  }
  const raw = readYamlFile<Partial<CatalogDefaults>>(defaultsPath);
  const skills = Array.isArray(raw.default_skills)
    ? raw.default_skills.map(String).filter(Boolean)
    : [];
  const apps = Array.isArray(raw.default_apps) ? raw.default_apps.map(String).filter(Boolean) : [];
  const template =
    typeof raw.default_member_template === "string" && raw.default_member_template.trim()
      ? raw.default_member_template.trim()
      : null;
  return {
    default_member_template: template,
    default_apps: [...new Set(apps)],
    default_skills: [...new Set(skills)],
  };
}

export function updateCatalogDefaults(patch: {
  default_member_template?: string | null;
  default_apps?: string[];
  default_skills?: string[];
}): CatalogDefaults {
  const current = readCatalogDefaults();
  let template = current.default_member_template;
  if (patch.default_member_template !== undefined) {
    const value =
      typeof patch.default_member_template === "string"
        ? patch.default_member_template.trim()
        : null;
    if (value) {
      if (!existsSync(join(catalogMembersRoot, value, "member.yaml"))) {
        throw new Error(`Unknown member template "${value}".`);
      }
      template = value;
    } else {
      template = null;
    }
  }

  let skills = current.default_skills;
  if (patch.default_skills !== undefined) {
    const skillIds = listDirIds(catalogSkillsRoot, "skill.yaml");
    const allowed = new Set(skillIds);
    skills = [...new Set(patch.default_skills.map(String).filter((id) => allowed.has(id)))];
  }

  let apps = current.default_apps;
  if (patch.default_apps !== undefined) {
    const appIds = listDirIds(catalogAppsRoot, "app.yaml");
    const allowed = new Set(appIds);
    apps = [...new Set(patch.default_apps.map(String).filter((id) => allowed.has(id)))];
  }

  const next: CatalogDefaults = {
    default_member_template: template,
    default_apps: apps,
    default_skills: skills,
  };
  writeYamlFile(defaultsPath, next);
  return next;
}

export function listCatalogApps(): CatalogApp[] {
  const defaults = readCatalogDefaults();
  const defaultSet = new Set(defaults.default_apps);
  return listDirIds(catalogAppsRoot, "app.yaml").flatMap((id) => {
    const yamlPath = join(catalogAppsRoot, id, "app.yaml");
    if (!existsSync(yamlPath)) return [];
    const app = readYamlFile<Partial<CatalogApp>>(yamlPath);
    return [{
      id: app.id ?? id,
      name: app.name ?? id,
      description: app.description ?? "",
      software: Array.isArray(app.software) ? app.software.map(String) : [],
      tools: Array.isArray(app.tools) ? app.tools.map(String) : [],
      procedures: Array.isArray(app.procedures) ? app.procedures.map(String) : [],
      ...(app.ui && typeof app.ui === "object" ? { ui: app.ui } : {}),
      version: catalogAppVersion(app.version),
      is_default: defaultSet.has(id),
    }];
  });
}

export function getCatalogApp(id: string): CatalogApp | null {
  return listCatalogApps().find((a) => a.id === id) ?? null;
}

function prefixAppProcedures(appId: string, values?: string[]): string[] {
  const prefix = `${appId}.`;
  return [...new Set(asStringList(values).map((v) => (v.startsWith(prefix) ? v : `${prefix}${v}`)))];
}

export function createCatalogApp(input: {
  id: string;
  name: string;
  description?: string;
  software?: string[];
  tools?: string[];
  procedures?: string[];
  instructions?: string;
  version?: string;
}): CatalogApp {
  const id = assertId(input.id, "app");
  if (existsSync(join(catalogAppsRoot, id, "app.yaml"))) {
    throw new Error(`App "${id}" already exists.`);
  }
  const name = input.name.trim();
  if (!name) throw new Error("app name is required");
  const version = catalogAppVersion(input.version, "1.0.0");
  const dir = join(catalogAppsRoot, id);
  mkdirSync(dir, { recursive: true });
  writeYamlFile(join(dir, "app.yaml"), {
    id,
    name,
    version,
    description: input.description?.trim() ?? "",
    software: asStringList(input.software),
    tools: asStringList(input.tools),
    procedures: prefixAppProcedures(id, input.procedures),
  });
  writeTextFile(
    join(dir, "instructions.md"),
    input.instructions?.trim() || `# ${name}\n\n${input.description?.trim() || ""}\n`,
  );
  const app = getCatalogApp(id);
  if (!app) throw new Error(`Failed to create app "${id}".`);
  return app;
}

export function updateCatalogApp(
  id: string,
  patch: {
    name?: string;
    description?: string;
    software?: string[];
    tools?: string[];
    procedures?: string[];
    instructions?: string;
    version?: string;
  },
): CatalogApp {
  const current = getCatalogApp(id);
  if (!current) throw new Error(`Unknown app "${id}".`);
  const dir = join(catalogAppsRoot, id);
  const next = {
    id,
    name: typeof patch.name === "string" ? patch.name.trim() || current.name : current.name,
    version:
      patch.version !== undefined
        ? catalogAppVersion(patch.version) || current.version
        : current.version || "1.0.0",
    description:
      typeof patch.description === "string" ? patch.description.trim() : current.description,
    software: patch.software !== undefined ? asStringList(patch.software) : current.software,
    tools: patch.tools !== undefined ? asStringList(patch.tools) : current.tools,
    procedures:
      patch.procedures !== undefined
        ? prefixAppProcedures(id, patch.procedures)
        : current.procedures,
    ...(current.ui ? { ui: current.ui } : {}),
  };
  if (!next.name) throw new Error("app name cannot be empty");
  writeYamlFile(join(dir, "app.yaml"), next);
  if (typeof patch.instructions === "string") {
    writeTextFile(join(dir, "instructions.md"), patch.instructions);
  }
  const app = getCatalogApp(id);
  if (!app) throw new Error(`Failed to update app "${id}".`);
  return app;
}

export function deleteCatalogApp(id: string): { deleted: true; id: string } {
  if (!getCatalogApp(id)) throw new Error(`Unknown app "${id}".`);
  rmSync(join(catalogAppsRoot, id), { recursive: true, force: true });
  invalidateCatalogAppPlugins();
  const defaults = readCatalogDefaults();
  if (defaults.default_apps.includes(id)) {
    updateCatalogDefaults({
      default_apps: defaults.default_apps.filter((appId) => appId !== id),
    });
  }
  return { deleted: true, id };
}

export function readCatalogAppInstructions(id: string): string {
  const path = join(catalogAppsRoot, id, "instructions.md");
  if (!existsSync(path)) return "";
  return readFileSync(path, "utf8");
}

export function listCatalogSkills(): CatalogSkill[] {
  const defaults = readCatalogDefaults();
  const defaultSet = new Set(defaults.default_skills);
  return listDirIds(catalogSkillsRoot, "skill.yaml").map((id) => {
    const skill = readYamlFile<Partial<CatalogSkill>>(join(catalogSkillsRoot, id, "skill.yaml"));
    return {
      id: skill.id ?? id,
      name: skill.name ?? id,
      description: skill.description ?? "",
      software: Array.isArray(skill.software) ? skill.software.map(String) : [],
      tools: Array.isArray(skill.tools) ? skill.tools.map(String) : [],
      procedures: Array.isArray(skill.procedures) ? skill.procedures.map(String) : [],
      is_default: defaultSet.has(id),
      source: readCatalogSkillSource(id),
    };
  });
}

export function getCatalogSkill(id: string): CatalogSkill | null {
  return listCatalogSkills().find((s) => s.id === id) ?? null;
}

export function createCatalogSkill(input: {
  id: string;
  name: string;
  description?: string;
  software?: string[];
  tools?: string[];
  procedures?: string[];
  instructions?: string;
}): CatalogSkill {
  const id = assertId(input.id, "skill");
  if (existsSync(join(catalogSkillsRoot, id, "skill.yaml"))) {
    throw new Error(`Skill "${id}" already exists.`);
  }
  const name = input.name.trim();
  if (!name) throw new Error("skill name is required");
  const dir = join(catalogSkillsRoot, id);
  mkdirSync(dir, { recursive: true });
  writeYamlFile(join(dir, "skill.yaml"), {
    id,
    name,
    description: input.description?.trim() ?? "",
    software: asStringList(input.software),
    tools: asStringList(input.tools),
    procedures: asStringList(input.procedures),
  });
  writeTextFile(
    join(dir, "instructions.md"),
    input.instructions?.trim() || `# ${name}\n\n${input.description?.trim() || ""}\n`,
  );
  const skill = getCatalogSkill(id);
  if (!skill) throw new Error(`Failed to create skill "${id}".`);
  return skill;
}

export function updateCatalogSkill(
  id: string,
  patch: {
    name?: string;
    description?: string;
    software?: string[];
    tools?: string[];
    procedures?: string[];
    instructions?: string;
  },
): CatalogSkill {
  const current = getCatalogSkill(id);
  if (!current) throw new Error(`Unknown skill "${id}".`);
  const dir = join(catalogSkillsRoot, id);
  const next = {
    id,
    name: typeof patch.name === "string" ? patch.name.trim() || current.name : current.name,
    description:
      typeof patch.description === "string" ? patch.description.trim() : current.description,
    software: patch.software !== undefined ? asStringList(patch.software) : current.software,
    tools: patch.tools !== undefined ? asStringList(patch.tools) : current.tools,
    procedures:
      patch.procedures !== undefined ? asStringList(patch.procedures) : current.procedures,
  };
  if (!next.name) throw new Error("skill name cannot be empty");
  writeYamlFile(join(dir, "skill.yaml"), next);
  if (typeof patch.instructions === "string") {
    writeTextFile(join(dir, "instructions.md"), patch.instructions);
  }
  const skill = getCatalogSkill(id);
  if (!skill) throw new Error(`Failed to update skill "${id}".`);
  return skill;
}

export function deleteCatalogSkill(id: string): { deleted: true; id: string } {
  if (!getCatalogSkill(id)) throw new Error(`Unknown skill "${id}".`);
  rmSync(join(catalogSkillsRoot, id), { recursive: true, force: true });
  const defaults = readCatalogDefaults();
  if (defaults.default_skills.includes(id)) {
    updateCatalogDefaults({
      default_skills: defaults.default_skills.filter((skillId) => skillId !== id),
    });
  }
  return { deleted: true, id };
}

function splitTemplateAssignments(member: Partial<MemberDef>): { apps: string[]; skills: string[] } {
  const appIds = new Set(listDirIds(catalogAppsRoot, "app.yaml"));
  const apps = Array.isArray(member.apps) ? member.apps.map(String) : [];
  const skills = Array.isArray(member.skills) ? member.skills.map(String) : [];
  const appsOut = new Set(apps.filter((id) => appIds.has(id)));
  const skillsOut = skills.filter((id) => !appIds.has(id));
  return { apps: [...appsOut], skills: [...new Set(skillsOut)] };
}

export function listCatalogMemberTemplates(): CatalogMemberTemplate[] {
  const defaults = readCatalogDefaults();
  return listDirIds(catalogMembersRoot, "member.yaml").map((id) => {
    const member = readYamlFile<Partial<MemberDef>>(join(catalogMembersRoot, id, "member.yaml"));
    const { apps, skills } = splitTemplateAssignments(member);
    const templateId = member.id ?? id;
    const templateName = member.name ?? id;
    const templateDescription = member.description ?? "";
    return {
      id: templateId,
      name: templateName,
      description: templateDescription,
      category: normalizeMemberCategory(member.category, "Operations"),
      provider: member.provider,
      model: member.model,
      apps,
      skills,
      autonomous: Boolean(member.delegation?.autonomous),
      instructions: readCatalogMemberInstructions(id),
      is_default: defaults.default_member_template === id,
    };
  });
}

export function getCatalogMemberTemplate(id: string): CatalogMemberTemplate | null {
  return listCatalogMemberTemplates().find((e) => e.id === id) ?? null;
}

export function createCatalogMemberTemplate(input: {
  id: string;
  name: string;
  description?: string;
  category?: string;
  provider?: string;
  model?: string;
  apps?: string[];
  skills?: string[];
  autonomous?: boolean;
  instructions?: string;
}): CatalogMemberTemplate {
  const id = assertId(input.id, "member template");
  mkdirSync(catalogMembersRoot, { recursive: true });
  if (existsSync(join(catalogMembersRoot, id, "member.yaml"))) {
    throw new Error(`Member template "${id}" already exists.`);
  }
  const name = input.name.trim();
  if (!name) throw new Error("member template name is required");
  const allowedApps = new Set(listDirIds(catalogAppsRoot, "app.yaml"));
  const allowedSkills = new Set(listDirIds(catalogSkillsRoot, "skill.yaml"));
  const apps = asStringList(input.apps).filter((appId) => allowedApps.has(appId));
  const skills = asStringList(input.skills).filter((skillId) => allowedSkills.has(skillId));
  const dir = join(catalogMembersRoot, id);
  mkdirSync(join(dir, "assigned-apps"), { recursive: true });
  mkdirSync(join(dir, "assigned-skills"), { recursive: true });
  const description = input.description?.trim() ?? "";
  const member = {
    id,
    name,
    description,
    category: normalizeMemberCategory(input.category, "Operations"),
    provider: normalizeProvider(input.provider),
    model: input.model?.trim() || "auto",
    delegation: { autonomous: Boolean(input.autonomous) },
    apps,
    skills,
  };
  writeYamlFile(join(dir, "member.yaml"), member);
  writeTextFile(
    join(dir, "instructions.md"),
    input.instructions?.trim() || `# ${name}\n\n${member.description}\n`,
  );
  writeYamlFile(join(dir, "permissions.yaml"), {
    members: [],
    knowledge: [],
    tools: [],
    workflows: [],
  });
  for (const appId of apps) {
    writeYamlFile(join(dir, "assigned-apps", `${appId}.yaml`), {
      app_id: appId,
      permissions: { tools: [], procedures: [] },
    });
  }
  for (const skillId of skills) {
    writeYamlFile(join(dir, "assigned-skills", `${skillId}.yaml`), {
      skill_id: skillId,
      permissions: { tools: [], procedures: [] },
    });
  }
  const created = getCatalogMemberTemplate(id);
  if (!created) throw new Error(`Failed to create member template "${id}".`);
  return created;
}

export function updateCatalogMemberTemplate(
  id: string,
  patch: {
    name?: string;
    description?: string;
    category?: string;
    provider?: string;
    model?: string;
    apps?: string[];
    skills?: string[];
    autonomous?: boolean;
    instructions?: string;
  },
): CatalogMemberTemplate {
  const current = getCatalogMemberTemplate(id);
  if (!current) throw new Error(`Unknown member template "${id}".`);
  const dir = join(catalogMembersRoot, id);
  const path = join(dir, "member.yaml");
  const raw = readYamlFile<Partial<MemberDef>>(path);
  const allowedApps = new Set(listDirIds(catalogAppsRoot, "app.yaml"));
  const allowedSkills = new Set(listDirIds(catalogSkillsRoot, "skill.yaml"));
  const apps =
    patch.apps !== undefined
      ? asStringList(patch.apps).filter((appId) => allowedApps.has(appId))
      : current.apps;
  const skills =
    patch.skills !== undefined
      ? asStringList(patch.skills).filter((skillId) => allowedSkills.has(skillId))
      : current.skills;
  const provider = isModelProvider(patch.provider)
    ? patch.provider
    : normalizeProvider(current.provider);
  const nextName = typeof patch.name === "string" ? patch.name.trim() || current.name : current.name;
  const nextDescription =
    typeof patch.description === "string" ? patch.description.trim() : current.description;
  const next = {
    id,
    name: nextName,
    description: nextDescription,
    category:
      typeof patch.category === "string"
        ? normalizeMemberCategory(patch.category, current.category)
        : current.category,
    provider,
    model: typeof patch.model === "string" ? patch.model.trim() || current.model || "auto" : current.model || "auto",
    delegation: {
      autonomous:
        typeof patch.autonomous === "boolean"
          ? patch.autonomous
          : Boolean(raw.delegation?.autonomous),
    },
    apps,
    skills,
  };
  if (!next.name) throw new Error("member template name cannot be empty");
  writeYamlFile(path, next);

  const assignedAppsRoot = join(dir, "assigned-apps");
  mkdirSync(assignedAppsRoot, { recursive: true });
  for (const appId of apps) {
    const assignedPath = join(assignedAppsRoot, `${appId}.yaml`);
    if (!existsSync(assignedPath)) {
      writeYamlFile(assignedPath, {
        app_id: appId,
        permissions: { tools: [], procedures: [] },
      });
    }
  }
  if (existsSync(assignedAppsRoot)) {
    for (const file of readdirSync(assignedAppsRoot)) {
      if (!file.endsWith(".yaml")) continue;
      const appId = file.replace(/\.yaml$/, "");
      if (!apps.includes(appId)) rmSync(join(assignedAppsRoot, file), { force: true });
    }
  }

  const assignedRoot = join(dir, "assigned-skills");
  mkdirSync(assignedRoot, { recursive: true });
  for (const skillId of skills) {
    const assignedPath = join(assignedRoot, `${skillId}.yaml`);
    if (!existsSync(assignedPath)) {
      writeYamlFile(assignedPath, {
        skill_id: skillId,
        permissions: { tools: [], procedures: [] },
      });
    }
  }
  if (existsSync(assignedRoot)) {
    for (const file of readdirSync(assignedRoot)) {
      if (!file.endsWith(".yaml")) continue;
      const skillId = file.replace(/\.yaml$/, "");
      if (!skills.includes(skillId)) rmSync(join(assignedRoot, file), { force: true });
    }
  }

  if (typeof patch.instructions === "string") {
    writeTextFile(join(dir, "instructions.md"), patch.instructions);
  }
  const updated = getCatalogMemberTemplate(id);
  if (!updated) throw new Error(`Failed to update member template "${id}".`);
  return updated;
}

export function deleteCatalogMemberTemplate(id: string): { deleted: true; id: string } {
  if (!getCatalogMemberTemplate(id)) throw new Error(`Unknown member template "${id}".`);
  rmSync(join(catalogMembersRoot, id), { recursive: true, force: true });
  const defaults = readCatalogDefaults();
  if (defaults.default_member_template === id) {
    updateCatalogDefaults({ default_member_template: null });
  }
  return { deleted: true, id };
}

export type CatalogWorkflowTemplate = {
  id: string;
  name: string;
  description: string;
  inputs?: WorkflowInput[];
  steps: WorkflowStep[];
  /** App package that ships this workflow, when the template lives inside that app. */
  app?: string;
};

function readCatalogWorkflowTemplate(
  id: string,
  dir: string,
  app: string | null,
): CatalogWorkflowTemplate {
  const workflow = readYamlFile<Partial<WorkflowDef>>(join(dir, "workflow.yaml"));
  return {
    id: workflow.id ?? id,
    name: workflow.name ?? id,
    description: workflow.description ?? "",
    inputs: normalizeWorkflowInputs(workflow.inputs),
    steps: normalizeWorkflowStepsInput(workflow.steps ?? [], false),
    ...(app ? { app } : {}),
  };
}

export function listCatalogWorkflows(): CatalogWorkflowTemplate[] {
  const workflows: CatalogWorkflowTemplate[] = [];
  for (const source of listCatalogWorkflowSources()) {
    if (!existsSync(join(source.dir, "workflow.yaml"))) continue;
    workflows.push(readCatalogWorkflowTemplate(source.id, source.dir, source.app));
  }
  return workflows;
}

export function getCatalogWorkflow(id: string): CatalogWorkflowTemplate | null {
  return listCatalogWorkflows().find((w) => w.id === id) ?? null;
}

export function createCatalogWorkflow(input: {
  id: string;
  name: string;
  description?: string;
  inputs?: unknown;
  steps?: WorkflowStep[];
}): CatalogWorkflowTemplate {
  const id = assertId(input.id, "workflow template");
  if (resolveCatalogWorkflowSource(id)) {
    throw new Error(`Workflow template "${id}" already exists.`);
  }
  const name = input.name.trim();
  if (!name) throw new Error("workflow template name is required");
  assertWorkflowName(name);
  const dir = join(catalogWorkflowsRoot, id);
  mkdirSync(dir, { recursive: true });
  const inputs = normalizeWorkflowInputs(input.inputs);
  const steps = normalizeWorkflowStepsInput(input.steps ?? []);
  const workflow: WorkflowDef = {
    id,
    name,
    description: input.description?.trim() ?? "",
    members: [],
    ...(inputs.length ? { inputs } : {}),
    steps,
  };
  writeYamlFile(join(dir, "workflow.yaml"), {
    ...workflow,
    steps: serializeWorkflowStepsForYaml(steps),
  });
  return {
    id: workflow.id,
    name: workflow.name,
    description: workflow.description,
    inputs: workflow.inputs ?? [],
    steps: workflow.steps ?? [],
  };
}

export function updateCatalogWorkflow(
  id: string,
  patch: {
    name?: string;
    description?: string;
    inputs?: unknown;
    steps?: WorkflowStep[];
  },
): CatalogWorkflowTemplate {
  const current = getCatalogWorkflow(id);
  if (!current) throw new Error(`Unknown workflow template "${id}".`);
  const source = resolveCatalogWorkflowSource(id);
  if (!source) throw new Error(`Unknown workflow template "${id}".`);
  const dir = source.dir;
  const inputs =
    patch.inputs !== undefined
      ? normalizeWorkflowInputs(patch.inputs)
      : current.inputs ?? [];
  const steps = normalizeWorkflowStepsInput(
    Array.isArray(patch.steps) ? patch.steps : current.steps,
  );
  const next: WorkflowDef = {
    id,
    name: typeof patch.name === "string" ? patch.name.trim() || current.name : current.name,
    description: typeof patch.description === "string" ? patch.description.trim() : current.description,
    members: [],
    ...(inputs.length ? { inputs } : {}),
    steps,
  };
  assertWorkflowName(next.name);
  writeYamlFile(join(dir, "workflow.yaml"), {
    ...next,
    steps: serializeWorkflowStepsForYaml(steps),
  });
  return {
    id: next.id,
    name: next.name,
    description: next.description,
    inputs: next.inputs ?? [],
    steps: next.steps ?? [],
    ...(source.app ? { app: source.app } : {}),
  };
}

export function deleteCatalogWorkflow(id: string): { deleted: true; id: string } {
  const source = resolveCatalogWorkflowSource(id);
  if (!source) throw new Error(`Unknown workflow template "${id}".`);
  rmSync(source.dir, { recursive: true, force: true });
  return { deleted: true, id };
}

export function listCatalogSummary(): {
  defaults: CatalogDefaults;
  apps: CatalogApp[];
  skills: CatalogSkill[];
  workflows: CatalogWorkflowTemplate[];
  member_templates: CatalogMemberTemplate[];
} {
  return {
    defaults: readCatalogDefaults(),
    apps: listCatalogApps(),
    skills: listCatalogSkills(),
    workflows: listCatalogWorkflows(),
    member_templates: listCatalogMemberTemplates(),
  };
}

/** Instructions markdown for a catalog member template, when present. */
export function readCatalogMemberInstructions(id: string): string {
  const path = join(catalogMembersRoot, id, "instructions.md");
  if (!existsSync(path)) return "";
  return readFileSync(path, "utf8");
}

export function readCatalogSkillInstructions(id: string): string {
  const path = join(catalogSkillsRoot, id, "instructions.md");
  if (!existsSync(path)) return "";
  return readFileSync(path, "utf8");
}

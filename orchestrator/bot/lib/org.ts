import { randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync } from "node:fs";
import { join, normalize, resolve } from "node:path";
import {
  assertSupportedModel,
  defaultModelForProvider,
  normalizeProvider,
  type ModelProvider,
} from "./models.js";
import { assertNoSecretsInConfig } from "./app-credentials.js";
import { isAppEnabled, isMemberDisabled, isMemberInstalled, isSkillEnabled } from "./team-settings.js";
import { resolveCatalogWorkflowSource } from "./catalog-workflow-paths.js";
import { isKnownWorkflowStepType } from "./catalog-plugin-scan.js";
import {
  catalogAppsRoot,
  catalogMembersRoot,
  catalogSkillsRoot,
  currentTeamId,
  ensureMemberLayout,
  ensureMemberWorkspace,
  listMemberConfigIds,
  memberRuntimeRoot,
  memberWorkspaceDir,
  teamPaths,
} from "./paths.js";
import type {
  AppUiConfig,
  MemberDef,
  WorkflowInput,
  WorkflowStep,
  WorkflowStepType,
  WorkflowDef,
} from "./types.js";
import { readYamlFile, writeTextFile, writeYamlFile } from "./yaml.js";

export type MemberPermissions = {
  members: string[];
  knowledge: string[];
  tools: string[];
  workflows: string[];
};

export type SkillSummary = {
  id: string;
  name: string;
  description: string;
  software: string[];
  tools: string[];
  procedures: string[];
  ui?: AppUiConfig;
  version?: string;
  /** Where the definition came from: this org's override or the shared catalog. */
  source?: "org" | "catalog";
};

/** Product integration definition (`catalog/apps` or team override). */
export type AppSummary = SkillSummary;

export type SkillPermissions = {
  tools: string[];
  procedures: string[];
};

export type AppPermissions = SkillPermissions;

export type AssignedSkill = {
  skill_id: string;
  permissions: SkillPermissions;
};

export type AssignedApp = {
  app_id: string;
  permissions: AppPermissions;
};

export type AssignedSkillView = SkillSummary & {
  assignment: AssignedSkill;
};

export type AssignedAppView = AppSummary & {
  assignment: AssignedApp;
};

const memberIdPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Subdirectories of `root` that contain `file`, sorted. */
function listDirIds(root: string, file: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .filter((id) => existsSync(join(root, id, file)))
    .sort();
}

/**
 * Resolve a skill or workflow id: this org's copy wins, then the shared catalog.
 * Returns the directory it lives in, or null.
 */
function resolveCatalogDir(
  orgRoot: string,
  catalogRoot: string,
  id: string,
  file: string,
): { dir: string; source: "org" | "catalog" } | null {
  const orgDir = join(orgRoot, id);
  if (existsSync(join(orgDir, file))) return { dir: orgDir, source: "org" };
  const catalogDir = join(catalogRoot, id);
  if (existsSync(join(catalogDir, file))) return { dir: catalogDir, source: "catalog" };
  return null;
}

export function listMemberIds(): string[] {
  return listMemberConfigIds();
}

function normalizeMemberAssignments(raw: Partial<MemberDef>): MemberDef {
  const appIdSet = new Set(listAppIds());
  const apps = new Set<string>();
  const skills: string[] = [];
  for (const id of Array.isArray(raw.apps) ? raw.apps.map(String) : []) {
    if (appIdSet.has(id)) apps.add(id);
    else if (resolveSkillDir(id)) skills.push(id);
  }
  for (const id of Array.isArray(raw.skills) ? raw.skills.map(String) : []) {
    if (appIdSet.has(id)) apps.add(id);
    else skills.push(id);
  }
  const local_backend =
    raw.local_backend === "splash" || raw.local_backend === "lmstudio"
      ? raw.local_backend
      : undefined;
  return {
    id: String(raw.id || ""),
    name: String(raw.name || raw.id || ""),
    description: String(raw.description || ""),
    provider: raw.provider,
    local_backend,
    model: String(raw.model || "auto"),
    delegation: { autonomous: Boolean(raw.delegation?.autonomous) },
    apps: [...apps],
    skills: [...new Set(skills)],
  };
}

export function readMember(id: string): MemberDef {
  ensureMemberLayout(id);
  const raw = readYamlFile<MemberDef & { role?: string }>(
    join(teamPaths().membersRoot, id, "member.yaml"),
  );
  // `role` is no longer part of the member model; drop it from older files.
  delete raw.role;
  return normalizeMemberAssignments(raw);
}

export function listMembers(): MemberDef[] {
  return listMemberIds().map(readMember);
}

/** Workflow ids linked to a member, through the workflow's members list or the member's permissions. */
export function linkedWorkflowIds(memberId: string): string[] {
  const permissions = readMemberPermissions(memberId);
  return listWorkflows()
    .filter((w) => (w.members ?? []).includes(memberId) || (permissions.workflows ?? []).includes(w.id))
    .map((w) => w.id);
}

export function listMemberTemplateIds(): string[] {
  return listDirIds(catalogMembersRoot, "member.yaml").filter(
    (id) => isMemberInstalled(id) && !isMemberDisabled(id),
  );
}

export function listMemberTemplates(): Array<{ id: string; name: string; description: string }> {
  return listMemberTemplateIds().map((id) => {
    const t = readYamlFile<Partial<MemberDef>>(join(catalogMembersRoot, id, "member.yaml"));
    return {
      id,
      name: t.name ?? id,
      description: t.description ?? "",
    };
  });
}

export function memberExists(id: string): boolean {
  ensureMemberLayout(id);
  return existsSync(join(teamPaths().membersRoot, id, "member.yaml"));
}

export type MemberGuidanceFile = {
  name: string;
  path: string;
  content: string;
};

/** Standard generic AGENTS.md entrypoint written to each member root. */
export function defaultMemberAgentsMd(): string {
  return [
    "# AGENTS.md",
    "",
    "Entrypoint for this member. Follow the referenced files in order.",
    "",
    "## Core files",
    "",
    "- [`instructions.md`](./instructions.md) — Role, goals, priorities, and operating instructions.",
    "- [`member.yaml`](./member.yaml) — Identity, model configuration, and assigned apps/skills.",
    "- [`permissions.yaml`](./permissions.yaml) — Granted tools, workflows, and delegation rules.",
    "",
    "## Modular guidance",
    "",
    "- `policies/` — Guardrails, compliance, security, and escalation policies (`*.md` files loaded automatically).",
    "- `rules/` — Domain rules, coding/operational standards, and formatting conventions (`*.md` files loaded automatically).",
    "",
  ].join("\n");
}

function readMemberGuidanceDir(
  memberDir: string,
  baseRel: string,
  folder: "policies" | "rules",
): MemberGuidanceFile[] {
  const dir = join(memberDir, folder);
  if (!existsSync(dir)) return [];
  let entries: string[];
  try {
    entries = readdirSync(dir)
      .filter((name) => name.toLowerCase().endsWith(".md"))
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
  const files: MemberGuidanceFile[] = [];
  for (const name of entries) {
    const full = join(dir, name);
    try {
      if (!statSync(full).isFile()) continue;
      files.push({
        name,
        path: `${baseRel}/${folder}/${name}`,
        content: readFileSync(full, "utf8"),
      });
    } catch {
      // Skip unreadable file entries.
    }
  }
  return files;
}

export async function updateMember(
  id: string,
  patch: {
    name?: string;
    description?: string;
    provider?: ModelProvider | string;
    model?: string;
    local_backend?: string;
    autonomous?: boolean;
    agents_md?: string;
    instructions?: string;
  },
): Promise<MemberDef> {
  if (!memberExists(id)) {
    throw new Error(`Unknown member "${id}".`);
  }

  const member = readMember(id);
  if (typeof patch.name === "string") {
    const name = patch.name.trim();
    if (!name) throw new Error("name cannot be empty");
    member.name = name;
  }
  if (typeof patch.description === "string") {
    const description = patch.description.trim();
    if (!description) throw new Error("description cannot be empty");
    member.description = description;
  }
  if (patch.provider !== undefined) {
    member.provider = normalizeProvider(patch.provider);
  }
  const provider = normalizeProvider(member.provider);
  member.provider = provider;
  if (patch.local_backend === "splash" || patch.local_backend === "lmstudio") {
    member.local_backend = patch.local_backend;
  } else if (patch.local_backend === "") {
    delete member.local_backend;
  }
  if (typeof patch.model === "string") {
    member.model = await assertSupportedModel(patch.model, provider);
  } else if (patch.provider !== undefined) {
    // Provider changed without an explicit model: pick a valid default.
    member.model = await assertSupportedModel(
      defaultModelForProvider(provider),
      provider,
    );
  }
  if (typeof patch.autonomous === "boolean") {
    member.delegation = { autonomous: patch.autonomous };
  }

  const dir = join(teamPaths().membersRoot, id);
  writeYamlFile(join(dir, "member.yaml"), member);
  if (typeof patch.agents_md === "string") {
    writeTextFile(join(dir, "AGENTS.md"), patch.agents_md);
  }
  if (typeof patch.instructions === "string") {
    writeTextFile(join(dir, "instructions.md"), patch.instructions);
  }
  return member;
}

function nextDuplicateMemberId(sourceId: string): string {
  const base = `${sourceId}-copy`;
  if (!memberExists(base)) return base;
  for (let n = 2; n < 1000; n++) {
    const candidate = `${sourceId}-copy-${n}`;
    if (!memberExists(candidate)) return candidate;
  }
  throw new Error(`Could not allocate a duplicate id for "${sourceId}".`);
}

/** Clone an org member (definition, instructions, permissions, skills). Chats are not copied. */
export async function duplicateMember(
  sourceId: string,
  input: { id?: string; name?: string } = {},
): Promise<MemberDef> {
  if (!memberExists(sourceId)) {
    throw new Error(`Unknown member "${sourceId}".`);
  }

  const source = readMember(sourceId);
  const id = (input.id || nextDuplicateMemberId(sourceId)).trim();
  if (!memberIdPattern.test(id)) {
    throw new Error(`Invalid member id "${id}". Use lowercase letters, numbers, and hyphens.`);
  }
  if (memberExists(id)) {
    throw new Error(`Member "${id}" already exists.`);
  }

  const sourceDir = join(teamPaths().membersRoot, sourceId);
  const destDir = join(teamPaths().membersRoot, id);
  cpSync(sourceDir, destDir, { recursive: true });

  const name =
    (input.name || "").trim() ||
    (source.name.endsWith(" (copy)") ? source.name : `${source.name} (copy)`);
  const member: MemberDef = {
    ...source,
    id,
    name,
  };
  writeYamlFile(join(destDir, "member.yaml"), member);
  ensureMemberWorkspace(id);
  return member;
}

export async function createMember(input: {
  id: string;
  name: string;
  description: string;
  provider?: ModelProvider | string;
  model: string;
  autonomous?: boolean;
  apps?: string[];
  skills?: string[];
  /** Copy instructions, permissions, and assigned apps/skills from a shared catalog template. */
  template?: string;
}): Promise<MemberDef> {
  if (!memberIdPattern.test(input.id)) {
    throw new Error(`Invalid member id "${input.id}". Use lowercase letters, numbers, and hyphens.`);
  }
  if (memberExists(input.id)) {
    throw new Error(`Member "${input.id}" already exists.`);
  }

  const templateDir = input.template ? join(catalogMembersRoot, input.template) : null;
  if (templateDir && !existsSync(join(templateDir, "member.yaml"))) {
    throw new Error(`Unknown member template "${input.template}".`);
  }
  if (input.template && !isMemberInstalled(input.template)) {
    throw new Error(`Member template "${input.template}" is not installed.`);
  }
  if (input.template && isMemberDisabled(input.template)) {
    throw new Error(`Member template "${input.template}" is disabled.`);
  }
  const template = templateDir
    ? normalizeMemberAssignments(
        readYamlFile<Partial<MemberDef>>(join(templateDir, "member.yaml")),
      )
    : null;

  const apps = input.apps ?? template?.apps ?? [];
  const skills = input.skills ?? template?.skills ?? [];
  for (const appId of apps) {
    if (!resolveAppDir(appId)) {
      throw new Error(`Unknown app "${appId}". Add it to the catalog or this team first.`);
    }
  }
  for (const skillId of skills) {
    if (!resolveSkillDir(skillId)) {
      throw new Error(`Unknown skill "${skillId}". Add it to the catalog or this team first.`);
    }
  }

  const provider = normalizeProvider(input.provider ?? template?.provider);
  const model = await assertSupportedModel(
    input.model || template?.model || defaultModelForProvider(provider),
    provider,
  );
  const member: MemberDef = {
    id: input.id,
    name: input.name || template?.name || input.id,
    description: input.description || template?.description || "",
    provider,
    model,
    delegation: { autonomous: input.autonomous ?? template?.delegation?.autonomous ?? false },
    apps,
    skills,
  };

  const dir = join(teamPaths().membersRoot, input.id);
  if (templateDir) {
    // Copy the template, then write the org's own member.yaml over it.
    cpSync(templateDir, dir, { recursive: true });
    writeYamlFile(join(dir, "member.yaml"), member);
    if (!existsSync(join(dir, "AGENTS.md"))) {
      writeTextFile(join(dir, "AGENTS.md"), defaultMemberAgentsMd());
    }
    ensureMemberWorkspace(member.id);
    return member;
  }

  writeYamlFile(join(dir, "member.yaml"), member);
  writeTextFile(join(dir, "AGENTS.md"), defaultMemberAgentsMd());
  writeTextFile(
    join(dir, "instructions.md"),
    `# ${member.name}\n\n${member.description}\n`,
  );
  writeYamlFile(join(dir, "permissions.yaml"), {
    members: [],
    knowledge: [],
    tools: [],
    workflows: [],
  });

  for (const skillId of skills) {
    writeYamlFile(join(dir, "assigned-skills", `${skillId}.yaml`), {
      skill_id: skillId,
      permissions: {
        tools: [],
        procedures: [],
      },
    });
  }

  ensureMemberWorkspace(member.id);
  return member;
}

/**
 * Workflows available to this team — folders under `team/<id>/workflows/` only.
 * Catalog templates stay in `listCatalogWorkflows` / create-from-template; they are
 * not listed until copied onto the team filesystem.
 */
export function listWorkflowIds(): string[] {
  return listDirIds(teamPaths().workflowsRoot, "workflow.yaml").sort();
}

function resolveWorkflow(id: string) {
  const teamDir = join(teamPaths().workflowsRoot, id);
  if (existsSync(join(teamDir, "workflow.yaml"))) {
    return { dir: teamDir, source: "org" as const, configRef: `team/${teamPaths().teamId}/workflows/${id}/workflow.yaml` };
  }
  const catalog = resolveCatalogWorkflowSource(id);
  if (!catalog) return null;
  return { dir: catalog.dir, source: "catalog" as const, configRef: catalog.configRef };
}

function coerceWorkflowStep(item: unknown, index: number, strict: boolean): WorkflowStep | null {
  const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
  const type = String(row.type || "");
  if (!isKnownWorkflowStepType(type)) {
    if (strict) throw new Error(`Unsupported workflow step type "${type}".`);
    return null;
  }
  // Positional only — matches {{steps.N}}. Authored YAML `id` is ignored.
  return {
    id: `step-${index + 1}`,
    name: String(row.name || type || `Step ${index + 1}`).trim() || `Step ${index + 1}`,
    type: type as WorkflowStepType,
    config:
      row.config && typeof row.config === "object" && !Array.isArray(row.config)
        ? { ...(row.config as Record<string, unknown>) }
        : {},
  };
}

export function normalizeWorkflowStepsInput(raw: unknown, strict = true): WorkflowStep[] {
  if (!Array.isArray(raw)) return [];
  const out: WorkflowStep[] = [];
  raw.forEach((item, index) => {
    const step = coerceWorkflowStep(item, index, strict);
    if (!step) return;
    out.push(step);
  });
  return out;
}

/** Persist steps without `id` — runtime assigns step-1…step-N from order. */
export function serializeWorkflowStepsForYaml(steps: WorkflowStep[]): Array<{
  name: string;
  type: WorkflowStepType;
  config: Record<string, unknown>;
}> {
  return steps.map((step) => ({
    name: step.name,
    type: step.type,
    config: step.config && typeof step.config === "object" ? { ...step.config } : {},
  }));
}

export function readWorkflow(id: string): WorkflowDef {
  const resolved = resolveWorkflow(id);
  if (!resolved) throw new Error(`Unknown workflow "${id}".`);
  const raw = readYamlFile<WorkflowDef>(join(resolved.dir, "workflow.yaml"));
  return {
    id: raw.id ?? id,
    name: raw.name ?? id,
    description: raw.description ?? "",
    members: Array.isArray(raw.members) ? raw.members.map(String) : [],
    inputs: normalizeWorkflowInputs(raw.inputs),
    steps: normalizeWorkflowStepsInput(raw.steps ?? [], false),
  };
}

/** Normalize declared run inputs; drops entries without a usable key. */
export function normalizeWorkflowInputs(raw: unknown): WorkflowInput[] {
  if (!Array.isArray(raw)) return [];
  const out: WorkflowInput[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const key = String(row.key || "").trim();
    // Input keys are template paths: letters, digits, underscores, hyphens.
    if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(key) || seen.has(key)) continue;
    seen.add(key);
    const label = String(row.label || "").trim();
    const placeholder = String(row.placeholder || "").trim();
    out.push({
      key,
      ...(label ? { label } : {}),
      ...(row.required === false ? { required: false } : { required: true }),
      ...(placeholder ? { placeholder } : {}),
    });
  }
  return out;
}

export function listWorkflows(): WorkflowDef[] {
  return listWorkflowIds().map(readWorkflow);
}

export function workflowExists(id: string): boolean {
  return resolveWorkflow(id) !== null;
}

/** Repo-relative path of the workflow definition this org actually uses. */
export function workflowConfigRef(id: string): string {
  const resolved = resolveWorkflow(id);
  if (resolved?.configRef) return resolved.configRef;
  return `team/${teamPaths().teamId}/workflows/${id}/workflow.yaml`;
}

/**
 * Workflow ids are server-generated UUIDs. They are never read from a request
 * body and never change after creation, so webhook URLs, execution records, and
 * member permissions that reference them stay valid.
 */
export function newWorkflowId(): string {
  return randomUUID();
}

/** Write a workflow definition to the org's workflows folder. Id is authoritative. */
function writeWorkflowRecord(input: {
  id: string;
  name: string;
  description?: string;
  members?: string[];
  inputs?: unknown;
  steps?: unknown;
}): WorkflowDef {
  const id = String(input.id || "").trim();
  if (!memberIdPattern.test(id)) {
    throw new Error(`Invalid workflow id "${id}".`);
  }
  const name = String(input.name || "").trim();
  if (!name) throw new Error("Workflow name is required.");

  const existing = workflowExists(id) ? readWorkflow(id) : null;
  // `inputs` is optional: keep whatever was saved unless the caller sends a list.
  const inputs =
    input.inputs !== undefined
      ? normalizeWorkflowInputs(input.inputs)
      : existing?.inputs ?? [];

  const steps = normalizeWorkflowStepsInput(input.steps ?? []);
  const workflow: WorkflowDef = {
    id,
    name,
    description: String(input.description || "").trim(),
    members: Array.isArray(input.members)
      ? [...new Set(input.members.map(String).filter(Boolean))]
      : [],
    ...(inputs.length ? { inputs } : {}),
    steps,
  };

  const yamlDoc = {
    ...workflow,
    steps: serializeWorkflowStepsForYaml(steps),
  };
  assertNoSecretsInConfig(yamlDoc, `workflow "${id}" workflow.yaml`);

  const dir = join(teamPaths().workflowsRoot, id);
  mkdirSync(dir, { recursive: true });
  writeYamlFile(join(dir, "workflow.yaml"), yamlDoc);
  return workflow;
}

/**
 * Create an org-local workflow. The id is always generated here; callers cannot
 * supply or influence it.
 */
export function createWorkflow(input: {
  name: string;
  description?: string;
  members?: string[];
  inputs?: unknown;
  steps?: unknown;
}): WorkflowDef {
  let id = newWorkflowId();
  // A UUID collision is practically impossible, but never silently overwrite.
  while (workflowExists(id)) id = newWorkflowId();
  return writeWorkflowRecord({ ...input, id });
}

/**
 * Copy a workflow onto the team filesystem with a new id.
 * Member assignments are not copied unless `members` is provided — so you can
 * customize the copy before assigning it.
 */
export function duplicateWorkflow(
  sourceId: string,
  input: { name?: string; members?: string[] } = {},
): WorkflowDef {
  const safeId = String(sourceId || "").trim();
  if (!workflowExists(safeId)) {
    throw new Error(`Unknown workflow "${safeId}".`);
  }
  const source = readWorkflow(safeId);
  const name =
    typeof input.name === "string" && input.name.trim()
      ? input.name.trim()
      : `${source.name || safeId} (copy)`;
  const members = Array.isArray(input.members)
    ? [...new Set(input.members.map(String).filter(Boolean))]
    : [];
  return createWorkflow({
    name,
    description: source.description,
    members,
    inputs: source.inputs ?? [],
    steps: source.steps ?? [],
  });
}

/** Update a workflow's editable fields. The id is fixed and cannot be patched. */
export function updateWorkflow(
  id: string,
  patch: {
    name?: string;
    description?: string;
    members?: string[];
    inputs?: unknown;
    steps?: unknown;
  },
): WorkflowDef {
  if (!workflowExists(id)) throw new Error(`Unknown workflow "${id}".`);
  const current = readWorkflow(id);
  return writeWorkflowRecord({
    id,
    name: patch.name !== undefined ? patch.name : current.name,
    description: patch.description !== undefined ? patch.description : current.description,
    members: patch.members !== undefined ? patch.members : current.members,
    inputs: patch.inputs !== undefined ? patch.inputs : current.inputs ?? [],
    steps: patch.steps !== undefined ? patch.steps : current.steps,
  });
}

/**
 * Permanently remove a workflow from this team's filesystem
 * (`team/<id>/workflows/<workflow-id>/`) and drop member permission links.
 * Catalog templates are not deleted.
 */
export function deleteWorkflow(id: string): { deleted: true; id: string } {
  const safeId = String(id || "").trim();
  if (!memberIdPattern.test(safeId)) {
    throw new Error(`Invalid workflow id "${id}".`);
  }
  const dir = join(teamPaths().workflowsRoot, safeId);
  const yamlPath = join(dir, "workflow.yaml");
  if (!existsSync(yamlPath)) {
    throw new Error(`Unknown workflow "${safeId}" on this team's filesystem.`);
  }

  for (const memberId of listMemberIds()) {
    try {
      const perms = readMemberPermissions(memberId);
      if (!(perms.workflows ?? []).includes(safeId)) continue;
      writeYamlFile(join(teamPaths().membersRoot, memberId, "permissions.yaml"), {
        ...perms,
        workflows: (perms.workflows ?? []).filter((wfId) => wfId !== safeId),
      });
    } catch {
      // ignore corrupt permission files
    }
  }

  rmSync(dir, { recursive: true, force: true });
  return { deleted: true, id: safeId };
}

function resolveSkillDir(id: string) {
  return resolveCatalogDir(teamPaths().skillsRoot, catalogSkillsRoot, id, "skill.yaml");
}

function resolveAppDir(id: string) {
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

function assignedSkillPath(memberId: string, skillId: string): string {
  return join(teamPaths().membersRoot, memberId, "assigned-skills", `${skillId}.yaml`);
}

function assignedAppPath(memberId: string, appId: string): string {
  return join(teamPaths().membersRoot, memberId, "assigned-apps", `${appId}.yaml`);
}

function normalizeSkillPermissions(
  skill: SkillSummary,
  input?: Partial<SkillPermissions> | null,
): SkillPermissions {
  const allowedTools = new Set(skill.tools);
  const allowedProcedures = new Set(skill.procedures);
  const tools = Array.isArray(input?.tools)
    ? input!.tools.map(String).filter((t) => allowedTools.has(t))
    : [];
  const procedures = Array.isArray(input?.procedures)
    ? input!.procedures.map(String).filter((p) => allowedProcedures.has(p))
    : [];
  return { tools, procedures };
}

export function readAssignedSkill(memberId: string, skillId: string): AssignedSkill | null {
  const path = assignedSkillPath(memberId, skillId);
  if (!existsSync(path)) return null;
  const raw = readYamlFile<Partial<AssignedSkill>>(path);
  const skill = readSkill(skillId);
  if (!skill) return null;
  return {
    skill_id: raw.skill_id ?? skillId,
    permissions: normalizeSkillPermissions(skill, raw.permissions),
  };
}

export function readAssignedApp(memberId: string, appId: string): AssignedApp | null {
  const path = assignedAppPath(memberId, appId);
  // Legacy: apps previously stored under assigned-skills/
  const legacyPath = assignedSkillPath(memberId, appId);
  const usePath = existsSync(path) ? path : existsSync(legacyPath) ? legacyPath : null;
  if (!usePath) return null;
  const raw = readYamlFile<Partial<AssignedApp & AssignedSkill>>(usePath);
  const app = readApp(appId);
  if (!app) return null;
  return {
    app_id: raw.app_id ?? raw.skill_id ?? appId,
    permissions: normalizeSkillPermissions(app, raw.permissions),
  };
}

function writeAssignedApp(memberId: string, assignment: AssignedApp): void {
  const dir = join(teamPaths().membersRoot, memberId, "assigned-apps");
  mkdirSync(dir, { recursive: true });
  writeYamlFile(join(dir, `${assignment.app_id}.yaml`), assignment);
  // Remove legacy skill assignment file if present.
  const legacy = assignedSkillPath(memberId, assignment.app_id);
  if (existsSync(legacy)) unlinkSync(legacy);
}

export function writeAssignedSkill(memberId: string, assignment: AssignedSkill): void {
  const dir = join(teamPaths().membersRoot, memberId, "assigned-skills");
  mkdirSync(dir, { recursive: true });
  writeYamlFile(join(dir, `${assignment.skill_id}.yaml`), assignment);
}

/**
 * Assign a skill. Feature permissions default to none so the member can have
 * the skill without every tool/procedure enabled.
 */
export function assignMemberSkill(
  memberId: string,
  skillId: string,
  permissions?: Partial<SkillPermissions> | null,
): {
  member: MemberDef;
  skill: AssignedSkillView;
} {
  if (!memberExists(memberId)) {
    throw new Error(`Unknown member "${memberId}".`);
  }
  if (resolveAppDir(skillId)) {
    throw new Error(
      `"${skillId}" is an app. Assign it under Member → Apps (not Skills).`,
    );
  }
  const skill = readSkill(skillId);
  if (!skill) {
    throw new Error(`Unknown skill "${skillId}". Add it to the catalog or this team first.`);
  }
  const skillMd =
    existsSync(join(catalogSkillsRoot, skillId, "source.json")) ||
    existsSync(join(teamPaths().skillsRoot, skillId, "source.json"));
  if (skillMd && !isSkillEnabled(skillId)) {
    throw new Error(
      `Skill "${skill.name || skillId}" is not enabled for this team. Enable it in Team Settings → Skills first.`,
    );
  }

  const member = readMember(memberId);
  const skills = [...(member.skills ?? [])];
  if (!skills.includes(skillId)) {
    skills.push(skillId);
    member.skills = skills;
    writeYamlFile(join(teamPaths().membersRoot, memberId, "member.yaml"), member);
  }

  const assignment: AssignedSkill = {
    skill_id: skillId,
    permissions: normalizeSkillPermissions(skill, permissions ?? { tools: [], procedures: [] }),
  };
  writeAssignedSkill(memberId, assignment);

  return {
    member,
    skill: { ...skill, assignment },
  };
}

/**
 * Assign an app. Feature permissions default to none so the member can have
 * the app without every tool/procedure enabled.
 */
export function assignMemberApp(
  memberId: string,
  appId: string,
  permissions?: Partial<AppPermissions> | null,
): {
  member: MemberDef;
  app: AssignedAppView;
} {
  if (!memberExists(memberId)) {
    throw new Error(`Unknown member "${memberId}".`);
  }
  const app = readApp(appId);
  if (!app) {
    throw new Error(`Unknown app "${appId}". Add it to the catalog or this team first.`);
  }
  if (!isAppEnabled(appId)) {
    const label = (app.software || [])[0] || app.name || appId;
    throw new Error(
      `App "${label}" is not enabled for this team. Enable it in Team Settings → Apps first.`,
    );
  }

  const member = readMember(memberId);
  const apps = [...(member.apps ?? [])];
  if (!apps.includes(appId)) {
    apps.push(appId);
    member.apps = apps;
    // Drop from legacy skills list if present.
    member.skills = (member.skills ?? []).filter((id) => id !== appId);
    writeYamlFile(join(teamPaths().membersRoot, memberId, "member.yaml"), member);
  }

  const assignment: AssignedApp = {
    app_id: appId,
    permissions: normalizeSkillPermissions(app, permissions ?? { tools: [], procedures: [] }),
  };
  writeAssignedApp(memberId, assignment);

  return {
    member,
    app: { ...app, assignment },
  };
}

function readMemberPermissions(memberId: string): MemberPermissions {
  const permissionsPath = join(teamPaths().membersRoot, memberId, "permissions.yaml");
  if (!existsSync(permissionsPath)) {
    return { members: [], knowledge: [], tools: [], workflows: [] };
  }
  const raw = readYamlFile<Partial<MemberPermissions>>(permissionsPath);
  return {
    members: Array.isArray(raw.members) ? raw.members.map(String) : [],
    knowledge: Array.isArray(raw.knowledge) ? raw.knowledge.map(String) : [],
    tools: Array.isArray(raw.tools) ? raw.tools.map(String) : [],
    workflows: Array.isArray(raw.workflows) ? raw.workflows.map(String) : [],
  };
}

function asUniqueIds(values: unknown, label: string): string[] {
  if (!Array.isArray(values)) {
    throw new Error(`${label} must be an array of ids.`);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const id = String(value || "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Update org member permissions.yaml. `members` is the delegate allow-list. */
export function updateMemberPermissions(
  memberId: string,
  patch: Partial<MemberPermissions>,
): MemberPermissions {
  if (!memberExists(memberId)) {
    throw new Error(`Unknown member "${memberId}".`);
  }

  const current = readMemberPermissions(memberId);
  const next: MemberPermissions = {
    members: current.members,
    knowledge: current.knowledge,
    tools: current.tools,
    workflows: current.workflows,
  };

  if (patch.members !== undefined) {
    const members = asUniqueIds(patch.members, "members");
    for (const id of members) {
      if (id === memberId) {
        throw new Error("Cannot grant a member permission to delegate to itself.");
      }
      if (!memberExists(id)) {
        throw new Error(`Unknown member "${id}".`);
      }
    }
    next.members = members;
  }
  if (patch.knowledge !== undefined) {
    next.knowledge = asUniqueIds(patch.knowledge, "knowledge");
  }
  if (patch.tools !== undefined) {
    next.tools = asUniqueIds(patch.tools, "tools");
  }
  if (patch.workflows !== undefined) {
    next.workflows = asUniqueIds(patch.workflows, "workflows");
    const allowed = new Set(next.workflows);
    for (const wf of listWorkflows()) {
      const emps = Array.isArray(wf.members) ? wf.members : [];
      if (emps.includes(memberId) && !allowed.has(wf.id)) {
        const updatedWf: WorkflowDef = {
          ...wf,
          members: emps.filter((id) => id !== memberId),
        };
        writeYamlFile(join(teamPaths().workflowsRoot, wf.id, "workflow.yaml"), {
          ...updatedWf,
          steps: serializeWorkflowStepsForYaml(updatedWf.steps ?? []),
        });
      }
    }
  }

  writeYamlFile(join(teamPaths().membersRoot, memberId, "permissions.yaml"), next);
  return next;
}

export function updateMemberSkillPermissions(
  memberId: string,
  skillId: string,
  permissions: Partial<SkillPermissions>,
): AssignedSkillView {
  if (!memberExists(memberId)) {
    throw new Error(`Unknown member "${memberId}".`);
  }
  const skill = readSkill(skillId);
  if (!skill) {
    throw new Error(`Unknown skill "${skillId}".`);
  }
  const member = readMember(memberId);
  if (!(member.skills ?? []).includes(skillId)) {
    throw new Error(`Skill "${skillId}" is not assigned to member "${memberId}".`);
  }

  const current = readAssignedSkill(memberId, skillId);
  const assignment: AssignedSkill = {
    skill_id: skillId,
    permissions: normalizeSkillPermissions(skill, {
      tools: permissions.tools ?? current?.permissions.tools ?? [],
      procedures: permissions.procedures ?? current?.permissions.procedures ?? [],
    }),
  };
  writeAssignedSkill(memberId, assignment);
  return { ...skill, assignment };
}

export function updateMemberAppPermissions(
  memberId: string,
  appId: string,
  permissions: Partial<AppPermissions>,
): AssignedAppView {
  if (!memberExists(memberId)) {
    throw new Error(`Unknown member "${memberId}".`);
  }
  const app = readApp(appId);
  if (!app) {
    throw new Error(`Unknown app "${appId}".`);
  }
  const member = readMember(memberId);
  if (!(member.apps ?? []).includes(appId)) {
    throw new Error(`App "${appId}" is not assigned to member "${memberId}".`);
  }

  const current = readAssignedApp(memberId, appId);
  const assignment: AssignedApp = {
    app_id: appId,
    permissions: normalizeSkillPermissions(app, {
      tools: permissions.tools ?? current?.permissions.tools ?? [],
      procedures: permissions.procedures ?? current?.permissions.procedures ?? [],
    }),
  };
  writeAssignedApp(memberId, assignment);
  return { ...app, assignment };
}

export function unassignMemberSkill(memberId: string, skillId: string): MemberDef {
  if (!memberExists(memberId)) {
    throw new Error(`Unknown member "${memberId}".`);
  }
  const member = readMember(memberId);
  member.skills = (member.skills ?? []).filter((id) => id !== skillId);
  writeYamlFile(join(teamPaths().membersRoot, memberId, "member.yaml"), member);

  const assignedPath = assignedSkillPath(memberId, skillId);
  if (existsSync(assignedPath)) {
    unlinkSync(assignedPath);
  }

  return member;
}

export function unassignMemberApp(memberId: string, appId: string): MemberDef {
  if (!memberExists(memberId)) {
    throw new Error(`Unknown member "${memberId}".`);
  }
  const member = readMember(memberId);
  member.apps = (member.apps ?? []).filter((id) => id !== appId);
  member.skills = (member.skills ?? []).filter((id) => id !== appId);
  writeYamlFile(join(teamPaths().membersRoot, memberId, "member.yaml"), member);

  for (const path of [assignedAppPath(memberId, appId), assignedSkillPath(memberId, appId)]) {
    if (existsSync(path)) unlinkSync(path);
  }

  return member;
}

/** Members that may delegate to this one (their outgoing lists include it). */
export function listMemberDelegators(memberId: string): string[] {
  return listMemberIds().filter(
    (other) =>
      other !== memberId &&
      readMemberPermissions(other).members.includes(memberId),
  );
}

/**
 * Set who may delegate to this member. Each change is stored on the delegator's
 * own outgoing list, so no reciprocal setup is needed on the delegate.
 */
export function setMemberDelegators(memberId: string, delegatorIds: string[]): string[] {
  if (!memberExists(memberId)) {
    throw new Error(`Unknown member "${memberId}".`);
  }
  const wanted = new Set(asUniqueIds(delegatorIds, "delegated_by"));
  for (const other of listMemberIds()) {
    if (other === memberId) continue;
    const current = readMemberPermissions(other).members;
    const has = current.includes(memberId);
    const should = wanted.has(other);
    if (has === should) continue;
    const members = should
      ? [...current, memberId]
      : current.filter((id) => id !== memberId);
    updateMemberPermissions(other, { members });
  }
  return listMemberDelegators(memberId);
}

export function getMemberDetail(id: string): {
  member: MemberDef;
  agents_md: string;
  instructions: string;
  policies: MemberGuidanceFile[];
  rules: MemberGuidanceFile[];
  permissions: MemberPermissions;
  delegated_by: string[];
  apps: AssignedAppView[];
  skills: AssignedSkillView[];
  workflows: WorkflowDef[];
  paths: {
    member: string;
    agents_md: string;
    instructions: string;
    permissions: string;
    workspace: string;
  };
} {
  if (!memberExists(id)) {
    throw new Error(`Unknown member "${id}".`);
  }

  const member = readMember(id);
  const dir = join(teamPaths().membersRoot, id);
  const agentsMdPath = join(dir, "AGENTS.md");
  const agents_md = existsSync(agentsMdPath)
    ? readFileSync(agentsMdPath, "utf8")
    : "";
  const instructionsPath = join(dir, "instructions.md");
  const instructions = existsSync(instructionsPath)
    ? readFileSync(instructionsPath, "utf8")
    : "";
  const base = `team/${teamPaths().teamId}/member/${id}`;
  const policies = readMemberGuidanceDir(dir, base, "policies");
  const rules = readMemberGuidanceDir(dir, base, "rules");
  const permissions = readMemberPermissions(id);

  const apps = (member.apps ?? [])
    .map((appId) => {
      const app = readApp(appId);
      if (!app) return null;
      const assignment =
        readAssignedApp(id, appId) ??
        ({
          app_id: appId,
          permissions: { tools: [], procedures: [] },
        } satisfies AssignedApp);
      return { ...app, assignment };
    })
    .filter((a): a is AssignedAppView => a !== null);

  const skills = (member.skills ?? [])
    .map((skillId) => {
      const skill = readSkill(skillId);
      if (!skill) return null;
      const assignment =
        readAssignedSkill(id, skillId) ??
        ({
          skill_id: skillId,
          permissions: { tools: [], procedures: [] },
        } satisfies AssignedSkill);
      return { ...skill, assignment };
    })
    .filter((s): s is AssignedSkillView => s !== null);

  const workflows = listWorkflows().filter((w) =>
    (w.members ?? []).includes(id) || (permissions.workflows ?? []).includes(w.id),
  );

  const workspacePath = ensureMemberWorkspace(id);
  return {
    member,
    agents_md,
    instructions,
    policies,
    rules,
    permissions,
    delegated_by: listMemberDelegators(id),
    apps,
    skills,
    workflows,
    paths: {
      workspace: workspacePath,
      member: `${base}/member.yaml`,
      agents_md: `${base}/AGENTS.md`,
      instructions: `${base}/instructions.md`,
      permissions: `${base}/permissions.yaml`,
    },
  };
}

/** Org id the current request or tool call is scoped to. */
export function activeOrgId(): string {
  return currentTeamId();
}

export type MemberWorkspaceFile = {
  path: string;
  size: number;
  modified_at: string;
};

/** Files in a member's workspace, newest first. Skips dot-dirs and supports optional path search. */
export function listMemberWorkspaceFiles(
  id: string,
  limit = 1000,
  query = "",
): {
  workspace: string;
  files: MemberWorkspaceFile[];
  total: number;
  truncated: boolean;
} {
  if (!memberExists(id)) throw new Error(`Unknown member "${id}".`);
  const root = ensureMemberWorkspace(id);
  const needle = query.trim().toLowerCase();
  const files: MemberWorkspaceFile[] = [];
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const relPath = full.slice(root.length + 1);
        if (needle && !relPath.toLowerCase().includes(needle)) continue;
        const st = statSync(full);
        files.push({
          path: relPath,
          size: st.size,
          modified_at: st.mtime.toISOString(),
        });
      }
    }
  };
  walk(root);
  files.sort((a, b) => b.modified_at.localeCompare(a.modified_at));
  return {
    workspace: root,
    files: files.slice(0, limit),
    total: files.length,
    truncated: files.length > limit,
  };
}

/** Read the text content of a file within a member's workspace. Safe against directory traversal. */
export function readMemberWorkspaceFile(
  id: string,
  relPath: string,
): { path: string; size: number; content: string } {
  if (!memberExists(id)) throw new Error(`Unknown member "${id}".`);
  const root = ensureMemberWorkspace(id);
  const safeRel = normalize(relPath).replace(/^(\.\.[\/\\])+/, "").replace(/^\/+/, "");
  if (!safeRel) throw new Error("File path is required.");
  const full = resolve(root, safeRel);
  if (!full.startsWith(root) || full === root) {
    throw new Error("Invalid file path.");
  }
  if (!existsSync(full) || !statSync(full).isFile()) {
    throw new Error(`File not found: ${safeRel}`);
  }
  const st = statSync(full);
  if (st.size > 500_000) {
    throw new Error(`File is too large to preview (${st.size} bytes). Max 500KB.`);
  }
  const content = readFileSync(full, "utf8");
  return { path: safeRel, size: st.size, content };
}

/** Read raw binary bytes of a file within a member's workspace (for PDF/image preview). */
export function readMemberWorkspaceFileBytes(
  id: string,
  relPath: string,
): { path: string; size: number; bytes: Buffer } {
  if (!memberExists(id)) throw new Error(`Unknown member "${id}".`);
  const root = ensureMemberWorkspace(id);
  const safeRel = normalize(relPath).replace(/^(\.\.[\/\\])+/, "").replace(/^\/+/, "");
  if (!safeRel) throw new Error("File path is required.");
  const full = resolve(root, safeRel);
  if (!full.startsWith(root) || full === root) {
    throw new Error("Invalid file path.");
  }
  if (!existsSync(full) || !statSync(full).isFile()) {
    throw new Error(`File not found: ${safeRel}`);
  }
  const st = statSync(full);
  if (st.size > 20_000_000) {
    throw new Error(`File is too large to preview (${st.size} bytes). Max 20MB.`);
  }
  return { path: safeRel, size: st.size, bytes: readFileSync(full) };
}

/** Delete a file or directory within a member's workspace. Safe against directory traversal. */
export function deleteMemberWorkspaceFile(
  id: string,
  relPath: string,
): { ok: boolean; path: string } {
  if (!memberExists(id)) throw new Error(`Unknown member "${id}".`);
  const root = ensureMemberWorkspace(id);
  const safeRel = normalize(relPath).replace(/^(\.\.[\/\\])+/, "").replace(/^\/+/, "");
  if (!safeRel) throw new Error("File path is required.");
  const full = resolve(root, safeRel);
  if (!full.startsWith(root) || full === root) {
    throw new Error("Invalid file path.");
  }
  if (!existsSync(full)) {
    throw new Error(`File not found: ${safeRel}`);
  }
  rmSync(full, { force: true, recursive: statSync(full).isDirectory() });
  return { ok: true, path: safeRel };
}

/** Permanently delete a member and clean up references across other members and workflows. */
export function deleteMember(
  id: string,
  opts: { purgeWorkspace?: boolean } = {},
): { ok: boolean; deleted_id: string } {
  if (!memberExists(id)) throw new Error(`Unknown member "${id}".`);

  // 1) Remove member config directory
  const memberDir = join(teamPaths().membersRoot, id);
  if (existsSync(memberDir)) {
    rmSync(memberDir, { recursive: true, force: true });
  }

  // 2) Remove from other members' delegation lists
  for (const peerId of listMemberIds()) {
    if (peerId === id) continue;
    try {
      const perms = readMemberPermissions(peerId);
      if (perms.members && perms.members.includes(id)) {
        perms.members = perms.members.filter((eId) => eId !== id);
        writeYamlFile(join(teamPaths().membersRoot, peerId, "permissions.yaml"), perms);
      }
    } catch {
      // ignore
    }
  }

  // 3) Remove from workflows
  for (const wf of listWorkflows()) {
    if (wf.members && wf.members.includes(id)) {
      wf.members = wf.members.filter((eId) => eId !== id);
      try {
        const wfDir = join(teamPaths().workflowsRoot, wf.id);
        if (existsSync(join(wfDir, "workflow.yaml"))) {
          writeYamlFile(join(wfDir, "workflow.yaml"), wf);
        }
      } catch {
        // ignore
      }
    }
  }

  // 4) Optionally purge runtime state (workspace, chats, logs, app secrets)
  if (opts.purgeWorkspace) {
    const runtimeDir = memberRuntimeRoot(id);
    if (existsSync(runtimeDir)) {
      rmSync(runtimeDir, { recursive: true, force: true });
    }
    // Legacy scattered paths (pre-encapsulation)
    const legacyWs = join(teamPaths().runtimeRoot, "member-workspaces", id);
    if (existsSync(legacyWs)) rmSync(legacyWs, { recursive: true, force: true });
    const legacyChats = join(teamPaths().chatsRoot, id);
    if (existsSync(legacyChats)) rmSync(legacyChats, { recursive: true, force: true });
    const legacyLog = join(teamPaths().runtimeRoot, "member-logs", `${id}.ndjson`);
    if (existsSync(legacyLog)) unlinkSync(legacyLog);
  }

  return { ok: true, deleted_id: id };
}

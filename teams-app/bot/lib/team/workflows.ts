import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { assertNoSecretsInConfig } from "../app-credentials.js";
import { resolveCatalogWorkflowSource } from "../catalog-workflow-paths.js";
import { isKnownWorkflowStepType } from "../app-metadata.js";
import { teamPaths } from "../paths.js";
import { validateWorkflowControlFlow } from "../workflow-control-flow.js";
import { assertWorkflowName } from "../workflow-naming.js";
import type { WorkflowDef, WorkflowInput, WorkflowStep, WorkflowStepType } from "../types.js";
import { readYamlFile, writeYamlFile } from "../yaml.js";
import { listDirIds, memberIdPattern } from "./shared.js";
import { readMemberPermissions } from "./assignments.js";
import { listMemberIds } from "./members.js";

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
    return { dir: teamDir, source: "team" as const, configRef: `team/${teamPaths().teamId}/workflows/${id}/workflow.yaml` };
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
  if (strict) validateWorkflowControlFlow(out);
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

/** Repo-relative path of the workflow definition this team actually uses. */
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

/** Write a workflow definition to the team's workflows folder. Id is authoritative. */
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
  assertWorkflowName(name);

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
 * Create an team-local workflow. The id is always generated here; callers cannot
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
    } catch (err) {
      // ignore corrupt permission files, but leave a trace for diagnosis
      console.warn(
        `[workflows] could not update permissions for member ${memberId} while deleting workflow ${safeId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  rmSync(dir, { recursive: true, force: true });
  return { deleted: true, id: safeId };
}

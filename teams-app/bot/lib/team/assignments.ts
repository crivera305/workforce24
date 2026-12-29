import { existsSync, mkdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { catalogSkillsRoot, teamPaths } from "../paths.js";
import { isAppEnabled, isSkillEnabled } from "../team-settings.js";
import type { MemberDef, WorkflowDef } from "../types.js";
import { readYamlFile, writeYamlFile } from "../yaml.js";
import { readApp, readSkill, resolveAppDir } from "./catalog.js";
import { listMemberIds, memberExists, readMember } from "./members.js";
import { listWorkflows, serializeWorkflowStepsForYaml } from "./workflows.js";
import type {
  AppPermissions,
  AssignedApp,
  AssignedAppView,
  AssignedSkill,
  AssignedSkillView,
  MemberPermissions,
  SkillPermissions,
  SkillSummary,
} from "../types.js";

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
  // Tools are `<app>.<resource>` scopes. Procedures accept exact declared
  // action ids plus resource-scope tokens declared as tools; a concrete
  // procedure grant is never widened into a resource scope on read/write.
  const allowedTools = new Set<string>(skill.tools);
  const allowedProcedures = new Set<string>([...skill.procedures, ...skill.tools]);
  const pick = (values: unknown, allowed: Set<string>): string[] =>
    Array.isArray(values) ? values.map(String).filter((id) => allowed.has(id)) : [];
  return {
    tools: pick(input?.tools, allowedTools),
    procedures: pick(input?.procedures, allowedProcedures),
  };
}

/**
 * Normalize app permissions. When `fallback` is "all", any permissions the
 * caller omitted default to every tool and procedure declared by the app so a
 * newly configured member is functional in chat immediately.
 */
export function normalizeAppPermissions(
  app: SkillSummary,
  input?: Partial<AppPermissions> | null,
  fallback: "none" | "all" = "none",
): AppPermissions {
  const defaultTools = fallback === "all" ? app.tools : [];
  const defaultProcedures = fallback === "all" ? app.procedures : [];
  return normalizeSkillPermissions(app, {
    tools: Array.isArray(input?.tools) ? input.tools : defaultTools,
    procedures: Array.isArray(input?.procedures) ? input.procedures : defaultProcedures,
  });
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
  if (!existsSync(path)) return null;
  const raw = readYamlFile<Partial<AssignedApp>>(path);
  const app = readApp(appId);
  if (!app) return null;
  return {
    app_id: raw.app_id ?? appId,
    permissions: normalizeSkillPermissions(app, raw.permissions),
  };
}

function writeAssignedApp(memberId: string, assignment: AssignedApp): void {
  const dir = join(teamPaths().membersRoot, memberId, "assigned-apps");
  mkdirSync(dir, { recursive: true });
  writeYamlFile(join(dir, `${assignment.app_id}.yaml`), assignment);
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

export function readMemberPermissions(memberId: string): MemberPermissions {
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

/** Update team member permissions.yaml. `members` is the delegate allow-list. */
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

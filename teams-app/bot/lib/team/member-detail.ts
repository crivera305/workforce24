import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ensureMemberWorkspace, teamPaths } from "../paths.js";
import type { MemberDef, WorkflowDef } from "../types.js";
import { listMemberDelegators, readAssignedApp, readAssignedSkill, readMemberPermissions } from "./assignments.js";
import { readApp, readSkill } from "./catalog.js";
import { memberExists, readMember, readMemberGuidanceDir } from "./members.js";
import type {
  AssignedApp,
  AssignedAppView,
  AssignedSkill,
  AssignedSkillView,
  MemberGuidanceFile,
  MemberPermissions,
} from "../types.js";
import { listWorkflows } from "./workflows.js";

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

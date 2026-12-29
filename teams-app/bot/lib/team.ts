// Public API for team member, workflow, catalog, and workspace operations.
// Split into focused modules under ./team/; this file re-exports the same
// surface so callers import from "./team.js".

export type {
  AppPermissions,
  AppSummary,
  AssignedApp,
  AssignedAppView,
  AssignedSkill,
  AssignedSkillView,
  MemberGuidanceFile,
  MemberPermissions,
  MemberWorkspaceFile,
  SkillPermissions,
  SkillSummary,
} from "./types.js";

export {
  activeTeamId,
  clearMemberStarterPromptPending,
  createMember,
  defaultMemberAgentsMd,
  deleteMember,
  duplicateMember,
  listMemberIds,
  listMemberTemplates,
  listMemberTemplateIds,
  listMembers,
  linkedWorkflowIds,
  memberExists,
  normalizeMemberVoiceConfig,
  readMember,
  updateMember,
} from "./team/members.js";

export { listMemberSummaries, memberLastActivity } from "./team/member-summary.js";

export {
  createWorkflow,
  deleteWorkflow,
  duplicateWorkflow,
  listWorkflowIds,
  listWorkflows,
  newWorkflowId,
  normalizeWorkflowInputs,
  normalizeWorkflowStepsInput,
  readWorkflow,
  serializeWorkflowStepsForYaml,
  updateWorkflow,
  workflowConfigRef,
  workflowExists,
} from "./team/workflows.js";

export {
  listAppIds,
  listApps,
  listSkillIds,
  listSkills,
  readApp,
  readSkill,
  searchApps,
  searchSkills,
} from "./team/catalog.js";

export {
  assignMemberApp,
  assignMemberSkill,
  listMemberDelegators,
  readAssignedApp,
  readAssignedSkill,
  setMemberDelegators,
  unassignMemberApp,
  unassignMemberSkill,
  updateMemberAppPermissions,
  updateMemberPermissions,
  updateMemberSkillPermissions,
  writeAssignedSkill,
} from "./team/assignments.js";

export { getMemberDetail, memberStarterPrompt } from "./team/member-detail.js";

export {
  deleteMemberWorkspaceFile,
  listMemberWorkspaceFiles,
  readMemberWorkspaceFile,
  readMemberWorkspaceFileBytes,
  statMemberWorkspaceFile,
} from "./team/member-workspace.js";

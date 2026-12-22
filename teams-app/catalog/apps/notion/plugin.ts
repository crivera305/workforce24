import type { CatalogAppPlugin } from "../../../bot/lib/app-plugin.js";
import { handleTeamRoute, onTeamSecretsUpdated } from "./ui/routes.js";
import { buildNotionMemberTools } from "./host/member-tools.js";
import { executeAppWorkflowStep, workflowSteps } from "./host/workflow.js";
import { memberContextLines, tryHostChat } from "./host/chat.js";
import { captureMemberTurnInNotion } from "./host/memory.js";

const plugin: CatalogAppPlugin = {
  id: "notion",
  chatOrder: 25,
  secretKeys: ["NOTION_API_TOKEN"],
  credentialPatterns: [
    { label: "Notion integration token", re: /\b(?:ntn|secret)_[A-Za-z0-9]{24,}\b/ },
  ],
  publicSecretKeys: [
    "NOTION_PARENT_PAGE_ID",
    "NOTION_DATABASE_ID",
    "NOTION_TEAM_MEMORY_PAGE_ID",
  ],
  workflowSteps,
  executeWorkflowStep: executeAppWorkflowStep,
  buildMemberTools: buildNotionMemberTools,
  tryHostChat,
  memberContextLines,
  afterMemberTurn: captureMemberTurnInNotion,
  handleTeamRoute,
  onTeamSecretsUpdated,
};

export default plugin;

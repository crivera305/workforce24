import type { CatalogAppPlugin } from "../../../bot/lib/app-plugin.js";
import { buildGithubMemberTools } from "./host/member-tools.js";
import { executeAppWorkflowStep, workflowSteps } from "./host/workflow.js";
import { memberContextLines, tryHostChat } from "./host/chat.js";

const plugin: CatalogAppPlugin = {
  id: "github",
  chatOrder: 60,
  secretKeys: ["GITHUB_TOKEN", "GITHUB_REPO"],
  publicSecretKeys: ["GITHUB_REPO"],
  workflowSteps,
  executeWorkflowStep: executeAppWorkflowStep,
  buildMemberTools: buildGithubMemberTools,
  tryHostChat,
  memberContextLines,
};

export default plugin;

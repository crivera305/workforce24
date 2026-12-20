import type { CatalogAppPlugin } from "../../../bot/lib/app-plugin.js";
import { buildSlackMemberTools } from "./host/member-tools.js";
import { executeAppWorkflowStep, workflowSteps } from "./host/workflow.js";
import { memberContextLines, tryHostChat } from "./host/chat.js";

const plugin: CatalogAppPlugin = {
  id: "slack",
  chatOrder: 10,
  secretKeys: ["SLACK_BOT_TOKEN", "SLACK_APP_TOKEN"],
  workflowSteps,
  executeWorkflowStep: executeAppWorkflowStep,
  buildMemberTools: buildSlackMemberTools,
  tryHostChat,
  memberContextLines,
};

export default plugin;

import type { CatalogAppPlugin } from "../../../bot/lib/app-plugin.js";
import { buildHubspotMemberTools } from "./host/member-tools.js";
import { executeAppWorkflowStep, workflowSteps } from "./host/workflow.js";
import { memberContextLines, tryHostChat } from "./host/chat.js";

const plugin: CatalogAppPlugin = {
  id: "hubspot",
  chatOrder: 20,
  secretKeys: ["HUBSPOT_ACCESS_TOKEN"],
  workflowSteps,
  executeWorkflowStep: executeAppWorkflowStep,
  buildMemberTools: buildHubspotMemberTools,
  tryHostChat,
  memberContextLines,
};

export default plugin;

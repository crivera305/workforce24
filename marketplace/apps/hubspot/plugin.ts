import type { CatalogAppPlugin } from "../../../bot/lib/app-plugin.js";
import { handleTeamRoute } from "./ui/routes.js";
import { buildHubspotMemberTools } from "./host/member-tools.js";
import { executeAppWorkflowStep, workflowSteps } from "./host/workflow.js";
import { memberContextLines, tryHostChat } from "./host/chat.js";

const plugin: CatalogAppPlugin = {
  id: "hubspot",
  chatOrder: 20,
  secretKeys: ["HUBSPOT_ACCESS_TOKEN"],
  credentialPatterns: [
    { label: "HubSpot PAT", re: /\bpat-(?:na1|eu1)-[0-9a-f-]{20,}\b/i },
  ],
  workflowSteps,
  executeWorkflowStep: executeAppWorkflowStep,
  buildMemberTools: buildHubspotMemberTools,
  tryHostChat,
  memberContextLines,
  handleTeamRoute,
};

export default plugin;

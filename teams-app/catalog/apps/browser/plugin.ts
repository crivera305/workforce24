import type { CatalogAppPlugin } from "../../../bot/lib/app-plugin.js";
import { handleTeamRoute } from "./ui/routes.js";
import { buildBrowserMemberTools } from "./host/member-tools.js";
import { executeAppWorkflowStep, workflowSteps } from "./host/workflow.js";
import { memberContextLines } from "./host/chat.js";

const plugin: CatalogAppPlugin = {
  id: "browser",
  chatOrder: 35,
  secretKeys: ["BROWSER_CDP_URL"],
  workflowSteps,
  executeWorkflowStep: executeAppWorkflowStep,
  buildMemberTools: buildBrowserMemberTools,
  memberContextLines,
  handleTeamRoute,
};

export default plugin;

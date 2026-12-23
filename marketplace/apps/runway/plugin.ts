import { defineAppPlugin } from "../../../bot/lib/app-plugin.js";
import { handleTeamRoute } from "./ui/routes.js";
import { buildRunwayMemberTools } from "./host/member-tools.js";
import { executeAppWorkflowStep, workflowSteps } from "./host/workflow.js";

export default defineAppPlugin({
  id: "runway",
  chatOrder: 39,
  secretKeys: ["RUNWAYML_API_SECRET"],
  publicSecretKeys: [],
  workflowSteps,
  executeWorkflowStep: executeAppWorkflowStep,
  buildMemberTools: buildRunwayMemberTools,
  handleTeamRoute,
});

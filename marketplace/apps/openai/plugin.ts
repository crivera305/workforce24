import { defineAppPlugin } from "../../../bot/lib/app-plugin.js";
import { handleTeamRoute } from "./ui/routes.js";
import { buildOpenAIMemberTools } from "./host/member-tools.js";
import { executeAppWorkflowStep, workflowSteps } from "./host/workflow.js";

export default defineAppPlugin({
  id: "openai",
  chatOrder: 38,
  secretKeys: ["OPENAI_API_KEY"],
  publicSecretKeys: [],
  workflowSteps,
  executeWorkflowStep: executeAppWorkflowStep,
  buildMemberTools: buildOpenAIMemberTools,
  handleTeamRoute,
});

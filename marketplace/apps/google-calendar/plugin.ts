import { defineAppPlugin } from "../../../bot/lib/app-plugin.js";
import { handleTeamRoute } from "./ui/routes.js";
import { buildGoogleCalendarMemberTools } from "./host/member-tools.js";
import { memberContextLines } from "./host/chat.js";
import { executeAppWorkflowStep, workflowSteps } from "./host/workflow.js";

export default defineAppPlugin({
  id: "google-calendar",
  chatOrder: 80,
  secretKeys: ["COMPOSIO_API_KEY"],
  workflowSteps,
  executeWorkflowStep: executeAppWorkflowStep,
  buildMemberTools: buildGoogleCalendarMemberTools,
  memberContextLines,
  handleTeamRoute,
});

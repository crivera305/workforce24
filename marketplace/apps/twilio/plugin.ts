import type { CatalogAppPlugin } from "../../../bot/lib/app-plugin.js";
import { handleTeamRoute } from "./ui/routes.js";
import { buildTwilioMemberTools } from "./host/member-tools.js";
import { executeAppWorkflowStep, workflowSteps } from "./host/workflow.js";
import { memberContextLines, tryHostChat } from "./host/chat.js";

const plugin: CatalogAppPlugin = {
  id: "twilio",
  chatOrder: 50,
  secretKeys: ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_PHONE_NUMBER"],
  publicSecretKeys: ["TWILIO_ACCOUNT_SID", "TWILIO_PHONE_NUMBER"],
  workflowSteps,
  executeWorkflowStep: executeAppWorkflowStep,
  buildMemberTools: buildTwilioMemberTools,
  tryHostChat,
  memberContextLines,
  handleTeamRoute,
};

export default plugin;

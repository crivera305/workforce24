import { defineAppPlugin } from "../../../bot/lib/app-plugin.js";
import { handleTeamRoute, onBoot, onTeamSecretsUpdated } from "./ui/routes.js";
import { buildSlackMemberTools } from "./host/member-tools.js";
import { executeAppWorkflowStep, workflowSteps } from "./host/workflow.js";
import { memberContextLines, tryHostChat } from "./host/chat.js";

export default defineAppPlugin({
  id: "slack",
  chatOrder: 10,
  secretKeys: ["SLACK_BOT_TOKEN", "SLACK_APP_TOKEN"],
  credentialPatterns: [
    { label: "Slack token", re: /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/ },
    { label: "Slack app token", re: /\bxapp-\d-[A-Za-z0-9-]{16,}\b/ },
  ],
  workflowSteps,
  executeWorkflowStep: executeAppWorkflowStep,
  buildMemberTools: buildSlackMemberTools,
  tryHostChat,
  memberContextLines,
  handleTeamRoute,
  onBoot,
  onTeamSecretsUpdated,
});

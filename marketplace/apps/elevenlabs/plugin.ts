import type { CatalogAppPlugin } from "../../../bot/lib/app-plugin.js";
import { handleTeamRoute, webhookAdapter } from "./ui/routes.js";
import { buildElevenlabsMemberTools } from "./host/member-tools.js";
import { executeAppWorkflowStep, workflowSteps } from "./host/workflow.js";
import { memberContextLines, tryHostChat } from "./host/chat.js";

const plugin: CatalogAppPlugin = {
  id: "elevenlabs",
  chatOrder: 40,
  secretKeys: ["ELEVENLABS_API_KEY", "ELEVENLABS_WEBHOOK_SECRET"],
  credentialFiles: ["elevenlabs.json"],
  credentialPatterns: [
    { label: "ElevenLabs webhook secret", re: /\bwsec_[A-Za-z0-9]{16,}\b/ },
  ],
  workflowSteps,
  executeWorkflowStep: executeAppWorkflowStep,
  buildMemberTools: buildElevenlabsMemberTools,
  tryHostChat,
  memberContextLines,
  handleTeamRoute,
  webhookAdapter,
};

export default plugin;

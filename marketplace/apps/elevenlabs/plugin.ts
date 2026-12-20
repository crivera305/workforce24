import type { CatalogAppPlugin } from "../../../bot/lib/app-plugin.js";
import { buildElevenlabsMemberTools } from "./host/member-tools.js";
import { executeAppWorkflowStep, workflowSteps } from "./host/workflow.js";
import { memberContextLines, tryHostChat } from "./host/chat.js";

const plugin: CatalogAppPlugin = {
  id: "elevenlabs",
  chatOrder: 40,
  secretKeys: ["ELEVENLABS_API_KEY", "ELEVENLABS_WEBHOOK_SECRET"],
  workflowSteps,
  executeWorkflowStep: executeAppWorkflowStep,
  buildMemberTools: buildElevenlabsMemberTools,
  tryHostChat,
  memberContextLines,
};

export default plugin;

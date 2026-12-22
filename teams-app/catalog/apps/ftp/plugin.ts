import type { CatalogAppPlugin } from "../../../bot/lib/app-plugin.js";
import { handleTeamRoute } from "./ui/routes.js";
import { executeAppWorkflowStep, workflowSteps } from "./host/workflow.js";
import { memberContextLines, tryHostChat } from "./host/chat.js";
import { buildFtpMemberTools } from "./host/member-tools.js";

const plugin: CatalogAppPlugin = {
  id: "ftp",
  chatOrder: 30,
  secretKeys: ["FTP_HOST", "FTP_PORT", "FTP_USER", "FTP_PASSWORD", "FTP_ROOT", "FTP_SECURE"],
  publicSecretKeys: ["FTP_HOST", "FTP_PORT", "FTP_USER", "FTP_ROOT", "FTP_SECURE"],
  credentialFiles: ["ftp.json"],
  workflowSteps,
  executeWorkflowStep: executeAppWorkflowStep,
  buildMemberTools: buildFtpMemberTools,
  tryHostChat,
  memberContextLines,
  handleTeamRoute,
};

export default plugin;

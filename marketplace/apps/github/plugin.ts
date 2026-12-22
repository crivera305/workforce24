import type { CatalogAppPlugin } from "../../../bot/lib/app-plugin.js";
import { handleTeamRoute } from "./ui/routes.js";
import { buildGithubMemberTools } from "./host/member-tools.js";
import { executeAppWorkflowStep, workflowSteps } from "./host/workflow.js";
import { memberContextLines, tryHostChat } from "./host/chat.js";

const plugin: CatalogAppPlugin = {
  id: "github",
  chatOrder: 60,
  secretKeys: ["GITHUB_TOKEN", "GITHUB_REPO"],
  publicSecretKeys: ["GITHUB_REPO"],
  credentialFiles: ["github.json"],
  credentialPatterns: [
    { label: "GitHub token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
    { label: "GitHub fine-grained PAT", re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  ],
  workflowSteps,
  executeWorkflowStep: executeAppWorkflowStep,
  buildMemberTools: buildGithubMemberTools,
  tryHostChat,
  memberContextLines,
  handleTeamRoute,
};

export default plugin;

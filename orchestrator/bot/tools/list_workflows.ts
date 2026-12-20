import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { ensureEnabledAppWorkflows } from "../lib/app-workflow-starters.js";
import { listWorkflows } from "../lib/org.js";
import { assertTeamPresent } from "../lib/paths.js";

export default defineTool({
  description: prompt`
    List reusable workflows for the current organization (org workflows plus the shared catalog).
    Use before start_execution.
  `,
  inputSchema: z.object({}).strict(),
  effect: "read",
  async execute() {
    assertTeamPresent();
    ensureEnabledAppWorkflows();
    const workflows = listWorkflows().map((workflow) => ({
      id: workflow.id,
      name: workflow.name,
      description: workflow.description,
      members: workflow.members,
      step_count: Array.isArray(workflow.steps) ? workflow.steps.length : 0,
      steps: (workflow.steps || []).map((step) => ({
        id: step.id,
        name: step.name,
        type: step.type,
        config: Object.fromEntries(
          Object.entries(step.config || {}).map(([key, value]) => [
            key,
            value == null || typeof value === "string" || typeof value === "number" || typeof value === "boolean"
              ? value
              : JSON.stringify(value),
          ]),
        ),
      })),
    }));
    return {
      count: workflows.length,
      workflows,
    };
  },
});

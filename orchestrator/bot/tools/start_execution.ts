import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { assertTeamPresent } from "../lib/paths.js";
import { workflowConfigRef } from "../lib/org.js";
import { startExecution } from "../lib/runtime.js";

export default defineTool({
  description: prompt`
    Start a workflow execution in the current organization. Allocates
    EX-##### under that org's runtime folder and indexes it in host kv.
  `,
  inputSchema: z
    .object({
      workflow_id: z.string().min(1),
    })
    .strict(),
  effect: "write",
  dryRunResult: ({ workflow_id }) => ({
    started: false,
    execution: {
      id: "EX-DRYRUN",
      workflow_id,
      status: "running",
      created_at: new Date(0).toISOString(),
      config_ref: workflowConfigRef(workflow_id),
    },
  }),
  async execute({ workflow_id }, ctx) {
    assertTeamPresent();
    const { execution, state } = await startExecution(ctx.host.kv, workflow_id);
    return { started: true, execution, state };
  },
});

import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { assertTeamPresent } from "../lib/paths.js";
import { assignTask } from "../lib/runtime.js";

export default defineTool({
  description: prompt`
    Assign a task to a member within an execution.
    Set delegate_to and requested_by when recording a delegation.
  `,
  inputSchema: z
    .object({
      execution_id: z.string().min(1),
      member_id: z.string().min(1),
      title: z.string().min(1),
      delegate_to: z.string().nullable().optional(),
      requested_by: z.string().nullable().optional(),
    })
    .strict(),
  effect: "write",
  dryRunResult: (input) => ({
    assigned: false,
    task: {
      id: "TASK-DRY",
      execution_id: input.execution_id,
      member_id: input.member_id,
      title: input.title,
      status: "pending",
      delegate_to: input.delegate_to ?? null,
      requested_by: input.requested_by ?? null,
      created_at: new Date(0).toISOString(),
    },
  }),
  async execute(input, ctx) {
    assertTeamPresent();
    const task = await assignTask(ctx.host.kv, input);
    return { assigned: true, task };
  },
});

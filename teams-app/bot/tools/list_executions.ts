import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { listExecutions } from "../lib/runtime.js";

export default defineTool({
  description: prompt`
    List workflow executions indexed in runtime.db and the team runtime folder.
  `,
  inputSchema: z.object({}).strict(),
  effect: "read",
  async execute(_input, ctx) {
    const executions = await listExecutions(ctx.host.kv);
    return {
      count: executions.length,
      executions,
    };
  },
});

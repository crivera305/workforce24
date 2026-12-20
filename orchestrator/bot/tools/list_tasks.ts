import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { listTasksOnDisk } from "../lib/runtime.js";

export default defineTool({
  description: prompt`
    List tasks, optionally filtered by execution, member, or status.
  `,
  inputSchema: z
    .object({
      execution_id: z.string().optional(),
      member_id: z.string().optional(),
      status: z.string().optional(),
    })
    .strict(),
  effect: "read",
  async execute(input) {
    let tasks = listTasksOnDisk(input.execution_id);
    if (input.member_id) {
      tasks = tasks.filter(
        (t) => t.member_id === input.member_id || t.delegate_to === input.member_id,
      );
    }
    if (input.status) {
      tasks = tasks.filter((t) => t.status === input.status);
    }
    return {
      count: tasks.length,
      tasks,
    };
  },
});

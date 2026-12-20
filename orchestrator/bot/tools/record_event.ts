import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { recordEvent } from "../lib/runtime.js";

export default defineTool({
  description: prompt`
    Append an immutable event under an execution.
    event_id must be a 6-digit string. Repeating the same id is a no-op.
  `,
  inputSchema: z
    .object({
      execution_id: z.string().min(1),
      event_id: z.string().regex(/^\d{6}$/),
      type: z.string().min(1).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
      payload: z
        .record(
          z.string(),
          z.union([z.string(), z.number(), z.boolean(), z.null()]),
        )
        .optional(),
    })
    .strict(),
  effect: "idempotent",
  dryRunResult: (input) => ({
    recorded: true,
    deduped: false,
    event: {
      id: input.event_id,
      type: input.type,
      execution_id: input.execution_id,
      at: new Date(0).toISOString(),
      payload: input.payload ?? {},
    },
  }),
  async execute(input, ctx) {
    return recordEvent(ctx.host.kv, {
      execution_id: input.execution_id,
      event_id: input.event_id,
      type: input.type,
      payload: input.payload,
    });
  },
});

import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { listElevenLabsAgents } from "../host/elevenlabs.js";

export default defineTool({
  description: prompt`
    List ElevenLabs Conversational AI voice agents for the current team.
    Requires the ElevenLabs app to be enabled and ELEVENLABS_API_KEY in Team Settings.
  `,
  inputSchema: z
    .object({
      search: z.string().optional(),
      page_size: z.number().int().min(1).max(100).optional(),
    })
    .strict(),
  effect: "read",
  async execute({ search, page_size }) {
    const agents = await listElevenLabsAgents({ search, pageSize: page_size });
    return { count: agents.length, agents };
  },
});

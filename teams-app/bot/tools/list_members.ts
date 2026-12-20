import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { listMembers } from "../lib/team.js";
import { assertTeamPresent } from "../lib/paths.js";

export default defineTool({
  description: prompt`
    List AI members in the current team.
    Prefer this before creating or assigning work.
  `,
  inputSchema: z.object({}).strict(),
  effect: "read",
  async execute() {
    assertTeamPresent();
    const members = listMembers();
    return {
      count: members.length,
      members,
    };
  },
});

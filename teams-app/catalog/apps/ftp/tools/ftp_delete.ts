import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { assertTeamPresent } from "../../../../bot/lib/paths.js";
import { deleteRemote } from "../host/ftp-app.js";

export default defineTool({
  description: prompt`
    Delete a single file on the team's FTP server.
    Path is relative to the configured FTP root. Use only when explicitly asked.
  `,
  inputSchema: z
    .object({
      remote_path: z.string().min(1),
    })
    .strict(),
  effect: "write",
  needsApproval: true,
  async execute({ remote_path }) {
    assertTeamPresent();
    const result = await deleteRemote(remote_path);
    return { remote_path: result.remote_path, text: result.text };
  },
});

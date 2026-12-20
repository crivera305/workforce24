import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { assertTeamPresent } from "../../../../bot/lib/paths.js";
import { listRemote } from "../host/ftp-app.js";

export default defineTool({
  description: prompt`
    List files and folders on the team's FTP server.
    Paths are relative to the configured FTP root (never absolute, no '..').
  `,
  inputSchema: z
    .object({
      path: z.string().optional(),
    })
    .strict(),
  effect: "read",
  async execute({ path: remotePath }) {
    assertTeamPresent();
    const result = await listRemote(remotePath ?? ".");
    return {
      remote_path: result.remote_path,
      count: result.entries.length,
      entries: result.entries,
      text: result.text,
    };
  },
});

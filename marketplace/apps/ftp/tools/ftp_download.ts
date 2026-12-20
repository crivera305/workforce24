import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { downloadToWorkspace } from "../host/ftp-app.js";
import { assertTeamPresent } from "../../../../bot/lib/paths.js";

export default defineTool({
  description: prompt`
    Download a file from the team's FTP server into a member's workspace.
    The file is saved under ftp/<filename> in that workspace.
  `,
  inputSchema: z
    .object({
      member_id: z.string().min(1),
      remote_path: z.string().min(1),
    })
    .strict(),
  effect: "write",
  dryRunResult: ({ member_id, remote_path }) => ({
    dry_run: true,
    member_id,
    remote_path,
  }),
  async execute({ member_id, remote_path }) {
    assertTeamPresent();
    const result = await downloadToWorkspace(member_id, remote_path);
    return {
      remote_path: result.remote_path,
      local_path: result.local_path,
      size: result.size,
      text: result.text,
    };
  },
});

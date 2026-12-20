import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { uploadFromWorkspace } from "../host/ftp-app.js";
import { assertTeamPresent } from "../../../../bot/lib/paths.js";

export default defineTool({
  description: prompt`
    Upload a file from a member's workspace to the team's FTP server.
    local_path is workspace-relative; remote_path is relative to the configured FTP root.
    Existing remote files are only replaced when overwrite is true.
  `,
  inputSchema: z
    .object({
      member_id: z.string().min(1),
      local_path: z.string().min(1),
      remote_path: z.string().min(1),
      overwrite: z.boolean().optional(),
    })
    .strict(),
  effect: "write",
  dryRunResult: ({ member_id, local_path, remote_path, overwrite }) => ({
    dry_run: true,
    member_id,
    local_path,
    remote_path,
    overwrite: overwrite ?? false,
  }),
  async execute({ member_id, local_path, remote_path, overwrite }) {
    assertTeamPresent();
    const result = await uploadFromWorkspace(member_id, local_path, remote_path, {
      overwrite: overwrite ?? false,
    });
    return {
      remote_path: result.remote_path,
      local_path: result.local_path,
      size: result.size,
      text: result.text,
    };
  },
});

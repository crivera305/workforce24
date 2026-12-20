import { appendMemberLog } from "../../../../bot/lib/member-logs.js";
import { isAppEnabled } from "../../../../bot/lib/team-settings.js";
import {
  getAppPerms,
  hasAnyPerm,
  type MemberAppTool,
  type MemberToolBuildContext,
} from "../../../../bot/lib/app-plugin.js";
import {
  deleteRemote,
  downloadToWorkspace,
  listRemote,
  uploadFromWorkspace,
} from "./ftp-app.js";

export function buildFtpMemberTools(ctx: MemberToolBuildContext): MemberAppTool[] {
  const tools: MemberAppTool[] = [];
  const ftpPerms = getAppPerms(ctx.apps, "ftp");
  if (!ftpPerms || !isAppEnabled("ftp")) return tools;

  if (hasAnyPerm(ftpPerms, ["ftp.list"], ["ftp.list-remote-files"])) {
    tools.push({
      name: "ftp_list",
      description: "List files in a folder on the team's FTP server.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Remote folder relative to the FTP root (blank = root)." },
        },
      },
      execute: async (input) => {
        const result = await listRemote(
          typeof input.path === "string" && input.path.trim() ? input.path : ".",
          ctx.memberId,
        );
        appendMemberLog(ctx.memberId, {
          level: "action",
          source: "ftp.list",
          message: `Listed ${result.entries.length} FTP entries in ${result.remote_path}`,
          details: { remote_path: result.remote_path, count: result.entries.length },
        });
        return { ok: true, ...result };
      },
    });
  }

  if (hasAnyPerm(ftpPerms, ["ftp.download"], ["ftp.download-remote-file"])) {
    tools.push({
      name: "ftp_download",
      description: "Download a remote FTP file into this member's workspace.",
      parameters: {
        type: "object",
        properties: {
          remote_path: { type: "string", description: "Remote file path relative to the FTP root." },
        },
        required: ["remote_path"],
      },
      execute: async (input) => {
        const result = await downloadToWorkspace(ctx.memberId, String(input.remote_path || "").trim());
        appendMemberLog(ctx.memberId, {
          level: "action",
          source: "ftp.download",
          message: result.text,
          details: { remote_path: result.remote_path, local_path: result.local_path },
        });
        return { ok: true, ...result };
      },
    });
  }

  if (hasAnyPerm(ftpPerms, ["ftp.upload"], ["ftp.upload-file-to-remote"])) {
    tools.push({
      name: "ftp_upload",
      description: "Upload a workspace file to the team's FTP server.",
      parameters: {
        type: "object",
        properties: {
          local_path: { type: "string", description: "Workspace-relative file path." },
          remote_path: { type: "string", description: "Remote destination path relative to the FTP root." },
          overwrite: { type: "boolean", description: "Replace the remote file if it already exists." },
        },
        required: ["local_path", "remote_path"],
      },
      execute: async (input) => {
        const result = await uploadFromWorkspace(
          ctx.memberId,
          String(input.local_path || "").trim(),
          String(input.remote_path || "").trim(),
          { overwrite: input.overwrite === true },
        );
        appendMemberLog(ctx.memberId, {
          level: "action",
          source: "ftp.upload",
          message: result.text,
          details: { remote_path: result.remote_path, local_path: result.local_path },
        });
        return { ok: true, ...result };
      },
    });
  }

  if (hasAnyPerm(ftpPerms, ["ftp.delete"])) {
    tools.push({
      name: "ftp_delete",
      description: "Delete a remote file on the team's FTP server.",
      parameters: {
        type: "object",
        properties: {
          remote_path: { type: "string", description: "Remote file path relative to the FTP root." },
        },
        required: ["remote_path"],
      },
      execute: async (input) => {
        const result = await deleteRemote(String(input.remote_path || "").trim(), ctx.memberId);
        appendMemberLog(ctx.memberId, {
          level: "action",
          source: "ftp.delete",
          message: result.text,
          details: { remote_path: result.remote_path },
        });
        return { ok: true, ...result };
      },
    });
  }

  return tools;
}

import type { WorkflowStep } from "../../../../bot/lib/types.js";
import type { StepRunContext, WorkflowExecuteHelpers, WorkflowStepTypeDef } from "../../../../bot/lib/app-plugin.js";
import {
  deleteRemote,
  downloadToWorkspace,
  listRemote,
  uploadFromWorkspace,
} from "./ftp-app.js";

const BOOL_OPTIONS = [
  { value: "false", label: "No" },
  { value: "true", label: "Yes" },
];

export const workflowSteps: WorkflowStepTypeDef[] = [
  {
    type: "ftp.list",
    label: "FTP: list files",
    description: "List a folder on the team's FTP server (relative to the FTP root).",
    fields: [
      { key: "path", label: "Remote folder (optional)", placeholder: "incoming (blank = FTP root)" },
    ],
  },
  {
    type: "ftp.download",
    label: "FTP: download file",
    description: "Download a remote file into the workflow member's workspace under ftp/.",
    fields: [
      { key: "remote_path", label: "Remote file", placeholder: "{{previous.name}}", required: true },
      { key: "member", label: "Member (optional)", placeholder: "uses the workflow member" },
    ],
  },
  {
    type: "ftp.upload",
    label: "FTP: upload file",
    description: "Upload a file from the workflow member's workspace to the FTP server.",
    fields: [
      { key: "local_path", label: "Workspace file", placeholder: "ftp/report.csv", required: true },
      { key: "remote_path", label: "Remote destination", placeholder: "drops/report.csv", required: true },
      {
        key: "overwrite",
        label: "Overwrite if it exists",
        defaultValue: "false",
        options: BOOL_OPTIONS,
      },
      { key: "member", label: "Member (optional)", placeholder: "uses the workflow member" },
    ],
  },
  {
    type: "ftp.delete",
    label: "FTP: delete file",
    description: "Delete a remote file on the team's FTP server (relative to the FTP root).",
    fields: [
      {
        key: "remote_path",
        label: "Remote file",
        placeholder: "{{previous.name}} or drops/report.csv",
        required: true,
      },
      { key: "member", label: "Member (optional)", placeholder: "uses the workflow member" },
    ],
    outputs: [
      { key: "text", label: "Summary" },
      { key: "remote_path", label: "Remote path" },
    ],
  }
];

export async function executeAppWorkflowStep(
  step: WorkflowStep,
  ctx: StepRunContext,
  helpers: WorkflowExecuteHelpers,
): Promise<unknown | undefined> {
  switch (step.type) {
    case "ftp.list": {
        const path = helpers.configString(step, "path", ctx);
        const res = await listRemote(path || ".");
        return {
          remote_path: res.remote_path,
          count: res.entries.length,
          entries: res.entries,
          text: res.text,
        };
    }
    case "ftp.download": {
        const remotePath = helpers.configString(step, "remote_path", ctx);
        if (!remotePath) throw new Error("A remote file path is required.");
        const memberId = helpers.configString(step, "member", ctx) || ctx.defaultMemberId;
        if (!memberId) {
          throw new Error("FTP download needs a member workspace. Assign a member to the workflow or set the Member field.");
        }
        const res = await downloadToWorkspace(memberId, remotePath);
        return {
          remote_path: res.remote_path,
          local_path: res.local_path,
          size: res.size,
          text: res.text,
        };
    }
    case "ftp.upload": {
        const localPath = helpers.configString(step, "local_path", ctx);
        const remotePath = helpers.configString(step, "remote_path", ctx);
        if (!localPath) throw new Error("A workspace file path is required.");
        if (!remotePath) throw new Error("A remote destination path is required.");
        const memberId = helpers.configString(step, "member", ctx) || ctx.defaultMemberId;
        if (!memberId) {
          throw new Error("FTP upload needs a member workspace. Assign a member to the workflow or set the Member field.");
        }
        const res = await uploadFromWorkspace(memberId, localPath, remotePath, {
          overwrite: /^(1|true|yes)$/i.test(helpers.configString(step, "overwrite", ctx)),
        });
        return {
          remote_path: res.remote_path,
          local_path: res.local_path,
          size: res.size,
          text: res.text,
        };
    }
    case "ftp.delete": {
        const remotePath = helpers.configString(step, "remote_path", ctx);
        if (!remotePath) throw new Error("A remote file path is required.");
        const memberId = helpers.configString(step, "member", ctx) || ctx.defaultMemberId || undefined;
        const res = await deleteRemote(remotePath, memberId);
        return {
          remote_path: res.remote_path,
          text: res.text,
        };
    }
    default:
      return undefined;
  }
}

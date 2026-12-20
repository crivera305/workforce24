import {
  deleteRemote,
  downloadToWorkspace,
  isFtpReady,
  listRemote,
  readFtpConnectionSettings,
  uploadFromWorkspace,
} from "./ftp-app.js";
import { parseFtpIntent } from "./ftp-intent.js";
import { appendMemberLog } from "../../../../bot/lib/member-logs.js";
import {
  formatDelegationPrefix,
  logDelegation,
  memberAssignedApp,
  resolveCapabilityActor,
} from "../../../../bot/lib/member-chat-support.js";
import type { HostChatArgs, HostChatResult } from "../../../../bot/lib/app-plugin.js";

const FTP_TOOLS = {
  list: new Set(["ftp.list"]),
  download: new Set(["ftp.download"]),
  upload: new Set(["ftp.upload"]),
  delete: new Set(["ftp.delete"]),
};

function ftpSkillPermissions(memberId: string): {
  tools: string[];
  procedures: string[];
} | null {
  const app = memberAssignedApp(memberId, "ftp");
  if (!app) return null;
  return {
    tools: app.assignment?.permissions?.tools || [],
    procedures: app.assignment?.permissions?.procedures || [],
  };
}

function memberHasFtpTool(memberId: string, tool: keyof typeof FTP_TOOLS): boolean {
  const perms = ftpSkillPermissions(memberId);
  if (!perms) return false;
  return perms.tools.some((t) => FTP_TOOLS[tool].has(t));
}

/** "clone this repo locally" / "pull the repo" → git clone (or pull) into the member workspace. */
export async function tryHostFtpFetch(
  memberId: string,
  userMessage: string,
): Promise<{ reply: string; agentId: string } | null> {
  if (!ftpSkillPermissions(memberId)) return null;

  const intent = parseFtpIntent(userMessage);
  if (!intent) return null;

  const agentId = `host:ftp_${intent.kind}`;
  const log = (message: string, details: Record<string, unknown> = {}, level: "action" | "error" = "action") =>
    appendMemberLog(memberId, { level, source: "ftp", message, details });

  if (!isFtpReady(memberId) && !isFtpReady()) {
    return {
      reply:
        "The FTP app is not configured yet. Enable the FTP app in Team Settings and add FTP_HOST, FTP_USER, and FTP_PASSWORD.",
      agentId,
    };
  }

  const requiredTool: keyof typeof FTP_TOOLS = intent.kind;
  if (!memberHasFtpTool(memberId, requiredTool)) {
    return {
      reply: `FTP ${intent.kind} is not enabled for you. Enable \`ftp.${intent.kind}\` on the FTP skill in your member settings.`,
      agentId,
    };
  }

  try {
    if (intent.kind === "list") {
      const result = await listRemote(intent.path ?? ".", memberId);
      log("Listed FTP directory", { path: result.remote_path, count: result.entries.length });
      return { reply: result.text, agentId };
    }

    if (intent.kind === "download") {
      const result = await downloadToWorkspace(memberId, intent.remote_path);
      log("Downloaded FTP file", {
        remote_path: result.remote_path,
        local_path: result.local_path,
        size: result.size,
      });
      return {
        reply: `Downloaded \`${result.remote_path}\` (${result.size} B) to \`${result.local_path}\` in your workspace.`,
        agentId,
      };
    }

    if (intent.kind === "upload") {
      const remotePath = intent.remote_path ?? intent.local_path;
      const result = await uploadFromWorkspace(memberId, intent.local_path, remotePath, {
        // Never silently replace a remote file from chat; the person has to say so.
        overwrite: /\b(overwrite|replace)\b/i.test(userMessage),
      });
      log("Uploaded FTP file", {
        remote_path: result.remote_path,
        local_path: result.local_path,
        size: result.size,
      });
      return {
        reply: `Uploaded \`${result.local_path}\` (${result.size} B) to \`${result.remote_path}\`.`,
        agentId,
      };
    }

    if (!intent.confirmed) {
      return {
        reply: `That deletes \`${intent.remote_path}\` permanently. Reply "delete ${intent.remote_path} on FTP, confirmed" to proceed.`,
        agentId,
      };
    }
    const result = await deleteRemote(intent.remote_path, memberId);
    log("Deleted FTP file", { remote_path: result.remote_path });
    return { reply: result.text, agentId };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log(message, { kind: intent.kind }, "error");
    return {
      reply: `FTP ${intent.kind} failed: ${message}`,
      agentId,
    };
  }
}


export async function tryHostChat(args: HostChatArgs): Promise<HostChatResult | null> {
  return tryHostFtpFetch(args.memberId, args.message);
}

export function memberContextLines(memberId: string): string[] {
  if (!ftpSkillPermissions(memberId)) return [];
  const enabled = (Object.keys(FTP_TOOLS) as Array<keyof typeof FTP_TOOLS>).filter((tool) =>
    memberHasFtpTool(memberId, tool),
  );
  if (!enabled.length) {
    return ["- FTP is assigned but no ftp.* tool is enabled, so you cannot transfer files."];
  }
  const settings = readFtpConnectionSettings();
  const target = settings ? `${settings.user}@${settings.host}:${settings.port} (root ${settings.root})` : "not configured";
  return [
    `- FTP is connected: ${target}. Enabled actions: ${enabled.join(", ")}.`,
    "- FTP list/download/upload requests are host-executed before you reply; treat those results as facts.",
    "- Downloads land in your workspace under ftp/. Remote paths are relative to the FTP root.",
  ];
}

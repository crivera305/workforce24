import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  FTP_DEFAULT_MAX_BYTES,
  ftpCheck,
  ftpDelete,
  ftpDownload,
  ftpList,
  ftpUpload,
  formatFtpEntries,
  normalizeRemoteRoot,
  resolveRemotePath,
  type FtpConfig,
  type FtpEntry,
  type FtpSecure,
} from "./ftp.js";
import { isAppEnabled, resolveSecret } from "../../../../bot/lib/team-settings.js";
import { ensureMemberWorkspace, memberWorkspaceDir } from "../../../../bot/lib/paths.js";
import { errorMessage } from "../../../../bot/lib/safe-json.js";

export const FTP_APP_ID = "ftp";

/** Folder inside a member workspace where remote files are staged. */
const INBOX_DIR = "ftp";
const UPLOAD_MAX_BYTES = 50 * 1024 * 1024;

const SECURE_VALUES = new Set<FtpSecure>(["none", "explicit", "implicit"]);

export function normalizeFtpSecure(value: string | null | undefined): FtpSecure {
  const normalized = String(value ?? "").trim().toLowerCase();
  return (SECURE_VALUES.has(normalized as FtpSecure) ? normalized : "explicit") as FtpSecure;
}

export type FtpConnectionSettings = {
  host: string;
  port: number;
  user: string;
  root: string;
  secure: FtpSecure;
};

type StoredMemberFtp = {
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  root?: string;
  secure?: FtpSecure;
};

export type MemberFtpPublicSettings = {
  configured: boolean;
  host: string;
  port: number;
  user: string;
  passwordConfigured: boolean;
  root: string;
  secure: FtpSecure;
};

function memberFtpConfigPath(memberId: string): string {
  return join(dirname(memberWorkspaceDir(memberId)), "ftp.json");
}

function readMemberFtpRecord(memberId?: string): StoredMemberFtp | null {
  if (!memberId) return null;
  const path = memberFtpConfigPath(memberId);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as StoredMemberFtp;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function readMemberFtpPublicSettings(memberId: string): MemberFtpPublicSettings {
  const rec = readMemberFtpRecord(memberId);
  const secure = normalizeFtpSecure(rec?.secure);
  const fallbackPort = secure === "implicit" ? 990 : 21;
  const port =
    typeof rec?.port === "number" && Number.isInteger(rec.port) && rec.port > 0 && rec.port < 65_536
      ? rec.port
      : fallbackPort;
  const host = (rec?.host ?? "").trim();
  const user = (rec?.user ?? "").trim();
  const passwordConfigured = Boolean((rec?.password ?? "").trim());
  return {
    configured: Boolean(host && user && passwordConfigured),
    host,
    port,
    user,
    passwordConfigured,
    root: normalizeRemoteRoot(rec?.root),
    secure,
  };
}

export function saveMemberFtpSettings(
  memberId: string,
  input: {
    host?: string;
    port?: string | number;
    user?: string;
    password?: string;
    root?: string;
    secure?: string;
  },
): MemberFtpPublicSettings {
  const existing = readMemberFtpRecord(memberId) ?? {};
  const secure = normalizeFtpSecure(input.secure ?? existing.secure);
  const fallbackPort = secure === "implicit" ? 990 : 21;
  const rawPort = Number(String(input.port ?? "").trim());
  const port =
    Number.isInteger(rawPort) && rawPort > 0 && rawPort < 65_536 ? rawPort : fallbackPort;
  const next: StoredMemberFtp = {
    host: String(input.host ?? existing.host ?? "").trim(),
    port,
    user: String(input.user ?? existing.user ?? "").trim(),
    password:
      input.password !== undefined && String(input.password).trim() !== ""
        ? String(input.password)
        : (existing.password ?? ""),
    root: normalizeRemoteRoot(input.root ?? existing.root),
    secure,
  };
  const path = memberFtpConfigPath(memberId);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
  return readMemberFtpPublicSettings(memberId);
}

function resolveFtpPassword(memberId?: string): string {
  const emp = readMemberFtpRecord(memberId);
  if (emp?.password && emp.password.trim()) return emp.password;
  return resolveSecret("FTP_PASSWORD") ?? "";
}

/** Non-secret connection details, safe to show in the UI and logs. */
export function readFtpConnectionSettings(memberId?: string): FtpConnectionSettings | null {
  const emp = readMemberFtpRecord(memberId);
  const host = (emp?.host ?? "").trim() || resolveSecret("FTP_HOST");
  if (!host) return null;
  const secure = normalizeFtpSecure(emp?.secure ?? resolveSecret("FTP_SECURE"));
  const rawPort = Number(emp?.port ?? resolveSecret("FTP_PORT") ?? "");
  const fallbackPort = secure === "implicit" ? 990 : 21;
  return {
    host,
    port: Number.isInteger(rawPort) && rawPort > 0 && rawPort < 65_536 ? rawPort : fallbackPort,
    user: (emp?.user ?? "").trim() || resolveSecret("FTP_USER") || "",
    root: normalizeRemoteRoot(emp?.root ?? resolveSecret("FTP_ROOT")),
    secure,
  };
}

export function isFtpConfigured(memberId?: string): boolean {
  const saved = readFtpConnectionSettings(memberId);
  return Boolean(saved?.host && saved.user && resolveFtpPassword(memberId));
}

/** Thrown when the team has not enabled the FTP app; chat turns use it to explain, not fail. */
export class FtpAppNotEnabledError extends Error {}

/** The FTP app is enabled for this team and has usable credentials. */
export function isFtpReady(memberId?: string): boolean {
  return isAppEnabled(FTP_APP_ID) && isFtpConfigured(memberId);
}

/**
 * Build a client config from member FTP settings (or team secrets fallback).
 */
export function requireFtpConfig(
  overrides: Partial<FtpConnectionSettings> = {},
  memberId?: string,
): FtpConfig {
  if (!isAppEnabled(FTP_APP_ID) && !overrides.host) {
    throw new FtpAppNotEnabledError(
      "The FTP app is not enabled for this team. Enable it in Team Settings first.",
    );
  }
  const saved = readFtpConnectionSettings(memberId);
  const host = (overrides.host ?? saved?.host ?? "").trim();
  const user = (overrides.user ?? saved?.user ?? "").trim();
  const password = resolveFtpPassword(memberId);
  if (!host) {
    throw new Error("FTP_HOST is not configured. Add the FTP server details in this member's Apps settings.");
  }
  if (!user) {
    throw new Error("FTP_USER is not configured. Add the FTP server details in this member's Apps settings.");
  }
  if (!password) {
    throw new Error(
      "FTP_PASSWORD is not configured. Add the FTP server details in this member's Apps settings.",
    );
  }
  return {
    host,
    port: overrides.port ?? saved?.port ?? 21,
    user,
    password,
    secure: overrides.secure ?? saved?.secure ?? "explicit",
  };
}

export function ftpRoot(memberId?: string): string {
  return readFtpConnectionSettings(memberId)?.root ?? "/";
}

/** Resolve a relative remote path against the configured root. */
export function ftpRemotePath(relPath: string, memberId?: string): string {
  return resolveRemotePath(ftpRoot(memberId), relPath);
}

export type FtpValidation = {
  ok: boolean;
  error: string | null;
  host: string | null;
  port: number | null;
  secure: FtpSecure | null;
  root: string | null;
  source: "input" | "saved";
};

/**
 * Validate connection settings against the live server. A pasted password is
 * used for this one check and never stored here; the caller saves it separately.
 */
export async function validateFtpSettings(
  input: {
    host?: string;
    port?: string;
    user?: string;
    password?: string;
    root?: string;
    secure?: string;
  },
  memberId?: string,
): Promise<FtpValidation> {
  const saved = readFtpConnectionSettings(memberId);
  const host = (input.host ?? "").trim() || saved?.host || "";
  const user = (input.user ?? "").trim() || saved?.user || "";
  const password = (input.password ?? "").trim() || resolveFtpPassword(memberId) || "";
  const source: "input" | "saved" = (input.host ?? "").trim() || (input.password ?? "").trim()
    ? "input"
    : "saved";
  const secure = normalizeFtpSecure(input.secure || saved?.secure);
  const rawPort = Number((input.port ?? "").trim() || saved?.port || "");
  const port = Number.isInteger(rawPort) && rawPort > 0 && rawPort < 65_536
    ? rawPort
    : secure === "implicit"
      ? 990
      : 21;
  const root = normalizeRemoteRoot((input.root ?? "").trim() || saved?.root || "/");

  const base = { host: host || null, port, secure, root, source };
  if (!host || !user || !password) {
    return {
      ...base,
      ok: false,
      error: "Host, username, and password are all required.",
    };
  }

  try {
    await ftpCheck({ host, port, user, password, secure });
    // Confirm the configured root is reachable and is a directory.
    if (root !== "/") {
      await ftpList({ host, port, user, password, secure }, root);
    }
  } catch (err) {
    return {
      ...base,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
  return { ...base, ok: true, error: null };
}

export type FtpDownloadResult = {
  remote_path: string;
  local_path: string;
  size: number;
  text: string;
};

function inboxDir(memberId: string): string {
  return join(ensureMemberWorkspace(memberId), INBOX_DIR);
}

/** Download a remote file into the member workspace staging folder. */
export async function downloadToWorkspace(
  memberId: string,
  relPath: string,
  opts: { maxBytes?: number } = {},
): Promise<FtpDownloadResult> {
  const remotePath = ftpRemotePath(relPath, memberId);
  const body = await ftpDownload(requireFtpConfig({}, memberId), remotePath, {
    maxBytes: opts.maxBytes ?? FTP_DEFAULT_MAX_BYTES,
  });
  const dir = inboxDir(memberId);
  mkdirSync(dir, { recursive: true });
  const name = basename(remotePath) || "download";
  const localPath = join(dir, name);
  writeFileSync(localPath, body);
  const workspace = ensureMemberWorkspace(memberId);
  return {
    remote_path: remotePath,
    local_path: localPath.slice(workspace.length + 1),
    size: body.length,
    text: `Downloaded ${remotePath} (${body.length} B) to ${localPath.slice(workspace.length + 1)}.`,
  };
}

export type FtpUploadResult = {
  remote_path: string;
  local_path: string;
  size: number;
  text: string;
};

/**
 * Upload a file from the member workspace. `localPath` is workspace-relative
 * and cannot escape it; `remotePath` is root-relative and cannot escape the root.
 */
export async function uploadFromWorkspace(
  memberId: string,
  localPath: string,
  remoteRelPath: string,
  opts: { overwrite?: boolean } = {},
): Promise<FtpUploadResult> {
  const workspace = ensureMemberWorkspace(memberId);
  const rel = String(localPath ?? "").trim().replace(/\\/g, "/");
  if (!rel) throw new Error("A workspace file path is required.");
  if (rel.startsWith("/") || rel.split("/").includes("..")) {
    throw new Error("Workspace file paths must be relative to the workspace.");
  }
  const full = resolve(workspace, rel);
  if (!full.startsWith(workspace) || full === workspace) {
    throw new Error("Invalid workspace file path.");
  }
  if (!existsSync(full) || !statSync(full).isFile()) {
    throw new Error(`File not found in workspace: ${rel}`);
  }
  const st = statSync(full);
  if (st.size > UPLOAD_MAX_BYTES) {
    throw new Error(`File is too large to upload (${st.size} B, max ${UPLOAD_MAX_BYTES} B).`);
  }

  const cfg = requireFtpConfig({}, memberId);
  const remotePath = ftpRemotePath(remoteRelPath, memberId);
  if (!opts.overwrite) {
    const dir = dirname(remotePath);
    const existing = await ftpList(cfg, dir === "/" ? "/" : dir).catch((err) => {
      console.warn(
        `[ftp] could not list ${dir} before overwrite check; assuming no existing file: ${errorMessage(err)}`,
      );
      return [] as FtpEntry[];
    });
    if (existing.some((entry) => entry.type === "file" && `${dir === "/" ? "" : dir}/${entry.name}` === remotePath)) {
      throw new Error(`Remote file already exists: ${remotePath}. Re-run with overwrite to replace it.`);
    }
  }
  await ftpUpload(cfg, remotePath, readFileSync(full));
  return {
    remote_path: remotePath,
    local_path: rel,
    size: st.size,
    text: `Uploaded ${rel} (${st.size} B) to ${remotePath}.`,
  };
}

export type FtpListResult = {
  remote_path: string;
  entries: FtpEntry[];
  text: string;
};

export async function listRemote(relPath = ".", memberId?: string): Promise<FtpListResult> {
  const rel = String(relPath ?? "").trim();
  const atRoot = !rel || rel === "." || rel === "./";
  const remotePath = atRoot ? ftpRoot(memberId) : ftpRemotePath(rel, memberId);
  const entries = await ftpList(requireFtpConfig({}, memberId), remotePath);
  return { remote_path: remotePath, entries, text: formatFtpEntries(remotePath, entries) };
}

export async function deleteRemote(
  relPath: string,
  memberId?: string,
): Promise<{ remote_path: string; text: string }> {
  const remotePath = ftpRemotePath(relPath, memberId);
  await ftpDelete(requireFtpConfig({}, memberId), remotePath);
  return { remote_path: remotePath, text: `Deleted ${remotePath}.` };
}

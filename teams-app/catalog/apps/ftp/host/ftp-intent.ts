import { resolveRemotePath } from "./ftp.js";

export type FtpIntent =
  | { kind: "list"; path: string | null }
  | { kind: "download"; remote_path: string }
  | { kind: "upload"; local_path: string; remote_path: string | null }
  | { kind: "delete"; remote_path: string; confirmed: boolean };

const MENTIONS_FTP = /\bftps?\b/i;
const UPLOAD_VERB = /\b(upload|put|push)\b/i;
const DOWNLOAD_VERB = /\b(download|grab|fetch|pull|get)\b/i;
const DELETE_VERB = /\b(delete|remove|rm)\b/i;
/** Deleting needs a second, explicit confirmation in the text. */
const DELETE_CONFIRMED = /\b(confirmed|i confirm|yes,? delete|go ahead and delete)\b/i;
const LIST_VERB = /\b(list|ls|browse|display|show)\b/i;
const LIST_QUESTION = /\bwhat(?:'s| is)\s+(?:in|on|inside|under)\b/i;

const BACKTICK = /`([^`]+)`/;
const QUOTED = /["']([^"']+)["']/;
/** Trailing punctuation that belongs to the sentence, not the filename. */
const TRIM_PUNCT = /^[(\[]+|[)\],;:?!.]+$/g;

/** Words that look like paths but are not: host names, articles, and app names. */
const NOT_A_PATH = /^(?:ftps?|server|the|a|an|it|me|that|this|them|files?|folder|dir|directory)$/i;

/**
 * Pull a path out of free text. Backticked or quoted text wins; otherwise the
 * first whitespace-separated token that looks like a path is used. Traversal
 * segments are kept intact so `resolveRemotePath` can reject them loudly.
 */
function pickPath(text: string): string | null {
  const backtick = text.match(BACKTICK);
  if (backtick) return backtick[1].trim() || null;
  const quoted = text.match(QUOTED);
  if (quoted) return quoted[1].trim() || null;

  for (const raw of text.split(/\s+/)) {
    const token = raw.replace(TRIM_PUNCT, "");
    if (!token || NOT_A_PATH.test(token)) continue;
    const looksLikePath = token.includes("/") || /\.[A-Za-z0-9]{1,8}$/.test(token);
    if (looksLikePath) return token;
  }
  return null;
}

/**
 * Last resort for a bare directory name ("browse ftp in reports"). Only words
 * that could plausibly be a folder are accepted.
 */
function bareName(text: string): string | null {
  const token = text.trim().replace(/[?!.]+$/, "");
  if (!/^[\w.-]+$/.test(token)) return null;
  if (NOT_A_PATH.test(token)) return null;
  if (/\b(?:ftp|server)\b/i.test(token)) return null;
  return token;
}

/**
 * Parse a "do something with FTP" request out of a chat message. Returns null
 * when the message does not ask for an FTP action, so the host falls through to
 * the normal model turn.
 *
 * Paths are only extracted here; pass `resolve` to validate them against the
 * configured FTP root (absolute paths and `..` are rejected there).
 */
export function parseFtpIntent(
  message: string,
  opts: { resolve?: boolean; root?: string } = {},
): FtpIntent | null {
  const text = message.trim();
  if (!text || !MENTIONS_FTP.test(text)) return null;

  const resolved = (value: string) => (opts.resolve ? resolveRemotePath(opts.root, value) : value);

  if (UPLOAD_VERB.test(text)) {
    const [beforeAs, afterAs] = text.split(/\s+as\s+/i);
    const local = pickPath(beforeAs);
    if (!local) return null;
    const remote = afterAs ? pickPath(afterAs) : null;
    return { kind: "upload", local_path: local, remote_path: remote };
  }

  if (DELETE_VERB.test(text)) {
    const remote = pickPath(text);
    if (!remote) return null;
    return {
      kind: "delete",
      remote_path: resolved(remote),
      confirmed: DELETE_CONFIRMED.test(text),
    };
  }

  if (DOWNLOAD_VERB.test(text)) {
    const remote = pickPath(text);
    if (!remote) return null;
    return { kind: "download", remote_path: resolved(remote) };
  }

  if (LIST_VERB.test(text) || LIST_QUESTION.test(text)) {
    const locative = text.match(/\b(?:in|at|under|inside)\s+(.+)$/i);
    const candidate = locative ? pickPath(locative[1]) ?? bareName(locative[1]) : pickPath(text);
    return { kind: "list", path: candidate };
  }

  return null;
}

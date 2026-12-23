import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import { currentTeamId, ensureMemberWorkspace } from "./paths.js";
import type { ChatAttachment } from "./member-chat-types.js";

export const CHAT_UPLOADS_DIR = "chat-uploads";
export const MAX_CHAT_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const MAX_CHAT_ATTACHMENTS_PER_MESSAGE = 4;
const MAX_NATIVE_IMAGE_BYTES = 10 * 1024 * 1024;

const IMAGE_MIME_TO_EXT: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
};

export const CHAT_IMAGE_MIMES = Object.keys(IMAGE_MIME_TO_EXT);

/** Detect supported image MIME types from magic bytes (never trust the filename/client type). */
export function detectChatImageMime(buffer: Buffer): string | null {
  if (!buffer || buffer.length < 4) return null;
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  const ascii = buffer.subarray(0, 12).toString("ascii");
  if (ascii.startsWith("GIF87a") || ascii.startsWith("GIF89a")) {
    return "image/gif";
  }
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") {
    return "image/webp";
  }
  return null;
}

function safeRelativePath(rawPath: string): string {
  const trimmed = String(rawPath || "").trim().replace(/\\/g, "/");
  if (!trimmed) throw new Error("Attachment path is required.");
  if (/^[A-Za-z]:/.test(trimmed) || trimmed.startsWith("/")) {
    throw new Error(`Attachment path must be workspace-relative: "${rawPath}".`);
  }
  const cleaned = trimmed.replace(/^\.\//, "").replace(/^workspace\//, "");
  if (!cleaned) throw new Error("Attachment path is required.");
  const segments = cleaned.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new Error(`Invalid attachment path: "${rawPath}".`);
  }
  return segments.join("/");
}

function resolveWorkspaceFile(memberId: string, rawPath: string): { root: string; rel: string; full: string } {
  const root = resolve(ensureMemberWorkspace(memberId));
  const rel = safeRelativePath(rawPath);
  const full = resolve(root, rel);
  const prefix = root.endsWith(sep) ? root : root + sep;
  if (full !== root && !full.startsWith(prefix)) {
    throw new Error(`Attachment path is outside the member workspace: "${rawPath}".`);
  }
  if (full === root) throw new Error("Attachment path must point to a file.");
  return { root, rel, full };
}

function sanitizeUploadName(filename: string, mime: string): string {
  const supplied = String(filename || "").trim().replace(/\\/g, "/");
  const base = basename(supplied);
  // Always store the extension that matches the detected magic-byte MIME so
  // downstream tools (e.g. OpenAI image edits) see a consistent filename.
  const ext = IMAGE_MIME_TO_EXT[mime] || ".png";
  const rawExt = extname(base).toLowerCase();
  let stem = (rawExt && /^\.(?:png|jpe?g|webp|gif)$/.test(rawExt) ? base.slice(0, -rawExt.length) : base)
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^[._-]+/, "")
    .replace(/[._ -]+$/g, "")
    .slice(0, 80);
  if (!stem) stem = "image";
  return `${stem}${ext}`;
}

function uniqueFilename(dir: string, filename: string): string {
  if (!existsSync(join(dir, filename))) return filename;
  const ext = extname(filename);
  const stem = filename.slice(0, filename.length - ext.length);
  for (let n = 2; n < 1000; n += 1) {
    const candidate = `${stem}-${n}${ext}`;
    if (!existsSync(join(dir, candidate))) return candidate;
  }
  return `${stem}-${Date.now()}${ext}`;
}

export function chatAttachmentUrl(memberId: string, relPath: string, teamId = currentTeamId()): string {
  return `/api/team/${encodeURIComponent(teamId)}/members/${encodeURIComponent(memberId)}/workspace/file?path=${encodeURIComponent(relPath)}&raw=1`;
}

export type SaveChatImageAttachmentInput = {
  filename?: string;
  buffer: Buffer;
};

/** Validate and save an uploaded chat image inside the member workspace under `chat-uploads/`. */
export function saveChatImageAttachment(
  memberId: string,
  input: SaveChatImageAttachmentInput,
): ChatAttachment & { url: string } {
  const buffer = input.buffer;
  if (!buffer || !buffer.length) throw new Error("Uploaded image is empty.");
  if (buffer.length > MAX_CHAT_ATTACHMENT_BYTES) {
    throw new Error(
      `Image is too large (${buffer.length} bytes). Max ${MAX_CHAT_ATTACHMENT_BYTES / (1024 * 1024)}MB per image.`,
    );
  }
  const mime = detectChatImageMime(buffer);
  if (!mime) {
    throw new Error("Unsupported image file. Upload a PNG, JPEG, WebP, or GIF image.");
  }
  const workspace = ensureMemberWorkspace(memberId);
  const dir = join(workspace, CHAT_UPLOADS_DIR);
  mkdirSync(dir, { recursive: true });
  const displayName = sanitizeUploadName(input.filename || "image", mime);
  const uniqueName = uniqueFilename(dir, displayName);
  const fullPath = join(dir, uniqueName);
  const relPath = relative(workspace, fullPath).split(sep).join("/");
  writeFileSync(fullPath, buffer);
  return {
    id: randomBytes(6).toString("hex"),
    name: basename(input.filename || uniqueName) || uniqueName,
    path: relPath,
    mime,
    size: buffer.length,
    url: chatAttachmentUrl(memberId, relPath),
  };
}

export type RawChatAttachment = string | { path?: unknown; name?: unknown };

/**
 * Validate client-supplied attachment references and re-hydrate their metadata
 * from files on disk. Rejects traversal, non-images, oversized files, and
 * unknown paths.
 */
export function normalizeChatAttachments(
  memberId: string,
  raw: RawChatAttachment[] | undefined | null,
): ChatAttachment[] {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  if (!list.length) return [];
  if (list.length > MAX_CHAT_ATTACHMENTS_PER_MESSAGE) {
    throw new Error(
      `A message can include up to ${MAX_CHAT_ATTACHMENTS_PER_MESSAGE} images.`,
    );
  }
  const out: ChatAttachment[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const rawPath = typeof item === "string" ? item : item?.path;
    if (typeof rawPath !== "string" || !rawPath.trim()) {
      throw new Error("Each attachment needs a workspace-relative path.");
    }
    const { rel, full } = resolveWorkspaceFile(memberId, rawPath);
    if (seen.has(rel)) continue;
    if (!existsSync(full) || !statSync(full).isFile()) {
      throw new Error(`Attachment file not found in the member workspace: "${rel}".`);
    }
    const size = statSync(full).size;
    if (size <= 0) throw new Error(`Attachment file is empty: "${rel}".`);
    if (size > MAX_CHAT_ATTACHMENT_BYTES) {
      throw new Error(
        `Attachment "${rel}" is too large (${size} bytes). Max ${MAX_CHAT_ATTACHMENT_BYTES / (1024 * 1024)}MB per image.`,
      );
    }
    const buffer = readFileSync(full);
    const mime = detectChatImageMime(buffer);
    if (!mime) {
      throw new Error(
        `Attachment "${rel}" is not a supported image (PNG, JPEG, WebP, or GIF).`,
      );
    }
    const rawName = typeof item === "object" && item && typeof item.name === "string" ? item.name.trim() : "";
    out.push({
      id: randomBytes(6).toString("hex"),
      name: rawName.slice(0, 160) || basename(rel),
      path: rel,
      mime,
      size,
    });
    seen.add(rel);
  }
  return out;
}

/** Prompt context appended to the model's user message so it knows about attachments. */
export function formatChatAttachmentPromptContext(attachments: ChatAttachment[]): string {
  if (!attachments.length) return "";
  const lines = attachments.map((att, index) => {
    const original = att.name && att.name !== basename(att.path) ? `, original name "${att.name}"` : "";
    return `${index + 1}. \`${att.path}\` (${att.mime}, ${att.size} bytes${original})`;
  });
  return [
    "[Image attachments]",
    `The user attached ${attachments.length === 1 ? "an image" : `${attachments.length} images`} to this message. Saved in the member workspace:`,
    ...lines,
    "Use the attached image(s) when answering. To edit, improve, restyle, or use an attached image as reference/context with OpenAI image generation, call `openai_generate_image` and pass the workspace-relative path(s) in `reference_images` (for example `reference_images: [\"" + attachments[0]!.path + "\"]`).",
  ].join("\n");
}

/** Read attachment bytes as base64 for harnesses/models that support native image input. */
export function buildHarnessImagesForAttachments(
  memberId: string,
  attachments: ChatAttachment[] | undefined,
): Array<{ data: string; mimeType: string }> {
  if (!attachments?.length) return [];
  const images: Array<{ data: string; mimeType: string }> = [];
  for (const att of attachments) {
    try {
      const { full } = resolveWorkspaceFile(memberId, att.path);
      if (!existsSync(full)) continue;
      const st = statSync(full);
      if (!st.isFile() || st.size <= 0 || st.size > MAX_NATIVE_IMAGE_BYTES) continue;
      const buffer = readFileSync(full);
      const mimeType = detectChatImageMime(buffer);
      if (!mimeType) continue;
      images.push({ data: buffer.toString("base64"), mimeType });
    } catch {
      // Skip unreadable attachments; the prompt context still carries the path.
    }
  }
  return images;
}

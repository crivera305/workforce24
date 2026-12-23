import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import {
  currentTeamId,
  ensureMemberWorkspace,
  memberWorkspaceDir,
} from "../../../../bot/lib/paths.js";
import { isAppEnabled, resolveSecret } from "../../../../bot/lib/team-settings.js";

export const RUNWAY_API_VERSION = "2024-11-06";
export const RUNWAY_DEFAULT_MODEL = "seedance2_5";

/** Runway accepts encoded data URIs up to 5MB (≈3.3MB of binary image data). */
export const RUNWAY_DATA_URI_MAX_BYTES = 3_300_000;
/** Ephemeral uploads support media up to 200MB. */
export const RUNWAY_MAX_IMAGE_BYTES = 200 * 1024 * 1024;
const MAX_VIDEO_DOWNLOAD_BYTES = 1024 * 1024 * 1024;
const DEFAULT_POLL_INTERVAL_MS = 5_000;
const DEFAULT_POLL_TIMEOUT_MS = 15 * 60 * 1000;
const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;

export type RunwayMode = "auto" | "references" | "keyframes";
export type RunwayApiMode = "text" | "references" | "keyframes";

export interface RunwayModelSpec {
  id: string;
  label: string;
  description: string;
  supportsReferences: boolean;
  supportsKeyframes: boolean;
  maxReferences: number;
  minDuration: number;
  maxDuration: number;
  defaultDuration: number;
  allowAutoDuration: boolean;
  durationInteger: boolean;
  supportsAudio: boolean;
  audioAlwaysOn: boolean;
  defaultAudio: boolean;
  maxPromptChars: number;
  promptCharsUnit: "chars" | "bytes";
  ratios: Array<{ id: string; label: string }>;
  defaultRatio: string;
  resolutions?: Array<{ id: string; label: string }>;
  defaultResolution?: string;
}

const RATIO_LABELS: Record<string, string> = {
  "16:9": "16:9 landscape",
  "9:16": "9:16 portrait",
  "1:1": "1:1 square",
  "4:3": "4:3 landscape",
  "3:4": "3:4 portrait",
  "3:2": "3:2 landscape",
  "2:3": "2:3 portrait",
  "21:9": "21:9 ultrawide",
  "auto": "Auto (follow inputs)",
  "1280:720": "16:9 landscape 720p (1280:720)",
  "720:1280": "9:16 portrait 720p (720:1280)",
  "1920:1080": "16:9 landscape 1080p (1920:1080)",
  "1080:1920": "9:16 portrait 1080p (1080:1920)",
  "960:960": "1:1 square 720p (960:960)",
  "1440:1440": "1:1 square 1080p (1440:1440)",
  "1440:1080": "4:3 landscape 1080p (1440:1080)",
  "1080:1440": "3:4 portrait 1080p (1080:1440)",
  "2560:1080": "21:9 ultrawide 1080p (2560:1080)",
  "992:432": "21:9 ultrawide 480p (992:432)",
  "854:480": "16:9 landscape 480p (854:480)",
  "752:560": "4:3 landscape 480p (752:560)",
  "640:640": "1:1 square 480p (640:640)",
  "560:752": "3:4 portrait 480p (560:752)",
  "480:854": "9:16 portrait 480p (480:854)",
  "1470:630": "21:9 ultrawide (1470:630)",
  "1112:834": "4:3 landscape (1112:834)",
  "834:1112": "3:4 portrait (834:1112)",
  "2206:946": "21:9 ultrawide 1080p (2206:946)",
  "1664:1248": "4:3 landscape 1080p (1664:1248)",
  "1248:1664": "3:4 portrait 1080p (1248:1664)",
  "4398:1886": "21:9 ultrawide 4K (4398:1886)",
  "3840:2160": "16:9 landscape 4K (3840:2160)",
  "3326:2494": "4:3 landscape 4K (3326:2494)",
  "2880:2880": "1:1 square 4K (2880:2880)",
  "2494:3326": "3:4 portrait 4K (2494:3326)",
  "2160:3840": "9:16 portrait 4K (2160:3840)",
  "3840:1646": "21:9 ultrawide 4K (3840:1646)",
  "3840:2880": "4:3 landscape 4K (3840:2880)",
  "3840:3840": "1:1 square 4K (3840:3840)",
  "2880:3840": "3:4 portrait 4K (2880:3840)",
};

function ratios(ids: string[]): Array<{ id: string; label: string }> {
  return ids.map((id) => ({ id, label: RATIO_LABELS[id] ?? id }));
}

const SEEDANCE_2_5_RATIOS = ratios([
  "480:854", "560:752", "640:640", "752:560", "854:480", "992:432",
  "720:1280", "960:960", "1112:834", "1280:720", "1470:630",
  "1080:1920", "1248:1664", "1440:1440", "1664:1248", "1920:1080", "2206:946",
  "2160:3840", "2494:3326", "2880:2880", "3326:2494", "3840:2160", "4398:1886",
  "2880:3840", "3840:2880", "3840:3840", "3840:1646",
]);

const SEEDANCE_2_6_RATIOS = ratios([
  "720:1280", "960:960", "1112:834", "1280:720", "1470:630",
  "1080:1920", "1248:1664", "1440:1440", "1664:1248", "1920:1080", "2206:946",
  "2160:3840", "2494:3326", "2880:2880", "3326:2494", "3840:2160", "4398:1886",
  "2880:3840", "3840:2880", "3840:3840", "3840:1646",
]);

const KLING_RATIOS = [
  { id: "auto_1080p", label: "Auto 1080p (follow input frame)" },
  { id: "auto_480p", label: "Auto 480p draft (follow input frame)" },
  ...ratios([
    "480:854", "560:752", "640:640", "752:560", "854:480", "992:432",
    "1080:1920", "1248:1664", "1440:1440", "1664:1248", "1920:1080", "2206:946",
  ]),
];

const MUSE_RATIOS = [
  { id: "1680:720", label: "21:9 ultrawide 720p (1680:720)" },
  { id: "1280:720", label: "16:9 landscape 720p (1280:720)" },
  { id: "960:720", label: "4:3 landscape 720p (960:720)" },
  { id: "720:720", label: "1:1 square 720p (720:720)" },
  { id: "720:960", label: "3:4 portrait 720p (720:960)" },
  { id: "720:1280", label: "9:16 portrait 720p (720:1280)" },
];

const PIXVERSE_RATIOS = [
  { id: "auto", label: "Auto (follow reference images)" },
  ...ratios(["16:9", "4:3", "3:2", "21:9", "1:1", "9:16", "3:4", "2:3"]),
];

const PIXVERSE_RESOLUTIONS = [
  { id: "480p", label: "480p" },
  { id: "720p", label: "720p (default)" },
  { id: "1080p", label: "1080p" },
  { id: "2k", label: "2k" },
];

export const RUNWAY_MODEL_SPECS: RunwayModelSpec[] = [
  {
    id: "seedance2_5",
    label: "Seedance 2.5 (ByteDance) — default",
    description: "Cinematic video up to 30s, native audio, up to 30 image references or start/end keyframes.",
    supportsReferences: true,
    supportsKeyframes: true,
    maxReferences: 30,
    minDuration: 4,
    maxDuration: 30,
    defaultDuration: 5,
    allowAutoDuration: true,
    durationInteger: false,
    supportsAudio: true,
    audioAlwaysOn: false,
    defaultAudio: true,
    maxPromptChars: 15_000,
    promptCharsUnit: "chars",
    ratios: SEEDANCE_2_5_RATIOS,
    defaultRatio: "1280:720",
  },
  {
    id: "seedance2_6",
    label: "Seedance 2.6 (ByteDance, newest)",
    description: "Newest Seedance: up to 30s, up to 30 image references, native audio, 720p–4K.",
    supportsReferences: true,
    supportsKeyframes: true,
    maxReferences: 30,
    minDuration: 4,
    maxDuration: 30,
    defaultDuration: 5,
    allowAutoDuration: true,
    durationInteger: false,
    supportsAudio: true,
    audioAlwaysOn: false,
    defaultAudio: true,
    maxPromptChars: 15_000,
    promptCharsUnit: "chars",
    ratios: SEEDANCE_2_6_RATIOS,
    defaultRatio: "1280:720",
  },
  {
    id: "muse_video_2",
    label: "Muse Video 2 (Meta)",
    description: "720p 4–30s clips with up to 20 referenced images and always-on generated audio.",
    supportsReferences: true,
    supportsKeyframes: false,
    maxReferences: 20,
    minDuration: 4,
    maxDuration: 30,
    defaultDuration: 10,
    allowAutoDuration: false,
    durationInteger: true,
    supportsAudio: false,
    audioAlwaysOn: true,
    defaultAudio: true,
    maxPromptChars: 32_000,
    promptCharsUnit: "chars",
    ratios: MUSE_RATIOS,
    defaultRatio: "1280:720",
  },
  {
    id: "pixverse_v7",
    label: "PixVerse V7",
    description: "Affordable 3–60s clips: up to 30 references or first-frame animation, optional audio, 480p–2k.",
    supportsReferences: true,
    supportsKeyframes: true,
    maxReferences: 30,
    minDuration: 3,
    maxDuration: 60,
    defaultDuration: 5,
    allowAutoDuration: false,
    durationInteger: true,
    supportsAudio: true,
    audioAlwaysOn: false,
    defaultAudio: true,
    maxPromptChars: 2_048,
    promptCharsUnit: "bytes",
    ratios: PIXVERSE_RATIOS,
    defaultRatio: "16:9",
    resolutions: PIXVERSE_RESOLUTIONS,
    defaultResolution: "720p",
  },
  {
    id: "kling_4_5",
    label: "Kling 4.5 (Kling AI)",
    description: "1080p video 3–45s with always-on native audio: text, first-frame, or start/end keyframes.",
    supportsReferences: false,
    supportsKeyframes: true,
    maxReferences: 0,
    minDuration: 3,
    maxDuration: 45,
    defaultDuration: 5,
    allowAutoDuration: true,
    durationInteger: false,
    supportsAudio: false,
    audioAlwaysOn: true,
    defaultAudio: true,
    maxPromptChars: 52_000,
    promptCharsUnit: "chars",
    ratios: KLING_RATIOS,
    defaultRatio: "auto_1080p",
  },
];

export const RUNWAY_MODEL_IDS = RUNWAY_MODEL_SPECS.map((spec) => spec.id);

const MODEL_BY_ID = new Map(RUNWAY_MODEL_SPECS.map((spec) => [spec.id, spec]));

const MIME_BY_MEDIA_TYPE: Record<string, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  webp: "image/webp",
};

const ASPECT_BY_PIXEL: Array<{ aspect: string; value: number }> = [
  { aspect: "16:9", value: 16 / 9 },
  { aspect: "9:16", value: 9 / 16 },
  { aspect: "21:9", value: 21 / 9 },
  { aspect: "9:21", value: 9 / 21 },
  { aspect: "4:3", value: 4 / 3 },
  { aspect: "3:4", value: 3 / 4 },
  { aspect: "3:2", value: 3 / 2 },
  { aspect: "2:3", value: 2 / 3 },
  { aspect: "1:1", value: 1 },
];

export function resolveRunwayBaseUrl(): string {
  const configured = process.env.RUNWAY_API_BASE_URL?.trim();
  return (configured || "https://api.dev.runwayml.com").replace(/\/+$/, "");
}

export function resolveRunwayModel(value: unknown): RunwayModelSpec {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!raw) return MODEL_BY_ID.get(RUNWAY_DEFAULT_MODEL)!;
  const lower = raw.replace(/^runway[:/]?/, "");
  const spec = MODEL_BY_ID.get(lower);
  if (!spec) {
    throw new Error(`Unknown Runway model "${raw}". Supported models: ${RUNWAY_MODEL_IDS.join(", ")}.`);
  }
  return spec;
}

export function listRunwayModels(): Array<{
  id: string;
  label: string;
  description: string;
  modes: string[];
  default: boolean;
}> {
  return RUNWAY_MODEL_SPECS.map((spec) => {
    const modes: string[] = ["text"];
    if (spec.supportsReferences) modes.push("references");
    if (spec.supportsKeyframes) modes.push("keyframes");
    return {
      id: spec.id,
      label: spec.label,
      description: spec.description,
      modes,
      default: spec.id === RUNWAY_DEFAULT_MODEL,
    };
  });
}

export function parseRunwayImageList(value: unknown): string[] {
  const out: string[] = [];
  const pushEntry = (entry: unknown): void => {
    if (entry === null || entry === undefined) return;
    if (typeof entry === "string") {
      const trimmed = entry.trim();
      if (!trimmed) return;
      if (trimmed.startsWith("[")) {
        try {
          const parsed = JSON.parse(trimmed) as unknown;
          if (Array.isArray(parsed)) {
            for (const item of parsed) pushEntry(item);
            return;
          }
        } catch {
          // Not valid JSON — fall through and split like a plain list.
        }
      }
      for (const part of trimmed.split(/[\n,]+/)) {
        const item = part.trim();
        if (item) out.push(item);
      }
      return;
    }
    if (Array.isArray(entry)) {
      for (const item of entry) pushEntry(item);
      return;
    }
    if (typeof entry === "object") {
      const record = entry as Record<string, unknown>;
      const candidate =
        typeof record.path === "string"
          ? record.path
          : typeof record.uri === "string"
            ? record.uri
            : typeof record.url === "string"
              ? record.url
              : "";
      if (candidate.trim()) pushEntry(candidate);
    }
  };
  pushEntry(value);
  return [...new Set(out)];
}

export function sanitizeVideoFilename(name: string | undefined): string {
  const base = (name || "").trim() || `runway-video-${randomUUID().slice(0, 8)}`;
  const leaf = base.split(/[\\/]/).pop() || base;
  let safe = leaf.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-{2,}/g, "-");
  safe = safe.replace(/^[-.]+/, "");
  if (!safe) safe = `runway-video-${randomUUID().slice(0, 8)}`;
  const ext = extname(safe).toLowerCase();
  if (ext !== ".mp4") safe = `${safe.replace(/\.[A-Za-z0-9]{1,5}$/, "")}.mp4`;
  safe = safe.replace(/-+\.mp4$/i, ".mp4");
  return safe.slice(-140);
}

function pixelAspectAlias(raw: string): string | undefined {
  const match = /^(\d+):(\d+)$/.exec(raw);
  if (!match) return undefined;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!width || !height) return undefined;
  const value = width / height;
  return ASPECT_BY_PIXEL.find((candidate) => Math.abs(candidate.value - value) < 0.02)?.aspect;
}

export function normalizeRunwayRatio(
  spec: RunwayModelSpec,
  value: unknown,
  mode: RunwayApiMode = "text",
): string | undefined {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (spec.id === "pixverse_v7" && mode === "keyframes") {
    return undefined; // First-frame image_to_video follows the image aspect ratio; ratio is not accepted.
  }
  const allow = (id: string): string => {
    if (spec.id === "kling_4_5" && mode === "keyframes" && !id.startsWith("auto_")) {
      throw new Error(
        `kling_4_5 keyframes mode keeps the input frame aspect ratio; ratio must be auto_1080p or auto_480p (got "${id}"). Use auto_1080p or omit ratio.`,
      );
    }
    return id;
  };
  if (!raw || raw === "default") {
    if (spec.id === "pixverse_v7" && mode === "references") return "auto";
    return allow(spec.defaultRatio);
  }
  const find = (id: string): string | undefined =>
    spec.ratios.some((ratio) => ratio.id === id) ? id : undefined;
  const direct = find(raw);
  if (direct) return allow(direct);
  const aspect = pixelAspectAlias(raw) ?? raw;
  const aspectMatch = find(aspect);
  if (aspectMatch) return allow(aspectMatch);
  if (pixelAspectAlias(spec.defaultRatio) === aspect) return allow(spec.defaultRatio);
  const matches = spec.ratios.filter((ratio) => ratio.label.toLowerCase().includes(aspect));
  if (matches.length) {
    const score = (label: string): number => {
      const lower = label.toLowerCase();
      if (lower.includes("480p") || lower.includes("4k")) return 0;
      if (lower.includes("1080p")) return 3;
      if (lower.includes("720p")) return 2;
      return 1;
    };
    matches.sort((a, b) => score(b.label) - score(a.label));
    return allow(matches[0]!.id);
  }
  throw new Error(
    `Ratio "${raw}" is not supported by ${spec.id}${mode === "keyframes" ? " in keyframes mode" : ""}. Use one of: ${spec.ratios.map((r) => r.id).join(", ")}.`,
  );
}

export function normalizeRunwayDuration(
  spec: RunwayModelSpec,
  value: unknown,
): number | "auto" {
  const raw = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!raw) return spec.defaultDuration;
  if (raw.toLowerCase() === "auto") {
    if (!spec.allowAutoDuration) {
      throw new Error(`${spec.id} does not support duration "auto". Use ${spec.minDuration}–${spec.maxDuration} seconds.`);
    }
    return "auto";
  }
  const seconds = Number(raw);
  if (!Number.isFinite(seconds)) {
    throw new Error(`Invalid duration "${raw}". Use seconds between ${spec.minDuration} and ${spec.maxDuration}.`);
  }
  if (seconds < spec.minDuration || seconds > spec.maxDuration) {
    throw new Error(`${spec.id} duration must be between ${spec.minDuration} and ${spec.maxDuration} seconds.`);
  }
  return spec.durationInteger ? Math.round(seconds) : Math.round(seconds * 100) / 100;
}

function normalizeAudio(spec: RunwayModelSpec, value: unknown): boolean | undefined {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!raw || raw === "auto") return spec.supportsAudio ? spec.defaultAudio : undefined;
  if (raw !== "on" && raw !== "off" && raw !== "true" && raw !== "false") {
    throw new Error(`Invalid audio setting "${raw}". Use auto, on, or off.`);
  }
  const wantsAudio = raw === "on" || raw === "true";
  if (!spec.supportsAudio) {
    if (spec.audioAlwaysOn && !wantsAudio) {
      throw new Error(`${spec.id} always generates native audio and cannot be turned off.`);
    }
    return undefined;
  }
  return wantsAudio;
}

function normalizeResolution(spec: RunwayModelSpec, value: unknown): string | undefined {
  if (!spec.resolutions) return undefined;
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!raw) return spec.defaultResolution;
  const match = spec.resolutions.find((res) => res.id === raw);
  if (!match) {
    throw new Error(
      `${spec.id} resolution must be one of: ${spec.resolutions.map((r) => r.id).join(", ")}.`,
    );
  }
  return match.id;
}

export function detectImageMime(bytes: Buffer, filename: string): string {
  const ext = extname(filename).toLowerCase();
  const hinted = MIME_BY_MEDIA_TYPE[ext.slice(1)];
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (hinted) return hinted;
  throw new Error(`Unsupported image type for ${filename}. Use PNG, JPEG, or WebP.`);
}

interface ResolvedImage {
  label: string;
  mime?: string;
  bytes?: Buffer;
  filename: string;
  remoteUrl?: string;
}

export function normalizeMemberImagePath(rawPath: string): string {
  const raw = rawPath.trim().replace(/\\/g, "/");
  if (!raw) throw new Error("Source image path is empty.");
  if (raw.startsWith("/") || /^[A-Za-z]:/.test(raw)) {
    throw new Error(`Use a workspace-relative image path, not an absolute path: ${rawPath}`);
  }
  const parts: string[] = [];
  for (const part of raw.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") throw new Error(`Image path escapes member workspace: ${rawPath}`);
    parts.push(part);
  }
  if (!parts.length) throw new Error(`Invalid image path: ${rawPath}`);
  return parts.join("/");
}

function resolveWorkspaceImage(memberId: string, rawPath: string): ResolvedImage {
  const normalized = normalizeMemberImagePath(rawPath);
  const root = ensureMemberWorkspace(memberId);
  const fullPath = join(root, normalized);
  const rel = relative(root, fullPath);
  if (rel.startsWith("..") || rel.includes(`..${sep}`)) {
    throw new Error(`Image path escapes member workspace: ${rawPath}`);
  }
  if (!existsSync(fullPath)) {
    throw new Error(`Source image not found: ${normalized}`);
  }
  const stats = statSync(fullPath);
  if (!stats.isFile()) throw new Error(`Source image is not a regular file: ${normalized}`);
  if (stats.size > RUNWAY_MAX_IMAGE_BYTES) {
    throw new Error(`Source image ${normalized} is ${(stats.size / (1024 * 1024)).toFixed(1)}MB; Runway accepts images up to 200MB.`);
  }
  const bytes = readFileSync(fullPath);
  const filename = normalized.split("/").pop() || "image.png";
  const mime = detectImageMime(bytes, filename);
  return { label: rawPath, mime, bytes, filename };
}

function resolveInputImage(memberId: string, entry: string): ResolvedImage {
  if (/^https:\/\//i.test(entry)) {
    return { label: entry, remoteUrl: entry, filename: entry.split("/").pop()?.split("?")[0] || "image" };
  }
  if (/^http:\/\//i.test(entry)) {
    throw new Error("Runway only accepts HTTPS image URLs. Save the image to the workspace or use an https:// URL.");
  }
  if (/^data:image\//i.test(entry)) {
    const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(entry);
    if (!match) throw new Error("Invalid data URI image; expected data:image/<type>;base64,...");
    const mime = match[1].toLowerCase();
    if (!["image/png", "image/jpeg", "image/webp"].includes(mime)) {
      throw new Error(`Unsupported data URI image type ${mime}. Use PNG, JPEG, or WebP.`);
    }
    const bytes = Buffer.from(match[2], "base64");
    if (bytes.length > RUNWAY_MAX_IMAGE_BYTES) throw new Error("Data URI image exceeds 200MB.");
    return { label: "inline-image", mime, bytes, filename: "inline-image" };
  }
  return resolveWorkspaceImage(memberId, entry);
}

export function extractRunwayErrorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object") return fallback;
  const record = payload as Record<string, unknown>;
  if (typeof record.error === "string" && record.error.trim()) return record.error.trim();
  if (typeof record.message === "string" && record.message.trim()) return record.message.trim();
  if (typeof record.failure === "string" && record.failure.trim()) {
    const code = typeof record.failureCode === "string" ? ` (${record.failureCode})` : "";
    return `${record.failure.trim()}${code}`;
  }
  return fallback;
}

async function uploadEphemeralImage(
  baseUrl: string,
  apiKey: string,
  image: { filename: string; mime: string; bytes: Buffer },
): Promise<string> {
  const ext = image.mime === "image/png" ? ".png" : image.mime === "image/webp" ? ".webp" : ".jpg";
  const filename = image.filename.toLowerCase().endsWith(ext)
    ? image.filename
    : `${image.filename.replace(/\.[^.]+$/, "")}${ext}`;
  const createRes = await fetch(`${baseUrl}/v1/uploads`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "X-Runway-Version": RUNWAY_API_VERSION,
    },
    body: JSON.stringify({ filename, type: "ephemeral" }),
    signal: AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MS),
  });
  const createPayload = (await createRes.json().catch(() => undefined)) as unknown;
  if (!createRes.ok) {
    throw new Error(
      `Runway upload session failed (HTTP ${createRes.status}): ${extractRunwayErrorMessage(createPayload, "unknown error")}`,
    );
  }
  const record =
    createPayload && typeof createPayload === "object" ? (createPayload as Record<string, unknown>) : {};
  const uploadUrl = typeof record.uploadUrl === "string" ? record.uploadUrl : "";
  const runwayUri = typeof record.runwayUri === "string" ? record.runwayUri : "";
  if (!uploadUrl || !runwayUri) {
    throw new Error("Runway upload session response was missing uploadUrl or runwayUri.");
  }
  const form = new FormData();
  const fields = record.fields && typeof record.fields === "object"
    ? (record.fields as Record<string, unknown>)
    : {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === null || value === undefined) continue;
    form.append(key, typeof value === "string" ? value : JSON.stringify(value));
  }
  form.append("file", new Blob([new Uint8Array(image.bytes)], { type: image.mime }), filename);
  const uploadRes = await fetch(uploadUrl, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MS),
  });
  if (!uploadRes.ok) {
    const text = await uploadRes.text().catch(() => "");
    throw new Error(`Uploading ${filename} to Runway failed (HTTP ${uploadRes.status})${text ? `: ${text.slice(0, 200)}` : ""}.`);
  }
  return runwayUri;
}

export interface GenerateRunwayVideoInput {
  memberId: string;
  prompt: string;
  images?: unknown;
  model?: string;
  mode?: string;
  duration?: string | number;
  ratio?: string;
  resolution?: string;
  audio?: string;
  filename?: string;
  seed?: string | number;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
  onProgress?: (message: string, detail?: Record<string, unknown>) => void;
}

export interface GenerateRunwayVideoResult {
  task_id: string;
  model: string;
  mode: RunwayApiMode;
  duration: number | "auto";
  ratio?: string;
  resolution?: string;
  audio?: boolean;
  prompt: string;
  image_count: number;
  filename: string;
  path: string;
  bytes: number;
  task_output_path: string;
  task_output_url: string;
  preview_url: string;
  embed_url: string;
  markdown: string;
  text: string;
  credits_used?: number;
  elapsed_ms: number;
}

function normalizeMode(value: unknown): RunwayMode {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!raw || raw === "auto") return "auto";
  if (raw === "references" || raw === "reference" || raw === "refs") return "references";
  if (raw === "keyframes" || raw === "keyframe" || raw === "frames" || raw === "first-last" || raw === "animate" || raw === "animate_images") {
    return "keyframes";
  }
  throw new Error(`Unknown mode "${raw}". Use auto, references, or keyframes.`);
}

function resolveMode(
  spec: RunwayModelSpec,
  requested: RunwayMode,
  imageCount: number,
): RunwayApiMode {
  if (imageCount === 0) {
    if (requested === "references" || requested === "keyframes") {
      throw new Error(`Mode "${requested}" needs at least one source image (image_count is 0).`);
    }
    return "text";
  }
  let mode: "references" | "keyframes";
  if (requested === "auto") {
    if (imageCount >= 2) {
      if (spec.supportsReferences) mode = "references";
      else if (spec.supportsKeyframes && imageCount <= 2) mode = "keyframes";
      else {
        throw new Error(
          `${spec.id} accepts at most 2 images (keyframes only). Pick a model that supports references (seedance2_5, seedance2_6, muse_video_2, pixverse_v7) or reduce images to 2.`,
        );
      }
    } else {
      mode = spec.supportsKeyframes ? "keyframes" : "references";
    }
  } else {
    mode = requested;
  }

  if (mode === "references") {
    if (!spec.supportsReferences) {
      throw new Error(`${spec.id} does not support reference images. Use mode "keyframes" with 1–2 images, or switch to seedance2_5, seedance2_6, muse_video_2, or pixverse_v7.`);
    }
    if (imageCount > spec.maxReferences) {
      throw new Error(`${spec.id} accepts at most ${spec.maxReferences} reference images; got ${imageCount}.`);
    }
    return "references";
  }
  if (!spec.supportsKeyframes) {
    throw new Error(`${spec.id} does not support keyframes. Use mode "references" with reference images, or switch to seedance2_5, seedance2_6, kling_4_5, or pixverse_v7.`);
  }
  const maxFrames = spec.id === "pixverse_v7" ? 1 : 2;
  if (imageCount > maxFrames) {
    throw new Error(
      `${spec.id} keyframes mode accepts at most ${maxFrames} image${maxFrames === 1 ? "" : "s"} (${maxFrames === 1 ? "first frame only" : "first frame, optional last frame"}); got ${imageCount}. Use mode "references" with seedance2_5, seedance2_6, muse_video_2, or pixverse_v7 to mix more images into one video.`,
    );
  }
  return "keyframes";
}

export async function generateRunwayVideo(
  input: GenerateRunwayVideoInput,
): Promise<GenerateRunwayVideoResult> {
  const started = Date.now();
  const spec = resolveRunwayModel(input.model);
  const prompt = (input.prompt ?? "").trim();
  const entries = parseRunwayImageList(input.images);
  const mode = resolveMode(spec, normalizeMode(input.mode), entries.length);

  if (!prompt && mode !== "keyframes") {
    throw new Error("A prompt is required (describe the motion, camera, and audio you want).");
  }
  if (prompt && spec.promptCharsUnit === "chars" && prompt.length > spec.maxPromptChars) {
    throw new Error(`${spec.id} prompts must be ${spec.maxPromptChars.toLocaleString()} characters or fewer (got ${prompt.length}).`);
  }
  if (prompt && spec.promptCharsUnit === "bytes" && Buffer.byteLength(prompt, "utf8") > spec.maxPromptChars) {
    throw new Error(`${spec.id} prompts must be ${spec.maxPromptChars.toLocaleString()} UTF-8 bytes or fewer (got ${Buffer.byteLength(prompt, "utf8")}).`);
  }

  const duration = normalizeRunwayDuration(spec, input.duration);
  const ratio = normalizeRunwayRatio(spec, input.ratio, mode);
  const audio = normalizeAudio(spec, input.audio);
  const resolution = normalizeResolution(spec, input.resolution);

  if (!input.memberId || !input.memberId.trim()) {
    throw new Error(
      "Runway video generation needs a member context. Assign the workflow to a member before running it.",
    );
  }
  input.memberId = input.memberId.trim();
  if (!isAppEnabled("runway")) {
    throw new Error(
      "The Runway app is not enabled for this team. Enable it under Team Settings → Apps → Runway.",
    );
  }
  const apiKey = (resolveSecret("RUNWAYML_API_SECRET") || "").trim();
  if (!apiKey) {
    throw new Error(
      "RUNWAYML_API_SECRET is not configured. Add the Runway API key in Team Settings → Apps → Runway.",
    );
  }

  const baseUrl = resolveRunwayBaseUrl();
  const resolved = entries.map((entry) => resolveInputImage(input.memberId, entry));
  const imageUris: string[] = [];
  for (let index = 0; index < resolved.length; index += 1) {
    const image = resolved[index]!;
    if (image.remoteUrl) {
      imageUris.push(image.remoteUrl);
      continue;
    }
    const bytes = image.bytes!;
    const mime = image.mime!;
    if (bytes.length <= RUNWAY_DATA_URI_MAX_BYTES) {
      imageUris.push(`data:${mime};base64,${bytes.toString("base64")}`);
    } else {
      input.onProgress?.(`Uploading image ${index + 1}/${resolved.length} to Runway…`);
      imageUris.push(await uploadEphemeralImage(baseUrl, apiKey, { filename: image.filename, mime, bytes }));
    }
  }

  const endpoint = mode === "keyframes" ? "/v1/image_to_video" : "/v1/text_to_video";
  const body: Record<string, unknown> = { model: spec.id };
  if (prompt) body.promptText = prompt;

  if (mode === "keyframes") {
    body.promptImage = imageUris.map((uri, index) => ({
      uri,
      position: index === 0 ? "first" : "last",
    }));
  } else if (mode === "references") {
    body.references = imageUris.map((uri, index) => {
      if (spec.id === "muse_video_2") return { uri, tag: `Image${index + 1}` };
      return { uri };
    });
  }

  body.duration = duration;
  if (ratio) body.ratio = ratio;
  if (audio !== undefined) body.audio = audio;
  if (resolution) body.resolution = resolution;
  if (input.seed !== undefined && input.seed !== "") {
    const seed = Number(input.seed);
    if (Number.isFinite(seed)) body.seed = Math.round(seed);
  }
  if (spec.id === "seedance2_5" || spec.id === "seedance2_6") {
    body.outputFormat = "mp4";
  }

  input.onProgress?.(`Submitting ${spec.id} ${mode} request to Runway…`);
  const submitRes = await fetch(`${baseUrl}${endpoint}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "X-Runway-Version": RUNWAY_API_VERSION,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MS),
  });
  const submitPayload = (await submitRes.json().catch(() => undefined)) as unknown;
  if (!submitRes.ok) {
    const detail = extractRunwayErrorMessage(submitPayload, `HTTP ${submitRes.status}`).split(apiKey).join("[REDACTED]");
    const authHint = submitRes.status === 401 || submitRes.status === 403
      ? " Check the saved Runway API key."
      : submitRes.status === 400 && /model/i.test(detail)
        ? " The API key's tier may not include this model."
        : "";
    throw new Error(`Runway rejected the request (HTTP ${submitRes.status}): ${detail}.${authHint}`);
  }
  if (!submitPayload || typeof submitPayload !== "object") {
    throw new Error("Runway returned an unexpected response when creating the task.");
  }
  const submitRecord = submitPayload as Record<string, unknown>;
  const taskId = typeof submitRecord.id === "string" ? submitRecord.id.trim() : "";
  if (!taskId) throw new Error("Runway did not return a task id.");

  const envPollInterval = Number(process.env.RUNWAY_POLL_INTERVAL_MS);
  const defaultPollInterval = Number.isFinite(envPollInterval) && envPollInterval > 0
    ? envPollInterval
    : DEFAULT_POLL_INTERVAL_MS;
  const pollIntervalMs = Math.max(1, input.pollIntervalMs ?? defaultPollInterval);
  const pollTimeoutMs = Math.max(pollIntervalMs, input.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS);
  const deadline = started + pollTimeoutMs;
  let status = "PENDING";
  let taskRecord: Record<string, unknown> | undefined;
  let lastLoggedStatus = "";
  let lastLoggedBucket = -1;

  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    const pollRes = await fetch(`${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "X-Runway-Version": RUNWAY_API_VERSION,
      },
      signal: AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MS),
    });
    const pollPayload = (await pollRes.json().catch(() => undefined)) as unknown;
    if (!pollRes.ok) {
      const detail = extractRunwayErrorMessage(pollPayload, `HTTP ${pollRes.status}`).split(apiKey).join("[REDACTED]");
      throw new Error(`Runway task status check failed (HTTP ${pollRes.status}): ${detail}`);
    }
    if (!pollPayload || typeof pollPayload !== "object") {
      throw new Error("Runway returned an unexpected task status response.");
    }
    taskRecord = pollPayload as Record<string, unknown>;
    status = typeof taskRecord.status === "string" ? taskRecord.status : "UNKNOWN";
    const progress = typeof taskRecord.progress === "number" ? taskRecord.progress : 0;
    const bucket = Math.floor(Math.max(0, Math.min(1, progress)) * 10);
    if (status !== lastLoggedStatus || bucket !== lastLoggedBucket) {
      lastLoggedStatus = status;
      lastLoggedBucket = bucket;
      const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);
      input.onProgress?.(
        progress > 0 ? `Runway task ${taskId}: ${status} (${pct}%)` : `Runway task ${taskId}: ${status}`,
        { taskId, status, progress },
      );
    }
    if (status === "SUCCEEDED" || status === "FAILED" || status === "CANCELLED") break;
  }

  if (!taskRecord) throw new Error("Runway task did not start before the timeout.");
  if (status !== "SUCCEEDED") {
    if (status === "FAILED" || status === "CANCELLED") {
      const failure =
        typeof taskRecord.failure === "string" && taskRecord.failure.trim()
          ? taskRecord.failure.trim()
          : status === "CANCELLED"
            ? "Task was cancelled."
            : "Task failed.";
      const code = typeof taskRecord.failureCode === "string" && taskRecord.failureCode.trim()
        ? ` (${taskRecord.failureCode.trim()})`
        : "";
      throw new Error(`Runway video generation ${status.toLowerCase()} (task ${taskId}): ${failure}${code}`);
    }
    throw new Error(
      `Runway video generation timed out after ${Math.round(pollTimeoutMs / 1000)}s (task ${taskId}, last status ${status}). The task may still finish in Runway; check the Runway dashboard.`,
    );
  }

  const output = Array.isArray(taskRecord.output) ? taskRecord.output : [];
  const outputUrl = output.find((entry): entry is string => typeof entry === "string" && /^https?:\/\//i.test(entry));
  if (!outputUrl) throw new Error(`Runway task ${taskId} succeeded but returned no video URL.`);

  input.onProgress?.("Downloading finished video from Runway…");
  const videoRes = await fetch(outputUrl, { signal: AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MS * 2) });
  if (!videoRes.ok) {
    throw new Error(`Could not download the finished video from Runway (HTTP ${videoRes.status}).`);
  }
  const videoBytes = Buffer.from(await videoRes.arrayBuffer());
  if (videoBytes.length === 0) throw new Error("Runway returned an empty video file.");
  if (videoBytes.length > MAX_VIDEO_DOWNLOAD_BYTES) {
    throw new Error("Runway returned a video larger than 1GB; refusing to save it to the workspace.");
  }

  const workspace = ensureMemberWorkspace(input.memberId);
  const videosDir = join(workspace, "videos");
  mkdirSync(videosDir, { recursive: true });
  let filename = sanitizeVideoFilename(input.filename);
  if (existsSync(join(videosDir, filename)) && !input.filename?.trim()) {
    filename = `${filename.replace(/\.mp4$/i, "")}-${randomUUID().slice(0, 6)}.mp4`;
  }
  writeFileSync(join(videosDir, filename), videoBytes);
  const relPath = `videos/${filename}`;
  const taskOutputPath = `videos/.runway/tasks/${taskId}.json`;

  const previewUrl = `/api/team/${encodeURIComponent(currentTeamId())}/members/${encodeURIComponent(input.memberId)}/workspace/file?path=${encodeURIComponent(relPath)}&raw=1`;

  const markdown = `![Runway video: ${filename}](${previewUrl})`;
  let creditsUsed: number | undefined;
  if (taskRecord.cost && typeof taskRecord.cost === "object") {
    const credits = (taskRecord.cost as Record<string, unknown>).credits;
    if (typeof credits === "number") creditsUsed = credits;
  } else if (typeof taskRecord.cost === "number") {
    creditsUsed = taskRecord.cost;
  }

  const taskOutput = {
    task_id: taskId,
    model: spec.id,
    mode,
    duration,
    ratio,
    resolution,
    audio,
    prompt,
    source_images: entries,
    path: relPath,
    bytes: videoBytes.length,
    task_output_url: outputUrl,
    credits_used: creditsUsed ?? null,
    completed_at: new Date().toISOString(),
  };
  try {
    const outDir = join(ensureMemberWorkspace(input.memberId), "videos", ".runway", "tasks");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, `${taskId}.json`), `${JSON.stringify(taskOutput, null, 2)}\n`, "utf8");
  } catch {
    // Task metadata is best-effort; the video itself is already saved.
  }

  input.onProgress?.(`Saved ${relPath} (${(videoBytes.length / (1024 * 1024)).toFixed(1)}MB)`);
  const text = `Generated a ${duration === "auto" ? "auto-length" : `${duration}s`} video with Runway ${spec.id} (${mode} mode${entries.length ? `, ${entries.length} image${entries.length === 1 ? "" : "s"}` : ""}) and saved it to ${relPath} (${(videoBytes.length / (1024 * 1024)).toFixed(1)}MB).\n\n${markdown}`;
  return {
    task_id: taskId,
    model: spec.id,
    mode,
    duration,
    ratio,
    resolution,
    audio,
    prompt,
    image_count: entries.length,
    filename,
    path: relPath,
    bytes: videoBytes.length,
    task_output_path: taskOutputPath,
    task_output_url: outputUrl,
    preview_url: previewUrl,
    embed_url: previewUrl,
    markdown,
    text,
    credits_used: creditsUsed,
    elapsed_ms: Date.now() - started,
  };
}

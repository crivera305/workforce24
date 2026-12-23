import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import {
  currentTeamId,
  ensureMemberWorkspace,
  memberWorkspaceDir,
} from "../../../../bot/lib/paths.js";
import { errorMessage, readJsonSafe } from "../../../../bot/lib/safe-json.js";
import {
  getProviderBaseUrl,
  isAppEnabled,
  resolveSecret,
} from "../../../../bot/lib/team-settings.js";

export const OPENAI_APP_ID = "openai";
export const OPENAI_DEFAULT_BASE_URL = "https://api.openai.com/v1";
export const OPENAI_DEFAULT_IMAGE_MODEL = "gpt-image-2.6-flare";

export const OPENAI_IMAGE_MODELS = [
  "gpt-image-2.6-flare",
  "gpt-image-2.6-sunburst",
  "gpt-image-2.5-flare",
  "gpt-image-2.5-sunburst",
  "gpt-image-2",
] as const;

export const OPENAI_IMAGE_QUALITIES = ["auto", "low", "medium", "high", "xhigh", "max"] as const;
export const OPENAI_IMAGE_OUTPUT_FORMATS = ["png", "webp", "jpeg"] as const;
export const OPENAI_IMAGE_BACKGROUNDS = ["auto", "opaque", "transparent"] as const;

export const MAX_IMAGE_PROMPT_CHARS = 32_000;
export const MIN_IMAGE_COUNT = 1;
export const MAX_IMAGE_COUNT = 10;
export const MAX_REFERENCE_IMAGES = 8;
export const MAX_REFERENCE_IMAGE_BYTES = 25 * 1024 * 1024;
const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;
const DEFAULT_IMAGE_SIZE = "1024x1024";

const OUTPUT_EXTENSIONS: Record<string, string> = {
  png: "png",
  webp: "webp",
  jpeg: "jpg",
};

export type OpenAIGeneratedImage = {
  path: string;
  bytes: number;
  embed_url: string;
  markdown: string;
  revised_prompt?: string;
};

export type OpenAIImageGenerationResult = {
  operation: "generate" | "edit";
  model: string;
  output_format: string;
  size: string;
  quality: string;
  background: string;
  count: number;
  images: OpenAIGeneratedImage[];
  reference_images: string[];
  path: string;
  bytes: number;
  total_bytes: number;
  embed_url: string;
  markdown: string;
  usage: Record<string, unknown> | null;
  text: string;
};

export type GenerateOpenAIImagesArgs = {
  prompt: string;
  model?: string;
  size?: string;
  quality?: string;
  outputFormat?: string;
  background?: string;
  count?: number | string;
  filename?: string;
  /** Workspace-relative paths of source images to edit/improve/use as context. */
  referenceImages?: string[];
  memberId?: string;
  /** Explicit API base URL override (used by tests); defaults to the team's OpenAI base URL. */
  baseUrl?: string;
  timeoutMs?: number;
};

type LoadedOpenAIReferenceImage = {
  path: string;
  filename: string;
  mime: string;
  bytes: Buffer;
};

const REFERENCE_IMAGE_MIMES: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
};

function detectReferenceImageMime(buffer: Buffer): string | null {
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
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") {
    return "image/webp";
  }
  return null;
}

function normalizeReferenceImagePaths(
  raw?: string[],
  options?: { max?: number; label?: string },
): string[] {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  const cleaned = list
    .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
    .filter(Boolean);
  const max = options?.max ?? MAX_REFERENCE_IMAGES;
  if (cleaned.length > max) {
    throw new Error(
      options?.label ||
        `At most ${max} reference images can be passed per OpenAI image request.`,
    );
  }
  return cleaned;
}

function loadOpenAIReferenceImages(
  memberId: string,
  rawPaths: string[],
  context = "image edits",
): LoadedOpenAIReferenceImage[] {
  if (!rawPaths.length) return [];
  const workspace = resolve(ensureMemberWorkspace(memberId));
  const prefix = workspace.endsWith(sep) ? workspace : workspace + sep;
  const seen = new Set<string>();
  const images: LoadedOpenAIReferenceImage[] = [];
  for (const rawPath of rawPaths) {
    const normalized = rawPath
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\.\//, "")
      .replace(/^workspace\//, "");
    if (!normalized || normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)) {
      throw new Error(`Reference image path must be workspace-relative: "${rawPath}".`);
    }
    const segments = normalized.split("/");
    if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
      throw new Error(`Invalid reference image path: "${rawPath}".`);
    }
    const rel = segments.join("/");
    if (seen.has(rel)) continue;
    const full = resolve(workspace, rel);
    if (full === workspace || !full.startsWith(prefix)) {
      throw new Error(`Reference image is outside the member workspace: "${rawPath}".`);
    }
    if (!existsSync(full) || !statSync(full).isFile()) {
      throw new Error(`Reference image not found in the member workspace: "${rel}".`);
    }
    const size = statSync(full).size;
    if (size <= 0) throw new Error(`Reference image is empty: "${rel}".`);
    if (size > MAX_REFERENCE_IMAGE_BYTES) {
      throw new Error(
        `Reference image "${rel}" is too large (${size} bytes). Max ${MAX_REFERENCE_IMAGE_BYTES / (1024 * 1024)}MB per image.`,
      );
    }
    const bytes = readFileSync(full);
    const mime = detectReferenceImageMime(bytes);
    if (!mime || !REFERENCE_IMAGE_MIMES[mime]) {
      throw new Error(
        `Reference image "${rel}" must be a PNG, JPEG, or WebP image for OpenAI ${context}.`,
      );
    }
    const stem = basename(rel, extname(rel)) || "image";
    images.push({
      path: rel,
      filename: `${stem}${REFERENCE_IMAGE_MIMES[mime]}`,
      mime,
      bytes,
    });
    seen.add(rel);
  }
  return images;
}

type OpenAIImageResponse = {
  created?: number;
  data?: Array<{ b64_json?: string; url?: string; revised_prompt?: string }>;
  usage?: Record<string, unknown> | null;
  model?: string;
};

export function assertOpenAIAppEnabled(): void {
  if (!isAppEnabled(OPENAI_APP_ID)) {
    throw new Error(
      "The OpenAI app is not enabled for this team. Enable it under Team Settings → Apps → OpenAI.",
    );
  }
}

export function resolveOpenAIBaseUrl(baseUrlOverride?: string | null): string {
  const explicit = typeof baseUrlOverride === "string" ? baseUrlOverride.trim() : "";
  const candidate =
    explicit || getProviderBaseUrl("openai") || OPENAI_DEFAULT_BASE_URL;
  const normalized = candidate.trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error(`Invalid OpenAI base URL "${candidate}".`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("OpenAI base URL must start with http:// or https://.");
  }
  return normalized;
}

export function redactApiKey(text: string, apiKey: string): string {
  if (!text || !apiKey) return text;
  return text.split(apiKey).join("[REDACTED]");
}

/** Turn an OpenAI error payload into a short readable message. */
export function extractOpenAIErrorMessage(data: unknown, status: number): string {
  if (data && typeof data === "object") {
    const record = data as Record<string, unknown>;
    const err = record.error;
    if (typeof err === "string" && err.trim()) return err.trim();
    if (err && typeof err === "object") {
      const message = (err as { message?: unknown }).message;
      if (typeof message === "string" && message.trim()) return message.trim();
    }
    if (typeof record.message === "string" && record.message.trim()) {
      return record.message.trim();
    }
    if (typeof record.detail === "string" && record.detail.trim()) {
      return record.detail.trim();
    }
  }
  return `HTTP ${status}`;
}

function requireOpenAIApiKey(): string {
  const apiKey = resolveSecret("OPENAI_API_KEY");
  if (!apiKey) {
    throw new Error(
      "OPENAI_API_KEY is not configured. Add the OpenAI API key in Team Settings → Apps → OpenAI or Team Settings → Providers → OpenAI.",
    );
  }
  return apiKey;
}

function validateImagePrompt(raw: string): string {
  const prompt = typeof raw === "string" ? raw.trim() : "";
  if (!prompt) throw new Error("OpenAI image prompt is required.");
  if (prompt.length > MAX_IMAGE_PROMPT_CHARS) {
    throw new Error(
      `OpenAI image prompt must be ${MAX_IMAGE_PROMPT_CHARS.toLocaleString("en-US")} characters or fewer.`,
    );
  }
  return prompt;
}

function normalizeImageModel(raw?: string): string {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return OPENAI_DEFAULT_IMAGE_MODEL;
  const normalized = value.toLowerCase();
  if (!(OPENAI_IMAGE_MODELS as readonly string[]).includes(normalized)) {
    throw new Error(
      `Unsupported OpenAI image model "${value}". Use ${OPENAI_IMAGE_MODELS.join(" or ")}.`,
    );
  }
  return normalized;
}

function normalizeImageSize(raw?: string): string {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!value) return DEFAULT_IMAGE_SIZE;
  if (value === "auto") return value;
  const match = value.match(/^(\d{2,5})x(\d{2,5})$/);
  if (!match) {
    throw new Error(
      `Invalid OpenAI image size "${raw}". Use auto, ${DEFAULT_IMAGE_SIZE}, 1536x1024, 1024x1536, or WIDTHxHEIGHT.`,
    );
  }
  const width = Number(match[1]);
  const height = Number(match[2]);
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  const pixels = width * height;
  if (
    width % 16 !== 0 ||
    height % 16 !== 0 ||
    long > 3840 ||
    pixels < 655_360 ||
    pixels > 8_294_400 ||
    long / short > 3
  ) {
    throw new Error(
      `Invalid OpenAI image size "${raw}". Custom sizes need edges divisible by 16, a max edge of 3840, an aspect ratio up to 3:1, and 655,360–8,294,400 pixels.`,
    );
  }
  return `${width}x${height}`;
}

function normalizeChoice<T extends readonly string[]>(
  raw: string | undefined,
  fallback: T[number],
  allowed: T,
  label: string,
): T[number] {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!value) return fallback;
  if ((allowed as readonly string[]).includes(value)) return value as T[number];
  throw new Error(`Invalid OpenAI image ${label} "${raw}". Use one of: ${allowed.join(", ")}.`);
}

function normalizeImageCount(raw?: number | string): number {
  if (raw === undefined || raw === null) return 1;
  if (typeof raw === "string" && !raw.trim()) return 1;
  const count = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isInteger(count) || count < MIN_IMAGE_COUNT || count > MAX_IMAGE_COUNT) {
    throw new Error(
      `Image count must be an integer between ${MIN_IMAGE_COUNT} and ${MAX_IMAGE_COUNT}.`,
    );
  }
  return count;
}

/** Build a safe, format-matched workspace filename under `images/`. */
export function sanitizeImageFilename(
  filename: string | null | undefined,
  outputFormat: string,
  index = 0,
  total = 1,
  stamp = Date.now(),
): string {
  const ext = OUTPUT_EXTENSIONS[outputFormat] || "png";
  const supplied = typeof filename === "string" ? filename.trim() : "";
  const suffix = total > 1 ? `-${index + 1}` : "";
  if (!supplied) return `image-${stamp}${suffix}.${ext}`;

  const base = basename(supplied.replace(/\\/g, "/"));
  const cleaned = base
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^\.+/, "")
    .replace(/[. ]+$/g, "");
  const existingExt = extname(cleaned);
  let stem =
    existingExt && /^\.(?:png|jpe?g|webp|gif|svg)$/i.test(existingExt)
      ? cleaned.slice(0, -existingExt.length)
      : cleaned;
  stem = stem.replace(/^[._ ]+/, "").replace(/[._ -]+$/g, "").slice(0, 120);
  if (!stem) stem = `image-${stamp}`;
  return `${stem}${suffix}.${ext}`;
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

function markdownAltText(raw: string, fallback = "Generated image"): string {
  const cleaned = raw
    .replace(/[\[\]\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return cleaned || fallback;
}

/**
 * Generate one or more images through the OpenAI Images API and save them into
 * the member workspace under `images/`.
 */
export async function generateOpenAIImages(
  args: GenerateOpenAIImagesArgs,
): Promise<OpenAIImageGenerationResult> {
  assertOpenAIAppEnabled();

  const prompt = validateImagePrompt(args.prompt);
  const model = normalizeImageModel(args.model);
  const size = normalizeImageSize(args.size);
  const quality = normalizeChoice(
    args.quality,
    "auto",
    OPENAI_IMAGE_QUALITIES,
    "quality",
  );
  const outputFormat = normalizeChoice(
    args.outputFormat,
    "png",
    OPENAI_IMAGE_OUTPUT_FORMATS,
    "output format",
  );
  const background = normalizeChoice(
    args.background,
    "auto",
    OPENAI_IMAGE_BACKGROUNDS,
    "background",
  );
  if (background === "transparent" && outputFormat !== "png" && outputFormat !== "webp") {
    throw new Error(
      `Transparent backgrounds require PNG or WebP output (got ${outputFormat.toUpperCase()}).`,
    );
  }
  const count = normalizeImageCount(args.count);

  const memberId = typeof args.memberId === "string" ? args.memberId.trim() : "";
  if (!memberId) {
    throw new Error(
      "OpenAI image generation needs a member context. Assign the workflow to a member before running it.",
    );
  }

  const apiKey = requireOpenAIApiKey();
  const baseUrl = resolveOpenAIBaseUrl(args.baseUrl);
  const workspace = ensureMemberWorkspace(memberId);
  const referencePaths = normalizeReferenceImagePaths(args.referenceImages);
  const referenceImages = loadOpenAIReferenceImages(memberId, referencePaths);
  const isEdit = referenceImages.length > 0;
  const operation = isEdit ? "edit" : "generate";
  const operationLabel = isEdit ? "OpenAI image edit" : "OpenAI image generation";

  const timeoutMs =
    typeof args.timeoutMs === "number" && Number.isFinite(args.timeoutMs) && args.timeoutMs > 0
      ? args.timeoutMs
      : DEFAULT_REQUEST_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    if (isEdit) {
      const form = new FormData();
      form.append("model", model);
      form.append("prompt", prompt);
      form.append("n", String(count));
      form.append("size", size);
      form.append("quality", quality);
      form.append("output_format", outputFormat);
      form.append("background", background);
      for (const image of referenceImages) {
        form.append(
          referenceImages.length > 1 ? "image[]" : "image",
          new Blob([new Uint8Array(image.bytes)], { type: image.mime }),
          image.filename,
        );
      }
      res = await fetch(`${baseUrl}/images/edits`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          accept: "application/json",
        },
        body: form,
        signal: controller.signal,
      });
    } else {
      res = await fetch(`${baseUrl}/images/generations`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          model,
          prompt,
          n: count,
          size,
          quality,
          output_format: outputFormat,
          background,
        }),
        signal: controller.signal,
      });
    }
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error(
        `${operationLabel} timed out after ${Math.round(timeoutMs / 1000)}s.`,
      );
    }
    throw new Error(
      `${operationLabel} request failed: ${redactApiKey(errorMessage(err), apiKey)}`,
    );
  } finally {
    clearTimeout(timer);
  }

  const data = await readJsonSafe<OpenAIImageResponse>(res, operationLabel);
  if (!res.ok) {
    const detail = redactApiKey(extractOpenAIErrorMessage(data, res.status), apiKey);
    throw new Error(`${operationLabel} failed (${res.status}): ${detail}`);
  }

  const items = Array.isArray(data.data) ? data.data : [];
  if (!items.length) throw new Error("OpenAI did not return any image data.");

  const decoded = items.map((item, index) => {
    const b64 = item && typeof item.b64_json === "string" ? item.b64_json.trim() : "";
    if (!b64) {
      throw new Error(
        `OpenAI response item ${index + 1} did not include base64 image data.`,
      );
    }
    const buffer = Buffer.from(b64, "base64");
    if (!buffer.length) {
      throw new Error(`OpenAI returned an empty image for item ${index + 1}.`);
    }
    return {
      buffer,
      revisedPrompt:
        typeof item.revised_prompt === "string" && item.revised_prompt.trim()
          ? item.revised_prompt.trim()
          : undefined,
    };
  });

  const imagesDir = join(workspace, "images");
  mkdirSync(imagesDir, { recursive: true });
  const stamp = Date.now();
  const total = decoded.length;
  const files: OpenAIGeneratedImage[] = decoded.map((image, index) => {
    const filename = sanitizeImageFilename(
      args.filename,
      outputFormat,
      index,
      total,
      stamp,
    );
    const uniqueName = uniqueFilename(imagesDir, filename);
    const filePath = join(imagesDir, uniqueName);
    // Defense in depth: never write outside the member workspace.
    const relativePath = relative(memberWorkspaceDir(memberId), filePath);
    if (relativePath.startsWith("..") || relativePath.includes(`..${sep}`)) {
      throw new Error("Refusing to write an image outside the member workspace.");
    }
    writeFileSync(filePath, image.buffer);
    const displayPath = relativePath.split(sep).join("/");
    const embedUrl = `/api/team/${encodeURIComponent(currentTeamId())}/members/${encodeURIComponent(memberId)}/workspace/file?path=${encodeURIComponent(displayPath)}&raw=1`;
    const altSource = args.filename
      ? uniqueName.replace(/\.[^.]+$/, "")
      : total > 1
        ? `Generated image ${index + 1}`
        : "Generated image";
    return {
      path: displayPath,
      bytes: image.buffer.length,
      embed_url: embedUrl,
      markdown: `![${markdownAltText(altSource)}](${embedUrl})`,
      ...(image.revisedPrompt ? { revised_prompt: image.revisedPrompt } : {}),
    };
  });

  const responseModel =
    typeof data.model === "string" && data.model.trim() ? data.model.trim() : model;
  const first = files[0]!;
  const totalBytes = files.reduce((sum, file) => sum + file.bytes, 0);
  const countLabel = `${files.length} image${files.length === 1 ? "" : "s"}`;
  const paths = files.map((file) => file.path).join(", ");
  const actionWord = isEdit ? "Edited" : "Generated";
  const sourceNote = isEdit
    ? ` from ${referenceImages.map((image) => image.path).join(", ")}`
    : "";
  const text = `${actionWord} ${countLabel} with ${responseModel}${sourceNote} (${size}, ${quality} quality, ${outputFormat}) saved to ${paths} (${totalBytes} bytes).\n\n${files
    .map((file) => file.markdown)
    .join("\n\n")}`;

  return {
    operation,
    model: responseModel,
    output_format: outputFormat,
    size,
    quality,
    background,
    count: files.length,
    images: files,
    reference_images: referenceImages.map((image) => image.path),
    path: first.path,
    bytes: first.bytes,
    total_bytes: totalBytes,
    embed_url: first.embed_url,
    markdown: first.markdown,
    usage: data.usage && typeof data.usage === "object" ? data.usage : null,
    text,
  };
}

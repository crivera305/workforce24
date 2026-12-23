import { appendMemberLog } from "../../../../bot/lib/member-logs.js";
import { isAppEnabled } from "../../../../bot/lib/team-settings.js";
import {
  getAppPerms,
  hasScope,
  type MemberAppTool,
  type MemberToolBuildContext,
} from "../../../../bot/lib/app-plugin.js";
import { generateOpenAIImages } from "./openai.js";

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function optionalCount(value: unknown): number | string | undefined {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim()) return value.trim();
  return undefined;
}

function optionalPathList(value: unknown): string[] {
  const entries =
    typeof value === "string"
      ? value.split(/[\n,]+/)
      : Array.isArray(value)
        ? value.flatMap((item) => (typeof item === "string" ? item.split(/[\n,]+/) : []))
        : [];
  return entries.map((entry) => entry.trim()).filter(Boolean);
}

export function buildOpenAIMemberTools(ctx: MemberToolBuildContext): MemberAppTool[] {
  const perms = getAppPerms(ctx.apps, "openai");
  if (!perms || !isAppEnabled("openai")) return [];
  if (!ctx.secrets.OPENAI_API_KEY) return [];

  const tools: MemberAppTool[] = [];
  const canUseImages = hasScope(perms, "openai.image");

  if (canUseImages) {
    tools.push({
      name: "openai_generate_image",
      description:
        "Generate or edit image(s) with OpenAI and save them under images/ in this member's workspace. To improve, restyle, or use an uploaded/reference image as context, pass its workspace-relative path in reference_images (for example from a chat attachment). Returns a `markdown` field with ready-to-render image embed(s); include that markdown verbatim in your reply so the image displays inline.",
      parameters: {
        type: "object",
        properties: {
          prompt: {
            type: "string",
            description:
              "Detailed image prompt (subject, composition, lighting, style, any text to render). For edits, describe the requested changes while preserving what should stay the same.",
          },
          reference_images: {
            type: "array",
            items: { type: "string" },
            description:
              "Optional workspace-relative image paths (for example chat-uploads/photo.png) to edit, improve, or use as visual context/reference. Use the paths from the user's attached image note. When provided, OpenAI's image edit endpoint is used.",
          },
          model: {
            type: "string",
            description:
              "gpt-image-2.6-flare (fast, default) or gpt-image-2.6-sunburst (high detail / transparent).",
          },
          size: {
            type: "string",
            description: "1024x1024 (default), 1536x1024, 1024x1536, auto, or WIDTHxHEIGHT.",
          },
          quality: {
            type: "string",
            description: "auto (default), low, medium, high, xhigh, or max.",
          },
          output_format: {
            type: "string",
            description: "png (default), webp, or jpeg.",
          },
          background: {
            type: "string",
            description:
              "auto (default), opaque, or transparent (transparent requires png or webp).",
          },
          count: {
            type: "number",
            description: "Number of images to generate, 1–10 (default 1).",
          },
          filename: {
            type: "string",
            description: "Optional output filename, e.g. hero-banner.png.",
          },
        },
        required: ["prompt"],
      },
      execute: async (input) => {
        const referenceImages = [
          ...optionalPathList(input.reference_images),
          ...optionalPathList(input.reference_image),
        ];
        const result = await generateOpenAIImages({
          prompt: typeof input.prompt === "string" ? input.prompt : "",
          model: optionalString(input.model),
          size: optionalString(input.size),
          quality: optionalString(input.quality),
          outputFormat: optionalString(input.output_format),
          background: optionalString(input.background),
          count: optionalCount(input.count),
          filename: optionalString(input.filename),
          referenceImages: referenceImages.length ? referenceImages : undefined,
          memberId: ctx.memberId,
        });
        appendMemberLog(ctx.memberId, {
          level: "action",
          source: "openai.image",
          message: `${result.operation === "edit" ? "Edited" : "Generated"} ${result.count} image(s) with ${result.model} to ${result.path}`,
          details: {
            model: result.model,
            operation: result.operation,
            count: result.count,
            paths: result.images.map((image) => image.path),
            ...(result.reference_images.length
              ? { reference_images: result.reference_images }
              : {}),
            bytes: result.total_bytes,
          },
        });
        return { ok: true, ...result };
      },
    });
  }

  return tools;
}

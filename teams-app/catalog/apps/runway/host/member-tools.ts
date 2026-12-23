import { appendMemberLog } from "../../../../bot/lib/member-logs.js";
import { isAppEnabled } from "../../../../bot/lib/team-settings.js";
import {
  getAppPerms,
  hasScope,
  type MemberAppTool,
  type MemberToolBuildContext,
} from "../../../../bot/lib/app-plugin.js";
import {
  RUNWAY_MODEL_IDS,
  generateRunwayVideo,
  parseRunwayImageList,
} from "./runway.js";

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function optionalScalar(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return optionalString(value);
}

export function buildRunwayMemberTools(ctx: MemberToolBuildContext): MemberAppTool[] {
  const perms = getAppPerms(ctx.apps, "runway");
  if (!perms || !isAppEnabled("runway")) return [];
  if (!ctx.secrets.RUNWAYML_API_SECRET) return [];
  if (!hasScope(perms, "runway.video")) return [];

  return [
    {
      name: "runway_generate_video",
      description:
        "Generate a real AI video with Runway from a text prompt plus zero, one, or many source images (images are workspace-relative paths such as images/scene-1.png, or https:// URLs). Multi-image default uses images as references to build one video; keyframes mode animates a first frame to an optional last frame. Saves the finished MP4 under videos/ in this member's workspace and returns a `markdown` field with a ready-to-render video embed; include that markdown verbatim in your reply so the video plays inline.",
      parameters: {
        type: "object",
        properties: {
          prompt: {
            type: "string",
            description:
              "Detailed prompt describing motion, camera moves, cuts, mood, and any audio. Mention reference images as @Image1, @Image2, … for Muse/PixVerse models.",
          },
          images: {
            type: "array",
            items: { type: "string" },
            description:
              "Optional source images as workspace-relative paths (e.g. images/scene-1.png) or https:// URLs. Pass all images the user wants combined into the video. Order matters for keyframes (first, last) and for @ImageN references.",
          },
          mode: {
            type: "string",
            enum: ["auto", "references", "keyframes"],
            description:
              "auto (default): 0 images = text to video; 1 image = animate that image as first frame; 2+ images = references. references = combine images as subject/style/scene references (up to 30, model-dependent). keyframes = animate first frame and optional second frame as the last frame.",
          },
          model: {
            type: "string",
            enum: RUNWAY_MODEL_IDS,
            description:
              "seedance2_5 (default, 30s, audio, references/keyframes), seedance2_6 (newest Seedance), muse_video_2 (Meta, 20 tagged references, audio always on), pixverse_v7 (cheap 3–60s, first frame or 30 references), or kling_4_5 (first/last keyframes, 1080p, audio always on).",
          },
          duration: {
            type: "string",
            description:
              "Seconds (e.g. \"5\" or \"8\") or \"auto\" where supported (Seedance/Kling). Omit for the model default.",
          },
          ratio: {
            type: "string",
            description:
              "Output aspect/size. Aspect aliases 16:9, 9:16, 1:1, 4:3, 3:4, 21:9 are mapped per model; native values (e.g. 1280:720, 1920:1080, auto_1080p, auto) are also accepted. Omit for the model default.",
          },
          resolution: {
            type: "string",
            description: "PixVerse V7 only: 480p, 720p (default), 1080p, or 2k.",
          },
          audio: {
            type: "string",
            enum: ["auto", "on", "off"],
            description:
              "Native audio setting for models with toggleable sound (Seedance, PixVerse). Muse Video 2 and Kling 4.5 always include audio.",
          },
          filename: {
            type: "string",
            description: "Optional output filename, e.g. launch-teaser.mp4.",
          },
        },
        required: ["prompt"],
      },
      execute: async (input) => {
        const images = parseRunwayImageList(input.images);
        const result = await generateRunwayVideo({
          memberId: ctx.memberId,
          prompt: typeof input.prompt === "string" ? input.prompt : "",
          images: images.length ? images : undefined,
          model: optionalString(input.model),
          mode: optionalString(input.mode),
          duration: optionalScalar(input.duration),
          ratio: optionalString(input.ratio),
          resolution: optionalString(input.resolution),
          audio: optionalString(input.audio),
          filename: optionalString(input.filename),
        });
        appendMemberLog(ctx.memberId, {
          level: "action",
          source: "runway.video",
          message: `Generated ${result.duration === "auto" ? "auto-length" : `${result.duration}s`} video with ${result.model} to ${result.path}`,
          details: {
            task_id: result.task_id,
            model: result.model,
            mode: result.mode,
            duration: result.duration,
            ratio: result.ratio,
            resolution: result.resolution,
            image_count: result.image_count,
            path: result.path,
            bytes: result.bytes,
            credits_used: result.credits_used ?? null,
          },
        });
        return { ok: true, ...result };
      },
    },
  ];
}

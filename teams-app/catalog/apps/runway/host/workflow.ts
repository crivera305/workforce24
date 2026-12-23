import type { WorkflowStep } from "../../../../bot/lib/types.js";
import type {
  StepRunContext,
  WorkflowExecuteHelpers,
  WorkflowStepTypeDef,
} from "../../../../bot/lib/app-plugin.js";
import {
  RUNWAY_DEFAULT_MODEL,
  RUNWAY_MODEL_SPECS,
  generateRunwayVideo,
  parseRunwayImageList,
} from "./runway.js";

function requireMemberId(step: WorkflowStep, ctx: StepRunContext, helpers: WorkflowExecuteHelpers): string {
  const memberId =
    helpers.configString(step, "member", ctx).trim() || ctx.defaultMemberId || "";
  if (!memberId) {
    throw new Error(
      "The Runway workflow step needs a member context. Assign the workflow to a member before running it.",
    );
  }
  return memberId;
}

export const workflowSteps: WorkflowStepTypeDef[] = [
  {
    type: "runway.generate_video",
    label: "Runway: generate video",
    description:
      "Generate a real AI video with Runway from a prompt and optional images (workspace-relative paths or https:// URLs), save it under videos/ in the workflow member's workspace, and return a ready-to-render video embed. Use 2+ images with references mode to combine multiple images into one video.",
    fields: [
      {
        key: "prompt",
        label: "Video prompt",
        placeholder:
          "A cinematic product teaser: the character walks through the studio, camera pushes in, warm lighting, upbeat ambient music",
        required: true,
      },
      {
        key: "images",
        label: "Source image paths (optional)",
        placeholder: "images/scene-1.png, images/scene-2.png (workspace-relative paths or https:// URLs)",
      },
      {
        key: "mode",
        label: "Image mode",
        defaultValue: "auto",
        options: [
          { value: "auto", label: "Auto (1 image = animate; 2+ images = references)" },
          { value: "references", label: "References (combine images into one video)" },
          { value: "keyframes", label: "Keyframes (first frame, optional last frame)" },
        ],
      },
      {
        key: "model",
        label: "Model",
        defaultValue: RUNWAY_DEFAULT_MODEL,
        options: RUNWAY_MODEL_SPECS.map((spec) => ({ value: spec.id, label: spec.label })),
      },
      {
        key: "duration",
        label: "Duration (seconds or auto)",
        placeholder: "model default (e.g. 5)",
      },
      {
        key: "ratio",
        label: "Aspect ratio / size",
        placeholder: "model default (e.g. 16:9 or 1280:720)",
      },
      {
        key: "resolution",
        label: "Resolution (PixVerse V7 only)",
        placeholder: "720p",
      },
      {
        key: "audio",
        label: "Audio",
        defaultValue: "auto",
        options: [
          { value: "auto", label: "Auto" },
          { value: "on", label: "On" },
          { value: "off", label: "Off" },
        ],
      },
      {
        key: "filename",
        label: "Output filename (optional)",
        placeholder: "launch-teaser.mp4",
      },
      {
        key: "member",
        label: "Member (optional)",
        placeholder: "uses the workflow member",
      },
    ],
    outputs: [
      { key: "text", label: "Summary with Markdown video embed" },
      { key: "path", label: "Workspace-relative video path" },
      { key: "embed_url", label: "Video URL" },
      { key: "markdown", label: "Markdown video embed" },
      { key: "task_id", label: "Runway task id" },
      { key: "model", label: "Model" },
      { key: "mode", label: "Mode (text, references, or keyframes)" },
      { key: "duration", label: "Duration" },
      { key: "ratio", label: "Ratio" },
      { key: "resolution", label: "Resolution" },
      { key: "image_count", label: "Source image count" },
      { key: "bytes", label: "Bytes" },
      { key: "credits_used", label: "Runway credits used" },
      { key: "elapsed_ms", label: "Elapsed ms" },
    ],
  },
];

export async function executeAppWorkflowStep(
  step: WorkflowStep,
  ctx: StepRunContext,
  helpers: WorkflowExecuteHelpers,
): Promise<unknown | undefined> {
  switch (step.type) {
    case "runway.generate_video": {
      const memberId = requireMemberId(step, ctx, helpers);
      const prompt = helpers.configString(step, "prompt", ctx).trim();
      const model = helpers.configString(step, "model", ctx).trim() || undefined;
      const mode = helpers.configString(step, "mode", ctx).trim() || undefined;
      const images = parseRunwayImageList(helpers.configString(step, "images", ctx));
      if (!prompt && mode !== "keyframes") {
        throw new Error("Runway generate video requires a prompt describing the motion/video.");
      }
      const duration = helpers.configString(step, "duration", ctx).trim() || undefined;
      const ratio = helpers.configString(step, "ratio", ctx).trim() || undefined;
      const resolution = helpers.configString(step, "resolution", ctx).trim() || undefined;
      const audio = helpers.configString(step, "audio", ctx).trim() || undefined;
      const filename = helpers.configString(step, "filename", ctx).trim() || undefined;

      helpers.log(`Generating video with Runway (${model || RUNWAY_DEFAULT_MODEL})${images.length ? ` from ${images.length} image(s)` : ""}…`);
      const result = await generateRunwayVideo({
        memberId,
        prompt,
        images: images.length ? images : undefined,
        model,
        mode,
        duration,
        ratio,
        resolution,
        audio,
        filename,
        onProgress: (message) => helpers.log(message),
      });
      helpers.log(`Saved video to ${result.path}`);
      return result;
    }

    default:
      return undefined;
  }
}

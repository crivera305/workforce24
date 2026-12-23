import type { WorkflowStep } from "../../../../bot/lib/types.js";
import type {
  StepRunContext,
  WorkflowExecuteHelpers,
  WorkflowStepTypeDef,
} from "../../../../bot/lib/app-plugin.js";
import {
  MAX_IMAGE_COUNT,
  MAX_IMAGE_PROMPT_CHARS,
  MIN_IMAGE_COUNT,
  OPENAI_DEFAULT_IMAGE_MODEL,
  generateOpenAIImages,
} from "./openai.js";

function requireMemberId(step: WorkflowStep, ctx: StepRunContext, helpers: WorkflowExecuteHelpers): string {
  const memberId =
    helpers.configString(step, "member", ctx).trim() || ctx.defaultMemberId || "";
  if (!memberId) {
    throw new Error(
      "The OpenAI workflow step needs a member context. Assign the workflow to a member before running it.",
    );
  }
  return memberId;
}

export const workflowSteps: WorkflowStepTypeDef[] = [
  {
    type: "openai.generate_image",
    label: "OpenAI: generate image",
    description:
      "Generate or edit an image with OpenAI and save it into the workflow member's workspace under images/. Add reference image paths to improve or use existing images as context.",
    fields: [
      {
        key: "prompt",
        label: "Image prompt",
        placeholder:
          "A sunlit botanical studio with product bottles on a marble counter",
        required: true,
      },
      {
        key: "reference_images",
        label: "Reference image paths (optional)",
        placeholder: "chat-uploads/photo.png (one workspace-relative path per line)",
      },
      {
        key: "model",
        label: "Model",
        defaultValue: OPENAI_DEFAULT_IMAGE_MODEL,
        options: [
          {
            value: "gpt-image-2.6-flare",
            label: "GPT Image 2.6 Flare (fast, default)",
          },
          {
            value: "gpt-image-2.6-sunburst",
            label: "GPT Image 2.6 Sunburst (high detail / transparent)",
          },
        ],
      },
      {
        key: "size",
        label: "Size",
        defaultValue: "1024x1024",
        options: [
          { value: "1024x1024", label: "Square (1024×1024)" },
          { value: "1536x1024", label: "Landscape (1536×1024)" },
          { value: "1024x1536", label: "Portrait (1024×1536)" },
          { value: "auto", label: "Auto" },
        ],
      },
      {
        key: "quality",
        label: "Quality",
        defaultValue: "auto",
        options: [
          { value: "auto", label: "Auto" },
          { value: "low", label: "Low (fastest)" },
          { value: "medium", label: "Medium" },
          { value: "high", label: "High" },
          { value: "xhigh", label: "Extra high" },
          { value: "max", label: "Max (slowest)" },
        ],
      },
      {
        key: "output_format",
        label: "Output format",
        defaultValue: "png",
        options: [
          { value: "png", label: "PNG" },
          { value: "webp", label: "WebP" },
          { value: "jpeg", label: "JPEG" },
        ],
      },
      {
        key: "background",
        label: "Background",
        defaultValue: "auto",
        options: [
          { value: "auto", label: "Auto" },
          { value: "opaque", label: "Opaque" },
          { value: "transparent", label: "Transparent (PNG or WebP only)" },
        ],
      },
      {
        key: "count",
        label: `Number of images (${MIN_IMAGE_COUNT}–${MAX_IMAGE_COUNT})`,
        placeholder: "1",
        defaultValue: "1",
      },
      {
        key: "filename",
        label: "Output filename (optional)",
        placeholder: "hero-banner.png",
      },
      {
        key: "member",
        label: "Member (optional)",
        placeholder: "uses the workflow member",
      },
    ],
    outputs: [
      { key: "text", label: "Summary with Markdown image embed(s)" },
      { key: "operation", label: "Operation (generate or edit)" },
      { key: "reference_images", label: "Reference image paths JSON" },
      { key: "path", label: "Workspace-relative path" },
      { key: "embed_url", label: "Image URL" },
      { key: "markdown", label: "Markdown image embed" },
      { key: "images", label: "Generated images JSON" },
      { key: "model", label: "Model" },
      { key: "usage", label: "Usage JSON" },
      { key: "count", label: "Image count" },
      { key: "bytes", label: "Bytes" },
    ],
  },
];

export async function executeAppWorkflowStep(
  step: WorkflowStep,
  ctx: StepRunContext,
  helpers: WorkflowExecuteHelpers,
): Promise<unknown | undefined> {
  switch (step.type) {
    case "openai.generate_image": {
      const memberId = requireMemberId(step, ctx, helpers);
      const prompt = helpers.configString(step, "prompt", ctx);
      if (!prompt.trim()) {
        throw new Error(
          `OpenAI generate image requires a prompt (up to ${MAX_IMAGE_PROMPT_CHARS.toLocaleString("en-US")} characters).`,
        );
      }
      const model = helpers.configString(step, "model", ctx).trim() || undefined;
      const size = helpers.configString(step, "size", ctx).trim() || undefined;
      const quality = helpers.configString(step, "quality", ctx).trim() || undefined;
      const outputFormat =
        helpers.configString(step, "output_format", ctx).trim() || undefined;
      const background = helpers.configString(step, "background", ctx).trim() || undefined;
      const countRaw = helpers.configString(step, "count", ctx).trim();
      const count = countRaw ? Number(countRaw) : undefined;
      const filename = helpers.configString(step, "filename", ctx).trim() || undefined;
      const referenceImages = helpers
        .configString(step, "reference_images", ctx)
        .split(/[\n,]+/)
        .map((entry) => entry.trim())
        .filter(Boolean);

      helpers.log(
        `${referenceImages.length ? "Editing" : "Generating"} image with OpenAI (${model || OPENAI_DEFAULT_IMAGE_MODEL})…`,
      );
      const result = await generateOpenAIImages({
        prompt,
        model,
        size,
        quality,
        outputFormat,
        background,
        count,
        filename,
        referenceImages: referenceImages.length ? referenceImages : undefined,
        memberId,
      });
      helpers.log(`Saved ${result.count} image(s) to ${result.path}`);
      return result;
    }

    default:
      return undefined;
  }
}

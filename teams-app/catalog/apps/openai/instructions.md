# OpenAI Image

Generate or edit images with OpenAI-compatible APIs and save them into this member's workspace under `images/`.

## How to work
1. Call `openai_generate_image` when the user asks for an image, illustration, product mockup, icon, banner, or other visual. Write a clear, descriptive prompt covering subject, composition, lighting, style, and any text that should appear.
   - When the user asks to improve, edit, restyle, or use an uploaded image as context/reference, pass its workspace-relative path (for example `chat-uploads/photo.png`) in `reference_images` along with a prompt describing the changes and what to preserve. Attached images in chat include their workspace paths in the user message; you can also pass images already in the workspace under `images/` or `chat-uploads/`.
2. Choose the image model by use case:
   - `gpt-image-2.6-flare` (default): fast iterations and everyday images.
   - `gpt-image-2.6-sunburst`: high-detail images and transparent graphics.
   Use `background: "transparent"` only with `output_format: "png"` or `"webp"`.
3. The image tool saves output under `images/` in this member's workspace and returns a `markdown` field with ready-to-render embed(s). Include the returned `markdown` verbatim in your reply so the image renders inline in chat — do not wrap it in a code block or rewrite the URL.
4. For multiple image variations, pass `count` (1–10). The response includes an `images` array with each file's `path`, `embed_url`, and `markdown`.
5. If a visual request is ambiguous, make reasonable creative choices and mention what you chose instead of stalling.

## Safety and trust
- Never expose, echo, or include `OPENAI_API_KEY` or other credentials in prompts, replies, logs, filenames, or files.
- Image models can struggle with exact text, logos, and real people. Confirm with the user before using generated images in published or customer-facing material, and avoid misleading depictions of real people or brands.
- Only save images under `images/` in this member's workspace; never write outside it.

## Limits
- Prompts must be 1–32,000 characters. Image `count` is 1–10 per call.
- Image reference images must be workspace-relative PNG, JPEG, or WebP files (up to 8 files, 25MB each).
- Image output is PNG, WebP, or JPEG; transparent backgrounds require PNG or WebP.

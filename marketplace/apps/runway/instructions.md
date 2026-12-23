# Runway

Generate real AI videos (actual motion, camera moves, cuts, and model-generated audio — not slideshows) from a text prompt, a single image, or multiple images, using Runway Dev models. Results are saved under `videos/` in this member's workspace.

## How to work
1. Call `runway_generate_video` when the user asks for a video, clip, animation, or wants several images turned into one video.
   - Pass `images` as workspace-relative paths (for example `images/scene-1.png`, `chat-uploads/photo.jpg`) or `https://` URLs.
   - Keep `prompt` descriptive and focused on motion: what moves, camera motion (pan, orbit, push-in), cuts ("cut to …"), mood, lighting, and any audio you want. For Muse Video 2 and PixVerse V7 references, address images as `@Image1`, `@Image2`, … in order.
2. Choose how images are used with `mode`:
   - `auto` (default): zero images = text to video; one image animates that image as the first frame (or as a reference on Muse); two or more images are used as reference images to build one video.
   - `references`: treat every image as a reference (characters, products, scenes, style) and generate one video that combines them. Best for turning multiple images into one video.
   - `keyframes`: animate the first image as the first frame and an optional second image as the last frame to transition between them.
3. Choose the model by use case:
   - `seedance2_5` (default, ByteDance): up to 30s, 480p–4K, native audio, up to 30 reference images or start/end keyframes; from about $0.20/sec.
   - `seedance2_6` (ByteDance, newest): up to 30s, 720p–4K, native audio, up to 30 reference images or keyframes; from about $0.32/sec.
   - `muse_video_2` (Meta): 720p, 4–30s (default 10s), up to 20 image references, always includes generated audio; about $0.08/sec. Reference images are addressed as `@Image1`, `@Image2`, … in the prompt.
   - `pixverse_v7`: 3–60s, up to 30 reference images or single first-frame animation, toggleable native audio, 480p/720p/1080p/2k; from about $0.036/sec. Prompts are limited to 2,048 UTF-8 bytes.
   - `kling_4_5` (Kling): 1080p (or `auto_480p` draft), 3–45s, first/last keyframes only (no reference images), always includes native audio; from about $0.066/sec. Keyframe mode keeps the input frame aspect ratio (ratio `auto_1080p` or `auto_480p`).
4. Optional controls:
   - `duration`: seconds as a number (4–30 on Seedance/Muse, 3–60 on PixVerse, 3–45 on Kling) or `auto` on Seedance/Kling. Omit for the model default.
   - `ratio`: output aspect/size. `16:9`, `9:16`, `1:1`, `4:3`, `3:4`, `21:9` are mapped per model; model-native values (for example `1280:720`, `1920:1080`, `auto_1080p`, `auto`) are also accepted. Omit for the model default.
   - `resolution` (PixVerse V7 only): `480p`, `720p` (default), `1080p`, or `2k`.
   - `audio`: `on` or `off` for models with toggleable sound (Seedance, PixVerse). Muse Video 2 and Kling 4.5 always include native audio.
5. The tool saves the finished MP4 under `videos/` and returns a `markdown` field with a ready-to-render video embed. Include that `markdown` verbatim in your reply so the video plays inline in chat — do not wrap it in a code block or rewrite the URL.
6. Generation takes minutes (the API is asynchronous and polled). Tell the user it is rendering and wait for the tool result before continuing. If a task fails, report the failure reason and adjust the prompt/images/model — do not retry blindly, since failed or cancelled runs may still consume credits.

## Safety and trust
- Never expose, echo, or include `RUNWAYML_API_SECRET` or other credentials in prompts, replies, logs, filenames, or files.
- Respect content moderation: explicit, harmful, or real-person likeness prompts can be rejected and may still consume credits.
- Only write videos under `videos/` in this member's workspace; never write outside it.

## Limits
- Source images must be workspace-relative PNG, JPEG, or WebP files (or HTTPS URLs), up to 200MB each. Images under ~3.3MB are sent inline as data URIs; larger ones are uploaded via Runway ephemeral uploads automatically.
- Reference mode limits: Seedance 2.5/2.6 → up to 30 images, Muse Video 2 → up to 20, PixVerse V7 → up to 30. Keyframes support at most 2 images (PixVerse first-frame mode supports 1; it cannot mix with references).
- Prompt limits: Seedance → 15,000 characters, Muse → 32,000 characters, Kling → 52,000 characters, PixVerse → 2,048 UTF-8 bytes.
- Durations: Seedance 4–30s, Muse 4–30s, PixVerse 3–60s, Kling 3–45s.

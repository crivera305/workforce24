import type { TtsOptions } from "./voices.js";
import {
  streamSpeech,
  synthesizeSpeechWith,
  ttsAbortError,
  type ChunkSynthesizer,
  type PipelineOptions,
  type SpeechPlan,
  type SpeechStreamEvent,
} from "./speech-pipeline.js";

/**
 * Self-hosted Kokoro neural text-to-speech backend.
 *
 * Synthesis runs in the `tts` sidecar container (see tts/server.py), which
 * loads the Kokoro ONNX model once and returns MP3 audio for each text chunk.
 * The curated voice IDs exposed to the UI are mapped to Kokoro voices here so
 * saved member settings keep working across backends.
 */

export const KOKORO_EDGE_VOICE_MAP: Readonly<Record<string, string>> = {
  // Female — US English
  "en-US-AvaMultilingualNeural": "af_heart",
  "en-US-EmmaMultilingualNeural": "af_bella",
  "en-US-AriaNeural": "af_aoede",
  "en-US-JennyNeural": "af_sarah",
  "en-US-MichelleNeural": "af_nova",
  // Male — US English
  "en-US-AndrewMultilingualNeural": "am_michael",
  "en-US-BrianMultilingualNeural": "am_fenrir",
  "en-US-GuyNeural": "am_puck",
  "en-US-ChristopherNeural": "am_onyx",
  "en-US-EricNeural": "am_liam",
};

const DEFAULT_KOKORO_URL = "http://127.0.0.1:8766";
const DEFAULT_KOKORO_TIMEOUT_MS = 60_000;
const DEFAULT_KOKORO_CONCURRENCY = 1;
const KOKORO_RETRIES = 2;
const RETRY_DELAY_MS = 150;

export function kokoroBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = String(env.KOKORO_TTS_URL ?? "").trim() || DEFAULT_KOKORO_URL;
  return raw.replace(/\/+$/, "");
}

export function kokoroVoiceId(voiceId: string): string {
  return KOKORO_EDGE_VOICE_MAP[voiceId] || "af_heart";
}

function positiveNumber(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function kokoroPipelineOptions(env: NodeJS.ProcessEnv = process.env): PipelineOptions {
  const concurrency = Math.max(
    1,
    Math.floor(positiveNumber(env.TTS_CHUNK_CONCURRENCY, DEFAULT_KOKORO_CONCURRENCY)),
  );
  return { cacheNamespace: "kokoro", concurrency };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(ttsAbortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(ttsAbortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function requestKokoroChunk(
  chunk: string,
  plan: SpeechPlan,
  signal?: AbortSignal,
): Promise<Buffer> {
  if (signal?.aborted) throw ttsAbortError();
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  const timeoutMs = positiveNumber(process.env.KOKORO_TTS_TIMEOUT_MS, DEFAULT_KOKORO_TIMEOUT_MS);
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const res = await fetch(`${kokoroBaseUrl()}/synthesize`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        text: chunk,
        voice: kokoroVoiceId(plan.voice.id),
        speed: plan.rate,
        pitch: plan.pitch,
        volume: plan.volume,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      let message = `Kokoro TTS failed (${res.status})`;
      try {
        const data = (await res.json()) as { error?: unknown };
        if (data?.error) message = String(data.error);
      } catch {}
      throw new Error(message);
    }
    const audio = Buffer.from(await res.arrayBuffer());
    if (!audio.length) throw new Error("Kokoro TTS returned no audio.");
    return audio;
  } catch (err) {
    if (signal?.aborted) throw ttsAbortError();
    if (timedOut) throw new Error(`Kokoro TTS request timed out after ${timeoutMs}ms.`);
    if ((err as { name?: string })?.name === "AbortError") throw ttsAbortError();
    throw err instanceof Error ? err : new Error(String(err));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

const synthesizeKokoroChunk: ChunkSynthesizer = async (chunk, plan, onAudio, signal) => {
  if (signal?.aborted) throw ttsAbortError();
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= KOKORO_RETRIES; attempt += 1) {
    try {
      const audio = await requestKokoroChunk(chunk, plan, signal);
      if (signal?.aborted) throw ttsAbortError();
      onAudio(audio);
      return audio;
    } catch (err) {
      if (signal?.aborted) throw ttsAbortError();
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < KOKORO_RETRIES) await sleep(RETRY_DELAY_MS, signal);
    }
  }
  throw lastError ?? new Error("Kokoro TTS failed.");
};

/** Synthesize text to an MP3 buffer using the self-hosted Kokoro service. */
export async function synthesizeSpeech(options: TtsOptions): Promise<Buffer> {
  return synthesizeSpeechWith(
    options,
    synthesizeKokoroChunk,
    kokoroPipelineOptions(),
  );
}

/** Stream synthesized MP3 audio from the Kokoro service as ordered NDJSON events. */
export async function synthesizeSpeechStream(
  options: TtsOptions,
  emit: (event: SpeechStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  return streamSpeech(
    options,
    synthesizeKokoroChunk,
    emit,
    signal,
    kokoroPipelineOptions(),
  );
}

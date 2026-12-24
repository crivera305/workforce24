import { createHash } from "node:crypto";
import {
  buildTtsProsody,
  clampNumber,
  resolveTtsVoice,
  type TtsOptions,
  type TtsVoice,
} from "./voices.js";

export type SpeechStreamEvent =
  | { type: "start"; total: number; voice: string }
  | { type: "chunk"; index: number }
  | { type: "audio"; index: number; data: string }
  | { type: "chunk-done"; index: number }
  | { type: "chunk-error"; index: number; message: string }
  | { type: "done" };

export type SpeechChunkHooks = {
  onStart?: (total: number, voice: TtsVoice) => void;
  onChunkStart?: (index: number) => void;
  onAudio?: (index: number, audio: Buffer) => void;
  onChunkDone?: (index: number) => void;
  onChunkError?: (index: number, error: Error) => void;
};

export type SpeechPlan = {
  voice: TtsVoice;
  chunks: string[];
  rate: number;
  pitch: number;
  volume: number;
  prosody: { rate: string; pitch: string; volume: string };
};

export type ChunkSynthesizer = (
  chunk: string,
  plan: SpeechPlan,
  onAudio: (payload: Buffer) => void,
  signal?: AbortSignal,
) => Promise<Buffer>;

export type PipelineOptions = {
  /** Separates cached audio for different backends sharing the same voice ids. */
  cacheNamespace: string;
  /** Max chunks synthesized in parallel (default 3). */
  concurrency?: number;
  /** Disable the in-memory audio cache (useful in tests). */
  cache?: boolean;
};

const MAX_TEXT_LENGTH = 12_000;
// Small chunks synthesize and start playing faster, and avoid long-running
// synthesis requests. A worker pool keeps a few chunks in flight so streamed
// playback stays continuous while the first chunk is already audible.
const CHUNK_LENGTH = 260;
// The first chunk is deliberately much shorter so playback starts as soon as
// the backend returns its first audio frames while the rest synthesizes.
const FIRST_CHUNK_LENGTH = 110;
const SPEECH_CHUNK_CONCURRENCY = 3;

const CACHE_MAX_ENTRIES = 128;
const CACHE_MAX_BYTES = 24 * 1024 * 1024;
const audioCache = new Map<string, Buffer>();
let audioCacheBytes = 0;

export function ttsAbortError(): Error {
  const error = new Error("Neural voice synthesis cancelled.");
  error.name = "AbortError";
  return error;
}

/**
 * Split long replies into synthesis-sized chunks on sentence, then clause/word
 * boundaries. The first chunk is capped at `firstMaxLen` so playback can start
 * as soon as possible; the rest are packed up to `maxLen`.
 */
export function splitTtsText(
  text: string,
  maxLen = CHUNK_LENGTH,
  firstMaxLen = Math.min(FIRST_CHUNK_LENGTH, maxLen),
): string[] {
  const clean = String(text || "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return [];
  const limit = Math.max(1, Math.floor(maxLen));
  const firstLimit = Math.max(1, Math.min(limit, Math.floor(firstMaxLen)));
  if (clean.length <= firstLimit) return [clean];

  // Split on sentence punctuation followed by whitespace so decimals (4.4) and
  // version numbers stay intact inside a sentence.
  const sentences = clean.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  const chunks: string[] = [];
  let current = "";
  const pushLongSentence = (sentence: string) => {
    let remaining = sentence;
    while (remaining.length > limit) {
      const slice = remaining.slice(0, limit + 1);
      let cut = -1;
      for (const sep of [", ", "; ", ": ", " "]) {
        const idx = slice.lastIndexOf(sep);
        if (idx >= Math.floor(limit * 0.4)) {
          cut = idx + sep.length;
          break;
        }
      }
      if (cut < 0) cut = limit;
      chunks.push(remaining.slice(0, cut).trim());
      remaining = remaining.slice(cut).trim();
    }
    return remaining;
  };
  for (const sentence of sentences) {
    if (sentence.length > limit) {
      if (current) {
        chunks.push(current);
        current = "";
      }
      current = pushLongSentence(sentence);
      if (current.length >= limit * 0.8) {
        chunks.push(current);
        current = "";
      }
      continue;
    }
    const candidate = current ? `${current} ${sentence}` : sentence;
    if (candidate.length <= limit) {
      current = candidate;
    } else {
      if (current) chunks.push(current);
      current = sentence;
    }
  }
  if (current) chunks.push(current);
  if (!chunks.length) return [];
  if (chunks[0].length > firstLimit) {
    const first = chunks[0];
    const slice = first.slice(0, firstLimit + 1);
    let cut = -1;
    // Prefer finishing on a sentence, then a clause, then a word boundary.
    for (const sep of [". ", "! ", "? ", "; ", ": ", ", ", " "]) {
      const idx = slice.lastIndexOf(sep);
      if (idx >= Math.floor(firstLimit * 0.35)) {
        cut = idx + 1;
        break;
      }
    }
    if (cut < 0) cut = firstLimit;
    const head = first.slice(0, cut).trim();
    const rest = first.slice(cut).trim();
    chunks.splice(0, 1, ...(rest ? [head, rest] : [head]));
  }
  return chunks.filter(Boolean);
}

function cacheKeyForChunk(
  namespace: string,
  voiceId: string,
  rate: number,
  pitch: number,
  volume: number,
  text: string,
): string {
  return createHash("sha256")
    .update(JSON.stringify([namespace, voiceId, rate, pitch, volume, text]))
    .digest("hex");
}

function readCache(key: string): Buffer | null {
  const cached = audioCache.get(key);
  if (!cached) return null;
  // Refresh recency (Map preserves insertion order).
  audioCache.delete(key);
  audioCache.set(key, cached);
  return cached;
}

function writeCache(key: string, audio: Buffer): void {
  if (audio.length > CACHE_MAX_BYTES) return;
  const existing = audioCache.get(key);
  if (existing) {
    audioCacheBytes -= existing.length;
    audioCache.delete(key);
  }
  audioCache.set(key, audio);
  audioCacheBytes += audio.length;
  while (audioCache.size > CACHE_MAX_ENTRIES || audioCacheBytes > CACHE_MAX_BYTES) {
    const oldestKey = audioCache.keys().next().value;
    if (!oldestKey) break;
    const oldest = audioCache.get(oldestKey);
    audioCache.delete(oldestKey);
    if (oldest) audioCacheBytes -= oldest.length;
  }
}

function planSpeech(options: TtsOptions): SpeechPlan {
  const voice = resolveTtsVoice(options.voice);
  if (!voice) throw new Error("Unknown or unsupported voice.");
  const text = String(options.text ?? "").trim();
  if (!text) throw new Error("Text is required.");
  if (text.length > MAX_TEXT_LENGTH) {
    throw new Error(`Text is too long (max ${MAX_TEXT_LENGTH} characters).`);
  }
  const rate = clampNumber(options.rate, 1, 0.5, 2);
  const pitch = clampNumber(options.pitch, 1, 0, 2);
  const volume = clampNumber(options.volume, 1, 0, 1);
  const chunks = splitTtsText(text);
  if (!chunks.length) throw new Error("Text is required.");
  return {
    voice,
    chunks,
    rate,
    pitch,
    volume,
    prosody: buildTtsProsody({ rate, pitch, volume }),
  };
}

async function synthesizeChunkCached(
  plan: SpeechPlan,
  index: number,
  chunkSynth: ChunkSynthesizer,
  options: PipelineOptions,
  onAudio: (payload: Buffer) => void,
  signal?: AbortSignal,
): Promise<Buffer> {
  if (signal?.aborted) throw ttsAbortError();
  const chunk = plan.chunks[index] ?? "";
  const key = cacheKeyForChunk(
    options.cacheNamespace,
    plan.voice.id,
    plan.rate,
    plan.pitch,
    plan.volume,
    chunk,
  );
  const cached = options.cache === false ? null : readCache(key);
  if (cached) {
    onAudio(cached);
    return cached;
  }
  const audio = await chunkSynth(
    chunk,
    plan,
    (payload) => {
      if (!signal?.aborted) onAudio(payload);
    },
    signal,
  );
  if (options.cache !== false) writeCache(key, audio);
  return audio;
}

/**
 * Synthesize every text chunk with a small worker pool, invoking hooks in
 * strict chunk order so callers can stream partial audio as it arrives without
 * ever seeing chunk 2 before chunk 1.
 */
async function runSpeechChunks(
  options: TtsOptions,
  chunkSynth: ChunkSynthesizer,
  hooks: SpeechChunkHooks,
  signal: AbortSignal | undefined,
  pipeline: PipelineOptions,
): Promise<void> {
  const plan = planSpeech(options);
  const total = plan.chunks.length;
  hooks.onStart?.(total, plan.voice);

  type OrderedHook = { run: () => void; terminal: boolean };
  const pending = new Map<number, OrderedHook[]>();
  let nextIndex = 0;
  const flush = () => {
    for (;;) {
      const queue = pending.get(nextIndex);
      if (!queue || !queue.length) return;
      while (queue.length) {
        const item = queue.shift()!;
        item.run();
        if (item.terminal) {
          pending.delete(nextIndex);
          nextIndex += 1;
          break;
        }
      }
    }
  };
  const enqueue = (index: number, run: () => void, terminal = false) => {
    const queue = pending.get(index);
    const item = { run, terminal };
    if (queue) queue.push(item);
    else pending.set(index, [item]);
    flush();
  };

  let cursor = 0;
  const worker = async () => {
    for (;;) {
      if (signal?.aborted) return;
      const index = cursor;
      cursor += 1;
      if (index >= total) return;
      enqueue(index, () => hooks.onChunkStart?.(index));
      try {
        await synthesizeChunkCached(
          plan,
          index,
          chunkSynth,
          pipeline,
          (audio) => {
            if (signal?.aborted) return;
            enqueue(index, () => hooks.onAudio?.(index, audio));
          },
          signal,
        );
        if (signal?.aborted) return;
        enqueue(index, () => hooks.onChunkDone?.(index), true);
      } catch (err) {
        if (signal?.aborted) return;
        const error = err instanceof Error ? err : new Error(String(err));
        enqueue(index, () => hooks.onChunkError?.(index, error), true);
      }
    }
  };

  const concurrency = Math.max(1, pipeline.concurrency ?? SPEECH_CHUNK_CONCURRENCY);
  const workerCount = Math.min(concurrency, total);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  flush();
}

/** Synthesize text to one MP3 buffer using the supplied backend. */
export async function synthesizeSpeechWith(
  options: TtsOptions,
  chunkSynth: ChunkSynthesizer,
  pipeline: PipelineOptions,
): Promise<Buffer> {
  const parts: Buffer[] = [];
  let failure: Error | null = null;
  await runSpeechChunks(
    options,
    chunkSynth,
    {
      onAudio: (_index, audio) => {
        parts.push(audio);
      },
      onChunkError: (_index, error) => {
        if (!failure) failure = error;
      },
    },
    undefined,
    pipeline,
  );
  if (failure) throw failure;
  const audio = Buffer.concat(parts);
  if (!audio.length) throw new Error("Neural voice returned no audio.");
  return audio;
}

/**
 * Stream synthesized MP3 audio as ordered NDJSON events. Partial backend audio
 * frames are emitted as soon as they arrive so clients can start playback
 * before the whole reply has finished synthesizing.
 */
export async function streamSpeech(
  options: TtsOptions,
  chunkSynth: ChunkSynthesizer,
  emit: (event: SpeechStreamEvent) => void,
  signal: AbortSignal | undefined,
  pipeline: PipelineOptions,
): Promise<void> {
  await runSpeechChunks(
    options,
    chunkSynth,
    {
      onStart: (total, voice) => emit({ type: "start", total, voice: voice.id }),
      onChunkStart: (index) => emit({ type: "chunk", index }),
      onAudio: (index, audio) => emit({ type: "audio", index, data: audio.toString("base64") }),
      onChunkDone: (index) => emit({ type: "chunk-done", index }),
      onChunkError: (index, error) =>
        emit({ type: "chunk-error", index, message: error.message }),
    },
    signal,
    pipeline,
  );
  if (!signal?.aborted) emit({ type: "done" });
}

import { createHash, randomBytes, randomUUID } from "node:crypto";
import WebSocket from "ws";

/**
 * Free neural text-to-speech using the Microsoft Edge Read Aloud neural voices.
 * No API key or account is required — the same public endpoint Edge's own
 * "Read aloud" feature uses, synthesized server-side so every browser gets the
 * same studio-quality voices (instead of legacy OS voices such as the compact
 * macOS ones).
 */

export type TtsGender = "female" | "male";

export type TtsVoice = {
  id: string;
  name: string;
  gender: TtsGender;
  locale: string;
  description: string;
};

/**
 * Curated best-sounding free neural voices: top 5 female and top 5 male.
 * Keep in sync with MEMBER_VOICE_NEURAL in ui/client/app/19-member-voice.js.
 */
export const EDGE_TTS_VOICES: readonly TtsVoice[] = [
  {
    id: "en-US-AvaMultilingualNeural",
    name: "Ava",
    gender: "female",
    locale: "en-US",
    description: "Warm, expressive US female voice",
  },
  {
    id: "en-US-EmmaMultilingualNeural",
    name: "Emma",
    gender: "female",
    locale: "en-US",
    description: "Bright, friendly US female voice",
  },
  {
    id: "en-US-AriaNeural",
    name: "Aria",
    gender: "female",
    locale: "en-US",
    description: "Clear, confident US female voice",
  },
  {
    id: "en-US-JennyNeural",
    name: "Jenny",
    gender: "female",
    locale: "en-US",
    description: "Natural, conversational US female voice",
  },
  {
    id: "en-US-MichelleNeural",
    name: "Michelle",
    gender: "female",
    locale: "en-US",
    description: "Calm, smooth US female voice",
  },
  {
    id: "en-US-AndrewMultilingualNeural",
    name: "Andrew",
    gender: "male",
    locale: "en-US",
    description: "Warm, natural US male voice",
  },
  {
    id: "en-US-BrianMultilingualNeural",
    name: "Brian",
    gender: "male",
    locale: "en-US",
    description: "Deep, trustworthy US male voice",
  },
  {
    id: "en-US-GuyNeural",
    name: "Guy",
    gender: "male",
    locale: "en-US",
    description: "Energetic, natural US male voice",
  },
  {
    id: "en-US-ChristopherNeural",
    name: "Christopher",
    gender: "male",
    locale: "en-US",
    description: "Calm, steady US male voice",
  },
  {
    id: "en-US-EricNeural",
    name: "Eric",
    gender: "male",
    locale: "en-US",
    description: "Clear, conversational US male voice",
  },
];

const EDGE_TTS_VOICE_MAP = new Map(EDGE_TTS_VOICES.map((voice) => [voice.id, voice]));
const EDGE_VOICE_ID_RE = /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z0-9]+Neural$/;

// Public Edge "Read Aloud" client identifier (shipped in the Edge browser and
// used by every open-source Edge TTS client) — not an account secret. Keep it
// overridable so it can be rotated without a code deploy if Microsoft changes it.
const DEFAULT_TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const TRUSTED_CLIENT_TOKEN =
  (process.env.EDGE_TTS_CLIENT_TOKEN ?? "").trim() || DEFAULT_TRUSTED_CLIENT_TOKEN;
const SEC_MS_GEC_VERSION = "2-143.0.3650.96";
const WSS_URL = "wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0";
const ORIGIN = "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold";

const OUTPUT_FORMAT = "audio-24khz-48kbitrate-mono-mp3";
const MAX_TEXT_LENGTH = 12_000;
// Small chunks synthesize and start playing faster, and avoid Edge closing
// long-running connections. A worker pool keeps a few chunks in flight so
// streamed playback stays continuous while the first chunk is already audible.
const CHUNK_LENGTH = 260;
const SPEECH_CHUNK_CONCURRENCY = 1;
// The public Edge endpoint closes or throttles connections that overlap, so
// synthesize one chunk at a time across every request on this process. Each
// chunk's audio is much longer than the time to synthesize the next chunk, so
// playback still streams continuously without gaps.
const MAX_CONCURRENT_EDGE_CONNECTIONS = 1;
// Idle timeout: reset every time the service sends a frame, so a slow but
// progressing synthesis is never killed mid-stream.
const SYNTHESIS_TIMEOUT_MS = 25_000;
const SYNTHESIS_ATTEMPTS = 4;
const RETRY_DELAY_MS = 300;

const CACHE_MAX_ENTRIES = 128;
const CACHE_MAX_BYTES = 24 * 1024 * 1024;
const audioCache = new Map<string, Buffer>();
let audioCacheBytes = 0;

export type TtsOptions = {
  text: string;
  voice: string;
  rate?: number;
  pitch?: number;
  volume?: number;
};

export function listTtsVoices(): readonly TtsVoice[] {
  return EDGE_TTS_VOICES;
}

/** Resolve "edge:<id>" or a bare voice id against the curated list (null if unknown). */
export function resolveTtsVoice(raw: unknown): TtsVoice | null {
  const value = String(raw ?? "").trim();
  if (!value) return null;
  const id = value.startsWith("edge:") ? value.slice("edge:".length) : value;
  const curated = EDGE_TTS_VOICE_MAP.get(id);
  if (curated) return curated;
  // Still allow other valid Microsoft neural voice ids, but never arbitrary strings.
  if (!EDGE_VOICE_ID_RE.test(id)) return null;
  return { id, name: id, gender: "female", locale: id.split("-").slice(0, 2).join("-"), description: "" };
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function buildTtsProsody(options: {
  rate?: unknown;
  pitch?: unknown;
  volume?: unknown;
}): { rate: string; pitch: string; volume: string } {
  const rate = clampNumber(options.rate, 1, 0.5, 2);
  const pitch = clampNumber(options.pitch, 1, 0, 2);
  const volume = clampNumber(options.volume, 1, 0, 1);
  const signed = (value: number, unit: string): string =>
    `${value >= 0 ? "+" : ""}${Math.round(value)}${unit}`;
  return {
    rate: signed((rate - 1) * 100, "%"),
    pitch: signed((pitch - 1) * 20, "Hz"),
    volume: signed((volume - 1) * 100, "%"),
  };
}

export function escapeXmlText(value: string): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildTtsSsml(
  text: string,
  voice: TtsVoice,
  prosody: { rate: string; pitch: string; volume: string },
): string {
  const locale = voice.locale || voice.id.split("-").slice(0, 2).join("-");
  return (
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" ` +
    `xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="${escapeXmlText(locale)}">` +
    `<voice name="${escapeXmlText(voice.id)}">` +
    `<prosody pitch="${prosody.pitch}" rate="${prosody.rate}" volume="${prosody.volume}">` +
    `${escapeXmlText(text)}</prosody></voice></speak>`
  );
}

/** Split long replies into synthesis-sized chunks on sentence, then word boundaries. */
export function splitTtsText(text: string, maxLen = CHUNK_LENGTH): string[] {
  const clean = String(text || "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const sentences = clean.match(/[^.!?]+[.!?]*\s*/g)?.map((s) => s.trim()).filter(Boolean) ?? [clean];
  const chunks: string[] = [];
  let current = "";
  const pushWordSplit = (sentence: string) => {
    let remaining = sentence;
    while (remaining.length > maxLen) {
      let cut = remaining.lastIndexOf(" ", maxLen);
      if (cut < Math.floor(maxLen * 0.5)) cut = maxLen;
      chunks.push(remaining.slice(0, cut).trim());
      remaining = remaining.slice(cut).trim();
    }
    if (remaining) current = current ? `${current} ${remaining}` : remaining;
  };
  for (const sentence of sentences) {
    if (sentence.length > maxLen) {
      if (current) {
        chunks.push(current);
        current = "";
      }
      pushWordSplit(sentence);
      if (current.length >= maxLen * 0.8) {
        chunks.push(current);
        current = "";
      }
      continue;
    }
    const candidate = current ? `${current} ${sentence}` : sentence;
    if (candidate.length <= maxLen) {
      current = candidate;
    } else {
      if (current) chunks.push(current);
      current = sentence;
    }
  }
  if (current) chunks.push(current);
  return chunks.filter(Boolean);
}

// --- Sec-MS-GEC v2 token (required by the Edge Read Aloud endpoint) ---------

const EDGE_COPYRIGHT = "Copyright (C) Microsoft Corporation. All rights reserved.";
const SWAP_FIRST_WORD = { swappedWord: 0xef0569fb, swappedSum: 0x76f50f34, swappedProduct: 0xc3efea97 };
const SWAP_SECOND_WORD = { swappedWord: 0xc31713db, swappedSum: 0x1881ce3c, swappedProduct: 0x35bd1ec9 };
const MIX_FIRST_WORD = [0xcf98b111, 0x87085b9f, 0x12ceb96d, 0x257e1d83];
const MIX_SECOND_WORD = [0xa27416f5, 0xd38396ff, 0x7c932b89, 0xbfa49f69];

function swapHalves(value: number): number {
  return ((value << 16) | (value >>> 16)) >>> 0;
}

function swapTerm(
  word: number,
  key: number,
  multipliers: { swappedWord: number; swappedSum: number; swappedProduct: number },
): number {
  const sum = Math.imul(word, key) + Math.imul(swapHalves(word), multipliers.swappedWord);
  const product = Math.imul(swapHalves(sum), multipliers.swappedSum) >>> 0;
  return (Math.imul(swapHalves(product), multipliers.swappedProduct) + product) >>> 0;
}

function swapAndMultiply(value: number, multipliers: number[]): number {
  let out = value;
  for (const multiplier of multipliers) out = Math.imul(swapHalves(out), multiplier) >>> 0;
  return out;
}

function toUpperHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

function cs64(message: Uint8Array, digest: Uint8Array): Uint8Array {
  const digestView = new DataView(digest.buffer, digest.byteOffset, digest.byteLength);
  const firstKey = (digestView.getUint32(0, true) | 1) >>> 0;
  const secondKey = (digestView.getUint32(4, true) | 1) >>> 0;
  const padded = new Uint8Array(Math.ceil(message.length / 8) * 8);
  padded.set(message);
  const words = new DataView(padded.buffer);
  let swapSum = 0;
  let lastSwap = 0;
  let mix = 0;
  let mixSum = 0;
  for (let offset = 0; offset < padded.length; offset += 8) {
    const firstWord = words.getUint32(offset, true);
    const secondWord = words.getUint32(offset + 4, true);
    const firstSwap = swapTerm(firstWord, firstKey, SWAP_FIRST_WORD);
    lastSwap = swapTerm(secondWord, secondKey, SWAP_SECOND_WORD);
    swapSum = (swapSum + firstSwap + lastSwap) >>> 0;
    mix = swapAndMultiply(Math.imul(mix + firstWord, firstKey), MIX_FIRST_WORD);
    mixSum = (mixSum + mix) >>> 0;
    mix = swapAndMultiply(Math.imul(mix + secondWord, secondKey), MIX_SECOND_WORD);
    mixSum = (mixSum + mix) >>> 0;
  }
  const checksum = new Uint8Array(8);
  const checksumView = new DataView(checksum.buffer);
  checksumView.setUint32(0, lastSwap ^ mix, true);
  checksumView.setUint32(4, swapSum ^ mixSum, true);
  return checksum;
}

export function hashSecMsGecV2(input: string): string {
  const message = new TextEncoder().encode(EDGE_COPYRIGHT + input);
  const digest = new Uint8Array(createHash("sha256").update(message).digest());
  return `${toUpperHex(cs64(message, digest))}-${toUpperHex(digest)}`;
}

export function generateSecMsGec(nowMs = Date.now()): string {
  const ticks = Math.floor(nowMs / 1000) + 11644473600;
  const rounded = ticks - (ticks % 300);
  return hashSecMsGecV2(`${rounded * 10_000_000}${TRUSTED_CLIENT_TOKEN}`);
}

function buildSynthUrl(): string {
  const connectionId = randomUUID();
  const secMsGec = generateSecMsGec();
  return (
    `${WSS_URL}?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}` +
    `&Sec-MS-GEC=${encodeURIComponent(secMsGec)}` +
    `&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}` +
    `&ConnectionId=${connectionId}`
  );
}

function rawDataToBuffer(data: unknown): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data.map((chunk) => Buffer.from(chunk as Uint8Array)));
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return Buffer.from(String(data ?? ""), "utf8");
}

// --- Edge websocket concurrency cap -----------------------------------------

let activeEdgeConnections = 0;
const edgeSlotWaiters: Array<() => void> = [];

function acquireEdgeSlot(): Promise<void> {
  if (activeEdgeConnections < MAX_CONCURRENT_EDGE_CONNECTIONS) {
    activeEdgeConnections += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    edgeSlotWaiters.push(resolve);
  });
}

function releaseEdgeSlot(): void {
  const next = edgeSlotWaiters.shift();
  if (next) {
    // Hand the permit directly to the next waiter.
    next();
    return;
  }
  activeEdgeConnections = Math.max(0, activeEdgeConnections - 1);
}

async function synthesizeChunk(
  text: string,
  voice: TtsVoice,
  prosody: { rate: string; pitch: string; volume: string },
  onAudio?: (payload: Buffer) => void,
): Promise<Buffer> {
  await acquireEdgeSlot();
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      const requestId = randomBytes(16).toString("hex");
      const audioChunks: Buffer[] = [];
      let settled = false;
      let lastText = "";
      let sendTimer: NodeJS.Timeout | undefined;
      const ws = new WebSocket(buildSynthUrl(), {
        headers: { "User-Agent": USER_AGENT, Origin: ORIGIN },
      });

      let timer: NodeJS.Timeout | undefined;
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        if (sendTimer) clearTimeout(sendTimer);
        try {
          ws.removeAllListeners();
          if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.terminate();
        } catch {}
      };
      const finish = (err: Error | null) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err) reject(err);
        else resolve(Buffer.concat(audioChunks));
      };
      const resetTimer = () => {
        if (settled) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          finish(new Error("Neural voice synthesis timed out."));
        }, SYNTHESIS_TIMEOUT_MS);
      };
      resetTimer();

      ws.on("open", () => {
        const config =
          `Content-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
          JSON.stringify({
            context: {
              synthesis: {
                audio: {
                  metadataoptions: { sentenceBoundaryEnabled: "false", wordBoundaryEnabled: "false" },
                  outputFormat: OUTPUT_FORMAT,
                },
              },
            },
          });
        ws.send(config);
        // Let the service process the config frame before sending the SSML request.
        sendTimer = setTimeout(() => {
          sendTimer = undefined;
          if (settled || ws.readyState !== WebSocket.OPEN) return;
          const ssml = buildTtsSsml(text, voice, prosody);
          ws.send(
            `X-RequestId:${requestId}\r\nContent-Type:application/ssml+xml\r\nPath:ssml\r\n\r\n${ssml}`,
          );
        }, 15);
      });

      ws.on("message", (data, isBinary) => {
        resetTimer();
        const buf = rawDataToBuffer(data);
        if (!isBinary) {
          const message = buf.toString("utf8");
          lastText = message.slice(0, 400);
          if (message.includes("Path:turn.end")) {
            finish(audioChunks.length ? null : new Error("Neural voice returned no audio."));
          }
          return;
        }
        if (buf.length < 2) return;
        const headerLength = buf.readUInt16BE(0);
        if (2 + headerLength > buf.length) return;
        const header = buf.subarray(2, 2 + headerLength).toString("utf8");
        const idMatch = /X-RequestId:([^\r\n]+)/i.exec(header);
        if (idMatch && idMatch[1].trim().toLowerCase() !== requestId.toLowerCase()) return;
        if (!header.includes("Path:audio")) return;
        const payload = buf.subarray(2 + headerLength);
        if (payload.length) {
          audioChunks.push(payload);
          onAudio?.(payload);
        }
      });

      ws.on("error", (err) => {
        finish(new Error(`Neural voice connection failed: ${err.message}`));
      });

      ws.on("close", (code, reason) => {
        if (settled) return;
        if (audioChunks.length && code === 1000) {
          finish(null);
        } else {
          const detail = lastText || reason?.toString() || `socket closed (${code})`;
          finish(new Error(`Neural voice connection closed: ${detail}`));
        }
      });
    });
  } finally {
    releaseEdgeSlot();
  }
}

function cacheKeyForChunk(
  voiceId: string,
  rate: number,
  pitch: number,
  volume: number,
  text: string,
): string {
  return createHash("sha256")
    .update(JSON.stringify([voiceId, rate, pitch, volume, text]))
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

export type SpeechStreamEvent =
  | { type: "start"; total: number; voice: string }
  | { type: "chunk"; index: number }
  | { type: "audio"; index: number; data: string }
  | { type: "chunk-done"; index: number }
  | { type: "chunk-error"; index: number; message: string }
  | { type: "done" };

type SpeechChunkHooks = {
  onStart?: (total: number, voice: TtsVoice) => void;
  onChunkStart?: (index: number) => void;
  onAudio?: (index: number, audio: Buffer) => void;
  onChunkDone?: (index: number) => void;
  onChunkError?: (index: number, error: Error) => void;
};

type SpeechPlan = {
  voice: TtsVoice;
  chunks: string[];
  rate: number;
  pitch: number;
  volume: number;
  prosody: { rate: string; pitch: string; volume: string };
};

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
  onAudio: (payload: Buffer) => void,
): Promise<Buffer> {
  const chunk = plan.chunks[index] ?? "";
  const key = cacheKeyForChunk(plan.voice.id, plan.rate, plan.pitch, plan.volume, chunk);
  const cached = readCache(key);
  if (cached) {
    onAudio(cached);
    return cached;
  }
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= SYNTHESIS_ATTEMPTS; attempt += 1) {
    let emittedAny = false;
    try {
      const audio = await synthesizeChunk(chunk, plan.voice, plan.prosody, (payload) => {
        emittedAny = true;
        onAudio(payload);
      });
      writeCache(key, audio);
      return audio;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      // Audio frames were already forwarded to the listener. Retrying would
      // repeat the prefix, so surface the error instead.
      if (emittedAny) throw lastError;
      if (attempt < SYNTHESIS_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * attempt));
      }
    }
  }
  throw lastError ?? new Error("Neural voice synthesis failed.");
}

/**
 * Synthesize every text chunk with a small worker pool, invoking hooks in
 * strict chunk order so callers can stream partial audio as it arrives without
 * ever seeing chunk 2 before chunk 1.
 */
async function runSpeechChunks(options: TtsOptions, hooks: SpeechChunkHooks): Promise<void> {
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
      const index = cursor;
      cursor += 1;
      if (index >= total) return;
      enqueue(index, () => hooks.onChunkStart?.(index));
      try {
        await synthesizeChunkCached(plan, index, (audio) => {
          enqueue(index, () => hooks.onAudio?.(index, audio));
        });
        enqueue(index, () => hooks.onChunkDone?.(index), true);
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        enqueue(index, () => hooks.onChunkError?.(index, error), true);
      }
    }
  };

  const workerCount = Math.min(SPEECH_CHUNK_CONCURRENCY, total);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  flush();
}

/** Synthesize text to an MP3 buffer with a curated free neural voice. */
export async function synthesizeSpeech(options: TtsOptions): Promise<Buffer> {
  const parts: Buffer[] = [];
  let failure: Error | null = null;
  await runSpeechChunks(options, {
    onAudio: (_index, audio) => {
      parts.push(audio);
    },
    onChunkError: (_index, error) => {
      if (!failure) failure = error;
    },
  });
  if (failure) throw failure;
  const audio = Buffer.concat(parts);
  if (!audio.length) throw new Error("Neural voice returned no audio.");
  return audio;
}

/**
 * Stream synthesized MP3 audio as ordered NDJSON events. Partial Edge audio
 * frames are emitted as soon as they arrive so clients can start playback
 * before the whole reply has finished synthesizing.
 */
export async function synthesizeSpeechStream(
  options: TtsOptions,
  emit: (event: SpeechStreamEvent) => void,
): Promise<void> {
  await runSpeechChunks(options, {
    onStart: (total, voice) => emit({ type: "start", total, voice: voice.id }),
    onChunkStart: (index) => emit({ type: "chunk", index }),
    onAudio: (index, audio) => emit({ type: "audio", index, data: audio.toString("base64") }),
    onChunkDone: (index) => emit({ type: "chunk-done", index }),
    onChunkError: (index, error) =>
      emit({ type: "chunk-error", index, message: error.message }),
  });
  emit({ type: "done" });
}

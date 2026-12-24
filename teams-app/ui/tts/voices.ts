/**
 * Curated neural voices exposed to the UI.
 *
 * The IDs are stable storage keys kept for compatibility with saved member
 * settings; the self-hosted Kokoro service maps each one to a Kokoro voice
 * (see kokoro-tts.ts).
 */

export type TtsGender = "female" | "male";

export type TtsVoice = {
  id: string;
  name: string;
  gender: TtsGender;
  locale: string;
  description: string;
  /** Backend-specific voice id (e.g. Kokoro's "af_heart") shown in the UI. */
  providerVoiceId?: string;
};

export type TtsOptions = {
  text: string;
  voice: string;
  rate?: number;
  pitch?: number;
  volume?: number;
};

/**
 * Top 5 female and top 5 male neural voices. Keep in sync with
 * MEMBER_VOICE_NEURAL in ui/client/app/19-member-voice.js.
 */
export const TTS_VOICES: readonly TtsVoice[] = [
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

const TTS_VOICE_MAP = new Map(TTS_VOICES.map((voice) => [voice.id, voice]));
const TTS_VOICE_ID_RE = /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z0-9]+Neural$/;

/** Resolve "edge:<id>" or a bare voice id against the curated list (null if unknown). */
export function resolveTtsVoice(raw: unknown): TtsVoice | null {
  const value = String(raw ?? "").trim();
  if (!value) return null;
  const id = value.startsWith("edge:") ? value.slice("edge:".length) : value;
  const curated = TTS_VOICE_MAP.get(id);
  if (curated) return curated;
  // Still allow other valid Microsoft neural voice ids, but never arbitrary strings.
  if (!TTS_VOICE_ID_RE.test(id)) return null;
  return {
    id,
    name: id,
    gender: "female",
    locale: id.split("-").slice(0, 2).join("-"),
    description: "",
  };
}

export function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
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

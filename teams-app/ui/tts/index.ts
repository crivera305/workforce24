import * as kokoroTts from "./kokoro-tts.js";
import {
  TTS_VOICES,
  resolveTtsVoice,
  type TtsOptions,
  type TtsVoice,
} from "./voices.js";
import type { SpeechStreamEvent } from "./speech-pipeline.js";

export type { TtsGender, TtsOptions, TtsVoice } from "./voices.js";
export type { SpeechStreamEvent } from "./speech-pipeline.js";
export { TTS_VOICES, resolveTtsVoice };

/**
 * Neural TTS is served exclusively by the self-hosted Kokoro sidecar.
 * See kokoro-tts.ts and tts/server.py.
 */
export function ttsProviderName(): string {
  return "kokoro-neural";
}

export function listTtsVoices(): readonly TtsVoice[] {
  return TTS_VOICES.map((voice) => ({
    ...voice,
    providerVoiceId: kokoroTts.kokoroVoiceId(voice.id),
  }));
}

export function ttsProviderInfo(): {
  provider: string;
  providerLabel: string;
  free: boolean;
  voices: readonly TtsVoice[];
} {
  return {
    provider: ttsProviderName(),
    providerLabel: "Kokoro",
    free: true,
    voices: listTtsVoices(),
  };
}

export async function synthesizeSpeech(options: TtsOptions): Promise<Buffer> {
  return kokoroTts.synthesizeSpeech(options);
}

export async function synthesizeSpeechStream(
  options: TtsOptions,
  emit: (event: SpeechStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  return kokoroTts.synthesizeSpeechStream(options, emit, signal);
}

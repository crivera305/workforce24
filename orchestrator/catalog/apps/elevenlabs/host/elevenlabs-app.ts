import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isAppEnabled, resolveSecret } from "../../../../bot/lib/team-settings.js";
import { ensureMemberLayout, memberWorkspaceDir } from "../../../../bot/lib/paths.js";

export const ELEVENLABS_APP_ID = "elevenlabs";

export type ElevenLabsVoiceAgentSettings = {
  /** Greeting spoken when the call connects. */
  first_message: string;
  /** Persona and instructions for the voice agent. */
  system_prompt: string;
  /** Primary spoken language (ISO 639-1, e.g. "en", "es"). */
  language: string;
  /** Conversational LLM model id. */
  llm: string;
  /** Sampling temperature (0 to 1). */
  temperature: number;
  /** Max tokens per reply (-1 for unlimited). */
  max_tokens: number;
  /** TTS model id. */
  tts_model_id: string;
  /** Voice stability (0 to 1). */
  stability: number;
  /** Voice similarity boost (0 to 1). */
  similarity_boost: number;
  /** Speaking speed multiplier (0.7 to 1.2). */
  speed: number;
  /** Seconds of silence before agent re-prompts. */
  turn_timeout: number;
  /** Maximum call duration in seconds. */
  max_duration_seconds: number;
  /** Allow the caller to interrupt the agent while speaking. */
  interruptions_enabled: boolean;
  /** Allow the agent to end the call automatically. */
  end_call_enabled: boolean;
  /** Record call audio in ElevenLabs. */
  record_calls: boolean;
  /** Automatically ensure a recording disclosure is spoken in first_message when record_calls is true. */
  recording_disclosure_enabled: boolean;
  /** Disclosure sentence spoken when call recording is enabled for this member. */
  recording_disclosure_text: string;
};

export const DEFAULT_RECORDING_DISCLOSURE_TEXT =
  "This call may be recorded for quality and support tracking.";

export const DEFAULT_ELEVENLABS_AGENT_SETTINGS: ElevenLabsVoiceAgentSettings = {
  first_message: "",
  system_prompt: "",
  language: "en",
  llm: "gpt-4o-mini",
  temperature: 0.5,
  max_tokens: -1,
  tts_model_id: "eleven_turbo_v2",
  stability: 0.5,
  similarity_boost: 0.8,
  speed: 1.0,
  turn_timeout: 7,
  max_duration_seconds: 600,
  interruptions_enabled: true,
  end_call_enabled: true,
  record_calls: false,
  recording_disclosure_enabled: true,
  recording_disclosure_text: DEFAULT_RECORDING_DISCLOSURE_TEXT,
};

type StoredMemberElevenLabs = {
  agent_id?: string;
  agent_phone_number_id?: string;
  voice_id?: string;
  settings?: Partial<ElevenLabsVoiceAgentSettings>;
};

export type MemberElevenLabsPublicSettings = {
  configured: boolean;
  apiKeyConfigured: boolean;
  agent_id: string;
  agent_phone_number_id: string;
  voice_id: string;
  settings: ElevenLabsVoiceAgentSettings;
};

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(Math.max(n, min), max));
}

export function normalizeElevenLabsAgentSettings(
  input?: Partial<ElevenLabsVoiceAgentSettings> | null,
  base: ElevenLabsVoiceAgentSettings = DEFAULT_ELEVENLABS_AGENT_SETTINGS,
): ElevenLabsVoiceAgentSettings {
  const s = input && typeof input === "object" ? input : {};
  return {
    first_message:
      typeof s.first_message === "string" ? s.first_message.trim() : base.first_message,
    system_prompt:
      typeof s.system_prompt === "string" ? s.system_prompt.trim() : base.system_prompt,
    language:
      typeof s.language === "string" && s.language.trim()
        ? s.language.trim().toLowerCase()
        : base.language,
    llm: typeof s.llm === "string" && s.llm.trim() ? s.llm.trim() : base.llm,
    temperature:
      s.temperature !== undefined
        ? Number(clampNumber(s.temperature, base.temperature, 0, 1).toFixed(2))
        : base.temperature,
    max_tokens:
      s.max_tokens !== undefined
        ? Number(s.max_tokens) === -1
          ? -1
          : clampInt(s.max_tokens, base.max_tokens, 16, 8192)
        : base.max_tokens,
    tts_model_id:
      typeof s.tts_model_id === "string" && s.tts_model_id.trim()
        ? s.tts_model_id.trim()
        : base.tts_model_id,
    stability:
      s.stability !== undefined
        ? Number(clampNumber(s.stability, base.stability, 0, 1).toFixed(2))
        : base.stability,
    similarity_boost:
      s.similarity_boost !== undefined
        ? Number(clampNumber(s.similarity_boost, base.similarity_boost, 0, 1).toFixed(2))
        : base.similarity_boost,
    speed:
      s.speed !== undefined
        ? Number(clampNumber(s.speed, base.speed, 0.7, 1.2).toFixed(2))
        : base.speed,
    turn_timeout:
      s.turn_timeout !== undefined
        ? clampInt(s.turn_timeout, base.turn_timeout, 1, 60)
        : base.turn_timeout,
    max_duration_seconds:
      s.max_duration_seconds !== undefined
        ? clampInt(s.max_duration_seconds, base.max_duration_seconds, 30, 7200)
        : base.max_duration_seconds,
    interruptions_enabled:
      typeof s.interruptions_enabled === "boolean"
        ? s.interruptions_enabled
        : base.interruptions_enabled,
    end_call_enabled:
      typeof s.end_call_enabled === "boolean" ? s.end_call_enabled : base.end_call_enabled,
    record_calls: typeof s.record_calls === "boolean" ? s.record_calls : base.record_calls,
    recording_disclosure_enabled:
      typeof s.recording_disclosure_enabled === "boolean"
        ? s.recording_disclosure_enabled
        : base.recording_disclosure_enabled,
    recording_disclosure_text:
      typeof s.recording_disclosure_text === "string" && s.recording_disclosure_text.trim()
        ? s.recording_disclosure_text.trim()
        : base.recording_disclosure_text || DEFAULT_RECORDING_DISCLOSURE_TEXT,
  };
}

/**
 * Ensures the opening greeting contains the member's recording disclosure whenever
 * `record_calls` and `recording_disclosure_enabled` are both enabled.
 * Leaves greetings untouched when recording is disabled or disclosure is already present.
 */
export function applyRecordingDisclosureToGreeting(
  firstMessage: string,
  settings: Pick<
    ElevenLabsVoiceAgentSettings,
    "record_calls" | "recording_disclosure_enabled" | "recording_disclosure_text"
  >,
): string {
  const greeting = String(firstMessage || "").trim();
  if (!settings.record_calls || !settings.recording_disclosure_enabled) {
    return greeting;
  }
  const disclosure = String(
    settings.recording_disclosure_text || DEFAULT_RECORDING_DISCLOSURE_TEXT,
  ).trim();
  if (!disclosure) return greeting;
  if (!greeting) return disclosure;
  if (/\b(record(?:ed|ing)?|monitored)\b/i.test(greeting)) {
    return greeting;
  }
  const needsPunctuation = !/[.!?]$/.test(greeting);
  return `${greeting}${needsPunctuation ? "." : ""} ${disclosure}`;
}

function memberElevenLabsConfigPath(memberId: string): string {
  ensureMemberLayout(memberId);
  return join(dirname(memberWorkspaceDir(memberId)), "elevenlabs.json");
}

function readMemberElevenLabsRecord(memberId?: string): StoredMemberElevenLabs | null {
  if (!memberId) return null;
  const path = memberElevenLabsConfigPath(memberId);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as StoredMemberElevenLabs;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writeMemberElevenLabsRecord(memberId: string, rec: StoredMemberElevenLabs): void {
  const path = memberElevenLabsConfigPath(memberId);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(rec, null, 2) + "\n", { mode: 0o600 });
}

export function readMemberElevenLabsPublicSettings(
  memberId: string,
): MemberElevenLabsPublicSettings {
  const rec = readMemberElevenLabsRecord(memberId);
  const apiKeyConfigured = Boolean((resolveSecret("ELEVENLABS_API_KEY") ?? "").trim());
  const agent_id = (rec?.agent_id ?? "").trim();
  const agent_phone_number_id = (rec?.agent_phone_number_id ?? "").trim();
  const voice_id = (rec?.voice_id ?? "").trim();
  const settings = normalizeElevenLabsAgentSettings(rec?.settings);
  return {
    apiKeyConfigured,
    agent_id,
    agent_phone_number_id,
    voice_id,
    settings,
    configured: apiKeyConfigured && Boolean(agent_id || voice_id),
  };
}

export function saveMemberElevenLabsSettings(
  memberId: string,
  input: {
    agent_id?: string;
    agent_phone_number_id?: string;
    voice_id?: string;
    settings?: Partial<ElevenLabsVoiceAgentSettings>;
  },
): MemberElevenLabsPublicSettings {
  const existing = readMemberElevenLabsRecord(memberId) ?? {};
  const existingSettings = normalizeElevenLabsAgentSettings(existing.settings);
  const nextSettings = input.settings
    ? normalizeElevenLabsAgentSettings(input.settings, existingSettings)
    : existingSettings;

  const next: StoredMemberElevenLabs = {
    agent_id:
      input.agent_id !== undefined ? String(input.agent_id).trim() : (existing.agent_id ?? ""),
    agent_phone_number_id:
      input.agent_phone_number_id !== undefined
        ? String(input.agent_phone_number_id).trim()
        : (existing.agent_phone_number_id ?? ""),
    voice_id:
      input.voice_id !== undefined ? String(input.voice_id).trim() : (existing.voice_id ?? ""),
    settings: nextSettings,
  };
  writeMemberElevenLabsRecord(memberId, next);
  return readMemberElevenLabsPublicSettings(memberId);
}

export function resolveMemberElevenLabsAgentId(
  memberId?: string,
  override?: string | null,
): string {
  const fromArg = (override ?? "").trim();
  if (fromArg) return fromArg;
  if (memberId) {
    const rec = readMemberElevenLabsRecord(memberId);
    if (rec?.agent_id?.trim()) return rec.agent_id.trim();
  }
  return (process.env.ELEVENLABS_AGENT_ID ?? "").trim();
}

export function resolveMemberElevenLabsPhoneNumberId(
  memberId?: string,
  override?: string | null,
): string {
  const fromArg = (override ?? "").trim();
  if (fromArg) return fromArg;
  if (memberId) {
    const rec = readMemberElevenLabsRecord(memberId);
    if (rec?.agent_phone_number_id?.trim()) return rec.agent_phone_number_id.trim();
  }
  return (process.env.ELEVENLABS_AGENT_PHONE_NUMBER_ID ?? "").trim();
}

export function resolveMemberElevenLabsVoiceId(
  memberId?: string,
  override?: string | null,
): string {
  const fromArg = (override ?? "").trim();
  if (fromArg) return fromArg;
  if (memberId) {
    const rec = readMemberElevenLabsRecord(memberId);
    if (rec?.voice_id?.trim()) return rec.voice_id.trim();
  }
  return (process.env.ELEVENLABS_VOICE_ID ?? "").trim();
}

export function resolveMemberElevenLabsVoiceSettings(
  memberId?: string,
): ElevenLabsVoiceAgentSettings {
  if (!memberId) return { ...DEFAULT_ELEVENLABS_AGENT_SETTINGS };
  const rec = readMemberElevenLabsRecord(memberId);
  return normalizeElevenLabsAgentSettings(rec?.settings);
}

export function isElevenLabsReady(memberId?: string): boolean {
  const apiKey = Boolean((resolveSecret("ELEVENLABS_API_KEY") ?? "").trim());
  if (!isAppEnabled(ELEVENLABS_APP_ID) || !apiKey) return false;
  if (!memberId) return true;
  return Boolean(
    resolveMemberElevenLabsAgentId(memberId) || resolveMemberElevenLabsVoiceId(memberId),
  );
}

// 19-member-voice.js — Per-member chat voice replies: state/constants, playback entry points, and DOM bindings.
// Voice catalog/settings live in 19v1, playback engines in 19v2, and summary/TL;DR helpers in 19v3.

const MEMBER_VOICE_DEFAULTS = {
  enabled: false,
  auto_speak: true,
  voice_uri: "",
  voice_name: "",
  lang: "en-US",
  rate: 1,
  pitch: 1,
  volume: 1,
};

// Fallback list of curated free neural voices synthesized by the server
// (/api/tts). The active provider and its voices are loaded from
// /api/tts/voices (self-hosted Kokoro); this list keeps the picker usable
// before that request resolves. Keep in sync with TTS_VOICES in
// ui/tts/voices.ts.
const MEMBER_VOICE_NEURAL = [
  { id: "en-US-AvaMultilingualNeural", name: "Ava", gender: "female", locale: "en-US" },
  { id: "en-US-EmmaMultilingualNeural", name: "Emma", gender: "female", locale: "en-US" },
  { id: "en-US-AriaNeural", name: "Aria", gender: "female", locale: "en-US" },
  { id: "en-US-JennyNeural", name: "Jenny", gender: "female", locale: "en-US" },
  { id: "en-US-MichelleNeural", name: "Michelle", gender: "female", locale: "en-US" },
  { id: "en-US-AndrewMultilingualNeural", name: "Andrew", gender: "male", locale: "en-US" },
  { id: "en-US-BrianMultilingualNeural", name: "Brian", gender: "male", locale: "en-US" },
  { id: "en-US-GuyNeural", name: "Guy", gender: "male", locale: "en-US" },
  { id: "en-US-ChristopherNeural", name: "Christopher", gender: "male", locale: "en-US" },
  { id: "en-US-EricNeural", name: "Eric", gender: "male", locale: "en-US" },
];
const MEMBER_VOICE_NEURAL_PREFIX = "edge:";

// Curated, natural-sounding free voices ordered best-first per gender. We only
// offer the best available 5 female and best available 5 male voices — novelty
// / robotic system voices (Zarvox, Bad News, Bubbles, Fred, Albert, …) are
// never shown. Covers Chrome Google voices, Edge Microsoft Natural voices, and
// macOS/iOS Enhanced/Premium/Siri voices.
const MEMBER_VOICE_CURATED = {
  female: [
    "microsoft aria online (natural)",
    "google us english",
    "samantha",
    "ava (premium)",
    "zoe (premium)",
    "microsoft jenny online (natural)",
    "microsoft emma online (natural)",
    "microsoft ava online (natural)",
    "microsoft michelle online (natural)",
    "microsoft sonia online (natural)",
    "microsoft libby online (natural)",
    "microsoft natasha online (natural)",
    "google uk english female",
    "serena",
    "karen",
    "moira",
    "tessa",
    "kate",
    "allison",
    "susan",
    "victoria",
    "zoe",
    "ava",
    "kathy",
    "shelley",
  ],
  male: [
    "microsoft guy online (natural)",
    "microsoft andrew online (natural)",
    "microsoft brian online (natural)",
    "microsoft christopher online (natural)",
    "microsoft eric online (natural)",
    "google uk english male",
    "daniel",
    "alex",
    "tom",
    "oliver",
    "arthur",
    "aaron",
    "gordon",
    "rishi",
    "microsoft roger online (natural)",
    "microsoft steffan online (natural)",
    "microsoft thomas online (natural)",
    "microsoft ryan online (natural)",
    "microsoft william online (natural)",
    "microsoft james online (natural)",
    "eddy (english",
    "reed (english",
    "rocko (english",
  ],
};

const MEMBER_VOICE_EXCLUDED = new Set([
  "albert",
  "bad news",
  "bahh",
  "bells",
  "boing",
  "bubbles",
  "cellos",
  "flo",
  "fred",
  "grandma",
  "grandpa",
  "jester",
  "junior",
  "organ",
  "princess",
  "ralph",
  "sandy",
  "superstar",
  "tramp",
  "trinoids",
  "whisper",
  "wobble",
  "zarvox",
]);

const memberVoiceState = {
  voices: [],
  loaded: false,
  speakingKey: null,
  activeMemberId: null,
  speakSeq: 0,
  activeAudio: null,
  activeAudioUrl: null,
  activeAbort: null,
  provider: "",
  providerLabel: "",
  neuralVoices: [],
  providerLoaded: false,
};

function memberVoiceSpeak(config, rawText, opts = {}) {
  const storedTldr =
    typeof opts.tldr === "string" ? memberVoiceCleanSpokenTldr(opts.tldr) : "";
  const speechText =
    storedTldr || memberVoiceSpeechText(rawText, { summarizeLong: opts.summarizeLong });
  const speakable = memberVoiceMarkdownToSpeech(speechText);
  if (!speakable) return false;
  const key = opts.key || null;
  if (key && memberVoiceState.speakingKey === key) {
    memberVoiceStop();
    return false;
  }
  // Stop whatever is currently playing, then start the new utterance.
  memberVoiceState.speakSeq += 1;
  memberVoiceCancelActivePlayback();
  memberVoiceSetSpeakingUi(null);

  const resolved = memberVoiceResolve(config);
  if (resolved?.engine === "edge") {
    return memberVoiceSpeakNeural(config, speakable, resolved, key);
  }
  return memberVoiceSpeakBrowser(config, speakable, key);
}

function memberVoiceSpeakMessageAt(idx) {
  const messages = Array.isArray(memberChatMessagesCache) ? memberChatMessagesCache : [];
  const msg = messages[idx];
  if (!msg || msg.role !== "assistant") return;
  const member = memberVoiceActiveMember();
  const config = memberVoiceConfigFor(member);
  const key = `msg:${idx}`;
  memberVoiceSpeak(config, msg.content, { key, tldr: memberVoiceMessageTldr(msg) });
}

function memberVoiceMaybeAutoSpeakReply(memberId, messages) {
  if (!activeMemberId || (memberId && memberId !== activeMemberId)) return;
  const member = memberVoiceActiveMember();
  const config = memberVoiceConfigFor(member);
  if (!config.enabled || !config.auto_speak) return;
  const list = Array.isArray(messages) ? messages : memberChatMessagesCache;
  if (!Array.isArray(list) || !list.length) return;
  let idx = -1;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i]?.role === "assistant") {
      idx = i;
      break;
    }
  }
  if (idx < 0) return;
  const msg = list[idx];
  if (!String(msg?.content || "").trim()) return;
  memberVoiceSpeak(config, msg.content, { key: `msg:${idx}`, tldr: memberVoiceMessageTldr(msg) });
}

function memberVoicePreview() {
  const member = memberVoiceActiveMember();
  const config = memberVoiceReadFormConfig();
  const name = member?.name || activeMemberName || "this member";
  const sample = `Hi, I'm ${name}. This is how my chat replies will sound.`;
  memberVoiceSpeak({ ...config, enabled: true }, sample, { key: "preview" });
}

document.getElementById("chat-messages")?.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const btn = target?.closest(".chat-speak-btn");
  if (!btn) return;
  const idx = Number(btn.dataset.speakIdx);
  if (!Number.isInteger(idx) || idx < 0) return;
  memberVoiceSpeakMessageAt(idx);
});

document.getElementById("settings-voice-rate")?.addEventListener("input", memberVoiceUpdateRangeLabels);
document.getElementById("settings-voice-pitch")?.addEventListener("input", memberVoiceUpdateRangeLabels);
document.getElementById("settings-voice-volume")?.addEventListener("input", memberVoiceUpdateRangeLabels);
document.getElementById("settings-voice-select")?.addEventListener("change", (event) => {
  const select = event.currentTarget;
  const option = select?.selectedOptions?.[0];
  const lang = option?.dataset?.voiceLang || "";
  const langInput = document.getElementById("settings-voice-lang");
  if (lang && langInput && langInput.value.trim() !== lang) {
    langInput.value = lang;
  }
  const hint = document.getElementById("settings-voice-hint");
  if (hint) {
    const best = memberVoicePick(memberVoiceReadFormConfig());
    if (best) {
      hint.textContent =
        best.engine === "edge"
          ? `Selected ${memberVoiceProviderLabel()} voice: ${best.name} (${best.lang}) — clear, natural speech.`
          : `Selected browser voice: ${best.name} (${best.lang}) — offline fallback.`;
    }
  }
});
document.getElementById("settings-voice-preview")?.addEventListener("click", memberVoicePreview);
document.getElementById("settings-voice-auto")?.addEventListener("change", () => {
  const autoEl = document.getElementById("settings-voice-auto");
  const enabledEl = document.getElementById("settings-voice-enabled");
  if (autoEl?.checked && enabledEl && !enabledEl.checked) enabledEl.checked = true;
});

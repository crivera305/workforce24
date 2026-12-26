// 19-member-voice.js — Per-member chat voice replies with free neural voices
// (server-synthesized, studio quality) and the browser Web Speech API fallback.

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

function memberVoiceSupported() {
  return (
    typeof window !== "undefined" &&
    !!window.speechSynthesis &&
    typeof window.SpeechSynthesisUtterance !== "undefined"
  );
}

function memberVoiceClamp(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function memberVoiceConfigFor(member) {
  const raw = member?.voice && typeof member.voice === "object" ? member.voice : {};
  return {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : MEMBER_VOICE_DEFAULTS.enabled,
    auto_speak:
      typeof raw.auto_speak === "boolean" ? raw.auto_speak : MEMBER_VOICE_DEFAULTS.auto_speak,
    voice_uri: typeof raw.voice_uri === "string" ? raw.voice_uri : "",
    voice_name: typeof raw.voice_name === "string" ? raw.voice_name : "",
    lang: typeof raw.lang === "string" && raw.lang.trim() ? raw.lang.trim() : MEMBER_VOICE_DEFAULTS.lang,
    rate: memberVoiceClamp(raw.rate, MEMBER_VOICE_DEFAULTS.rate, 0.5, 2),
    pitch: memberVoiceClamp(raw.pitch, MEMBER_VOICE_DEFAULTS.pitch, 0, 2),
    volume: memberVoiceClamp(raw.volume, MEMBER_VOICE_DEFAULTS.volume, 0, 1),
  };
}

function memberVoiceActiveMember() {
  if (memberDetailCache?.member && memberDetailCache.member.id === activeMemberId) {
    return memberDetailCache.member;
  }
  if (Array.isArray(state?.members)) {
    return state.members.find((m) => m.id === activeMemberId) || null;
  }
  return null;
}

function memberVoiceLangKey(value) {
  return String(value || "").trim().toLowerCase().replace(/_/g, "-");
}

function memberVoiceNameKey(voice) {
  return String(voice?.name || "").trim().toLowerCase();
}

/** Curated gender + best-first rank for a browser voice (null if not top-tier). */
function memberVoiceCuration(voice) {
  const name = memberVoiceNameKey(voice);
  if (!name || MEMBER_VOICE_EXCLUDED.has(name)) return null;
  // Skip novelty / robotic voices even when a platform adds new ones.
  if (/\b(bad news|bahh|bells|boing|bubbles|cellos|jester|organ|superstar|trinoids|whisper|wobble|zarvox)\b/.test(name)) {
    return null;
  }
  for (const gender of ["female", "male"]) {
    const list = MEMBER_VOICE_CURATED[gender];
    const rank = list.findIndex((n) => name === n || name.startsWith(n));
    if (rank >= 0) {
      let score = 300 - rank;
      if (name.includes("natural")) score += 60;
      if (name.includes("premium")) score += 50;
      if (name.includes("enhanced")) score += 40;
      if (name.includes("siri")) score += 35;
      if (name.includes("google")) score += 30;
      return { gender, rank, score };
    }
  }
  return null;
}

function memberVoiceScore(voice) {
  const curated = memberVoiceCuration(voice);
  if (curated) return curated.score;
  return 0;
}

/**
 * Keep only genuinely natural browser voices in the picker. Compact OS
 * voices (macOS Daniel/Rishi/Moira/Tessa/Eddy/Reed/Rocko, etc.) sound robotic,
 * so they are hidden — Samantha and Karen, Siri/Premium/Enhanced voices,
 * online/natural Google/Edge voices pass.
 */
function memberVoiceBrowserIsGood(voice) {
  const name = memberVoiceNameKey(voice);
  if (!name) return false;
  if (
    name === "samantha" ||
    name === "karen" ||
    name.startsWith("samantha (") ||
    name.startsWith("karen (")
  ) {
    return true;
  }
  if (voice?.localService === false) return true;
  return /\b(natural|premium|enhanced|siri|google)\b/.test(name);
}

function memberVoiceTtsVoicesUrl() {
  if (typeof activeTeamId !== "undefined" && activeTeamId) {
    return `/api/team/${encodeURIComponent(activeTeamId)}/tts/voices`;
  }
  return "/api/tts/voices";
}

function memberVoiceProviderLabel() {
  if (memberVoiceState.providerLabel) return memberVoiceState.providerLabel;
  const provider = String(memberVoiceState.provider || "").toLowerCase();
  if (provider.includes("kokoro")) return "Kokoro";
  return "Neural";
}

function memberVoiceNeuralList() {
  return Array.isArray(memberVoiceState.neuralVoices) && memberVoiceState.neuralVoices.length
    ? memberVoiceState.neuralVoices
    : MEMBER_VOICE_NEURAL;
}

function memberVoiceLoadProviderInfo() {
  if (typeof fetch !== "function" || memberVoiceState.providerLoaded) {
    return Promise.resolve();
  }
  memberVoiceState.providerLoaded = true;
  return fetch(memberVoiceTtsVoicesUrl(), { headers: { accept: "application/json" } })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (!data || typeof data !== "object") {
        memberVoiceState.providerLoaded = false;
        return;
      }
      if (typeof data.provider === "string" && data.provider.trim()) {
        memberVoiceState.provider = data.provider.trim();
      }
      if (typeof data.providerLabel === "string" && data.providerLabel.trim()) {
        memberVoiceState.providerLabel = data.providerLabel.trim();
      }
      if (Array.isArray(data.voices) && data.voices.length) {
        memberVoiceState.neuralVoices = data.voices.filter(
          (voice) => voice && typeof voice.id === "string" && typeof voice.name === "string",
        );
      }
      // Re-render the picker with the active provider's labels/voices.
      if (memberVoiceState.activeMemberId) {
        memberVoicePopulateSelect(memberVoiceReadFormConfig());
      }
    })
    .catch(() => {
      memberVoiceState.providerLoaded = false;
    });
}

function memberVoiceNeuralById(id) {
  return memberVoiceNeuralList().find((voice) => voice.id === id) || null;
}

function memberVoiceNeuralMatchesLang(voice, lang) {
  const want = memberVoiceLangKey(lang || MEMBER_VOICE_DEFAULTS.lang);
  if (!want) return true;
  const got = memberVoiceLangKey(voice?.locale);
  const primary = want.split("-")[0];
  return (
    got === want ||
    got.startsWith(`${want}-`) ||
    want.startsWith(`${got}-`) ||
    (primary && (got === primary || got.startsWith(`${primary}-`)))
  );
}

/** Top 5 curated neural voices for a gender, preferring the configured language. */
function memberVoiceNeuralForGender(gender, lang) {
  const all = memberVoiceNeuralList().filter((voice) => voice.gender === gender);
  const matching = all.filter((voice) => memberVoiceNeuralMatchesLang(voice, lang));
  const rest = all.filter((voice) => !memberVoiceNeuralMatchesLang(voice, lang));
  return [...matching, ...rest].slice(0, 5);
}

function memberVoiceBestNeural(lang) {
  return memberVoiceNeuralForGender("female", lang)[0] || memberVoiceNeuralList()[0] || null;
}

function memberVoiceLoadVoices(force = false) {
  if (!memberVoiceSupported()) return [];
  if (memberVoiceState.loaded && !force) return memberVoiceState.voices;
  try {
    const voices = window.speechSynthesis.getVoices() || [];
    memberVoiceState.voices = [...voices].sort((a, b) => {
      const diff = memberVoiceScore(b) - memberVoiceScore(a);
      if (diff) return diff;
      return String(a.name || "").localeCompare(String(b.name || ""));
    });
    if (memberVoiceState.voices.length) memberVoiceState.loaded = true;
  } catch {
    memberVoiceState.voices = [];
  }
  return memberVoiceState.voices;
}

function memberVoiceMatchesLang(voice, lang) {
  const want = memberVoiceLangKey(lang);
  if (!want) return true;
  const got = memberVoiceLangKey(voice?.lang);
  return got === want || got.startsWith(`${want}-`) || want.startsWith(`${got}-`);
}

/** Top 5 curated voices per gender, preferring the configured language. */
function memberVoiceTopByGender(lang) {
  const voices = memberVoiceLoadVoices();
  const want = memberVoiceLangKey(lang || MEMBER_VOICE_DEFAULTS.lang);
  const primary = want.split("-")[0];
  const groups = { female: [], male: [] };
  for (const voice of voices) {
    const curated = memberVoiceCuration(voice);
    if (!curated) continue;
    if (!memberVoiceBrowserIsGood(voice)) continue;
    const matches = memberVoiceMatchesLang(voice, want);
    const matchesPrimary = primary && memberVoiceMatchesLang(voice, primary);
    groups[curated.gender].push({ voice, curated, matches, matchesPrimary });
  }
  const result = { female: [], male: [] };
  const baseName = (voice) => String(voice?.name || "").toLowerCase().split(" (")[0].trim();
  const rankCmp = (a, b) => {
    const diff = b.curated.score - a.curated.score;
    if (diff) return diff;
    // Same voice in multiple accents: prefer the exact configured language.
    return Number(b.matches) - Number(a.matches);
  };
  for (const gender of ["female", "male"]) {
    // Rank the best-sounding voices first within the language family, so a
    // top-tier accent (e.g. en-GB Daniel) beats a weaker en-US voice. Other
    // languages only fill remaining slots when the family has fewer than 5.
    const all = groups[gender];
    const family = all.filter((x) => x.matches || x.matchesPrimary).sort(rankCmp);
    const rest = all.filter((x) => !x.matches && !x.matchesPrimary).sort(rankCmp);
    const picked = [];
    const seen = new Set();
    for (const entry of [...family, ...rest]) {
      const base = baseName(entry.voice);
      if (seen.has(base)) continue;
      seen.add(base);
      picked.push(entry.voice);
      if (picked.length >= 5) break;
    }
    result[gender] = picked;
  }
  return result;
}

/** Resolve a browser Web Speech voice for the config (null if none exist). */
function memberVoicePickBrowser(config) {
  const voices = memberVoiceLoadVoices();
  const uri = String(config?.voice_uri || "").trim();
  const name = String(config?.voice_name || "").trim().toLowerCase();
  if (uri && !uri.startsWith(MEMBER_VOICE_NEURAL_PREFIX)) {
    const exact = voices.find((v) => String(v.voiceURI || "") === uri);
    if (exact) return exact;
  }
  if (name) {
    const byName = voices.find((v) => String(v.name || "").toLowerCase() === name);
    if (byName) return byName;
  }
  const lang = memberVoiceLangKey(config?.lang || MEMBER_VOICE_DEFAULTS.lang);
  const top = memberVoiceTopByGender(lang);
  const curatedTop = [...top.female, ...top.male].sort(
    (a, b) => memberVoiceScore(b) - memberVoiceScore(a),
  );
  if (curatedTop.length) return curatedTop[0];
  // Fallback for languages/platforms with no curated voice: best language match.
  const matching = voices.filter((v) => memberVoiceMatchesLang(v, lang));
  const pool = matching.length
    ? matching
    : voices.filter((v) => memberVoiceMatchesLang(v, lang.split("-")[0]));
  const candidates = pool.length ? pool : voices;
  if (!candidates.length) return null;
  return [...candidates].sort((a, b) => memberVoiceScore(b) - memberVoiceScore(a))[0] || null;
}

/**
 * Resolve the effective voice for a config: an explicit neural voice
 * ("edge:<id>"), an explicit browser voice, or Auto (best neural voice, then
 * best browser voice).
 */
function memberVoiceResolve(config) {
  const uri = String(config?.voice_uri || "").trim();
  if (uri.startsWith(MEMBER_VOICE_NEURAL_PREFIX)) {
    const neural = memberVoiceNeuralById(uri.slice(MEMBER_VOICE_NEURAL_PREFIX.length));
    if (neural) {
      return { engine: "edge", voiceId: neural.id, name: neural.name, lang: neural.locale };
    }
  }
  if (!uri) {
    const neural = memberVoiceBestNeural(config?.lang);
    if (neural) {
      return { engine: "edge", voiceId: neural.id, name: neural.name, lang: neural.locale };
    }
  }
  const browserVoice = memberVoicePickBrowser(config);
  if (browserVoice) {
    return {
      engine: "browser",
      voice: browserVoice,
      name: browserVoice.name,
      lang: browserVoice.lang || config?.lang || MEMBER_VOICE_DEFAULTS.lang,
    };
  }
  return null;
}

function memberVoicePick(config) {
  const resolved = memberVoiceResolve(config);
  return resolved ? { name: resolved.name, lang: resolved.lang, engine: resolved.engine } : null;
}

function memberVoicePopulateSelect(preferred) {
  const select = document.getElementById("settings-voice-select");
  if (!select) return;
  const voices = memberVoiceLoadVoices();
  const wantUri = String(preferred?.voice_uri || "").trim();
  const wantName = String(preferred?.voice_name || "").trim();
  const wantNameLower = wantName.toLowerCase();
  const lang = preferred?.lang || MEMBER_VOICE_DEFAULTS.lang;

  const providerLabel = memberVoiceProviderLabel();
  const toNeuralOpt = (voice) => {
    const backendVoice =
      voice.providerVoiceId && voice.providerVoiceId !== voice.id
        ? ` (${voice.providerVoiceId})`
        : "";
    return {
      value: `${MEMBER_VOICE_NEURAL_PREFIX}${voice.id}`,
      name: voice.name,
      lang: voice.locale,
      label: `${voice.name} — ${providerLabel}${backendVoice} · ${voice.locale}`,
    };
  };
  const top = memberVoiceTopByGender(lang);
  const toOpt = (voice) => {
    const uri = String(voice.voiceURI || voice.name || "");
    const name = String(voice.name || uri);
    const langTag = String(voice.lang || "");
    const online = voice.localService === false ? " · online" : "";
    return { value: uri, name, lang: langTag, label: `${name} — Browser · ${langTag}${online}` };
  };
  const neuralFemale = memberVoiceNeuralForGender("female", lang).map(toNeuralOpt);
  const neuralMale = memberVoiceNeuralForGender("male", lang).map(toNeuralOpt);
  const female = top.female.map(toOpt);
  const male = top.male.map(toOpt);
  let shown = [...neuralFemale, ...neuralMale, ...female, ...male];

  // If a previously saved voice is still available but no longer among the top
  // picks, keep it selectable so the setting is not silently dropped.
  const savedVoice = wantUri
    ? voices.find((v) => String(v.voiceURI || "") === wantUri)
    : wantNameLower
      ? voices.find((v) => String(v.name || "").toLowerCase() === wantNameLower)
      : null;
  const savedNeural = wantUri.startsWith(MEMBER_VOICE_NEURAL_PREFIX)
    ? memberVoiceNeuralById(wantUri.slice(MEMBER_VOICE_NEURAL_PREFIX.length))
    : null;
  if (savedNeural && !shown.some((o) => o.value === wantUri)) {
    const opt = toNeuralOpt(savedNeural);
    if (savedNeural.gender === "male") neuralMale.push(opt);
    else neuralFemale.push(opt);
    shown.push(opt);
  } else if (
    savedVoice &&
    memberVoiceBrowserIsGood(savedVoice) &&
    !shown.some((o) => o.value === String(savedVoice.voiceURI || savedVoice.name || ""))
  ) {
    const opt = toOpt(savedVoice);
    if (female.length <= male.length) female.push(opt);
    else male.push(opt);
    shown.push(opt);
  }

  const optionsHtml = (list) =>
    list
      .map(
        (o) =>
          `<option value="${escapeHtml(o.value)}" data-voice-name="${escapeHtml(o.name)}" data-voice-lang="${escapeHtml(o.lang)}" data-voice-engine="${o.value.startsWith(MEMBER_VOICE_NEURAL_PREFIX) ? "edge" : "browser"}" data-voice-provider="${escapeHtml(o.value.startsWith(MEMBER_VOICE_NEURAL_PREFIX) ? providerLabel : "Browser")}">${escapeHtml(o.label)}</option>`,
      )
      .join("");

  let selected = "";
  if (wantUri && shown.some((o) => o.value === wantUri)) {
    selected = wantUri;
  } else if (wantNameLower) {
    const byName = shown.find((o) => o.name.toLowerCase() === wantNameLower);
    if (byName) selected = byName.value;
  }

  const bestNeural = memberVoiceBestNeural(lang);
  const autoLabel = bestNeural
    ? `Auto — ${bestNeural.name} (${providerLabel})`
    : "Auto — best available voice";
  const autoLang = bestNeural?.locale || lang;
  const parts = [
    `<option value="" data-voice-lang="${escapeHtml(autoLang)}"${selected === "" ? " selected" : ""}>${escapeHtml(autoLabel)}</option>`,
  ];
  if (wantNameLower && selected === "") {
    parts.push(
      `<option value="${escapeHtml(wantUri || wantName)}" data-voice-name="${escapeHtml(wantName)}" data-voice-lang="" selected>${escapeHtml(wantName)} (not available)</option>`,
    );
  }
  if (neuralFemale.length) {
    parts.push(
      `<optgroup label="Female — ${escapeHtml(providerLabel)} voices (best 5)">${optionsHtml(neuralFemale)}</optgroup>`,
    );
  }
  if (neuralMale.length) {
    parts.push(
      `<optgroup label="Male — ${escapeHtml(providerLabel)} voices (best 5)">${optionsHtml(neuralMale)}</optgroup>`,
    );
  }
  if (female.length) {
    parts.push(
      `<optgroup label="Female — Browser fallback (offline)">${optionsHtml(female)}</optgroup>`,
    );
  }
  if (male.length) {
    parts.push(
      `<optgroup label="Male — Browser fallback (offline)">${optionsHtml(male)}</optgroup>`,
    );
  }
  select.innerHTML = parts.join("");
  if (selected) select.value = selected;

  // Language follows the selected voice; the field is read-only.
  const selectedOption = select.selectedOptions?.[0] || select.options?.[select.selectedIndex];
  const selectedLang = String(selectedOption?.dataset?.voiceLang || "").trim();
  const langInput = document.getElementById("settings-voice-lang");
  if (langInput && selectedLang) langInput.value = selectedLang;

  const hint = document.getElementById("settings-voice-hint");
  if (hint) {
    const neuralCount = neuralFemale.length + neuralMale.length;
    const browserCount = female.length + male.length;
    const best = memberVoicePick(memberVoiceReadFormConfig());
    if (neuralCount) {
      const autoNote = best
        ? ` Auto picks ${best.name}${best.engine === "edge" ? ` (${providerLabel})` : ""}.`
        : "";
      const browserNote = browserCount
        ? ` ${browserCount} natural browser voice(s) available as offline fallback.`
        : "";
      hint.textContent = `${neuralCount} free ${providerLabel} voices shown (best 5 female / best 5 male).${autoNote}${browserNote}`;
    } else if (!memberVoiceSupported()) {
      hint.textContent = "This browser does not support speech synthesis (Web Speech API).";
    } else if (!browserCount) {
      hint.textContent =
        "No high-quality browser voices found for this language — Auto will use the best available voice in this browser.";
    } else {
      hint.textContent = `${browserCount} natural browser voices shown.`;
    }
  }
}

function memberVoiceFormatNumber(value) {
  return Number(value).toFixed(2);
}

function memberVoiceUpdateRangeLabels() {
  const pairs = [
    ["settings-voice-rate", "settings-voice-rate-val"],
    ["settings-voice-pitch", "settings-voice-pitch-val"],
    ["settings-voice-volume", "settings-voice-volume-val"],
  ];
  for (const [inputId, labelId] of pairs) {
    const input = document.getElementById(inputId);
    const label = document.getElementById(labelId);
    if (input && label) label.textContent = memberVoiceFormatNumber(input.value || 1);
  }
}

function renderMemberVoiceSettings(member) {
  if (!document.getElementById("member-voice-settings")) return;
  memberVoiceState.activeMemberId = member?.id || activeMemberId || null;
  const config = memberVoiceConfigFor(member);
  const setChecked = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.checked = !!value;
  };
  setChecked("settings-voice-enabled", config.enabled);
  setChecked("settings-voice-auto", config.auto_speak);
  const langInput = document.getElementById("settings-voice-lang");
  if (langInput) langInput.value = config.lang;
  const setRange = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.value = String(value);
  };
  setRange("settings-voice-rate", config.rate);
  setRange("settings-voice-pitch", config.pitch);
  setRange("settings-voice-volume", config.volume);
  memberVoiceUpdateRangeLabels();
  memberVoicePopulateSelect(config);
  void memberVoiceLoadProviderInfo();
  if (memberVoiceSupported()) {
    window.speechSynthesis.addEventListener("voiceschanged", memberVoiceOnVoicesChanged);
  }
}

function memberVoiceReadFormConfig() {
  const checked = (id, fallback) => {
    const el = document.getElementById(id);
    return el ? !!el.checked : fallback;
  };
  const num = (id, fallback, min, max) => {
    const el = document.getElementById(id);
    return memberVoiceClamp(el ? el.value : fallback, fallback, min, max);
  };
  const select = document.getElementById("settings-voice-select");
  const selectedOption = select?.selectedOptions?.[0] || null;
  const selectedValue = String(select?.value || "").trim();
  const voiceName = String(selectedOption?.dataset?.voiceName || "").trim();
  const voiceLang = String(selectedOption?.dataset?.voiceLang || "").trim();
  const langInput = document.getElementById("settings-voice-lang");
  return {
    enabled: checked("settings-voice-enabled", false),
    auto_speak: checked("settings-voice-auto", true),
    voice_uri: selectedValue,
    voice_name: voiceName,
    lang: voiceLang || String(langInput?.value || "").trim() || MEMBER_VOICE_DEFAULTS.lang,
    rate: num("settings-voice-rate", 1, 0.5, 2),
    pitch: num("settings-voice-pitch", 1, 0, 2),
    volume: num("settings-voice-volume", 1, 0, 1),
  };
}

function memberVoiceFormConfig() {
  return memberVoiceReadFormConfig();
}

function memberVoiceOnVoicesChanged() {
  memberVoiceLoadVoices(true);
  if (activeMemberSection === "settings") {
    const preferred = memberVoiceReadFormConfig();
    memberVoicePopulateSelect(preferred);
  }
}

function memberVoiceSetPreviewLoading(loading) {
  const btn = document.getElementById("settings-voice-preview");
  if (!btn) return;
  btn.classList.toggle("is-loading", !!loading);
  if (loading) btn.setAttribute("aria-busy", "true");
  else btn.removeAttribute("aria-busy");
}

function memberVoiceSetSpeakingUi(key) {
  memberVoiceState.speakingKey = key || null;
  document.querySelectorAll(".chat-speak-btn").forEach((btn) => {
    const isActive = !!key && btn.dataset.speakKey === key;
    btn.classList.toggle("is-speaking", isActive);
    btn.setAttribute("aria-pressed", isActive ? "true" : "false");
    btn.title = isActive ? "Stop speaking" : "Read reply aloud";
  });
  if (!key) memberVoiceSetPreviewLoading(false);
}

function memberVoiceCancelActivePlayback() {
  if (memberVoiceSupported()) {
    try {
      window.speechSynthesis.cancel();
    } catch {}
  }
  const abort = memberVoiceState.activeAbort;
  memberVoiceState.activeAbort = null;
  if (abort) {
    try {
      abort.abort();
    } catch {}
  }
  const audio = memberVoiceState.activeAudio;
  memberVoiceState.activeAudio = null;
  if (audio) {
    try {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.src = "";
    } catch {}
  }
  const url = memberVoiceState.activeAudioUrl;
  memberVoiceState.activeAudioUrl = null;
  if (url) {
    try {
      URL.revokeObjectURL(url);
    } catch {}
  }
}

function memberVoiceStop() {
  memberVoiceState.speakSeq += 1;
  memberVoiceCancelActivePlayback();
  memberVoiceSetSpeakingUi(null);
}

const MEMBER_VOICE_EMOJI_SEQUENCE_RE =
  /(?:[\u{1F1E6}-\u{1F1FF}]{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\u20E3)?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F)?)*)[\uFE0F\u200D\u20E3\u{1F3FB}-\u{1F3FF}]*/gu;
const MEMBER_VOICE_EMOJI_LEFTOVER_RE = /[\uFE0E\uFE0F\u200D\u20E3\u{1F3FB}-\u{1F3FF}]/gu;

/** Remove pictographic emojis so TL;DR text stays clean when shown or spoken. */
function memberVoiceStripEmojis(rawText) {
  const withoutSequences = String(rawText || "").replace(MEMBER_VOICE_EMOJI_SEQUENCE_RE, " ");
  return withoutSequences.replace(MEMBER_VOICE_EMOJI_LEFTOVER_RE, "").replace(/[ \t]+/g, " ");
}

function memberVoiceMarkdownToSpeech(rawText) {
  let text = String(rawText || "");
  // Remove fenced code blocks but note them so a code-heavy reply still says something.
  let hadCode = false;
  text = text.replace(/```[\s\S]*?```/g, () => {
    hadCode = true;
    return " ";
  });
  text = text.replace(/`([^`]+)`/g, "$1");
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  text = text.replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1");
  text = text.replace(/<[^>]+>/g, " ");
  // Markdown tables -> readable rows.
  text = text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (/^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?$/.test(trimmed)) return "";
      if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
        return trimmed
          .slice(1, -1)
          .split("|")
          .map((cell) => cell.trim())
          .filter(Boolean)
          .join(", ");
      }
      return line;
    })
    .join("\n");
  text = text
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    .replace(/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/gm, "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/[\u2022]/g, "");
  text = memberVoiceStripEmojis(text)
    .split("\n")
    .map((line) =>
      line
        .replace(/[ \t]+/g, " ")
        .replace(/ +([.,!?;:])/g, "$1")
        .trim(),
    )
    .filter(Boolean)
    .join("\n")
    .trim();
  if (!text) {
    if (hadCode) return "Code block omitted.";
    return "";
  }
  return text;
}

function memberVoiceChunkText(text, maxLen = 220) {
  const clean = String(text || "").trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];
  const chunks = [];
  const paragraphs = clean.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  for (const para of paragraphs) {
    if (para.length <= maxLen) {
      chunks.push(para);
      continue;
    }
    // Prefer sentence boundaries, then word boundaries.
    let remaining = para;
    while (remaining.length > maxLen) {
      let cut = -1;
      const slice = remaining.slice(0, maxLen + 1);
      for (const sep of [". ", "! ", "? ", "; ", ", ", " "]) {
        const idx = slice.lastIndexOf(sep);
        if (idx >= maxLen * 0.4) {
          cut = idx + 1;
          break;
        }
      }
      if (cut < 0) cut = maxLen;
      chunks.push(remaining.slice(0, cut).trim());
      remaining = remaining.slice(cut).trim();
    }
    if (remaining) chunks.push(remaining);
  }
  return chunks.filter(Boolean);
}

function memberVoiceTtsUrl() {
  if (typeof activeTeamId !== "undefined" && activeTeamId) {
    return `/api/team/${encodeURIComponent(activeTeamId)}/tts`;
  }
  return "/api/tts";
}

function memberVoiceNeuralStreamMime() {
  if (typeof MediaSource === "undefined") return "";
  for (const mime of ["audio/mpeg", 'audio/mpeg; codecs="mp3"']) {
    try {
      if (MediaSource.isTypeSupported(mime)) return mime;
    } catch {}
  }
  return "";
}

function memberVoiceBase64ToBytes(encoded) {
  try {
    const binary = atob(String(encoded || ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return new Uint8Array(0);
  }
}

function memberVoiceSpeakNeural(config, speakable, resolved, key) {
  if (
    typeof fetch !== "function" ||
    typeof Audio === "undefined" ||
    typeof TextDecoder === "undefined"
  ) {
    return memberVoiceSpeakBrowser(config, speakable, key);
  }
  const seq = memberVoiceState.speakSeq;
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  memberVoiceState.activeAbort = controller;
  memberVoiceSetSpeakingUi(key);
  memberVoiceSetPreviewLoading(key === "preview");
  const payload = {
    text: speakable,
    voice: resolved.voiceId,
    rate: memberVoiceClamp(config?.rate, 1, 0.5, 2),
    pitch: memberVoiceClamp(config?.pitch, 1, 0, 2),
    volume: memberVoiceClamp(config?.volume, 1, 0, 1),
    stream: true,
  };

  let activeEl = null;
  let audioUrl = null;
  let mediaSource = null;
  let sourceBuffer = null;
  let sourceOpen = false;
  let streamEnded = false;
  let appendQueue = [];
  let appending = false;
  let receivedBytes = 0;
  let playedRequested = false;
  let fellBack = false;
  const blobParts = [];
  const mseMime = memberVoiceNeuralStreamMime();
  let useMse = !!mseMime;

  const detachAudio = () => {
    if (activeEl) {
      if (memberVoiceState.activeAudio === activeEl) memberVoiceState.activeAudio = null;
      try {
        activeEl.onended = null;
        activeEl.onerror = null;
        activeEl.pause();
        activeEl.src = "";
      } catch {}
      activeEl = null;
    }
    if (audioUrl) {
      if (memberVoiceState.activeAudioUrl === audioUrl) memberVoiceState.activeAudioUrl = null;
      try {
        URL.revokeObjectURL(audioUrl);
      } catch {}
      audioUrl = null;
    }
    appendQueue = [];
    sourceBuffer = null;
    mediaSource = null;
    sourceOpen = false;
  };

  const fallbackToBrowser = () => {
    if (fellBack || memberVoiceState.speakSeq !== seq) return;
    fellBack = true;
    memberVoiceState.activeAbort = null;
    detachAudio();
    memberVoiceSetSpeakingUi(null);
    if (memberVoiceSupported()) memberVoiceSpeakBrowser(config, speakable, key);
    else toast("Neural voice unavailable and browser speech is not supported.", true);
  };

  const requestPlayback = () => {
    if (playedRequested || !activeEl || memberVoiceState.speakSeq !== seq) return;
    playedRequested = true;
    memberVoiceSetPreviewLoading(false);
    const playResult = activeEl.play();
    if (playResult && typeof playResult.catch === "function") {
      playResult.catch((err) => {
        if (memberVoiceState.speakSeq !== seq) return;
        if (err?.name === "NotAllowedError") {
          try {
            controller?.abort();
          } catch {}
          detachAudio();
          memberVoiceSetSpeakingUi(null);
          toast("Click the speaker button to play the reply aloud.", true);
          return;
        }
        if (err?.name === "AbortError") return;
        fallbackToBrowser();
      });
    }
  };

  const maybeEndStream = () => {
    if (!useMse || !streamEnded || appending || appendQueue.length || !mediaSource) return;
    if (mediaSource.readyState === "open") {
      try {
        mediaSource.endOfStream();
      } catch {}
    }
  };

  const appendNext = () => {
    if (!useMse || !sourceBuffer || !sourceOpen || appending || memberVoiceState.speakSeq !== seq) {
      return;
    }
    if (!activeEl) return;
    if (sourceBuffer.updating) return;
    const next = appendQueue.shift();
    if (!next) {
      maybeEndStream();
      return;
    }
    appending = true;
    try {
      sourceBuffer.appendBuffer(next);
    } catch (err) {
      appending = false;
      console.warn("[member-voice] neural stream append failed:", err);
      fallbackToBrowser();
    }
  };

  const handleAudioEnded = () => {
    if (memberVoiceState.speakSeq !== seq) return;
    detachAudio();
    memberVoiceSetSpeakingUi(null);
  };

  const handleAudioError = () => {
    if (memberVoiceState.speakSeq !== seq) return;
    fallbackToBrowser();
  };

  const startMsePlayback = () => {
    if (!useMse) return;
    try {
      mediaSource = new MediaSource();
      audioUrl = URL.createObjectURL(mediaSource);
      const el = new Audio(audioUrl);
      activeEl = el;
      memberVoiceState.activeAudio = el;
      memberVoiceState.activeAudioUrl = audioUrl;
      el.onended = handleAudioEnded;
      el.onerror = handleAudioError;
      mediaSource.addEventListener(
        "sourceopen",
        () => {
          if (memberVoiceState.speakSeq !== seq || !mediaSource) return;
          try {
            sourceBuffer = mediaSource.addSourceBuffer(mseMime);
            sourceBuffer.addEventListener("updateend", () => {
              appending = false;
              if (memberVoiceState.speakSeq !== seq) return;
              if (!playedRequested) requestPlayback();
              if (appendQueue.length) appendNext();
              else maybeEndStream();
            });
            sourceBuffer.addEventListener("error", () => fallbackToBrowser());
            sourceOpen = true;
            appendNext();
          } catch (err) {
            console.warn("[member-voice] neural MediaSource unavailable:", err);
            useMse = false;
            detachAudio();
          }
        },
        { once: true },
      );
    } catch (err) {
      console.warn("[member-voice] neural MediaSource setup failed:", err);
      useMse = false;
      detachAudio();
    }
  };

  const startBlobPlayback = (blob) => {
    if (!blob || !blob.size) {
      fallbackToBrowser();
      return;
    }
    if (memberVoiceState.speakSeq !== seq) return;
    audioUrl = URL.createObjectURL(blob);
    const el = new Audio(audioUrl);
    activeEl = el;
    memberVoiceState.activeAudio = el;
    memberVoiceState.activeAudioUrl = audioUrl;
    el.onended = handleAudioEnded;
    el.onerror = handleAudioError;
    requestPlayback();
  };

  const handleEvent = (ev) => {
    if (memberVoiceState.speakSeq !== seq || !ev || typeof ev !== "object") return;
    if (ev.type === "audio") {
      const bytes = memberVoiceBase64ToBytes(ev.data);
      if (!bytes.length) return;
      receivedBytes += bytes.length;
      if (useMse) {
        appendQueue.push(bytes);
        appendNext();
      } else {
        blobParts.push(bytes);
      }
      return;
    }
    if (ev.type === "chunk-error") {
      console.warn("[member-voice] neural voice chunk failed:", ev.message || "unknown error");
      return;
    }
    if (ev.type === "error") {
      console.warn("[member-voice] neural voice stream error:", ev.message || "unknown error");
      return;
    }
    if (ev.type === "done") {
      streamEnded = true;
      memberVoiceState.activeAbort = null;
      if (!receivedBytes) {
        fallbackToBrowser();
        return;
      }
      if (useMse) {
        if (sourceOpen) {
          appendNext();
          maybeEndStream();
        }
      } else {
        const blob = new Blob(blobParts, { type: "audio/mpeg" });
        blobParts.length = 0;
        startBlobPlayback(blob);
      }
    }
  };

  startMsePlayback();

  (async () => {
    try {
      const res = await fetch(memberVoiceTtsUrl(), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller?.signal,
      });
      if (!res.ok) {
        let message = `Neural voice request failed (${res.status})`;
        try {
          const data = await res.json();
          if (data?.error) message = data.error;
        } catch {}
        throw new Error(message);
      }
      if (!res.body || typeof res.body.getReader !== "function") {
        const blob = await res.blob();
        if (memberVoiceState.speakSeq !== seq) return;
        memberVoiceState.activeAbort = null;
        startBlobPlayback(blob);
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (memberVoiceState.speakSeq !== seq) {
          try {
            await reader.cancel();
          } catch {}
          return;
        }
        buffer += decoder.decode(value, { stream: true });
        let newline;
        while ((newline = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          if (!line) continue;
          let ev;
          try {
            ev = JSON.parse(line);
          } catch {
            continue;
          }
          handleEvent(ev);
        }
      }
      const tail = `${buffer}${decoder.decode()}`.trim();
      if (tail) {
        try {
          handleEvent(JSON.parse(tail));
        } catch {}
      }
      if (memberVoiceState.speakSeq !== seq) return;
      if (!streamEnded) handleEvent({ type: "done" });
    } catch (err) {
      if (err?.name === "AbortError" || memberVoiceState.speakSeq !== seq) return;
      console.warn("[member-voice] neural voice failed, falling back to browser voice:", err);
      fallbackToBrowser();
    }
  })();
  return true;
}

function memberVoiceSpeakBrowser(config, speakable, key) {
  if (!memberVoiceSupported()) {
    toast("Speech synthesis is not supported in this browser.", true);
    return false;
  }
  // Invalidate any pending neural request before switching engines.
  memberVoiceState.speakSeq += 1;
  const seq = memberVoiceState.speakSeq;
  memberVoiceLoadVoices();
  const voice = memberVoicePickBrowser(config);
  const chunks = memberVoiceChunkText(speakable);
  if (!chunks.length) return false;
  memberVoiceSetSpeakingUi(key);
  memberVoiceSetPreviewLoading(false);
  let idx = 0;
  const speakNext = () => {
    if (memberVoiceState.speakSeq !== seq) return;
    if (idx >= chunks.length) {
      memberVoiceState.speakingKey = null;
      memberVoiceSetSpeakingUi(null);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(chunks[idx]);
    idx += 1;
    if (voice) utterance.voice = voice;
    utterance.lang = String(config?.lang || voice?.lang || MEMBER_VOICE_DEFAULTS.lang);
    utterance.rate = memberVoiceClamp(config?.rate, 1, 0.5, 2);
    utterance.pitch = memberVoiceClamp(config?.pitch, 1, 0, 2);
    utterance.volume = memberVoiceClamp(config?.volume, 1, 0, 1);
    utterance.onend = () => speakNext();
    utterance.onerror = (event) => {
      if (event?.error === "interrupted" || event?.error === "canceled") return;
      if (memberVoiceState.speakSeq !== seq) return;
      memberVoiceSetSpeakingUi(null);
      console.warn("[member-voice] speech error:", event?.error || event);
    };
    window.speechSynthesis.speak(utterance);
  };
  speakNext();
  return true;
}

// Long replies are spoken as a short TL;DR so voice stays quick; the full
// detailed write-up stays in the chat bubble for reading.
const MEMBER_VOICE_LONG_REPLY_CHARS = 420;
const MEMBER_VOICE_SUMMARY_MAX_CHARS = 460;
const MEMBER_VOICE_SUMMARY_MAX_SENTENCES = 4;
const MEMBER_VOICE_SUMMARY_MAX_WORDS = 75;
const MEMBER_VOICE_SUMMARY_LEAD_MAX_SENTENCES = 2;
const MEMBER_VOICE_SUMMARY_LEAD_MAX_CHARS = 220;
const MEMBER_VOICE_SUMMARY_POINT_MAX_CHARS = 84;
const MEMBER_VOICE_SUMMARY_MAX_POINTS = 5;
const MEMBER_VOICE_TLDR_MAX_CHARS = 520;

const MEMBER_VOICE_TLDR_LINE_RE =
  /^\s*(?:[-*+]\s+)?(?:#{1,6}\s*)?(?:\*\*|__)?\s*tl\s*[;:,]?\s*d[rz]?\s*(?:\*\*|__)?\s*[:：\-–—]?\s*(?:\*\*|__)?\s*(.*)$/i;

/** Pull an explicit `TL;DR` block / line out of a reply, if the member wrote one. */
function memberVoiceExtractTldr(rawText) {
  const text = String(rawText || "").replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const match = MEMBER_VOICE_TLDR_LINE_RE.exec(lines[i]);
    if (!match) continue;
    const collected = [];
    const first = String(match[1] || "").trim();
    if (first && !/^[:：\-–—*_]+$/.test(first)) collected.push(first);
    let j = i + 1;
    if (!collected.length) {
      while (j < lines.length && !lines[j].trim()) j += 1;
    }
    for (; j < lines.length; j += 1) {
      const line = lines[j].trim();
      if (!line) break;
      if (/^#{1,6}\s+/.test(line)) break;
      if (/^([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) break;
      if (MEMBER_VOICE_TLDR_LINE_RE.test(line)) break;
      collected.push(line);
    }
    const summary = collected.join("\n").trim();
    if (summary) return summary;
  }
  return "";
}

function memberVoiceIsLongReply(rawText, cleanText) {
  const clean =
    typeof cleanText === "string" ? cleanText : memberVoiceMarkdownToSpeech(rawText);
  if (clean.length >= MEMBER_VOICE_LONG_REPLY_CHARS) return true;
  return clean.split(/\s+/).filter(Boolean).length >= 75;
}

function memberVoiceCountWords(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function memberVoiceSplitSentences(text) {
  // Split only at punctuation followed by whitespace so decimals (2.6K) and
  // version numbers stay inside their sentence.
  return String(text || "")
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function memberVoiceTruncateAtWord(text, maxChars) {
  const value = String(text || "");
  if (value.length <= maxChars) return value;
  const slice = value.slice(0, maxChars);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = slice.slice(0, lastSpace > 80 ? lastSpace : maxChars).trim();
  return `${cut.replace(/[.,;:]+$/, "")}…`;
}

function memberVoiceCondensePoint(rawText) {
  const text = String(rawText || "").replace(/\s+/g, " ").trim().replace(/[:;]+$/, "");
  if (!text) return "";
  const labelMatch = /^(.{2,64}?)(?:\s+[—–-]\s+|:\s+)/.exec(text);
  let point = text;
  if (labelMatch) {
    const label = labelMatch[1].trim();
    const labelWords = memberVoiceCountWords(label);
    if (labelWords >= 2 && labelWords <= 9) point = label;
  }
  point = memberVoiceSplitSentences(point)[0] || point;
  if (point.length > MEMBER_VOICE_SUMMARY_POINT_MAX_CHARS) {
    const withoutParens = point.replace(/\s*\([^)]*\)/g, "").trim();
    if (withoutParens && withoutParens.length <= MEMBER_VOICE_SUMMARY_POINT_MAX_CHARS) {
      point = withoutParens;
    }
  }
  if (point.length > MEMBER_VOICE_SUMMARY_POINT_MAX_CHARS) {
    point = memberVoiceTruncateAtWord(point, MEMBER_VOICE_SUMMARY_POINT_MAX_CHARS);
  }
  return point.replace(/[.;,:]+$/, "").trim();
}

function memberVoicePickEvenly(items, max) {
  if (items.length <= max) return items.slice();
  if (max <= 1) return items.length ? [items[0]] : [];
  const picked = [];
  let lastIndex = -1;
  for (let i = 0; i < max; i += 1) {
    let idx = Math.round((i * (items.length - 1)) / (max - 1));
    if (idx <= lastIndex) idx = lastIndex + 1;
    if (idx >= items.length) break;
    picked.push(items[idx]);
    lastIndex = idx;
  }
  return picked;
}

function memberVoiceComposeSummary(lead, points) {
  const leadText = String(lead || "").trim();
  if (!points.length) return leadText;
  const joined = points.join("; ");
  const suffix = /[.!?]$/.test(joined) ? "" : ".";
  if (!leadText) return `${joined}${suffix}`;
  const sep = /[:：]$/.test(leadText) || /[.!?]$/.test(leadText) ? " " : ". ";
  return `${leadText}${sep}${joined}${suffix}`;
}

/**
 * Best-effort spoken summary when a long reply has no explicit TL;DR.
 * Takes the opening takeaway, then samples key points from across the whole
 * reply so the TL;DR covers every section instead of just the first paragraph.
 */
function memberVoiceSummarizeSpokenText(cleanText) {
  const text = String(cleanText || "").replace(/[ \t]+/g, " ").trim();
  if (!text) return "";
  if (text.length <= MEMBER_VOICE_SUMMARY_MAX_CHARS && memberVoiceCountWords(text) <= MEMBER_VOICE_SUMMARY_MAX_WORDS) {
    return text;
  }
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return memberVoiceTruncateAtWord(text, MEMBER_VOICE_SUMMARY_MAX_CHARS);

  const leadSentences = [];
  let leadChars = 0;
  let leadBlockIndex = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const sentences = memberVoiceSplitSentences(lines[i]);
    for (const sentence of sentences) {
      if (leadSentences.length >= MEMBER_VOICE_SUMMARY_LEAD_MAX_SENTENCES) break;
      if (leadSentences.length && leadChars + sentence.length + 1 > MEMBER_VOICE_SUMMARY_LEAD_MAX_CHARS) {
        break;
      }
      leadSentences.push(sentence);
      leadChars += sentence.length + 1;
    }
    leadBlockIndex = i;
    if (leadSentences.length >= MEMBER_VOICE_SUMMARY_LEAD_MAX_SENTENCES) break;
  }
  let lead = leadSentences.join(" ").trim();
  if (lead.length > MEMBER_VOICE_SUMMARY_LEAD_MAX_CHARS) {
    lead = memberVoiceTruncateAtWord(lead, MEMBER_VOICE_SUMMARY_LEAD_MAX_CHARS);
  }

  const leadSentenceSet = new Set(
    leadSentences.map((sentence) => sentence.toLowerCase().replace(/\s+/g, " ")),
  );
  const seen = new Set();
  const candidates = [];
  for (let i = leadBlockIndex + 1; i < lines.length; i += 1) {
    const line = lines[i];
    const first = memberVoiceSplitSentences(line)[0] || "";
    if (leadSentenceSet.has(first.toLowerCase().replace(/\s+/g, " "))) continue;
    // Skip section headings (short lines ending with a colon) as standalone points.
    if (line.length <= 48 && /:$/.test(line)) continue;
    const point = memberVoiceCondensePoint(line);
    if (!point || /[?]$/.test(point)) continue;
    const key = point.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!key || key.length < 4 || seen.has(key)) continue;
    seen.add(key);
    candidates.push(point);
  }

  const spread = memberVoicePickEvenly(candidates, MEMBER_VOICE_SUMMARY_MAX_POINTS);
  const points = [];
  for (const point of spread) {
    const trial = memberVoiceComposeSummary(lead, [...points, point]);
    if (
      trial.length > MEMBER_VOICE_SUMMARY_MAX_CHARS ||
      memberVoiceCountWords(trial) > MEMBER_VOICE_SUMMARY_MAX_WORDS
    ) {
      continue;
    }
    points.push(point);
  }

  const summary =
    memberVoiceComposeSummary(lead, points) ||
    memberVoiceTruncateAtWord(text, MEMBER_VOICE_SUMMARY_MAX_CHARS);
  return summary.length > MEMBER_VOICE_SUMMARY_MAX_CHARS
    ? memberVoiceTruncateAtWord(summary, MEMBER_VOICE_SUMMARY_MAX_CHARS)
    : summary;
}

/** Keep an explicit spoken TL;DR intact (only clean markdown), clipping only if huge. */
function memberVoiceCleanSpokenTldr(cleanText) {
  const clean = memberVoiceStripEmojis(String(cleanText || ""))
    .replace(/\s+/g, " ")
    .replace(/ +([.,!?;:])/g, "$1")
    .trim();
  if (!clean) return "";
  if (clean.length <= MEMBER_VOICE_TLDR_MAX_CHARS) return clean;
  const slice = clean.slice(0, MEMBER_VOICE_TLDR_MAX_CHARS);
  const lastSpace = slice.lastIndexOf(" ");
  return `${slice.slice(0, lastSpace > 80 ? lastSpace : MEMBER_VOICE_TLDR_MAX_CHARS).trim()}…`;
}

/** Speech text for a reply: explicit TL;DR, else a concise summary for long replies. */
function memberVoiceSpeechText(rawText, opts = {}) {
  const raw = String(rawText || "");
  const explicit = memberVoiceExtractTldr(raw);
  if (explicit) {
    return memberVoiceCleanSpokenTldr(memberVoiceMarkdownToSpeech(explicit));
  }
  if (opts.summarizeLong === false) return raw;
  const clean = memberVoiceMarkdownToSpeech(raw);
  if (!clean || !memberVoiceIsLongReply(raw, clean)) return raw;
  return memberVoiceSummarizeSpokenText(clean);
}

/** Remove an explicit TL;DR block so the body is not duplicated under the TL;DR card. */
function memberVoiceStripTldr(rawText) {
  const text = String(rawText || "").replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const match = MEMBER_VOICE_TLDR_LINE_RE.exec(lines[i]);
    if (!match) continue;
    const first = String(match[1] || "").trim();
    let end = i + 1;
    if (!first || /^[:：\-–—*_]+$/.test(first)) {
      while (end < lines.length && !lines[end].trim()) end += 1;
    }
    for (; end < lines.length; end += 1) {
      const line = lines[end].trim();
      if (!line) break;
      if (/^#{1,6}\s+/.test(line)) break;
      if (/^([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) break;
      if (MEMBER_VOICE_TLDR_LINE_RE.test(line)) break;
    }
    const stripped = [...lines.slice(0, i), ...lines.slice(end)].join("\n").trim();
    return stripped || text.trim();
  }
  return text;
}

/** The TL;DR shown/spoken for a chat message: explicit TL;DR, derived summary, or stored tldr. */
function memberVoiceMessageTldr(msg) {
  if (!msg || msg.role !== "assistant") return "";
  const raw = String(msg.content || "");
  const explicit = memberVoiceExtractTldr(raw);
  if (explicit) {
    return memberVoiceCleanSpokenTldr(memberVoiceMarkdownToSpeech(explicit));
  }
  // Re-derive long-reply summaries so older stored TL;DRs get the full-reply summary too.
  const clean = memberVoiceMarkdownToSpeech(raw);
  if (clean && memberVoiceIsLongReply(raw, clean)) {
    const derived = memberVoiceSummarizeSpokenText(clean);
    if (derived) return derived;
  }
  if (typeof msg.tldr === "string" && msg.tldr.trim()) {
    return memberVoiceCleanSpokenTldr(msg.tldr);
  }
  return "";
}

/** Message body for display: drops an explicit TL;DR already shown in the TL;DR card. */
function memberVoiceMessageBodyForDisplay(msg) {
  if (!msg || msg.role !== "assistant") return String(msg?.content || "");
  if (!memberVoiceMessageTldr(msg)) return String(msg.content || "");
  if (!memberVoiceExtractTldr(String(msg.content || ""))) return String(msg.content || "");
  return memberVoiceStripTldr(String(msg.content || ""));
}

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

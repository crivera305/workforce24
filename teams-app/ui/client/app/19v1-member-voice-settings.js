// 19v1-member-voice-settings.js — Voice catalog/provider resolution, picker population, and settings form rendering/reading.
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

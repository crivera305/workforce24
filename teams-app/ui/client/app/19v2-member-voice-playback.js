// 19v2-member-voice-playback.js — Speaking UI state, markdown cleanup, chunking, and neural/browser TTS engines.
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

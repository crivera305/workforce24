// 24-member-dictation.js — Browser speech-to-text dictation for member chat composers.
// Uses the Web Speech API (SpeechRecognition) so the operator can talk to members
// instead of typing. Works on the home hero composer, the thread composer, and the
// popped-out floating chat window.

const MEMBER_DICTATION_BUTTON_IDS = {
  hero: "mw-hero-dictate-btn",
  thread: "chat-dictate-btn",
};

const MEMBER_DICTATION_LANGUAGES = {
  en: "en-US",
  es: "es-ES",
  fr: "fr-FR",
  de: "de-DE",
  it: "it-IT",
  pt: "pt-BR",
  nl: "nl-NL",
  sv: "sv-SE",
  pl: "pl-PL",
  ru: "ru-RU",
  uk: "uk-UA",
  tr: "tr-TR",
  ar: "ar-SA",
  hi: "hi-IN",
  id: "id-ID",
  ja: "ja-JP",
  ko: "ko-KR",
  zh: "zh-CN",
  tl: "fil-PH",
};

const MEMBER_DICTATION_LANG_CODES = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i;

let memberDictationSeq = 0;
const memberDictationState = {
  /** Active or gracefully-stopping session; null when idle. */
  session: null,
};

function memberDictationCtor() {
  if (typeof window === "undefined" || !window) return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

function memberDictationBrowserLanguage() {
  const nav =
    typeof navigator !== "undefined" && navigator && navigator.language
      ? String(navigator.language).trim()
      : "";
  return nav || "en-US";
}

/** Member whose conversation we are dictating into (works inside a popped-out chat too). */
function memberDictationMember() {
  const memberId =
    typeof chatCurrentMemberId === "function" ? chatCurrentMemberId() : activeMemberId;
  if (!memberId) return null;
  if (
    typeof memberDetailCache !== "undefined" &&
    memberDetailCache &&
    memberDetailCache.member &&
    memberDetailCache.member.id === memberId
  ) {
    return memberDetailCache.member;
  }
  if (typeof state !== "undefined" && state && Array.isArray(state.members)) {
    return state.members.find((m) => m && m.id === memberId) || null;
  }
  return null;
}

/**
 * Recognition language: prefer the member's configured reply language (mapped to
 * a BCP-47 tag), falling back to the browser locale.
 */
function memberDictationLanguage() {
  const member = memberDictationMember();
  const raw = String(member?.language || "")
    .trim()
    .toLowerCase()
    .replace(/_/g, "-");
  if (raw) {
    const primary = raw.split("-")[0];
    const mapped =
      MEMBER_DICTATION_LANGUAGES[raw] ||
      MEMBER_DICTATION_LANGUAGES[primary] ||
      (raw.includes("-") && MEMBER_DICTATION_LANG_CODES.test(raw) ? raw : "");
    if (mapped) return mapped;
  }
  return memberDictationBrowserLanguage();
}

/** Join recognized text chunks with natural spacing and punctuation handling. */
function memberDictationJoin(left, right) {
  const a = String(left ?? "");
  const bRaw = String(right ?? "").replace(/[ \t]+/g, " ");
  if (!a) return bRaw.replace(/^\s+/, "");
  const b = bRaw.replace(/^\s+/, "");
  if (!b) return a;
  if (/\s$/.test(a) || /^[.,!?;:%)\]]/.test(b)) return a + b;
  return `${a} ${b}`;
}

function memberDictationComposeInsertion(session) {
  const text = memberDictationJoin(session.committed, session.interim);
  if (!text) return "";
  let inserted = text;
  if (
    session.prefix &&
    !/\s$/.test(session.prefix) &&
    !/^[.,!?;:%)\]]/.test(inserted)
  ) {
    inserted = ` ${inserted}`;
  }
  if (
    session.suffix &&
    !/^\s/.test(session.suffix) &&
    !/\s$/.test(inserted) &&
    !/^[.,!?;:%)\]]/.test(session.suffix)
  ) {
    inserted = `${inserted} `;
  }
  return inserted;
}

function memberDictationRender(session) {
  if (!session || session.cancelled || !session.input) return;
  const inserted = memberDictationComposeInsertion(session);
  if (!inserted) return;
  const input = session.input;
  const value = `${session.prefix}${inserted}${session.suffix}`;
  session.applying = true;
  try {
    input.value = value;
    const caret = session.prefix.length + inserted.length;
    if (typeof input.setSelectionRange === "function") {
      input.setSelectionRange(caret, caret);
    }
    if (typeof input.dispatchEvent === "function" && typeof Event !== "undefined") {
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  } catch {
    // Keep dictating even if the composer cannot be updated right now.
  } finally {
    session.applying = false;
  }
}

function memberDictationUi(session, listening) {
  const button = session?.button;
  const input = session?.input;
  if (button) {
    if (button.classList?.toggle) button.classList.toggle("is-listening", Boolean(listening));
    if (button.setAttribute) {
      button.setAttribute("aria-pressed", listening ? "true" : "false");
      button.setAttribute(
        "aria-label",
        listening ? "Stop dictation" : "Start dictation",
      );
    }
    button.title = listening ? "Stop dictation" : "Dictate a message with your voice";
    const label =
      typeof button.querySelector === "function"
        ? button.querySelector(".mw-dictate-label")
        : null;
    if (label) label.textContent = listening ? "Listening…" : "Dictate";
  }
  const card = typeof input?.closest === "function" ? input.closest(".mw-composer-card") : null;
  if (card?.classList?.toggle) card.classList.toggle("is-dictating", Boolean(listening));
}

function memberDictationClearTimer(session) {
  if (session?.restartTimer) {
    clearTimeout(session.restartTimer);
    session.restartTimer = null;
  }
}

function memberDictationFinish(session) {
  if (!session) return;
  memberDictationClearTimer(session);
  memberDictationUi(session, false);
  if (memberDictationState.session === session) {
    memberDictationState.session = null;
  }
  session.rec = null;
}

/** Stop listening and keep the dictated text in the composer (toggle off). */
function memberDictationStop(scope) {
  const session = memberDictationState.session;
  if (!session) return;
  if (scope && session.scope !== scope) return;
  if (!session.active) return;
  session.active = false;
  memberDictationClearTimer(session);
  memberDictationUi(session, false);
  const rec = session.rec;
  if (rec) {
    try {
      if (typeof rec.stop === "function") rec.stop();
      else if (typeof rec.abort === "function") rec.abort();
    } catch {
      try {
        rec.abort?.();
      } catch {
        // ignore
      }
    }
    if (memberDictationState.session !== session) return;
    // Fallback in case the engine never fires `end` after stop().
    session.stopTimer = setTimeout(() => {
      if (memberDictationState.session !== session) return;
      if (session.rec === rec) {
        try {
          rec.abort?.();
        } catch {
          // ignore
        }
      }
      session.committed = memberDictationJoin(session.committed, session.interim);
      session.interim = "";
      memberDictationFinish(session);
    }, 1500);
  } else {
    memberDictationFinish(session);
  }
}

/** Immediately stop and detach — used on send/navigation so stale results never write back. */
function memberDictationCancel() {
  const session = memberDictationState.session;
  if (!session) return;
  memberDictationState.session = null;
  session.cancelled = true;
  session.active = false;
  memberDictationClearTimer(session);
  if (session.stopTimer) {
    clearTimeout(session.stopTimer);
    session.stopTimer = null;
  }
  memberDictationUi(session, false);
  const rec = session.rec;
  session.rec = null;
  if (rec) {
    try {
      if (typeof rec.abort === "function") rec.abort();
      else if (typeof rec.stop === "function") rec.stop();
    } catch {
      // ignore
    }
  }
}

function memberDictationFail(session, message) {
  if (memberDictationState.session !== session) return;
  session.fatal = true;
  session.active = false;
  memberDictationClearTimer(session);
  memberDictationUi(session, false);
  const rec = session.rec;
  session.rec = null;
  if (rec) {
    try {
      rec.abort?.();
    } catch {
      // ignore
    }
  }
  memberDictationFinish(session);
  if (message && typeof toast === "function") toast(message, true);
}

function memberDictationScheduleRestart(session, delay) {
  if (
    memberDictationState.session !== session ||
    !session.active ||
    session.cancelled ||
    session.fatal
  ) {
    return;
  }
  memberDictationClearTimer(session);
  session.restartTimer = setTimeout(() => {
    session.restartTimer = null;
    if (
      memberDictationState.session !== session ||
      !session.active ||
      session.cancelled ||
      session.fatal
    ) {
      return;
    }
    memberDictationLaunch(session);
  }, delay);
}

function memberDictationHandleResult(session, event) {
  if (memberDictationState.session !== session || session.cancelled) return;
  const results = event?.results || [];
  const from = Number.isFinite(event?.resultIndex) ? event.resultIndex : 0;
  let interim = "";
  let finalAdded = "";
  for (let i = from; i < results.length; i += 1) {
    const result = results[i];
    if (!result) continue;
    const alt =
      result[0] || (typeof result.item === "function" ? result.item(0) : null);
    const text = alt && typeof alt.transcript === "string" ? alt.transcript : "";
    if (!text) continue;
    if (result.isFinal) finalAdded += text;
    else interim += text;
  }
  if (finalAdded) {
    session.committed = memberDictationJoin(session.committed, finalAdded);
  }
  session.interim = interim;
  memberDictationRender(session);
}

function memberDictationHandleError(session, event) {
  if (memberDictationState.session !== session || session.cancelled) return;
  const code = String(event?.error || "");
  if (!code || code === "aborted" || code === "no-speech") return;
  if (code === "language-not-supported" && !session.retriedLang) {
    session.retriedLang = true;
    session.lang = memberDictationBrowserLanguage();
    return;
  }
  if (code === "not-allowed" || code === "service-not-allowed") {
    memberDictationFail(
      session,
      "Microphone access is blocked. Allow microphone access for this site, then try again.",
    );
  } else if (code === "audio-capture") {
    memberDictationFail(
      session,
      "No microphone was found. Connect a microphone and try again.",
    );
  } else if (code === "network") {
    memberDictationFail(
      session,
      "Dictation needs a network connection to transcribe speech. Check your connection and try again.",
    );
  } else if (code === "language-not-supported") {
    memberDictationFail(
      session,
      "This dictation language isn't supported in this browser.",
    );
  }
}

function memberDictationHandleEnd(session, rec) {
  if (memberDictationState.session !== session) return;
  if (session.rec && session.rec !== rec) return;
  session.rec = null;
  if (session.cancelled || session.fatal) {
    memberDictationFinish(session);
    return;
  }
  if (session.stopTimer) {
    clearTimeout(session.stopTimer);
    session.stopTimer = null;
  }
  if (session.interim) {
    // Keep whatever was recognized so the final phrase is never lost.
    session.committed = memberDictationJoin(session.committed, session.interim);
    session.interim = "";
    memberDictationRender(session);
  }
  if (!session.active) {
    memberDictationFinish(session);
    return;
  }
  // Chrome pauses continuous sessions after silence; restart to keep listening
  // until the operator clicks Stop or sends the message.
  memberDictationScheduleRestart(session, 160);
}

function memberDictationLaunch(session) {
  if (
    memberDictationState.session !== session ||
    !session.active ||
    session.cancelled ||
    session.fatal
  ) {
    return;
  }
  const ctor = memberDictationCtor();
  if (!ctor) return;
  let rec;
  try {
    rec = new ctor();
  } catch {
    memberDictationFail(session, "Could not start dictation in this browser.");
    return;
  }
  rec.lang = session.lang || memberDictationBrowserLanguage();
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  session.rec = rec;
  rec.onresult = (event) => memberDictationHandleResult(session, event);
  rec.onerror = (event) => memberDictationHandleError(session, event);
  rec.onend = () => memberDictationHandleEnd(session, rec);
  try {
    rec.start();
  } catch (err) {
    session.rec = null;
    if (
      err &&
      String(err.name || "") === "InvalidStateError" &&
      session.active &&
      !session.cancelled
    ) {
      memberDictationScheduleRestart(session, 200);
      return;
    }
    memberDictationFail(
      session,
      "Could not start dictation. Check your microphone and try again.",
    );
  }
}

/** Toggle dictation for a composer scope: "hero" (new chat home) or "thread" (chat thread/popout). */
function memberDictationStart(scope) {
  const normalized = scope === "hero" ? "hero" : "thread";
  const current = memberDictationState.session;
  if (current && current.active && current.scope === normalized) {
    memberDictationStop(normalized);
    return;
  }
  const ctor = memberDictationCtor();
  if (!ctor) {
    if (typeof toast === "function") {
      toast("Dictation isn't supported in this browser. Try Chrome, Edge, or Safari.", true);
    }
    return;
  }
  const cfg = typeof chatComposerConfig === "function" ? chatComposerConfig(normalized) : null;
  const inputId = cfg?.input || (normalized === "hero" ? "mw-hero-input" : "chat-input");
  const input = document.getElementById(inputId);
  const button = document.getElementById(MEMBER_DICTATION_BUTTON_IDS[normalized]);
  if (!input || !button) return;
  if (input.disabled) return;
  if (current) memberDictationCancel();
  if (typeof memberVoiceStop === "function") {
    try {
      memberVoiceStop();
    } catch {
      // ignore voice playback stop errors
    }
  }
  const start =
    typeof input.selectionStart === "number" ? input.selectionStart : String(input.value || "").length;
  const end =
    typeof input.selectionEnd === "number" ? input.selectionEnd : start;
  const session = {
    id: ++memberDictationSeq,
    scope: normalized,
    input,
    button,
    prefix: String(input.value || "").slice(0, start),
    suffix: String(input.value || "").slice(Math.max(start, end)),
    committed: "",
    interim: "",
    lang: memberDictationLanguage(),
    retriedLang: false,
    rec: null,
    active: true,
    cancelled: false,
    fatal: false,
    applying: false,
    restartTimer: null,
    stopTimer: null,
  };
  memberDictationState.session = session;
  memberDictationUi(session, true);
  memberDictationLaunch(session);
  try {
    input.focus({ preventScroll: true });
  } catch {
    try {
      input.focus();
    } catch {
      // ignore
    }
  }
}

function initMemberDictation() {
  if (typeof document === "undefined" || !document) return;
  const bindings = [
    [MEMBER_DICTATION_BUTTON_IDS.hero, "hero"],
    [MEMBER_DICTATION_BUTTON_IDS.thread, "thread"],
  ];
  for (const [id, scope] of bindings) {
    const btn = document.getElementById(id);
    if (!btn || typeof btn.addEventListener !== "function") continue;
    btn.addEventListener("click", () => memberDictationStart(scope));
  }
  const inputs = [
    ["mw-hero-input", "hero"],
    ["chat-input", "thread"],
  ];
  for (const [id, scope] of inputs) {
    const input = document.getElementById(id);
    if (!input || typeof input.addEventListener !== "function") continue;
    input.addEventListener("input", () => {
      const session = memberDictationState.session;
      if (!session || session.scope !== scope) return;
      // Ignore input events we dispatched ourselves while inserting transcripts.
      if (session.applying) return;
      if (!session.active) return;
      memberDictationStop(scope);
    });
  }
  if (typeof onRouteChange === "function") {
    onRouteChange(() => memberDictationCancel());
  }
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("beforeunload", () => memberDictationCancel());
  }
}

initMemberDictation();

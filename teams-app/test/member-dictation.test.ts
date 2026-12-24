import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { createContext, runInContext } from "node:vm";
import { projectRoot } from "../bot/lib/paths.js";
import { readClientAsset } from "../ui/client-source.js";
import { applySecurityHeaders } from "../ui/http.js";

const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");

type Listener = (event: FakeEvent) => void;

class FakeEvent {
  type: string;
  bubbles: boolean;
  constructor(type: string, init?: { bubbles?: boolean }) {
    this.type = type;
    this.bubbles = Boolean(init?.bubbles);
  }
}

class FakeClassList {
  private names = new Set<string>();
  toggle(name: string, force?: boolean) {
    const want = force === undefined ? !this.names.has(name) : Boolean(force);
    if (want) this.names.add(name);
    else this.names.delete(name);
    return want;
  }
  contains(name: string) {
    return this.names.has(name);
  }
}

class FakeElement {
  id: string;
  value = "";
  selectionStart = 0;
  selectionEnd = 0;
  disabled = false;
  title = "";
  textContent = "";
  focused = false;
  classList = new FakeClassList();
  attrs = new Map<string, string>();
  listeners = new Map<string, Listener[]>();
  label: FakeElement | null = null;
  card: FakeElement | null = null;
  inputEvents = 0;

  constructor(id: string) {
    this.id = id;
  }

  addEventListener(type: string, fn: Listener) {
    const list = this.listeners.get(type) || [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  dispatchEvent(event: FakeEvent) {
    if (event.type === "input") this.inputEvents += 1;
    for (const fn of this.listeners.get(event.type) || []) fn(event);
    return true;
  }

  setAttribute(name: string, value: string) {
    this.attrs.set(name, String(value));
  }

  getAttribute(name: string) {
    return this.attrs.get(name) ?? null;
  }

  querySelector(selector: string) {
    return selector === ".mw-dictate-label" ? this.label : null;
  }

  closest(selector: string) {
    return selector === ".mw-composer-card" ? this.card : null;
  }

  setSelectionRange(start: number, end: number) {
    this.selectionStart = start;
    this.selectionEnd = end;
  }

  focus() {
    this.focused = true;
  }
}

type RecognitionResultInput = { transcript: string; isFinal?: boolean };

class FakeRecognition {
  static instances: FakeRecognition[] = [];
  lang = "";
  continuous = false;
  interimResults = false;
  maxAlternatives = 0;
  startCalls = 0;
  stopCalls = 0;
  abortCalls = 0;
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onend: (() => void) | null = null;

  constructor() {
    FakeRecognition.instances.push(this);
  }

  start() {
    this.startCalls += 1;
  }

  stop() {
    this.stopCalls += 1;
    this.onend?.();
  }

  abort() {
    this.abortCalls += 1;
  }

  emitResults(results: RecognitionResultInput[], resultIndex?: number) {
    const shaped = results.map((item) => {
      const arr: Array<{ transcript: string }> & { isFinal?: boolean } = [
        { transcript: item.transcript },
      ];
      arr.isFinal = Boolean(item.isFinal);
      return arr;
    });
    const idx = resultIndex === undefined ? Math.max(0, shaped.length - 1) : resultIndex;
    this.onresult?.({ resultIndex: idx, results: shaped });
  }

  emitError(error: string) {
    this.onerror?.({ error });
  }

  emitEnd() {
    this.onend?.();
  }
}

function createDictationHarness(options?: {
  speechRecognition?: boolean;
  memberLanguage?: string;
  browserLanguage?: string;
}) {
  const speechSupported = options?.speechRecognition !== false;
  const threadInput = new FakeElement("chat-input");
  const heroInput = new FakeElement("mw-hero-input");
  const threadCard = new FakeElement("chat-form-card");
  const heroCard = new FakeElement("mw-hero-form-card");
  threadInput.card = threadCard;
  heroInput.card = heroCard;
  const threadBtn = new FakeElement("chat-dictate-btn");
  const heroBtn = new FakeElement("mw-hero-dictate-btn");
  threadBtn.label = new FakeElement("thread-label");
  heroBtn.label = new FakeElement("hero-label");

  const elements = new Map<string, FakeElement>([
    ["chat-input", threadInput],
    ["mw-hero-input", heroInput],
    ["chat-dictate-btn", threadBtn],
    ["mw-hero-dictate-btn", heroBtn],
  ]);
  const toasts: Array<{ message: string; isError: boolean }> = [];
  const routeHandlers: Array<() => void> = [];
  FakeRecognition.instances = [];

  const sandbox: Record<string, unknown> = {
    console,
    setTimeout,
    clearTimeout,
    document: {
      getElementById: (id: string) => elements.get(id) || null,
    },
    window: speechSupported
      ? { SpeechRecognition: FakeRecognition, addEventListener: () => {} }
      : { addEventListener: () => {} },
    navigator: { language: options?.browserLanguage || "en-US" },
    Event: FakeEvent,
    activeMemberId: "member-1",
    chatCurrentMemberId: () => "member-1",
    state: {
      members: [{ id: "member-1", language: options?.memberLanguage ?? "es" }],
    },
    memberDetailCache: null,
    chatComposerConfig: (scope: string) =>
      scope === "hero"
        ? { input: "mw-hero-input", send: "mw-hero-send" }
        : { input: "chat-input", send: "chat-send" },
    toast: (message: string, isError?: boolean) =>
      toasts.push({ message, isError: Boolean(isError) }),
    memberVoiceStop: () => {},
    onRouteChange: (fn: () => void) => routeHandlers.push(fn),
  };

  createContext(sandbox);
  const source = read("ui/client/app/24-member-dictation.js");
  runInContext(
    `${source}
this.__dictation = {
  memberDictationStart,
  memberDictationStop,
  memberDictationCancel,
  memberDictationLanguage,
  memberDictationJoin,
  memberDictationState,
};`,
    sandbox,
  );

  const dictation = sandbox.__dictation as {
    memberDictationStart: (scope: string) => void;
    memberDictationStop: (scope?: string) => void;
    memberDictationCancel: () => void;
    memberDictationLanguage: () => string;
    memberDictationJoin: (left: string, right: string) => string;
    memberDictationState: { session: { active: boolean; scope: string } | null };
  };

  return {
    dictation,
    toasts,
    routeHandlers,
    threadInput,
    heroInput,
    threadCard,
    heroCard,
    threadBtn,
    heroBtn,
    sandbox,
    FakeRecognition,
  };
}

describe("member chat dictation", () => {
  it("adds dictate controls to the home, thread, and popped-out chat composers", () => {
    const html = read("ui/public/index.html");
    const threadForm = html.slice(html.indexOf('id="chat-form"'), html.indexOf("</form>", html.indexOf('id="chat-form"')));
    assert.match(threadForm, /id="chat-dictate-btn"/);
    assert.match(threadForm, /class="mw-tool-chip mw-dictate-chip"/);
    assert.match(threadForm, /class="mw-dictate-label">Dictate<\/span>/);

    const heroForm = html.slice(
      html.indexOf('id="mw-hero-form"'),
      html.indexOf("</form>", html.indexOf('id="mw-hero-form"')),
    );
    assert.match(heroForm, /id="mw-hero-dictate-btn"/);
    assert.match(heroForm, /class="mw-dictate-label">Dictate<\/span>/);

    const appJs = readClientAsset("app.js").text;
    assert.match(appJs, /function memberDictationStart\(/);
    assert.match(appJs, /function memberDictationStop\(/);
    assert.match(appJs, /function memberDictationCancel\(/);
    assert.match(appJs, /window\.webkitSpeechRecognition/);
    assert.match(appJs, /rec\.continuous = true;/);
    assert.match(appJs, /rec\.interimResults = true;/);

    const css = readClientAsset("styles.css").text;
    assert.match(css, /\.mw-dictate-chip\.is-listening/);
    assert.match(css, /\.mw-chat-popout \.mw-dictate-chip/);
    assert.match(css, /\.mw-composer-card\.is-dictating/);

    // Permissions-Policy must allow the portal's own pages to use the microphone.
    const headers = new Map<string, string>();
    applySecurityHeaders(
      { headers: {} } as never,
      { setHeader: (name: string, value: string) => headers.set(name, value) } as never,
    );
    assert.match(headers.get("permissions-policy") || "", /microphone=\(self\)/);
    assert.match(headers.get("permissions-policy") || "", /camera=\(\)/);
  });

  it("stops dictation when a message is sent, a chat is switched, or the route changes", () => {
    const submitJs = read("ui/client/app/18-chat-submit-and-workflow-actions.js");
    assert.match(submitJs, /async function submitMemberChatText\([\s\S]{0,120}memberDictationCancel\(\)/);
    assert.match(submitJs, /getElementById\("chat-form"\)\.addEventListener\("submit"[\s\S]{0,200}memberDictationCancel\(\)/);
    assert.match(submitJs, /getElementById\("new-chat-btn"\)\.addEventListener\("click"[\s\S]{0,200}memberDictationCancel\(\)/);

    const heroJs = read("ui/client/app/16-member-actions-and-workspace-files.js");
    assert.match(heroJs, /getElementById\("mw-hero-form"\)\?\.addEventListener\("submit"[\s\S]{0,200}memberDictationCancel\(\)/);

    const chatJs = read("ui/client/app/09-member-chat-and-logs.js");
    assert.match(chatJs, /function setMemberChatViewMode\(mode\) \{\s*if \(typeof memberDictationCancel === "function"\) memberDictationCancel\(\);/);
  });

  it("streams interim and final speech into the thread composer and toggles listening UI", () => {
    const h = createDictationHarness();
    h.threadInput.value = "Hello ";
    h.threadInput.selectionStart = 6;
    h.threadInput.selectionEnd = 6;

    h.dictation.memberDictationStart("thread");
    const rec = h.FakeRecognition.instances[0];
    assert.ok(rec);
    assert.equal(rec.lang, "es-ES");
    assert.equal(rec.continuous, true);
    assert.equal(rec.interimResults, true);
    assert.equal(rec.maxAlternatives, 1);
    assert.equal(rec.startCalls, 1);
    assert.equal(h.threadBtn.classList.contains("is-listening"), true);
    assert.equal(h.threadBtn.getAttribute("aria-pressed"), "true");
    assert.equal(h.threadBtn.label?.textContent, "Listening…");
    assert.equal(h.threadCard.classList.contains("is-dictating"), true);
    assert.equal(h.threadInput.focused, true);

    rec.emitResults([{ transcript: "hola", isFinal: false }]);
    assert.equal(h.threadInput.value, "Hello hola");
    assert.equal(h.threadInput.selectionStart, "Hello hola".length);

    rec.emitResults([{ transcript: "hola", isFinal: true }]);
    assert.equal(h.threadInput.value, "Hello hola");

    rec.emitResults(
      [
        { transcript: "hola", isFinal: true },
        { transcript: " mundo", isFinal: false },
      ],
      1,
    );
    assert.equal(h.threadInput.value, "Hello hola mundo");

    rec.emitResults(
      [
        { transcript: "hola", isFinal: true },
        { transcript: " mundo", isFinal: true },
      ],
      1,
    );
    assert.equal(h.threadInput.value, "Hello hola mundo");
    assert.ok(h.threadInput.inputEvents >= 3);

    h.dictation.memberDictationStop("thread");
    assert.equal(rec.stopCalls, 1);
    assert.equal(h.dictation.memberDictationState.session, null);
    assert.equal(h.threadBtn.classList.contains("is-listening"), false);
    assert.equal(h.threadBtn.getAttribute("aria-pressed"), "false");
    assert.equal(h.threadBtn.label?.textContent, "Dictate");
    assert.equal(h.threadCard.classList.contains("is-dictating"), false);
    assert.equal(h.threadInput.value, "Hello hola mundo");
  });

  it("inserts dictated text at the cursor and supports the hero composer", () => {
    const h = createDictationHarness();
    h.heroInput.value = "Hello world";
    h.heroInput.selectionStart = 6;
    h.heroInput.selectionEnd = 6;

    h.dictation.memberDictationStart("hero");
    const rec = h.FakeRecognition.instances[0];
    assert.equal(rec.lang, "es-ES");
    assert.equal(h.heroBtn.classList.contains("is-listening"), true);
    assert.equal(h.threadBtn.classList.contains("is-listening"), false);

    rec.emitResults([{ transcript: "hola", isFinal: true }]);
    assert.equal(h.heroInput.value, "Hello hola world");

    h.dictation.memberDictationStop("hero");
    assert.equal(h.dictation.memberDictationState.session, null);

    // Replacing a text selection works too.
    h.heroInput.value = "Hi there";
    h.heroInput.selectionStart = 3;
    h.heroInput.selectionEnd = 8;
    h.dictation.memberDictationStart("hero");
    const rec2 = h.FakeRecognition.instances[1];
    rec2.emitResults([{ transcript: "world", isFinal: true }]);
    assert.equal(h.heroInput.value, "Hi world");
    h.dictation.memberDictationStop("hero");
  });

  it("maps member reply languages and falls back to the browser locale", () => {
    const h = createDictationHarness({ memberLanguage: "zh-en", browserLanguage: "fr-FR" });
    assert.equal(h.dictation.memberDictationLanguage(), "zh-CN");

    (h.sandbox.state as { members: Array<{ id: string; language?: string }> }).members = [
      { id: "member-1" },
    ];
    assert.equal(h.dictation.memberDictationLanguage(), "fr-FR");

    (h.sandbox.state as { members: Array<{ id: string; language?: string }> }).members = [
      { id: "member-1", language: "es-en" },
    ];
    assert.equal(h.dictation.memberDictationLanguage(), "es-ES");

    assert.equal(h.dictation.memberDictationJoin("hello", "world"), "hello world");
    assert.equal(h.dictation.memberDictationJoin("hello", " world"), "hello world");
    assert.equal(h.dictation.memberDictationJoin("hello", ", world"), "hello, world");
    assert.equal(h.dictation.memberDictationJoin("", " hello"), "hello");
  });

  it("stops dictation cleanly when the operator types manually", () => {
    const h = createDictationHarness();
    h.threadInput.value = "Ready";
    h.threadInput.selectionStart = 5;
    h.threadInput.selectionEnd = 5;

    h.dictation.memberDictationStart("thread");
    const rec = h.FakeRecognition.instances[0];
    rec.emitResults([{ transcript: "for you", isFinal: true }]);
    assert.equal(h.threadInput.value, "Ready for you");

    // Simulate a manual keystroke: the composer fires a real input event.
    h.threadInput.value = "Ready for you!";
    h.threadInput.dispatchEvent(new FakeEvent("input", { bubbles: true }));
    assert.equal(rec.stopCalls, 1);
    assert.equal(h.dictation.memberDictationState.session, null);
    assert.equal(h.threadBtn.classList.contains("is-listening"), false);
    assert.equal(h.threadInput.value, "Ready for you!");
  });

  it("cancels dictation on send and ignores late recognition results", () => {
    const h = createDictationHarness();
    h.threadInput.value = "Hello";
    h.threadInput.selectionStart = 5;
    h.threadInput.selectionEnd = 5;

    h.dictation.memberDictationStart("thread");
    const rec = h.FakeRecognition.instances[0];
    rec.emitResults([{ transcript: "world", isFinal: false }]);
    assert.equal(h.threadInput.value, "Hello world");

    h.dictation.memberDictationCancel();
    assert.equal(rec.abortCalls, 1);
    assert.equal(h.dictation.memberDictationState.session, null);
    assert.equal(h.threadBtn.classList.contains("is-listening"), false);

    // The send handler clears the composer; late engine results must not write back.
    h.threadInput.value = "";
    rec.emitResults([{ transcript: "late words", isFinal: true }]);
    assert.equal(h.threadInput.value, "");

    // Route changes cancel as well.
    h.dictation.memberDictationStart("thread");
    assert.equal(h.routeHandlers.length, 1);
    h.routeHandlers[0]();
    assert.equal(h.dictation.memberDictationState.session, null);
  });

  it("auto-restarts after a silence pause while staying in listening mode", async () => {
    const h = createDictationHarness();
    h.dictation.memberDictationStart("thread");
    const rec = h.FakeRecognition.instances[0];
    rec.emitResults([{ transcript: "hello", isFinal: true }]);
    rec.emitResults(
      [
        { transcript: "hello", isFinal: true },
        { transcript: " world", isFinal: false },
      ],
      1,
    );
    assert.equal(h.threadInput.value, "hello world");

    // Chrome ends continuous sessions after silence; we keep listening.
    rec.emitEnd();
    assert.equal(h.dictation.memberDictationState.session?.active, true);
    assert.equal(h.threadInput.value, "hello world");
    assert.equal(h.FakeRecognition.instances.length, 1);

    await new Promise((resolve) => setTimeout(resolve, 240));
    assert.equal(h.FakeRecognition.instances.length, 2);
    const nextRec = h.FakeRecognition.instances[1];
    assert.equal(nextRec.startCalls, 1);
    assert.equal(h.threadBtn.classList.contains("is-listening"), true);

    nextRec.emitResults([{ transcript: " again", isFinal: true }]);
    assert.equal(h.threadInput.value, "hello world again");
    h.dictation.memberDictationCancel();
  });

  it("shows helpful errors for denied microphones and unsupported browsers", () => {
    const h = createDictationHarness();
    h.dictation.memberDictationStart("thread");
    const rec = h.FakeRecognition.instances[0];
    rec.emitError("not-allowed");
    assert.equal(h.dictation.memberDictationState.session, null);
    assert.equal(h.threadBtn.classList.contains("is-listening"), false);
    assert.match(h.toasts.at(-1)?.message || "", /Microphone access is blocked/);
    assert.equal(h.toasts.at(-1)?.isError, true);

    const unsupported = createDictationHarness({ speechRecognition: false });
    unsupported.dictation.memberDictationStart("thread");
    assert.match(unsupported.toasts.at(-1)?.message || "", /isn't supported in this browser/);
    assert.equal(unsupported.toasts.at(-1)?.isError, true);
  });
});

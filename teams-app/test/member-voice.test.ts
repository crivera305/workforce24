import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { createContext, runInContext } from "node:vm";
import { withTeam } from "../bot/lib/paths.js";
import {
  createMember,
  duplicateMember,
  getMemberDetail,
  normalizeMemberVoiceConfig,
  readMember,
  updateMember,
} from "../bot/lib/team.js";
import { createTeam, deleteTeam } from "../bot/lib/team-settings.js";
import {
  EDGE_TTS_VOICES,
  buildTtsProsody,
  buildTtsSsml,
  generateSecMsGec,
  hashSecMsGecV2,
  resolveTtsVoice,
  splitTtsText,
  synthesizeSpeech,
  synthesizeSpeechStream,
} from "../ui/tts/edge-tts.js";

const ROOT = join(import.meta.dirname, "..");

function loadVoiceClientHelpers(): {
  memberVoiceSpeechText: (rawText: string, opts?: { summarizeLong?: boolean }) => string;
  memberVoiceExtractTldr: (rawText: string) => string;
} {
  const source = readFileSync(join(ROOT, "ui/client/app/19-member-voice.js"), "utf8");
  const sandbox: Record<string, unknown> = {
    document: { getElementById: () => null, querySelectorAll: () => [] },
    window: {},
    Element: class {},
    console,
  };
  createContext(sandbox);
  runInContext(
    `${source}\nthis.__voiceHelpers = { memberVoiceSpeechText, memberVoiceExtractTldr };`,
    sandbox,
  );
  return sandbox.__voiceHelpers as {
    memberVoiceSpeechText: (rawText: string, opts?: { summarizeLong?: boolean }) => string;
    memberVoiceExtractTldr: (rawText: string) => string;
  };
}

describe("member voice configuration", () => {
  it("normalizes defaults and clamps voice tuning", () => {
    const defaults = normalizeMemberVoiceConfig({});
    assert.deepEqual(defaults, {
      enabled: false,
      auto_speak: true,
      voice_uri: "",
      voice_name: "",
      lang: "en-US",
      rate: 1,
      pitch: 1,
      volume: 1,
    });

    const clamped = normalizeMemberVoiceConfig({
      enabled: true,
      auto_speak: false,
      voice_uri: "  voice://samantha  ",
      voice_name: "Samantha",
      lang: "en-GB",
      rate: 9,
      pitch: -4,
      volume: 3,
    });
    assert.equal(clamped.enabled, true);
    assert.equal(clamped.auto_speak, false);
    assert.equal(clamped.voice_uri, "voice://samantha");
    assert.equal(clamped.voice_name, "Samantha");
    assert.equal(clamped.lang, "en-GB");
    assert.equal(clamped.rate, 2);
    assert.equal(clamped.pitch, 0);
    assert.equal(clamped.volume, 1);
  });

  it("persists per-member voice settings and merges partial updates", async () => {
    const teamId = `test-member-voice-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    createTeam({ id: teamId, name: "Member Voice Test Team" });
    try {
      await withTeam(teamId, async () => {
        await createMember({
          id: "voice-member",
          name: "Voice Member",
          description: "Speaks",
          model: "auto",
          apps: [],
        });

        assert.equal(readMember("voice-member").voice, undefined);

        const updated = await updateMember("voice-member", {
          voice: {
            enabled: true,
            auto_speak: true,
            voice_uri: "google-us",
            voice_name: "Google US English",
            lang: "en-US",
            rate: 1.25,
            pitch: 1,
            volume: 0.8,
          },
        });
        assert.equal(updated.voice?.enabled, true);
        assert.equal(updated.voice?.voice_name, "Google US English");
        assert.equal(updated.voice?.rate, 1.25);

        // Partial patch keeps saved voice selection and only toggles enabled.
        const patched = await updateMember("voice-member", {
          voice: { enabled: false },
        });
        assert.equal(patched.voice?.enabled, false);
        assert.equal(patched.voice?.auto_speak, true);
        assert.equal(patched.voice?.voice_uri, "google-us");
        assert.equal(patched.voice?.voice_name, "Google US English");
        assert.equal(patched.voice?.volume, 0.8);

        const detail = getMemberDetail("voice-member");
        assert.equal(detail.member.voice?.enabled, false);
        assert.equal(detail.member.voice?.rate, 1.25);

        const copy = await duplicateMember("voice-member", { id: "voice-member-copy" });
        assert.equal(copy.voice?.voice_name, "Google US English");
        assert.equal(readMember("voice-member-copy").voice?.rate, 1.25);
      });
    } finally {
      deleteTeam(teamId);
    }
  });

  it("offers top 5 curated neural female and male voices", () => {
    const female = EDGE_TTS_VOICES.filter((voice) => voice.gender === "female");
    const male = EDGE_TTS_VOICES.filter((voice) => voice.gender === "male");
    assert.equal(female.length, 5);
    assert.equal(male.length, 5);
    assert.equal(new Set(EDGE_TTS_VOICES.map((voice) => voice.id)).size, 10);
    for (const voice of EDGE_TTS_VOICES) {
      assert.match(voice.id, /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z0-9]+Neural$/);
      assert.ok(voice.name.length > 0);
    }

    assert.equal(resolveTtsVoice("edge:en-US-AvaMultilingualNeural")?.name, "Ava");
    assert.equal(resolveTtsVoice("en-US-AndrewMultilingualNeural")?.gender, "male");
    assert.equal(resolveTtsVoice("not a voice"), null);
    assert.equal(resolveTtsVoice(""), null);
  });

  it("maps prosody, escapes SSML, and chunks long speech text", () => {
    assert.deepEqual(buildTtsProsody({ rate: 1, pitch: 1, volume: 1 }), {
      rate: "+0%",
      pitch: "+0Hz",
      volume: "+0%",
    });
    assert.deepEqual(buildTtsProsody({ rate: 1.25, pitch: 1.5, volume: 0.6 }), {
      rate: "+25%",
      pitch: "+10Hz",
      volume: "-40%",
    });
    const ssml = buildTtsSsml("Tom & Jerry <say>", EDGE_TTS_VOICES[0], buildTtsProsody({}));
    assert.match(ssml, /<voice name="en-US-AvaMultilingualNeural">/);
    assert.match(ssml, /Tom &amp; Jerry &lt;say&gt;/);
    assert.match(ssml, /xml:lang="en-US"/);

    const long = "This is a sentence for chunking. ".repeat(120);
    const chunks = splitTtsText(long, 300);
    assert.ok(chunks.length > 1);
    for (const chunk of chunks) {
      assert.ok(chunk.length <= 300, `chunk too long: ${chunk.length}`);
      assert.ok(chunk.length > 0);
    }
    assert.equal(chunks.join(" ").replace(/\s+/g, " "), long.trim().replace(/\s+/g, " "));

    // Default chunking stays small so streaming starts playing quickly and
    // long replies do not time out as a single synthesis request.
    const defaultChunks = splitTtsText(long);
    assert.ok(defaultChunks.length > chunks.length);
    for (const chunk of defaultChunks) {
      assert.ok(chunk.length <= 300, `default chunk too long: ${chunk.length}`);
    }
  });

  it("builds stable Edge Sec-MS-GEC tokens and rejects bad synthesis inputs", async () => {
    const token = hashSecMsGecV2("1337000000000000006A5AA1D4EAFF4E9FB37E23D68491D6F4");
    assert.equal(
      token,
      "984D6CC47201AEF9-12ADFC0469C7A286FB2DCC2702420B67CC766F44885869FE205A085B6CC5E83A",
    );
    assert.match(generateSecMsGec(Date.UTC(2026, 0, 1)), /^[0-9A-F]{16}-[0-9A-F]{64}$/);
    // Same 5-minute window -> identical token.
    const a = generateSecMsGec(Date.UTC(2026, 0, 1, 0, 0, 10));
    const b = generateSecMsGec(Date.UTC(2026, 0, 1, 0, 4, 50));
    assert.equal(a, b);

    await assert.rejects(() => synthesizeSpeech({ text: "hi", voice: "bad voice" }), /Unknown/);
    await assert.rejects(
      () => synthesizeSpeech({ text: "   ", voice: EDGE_TTS_VOICES[0].id }),
      /Text is required/,
    );
    await assert.rejects(
      () => synthesizeSpeech({ text: "x".repeat(20_000), voice: EDGE_TTS_VOICES[0].id }),
      /too long/,
    );
    await assert.rejects(
      () => synthesizeSpeechStream({ text: "hi", voice: "bad voice" }, () => {}),
      /Unknown/,
    );
  });

  it("wires member settings UI and chat playback to neural and browser speech", () => {
    const html = readFileSync(join(ROOT, "ui/public/index.html"), "utf8");
    assert.match(html, /id="settings-voice-enabled"/);
    assert.match(html, /id="settings-voice-select"/);
    assert.match(html, /id="settings-voice-preview"/);

    const voiceScript = readFileSync(join(ROOT, "ui/client/app/19-member-voice.js"), "utf8");
    assert.match(voiceScript, /speechSynthesis/);
    assert.match(voiceScript, /SpeechSynthesisUtterance/);
    assert.match(voiceScript, /function memberVoiceMaybeAutoSpeakReply/);
    assert.match(voiceScript, /MEMBER_VOICE_CURATED/);
    assert.match(voiceScript, /MEMBER_VOICE_NEURAL/);
    assert.match(voiceScript, /Female — Neural voices \(best 5\)/);
    assert.match(voiceScript, /Male — Neural voices \(best 5\)/);
    assert.match(voiceScript, /Female — Browser fallback \(offline\)/);
    assert.match(voiceScript, /Male — Browser fallback \(offline\)/);
    assert.match(voiceScript, /MEMBER_VOICE_EXCLUDED/);
    assert.match(voiceScript, /memberVoiceBrowserIsGood/);
    assert.match(voiceScript, /picked\.length >= 5/);
    assert.match(voiceScript, /function memberVoiceFormConfig/);
    assert.match(voiceScript, /function memberVoiceSpeakNeural/);
    assert.match(voiceScript, /AbortController/);
    assert.match(voiceScript, /MediaSource/);
    assert.match(voiceScript, /stream: true/);
    assert.match(voiceScript, /\/api\/team\/\$\{encodeURIComponent\(activeTeamId\)\}\/tts/);
    const ttsRoute = readFileSync(join(ROOT, "ui/routes/tts.ts"), "utf8");
    assert.match(ttsRoute, /synthesizeSpeechStream/);
    assert.match(ttsRoute, /application\/x-ndjson/);

    const chatScript = readFileSync(join(ROOT, "ui/client/app/09-member-chat-and-logs.js"), "utf8");
    assert.match(chatScript, /chat-speak-btn/);
    assert.match(chatScript, /data-speak-idx/);

    const settingsScript = readFileSync(
      join(ROOT, "ui/client/app/16-member-actions-and-workspace-files.js"),
      "utf8",
    );
    assert.match(settingsScript, /voice: memberVoiceFormConfig\(\)/);

    const submitScript = readFileSync(
      join(ROOT, "ui/client/app/18-chat-submit-and-workflow-actions.js"),
      "utf8",
    );
    assert.match(submitScript, /memberVoiceMaybeAutoSpeakReply/);
    assert.match(submitScript, /memberVoiceStop\(\)/);

    const detailScript = readFileSync(
      join(ROOT, "ui/client/app/11-member-catalog-and-detail.js"),
      "utf8",
    );
    assert.match(detailScript, /renderMemberVoiceSettings\(e\)/);
  });
});

describe("member voice spoken TL;DR", () => {
  it("speaks only an explicit TL;DR and leaves the detailed write-up out of speech", () => {
    const { memberVoiceSpeechText, memberVoiceExtractTldr } = loadVoiceClientHelpers();
    const reply = [
      "**TL;DR:** The deploy is blocked on a failing migration test.",
      "",
      "## Details",
      "- Fix the migration ordering first.",
      "- Re-run the full suite in the 7.2 container.",
    ].join("\n");
    assert.equal(
      memberVoiceExtractTldr(reply),
      "The deploy is blocked on a failing migration test.",
    );
    assert.equal(
      memberVoiceSpeechText(reply),
      "The deploy is blocked on a failing migration test.",
    );

    const headingReply = "## TL;DR\n\nShip after adding the 7.2 check.\n\n## Why\nLots of detail.";
    assert.equal(memberVoiceSpeechText(headingReply), "Ship after adding the 7.2 check.");

    const bulletReply = "**TL;DR:**\n\n- First point.\n- Second point.\n\n## Body\nMore.";
    assert.equal(memberVoiceSpeechText(bulletReply), "First point. Second point.");
  });

  it("summarizes long replies without a TL;DR and speaks short replies in full", () => {
    const { memberVoiceSpeechText } = loadVoiceClientHelpers();
    const longReply = [
      "Test Plan — PR #32 (fixes-features-after-migration → master).",
      "",
      "Why this PR: It's the only non-docs change queued for master (~2.6K files, ranked MEDIUM release risk). Everything below is scoped to the 10 changed files.",
      "",
      "1. Happy paths",
      "- Customer CRUD: Create / edit / deactivate a company as admin.",
      "- Company selection: Log in as a user with multiple companies.",
      "- Participant document: create, attach, view, edit, delete.",
      "- Broadcast messages: email as super admin.",
      "",
      "2. Edge cases",
      "- Participant with no documents; duplicate document upload.",
      "- Session expiry mid-selection.",
      "",
      "3. Regression",
      "- Run the full suite in the 7.2 runtime before sign-off.",
    ].join("\n");
    const spoken = memberVoiceSpeechText(longReply);
    assert.ok(spoken.length <= 320, `spoken summary too long: ${spoken.length}`);
    assert.match(spoken, /^Test Plan — PR #32/);
    assert.equal(spoken.includes("Broadcast messages"), false);
    assert.equal(spoken.includes("(\n|##|\|)"), false);

    assert.equal(memberVoiceSpeechText("Done. I updated the file."), "Done. I updated the file.");
    assert.equal(
      memberVoiceSpeechText("Short **bold** reply with `code`."),
      "Short **bold** reply with `code`.",
      "short replies are markdown-cleaned later, not summarized",
    );
  });

  it("wires speech text preparation and prompts members to lead long replies with a TL;DR", () => {
    const voiceScript = readFileSync(join(ROOT, "ui/client/app/19-member-voice.js"), "utf8");
    assert.match(voiceScript, /function memberVoiceExtractTldr/);
    assert.match(voiceScript, /function memberVoiceSpeechText/);
    assert.match(voiceScript, /function memberVoiceMessageTldr/);
    assert.match(voiceScript, /function memberVoiceMessageBodyForDisplay/);
    assert.match(
      voiceScript,
      /const speechText =\s*storedTldr \|\| memberVoiceSpeechText\(rawText, \{ summarizeLong: opts\.summarizeLong \}\);/,
    );

    const chatSource = readFileSync(join(ROOT, "bot/lib/member-prompt.ts"), "utf8");
    assert.match(chatSource, /start with a spoken TL;DR/);
    assert.match(chatSource, /\*\*TL;DR:\*\*/);
    assert.match(chatSource, /reads only the TL;DR aloud for long replies/);
    assert.match(chatSource, /like a person talking, not a technical summary/);
    assert.match(chatSource, /Spoken TL;DR example:/);
    assert.match(chatSource, /about 40–70 words/);
  });
});

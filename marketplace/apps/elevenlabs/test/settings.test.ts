import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { dirname } from "node:path";
import { describe, it } from "node:test";
import { memberWorkspaceDir } from "../../../../bot/lib/paths.js";
import {
  applyRecordingDisclosureToGreeting,
  normalizeElevenLabsAgentSettings,
  readMemberElevenLabsPublicSettings,
  resolveMemberElevenLabsAgentId,
  resolveMemberElevenLabsPhoneNumberId,
  resolveMemberElevenLabsVoiceId,
  resolveMemberElevenLabsVoiceSettings,
  saveMemberElevenLabsSettings,
} from "../host/elevenlabs-app.js";

describe("ElevenLabs member settings", () => {
  it("stores ElevenLabs agent and phone number IDs independently per member", () => {
    const memberA = "test-elevenlabs-member-a";
    const memberB = "test-elevenlabs-member-b";
    try {
      saveMemberElevenLabsSettings(memberA, {
        agent_id: "agent_alpha",
        agent_phone_number_id: "phnum_alpha",
        voice_id: "voice_alpha",
      });
      saveMemberElevenLabsSettings(memberB, {
        agent_id: "agent_beta",
        agent_phone_number_id: "phnum_beta",
        voice_id: "voice_beta",
      });

      assert.equal(resolveMemberElevenLabsAgentId(memberA), "agent_alpha");
      assert.equal(resolveMemberElevenLabsPhoneNumberId(memberA), "phnum_alpha");
      assert.equal(resolveMemberElevenLabsVoiceId(memberA), "voice_alpha");

      assert.equal(resolveMemberElevenLabsAgentId(memberB), "agent_beta");
      assert.equal(resolveMemberElevenLabsPhoneNumberId(memberB), "phnum_beta");
      assert.equal(resolveMemberElevenLabsVoiceId(memberB), "voice_beta");

      assert.equal(resolveMemberElevenLabsAgentId(memberA, "agent_override"), "agent_override");

      const pubA = readMemberElevenLabsPublicSettings(memberA);
      assert.equal(pubA.agent_id, "agent_alpha");
      assert.equal(pubA.agent_phone_number_id, "phnum_alpha");
      assert.equal(pubA.voice_id, "voice_alpha");
      assert.equal(pubA.settings.language, "en");

      saveMemberElevenLabsSettings(memberA, {
        settings: {
          first_message: "Hello from Alpha!",
          language: "es",
          llm: "claude-3-5-sonnet",
          temperature: 1.5,
          speed: 0.5,
          interruptions_enabled: false,
        },
      });
      const afterSettings = readMemberElevenLabsPublicSettings(memberA);
      assert.equal(afterSettings.agent_id, "agent_alpha");
      assert.equal(afterSettings.settings.first_message, "Hello from Alpha!");
      assert.equal(afterSettings.settings.language, "es");
      assert.equal(afterSettings.settings.llm, "claude-3-5-sonnet");
      assert.equal(afterSettings.settings.temperature, 1);
      assert.equal(afterSettings.settings.speed, 0.7);
      assert.equal(afterSettings.settings.interruptions_enabled, false);

      saveMemberElevenLabsSettings(memberA, { agent_id: "agent_alpha_v2" });
      const afterConfig = resolveMemberElevenLabsVoiceSettings(memberA);
      assert.equal(resolveMemberElevenLabsAgentId(memberA), "agent_alpha_v2");
      assert.equal(afterConfig.first_message, "Hello from Alpha!");
      assert.equal(afterConfig.language, "es");

      const normalized = normalizeElevenLabsAgentSettings({
        turn_timeout: 999,
        max_duration_seconds: 5,
      });
      assert.equal(normalized.turn_timeout, 60);
      assert.equal(normalized.max_duration_seconds, 30);
    } finally {
      rmSync(dirname(memberWorkspaceDir(memberA)), { recursive: true, force: true });
      rmSync(dirname(memberWorkspaceDir(memberB)), { recursive: true, force: true });
    }
  });

  it("applies per-member call recording disclosure only when recording & disclosure are enabled", () => {
    const baseGreeting = "Hi, you've reached VisitorHive Support. How can I help your team today?";

    assert.equal(
      applyRecordingDisclosureToGreeting(baseGreeting, {
        record_calls: false,
        recording_disclosure_enabled: true,
        recording_disclosure_text: "This call may be recorded for quality and support tracking.",
      }),
      baseGreeting,
    );

    assert.equal(
      applyRecordingDisclosureToGreeting(baseGreeting, {
        record_calls: true,
        recording_disclosure_enabled: true,
        recording_disclosure_text: "This call may be recorded for quality and support tracking.",
      }),
      `${baseGreeting} This call may be recorded for quality and support tracking.`,
    );

    const alreadyDisclosed =
      "Hi, VisitorHive Support here — this call may be recorded for quality assurance. How can I help?";
    assert.equal(
      applyRecordingDisclosureToGreeting(alreadyDisclosed, {
        record_calls: true,
        recording_disclosure_enabled: true,
        recording_disclosure_text: "This call may be recorded for quality and support tracking.",
      }),
      alreadyDisclosed,
    );

    assert.equal(
      applyRecordingDisclosureToGreeting(baseGreeting, {
        record_calls: true,
        recording_disclosure_enabled: false,
        recording_disclosure_text: "This call may be recorded for quality and support tracking.",
      }),
      baseGreeting,
    );
  });
});

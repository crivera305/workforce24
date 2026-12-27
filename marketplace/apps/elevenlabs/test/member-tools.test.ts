import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildElevenlabsMemberTools } from "../host/member-tools.js";

describe("ElevenLabs chat member tools", () => {
  it("exposes text-to-speech when the tts tool or synthesize procedure is assigned", () => {
    const names = buildElevenlabsMemberTools({
      memberId: "elevenlabs-tools-test",
      secrets: { ELEVENLABS_API_KEY: true },
      apps: [
        {
          id: "elevenlabs",
          assignment: {
            permissions: {
              tools: ["elevenlabs.speech"],
              procedures: ["elevenlabs.speech.synthesize"],
            },
          },
        },
      ],
    }).map((tool) => tool.name);
    assert.ok(names.includes("elevenlabs_synthesize_speech"));
  });
});

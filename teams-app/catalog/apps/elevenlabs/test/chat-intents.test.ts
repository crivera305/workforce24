import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  wantsElevenLabsAgentList,
  wantsElevenLabsCallHistory,
  wantsElevenLabsPhoneNumberList,
  wantsElevenLabsVoiceList,
} from "../host/chat.js";

describe("ElevenLabs chat intent guards", () => {
  it("matches direct ElevenLabs read intents while leaving complex/write prompts to the LLM", () => {
    assert.equal(wantsElevenLabsAgentList("List our ElevenLabs voice agents"), true);
    assert.equal(wantsElevenLabsAgentList("What ElevenLabs agents do we have?"), true);
    assert.equal(wantsElevenLabsAgentList("Show voice agents"), true);
    assert.equal(wantsElevenLabsAgentList("elevenlabs voice agents"), true);
    assert.equal(wantsElevenLabsAgentList("List our ElevenLabs voices"), false);
    assert.equal(wantsElevenLabsAgentList("List our ElevenLabs phone numbers"), false);
    assert.equal(
      wantsElevenLabsAgentList("List our ElevenLabs voice agents and rewrite their prompts"),
      false,
    );
    assert.equal(wantsElevenLabsAgentList("Create a new ElevenLabs voice agent"), false);
    assert.equal(wantsElevenLabsAgentList("List our ElevenLabs voice agents\nwith extra context"), false);

    assert.equal(wantsElevenLabsVoiceList("List our ElevenLabs voices"), true);
    assert.equal(wantsElevenLabsVoiceList("What 11labs voices are available?"), true);
    assert.equal(wantsElevenLabsVoiceList("List our ElevenLabs voice agents"), false);

    assert.equal(wantsElevenLabsPhoneNumberList("List our ElevenLabs phone numbers"), true);
    assert.equal(wantsElevenLabsPhoneNumberList("Show elevenlabs numbers"), true);
    assert.equal(wantsElevenLabsPhoneNumberList("List our Twilio phone numbers"), false);

    assert.equal(wantsElevenLabsCallHistory("Show recent ElevenLabs calls"), true);
    assert.equal(wantsElevenLabsCallHistory("List our ElevenLabs call history"), true);
    assert.equal(wantsElevenLabsCallHistory("Place an ElevenLabs call to +15551234567"), false);
  });
});

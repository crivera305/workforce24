import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  wantsTwilioMessageList,
  wantsTwilioPhoneNumberList,
} from "../host/chat.js";

describe("Twilio chat intent guards", () => {
  it("matches direct Twilio read intents while leaving write prompts to the LLM", () => {
    assert.equal(wantsTwilioPhoneNumberList("List our Twilio phone numbers"), true);
    assert.equal(wantsTwilioPhoneNumberList("What Twilio mobile numbers do we own?"), true);
    assert.equal(wantsTwilioPhoneNumberList("Buy a new Twilio phone number"), false);

    assert.equal(wantsTwilioMessageList("Show recent Twilio SMS messages"), true);
    assert.equal(wantsTwilioMessageList("List Twilio texts"), true);
    assert.equal(wantsTwilioMessageList("Send a Twilio SMS to +15551234567"), false);
  });
});

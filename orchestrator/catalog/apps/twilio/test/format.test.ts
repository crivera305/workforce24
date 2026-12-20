import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_TWILIO_TTS_VOICE,
  TWILIO_TTS_VOICES,
  buildTwilioSayTwiml,
  escapeTwimlText,
  formatTwilioMessages,
  formatTwilioPhoneNumbers,
  normalizeTwilioPhoneNumber,
  resolveTwilioVoiceLanguage,
} from "../host/twilio.js";

describe("Twilio format helpers", () => {
  it("normalizes E.164 phone numbers and rejects invalid values", () => {
    assert.equal(normalizeTwilioPhoneNumber(" +44 20 7946 0958 "), "+442079460958");
    assert.throws(() => normalizeTwilioPhoneNumber("+0123456"), /E\.164/);
  });

  it("escapes XML special characters in TwiML text", () => {
    assert.equal(
      escapeTwimlText(`Hi <Sam> & "Alex" 'now'`),
      "Hi &lt;Sam&gt; &amp; &quot;Alex&quot; &apos;now&apos;",
    );
  });

  it("formats number and message summaries", () => {
    assert.match(
      formatTwilioPhoneNumbers([
        {
          sid: "PN123",
          phone_number: "+15551234567",
          friendly_name: "Main Line",
          sms: true,
          voice: true,
          mms: false,
        },
      ]),
      /\+15551234567.*SMS\/Voice/,
    );
    assert.match(
      formatTwilioMessages([
        {
          sid: "SM123",
          direction: "outbound-api",
          status: "delivered",
          from: "+15551234567",
          to: "+15557654321",
          body: "Your table is ready",
          date_sent: null,
        },
      ]),
      /Your table is ready/,
    );
  });

  it("builds TwiML <Say> with natural default Generative voice and matching locale", () => {
    const defaultXml = buildTwilioSayTwiml("Hello & welcome!");
    assert.equal(
      defaultXml,
      `<Response><Say voice="${DEFAULT_TWILIO_TTS_VOICE}" language="en-US">Hello &amp; welcome!</Say></Response>`,
    );
    const ukXml = buildTwilioSayTwiml("Cheerio", { voice: "Polly.Amy-Generative" });
    assert.equal(
      ukXml,
      '<Response><Say voice="Polly.Amy-Generative" language="en-GB">Cheerio</Say></Response>',
    );
    const esXml = buildTwilioSayTwiml("Hola", { voice: "Polly.Lupe-Generative" });
    assert.equal(
      esXml,
      '<Response><Say voice="Polly.Lupe-Generative" language="es-US">Hola</Say></Response>',
    );
    assert.equal(resolveTwilioVoiceLanguage("Google.fr-FR-Chirp3-HD-Aoede"), "fr-FR");
    assert.ok(TWILIO_TTS_VOICES.length >= 20);
  });
});

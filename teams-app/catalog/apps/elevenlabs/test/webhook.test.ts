import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import {
  extractElevenLabsWebhookInput,
  isElevenLabsWebhookRequest,
  verifyElevenLabsSignature,
} from "../host/elevenlabs-webhook.js";

function signElevenLabsBody(rawBody: string, secret: string, timestamp: number): string {
  const digest = createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`, "utf8")
    .digest("hex");
  return `t=${timestamp},v0=${digest}`;
}

describe("ElevenLabs post-call webhook helpers", () => {
  it("verifies valid ElevenLabs-Signature HMAC-SHA256 headers and rejects invalid ones", () => {
    const secret = "wsec_test_secret_1234567890abcdef";
    const now = 1797530000;
    const rawBody = JSON.stringify({
      type: "post_call_transcription",
      event_timestamp: now,
      data: {
        agent_id: "agent_2101ma2540fqfkvbda5nga1p235t",
        conversation_id: "conv_7101ma2g2b8resbsavbd1wg8q67m",
      },
    });
    const sig = signElevenLabsBody(rawBody, secret, now);

    const ok = verifyElevenLabsSignature(rawBody, sig, secret, { nowSeconds: now + 5 });
    assert.equal(ok.ok, true);

    const tampered = verifyElevenLabsSignature(`${rawBody} `, sig, secret, { nowSeconds: now + 5 });
    assert.equal(tampered.ok, false);

    const wrongSecret = verifyElevenLabsSignature(rawBody, sig, "wsec_wrong_secret", {
      nowSeconds: now + 5,
    });
    assert.equal(wrongSecret.ok, false);

    const expired = verifyElevenLabsSignature(rawBody, sig, secret, {
      nowSeconds: now + 60 * 60,
    });
    assert.equal(expired.ok, false);
  });

  it("extracts flat workflow inputs from post_call_transcription and ignores non-transcription events", () => {
    const payload = {
      type: "post_call_transcription",
      event_timestamp: 1797530000,
      data: {
        agent_id: "agent_2101ma2540fqfkvbda5nga1p235t",
        agent_name: "Customer Support",
        conversation_id: "conv_7101ma2g2b8resbsavbd1wg8q67m",
        status: "done",
        metadata: {
          phone_call: {
            external_number: "+17862173303",
            agent_number: "+12183538593",
            call_sid: "CAdb131ff567aa3e34a1912f44e2986eb8",
          },
        },
        analysis: {
          call_summary_title: "VisitorHive Login Issue",
          transcript_summary: "Caller reported a login redirect loop.",
          data_collection_results: {
            caller_name: { value: "Chris" },
          },
        },
      },
    };

    assert.equal(isElevenLabsWebhookRequest(payload), true);

    const extracted = extractElevenLabsWebhookInput(payload, {
      expectedAgentId: "agent_2101ma2540fqfkvbda5nga1p235t",
    });
    assert.equal(extracted.shouldTrigger, true);
    assert.equal(extracted.conversationId, "conv_7101ma2g2b8resbsavbd1wg8q67m");
    assert.equal(extracted.input.conversation_id, "conv_7101ma2g2b8resbsavbd1wg8q67m");
    assert.equal(extracted.input.caller_phone, "+17862173303");
    assert.equal(extracted.input.call_sid, "CAdb131ff567aa3e34a1912f44e2986eb8");
    assert.equal(extracted.input.call_summary_title, "VisitorHive Login Issue");

    const wrongAgent = extractElevenLabsWebhookInput(payload, {
      expectedAgentId: "agent_other",
    });
    assert.equal(wrongAgent.shouldTrigger, false);

    const audioEvent = extractElevenLabsWebhookInput({
      type: "post_call_audio",
      data: {
        agent_id: "agent_2101ma2540fqfkvbda5nga1p235t",
        conversation_id: "conv_7101ma2g2b8resbsavbd1wg8q67m",
      },
    });
    assert.equal(audioEvent.shouldTrigger, false);
  });
});

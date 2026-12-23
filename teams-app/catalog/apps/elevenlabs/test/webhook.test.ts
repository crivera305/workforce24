import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import {
  buildConversationWebhookInfo,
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

  it("builds end-to-end conversation webhook info with delivery, endpoint and executions", () => {
    const info = buildConversationWebhookInfo({
      deliveries: [
        {
          event: "transcript",
          status: "failed",
          reason: "configuration_error",
          http_status_code: null,
          webhook_id: "wh_old",
          attempts: 0,
          updated_at_unix_secs: 1797963870,
        },
      ],
      configuredWebhookId: "wh_new",
      events: ["transcript"],
      webhooks: [
        {
          webhook_id: "wh_old",
          name: "Old endpoint",
          url: "https://old.example.test/webhook",
          disabled: true,
        },
        {
          webhook_id: "wh_new",
          name: "New endpoint",
          url: "https://new.example.test/webhook",
          disabled: false,
        },
      ],
      executions: [
        {
          id: "EX-00002",
          workflow_id: "wf-support",
          workflow_name: "Support Call",
          status: "completed",
          created_at: "2026-12-22T18:30:00.000Z",
          updated_at: "2026-12-22T18:30:05.000Z",
          duration_ms: 5000,
          steps: { total: 3, succeeded: 3, failed: 0, skipped: 0 },
        },
        {
          id: "EX-00001",
          workflow_id: "wf-support",
          workflow_name: "Support Call",
          status: "failed",
          created_at: "2026-12-22T18:00:00.000Z",
          updated_at: "2026-12-22T18:00:05.000Z",
          duration_ms: 5000,
          steps: { total: 3, succeeded: 1, failed: 2, skipped: 0 },
        },
      ],
    });

    assert.equal(info.configured, true);
    assert.equal(info.configured_webhook_id, "wh_new");
    assert.equal(info.configured_webhook?.name, "New endpoint");
    assert.equal(info.delivery?.status, "failed");
    assert.equal(info.delivery?.reason, "configuration_error");
    assert.equal(info.delivery?.webhook_id, "wh_old");
    assert.equal(info.delivery?.webhook_name, "Old endpoint");
    assert.equal(info.delivery?.webhook_url, "https://old.example.test/webhook");
    assert.equal(info.delivery?.webhook_disabled, true);
    assert.deepEqual(
      info.executions.map((e) => e.id),
      ["EX-00002", "EX-00001"],
    );
  });

  it("reports webhook delivered status and handles unconfigured conversations", () => {
    const delivered = buildConversationWebhookInfo({
      deliveries: [
        {
          event: "transcript",
          status: "delivered",
          reason: null,
          http_status_code: 200,
          webhook_id: "wh_new",
          attempts: 1,
          updated_at_unix_secs: 1797547276,
        },
      ],
      configuredWebhookId: "wh_new",
      webhooks: [
        {
          webhook_id: "wh_new",
          name: "New endpoint",
          url: "https://new.example.test/webhook",
          disabled: false,
        },
      ],
    });
    assert.equal(delivered.delivery?.status, "delivered");
    assert.equal(delivered.delivery?.http_status_code, 200);
    assert.equal(delivered.delivery?.webhook_disabled, false);

    const unconfigured = buildConversationWebhookInfo({
      deliveries: [
        {
          event: "transcript",
          status: "skipped",
          reason: "not_configured",
          http_status_code: null,
          webhook_id: null,
          attempts: 0,
          updated_at_unix_secs: 1797546359,
        },
      ],
      configuredWebhookId: null,
    });
    assert.equal(unconfigured.configured, false);
    assert.equal(unconfigured.delivery?.reason, "not_configured");
    assert.equal(unconfigured.delivery?.webhook_name, null);
    assert.deepEqual(unconfigured.executions, []);
  });
});

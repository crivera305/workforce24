import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatElevenLabsAgents,
  formatElevenLabsConversation,
  formatElevenLabsConversationList,
  normalizeE164PhoneNumber,
} from "../host/elevenlabs.js";

describe("ElevenLabs format helpers", () => {
  it("normalizes E.164 phone numbers and rejects invalid values", () => {
    assert.equal(normalizeE164PhoneNumber("+1 (555) 123-4567"), "+15551234567");
    assert.throws(() => normalizeE164PhoneNumber("555-123-4567"), /E\.164/);
  });

  it("formats agent and conversation summaries", () => {
    assert.match(
      formatElevenLabsAgents([
        { agent_id: "agent_123", name: "Receptionist", created_at_unix_secs: null, tags: [] },
      ]),
      /Receptionist \(agent_123\)/,
    );
    assert.match(
      formatElevenLabsConversation({
        conversation_id: "conv_1",
        agent_id: "agent_123",
        agent_name: "Customer Support",
        status: "done",
        call_duration_secs: 42,
        user_phone_number: "+17862173303",
        summary: "Booked appointment",
        call_successful: "success",
        data_collection: [{ id: "caller_name", value: "Chris", rationale: "Stated name" }],
        transcript: [{ role: "agent", message: "Hello!", time_in_call_secs: 0 }],
      }),
      /Booked appointment[\s\S]*Collected Data:[\s\S]*caller_name: Chris/,
    );
    assert.match(
      formatElevenLabsConversationList([
        {
          conversation_id: "conv_123",
          agent_id: "agent_1",
          agent_name: "Customer Support",
          status: "failed",
          direction: "inbound",
          user_phone_number: "+17862173303",
          agent_phone_number: "+12183538593",
          source: "twilio",
          start_time_unix_secs: 1797520130,
          call_duration_secs: 46,
          message_count: 4,
          call_successful: "failure",
          call_summary_title: "Login Issue Transfer",
          transcript_summary: "Caller reported login issue.",
          termination_reason: "dependency_error",
        },
      ]),
      /\[failed\] inbound call \(conv_123\).*\+17862173303.*46s.*Login Issue Transfer/,
    );
  });
});

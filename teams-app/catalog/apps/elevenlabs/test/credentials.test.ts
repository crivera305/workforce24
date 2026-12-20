import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { validateElevenLabsCredentials } from "../host/credentials.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("ElevenLabs credential validator", () => {
  it("validates ElevenLabs key and optional voice agent id", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/v1/user")) {
        return new Response(
          JSON.stringify({ first_name: "Chris", subscription: { tier: "pro" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("/v1/convai/agents/agent_demo")) {
        return new Response(
          JSON.stringify({ agent_id: "agent_demo", name: "Front Desk Voice" }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("/v1/convai/phone-numbers/phnum_demo")) {
        return new Response(
          JSON.stringify({ phone_number_id: "phnum_demo", phone_number: "+15551234567" }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ detail: { message: "Not found" } }), { status: 404 });
    }) as typeof fetch;

    const ok = await validateElevenLabsCredentials("sk_test_key", "agent_demo", "phnum_demo");
    assert.equal(ok.ok, true);
    assert.equal(ok.user, "Chris");
    assert.equal(ok.tier, "pro");
    assert.equal(ok.agent_name, "Front Desk Voice");
    assert.equal(ok.phone_number, "+15551234567");
    assert.equal(ok.source, "input");

    const missingAgent = await validateElevenLabsCredentials("sk_test_key", "agent_missing");
    assert.equal(missingAgent.ok, false);
    assert.match(missingAgent.error || "", /agent_missing/);

    const missingPhone = await validateElevenLabsCredentials(
      "sk_test_key",
      "agent_demo",
      "phnum_missing",
    );
    assert.equal(missingPhone.ok, false);
    assert.match(missingPhone.error || "", /phnum_missing/);
  });
});

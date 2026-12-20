import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { validateTwilioCredentials } from "../host/credentials.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("Twilio credential validator", () => {
  it("validates Twilio SID format, account, and owned mobile numbers", async () => {
    const badSid = await validateTwilioCredentials("INVALID", "secret", "+15551234567");
    assert.equal(badSid.ok, false);
    assert.match(badSid.error || "", /AC/);

    const sid = "AC" + "0123456789abcdef0123456789abcdef";
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/IncomingPhoneNumbers.json")) {
        return new Response(
          JSON.stringify({
            incoming_phone_numbers: [{ phone_number: "+15551234567" }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith(`/${sid}.json`)) {
        return new Response(
          JSON.stringify({ friendly_name: "Acme Prod", status: "active" }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
    }) as typeof fetch;

    const ok = await validateTwilioCredentials(sid, "tok_secret", "+15551234567");
    assert.equal(ok.ok, true);
    assert.equal(ok.friendly_name, "Acme Prod");
    assert.deepEqual(ok.owned_numbers, ["+15551234567"]);
    assert.equal(ok.phone_number_ok, true);

    const wrongNum = await validateTwilioCredentials(sid, "tok_secret", "+15559999999");
    assert.equal(wrongNum.ok, false);
    assert.match(wrongNum.error || "", /not found among owned numbers/);
  });
});

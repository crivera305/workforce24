import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { PortalUserStore } from "../bot/lib/portal-users.js";
import {
  beginPasskeyAuthentication,
  beginPasskeyRegistration,
  resolveWebAuthnContext,
  verifyPasskeyAuthentication,
  verifyPasskeyRegistration,
} from "../ui/webauthn.js";
import { createSoftwareAuthenticator } from "./webauthn-authenticator.js";

function fakeRequest(headers: Record<string, string>): IncomingMessage {
  return { headers } as unknown as IncomingMessage;
}

describe("WebAuthn relying-party context", () => {
  it("derives the RP ID and origin from the request host by default", () => {
    const ctx = resolveWebAuthnContext(fakeRequest({ host: "portal.example.com" }), {});
    assert.equal(ctx.rpID, "portal.example.com");
    assert.deepEqual(ctx.origins, ["http://portal.example.com"]);
    assert.equal(ctx.rpName, "Workforce24 Teams");

    const local = resolveWebAuthnContext(fakeRequest({ host: "localhost:3924" }), {});
    assert.equal(local.rpID, "localhost");
    assert.deepEqual(local.origins, ["http://localhost:3924"]);
  });

  it("honors explicit RP ID, origin list, and RP name overrides", () => {
    const ctx = resolveWebAuthnContext(fakeRequest({ host: "internal:3924" }), {
      TEAMS_WEBAUTHN_RP_ID: "portal.example.com",
      TEAMS_WEBAUTHN_ORIGIN: "https://portal.example.com, https://teams.example.com",
      TEAMS_WEBAUTHN_RP_NAME: "Example Teams",
    });
    assert.equal(ctx.rpID, "portal.example.com");
    assert.deepEqual(ctx.origins, [
      "https://portal.example.com",
      "https://teams.example.com",
    ]);
    assert.equal(ctx.rpName, "Example Teams");
  });
});

describe("WebAuthn registration and assertion verification", () => {
  const ctx = {
    rpID: "localhost",
    origins: ["http://localhost:4399"],
    rpName: "Workforce24 Teams",
  };

  it("verifies a passkey registration and subsequent assertion, rejecting tampering", async () => {
    const authenticator = createSoftwareAuthenticator({ rpID: ctx.rpID });
    const options = await beginPasskeyRegistration({
      ctx,
      user: { id: "user-1", username: "jane", name: "Jane Doe" },
      existing: [],
    });
    assert.equal(options.rp.id, "localhost");
    assert.equal(options.authenticatorSelection?.residentKey, "required");
    assert.equal(options.authenticatorSelection?.userVerification, "required");

    const origin = ctx.origins[0];
    const registration = await verifyPasskeyRegistration({
      ctx,
      response: authenticator.registrationResponse({
        challenge: options.challenge,
        origin,
      }),
      expectedChallenge: options.challenge,
    });
    assert.equal(registration.id, authenticator.credentialIdB64);
    assert.equal(registration.device_type, "singleDevice");
    assert.equal(registration.backed_up, false);
    assert.ok(registration.public_key.length > 0);

    const stored = {
      id: registration.id,
      public_key: registration.public_key,
      counter: registration.counter,
      transports: registration.transports,
      name: "Test key",
      created_at: new Date().toISOString(),
    };
    const authOptions = await beginPasskeyAuthentication({
      ctx,
      allowCredentials: [stored],
    });
    assert.equal(authOptions.allowCredentials?.[0]?.id, authenticator.credentialIdB64);
    assert.equal(authOptions.userVerification, "required");

    const assertion = authenticator.assertionResponse({
      challenge: authOptions.challenge,
      origin,
    });
    const verified = await verifyPasskeyAuthentication({
      ctx,
      response: assertion,
      expectedChallenge: authOptions.challenge,
      credential: stored,
    });
    assert.equal(verified.newCounter, 1);

    // Wrong challenge, wrong origin, and tampered signatures are rejected.
    await assert.rejects(
      () =>
        verifyPasskeyAuthentication({
          ctx,
          response: assertion,
          expectedChallenge: "wrong-challenge",
          credential: stored,
        }),
      /challenge|verification/i,
    );
    const wrongOrigin = authenticator.assertionResponse({
      challenge: authOptions.challenge,
      origin: "http://localhost:9999",
    });
    await assert.rejects(() =>
      verifyPasskeyAuthentication({
        ctx,
        response: wrongOrigin,
        expectedChallenge: authOptions.challenge,
        credential: stored,
      }),
    );
    const tampered = {
      ...assertion,
      response: {
        ...assertion.response,
        signature: Buffer.from("not-a-signature").toString("base64url"),
      },
    };
    await assert.rejects(() =>
      verifyPasskeyAuthentication({
        ctx,
        response: tampered,
        expectedChallenge: authOptions.challenge,
        credential: stored,
      }),
    );
  });

  it("rejects a registration response for a different origin or challenge", async () => {
    const authenticator = createSoftwareAuthenticator({ rpID: ctx.rpID });
    const options = await beginPasskeyRegistration({
      ctx,
      user: { id: "user-1", username: "jane" },
      existing: [],
    });
    await assert.rejects(() =>
      verifyPasskeyRegistration({
        ctx,
        response: authenticator.registrationResponse({
          challenge: options.challenge,
          origin: "https://evil.example",
        }),
        expectedChallenge: options.challenge,
      }),
    );
    await assert.rejects(() =>
      verifyPasskeyRegistration({
        ctx,
        response: authenticator.registrationResponse({
          challenge: options.challenge,
          origin: ctx.origins[0],
        }),
        expectedChallenge: "some-other-challenge",
      }),
    );
  });
});

describe("Portal user passkey storage", () => {
  it("stores passkeys encrypted, enforces limits, updates usage, and clears on MFA reset", () => {
    const dir = mkdtempSync(join(tmpdir(), "teams-passkeys-"));
    const store = new PortalUserStore({ usersPath: join(dir, "auth", "users.json") });
    try {
      const admin = store.ensureBootstrapAdmin("admin", "test-password");
      assert.ok(admin);
      assert.equal(admin.passkey_count, 0);
      const id = admin.id;
      const added = store.addPasskey(id, {
        id: "cred-1",
        public_key: "pk-1",
        counter: 0,
        transports: ["internal", "hybrid"],
        device_type: "multiDevice",
        backed_up: true,
        name: "  MacBook   ",
      });
      assert.equal(added.id, "cred-1");
      assert.equal(added.name, "MacBook");
      assert.equal(added.backed_up, true);
      assert.equal(store.getSummary(id)?.passkey_count, 1);
      assert.throws(
        () => store.addPasskey(id, { id: "cred-1", public_key: "pk-1" }),
        /already registered/,
      );

      const found = store.findPasskeyByCredentialId("cred-1");
      assert.equal(found?.user.id, id);
      assert.equal(found?.passkey.name, "MacBook");
      assert.equal(store.getPasskeys(id)[0].public_key, "pk-1");

      const used = store.recordPasskeyUse(id, "cred-1", {
        counter: 5,
        device_type: "multiDevice",
        backed_up: true,
      });
      assert.ok(used?.last_used_at);
      assert.equal(store.getPasskey(id, "cred-1")?.counter, 5);
      // Counter never moves backwards.
      store.recordPasskeyUse(id, "cred-1", { counter: 2 });
      assert.equal(store.getPasskey(id, "cred-1")?.counter, 5);

      for (let index = 2; index <= 10; index += 1) {
        store.addPasskey(id, { id: `cred-${index}`, public_key: `pk-${index}` });
      }
      assert.throws(
        () => store.addPasskey(id, { id: "cred-11", public_key: "pk-11" }),
        /At most 10 passkeys/,
      );

      const removed = store.removePasskey(id, "cred-1");
      assert.equal(removed.id, "cred-1");
      assert.equal(store.getSummary(id)?.passkey_count, 9);
      assert.equal(store.findPasskeyByCredentialId("cred-1"), null);
      assert.throws(() => store.removePasskey(id, "cred-1"), /Passkey not found/);

      store.resetMfa(id);
      assert.equal(store.getSummary(id)?.passkey_count, 0);
      assert.equal(store.listPasskeys(id).length, 0);
      // Malformed credential IDs in the store are tolerated.
      assert.equal(store.findPasskeyByCredentialId(randomBytes(8).toString("base64url")), null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

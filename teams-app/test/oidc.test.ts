import assert from "node:assert/strict";
import { createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { describe, it } from "node:test";
import {
  buildOidcAuthorizationUrl,
  clearOidcCaches,
  decodeJwt,
  loadOidcConfig,
  OidcError,
  verifyIdToken,
} from "../ui/oidc.js";

function signJwt(header: Record<string, unknown>, payload: Record<string, unknown>, key: string): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const input = `${encode(header)}.${encode(payload)}`;
  const signature = sign("RSA-SHA256", Buffer.from(input), createPrivateKey(key)).toString("base64url");
  return `${input}.${signature}`;
}

function rsaFixture() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...(publicKey.export({ format: "jwk" }) as Record<string, unknown>), kid: "key-1", use: "sig" };
  return {
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    jwks: { keys: [jwk] },
  };
}

const NOW = 1_700_000_000_000;

function validClaims() {
  return {
    iss: "https://idp.example.com",
    sub: "user-123",
    aud: "teams-app",
    exp: Math.floor(NOW / 1000) + 300,
    iat: Math.floor(NOW / 1000),
    nonce: "nonce-123",
    email: "Alice@Example.com",
    email_verified: true,
    name: "Alice",
    preferred_username: "alice",
  };
}

describe("OIDC configuration and helpers", () => {
  it("returns null when SSO is disabled and validates partial config", () => {
    assert.equal(loadOidcConfig({}), null);
    assert.throws(
      () => loadOidcConfig({ TEAMS_OIDC_ISSUER: "https://idp.example.com" }),
      /TEAMS_OIDC_CLIENT_ID/,
    );
    assert.throws(
      () =>
        loadOidcConfig({
          TEAMS_OIDC_ISSUER: "https://idp.example.com",
          TEAMS_OIDC_CLIENT_ID: "teams-app",
          TEAMS_OIDC_CLIENT_SECRET: "secret",
          TEAMS_OIDC_REDIRECT_URI: "not a url",
        }),
      /TEAMS_OIDC_REDIRECT_URI/,
    );
    const config = loadOidcConfig({
      TEAMS_OIDC_ISSUER: "https://idp.example.com/",
      TEAMS_OIDC_CLIENT_ID: "teams-app",
      TEAMS_OIDC_CLIENT_SECRET: "secret",
      TEAMS_OIDC_REDIRECT_URI: "https://teams.example.com/auth/oidc/callback",
      TEAMS_OIDC_LABEL: "Acme SSO",
      TEAMS_OIDC_JIT_MEMBERS: "1",
    });
    assert.ok(config);
    assert.equal(config.issuer, "https://idp.example.com");
    assert.equal(config.label, "Acme SSO");
    assert.equal(config.scopes, "openid profile email");
    assert.equal(config.jitMembers, true);
    const url = buildOidcAuthorizationUrl(
      {
        issuer: "https://idp.example.com",
        authorization_endpoint: "https://idp.example.com/authorize",
        token_endpoint: "https://idp.example.com/token",
        jwks_uri: "https://idp.example.com/jwks",
      },
      config,
      { state: "state-1", nonce: "nonce-1" },
    );
    const parsed = new URL(url);
    assert.equal(parsed.searchParams.get("response_type"), "code");
    assert.equal(parsed.searchParams.get("client_id"), "teams-app");
    assert.equal(parsed.searchParams.get("state"), "state-1");
    assert.equal(parsed.searchParams.get("nonce"), "nonce-1");
  });

  it("verifies RS256 ID tokens and rejects tampering or claim mismatches", () => {
    const { privateKeyPem, jwks } = rsaFixture();
    const token = signJwt({ alg: "RS256", typ: "JWT", kid: "key-1" }, validClaims(), privateKeyPem);
    const claims = verifyIdToken({
      idToken: token,
      jwks,
      issuer: "https://idp.example.com/",
      clientId: "teams-app",
      nonce: "nonce-123",
      now: NOW,
    });
    assert.equal(claims.sub, "user-123");
    assert.equal(claims.email, "Alice@Example.com");

    const rejects = (mutate: () => string, opts: { nonce?: string; now?: number; jwks?: typeof jwks } = {}) => {
      assert.throws(() =>
        verifyIdToken({
          idToken: mutate(),
          jwks: opts.jwks ?? jwks,
          issuer: "https://idp.example.com",
          clientId: "teams-app",
          nonce: opts.nonce ?? "nonce-123",
          now: opts.now ?? NOW,
        }),
      );
    };
    // Tampered payload
    const [h, p, s] = token.split(".");
    const tamperedPayload = Buffer.from(
      JSON.stringify({ ...validClaims(), sub: "attacker" }),
    ).toString("base64url");
    rejects(() => `${h}.${tamperedPayload}.${s}`);
    // Wrong key
    const other = rsaFixture();
    rejects(() => signJwt({ alg: "RS256", kid: "key-1" }, validClaims(), other.privateKeyPem));
    // alg none / HS256
    rejects(() => {
      const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
      return `${enc({ alg: "none" })}.${enc(validClaims())}.AA`;
    });
    // Wrong issuer, audience, nonce, expiry
    rejects(() => signJwt({ alg: "RS256", kid: "key-1" }, { ...validClaims(), iss: "https://evil.example" }, privateKeyPem));
    rejects(() => signJwt({ alg: "RS256", kid: "key-1" }, { ...validClaims(), aud: "other-app" }, privateKeyPem));
    rejects(() => token, { nonce: "other-nonce" });
    rejects(() => signJwt({ alg: "RS256", kid: "key-1" }, { ...validClaims(), exp: Math.floor(NOW / 1000) - 120 }, privateKeyPem));
    // Malformed token
    rejects(() => "not-a-jwt");
  });

  it("verifies ES256 ID tokens", () => {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = { ...(publicKey.export({ format: "jwk" }) as Record<string, unknown>), kid: "ec-1", use: "sig" };
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const input = `${encode({ alg: "ES256", kid: "ec-1" })}.${encode(validClaims())}`;
    const signature = sign("sha256", Buffer.from(input), {
      key: privateKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
    const claims = verifyIdToken({
      idToken: `${input}.${signature}`,
      jwks: { keys: [jwk] },
      issuer: "https://idp.example.com",
      clientId: "teams-app",
      nonce: "nonce-123",
      now: NOW,
    });
    assert.equal(claims.sub, "user-123");
  });

  it("decodes malformed tokens as OidcError", () => {
    assert.throws(() => decodeJwt("a.b"), OidcError);
    clearOidcCaches();
  });
});

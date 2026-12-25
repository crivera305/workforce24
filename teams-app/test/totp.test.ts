import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  base32Decode,
  base32Encode,
  buildOtpauthUrl,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  normalizeRecoveryCode,
  totpCode,
  verifyTotp,
} from "../bot/lib/totp.js";

const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890", "ascii"));

describe("TOTP primitives", () => {
  it("round-trips base32 without padding", () => {
    const buf = Buffer.from("hello world", "utf8");
    const encoded = base32Encode(buf);
    assert.match(encoded, /^[A-Z2-7]+$/);
    assert.deepEqual(base32Decode(encoded), buf);
    assert.deepEqual(base32Decode(encoded.toLowerCase()), buf);
  });

  it("matches RFC 6238 SHA-1 test vectors", () => {
    const vectors: Array<[number, string]> = [
      [59, "94287082"],
      [1111111109, "07081804"],
      [1111111111, "14050471"],
      [1234567890, "89005924"],
      [2000000000, "69279037"],
      [20000000000, "65353130"],
    ];
    for (const [seconds, expected] of vectors) {
      assert.equal(totpCode(RFC_SECRET, seconds * 1000, { digits: 8 }), expected);
    }
  });

  it("verifies the current step with a small clock window", () => {
    const secret = generateTotpSecret();
    const now = 1_700_000_000_000;
    const code = totpCode(secret, now);
    assert.equal(verifyTotp(secret, code, { now }), true);
    assert.equal(verifyTotp(secret, code, { now: now + 30_000 }), true);
    assert.equal(verifyTotp(secret, code, { now: now + 120_000 }), false);
    assert.equal(verifyTotp(secret, "000000", { now }), false);
    assert.equal(verifyTotp(secret, "abcdef", { now }), false);
    assert.equal(verifyTotp(secret, "", { now }), false);
  });

  it("builds an otpauth URL with issuer and account", () => {
    const url = buildOtpauthUrl({
      secret: "JBSWY3DPEHPK3PXP",
      issuer: "Workforce24 Teams",
      account: "admin",
    });
    assert.match(url, /^otpauth:\/\/totp\/Workforce24%20Teams:admin\?/);
    assert.match(url, /secret=JBSWY3DPEHPK3PXP/);
    assert.match(url, /issuer=Workforce24%20Teams/);
    assert.match(url, /algorithm=SHA1/);
    assert.match(url, /digits=6/);
    assert.match(url, /period=30/);
  });

  it("generates normalized, hashed recovery codes", () => {
    const codes = generateRecoveryCodes(4);
    assert.equal(codes.length, 4);
    assert.equal(new Set(codes).size, 4);
    for (const code of codes) {
      assert.match(code, /^[A-Z2-7]{4}-[A-Z2-7]{4}$/);
      assert.equal(hashRecoveryCode(normalizeRecoveryCode(code)), hashRecoveryCode(code));
    }
    assert.equal(normalizeRecoveryCode(" abcd-efgh "), "ABCDEFGH");
  });
});

import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";

/**
 * Minimal software WebAuthn authenticator for tests: generates an ES256
 * credential, produces "none" attestation registration responses and signed
 * assertions in the exact JSON shapes @simplewebauthn/server expects.
 */

function cborHead(major: number, value: number): Buffer {
  if (value < 24) return Buffer.from([(major << 5) | value]);
  if (value < 0x100) return Buffer.from([(major << 5) | 24, value]);
  if (value < 0x10000) {
    const buf = Buffer.alloc(3);
    buf[0] = (major << 5) | 25;
    buf.writeUInt16BE(value, 1);
    return buf;
  }
  const buf = Buffer.alloc(5);
  buf[0] = (major << 5) | 26;
  buf.writeUInt32BE(value, 1);
  return buf;
}

function cborEncode(value: unknown): Buffer {
  if (typeof value === "number") {
    if (!Number.isInteger(value)) throw new Error("CBOR test encoder only supports integers");
    return value >= 0 ? cborHead(0, value) : cborHead(1, -1 - value);
  }
  if (typeof value === "string") {
    const bytes = Buffer.from(value, "utf8");
    return Buffer.concat([cborHead(3, bytes.length), bytes]);
  }
  if (Buffer.isBuffer(value)) {
    return Buffer.concat([cborHead(2, value.length), value]);
  }
  if (Array.isArray(value)) {
    return Buffer.concat([cborHead(4, value.length), ...value.map(cborEncode)]);
  }
  if (value instanceof Map) {
    const entries = [...value.entries()];
    return Buffer.concat([
      cborHead(5, entries.length),
      ...entries.flatMap(([key, entryValue]) => [cborEncode(key), cborEncode(entryValue)]),
    ]);
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    return Buffer.concat([
      cborHead(5, entries.length),
      ...entries.flatMap(([key, entryValue]) => [cborEncode(key), cborEncode(entryValue)]),
    ]);
  }
  throw new Error("Unsupported CBOR test value");
}

function sha256(data: Buffer): Buffer {
  return createHash("sha256").update(data).digest();
}

function base64url(data: Buffer): string {
  return data.toString("base64url");
}

export type SoftwareAuthenticator = {
  credentialId: Buffer;
  credentialIdB64: string;
  registrationResponse(opts: { challenge: string; origin: string }): RegistrationResponseJSON;
  assertionResponse(opts: {
    challenge: string;
    origin: string;
    userHandle?: Buffer;
    /** Override the signature counter (useful for replay/clone tests). */
    signCount?: number;
  }): AuthenticationResponseJSON;
};

export function createSoftwareAuthenticator(opts: {
  rpID: string;
  credentialId?: Buffer;
  signCount?: number;
}): SoftwareAuthenticator {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const x = Buffer.from(jwk.x, "base64url");
  const y = Buffer.from(jwk.y, "base64url");
  const credentialId = opts.credentialId ?? randomBytes(32);
  const credentialIdB64 = base64url(credentialId);
  const rpIdHash = sha256(Buffer.from(opts.rpID, "utf8"));
  let signCount = opts.signCount ?? 0;

  const coseKey = new Map<number, unknown>([
    [1, 2], // kty: EC2
    [3, -7], // alg: ES256
    [-1, 1], // crv: P-256
    [-2, x],
    [-3, y],
  ]);

  return {
    credentialId,
    credentialIdB64,
    registrationResponse({ challenge, origin }) {
      const clientDataJSON = Buffer.from(
        JSON.stringify({
          type: "webauthn.create",
          challenge,
          origin,
          crossOrigin: false,
        }),
        "utf8",
      );
      const flags = 0x45; // UP | UV | AT
      const counterBuf = Buffer.alloc(4);
      counterBuf.writeUInt32BE(signCount, 0);
      const aaguid = Buffer.alloc(16);
      const credIdLen = Buffer.alloc(2);
      credIdLen.writeUInt16BE(credentialId.length, 0);
      const attestedCredentialData = Buffer.concat([
        aaguid,
        credIdLen,
        credentialId,
        cborEncode(coseKey),
      ]);
      const fullAuthData = Buffer.concat([
        rpIdHash,
        Buffer.from([flags]),
        counterBuf,
        attestedCredentialData,
      ]);
      const attestationObject = cborEncode({
        fmt: "none",
        attStmt: {},
        authData: fullAuthData,
      });
      return {
        id: credentialIdB64,
        rawId: credentialIdB64,
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: base64url(clientDataJSON),
          attestationObject: base64url(attestationObject),
          transports: ["internal"],
        },
      };
    },
    assertionResponse({ challenge, origin, userHandle, signCount: overrideCount }) {
      if (overrideCount === undefined) signCount += 1;
      else signCount = overrideCount;
      const clientDataJSON = Buffer.from(
        JSON.stringify({
          type: "webauthn.get",
          challenge,
          origin,
          crossOrigin: false,
        }),
        "utf8",
      );
      const flags = 0x05; // UP | UV
      const counterBuf = Buffer.alloc(4);
      counterBuf.writeUInt32BE(signCount, 0);
      const authenticatorData = Buffer.concat([rpIdHash, Buffer.from([flags]), counterBuf]);
      const signedData = Buffer.concat([authenticatorData, sha256(clientDataJSON)]);
      const signature = sign("sha256", signedData, privateKey as KeyObject);
      return {
        id: credentialIdB64,
        rawId: credentialIdB64,
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: base64url(clientDataJSON),
          authenticatorData: base64url(authenticatorData),
          signature: base64url(signature),
          ...(userHandle ? { userHandle: base64url(userHandle) } : {}),
        },
      };
    },
  };
}

import type { IncomingMessage } from "node:http";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type { StoredPasskey } from "../bot/lib/portal-users.js";
import { requestIsHttps, trustProxyEnabled } from "./http.js";

/**
 * WebAuthn / passkey support for the portal.
 *
 * Passkeys are phishing-resistant, device-bound credentials (Face ID / Touch ID
 * / Windows Hello / security key / password manager) that satisfy MFA on their
 * own via user verification. Only the public key is stored (encrypted at rest);
 * the private key never leaves the user's authenticator.
 *
 * Relying-party settings default to the request host, and can be pinned in
 * production with `TEAMS_WEBAUTHN_RP_ID`, `TEAMS_WEBAUTHN_ORIGIN`
 * (comma-separated list), and `TEAMS_WEBAUTHN_RP_NAME`.
 */

export const WEBAUTHN_CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const DEFAULT_WEBAUTHN_RP_NAME = "Workforce24 Teams";
const WEBAUTHN_TIMEOUT_MS = 60_000;

export type WebAuthnContext = {
  rpID: string;
  origins: string[];
  rpName: string;
};

export type VerifiedPasskeyRegistration = {
  id: string;
  public_key: string;
  counter: number;
  transports: string[];
  device_type: "singleDevice" | "multiDevice";
  backed_up: boolean;
};

export type VerifiedPasskeyAssertion = {
  newCounter: number;
  device_type: "singleDevice" | "multiDevice";
  backed_up: boolean;
};

function splitOrigins(raw: string | undefined): string[] {
  return String(raw ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

/** Resolve the WebAuthn relying-party context for an incoming request. */
export function resolveWebAuthnContext(
  req: IncomingMessage,
  env: NodeJS.ProcessEnv = process.env,
): WebAuthnContext {
  const rpName = String(env.TEAMS_WEBAUTHN_RP_NAME ?? "").trim() || DEFAULT_WEBAUTHN_RP_NAME;
  const hostHeader = trustProxyEnabled()
    ? String(req.headers["x-forwarded-host"] || req.headers.host || "")
    : String(req.headers.host || "");
  const host = (hostHeader.split(",")[0] ?? "").trim();
  const hostname = host.replace(/:\d+$/, "").toLowerCase();
  const scheme = requestIsHttps(req) ? "https" : "http";
  const configuredOrigins = splitOrigins(env.TEAMS_WEBAUTHN_ORIGIN);
  const origins = configuredOrigins.length ? configuredOrigins : [`${scheme}://${host || "localhost"}`];
  const rpID = String(env.TEAMS_WEBAUTHN_RP_ID ?? "").trim() || hostname || "localhost";
  return { rpID, origins, rpName };
}

function asArrayBufferBytes(raw: Buffer): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(raw.byteLength);
  copy.set(raw);
  return copy;
}

export async function beginPasskeyRegistration(opts: {
  ctx: WebAuthnContext;
  user: { id: string; username: string; name?: string };
  existing: Pick<StoredPasskey, "id" | "transports">[];
}) {
  const { ctx, user, existing } = opts;
  return await generateRegistrationOptions({
    rpName: ctx.rpName,
    rpID: ctx.rpID,
    userName: user.username,
    userDisplayName: user.name || user.username,
    userID: asArrayBufferBytes(Buffer.from(user.id, "utf8")),
    attestationType: "none",
    timeout: WEBAUTHN_TIMEOUT_MS,
    excludeCredentials: existing.map((passkey) => ({
      id: passkey.id,
      ...(passkey.transports && passkey.transports.length
        ? { transports: passkey.transports }
        : {}),
    })),
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
    supportedAlgorithmIDs: [-7, -8, -257],
  });
}

export async function verifyPasskeyRegistration(opts: {
  ctx: WebAuthnContext;
  response: RegistrationResponseJSON;
  expectedChallenge: string;
}): Promise<VerifiedPasskeyRegistration> {
  const { ctx, response, expectedChallenge } = opts;
  const verified = await verifyRegistrationResponse({
    response,
    expectedChallenge,
    expectedOrigin: ctx.origins,
    expectedRPID: ctx.rpID,
    requireUserPresence: true,
    requireUserVerification: true,
    supportedAlgorithmIDs: [-7, -8, -257],
  });
  if (!verified.verified) {
    throw new Error("Passkey registration could not be verified.");
  }
  const credential = verified.registrationInfo.credential;
  const transports = Array.isArray(response.response.transports)
    ? response.response.transports.filter((value): value is string => typeof value === "string")
    : Array.isArray(credential.transports)
      ? credential.transports.filter((value): value is string => typeof value === "string")
      : [];
  return {
    id: credential.id,
    public_key: Buffer.from(credential.publicKey).toString("base64url"),
    counter: credential.counter,
    transports,
    device_type: verified.registrationInfo.credentialDeviceType,
    backed_up: verified.registrationInfo.credentialBackedUp,
  };
}

export async function beginPasskeyAuthentication(opts: {
  ctx: WebAuthnContext;
  allowCredentials?: Pick<StoredPasskey, "id" | "transports">[];
}) {
  const { ctx, allowCredentials } = opts;
  const allow =
    allowCredentials && allowCredentials.length
      ? allowCredentials.map((passkey) => ({
          id: passkey.id,
          ...(passkey.transports && passkey.transports.length
            ? { transports: passkey.transports }
            : {}),
        }))
      : undefined;
  return await generateAuthenticationOptions({
    rpID: ctx.rpID,
    timeout: WEBAUTHN_TIMEOUT_MS,
    userVerification: "required",
    ...(allow ? { allowCredentials: allow } : {}),
  });
}

export async function verifyPasskeyAuthentication(opts: {
  ctx: WebAuthnContext;
  response: AuthenticationResponseJSON;
  expectedChallenge: string;
  credential: StoredPasskey;
}): Promise<VerifiedPasskeyAssertion> {
  const { ctx, response, expectedChallenge, credential } = opts;
  const result = await verifyAuthenticationResponse({
    response,
    expectedChallenge,
    expectedOrigin: ctx.origins,
    expectedRPID: ctx.rpID,
    credential: {
      id: credential.id,
      publicKey: asArrayBufferBytes(Buffer.from(credential.public_key, "base64url")),
      counter: credential.counter,
      ...(credential.transports && credential.transports.length
        ? { transports: credential.transports }
        : {}),
    },
    requireUserVerification: true,
  });
  if (!result.verified) {
    throw new Error("Passkey verification failed.");
  }
  return {
    newCounter: result.authenticationInfo.newCounter,
    device_type: result.authenticationInfo.credentialDeviceType,
    backed_up: result.authenticationInfo.credentialBackedUp,
  };
}

/** Narrow/validate a registration response object posted by the browser. */
export function isRegistrationResponseJSON(value: unknown): value is RegistrationResponseJSON {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const response = record.response as Record<string, unknown> | undefined;
  return (
    record.type === "public-key" &&
    typeof record.id === "string" &&
    typeof record.rawId === "string" &&
    Boolean(response) &&
    typeof response === "object" &&
    typeof response.clientDataJSON === "string" &&
    typeof response.attestationObject === "string"
  );
}

/** Narrow/validate an assertion response object posted by the browser. */
export function isAuthenticationResponseJSON(value: unknown): value is AuthenticationResponseJSON {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const response = record.response as Record<string, unknown> | undefined;
  return (
    record.type === "public-key" &&
    typeof record.id === "string" &&
    typeof record.rawId === "string" &&
    Boolean(response) &&
    typeof response === "object" &&
    typeof response.clientDataJSON === "string" &&
    typeof response.authenticatorData === "string" &&
    typeof response.signature === "string"
  );
}

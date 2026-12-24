import { createPublicKey, verify as cryptoVerify } from "node:crypto";

/**
 * Minimal OpenID Connect relying-party helpers (discovery, authorization-code
 * exchange, RS256/ES256 ID token verification with JWKS). Implemented with
 * node:crypto only so no extra dependencies are required.
 */

export type OidcConfig = {
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scopes: string;
  label: string;
  jitMembers: boolean;
};

export type OidcDiscovery = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
};

export type OidcJsonWebKey = Record<string, unknown>;

export type OidcJwks = { keys: OidcJsonWebKey[] };

export type VerifiedIdTokenClaims = {
  sub: string;
  iss: string;
  aud: string | string[];
  exp: number;
  iat?: number;
  nonce?: string;
  email?: string;
  email_verified?: boolean;
  preferred_username?: string;
  name?: string;
};

export class OidcError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "OidcError";
    this.code = code;
  }
}

function truthy(value: string | undefined): boolean {
  const raw = String(value ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

export function loadOidcConfig(env: NodeJS.ProcessEnv = process.env): OidcConfig | null {
  const issuerRaw = (env.TEAMS_OIDC_ISSUER ?? "").trim();
  if (!issuerRaw) return null;
  const clientId = (env.TEAMS_OIDC_CLIENT_ID ?? "").trim();
  const clientSecret = (env.TEAMS_OIDC_CLIENT_SECRET ?? "").trim();
  const redirectUri = (env.TEAMS_OIDC_REDIRECT_URI ?? "").trim();
  const missing: string[] = [];
  if (!clientId) missing.push("TEAMS_OIDC_CLIENT_ID");
  if (!clientSecret) missing.push("TEAMS_OIDC_CLIENT_SECRET");
  if (!redirectUri) missing.push("TEAMS_OIDC_REDIRECT_URI");
  if (missing.length) {
    throw new Error(
      `TEAMS_OIDC_ISSUER is set but single sign-on is incomplete. Set ${missing.join(", ")}.`,
    );
  }
  let issuer: URL;
  try {
    issuer = new URL(issuerRaw);
  } catch {
    throw new Error("TEAMS_OIDC_ISSUER must be a valid http(s) URL.");
  }
  if (issuer.protocol !== "http:" && issuer.protocol !== "https:") {
    throw new Error("TEAMS_OIDC_ISSUER must use http or https.");
  }
  try {
    const redirect = new URL(redirectUri);
    if (redirect.protocol !== "http:" && redirect.protocol !== "https:") {
      throw new Error("bad protocol");
    }
  } catch {
    throw new Error("TEAMS_OIDC_REDIRECT_URI must be a valid http(s) URL.");
  }
  return {
    issuer: issuerRaw.replace(/\/+$/, ""),
    clientId,
    clientSecret,
    redirectUri,
    scopes: (env.TEAMS_OIDC_SCOPES ?? "").trim() || "openid profile email",
    label: (env.TEAMS_OIDC_LABEL ?? "").trim() || "Single sign-on",
    jitMembers: truthy(env.TEAMS_OIDC_JIT_MEMBERS),
  };
}

function normalizeIssuer(value: string): string {
  return String(value ?? "").trim().replace(/\/+$/, "");
}

type FetchLike = typeof fetch;

type CacheEntry<T> = { value: T; fetchedAt: number };
const DISCOVERY_TTL_MS = 5 * 60_000;
const JWKS_TTL_MS = 5 * 60_000;
const discoveryCache = new Map<string, CacheEntry<OidcDiscovery>>();
const jwksCache = new Map<string, CacheEntry<OidcJwks>>();

async function fetchJson(url: string, init: RequestInit | undefined, fetchImpl: FetchLike): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, init);
  } catch {
    throw new OidcError("provider_unreachable", "Could not reach the identity provider.");
  }
  if (!res.ok) {
    throw new OidcError("provider_error", `Identity provider responded with HTTP ${res.status}.`);
  }
  try {
    return await res.json();
  } catch {
    throw new OidcError("provider_error", "Identity provider returned invalid JSON.");
  }
}

export async function fetchOidcDiscovery(
  config: Pick<OidcConfig, "issuer">,
  opts: { fetchImpl?: FetchLike; now?: number; force?: boolean } = {},
): Promise<OidcDiscovery> {
  const base = normalizeIssuer(config.issuer);
  const now = opts.now ?? Date.now();
  const cached = discoveryCache.get(base);
  if (!opts.force && cached && now - cached.fetchedAt < DISCOVERY_TTL_MS) return cached.value;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const raw = await fetchJson(`${base}/.well-known/openid-configuration`, undefined, fetchImpl);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new OidcError("discovery_invalid", "Identity provider discovery document is invalid.");
  }
  const doc = raw as Record<string, unknown>;
  const required = ["issuer", "authorization_endpoint", "token_endpoint", "jwks_uri"] as const;
  for (const key of required) {
    if (typeof doc[key] !== "string" || !String(doc[key]).trim()) {
      throw new OidcError("discovery_invalid", `Identity provider discovery is missing ${key}.`);
    }
  }
  const discovery: OidcDiscovery = {
    issuer: String(doc.issuer),
    authorization_endpoint: String(doc.authorization_endpoint),
    token_endpoint: String(doc.token_endpoint),
    jwks_uri: String(doc.jwks_uri),
  };
  discoveryCache.set(base, { value: discovery, fetchedAt: now });
  return discovery;
}

export async function fetchOidcJwks(
  jwksUri: string,
  opts: { fetchImpl?: FetchLike; now?: number; force?: boolean } = {},
): Promise<OidcJwks> {
  const now = opts.now ?? Date.now();
  const cached = jwksCache.get(jwksUri);
  if (!opts.force && cached && now - cached.fetchedAt < JWKS_TTL_MS) return cached.value;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const raw = await fetchJson(jwksUri, undefined, fetchImpl);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new OidcError("jwks_invalid", "Identity provider JWKS is invalid.");
  }
  const keys = (raw as Record<string, unknown>).keys;
  if (!Array.isArray(keys)) {
    throw new OidcError("jwks_invalid", "Identity provider JWKS has no keys.");
  }
  const jwks: OidcJwks = {
    keys: keys.filter(
      (key): key is OidcJsonWebKey => Boolean(key) && typeof key === "object" && !Array.isArray(key),
    ),
  };
  jwksCache.set(jwksUri, { value: jwks, fetchedAt: now });
  return jwks;
}

export function clearOidcCaches(): void {
  discoveryCache.clear();
  jwksCache.clear();
}

export function buildOidcAuthorizationUrl(
  discovery: OidcDiscovery,
  config: OidcConfig,
  opts: { state: string; nonce: string },
): string {
  const url = new URL(discovery.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("scope", config.scopes);
  url.searchParams.set("state", opts.state);
  url.searchParams.set("nonce", opts.nonce);
  return url.toString();
}

export async function exchangeOidcCode(opts: {
  discovery: OidcDiscovery;
  config: OidcConfig;
  code: string;
  fetchImpl?: FetchLike;
}): Promise<{ id_token: string }> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: opts.code,
    redirect_uri: opts.config.redirectUri,
  });
  const credentials = Buffer.from(
    `${opts.config.clientId}:${opts.config.clientSecret}`,
    "utf8",
  ).toString("base64");
  const raw = await fetchJson(
    opts.discovery.token_endpoint,
    {
      method: "POST",
      headers: {
        authorization: `Basic ${credentials}`,
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body: body.toString(),
    },
    fetchImpl,
  );
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new OidcError("token_exchange_failed", "Identity provider token response is invalid.");
  }
  const idToken = (raw as Record<string, unknown>).id_token;
  if (typeof idToken !== "string" || !idToken) {
    throw new OidcError("token_exchange_failed", "Identity provider did not return an ID token.");
  }
  return { id_token: idToken };
}

export function decodeJwt(token: string): {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signingInput: string;
  signature: Buffer;
} {
  const parts = String(token ?? "").split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new OidcError("invalid_token", "Malformed ID token.");
  }
  const parsePart = (part: string): Record<string, unknown> => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    } catch {
      throw new OidcError("invalid_token", "Malformed ID token payload.");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new OidcError("invalid_token", "Malformed ID token payload.");
    }
    return parsed as Record<string, unknown>;
  };
  return {
    header: parsePart(parts[0]),
    payload: parsePart(parts[1]),
    signingInput: `${parts[0]}.${parts[1]}`,
    signature: Buffer.from(parts[2], "base64url"),
  };
}

function verifySignatureWithKey(
  alg: string,
  signingInput: Buffer,
  signature: Buffer,
  jwk: OidcJsonWebKey,
): boolean {
  try {
    const key = createPublicKey({ key: jwk as never, format: "jwk" });
    if (alg === "RS256") {
      return cryptoVerify("RSA-SHA256", signingInput, key, signature);
    }
    if (alg === "ES256") {
      return cryptoVerify(
        "sha256",
        signingInput,
        { key, dsaEncoding: "ieee-p1363" },
        signature,
      );
    }
    return false;
  } catch {
    return false;
  }
}

export function verifyIdToken(opts: {
  idToken: string;
  jwks: OidcJwks;
  issuer: string;
  clientId: string;
  nonce: string;
  now?: number;
}): VerifiedIdTokenClaims {
  const now = opts.now ?? Date.now();
  const { header, payload, signingInput, signature } = decodeJwt(opts.idToken);
  const alg = typeof header.alg === "string" ? header.alg : "";
  if (alg !== "RS256" && alg !== "ES256") {
    throw new OidcError("unsupported_alg", "ID token uses an unsupported signing algorithm.");
  }
  if (!signature.length) {
    throw new OidcError("invalid_signature", "ID token signature is missing.");
  }
  const kid = typeof header.kid === "string" ? header.kid : "";
  const expectedKty = alg === "RS256" ? "RSA" : "EC";
  const candidates = opts.jwks.keys.filter((key) => {
    if (kid && key.kid !== kid) return false;
    if (typeof key.kty === "string" && key.kty !== expectedKty) return false;
    if (typeof key.use === "string" && key.use !== "sig") return false;
    return true;
  });
  const data = Buffer.from(signingInput, "utf8");
  const verified = candidates.some((jwk) => verifySignatureWithKey(alg, data, signature, jwk));
  if (!verified) {
    throw new OidcError("invalid_signature", "ID token signature verification failed.");
  }

  if (normalizeIssuer(String(payload.iss ?? "")) !== normalizeIssuer(opts.issuer)) {
    throw new OidcError("invalid_issuer", "ID token issuer does not match.");
  }
  const aud = payload.aud;
  const audiences = Array.isArray(aud) ? aud : typeof aud === "string" ? [aud] : [];
  if (!audiences.includes(opts.clientId)) {
    throw new OidcError("invalid_audience", "ID token audience does not match this client.");
  }
  if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) {
    throw new OidcError("invalid_token", "ID token has no expiry.");
  }
  if (payload.exp * 1000 + 60_000 <= now) {
    throw new OidcError("token_expired", "ID token has expired.");
  }
  if (typeof payload.nbf === "number" && payload.nbf * 1000 - 60_000 > now) {
    throw new OidcError("invalid_token", "ID token is not yet valid.");
  }
  if (typeof payload.nonce !== "string" || payload.nonce !== opts.nonce) {
    throw new OidcError("invalid_nonce", "ID token nonce does not match.");
  }
  if (typeof payload.sub !== "string" || !payload.sub.trim()) {
    throw new OidcError("invalid_token", "ID token is missing a subject.");
  }
  const claims: VerifiedIdTokenClaims = {
    sub: payload.sub,
    iss: String(payload.iss),
    aud: payload.aud as string | string[],
    exp: payload.exp,
    ...(typeof payload.iat === "number" ? { iat: payload.iat } : {}),
    ...(typeof payload.nonce === "string" ? { nonce: payload.nonce } : {}),
    ...(typeof payload.email === "string" ? { email: payload.email } : {}),
    ...(typeof payload.email_verified === "boolean"
      ? { email_verified: payload.email_verified }
      : {}),
    ...(typeof payload.preferred_username === "string"
      ? { preferred_username: payload.preferred_username }
      : {}),
    ...(typeof payload.name === "string" ? { name: payload.name } : {}),
  };
  return claims;
}

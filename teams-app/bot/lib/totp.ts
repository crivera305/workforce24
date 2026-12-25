import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Dependency-free TOTP (RFC 6238) and recovery-code helpers for portal MFA.
 * Uses HMAC-SHA1 with 6 digits and a 30-second step, compatible with common
 * authenticator apps (1Password, Google Authenticator, Authy, etc.).
 */

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BASE32_LOOKUP = new Map<string, number>(
  BASE32_ALPHABET.split("").map((char, index) => [char, index]),
);

export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_ALGORITHM = "SHA1";
export const DEFAULT_MFA_ISSUER = "Workforce24 Teams";

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(input: string): Buffer {
  const cleaned = input.trim().replace(/=+$/g, "").replace(/[\s-]/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of cleaned) {
    const index = BASE32_LOOKUP.get(char);
    if (index === undefined) {
      throw new Error(`Invalid base32 character "${char}".`);
    }
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(bytes = 20): string {
  return base32Encode(randomBytes(bytes));
}

function hotp(secretBase32: string, counter: number, digits: number): string {
  const key = base32Decode(secretBase32);
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", key).update(counterBuffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  const modulo = 10 ** digits;
  return String(binary % modulo).padStart(digits, "0");
}

export function totpCode(
  secretBase32: string,
  nowMs = Date.now(),
  opts: { digits?: number; periodSeconds?: number } = {},
): string {
  const digits = opts.digits ?? TOTP_DIGITS;
  const period = opts.periodSeconds ?? TOTP_PERIOD_SECONDS;
  const counter = Math.floor(nowMs / 1000 / period);
  return hotp(secretBase32, counter, digits);
}

function safeStringEqual(a: string, b: string): boolean {
  const digestA = createHash("sha256").update(a, "utf8").digest();
  const digestB = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(digestA, digestB);
}

export function verifyTotp(
  secretBase32: string,
  code: string,
  opts: { now?: number; window?: number; digits?: number; periodSeconds?: number } = {},
): boolean {
  const digits = opts.digits ?? TOTP_DIGITS;
  const period = opts.periodSeconds ?? TOTP_PERIOD_SECONDS;
  const window = opts.window ?? 1;
  const now = opts.now ?? Date.now();
  const supplied = String(code ?? "").replace(/\s+/g, "");
  if (!new RegExp(`^\\d{${digits}}$`).test(supplied)) return false;
  try {
    const baseCounter = Math.floor(now / 1000 / period);
    let matched = false;
    for (let delta = -window; delta <= window; delta += 1) {
      const counter = baseCounter + delta;
      if (counter < 0) continue;
      const expected = hotp(secretBase32, counter, digits);
      if (safeStringEqual(expected, supplied)) matched = true;
    }
    return matched;
  } catch {
    return false;
  }
}

export function buildOtpauthUrl(opts: {
  secret: string;
  issuer?: string;
  account: string;
}): string {
  const issuer = opts.issuer ?? DEFAULT_MFA_ISSUER;
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(opts.account)}`;
  const params = [
    `secret=${encodeURIComponent(opts.secret)}`,
    `issuer=${encodeURIComponent(issuer)}`,
    `algorithm=${TOTP_ALGORITHM}`,
    `digits=${TOTP_DIGITS}`,
    `period=${TOTP_PERIOD_SECONDS}`,
  ].join("&");
  return `otpauth://totp/${label}?${params}`;
}

export function normalizeRecoveryCode(code: string): string {
  return String(code ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "");
}

export function hashRecoveryCode(code: string): string {
  return createHash("sha256").update(normalizeRecoveryCode(code), "utf8").digest("hex");
}

export function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = [];
  const seen = new Set<string>();
  while (codes.length < count) {
    const raw = base32Encode(randomBytes(5));
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
    if (seen.has(formatted)) continue;
    seen.add(formatted);
    codes.push(formatted);
  }
  return codes;
}

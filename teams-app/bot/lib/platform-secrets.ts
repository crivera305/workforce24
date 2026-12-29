import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { stateRoot } from "./paths.js";
import { readSecretJson, writeSecretJson } from "./secrets-store.js";

/**
 * Platform-wide integration credentials configured once by a platform
 * super admin and shared by every team. Stored encrypted at rest under
 * `<state root>/platform-secrets.json`.
 *
 * Precedence for platform integration keys: platform secret → legacy team
 * secret → environment variable. This lets a super admin own shared
 * integration keys (for example Composio) while keeping existing team-level
 * configuration working during migration.
 */
export const PLATFORM_INTEGRATION_SECRET_KEYS = ["COMPOSIO_API_KEY"] as const;

export type PlatformIntegrationSecretKey =
  (typeof PLATFORM_INTEGRATION_SECRET_KEYS)[number];

export type PlatformSecrets = Record<string, string>;

export type PlatformSecretSource = "platform" | "environment" | null;

export type PlatformSecretStatusEntry = {
  configured: boolean;
  source: PlatformSecretSource;
};

const KNOWN_PLATFORM_INTEGRATION_KEYS = new Set<string>(
  PLATFORM_INTEGRATION_SECRET_KEYS,
);

export function isPlatformIntegrationSecretKey(name: string): boolean {
  return KNOWN_PLATFORM_INTEGRATION_KEYS.has(name);
}

export function defaultPlatformSecretsPath(stateRootDir: string = stateRoot): string {
  const override = process.env.TEAMS_PLATFORM_SECRETS_PATH?.trim();
  if (override) return resolve(override);
  return join(stateRootDir, "platform-secrets.json");
}

export function readPlatformSecrets(
  path: string = defaultPlatformSecretsPath(),
): PlatformSecrets {
  if (!existsSync(path)) return {};
  const raw = readSecretJson<Record<string, unknown>>(path);
  const out: PlatformSecrets = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (trimmed) out[key] = trimmed;
  }
  return out;
}

export function resolvePlatformSecret(
  name: string,
  path: string = defaultPlatformSecretsPath(),
): string | null {
  if (!isPlatformIntegrationSecretKey(name)) return null;
  const value = readPlatformSecrets(path)[name]?.trim();
  return value || null;
}

export function updatePlatformSecrets(
  patch: Record<string, unknown>,
  path: string = defaultPlatformSecretsPath(),
): { configured: Record<string, PlatformSecretStatusEntry> } {
  const current = readPlatformSecrets(path);
  for (const [key, rawValue] of Object.entries(patch)) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(key)) continue;
    if (!isPlatformIntegrationSecretKey(key)) {
      throw new Error(`Unknown platform integration credential "${key}".`);
    }
    if (typeof rawValue !== "string") continue;
    const value = rawValue.trim();
    // Blank keeps the existing secret. "-" clears it.
    if (!value) continue;
    if (value === "-") {
      delete current[key];
      continue;
    }
    current[key] = value;
  }
  writeSecretJson(path, current);
  return { configured: getPlatformSecretStatus(path) };
}

export function getPlatformSecretStatus(
  path: string = defaultPlatformSecretsPath(),
): Record<string, PlatformSecretStatusEntry> {
  const secrets = readPlatformSecrets(path);
  const status: Record<string, PlatformSecretStatusEntry> = {};
  for (const key of PLATFORM_INTEGRATION_SECRET_KEYS) {
    const fromPlatform = secrets[key]?.trim();
    if (fromPlatform) {
      status[key] = { configured: true, source: "platform" };
      continue;
    }
    const fromEnv = process.env[key]?.trim();
    status[key] = fromEnv
      ? { configured: true, source: "environment" }
      : { configured: false, source: null };
  }
  return status;
}

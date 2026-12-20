import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { listCatalogPluginSecretMetaSync } from "./catalog-plugin-scan.js";
import { assertMemberId, ensureMemberLayout, memberRuntimeRoot, teamPaths } from "./paths.js";
import type { DeclarativeCredentialField } from "./types.js";

const APP_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CRED_KEY_RE = /^[a-zA-Z][a-zA-Z0-9_]*$/;

type RawSecretsFile = Record<string, unknown> & {
  app_credentials?: Record<string, Record<string, string>>;
};

export type AppCredentialFieldStatus = {
  key: string;
  label: string;
  secret: boolean;
  scope: "team" | "member";
  required: boolean;
  placeholder?: string;
  help?: string;
  configured: boolean;
  source: "member" | "team" | "env" | null;
  /** Only populated when `secret` is false. Never populated for secrets. */
  value?: string;
};

function assertAppId(appId: string): string {
  const id = String(appId || "").trim();
  if (!APP_ID_RE.test(id)) {
    throw new Error(`Invalid app id "${appId}". Use lowercase letters, numbers, and hyphens.`);
  }
  return id;
}

function assertCredKey(key: string): string {
  const clean = String(key || "").trim();
  if (!CRED_KEY_RE.test(clean)) {
    throw new Error(`Invalid credential key "${key}". Use letters, numbers, and underscores.`);
  }
  return clean;
}

function writeJsonSecure(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, path);
}

function readTeamSecretsFile(): RawSecretsFile {
  const secretsPath = teamPaths().secretsPath;
  if (!existsSync(secretsPath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(secretsPath, "utf8")) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as RawSecretsFile)
      : {};
  } catch {
    return {};
  }
}

export function memberAppCredentialsPath(memberId: string, appId: string): string {
  const safeMember = assertMemberId(memberId);
  const safeApp = assertAppId(appId);
  ensureMemberLayout(safeMember);
  return join(memberRuntimeRoot(safeMember), "apps", `${safeApp}.json`);
}

function readMemberAppCredentials(memberId: string, appId: string): Record<string, string> {
  const path = memberAppCredentialsPath(memberId, appId);
  if (!existsSync(path)) return {};
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string" && v.trim()) out[k] = v.trim();
    }
    return out;
  } catch {
    return {};
  }
}

function readTeamAppCredentials(appId: string): Record<string, string> {
  const safeApp = assertAppId(appId);
  const raw = readTeamSecretsFile();
  const bucket = raw.app_credentials?.[safeApp];
  if (!bucket || typeof bucket !== "object" || Array.isArray(bucket)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(bucket)) {
    if (typeof v === "string" && v.trim()) out[k] = v.trim();
  }
  return out;
}

function envNameForAppCredential(appId: string, key: string): string {
  return `${appId.replace(/-/g, "_").toUpperCase()}_${key.toUpperCase()}`;
}

/**
 * Save app credentials strictly into gitignored runtime storage:
 * - scope "team" -> runtime/team/<id>/secrets.json (`app_credentials[appId]`)
 * - scope "member" -> runtime/team/<id>/member/<memberId>/apps/<appId>.json
 * Blank string keeps existing value; "-" deletes the key.
 */
export function saveAppCredentials(args: {
  appId: string;
  values: Record<string, string>;
  scope?: "team" | "member";
  memberId?: string | null;
}): void {
  const safeApp = assertAppId(args.appId);
  const scope = args.scope === "member" || args.memberId ? "member" : "team";

  if (scope === "member") {
    const safeMember = assertMemberId(String(args.memberId || ""));
    const current = readMemberAppCredentials(safeMember, safeApp);
    for (const [rawKey, rawVal] of Object.entries(args.values || {})) {
      const key = assertCredKey(rawKey);
      if (typeof rawVal !== "string") continue;
      const val = rawVal.trim();
      if (!val) continue;
      if (val === "-") {
        delete current[key];
      } else {
        current[key] = val;
      }
    }
    writeJsonSecure(memberAppCredentialsPath(safeMember, safeApp), current);
    return;
  }

  const rawSecrets = readTeamSecretsFile();
  const appCreds: Record<string, Record<string, string>> =
    rawSecrets.app_credentials && typeof rawSecrets.app_credentials === "object"
      ? { ...rawSecrets.app_credentials }
      : {};
  const bucket: Record<string, string> = { ...(appCreds[safeApp] || {}) };

  for (const [rawKey, rawVal] of Object.entries(args.values || {})) {
    const key = assertCredKey(rawKey);
    if (typeof rawVal !== "string") continue;
    const val = rawVal.trim();
    if (!val) continue;
    if (val === "-") {
      delete bucket[key];
    } else {
      bucket[key] = val;
    }
  }

  if (Object.keys(bucket).length > 0) {
    appCreds[safeApp] = bucket;
  } else {
    delete appCreds[safeApp];
  }
  rawSecrets.app_credentials = appCreds;
  writeJsonSecure(teamPaths().secretsPath, rawSecrets);
}

/**
 * Resolve one credential value strictly from runtime (member -> team -> env).
 * For internal host runtime use only; never expose secret values to UI/LLM.
 */
export function resolveAppCredential(
  appId: string,
  key: string,
  memberId?: string | null,
): { value: string; source: "member" | "team" | "env" } | null {
  const safeApp = assertAppId(appId);
  const safeKey = assertCredKey(key);

  if (memberId && String(memberId).trim()) {
    const memberCreds = readMemberAppCredentials(String(memberId).trim(), safeApp);
    if (memberCreds[safeKey]) {
      return { value: memberCreds[safeKey], source: "member" };
    }
  }

  const teamCreds = readTeamAppCredentials(safeApp);
  if (teamCreds[safeKey]) {
    return { value: teamCreds[safeKey], source: "team" };
  }

  const envName = envNameForAppCredential(safeApp, safeKey);
  const envVal = process.env[envName]?.trim();
  if (envVal) {
    return { value: envVal, source: "env" };
  }

  return null;
}

export function resolveAllAppCredentials(
  appId: string,
  fields: DeclarativeCredentialField[],
  memberId?: string | null,
): { values: Record<string, string>; secretValues: string[]; missingRequired: string[] } {
  const values: Record<string, string> = {};
  const secretValues: string[] = [];
  const missingRequired: string[] = [];

  for (const field of fields) {
    const resolved = resolveAppCredential(appId, field.key, memberId);
    if (resolved) {
      values[field.key] = resolved.value;
      if (field.secret && resolved.value.length >= 4) {
        secretValues.push(resolved.value);
      }
    } else if (field.required !== false) {
      missingRequired.push(field.key);
    }
  }

  return { values, secretValues, missingRequired };
}

/**
 * Public status safe for HTTP APIs and LLM tools.
 * Secret fields return only `{ configured: boolean }` — NEVER the secret value.
 */
export function getAppCredentialStatus(
  appId: string,
  fields: DeclarativeCredentialField[],
  memberId?: string | null,
): {
  app_id: string;
  scope: "team" | "member";
  member_id: string | null;
  ready: boolean;
  fields: AppCredentialFieldStatus[];
} {
  const safeApp = assertAppId(appId);
  const cleanMember = memberId && String(memberId).trim() ? String(memberId).trim() : null;
  const statuses: AppCredentialFieldStatus[] = fields.map((field) => {
    const resolved = resolveAppCredential(safeApp, field.key, cleanMember);
    const status: AppCredentialFieldStatus = {
      key: field.key,
      label: field.label || field.key,
      secret: Boolean(field.secret),
      scope: field.scope === "member" ? "member" : "team",
      required: field.required !== false,
      ...(field.placeholder ? { placeholder: field.placeholder } : {}),
      ...(field.help ? { help: field.help } : {}),
      configured: Boolean(resolved),
      source: resolved?.source ?? null,
    };
    if (!field.secret && resolved) {
      status.value = resolved.value;
    }
    return status;
  });

  const ready = statuses.every((f) => !f.required || f.configured);
  return {
    app_id: safeApp,
    scope: cleanMember ? "member" : "team",
    member_id: cleanMember,
    ready,
    fields: statuses,
  };
}

/** Collect all stored runtime secret values (length >= 8) to detect accidental config leaks. */
function collectRuntimeSecretValues(): string[] {
  const raw = readTeamSecretsFile();
  const out: string[] = [];
  const NON_SECRET_TOP_KEYS = new Set(listCatalogPluginSecretMetaSync().publicSecretKeys);

  for (const [k, v] of Object.entries(raw)) {
    if (k === "app_credentials" && v && typeof v === "object") {
      for (const appBucket of Object.values(v as Record<string, unknown>)) {
        if (!appBucket || typeof appBucket !== "object") continue;
        for (const [credKey, credVal] of Object.entries(appBucket as Record<string, unknown>)) {
          if (
            typeof credVal === "string" &&
            credVal.trim().length >= 8 &&
            !/^(host|port|region|subdomain|base_url|account_id|user|username|email)$/i.test(credKey)
          ) {
            out.push(credVal.trim());
          }
        }
      }
      continue;
    }
    if (!NON_SECRET_TOP_KEYS.has(k) && typeof v === "string" && v.trim().length >= 8) {
      out.push(v.trim());
    }
  }
  return out;
}

const SECRET_LITERAL_PATTERNS: Array<{ label: string; re: RegExp }> = [
  { label: "OpenAI/Anthropic API key", re: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}\b/ },
  { label: "GitHub token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
  { label: "GitHub fine-grained PAT", re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { label: "Slack token", re: /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/ },
  { label: "Slack app token", re: /\bxapp-\d-[A-Za-z0-9-]{16,}\b/ },
  { label: "Linear API key", re: /\blin_api_[A-Za-z0-9]{16,}\b/ },
  { label: "HubSpot PAT", re: /\bpat-(?:na1|eu1)-[0-9a-f-]{20,}\b/i },
  { label: "New Relic API key", re: /\bNRAK-[A-Z0-9]{16,}\b/ },
  { label: "ElevenLabs webhook secret", re: /\bwsec_[A-Za-z0-9]{16,}\b/ },
  { label: "Google API key", re: /\bAIza[0-9A-Za-z_-]{25,}\b/ },
  { label: "PEM private key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

const SENSITIVE_HEADER_RE = /^(authorization|x-api-key|api-key|apikey|x-auth-token|x-secret-key|xi-api-key)$/i;

/**
 * Guardrail: refuse writing literal credentials or existing runtime secrets into
 * shareable config (`team/` or `catalog/`).
 */
export function assertNoSecretsInConfig(value: unknown, context = "config"): void {
  const knownSecrets = collectRuntimeSecretValues();

  function walk(node: unknown, path: string, parentKey?: string): void {
    if (typeof node === "string") {
      const str = node;
      if (parentKey && SENSITIVE_HEADER_RE.test(parentKey)) {
        const trimmed = str.trim();
        if (trimmed && !trimmed.includes("{{credential.") && !trimmed.includes("{{input.")) {
          throw new Error(
            `Refusing to save literal credential in ${context} (${path}): use {{credential.<key>}} and store the value in runtime credentials instead.`,
          );
        }
      }

      if (parentKey === "template" && path.includes(".auth.")) {
        const stripped = str.replace(/\{\{\s*credential\.[a-zA-Z0-9_]+\s*\}\}/g, "").trim();
        // Allow prefixes like "Bearer", "Token", "Basic", "ApiKey" — reject long random-looking literals.
        if (stripped.length > 24 && /[A-Za-z0-9_-]{16,}/.test(stripped)) {
          throw new Error(
            `Refusing to save literal auth token in ${context} (${path}): reference {{credential.<key>}} instead.`,
          );
        }
      }

      for (const { label, re } of SECRET_LITERAL_PATTERNS) {
        if (re.test(str)) {
          throw new Error(
            `Refusing to save ${label} inside shareable ${context} (${path}). Store credentials in runtime instead.`,
          );
        }
      }

      for (const secret of knownSecrets) {
        if (str.includes(secret)) {
          throw new Error(
            `Refusing to save a runtime secret value inside shareable ${context} (${path}). Reference {{credential.<key>}} instead.`,
          );
        }
      }
      return;
    }

    if (Array.isArray(node)) {
      node.forEach((item, idx) => walk(item, `${path}[${idx}]`));
      return;
    }

    if (node && typeof node === "object") {
      for (const [k, v] of Object.entries(node)) {
        walk(v, path ? `${path}.${k}` : k, k);
      }
    }
  }

  walk(value, "");
}

/** Scrub any runtime secret values from logs or error messages before returning to UI/LLM. */
export function redactSecrets(text: string, extraSecrets: string[] = []): string {
  if (!text) return text;
  const secrets = [...new Set([...extraSecrets, ...collectRuntimeSecretValues()])]
    .filter((s) => typeof s === "string" && s.length >= 6)
    .sort((a, b) => b.length - a.length);
  let out = text;
  for (const s of secrets) {
    out = out.split(s).join("[REDACTED]");
  }
  return out;
}

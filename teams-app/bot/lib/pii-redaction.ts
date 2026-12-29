import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  readEncryptedJsonFile,
} from "./data-crypto.js";
import { dataProtectionDir } from "./data-protection-audit.js";
import { currentTeamId, teamPaths } from "./paths.js";
import { readYamlFile, writeYamlFile } from "./yaml.js";

/**
 * Per-team PII redaction for the execution trail.
 *
 * Execution events (step outputs, logs, approval titles/messages, webhook and
 * started payloads) are passed through this redactor before they are persisted
 * to the encrypted execution trail. Internal resume/retry state lives in
 * separate encrypted records and is never modified here, so redaction does not
 * break approval resume or retry-from-failed-step.
 *
 * Policy is versionable team configuration stored at
 * `team/<teamId>/policies/pii-redaction.yaml`. Legacy encrypted policy files at
 * `<state root>/data-protection/teams/<teamId>/pii-redaction.json` are
 * migrated on read or startup.
 */

export const BUILTIN_PII_DETECTORS = [
  {
    id: "email",
    label: "Email addresses",
    description: "Matches addresses like jane.doe@example.com.",
  },
  {
    id: "phone",
    label: "Phone numbers",
    description: "Matches US-style numbers with separators, e.g. 555-123-4567 or +1 (555) 123-4567.",
  },
  {
    id: "ssn",
    label: "Social Security numbers",
    description: "Matches ###-##-#### patterns.",
  },
  {
    id: "credit_card",
    label: "Payment card numbers",
    description: "Matches 13–19 digit card numbers (with optional spaces/dashes) that pass a Luhn check.",
  },
] as const;

export type PiiDetectorId = (typeof BUILTIN_PII_DETECTORS)[number]["id"];

const DETECTOR_IDS = BUILTIN_PII_DETECTORS.map((d) => d.id) as PiiDetectorId[];

export type PiiCustomPattern = {
  name: string;
  pattern: string;
  /** Optional JavaScript regex flags from "ims" (the redactor adds "g"). */
  flags?: string;
};

export type PiiRedactionPolicy = {
  enabled: boolean;
  placeholder: string;
  detectors: PiiDetectorId[];
  custom_patterns: PiiCustomPattern[];
};

const DEFAULT_POLICY: PiiRedactionPolicy = {
  enabled: false,
  placeholder: "[REDACTED]",
  detectors: [...DETECTOR_IDS],
  custom_patterns: [],
};

const MAX_PLACEHOLDER_LENGTH = 40;
const MAX_CUSTOM_PATTERNS = 25;
const MAX_PATTERN_LENGTH = 200;
const ALLOWED_PATCH_KEYS = new Set([
  "enabled",
  "placeholder",
  "detectors",
  "custom_patterns",
  "policy",
]);
const PATTERN_NAME_RE = /^[A-Za-z0-9 _-]{1,40}$/;
const ALLOWED_FLAGS = new Set(["i", "m", "s"]);
const MAX_WALK_DEPTH = 20;

function legacyPolicyFilePath(teamId: string): string {
  return join(dataProtectionDir(), "teams", teamId, "pii-redaction.json");
}

function defaultPolicy(): PiiRedactionPolicy {
  return {
    enabled: DEFAULT_POLICY.enabled,
    placeholder: DEFAULT_POLICY.placeholder,
    detectors: [...DEFAULT_POLICY.detectors],
    custom_patterns: [],
  };
}

function normalizePlaceholder(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_PLACEHOLDER_LENGTH || /[\r\n]/.test(trimmed)) return fallback;
  return trimmed;
}

function compileCustomPattern(input: PiiCustomPattern): RegExp {
  return new RegExp(input.pattern, `${input.flags ?? ""}g`);
}

function validateCustomPatterns(raw: unknown, strict: boolean): PiiCustomPattern[] {
  if (!Array.isArray(raw)) {
    if (strict) throw new Error("custom_patterns must be an array of { name, pattern } objects.");
    return [];
  }
  if (raw.length > MAX_CUSTOM_PATTERNS) {
    if (strict) {
      throw new Error(`custom_patterns supports at most ${MAX_CUSTOM_PATTERNS} patterns.`);
    }
    raw = raw.slice(0, MAX_CUSTOM_PATTERNS);
  }
  const out: PiiCustomPattern[] = [];
  for (const [index, item] of (raw as unknown[]).entries()) {
    const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const name = typeof row.name === "string" ? row.name.trim() : "";
    const pattern = typeof row.pattern === "string" ? row.pattern.trim() : "";
    if (!PATTERN_NAME_RE.test(name)) {
      if (strict) {
        throw new Error(
          `custom_patterns[${index}].name must be 1–40 characters of letters, digits, spaces, "_" or "-".`,
        );
      }
      continue;
    }
    if (!pattern || pattern.length > MAX_PATTERN_LENGTH) {
      if (strict) {
        throw new Error(
          `custom_patterns[${index}].pattern must be a non-empty regular expression of at most ${MAX_PATTERN_LENGTH} characters.`,
        );
      }
      continue;
    }
    const rawFlags = row.flags;
    let flags: string | undefined;
    if (rawFlags !== undefined && rawFlags !== null && rawFlags !== "") {
      const flagText = typeof rawFlags === "string" ? rawFlags.trim() : "";
      const uniqueFlags = new Set(flagText.split(""));
      if (
        typeof rawFlags !== "string" ||
        !flagText ||
        ![...uniqueFlags].every((flag) => ALLOWED_FLAGS.has(flag)) ||
        uniqueFlags.size !== flagText.length
      ) {
        if (strict) {
          throw new Error(
            `custom_patterns[${index}].flags may only contain unique flags from "i", "m", and "s".`,
          );
        }
        continue;
      }
      flags = flagText;
    }
    try {
      compileCustomPattern({ name, pattern, ...(flags ? { flags } : {}) });
    } catch (err) {
      if (strict) {
        throw new Error(
          `custom_patterns[${index}].pattern is not a valid regular expression: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
      continue;
    }
    out.push({ name, pattern, ...(flags ? { flags } : {}) });
  }
  return out;
}

function validateDetectors(raw: unknown, fallback: PiiDetectorId[], strict: boolean): PiiDetectorId[] {
  if (!Array.isArray(raw)) {
    if (strict) {
      throw new Error(`detectors must be an array using: ${DETECTOR_IDS.join(", ")}.`);
    }
    return [...fallback];
  }
  const out: PiiDetectorId[] = [];
  for (const value of raw as unknown[]) {
    const id = String(value ?? "").trim() as PiiDetectorId;
    if (!DETECTOR_IDS.includes(id)) {
      if (strict) {
        throw new Error(`Unknown detector "${String(value)}". Use: ${DETECTOR_IDS.join(", ")}.`);
      }
      continue;
    }
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

function normalizePolicyLenient(raw: unknown, base: PiiRedactionPolicy): PiiRedactionPolicy {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;
  const obj = raw as Record<string, unknown>;
  return {
    enabled: typeof obj.enabled === "boolean" ? obj.enabled : base.enabled,
    placeholder: normalizePlaceholder(obj.placeholder, base.placeholder),
    detectors: validateDetectors(obj.detectors, base.detectors, false),
    custom_patterns: validateCustomPatterns(obj.custom_patterns, false),
  };
}

/** Validate an admin-provided partial policy update and merge it over `base`. */
export function normalizePiiRedactionPolicyPatch(
  patch: unknown,
  base: PiiRedactionPolicy = defaultPolicy(),
): PiiRedactionPolicy {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new Error("PII redaction policy must be an object.");
  }
  const obj = patch as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_PATCH_KEYS.has(key)) {
      throw new Error(`Unknown PII redaction policy field "${key}".`);
    }
  }
  const updates =
    obj.policy && typeof obj.policy === "object" && !Array.isArray(obj.policy)
      ? (obj.policy as Record<string, unknown>)
      : obj;
  for (const key of Object.keys(updates)) {
    if (!ALLOWED_PATCH_KEYS.has(key) || key === "policy") {
      throw new Error(`Unknown PII redaction policy field "${key}".`);
    }
  }
  const next: PiiRedactionPolicy = {
    enabled: base.enabled,
    placeholder: base.placeholder,
    detectors: [...base.detectors],
    custom_patterns: [...base.custom_patterns],
  };
  if ("enabled" in updates) {
    if (typeof updates.enabled !== "boolean") {
      throw new Error("enabled must be true or false.");
    }
    next.enabled = updates.enabled;
  }
  if ("placeholder" in updates) {
    if (
      typeof updates.placeholder !== "string" ||
      !updates.placeholder.trim() ||
      updates.placeholder.trim().length > MAX_PLACEHOLDER_LENGTH ||
      /[\r\n]/.test(updates.placeholder)
    ) {
      throw new Error(
        `placeholder must be 1–${MAX_PLACEHOLDER_LENGTH} characters on a single line.`,
      );
    }
    next.placeholder = updates.placeholder.trim();
  }
  if ("detectors" in updates) {
    next.detectors = validateDetectors(updates.detectors, base.detectors, true);
  }
  if ("custom_patterns" in updates) {
    next.custom_patterns = validateCustomPatterns(updates.custom_patterns, true);
  }
  return next;
}

/**
 * Move a legacy encrypted runtime PII policy into `team/<id>/policies/`.
 * Idempotent; preserves a legacy file that cannot be decrypted.
 */
export function migrateLegacyPiiRedactionPolicyForTeam(
  teamId: string = currentTeamId(),
): boolean {
  const legacyPath = legacyPolicyFilePath(teamId);
  if (!existsSync(legacyPath)) return false;
  const configPath = teamPaths(teamId).piiRedactionPolicyPath;
  try {
    if (!existsSync(configPath)) {
      const stored = readEncryptedJsonFile<{ policy?: unknown }>(legacyPath);
      if (stored && typeof stored === "object" && stored.policy) {
        const normalized = normalizePolicyLenient(stored.policy, defaultPolicy());
        writeYamlFile(configPath, { version: 1, policy: normalized });
      }
    }
    rmSync(legacyPath, { force: true });
    return true;
  } catch {
    return false;
  }
}

/** Current effective PII redaction policy for a team (disabled by default). */
export function loadPiiRedactionPolicy(teamId: string = currentTeamId()): PiiRedactionPolicy {
  const fallback = defaultPolicy();
  migrateLegacyPiiRedactionPolicyForTeam(teamId);
  const path = teamPaths(teamId).piiRedactionPolicyPath;
  if (!existsSync(path)) return fallback;
  try {
    const stored = readYamlFile<{ policy?: unknown } | null>(path);
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return fallback;
    const rawPolicy = "policy" in stored ? stored.policy : stored;
    if (!rawPolicy || typeof rawPolicy !== "object" || Array.isArray(rawPolicy)) return fallback;
    return normalizePolicyLenient(rawPolicy, fallback);
  } catch {
    return fallback;
  }
}

export function savePiiRedactionPolicy(
  patch: unknown,
  teamId: string = currentTeamId(),
): PiiRedactionPolicy {
  const next = normalizePiiRedactionPolicyPatch(patch, loadPiiRedactionPolicy(teamId));
  writeYamlFile(teamPaths(teamId).piiRedactionPolicyPath, {
    version: 1,
    policy: next,
  });
  rmSync(legacyPolicyFilePath(teamId), { force: true });
  return next;
}

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let value = digits.charCodeAt(i) - 48;
    if (value < 0 || value > 9) return false;
    if (double) {
      value *= 2;
      if (value > 9) value -= 9;
    }
    sum += value;
    double = !double;
  }
  return digits.length > 0 && sum % 10 === 0;
}

const BUILTIN_MATCHERS: Record<
  PiiDetectorId,
  { re: RegExp; accept?: (match: string) => boolean }
> = {
  email: {
    re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g,
  },
  credit_card: {
    re: /\b\d(?:[ -]?\d){12,18}\b/g,
    accept: (match) => {
      const digits = match.replace(/\D+/g, "");
      if (digits.length < 13 || digits.length > 19) return false;
      return luhnValid(digits);
    },
  },
  ssn: {
    re: /\b\d{3}-\d{2}-\d{4}\b/g,
  },
  phone: {
    re: /(?<![\d+])(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}(?!\d)/g,
  },
};

const BUILTIN_ORDER: PiiDetectorId[] = ["email", "credit_card", "ssn", "phone"];

function replaceMatcher(
  text: string,
  re: RegExp,
  placeholder: string,
  accept?: (match: string) => boolean,
): string {
  re.lastIndex = 0;
  return text.replace(re, (match) => {
    if (!match) return "";
    if (accept && !accept(match)) return match;
    return placeholder;
  });
}

/** Redact PII in a single string according to `policy`. Disabled policies return the input unchanged. */
export function redactPiiText(text: string, policy: PiiRedactionPolicy | null | undefined): string {
  if (!text || !policy || !policy.enabled) return text;
  const placeholder = policy.placeholder || DEFAULT_POLICY.placeholder;
  let out = text;
  for (const id of BUILTIN_ORDER) {
    if (!policy.detectors.includes(id)) continue;
    const matcher = BUILTIN_MATCHERS[id];
    out = replaceMatcher(out, matcher.re, placeholder, matcher.accept);
  }
  for (const custom of policy.custom_patterns) {
    try {
      const re = compileCustomPattern(custom);
      out = replaceMatcher(out, re, placeholder);
    } catch {
      // Invalid stored regexes are skipped rather than breaking event writes.
    }
  }
  return out;
}

/**
 * Deep-walk a JSON-like value and redact PII in every string. Returns the input
 * value unchanged when redaction is disabled so callers pay nothing by default.
 */
export function redactPiiValue<T>(value: T, policy: PiiRedactionPolicy | null | undefined): T {
  if (!policy || !policy.enabled) return value;
  if (!policy.detectors.length && !policy.custom_patterns.length) return value;

  const seen = new WeakSet<object>();
  const walk = (node: unknown, depth: number): unknown => {
    if (typeof node === "string") return redactPiiText(node, policy);
    if (node === null || typeof node !== "object") return node;
    if (depth > MAX_WALK_DEPTH) return node;
    if (seen.has(node)) return node;
    seen.add(node);
    if (Array.isArray(node)) {
      return node.map((item) => walk(item, depth + 1));
    }
    if (node instanceof Date || node instanceof RegExp || Buffer.isBuffer(node)) return node;
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(node as Record<string, unknown>)) {
      out[key] = walk(entry, depth + 1);
    }
    return out;
  };

  return walk(value, 0) as T;
}

/** Redact a value using the active team's saved policy. */
export function redactPiiForTeam<T>(value: T, teamId: string = currentTeamId()): T {
  const policy = loadPiiRedactionPolicy(teamId);
  return redactPiiValue(value, policy);
}

/** Redact a string using the active team's saved policy. */
export function redactPiiTextForTeam(text: string, teamId: string = currentTeamId()): string {
  const policy = loadPiiRedactionPolicy(teamId);
  return redactPiiText(text, policy);
}

/** Client-friendly metadata for the admin API. */
export function builtinPiiDetectors(): Array<{
  id: PiiDetectorId;
  label: string;
  description: string;
}> {
  return BUILTIN_PII_DETECTORS.map((d) => ({ ...d }));
}

import { listCatalogPluginSecretMetaSync } from "./catalog-plugin-scan.js";
import { teamPaths } from "./paths.js";
import { readSecretJson } from "./secrets-store.js";

/** Collect all stored runtime secret values (length >= 8) to detect accidental config leaks. */
function collectRuntimeSecretValues(): string[] {
  const raw = readSecretJson<Record<string, unknown>>(teamPaths().secretsPath);
  const out: string[] = [];
  const NON_SECRET_TOP_KEYS = new Set(listCatalogPluginSecretMetaSync().publicSecretKeys);

  for (const [k, v] of Object.entries(raw)) {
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
  { label: "Notion integration token", re: /\b(?:ntn|secret)_[A-Za-z0-9]{24,}\b/ },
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
            `Refusing to save literal credential in ${context} (${path}): use a runtime secret instead.`,
          );
        }
      }

      if (parentKey === "template" && path.includes(".auth.")) {
        const stripped = str.replace(/\{\{\s*credential\.[a-zA-Z0-9_]+\s*\}\}/g, "").trim();
        // Allow prefixes like "Bearer", "Token", "Basic", "ApiKey" — reject long random-looking literals.
        if (stripped.length > 24 && /[A-Za-z0-9_-]{16,}/.test(stripped)) {
          throw new Error(
            `Refusing to save literal auth token in ${context} (${path}): use a runtime secret instead.`,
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
            `Refusing to save a runtime secret value inside shareable ${context} (${path}). Reference secrets at runtime instead.`,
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

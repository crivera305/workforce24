import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { readEncryptedJsonFile } from "./data-crypto.js";
import { dataProtectionDir } from "./data-protection-audit.js";
import { currentTeamId, teamPaths } from "./paths.js";
import { readYamlFile, writeYamlFile } from "./yaml.js";

/**
 * Per-team governance policy-as-code.
 *
 * Policy is versionable team configuration stored at
 * `team/<teamId>/policies/governance.yaml`, so it travels with the team
 * blueprint (export/import, clone, Git). Legacy encrypted policy files at
 * `<state root>/data-protection/teams/<teamId>/governance-policy.json` are
 * migrated on read or startup.
 *
 * `require_approval_for_app_writes` enables a deterministic guardrail: workflow
 * runs are refused unless every gated app write step (or write HTTP request) is
 * preceded by an unconditional `approval.request` step. `approval_apps` limits
 * the guardrail to specific app ids (for example `["hubspot", "slack"]`, or
 * `["http"]` for write HTTP requests); an empty list or `["*"]` covers every
 * app.
 */

export type GovernancePolicy = {
  require_approval_for_app_writes: boolean;
  approval_apps: string[];
};

const DEFAULT_POLICY: GovernancePolicy = {
  require_approval_for_app_writes: false,
  approval_apps: [],
};

const MAX_APPS = 50;
const APP_ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const ALLOWED_PATCH_KEYS = new Set([
  "require_approval_for_app_writes",
  "approval_apps",
  "policy",
]);

function legacyPolicyFilePath(teamId: string): string {
  return join(dataProtectionDir(), "teams", teamId, "governance-policy.json");
}

function defaultPolicy(): GovernancePolicy {
  return {
    require_approval_for_app_writes: DEFAULT_POLICY.require_approval_for_app_writes,
    approval_apps: [...DEFAULT_POLICY.approval_apps],
  };
}

function normalizeApprovalApps(raw: unknown, strict: boolean): string[] {
  if (!Array.isArray(raw)) {
    if (strict) {
      throw new Error(
        'approval_apps must be an array of app ids (for example "hubspot") or ["*"] for all apps.',
      );
    }
    return [];
  }
  if (raw.length > MAX_APPS) {
    if (strict) throw new Error(`approval_apps supports at most ${MAX_APPS} entries.`);
    raw = raw.slice(0, MAX_APPS);
  }
  const out: string[] = [];
  for (const value of raw as unknown[]) {
    const id = typeof value === "string" ? value.trim().toLowerCase() : "";
    if (id === "*") return ["*"];
    if (!APP_ID_RE.test(id)) {
      if (strict) {
        throw new Error(
          `Invalid approval_apps entry "${String(value)}". Use lowercase app ids like "hubspot" or "*" for all apps.`,
        );
      }
      continue;
    }
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

function normalizePolicyLenient(raw: unknown, base: GovernancePolicy): GovernancePolicy {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;
  const obj = raw as Record<string, unknown>;
  return {
    require_approval_for_app_writes:
      typeof obj.require_approval_for_app_writes === "boolean"
        ? obj.require_approval_for_app_writes
        : base.require_approval_for_app_writes,
    approval_apps: normalizeApprovalApps(obj.approval_apps, false),
  };
}

/** Validate an admin-provided partial policy update and merge it over `base`. */
export function normalizeGovernancePolicyPatch(
  patch: unknown,
  base: GovernancePolicy = defaultPolicy(),
): GovernancePolicy {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new Error("Governance policy must be an object.");
  }
  const obj = patch as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_PATCH_KEYS.has(key)) {
      throw new Error(`Unknown governance policy field "${key}".`);
    }
  }
  const updates =
    obj.policy && typeof obj.policy === "object" && !Array.isArray(obj.policy)
      ? (obj.policy as Record<string, unknown>)
      : obj;
  for (const key of Object.keys(updates)) {
    if (!ALLOWED_PATCH_KEYS.has(key) || key === "policy") {
      throw new Error(`Unknown governance policy field "${key}".`);
    }
  }
  const next: GovernancePolicy = {
    require_approval_for_app_writes: base.require_approval_for_app_writes,
    approval_apps: [...base.approval_apps],
  };
  if ("require_approval_for_app_writes" in updates) {
    if (typeof updates.require_approval_for_app_writes !== "boolean") {
      throw new Error("require_approval_for_app_writes must be true or false.");
    }
    next.require_approval_for_app_writes = updates.require_approval_for_app_writes;
  }
  if ("approval_apps" in updates) {
    next.approval_apps = normalizeApprovalApps(updates.approval_apps, true);
  }
  return next;
}

/**
 * Move a legacy encrypted runtime policy file into `team/<id>/policies/`.
 * Idempotent; preserves a legacy file that cannot be decrypted.
 */
export function migrateLegacyGovernancePolicyForTeam(
  teamId: string = currentTeamId(),
): boolean {
  const legacyPath = legacyPolicyFilePath(teamId);
  if (!existsSync(legacyPath)) return false;
  const configPath = teamPaths(teamId).governancePolicyPath;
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

/** Current governance policy for a team (defaults: disabled). */
export function loadGovernancePolicy(teamId: string = currentTeamId()): GovernancePolicy {
  const fallback = defaultPolicy();
  migrateLegacyGovernancePolicyForTeam(teamId);
  const path = teamPaths(teamId).governancePolicyPath;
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

export function saveGovernancePolicy(
  patch: unknown,
  teamId: string = currentTeamId(),
): GovernancePolicy {
  const next = normalizeGovernancePolicyPatch(patch, loadGovernancePolicy(teamId));
  writeYamlFile(teamPaths(teamId).governancePolicyPath, {
    version: 1,
    policy: next,
  });
  rmSync(legacyPolicyFilePath(teamId), { force: true });
  return next;
}

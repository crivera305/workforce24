import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { catalogAppsRoot, marketplaceAppsRoot, teamPaths } from "./paths.js";
import { readYamlFile } from "./yaml.js";

/** Canonical workflow display-name shape: `<App display name>: <Action>`. */
export const WORKFLOW_NAME_EXAMPLE = "HubSpot: Create Ticket";

/**
 * Reserved prefix for workflows that are not tied to an app (core steps only),
 * for example `Team: Daily Activity Review`.
 */
export const WORKFLOW_CORE_PREFIX = "Team";

const WORKFLOW_NAME_PATTERN = /^([^:]+): (\S[\s\S]*)$/;

function appDisplayNamesIn(root: string): string[] {
  if (!existsSync(root)) return [];
  const names: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const yamlPath = join(root, entry.name, "app.yaml");
    if (!existsSync(yamlPath)) continue;
    try {
      const raw = readYamlFile<{ name?: unknown }>(yamlPath);
      const name = typeof raw?.name === "string" ? raw.name.trim() : "";
      if (name) names.push(name);
    } catch {
      // The app directory can disappear between listing and reading (for
      // example during a concurrent install/uninstall or catalog reload).
    }
  }
  return names;
}

/**
 * App display names accepted as the prefix of a workflow name: shared catalog
 * apps, marketplace app templates, and apps installed on the current team.
 */
export function listWorkflowAppNames(): string[] {
  const names = new Set<string>([WORKFLOW_CORE_PREFIX]);
  for (const root of [catalogAppsRoot, marketplaceAppsRoot, teamPaths().appsRoot]) {
    for (const name of appDisplayNamesIn(root)) names.add(name);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

export type WorkflowNameValidation =
  | { ok: true; app: string; action: string }
  | { ok: false; error: string };

/**
 * Validate a workflow display name against the `<App>: <Action>` convention.
 * The app must match a known app display name exactly (e.g. `HubSpot: Create Ticket`).
 */
export function validateWorkflowName(
  rawName: string,
  allowedApps: string[] = listWorkflowAppNames(),
): WorkflowNameValidation {
  const name = String(rawName ?? "").trim();
  if (!name) return { ok: false, error: "Workflow name is required." };
  const example = `"${WORKFLOW_NAME_EXAMPLE}"`;
  const match = WORKFLOW_NAME_PATTERN.exec(name);
  if (!match) {
    return {
      ok: false,
      error: `Workflow name "${name}" must follow "<App>: <Action>" — for example ${example}.`,
    };
  }
  const app = match[1].trim();
  const action = match[2].trim();
  if (!action) {
    return {
      ok: false,
      error: `Workflow name "${name}" must include an action after the app name — for example ${example}.`,
    };
  }
  if (allowedApps.length && !allowedApps.includes(app)) {
    return {
      ok: false,
      error: `Workflow name "${name}" must start with a known app name or "${WORKFLOW_CORE_PREFIX}" for app-less workflows (${allowedApps.join(", ")}) — for example ${example}.`,
    };
  }
  return { ok: true, app, action };
}

/** Return the trimmed workflow name or throw a descriptive convention error. */
export function assertWorkflowName(rawName: string, allowedApps?: string[]): string {
  const name = String(rawName ?? "").trim();
  const result = validateWorkflowName(name, allowedApps);
  if (!result.ok) throw new Error(result.error);
  return name;
}

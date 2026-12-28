import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { projectRoot, stateRoot as teamsStateRoot } from "../../teams-app/bot/lib/paths.js";
import { TRIAL_CREDITS, TRIAL_MAX_AGENTS } from "./pricing.js";

const here = dirname(fileURLToPath(import.meta.url));

/** agents-app/ root (parent of lib/). */
export const agentsAppRoot = join(here, "..");
export const publicDir = join(agentsAppRoot, "public");
export const extrasDir = join(agentsAppRoot, "extras");

/** Shared Teams browser modules (integration registry) served read-only to Agents. */
export const teamsCoreDir = join(projectRoot, "ui", "public", "core");

/** Agents runtime state root (`AGENTS_STATE_ROOT`, separate from Teams). */
export const stateRoot = teamsStateRoot;
export const agentsStateDir = join(stateRoot, "agents");
export const workspacesDir = join(agentsStateDir, "workspaces");

export const PORT = Number(process.env.AGENTS_UI_PORT || process.env.PORT || 4190);
export const HOST = process.env.AGENTS_UI_HOST?.trim() || "127.0.0.1";

export const SESSION_COOKIE = "wf24_agents_session";

/** Credit pricing (mirrored client side for affordance checks). */
export const CREDIT_COSTS = {
  agent_chat: 4,
  automation_run: 8,
} as const;

/** Welcome credits for a workspace before it subscribes. */
export const DEFAULT_CREDITS = TRIAL_CREDITS;
/** Default trial agent limit; the paid plan allows more. */
export const MAX_AGENTS = TRIAL_MAX_AGENTS;

export const DEFAULT_APP_IDS = ["hubspot", "github", "slack", "browser", "openai"] as const;

/** Days each monthly credit grant lasts before reset. */
export const BILLING_CYCLE_DAYS = 30;

/** Interval for the background automation scheduler loop. */
export const SCHEDULER_INTERVAL_MS = Number(process.env.AGENTS_SCHEDULER_INTERVAL_MS || 30_000);

/** Provider preference order when choosing a chat model for the workspace. */
export const CHAT_PROVIDER_PRIORITY = ["deepseek", "openai", "anthropic", "cursor", "local"] as const;

/**
 * Platform-configured AI provider used by every Agents workspace.
 * Users spend credits; they never configure provider API keys in Agents.
 * Credentials come from the platform team's encrypted secrets (configured by
 * the platform admin, e.g. DeepSeek in Teams Admin -> AI Providers).
 */
export const PLATFORM_CHAT_PROVIDER = (
  process.env.AGENTS_PLATFORM_PROVIDER || "deepseek"
)
  .trim()
  .toLowerCase();

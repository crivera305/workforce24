// Load shared Teams env (teams-app/.env.local) and agents-app/.env.local when present.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const agentsRoot = join(here, "..");
const teamsRoot = join(agentsRoot, "..", "teams-app");

for (const envPath of [join(teamsRoot, ".env.local"), join(agentsRoot, ".env.local")]) {
  if (existsSync(envPath)) {
    process.loadEnvFile(envPath);
  }
}

// Agents keeps its own runtime state directory, independent of Teams'
// TEAMS_STATE_ROOT (which teams-app/.env.local may have just set).
if (!process.env.AGENTS_STATE_ROOT?.trim()) {
  process.env.AGENTS_STATE_ROOT = join(homedir(), ".local", "state", "agents-app");
}

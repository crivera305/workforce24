import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Tests must always exercise the encrypted (fail-closed) secrets path. Use a
// throwaway per-run key when the environment/machine has none configured.
if (
  !process.env.TEAMS_SECRETS_KEY?.trim() &&
  !process.env.TEAMS_SECRETS_KEY_FILE?.trim()
) {
  process.env.TEAMS_SECRETS_KEY = randomBytes(32).toString("base64");
}

// Isolate team configuration per test process: copy the shipped seed teams and
// test fixtures into a temp TEAMS_TEAM_ROOT so tests never touch the host's
// real team storage and can run in parallel.
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const testTeamRoot = mkdtempSync(join(tmpdir(), "teams-test-config-"));
for (const sourceRoot of [join(projectRoot, "team-seeds"), join(projectRoot, "test", "fixtures", "team")]) {
  if (!existsSync(sourceRoot)) continue;
  for (const entry of readdirSync(sourceRoot, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      cpSync(join(sourceRoot, entry.name), join(testTeamRoot, entry.name), { recursive: true });
    }
  }
}
process.env.TEAMS_TEAM_ROOT = testTeamRoot;
// Keep platform-wide integration credentials isolated from the host state root.
const testPlatformSecretsDir = mkdtempSync(join(tmpdir(), "teams-test-platform-secrets-"));
process.env.TEAMS_PLATFORM_SECRETS_PATH = join(testPlatformSecretsDir, "platform-secrets.json");
process.once("exit", () => {
  rmSync(testTeamRoot, { recursive: true, force: true });
  rmSync(testPlatformSecretsDir, { recursive: true, force: true });
});

// Keep test output readable unless a test explicitly raises the log level.
if (!process.env.TEAMS_LOG_LEVEL?.trim()) {
  process.env.TEAMS_LOG_LEVEL = "warn";
}

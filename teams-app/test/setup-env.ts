import { randomBytes } from "node:crypto";

// Tests must always exercise the encrypted (fail-closed) secrets path. Use a
// throwaway per-run key when the environment/machine has none configured.
if (
  !process.env.TEAMS_SECRETS_KEY?.trim() &&
  !process.env.TEAMS_SECRETS_KEY_FILE?.trim()
) {
  process.env.TEAMS_SECRETS_KEY = randomBytes(32).toString("base64");
}

// Keep test output readable unless a test explicitly raises the log level.
if (!process.env.TEAMS_LOG_LEVEL?.trim()) {
  process.env.TEAMS_LOG_LEVEL = "warn";
}

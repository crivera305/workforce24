import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const envFile = process.env.TEAMS_ENV_FILE?.trim() || join(projectRoot, ".env.local");
const exampleFile = process.env.TEAMS_ENV_EXAMPLE?.trim() || join(projectRoot, ".env.example");

const KEY_LINE = /^[ \t]*TEAMS_SECRETS_KEY[ \t]*=[ \t]*(.*)$/m;
const KEY_FILE_LINE = /^[ \t]*TEAMS_SECRETS_KEY_FILE[ \t]*=[ \t]*(.*)$/m;

function hasValue(text, pattern) {
  const match = text.match(pattern);
  return Boolean(match && match[1].trim() && !match[1].trim().startsWith("#"));
}

if (process.env.TEAMS_SECRETS_KEY?.trim() || process.env.TEAMS_SECRETS_KEY_FILE?.trim()) {
  console.log("Secrets key already configured in the environment; nothing to do.");
  process.exit(0);
}

// Start from an existing .env.local, or seed a new one from .env.example.
const existing = existsSync(envFile)
  ? readFileSync(envFile, "utf8")
  : existsSync(exampleFile)
    ? readFileSync(exampleFile, "utf8")
    : "";

if (hasValue(existing, KEY_LINE) || hasValue(existing, KEY_FILE_LINE)) {
  console.log(`Secrets key already configured in ${envFile}; nothing to do.`);
  process.exit(0);
}

const key = randomBytes(32).toString("base64");
let content;
if (KEY_LINE.test(existing)) {
  content = existing.replace(KEY_LINE, `TEAMS_SECRETS_KEY=${key}`);
} else {
  const separator = existing.length === 0 || existing.endsWith("\n") ? "" : "\n";
  content =
    `${existing}${separator}# Master key for secrets-at-rest encryption (32 bytes base64). Keep out of the state dir.\n` +
    `TEAMS_SECRETS_KEY=${key}\n`;
}

writeFileSync(envFile, content, { encoding: "utf8", mode: 0o600 });
try {
  chmodSync(envFile, 0o600);
} catch {
  // Ignore on filesystems without POSIX modes.
}
console.log(`Generated secrets key in ${envFile} (mode 0600). Back it up separately from the state directory.`);

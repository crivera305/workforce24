import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const TEAMS_APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const INIT_SCRIPT = join(TEAMS_APP_ROOT, "scripts", "init-secrets-key.mjs");
const EXAMPLE_ENV = join(TEAMS_APP_ROOT, ".env.example");

function runInit(env: Record<string, string | undefined>): string {
  const merged: NodeJS.ProcessEnv = { ...process.env };
  delete merged.TEAMS_SECRETS_KEY;
  delete merged.TEAMS_SECRETS_KEY_FILE;
  delete merged.TEAMS_ENV_FILE;
  delete merged.TEAMS_ENV_EXAMPLE;
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete merged[key];
    else merged[key] = value;
  }
  return execFileSync(process.execPath, [INIT_SCRIPT], { env: merged, encoding: "utf8" });
}

describe("secrets key setup", () => {
  it("documents TEAMS_SECRETS_KEY in .env.example without a real key", () => {
    const example = readFileSync(EXAMPLE_ENV, "utf8");
    assert.match(example, /^TEAMS_SECRETS_KEY=\s*$/m);
    assert.match(example, /TEAMS_SECRETS_KEY_FILE/);
    assert.match(example, /secrets:init/);
  });

  it("seeds .env.local from .env.example with a generated key and is idempotent", () => {
    const dir = mkdtempSync(join(tmpdir(), "teams-env-setup-"));
    try {
      const envFile = join(dir, ".env.local");
      const exampleFile = join(dir, ".env.example");
      writeFileSync(exampleFile, readFileSync(EXAMPLE_ENV, "utf8"), "utf8");

      runInit({ TEAMS_ENV_FILE: envFile, TEAMS_ENV_EXAMPLE: exampleFile });

      const first = readFileSync(envFile, "utf8");
      const keyMatch = first.match(/^TEAMS_SECRETS_KEY=(\S+)$/m);
      assert.ok(keyMatch, "generated key line should be present");
      assert.equal(Buffer.from(keyMatch[1], "base64").length, 32);
      assert.equal(statSync(envFile).mode & 0o777, 0o600);
      assert.match(first, /^TEAMS_STATE_ROOT=/m);

      const second = runInit({ TEAMS_ENV_FILE: envFile, TEAMS_ENV_EXAMPLE: exampleFile });
      assert.match(second, /already configured/);
      assert.equal(readFileSync(envFile, "utf8"), first);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fills an existing empty TEAMS_SECRETS_KEY line instead of duplicating it", () => {
    const dir = mkdtempSync(join(tmpdir(), "teams-env-setup-"));
    try {
      const envFile = join(dir, ".env.local");
      writeFileSync(envFile, "TEAMS_STATE_ROOT=~/.local/state/teams-app\nTEAMS_SECRETS_KEY=\n", "utf8");

      runInit({ TEAMS_ENV_FILE: envFile, TEAMS_ENV_EXAMPLE: join(dir, ".env.example") });

      const content = readFileSync(envFile, "utf8");
      assert.equal((content.match(/^TEAMS_SECRETS_KEY=/gm) || []).length, 1);
      assert.match(content, /^TEAMS_SECRETS_KEY=\S+$/m);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { teamPaths, withTeam } from "../bot/lib/paths.js";
import {
  hardenStateRootPermissions,
  isEncryptedSecretEnvelope,
  readSecretJson,
  resolveSecretsKey,
  secretsKeyId,
  writeSecretJson,
} from "../bot/lib/secrets-store.js";
import {
  createTeam,
  deleteTeam,
  listTeamConfigFiles,
  readTeamSecrets,
  resolveSecret,
  updateTeamSecrets,
} from "../bot/lib/team-settings.js";

const TEST_TEAM_ID = `test-secrets-store-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
const KEY_A = randomBytes(32).toString("base64");
const KEY_B = randomBytes(32).toString("base64");

const originalKey = process.env.TEAMS_SECRETS_KEY;
const originalKeyFile = process.env.TEAMS_SECRETS_KEY_FILE;

function setKey(key: string | null, keyFile: string | null = null): void {
  if (key === null) delete process.env.TEAMS_SECRETS_KEY;
  else process.env.TEAMS_SECRETS_KEY = key;
  if (keyFile === null) delete process.env.TEAMS_SECRETS_KEY_FILE;
  else process.env.TEAMS_SECRETS_KEY_FILE = keyFile;
}

function unitSecretPath(...parts: string[]): string {
  return join(teamPaths(TEST_TEAM_ID).runtimeRoot, "unit", ...parts);
}

function restoreKey(): void {
  if (originalKey === undefined) delete process.env.TEAMS_SECRETS_KEY;
  else process.env.TEAMS_SECRETS_KEY = originalKey;
  if (originalKeyFile === undefined) delete process.env.TEAMS_SECRETS_KEY_FILE;
  else process.env.TEAMS_SECRETS_KEY_FILE = originalKeyFile;
}

before(() => {
  createTeam({ id: TEST_TEAM_ID, name: "Secrets Store Test Team" });
});

after(() => {
  restoreKey();
  try {
    deleteTeam(TEST_TEAM_ID);
  } catch {
    // already removed
  }
});

describe("secrets-store encryption", () => {
  it("encrypts secret files when TEAMS_SECRETS_KEY is configured", () => {
    setKey(KEY_A);
    const path = unitSecretPath("secrets.json");
    const value = {
      CURSOR_API_KEY: "sk-test-secret-value-123456",
      GITHUB_TOKEN: "ghp_test_secret_value_1234567890",
    };

    writeSecretJson(path, value);

    const raw = readFileSync(path, "utf8");
    assert.equal(raw.includes("sk-test-secret-value-123456"), false);
    assert.equal(raw.includes("ghp_test_secret_value_1234567890"), false);
    assert.equal(raw.includes("CURSOR_API_KEY"), false);
    const parsed = JSON.parse(raw) as unknown;
    assert.equal(isEncryptedSecretEnvelope(parsed), true);
    if (isEncryptedSecretEnvelope(parsed)) {
      assert.equal(parsed.alg, "aes-256-gcm");
      assert.equal(parsed.key_id, secretsKeyId(resolveSecretsKey()));
    }

    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(statSync(join(teamPaths(TEST_TEAM_ID).runtimeRoot, "unit")).mode & 0o777, 0o700);
    assert.equal(statSync(teamPaths(TEST_TEAM_ID).runtimeRoot).mode & 0o777, 0o700);

    assert.deepEqual(readSecretJson(path), value);
  });

  it("rejects plaintext secret files even when a key is configured", () => {
    setKey(null);
    const path = unitSecretPath("plaintext.json");
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, JSON.stringify({ OPENAI_API_KEY: "sk-plaintext-123456" }), {
      encoding: "utf8",
      mode: 0o600,
    });

    setKey(KEY_A);
    assert.throws(() => readSecretJson(path), /not an encrypted secrets envelope/);
    assert.equal(readFileSync(path, "utf8").includes("sk-plaintext-123456"), true);
  });

  it("fails closed when no key is configured, with no plaintext fallback", () => {
    setKey(null);
    assert.throws(() => resolveSecretsKey(), /No secrets encryption key configured/);

    const writePath = unitSecretPath("no-key-write.json");
    assert.throws(
      () => writeSecretJson(writePath, { ANTHROPIC_API_KEY: "sk-ant-plain-123456789" }),
      /No secrets encryption key configured/,
    );
    assert.equal(existsSync(writePath), false);

    const plainPath = unitSecretPath("no-key-plaintext.json");
    mkdirSync(join(plainPath, ".."), { recursive: true });
    writeFileSync(plainPath, JSON.stringify({ ANTHROPIC_API_KEY: "sk-ant-plain-123456789" }), {
      encoding: "utf8",
      mode: 0o600,
    });
    assert.throws(() => readSecretJson(plainPath), /No secrets encryption key configured/);
    assert.equal(readFileSync(plainPath, "utf8").includes("sk-ant-plain-123456789"), true);
  });

  it("fails closed when an encrypted file has no key configured", () => {
    setKey(KEY_A);
    const path = unitSecretPath("fail-closed.json");
    writeSecretJson(path, { CURSOR_API_KEY: "sk-fail-closed-123456" });

    setKey(null);
    assert.throws(() => readSecretJson(path), /No secrets encryption key configured/);
  });

  it("fails closed when the key does not match the encrypted file", () => {
    setKey(KEY_A);
    const path = unitSecretPath("wrong-key.json");
    writeSecretJson(path, { CURSOR_API_KEY: "sk-wrong-key-123456" });

    setKey(KEY_B);
    assert.throws(() => readSecretJson(path), /secrets key mismatch/);
  });

  it("supports TEAMS_SECRETS_KEY_FILE and rejects invalid keys", () => {
    const keyDir = mkdtempSync(join(tmpdir(), "teams-key-"));
    try {
      const keyPath = join(keyDir, "secrets.key");
      writeFileSync(keyPath, `${KEY_A}\n`, { encoding: "utf8", mode: 0o600 });
      setKey(null, keyPath);

      const path = unitSecretPath("key-file.json");
      writeSecretJson(path, { CURSOR_API_KEY: "sk-key-file-secret-123456" });
      assert.equal(readSecretJson(path).CURSOR_API_KEY, "sk-key-file-secret-123456");

      setKey("not-a-valid-key");
      assert.throws(() => resolveSecretsKey(), /Invalid TEAMS_SECRETS_KEY/);
    } finally {
      setKey(null);
      rmSync(keyDir, { recursive: true, force: true });
    }
  });
});

describe("secrets-store runtime integration", () => {
  it("stores team secrets and app credentials encrypted through existing APIs", () => {
    setKey(KEY_A);
    withTeam(TEST_TEAM_ID, () => {
      updateTeamSecrets({ CURSOR_API_KEY: "sk-runtime-secret-123456" });
      const secretsPath = teamPaths().secretsPath;
      const raw = readFileSync(secretsPath, "utf8");
      assert.equal(raw.includes("sk-runtime-secret-123456"), false);
      assert.equal(isEncryptedSecretEnvelope(JSON.parse(raw) as unknown), true);
      assert.equal(readTeamSecrets().CURSOR_API_KEY, "sk-runtime-secret-123456");
      assert.equal(resolveSecret("CURSOR_API_KEY"), "sk-runtime-secret-123456");
    });
  });

  it("omits credential files from the team file listing", () => {
    setKey(KEY_A);
    withTeam(TEST_TEAM_ID, () => {
      updateTeamSecrets({ CURSOR_API_KEY: "sk-runtime-secret-123456" });
      const memberCredDir = join(teamPaths().runtimeRoot, "member", "engineer");
      mkdirSync(memberCredDir, { recursive: true });
      writeFileSync(
        join(memberCredDir, "github.json"),
        JSON.stringify({ token: "ghp_testonly" }),
        "utf8",
      );
      const listed = listTeamConfigFiles();
      const paths = listed.files.map((file) => file.path);
      assert.equal(paths.some((p) => p.includes("secrets.json")), false);
      assert.equal(paths.some((p) => p.includes("github.json")), false);
      assert.equal(paths.includes("team.yaml"), true);
    });
  });

  it("lists team workflows and excludes member runtime workspaces from the file listing", () => {
    setKey(KEY_A);
    withTeam(TEST_TEAM_ID, () => {
      const team = teamPaths();
      const workflowDir = join(team.workflowsRoot, "workflow-visibility");
      mkdirSync(workflowDir, { recursive: true });
      writeFileSync(join(workflowDir, "workflow.yaml"), "id: workflow-visibility\nname: Visibility\n", "utf8");

      const workspaceDir = join(team.runtimeRoot, "member", "engineer", "workspace", "huge-repo");
      mkdirSync(workspaceDir, { recursive: true });
      writeFileSync(join(workspaceDir, "file.ts"), "export {};\n", "utf8");

      const listed = listTeamConfigFiles(10);
      const paths = listed.files.map((file) => file.path);
      assert.equal(paths.includes("workflows/workflow-visibility/workflow.yaml"), true);
      assert.deepEqual(paths.slice(0, 2), ["team.yaml", "workflows/workflow-visibility/workflow.yaml"]);

      const all = listTeamConfigFiles();
      const allPaths = all.files.map((file) => file.path);
      assert.equal(allPaths.some((p) => p.includes("/workspace/")), false);
      assert.equal(allPaths.includes("runtime/member/engineer/github.json"), false);
    });
  });

  it("tightens directory permissions for existing state directories", () => {
    const appsDir = join(
      teamPaths(TEST_TEAM_ID).runtimeRoot,
      "member",
      "engineer",
      "apps",
    );
    mkdirSync(appsDir, { recursive: true, mode: 0o755 });
    chmodSync(appsDir, 0o755);
    const memberDir = join(appsDir, "..");
    chmodSync(memberDir, 0o755);

    hardenStateRootPermissions();

    assert.equal(statSync(appsDir).mode & 0o777, 0o700);
    assert.equal(statSync(memberDir).mode & 0o777, 0o700);
    assert.equal(statSync(teamPaths(TEST_TEAM_ID).runtimeRoot).mode & 0o777, 0o700);
  });
});

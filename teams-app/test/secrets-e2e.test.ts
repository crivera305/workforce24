import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import {
  isEncryptedSecretEnvelope,
  readSecretJson,
  secretsKeyId,
  writeSecretJson,
} from "../bot/lib/secrets-store.js";
import {
  loginUi,
  startUiServer as startServer,
  waitForExit,
  waitForHealthy,
} from "./ui-server-support.js";

const KEY_A = randomBytes(32).toString("base64");
const MARKER = "e2e-secret-";

const TEAM_SECRETS = {
  CURSOR_API_KEY: `${MARKER}cursor-key-1234567890`,
  HUBSPOT_ACCESS_TOKEN: `${MARKER}hubspot-token-1234567890`,
  GITHUB_TOKEN: `${MARKER}github-token-1234567890`,
  GITHUB_REPO: "acme/e2e-repo",
  ELEVENLABS_API_KEY: `${MARKER}elevenlabs-key-1234567890`,
  TWILIO_ACCOUNT_SID: "ACe2e000000000000000000000000000000",
  TWILIO_AUTH_TOKEN: `${MARKER}twilio-token-1234567890`,
  TWILIO_PHONE_NUMBER: "+15555550100",
  ELEVENLABS_WEBHOOK_SECRET: `${MARKER}elevenlabs-webhook-1234567890`,
};

const MEMBER_CREDENTIAL_FILES = [
  {
    rel: "team/1/member/software-engineer/github.json",
    value: { token: `${MARKER}member-github-token-1234567890`, repo: "acme/e2e-member" },
  },
  {
    rel: "team/1/member/2568e4bb-4b36-4a1d-be8d-770cb868deba/elevenlabs.json",
    value: {
      agent_id: "agent_e2e_123",
      agent_phone_number_id: "phone_e2e_123",
      voice_id: "voice_e2e_123",
      settings: { first_message: "Hi", system_prompt: "Be helpful", language: "en" },
    },
  },
  {
    rel: "team/1/member/software-engineer-copy/ftp.json",
    value: {
      host: "ftp.example.test",
      port: 21,
      user: "e2e-user",
      password: `${MARKER}ftp-password-1234567890`,
      root: "/",
      secure: "explicit",
    },
  },
  {
    rel: "team/1/member/software-engineer/apps/mock-crm.json",
    value: { api_key: `${MARKER}mock-crm-key-1234567890` },
  },
];

function withEnvKey<T>(key: string, fn: () => T): T {
  const prevKey = process.env.TEAMS_SECRETS_KEY;
  const prevFile = process.env.TEAMS_SECRETS_KEY_FILE;
  process.env.TEAMS_SECRETS_KEY = key;
  delete process.env.TEAMS_SECRETS_KEY_FILE;
  try {
    return fn();
  } finally {
    if (prevKey === undefined) delete process.env.TEAMS_SECRETS_KEY;
    else process.env.TEAMS_SECRETS_KEY = prevKey;
    if (prevFile === undefined) delete process.env.TEAMS_SECRETS_KEY_FILE;
    else process.env.TEAMS_SECRETS_KEY_FILE = prevFile;
  }
}

function plantedFiles(): Array<{ rel: string; value: unknown }> {
  return [{ rel: "team/1/secrets.json", value: TEAM_SECRETS }, ...MEMBER_CREDENTIAL_FILES];
}

function seedPlaintextStateRoot(root: string): string[] {
  const files = plantedFiles();
  for (const file of files) {
    const full = join(root, file.rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, `${JSON.stringify(file.value, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
  }
  return files.map((file) => join(root, file.rel));
}

function seedEncryptedStateRoot(root: string): string[] {
  const files = plantedFiles();
  withEnvKey(KEY_A, () => {
    for (const file of files) {
      writeSecretJson(join(root, file.rel), file.value as Record<string, unknown>);
    }
  });
  return files.map((file) => join(root, file.rel));
}

describe("secrets encryption startup (real UI server)", () => {
  it("boots with encrypted credentials, tightens permissions, and serves them through the API", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-encrypted-e2e-"));
    const seededPaths = seedEncryptedStateRoot(stateRoot);
    const server = await startServer({ stateRoot, key: KEY_A });
    try {
      await waitForHealthy(server);
      const cookie = await loginUi(server.port);

      const keyId = secretsKeyId(Buffer.from(KEY_A, "base64"));
      for (const path of seededPaths) {
        const raw = readFileSync(path, "utf8");
        const parsed = JSON.parse(raw) as unknown;
        assert.equal(isEncryptedSecretEnvelope(parsed), true, `${path} should be encrypted`);
        if (isEncryptedSecretEnvelope(parsed)) {
          assert.equal(parsed.alg, "aes-256-gcm");
          assert.equal(parsed.key_id, keyId);
        }
        assert.equal(raw.includes(MARKER), false);
        assert.equal(statSync(path).mode & 0o777, 0o600);
      }

      // Credential directories are tightened to 0700.
      assert.equal(statSync(stateRoot).mode & 0o777, 0o700);
      assert.equal(statSync(join(stateRoot, "team/1")).mode & 0o777, 0o700);
      assert.equal(statSync(join(stateRoot, "team/1/member/software-engineer")).mode & 0o777, 0o700);
      assert.equal(
        statSync(join(stateRoot, "team/1/member/software-engineer/apps")).mode & 0o777,
        0o700,
      );

      withEnvKey(KEY_A, () => {
        assert.deepEqual(readSecretJson(join(stateRoot, "team/1/secrets.json")), TEAM_SECRETS);
        for (const file of MEMBER_CREDENTIAL_FILES) {
          assert.deepEqual(readSecretJson(join(stateRoot, file.rel)), file.value);
        }
      });

      // The real HTTP API reads the encrypted team secrets.
      const teamRes = await fetch(`http://127.0.0.1:${server.port}/api/team/1/team-settings`, {
        headers: { cookie },
      });
      assert.equal(teamRes.status, 200);
      const teamBody = (await teamRes.json()) as { secrets?: Record<string, boolean> };
      assert.equal(teamBody.secrets?.CURSOR_API_KEY, true);
      assert.equal(teamBody.secrets?.GITHUB_TOKEN, true);
      assert.equal(teamBody.secrets?.HUBSPOT_ACCESS_TOKEN, true);
      assert.equal(teamBody.secrets?.ELEVENLABS_API_KEY, true);

      // The app host code reads the encrypted member credential files.
      const githubRes = await fetch(
        `http://127.0.0.1:${server.port}/api/team/1/members/software-engineer/apps/github`,
        { headers: { cookie } },
      );
      assert.equal(githubRes.status, 200);
      const githubBody = (await githubRes.json()) as { configured?: boolean; repo?: string };
      assert.equal(githubBody.configured, true);
      assert.equal(githubBody.repo, "acme/e2e-member");

      const ftpRes = await fetch(
        `http://127.0.0.1:${server.port}/api/team/1/members/software-engineer-copy/apps/ftp`,
        { headers: { cookie } },
      );
      assert.equal(ftpRes.status, 200);
      const ftpBody = (await ftpRes.json()) as {
        configured?: boolean;
        host?: string;
        passwordConfigured?: boolean;
      };
      assert.equal(ftpBody.configured, true);
      assert.equal(ftpBody.host, "ftp.example.test");
      assert.equal(ftpBody.passwordConfigured, true);

      const elevenRes = await fetch(
        `http://127.0.0.1:${server.port}/api/team/1/members/2568e4bb-4b36-4a1d-be8d-770cb868deba/apps/elevenlabs`,
        { headers: { cookie } },
      );
      assert.equal(elevenRes.status, 200);
      const elevenBody = (await elevenRes.json()) as {
        apiKeyConfigured?: boolean;
        agent_id?: string;
      };
      assert.equal(elevenBody.apiKeyConfigured, true);
      assert.equal(elevenBody.agent_id, "agent_e2e_123");
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });

  it("refuses to boot without TEAMS_SECRETS_KEY and leaves files untouched", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-nokey-e2e-"));
    const seededPaths = seedPlaintextStateRoot(stateRoot);
    const original = new Map(seededPaths.map((path) => [path, readFileSync(path, "utf8")]));
    const server = await startServer({ stateRoot, key: null });
    try {
      const result = await waitForExit(server);
      assert.notEqual(result.code, 0);
      assert.match(server.logs(), /No secrets encryption key configured/);
      for (const [path, raw] of original) {
        assert.equal(existsSync(path), true);
        assert.equal(readFileSync(path, "utf8"), raw);
      }
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });
});

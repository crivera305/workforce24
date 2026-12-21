import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { teamPaths, withTeam } from "../bot/lib/paths.js";
import { createTeam, deleteTeam, readTeamConfigFile } from "../bot/lib/team-settings.js";

const TEST_TEAM_ID = `test-secret-preview-${Date.now()}`;

function writeRuntimeFile(relPath: string, content: string): void {
  const full = join(teamPaths(TEST_TEAM_ID).runtimeRoot, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, "utf8");
}

before(() => {
  createTeam({ id: TEST_TEAM_ID, name: "Test Secret Preview Team" });
});

after(() => {
  try {
    deleteTeam(TEST_TEAM_ID);
  } catch {
    // already removed
  }
});

describe("team config file preview secret blocking", () => {
  before(() => {
    writeRuntimeFile("secrets.json", JSON.stringify({ CURSOR_API_KEY: "test-only" }));
    writeRuntimeFile(
      "member/engineer/github.json",
      JSON.stringify({ token: "test-only", repo: "owner/repo" }),
    );
    writeRuntimeFile("member/engineer/ftp.json", JSON.stringify({ password: "test-only" }));
    writeRuntimeFile("member/engineer/elevenlabs.json", JSON.stringify({ api_key: "test-only" }));
    writeRuntimeFile("member/engineer/apps/mock-crm.json", JSON.stringify({ api_key: "test-only" }));
    writeRuntimeFile("member/engineer/workspace/notes.md", "hello");
    writeRuntimeFile("member/engineer/logs.ndjson", '{"ok":true}\n');
  });

  it("blocks team secrets and member credential files", () => {
    withTeam(TEST_TEAM_ID, () => {
      const blocked = [
        "runtime/secrets.json",
        "runtime/member/engineer/github.json",
        "runtime/member/engineer/ftp.json",
        "runtime/member/engineer/elevenlabs.json",
        "runtime/member/engineer/apps/mock-crm.json",
      ];
      for (const relPath of blocked) {
        assert.throws(
          () => readTeamConfigFile(relPath),
          /Preview blocked for secret file/,
          relPath,
        );
      }
    });
  });

  it("still previews non-secret runtime files", () => {
    withTeam(TEST_TEAM_ID, () => {
      assert.equal(
        readTeamConfigFile("runtime/member/engineer/workspace/notes.md").content,
        "hello",
      );
      assert.match(
        readTeamConfigFile("runtime/member/engineer/logs.ndjson").content,
        /ok/,
      );
    });
  });
});

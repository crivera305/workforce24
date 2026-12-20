import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import {
  githubCloneUrl,
  readMemberGitHubPublicSettings,
  saveMemberGitHubSettings,
} from "../host/github-app.js";
import {
  inspectMemberWorkspaceGitRepos,
  sanitizeGitHubRemoteRepo,
} from "../host/github.js";
import { ensureMemberWorkspace, memberRuntimeRoot } from "../../../../bot/lib/paths.js";

const memberId = "github-app-test-member";

after(() => {
  const runtimeDir = memberRuntimeRoot(memberId);
  if (existsSync(runtimeDir)) rmSync(runtimeDir, { recursive: true, force: true });
});

describe("member GitHub credentials", () => {
  it("saves a token and repo per member without exposing the token", () => {
    const saved = saveMemberGitHubSettings(memberId, {
      token: "ghp_test_token_one",
      repo: "acme/one",
    });
    assert.equal(saved.configured, true);
    assert.equal(saved.tokenConfigured, true);
    assert.equal(saved.repo, "acme/one");
    assert.equal("token" in saved, false);

    const publicSettings = readMemberGitHubPublicSettings(memberId);
    assert.equal(publicSettings.repo, "acme/one");
    assert.equal(publicSettings.tokenConfigured, true);
  });

  it("keeps the stored token when a later save omits it", () => {
    saveMemberGitHubSettings(memberId, { token: "ghp_keep_me", repo: "acme/keep" });
    const saved = saveMemberGitHubSettings(memberId, { repo: "acme/two" });
    assert.equal(saved.repo, "acme/two");
    assert.equal(saved.tokenConfigured, true);
    assert.match(githubCloneUrl("acme/two", memberId), /x-access-token:/);
    assert.match(githubCloneUrl("acme/two", memberId), /acme\/two\.git/);
  });

  it("sanitizes GitHub remote URLs without leaking embedded tokens", () => {
    assert.equal(
      sanitizeGitHubRemoteRepo("https://x-access-token:ghp_secret123@github.com/acme/widget.git"),
      "acme/widget",
    );
    assert.equal(
      sanitizeGitHubRemoteRepo("git@github.com:acme/widget.git"),
      "acme/widget",
    );
    assert.equal(sanitizeGitHubRemoteRepo("https://example.com/foo/bar.git"), null);
  });

  it("inspects local member workspace git checkouts cleanly", async () => {
    const ws = ensureMemberWorkspace(memberId);
    const repoDir = join(ws, "sample-repo");
    mkdirSync(repoDir, { recursive: true });
    execFileSync("git", ["-C", repoDir, "init", "-b", "main"]);
    execFileSync("git", ["-C", repoDir, "config", "user.name", "Test"]);
    execFileSync("git", ["-C", repoDir, "config", "user.email", "test@example.com"]);
    execFileSync("git", [
      "-C",
      repoDir,
      "remote",
      "add",
      "origin",
      "https://x-access-token:ghp_super_secret@github.com/acme/sample-repo.git",
    ]);
    writeFileSync(join(repoDir, "README.md"), "hello\n");
    execFileSync("git", ["-C", repoDir, "add", "README.md"]);
    execFileSync("git", ["-C", repoDir, "commit", "-m", "Initial commit"]);
    writeFileSync(join(repoDir, "dirty.txt"), "uncommitted\n");

    const checkouts = await inspectMemberWorkspaceGitRepos(memberId);
    assert.equal(checkouts.length, 1);
    assert.equal(checkouts[0].name, "sample-repo");
    assert.equal(checkouts[0].branch, "main");
    assert.equal(checkouts[0].head_subject, "Initial commit");
    assert.equal(checkouts[0].dirty_count, 1);
    assert.equal(checkouts[0].remote_repo, "acme/sample-repo");
    assert.equal(JSON.stringify(checkouts).includes("ghp_super_secret"), false);
  });
});

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { cloneWorkspaceRepo } from "../host/github.js";
import { saveMemberGitHubSettings } from "../host/github-app.js";
import { ensureMemberWorkspace, memberRuntimeRoot, withTeam } from "../../../../bot/lib/paths.js";

const memberId = "clone-test-member";
const teamId = "1";

function git(cwd: string, args: string[]) {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();
}

/** Local bare + checkout so cloneWorkspaceRepo can exercise pull without GitHub.com. */
function setupLocalCheckout(workspace: string, repoName: string): string {
  const bare = join(workspace, `${repoName}-origin.git`);
  const main = join(workspace, repoName);
  mkdirSync(workspace, { recursive: true });
  if (existsSync(bare)) rmSync(bare, { recursive: true, force: true });
  if (existsSync(main)) rmSync(main, { recursive: true, force: true });

  execFileSync("git", ["init", "--bare", bare], { encoding: "utf8" });
  execFileSync("git", ["clone", bare, main], { encoding: "utf8" });
  git(main, ["checkout", "-b", "master"]);
  writeFileSync(join(main, "README.md"), "# clone-demo\n");
  git(main, ["add", "README.md"]);
  git(main, [
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-m",
    "init",
  ]);
  git(main, ["push", "-u", "origin", "master"]);
  git(main, ["checkout", "master"]);
  return main;
}

after(() => {
  withTeam(teamId, () => {
    const runtimeDir = memberRuntimeRoot(memberId);
    if (existsSync(runtimeDir)) rmSync(runtimeDir, { recursive: true, force: true });
  });
});

describe("cloneWorkspaceRepo", () => {
  it("fast-forward pulls when the workspace checkout already exists", async () => {
    await withTeam(teamId, async () => {
      saveMemberGitHubSettings(memberId, {
        token: "ghp_test_clone",
        repo: "acme/clone-demo",
      });
      const workspace = ensureMemberWorkspace(memberId);
      const main = setupLocalCheckout(workspace, "clone-demo");

      const result = await cloneWorkspaceRepo({
        repo: "acme/clone-demo",
        memberId,
        path: main,
      });

      assert.equal(result.action, "pulled");
      assert.equal(result.path, main);
      assert.equal(result.repo, "acme/clone-demo");
      assert.match(result.head, /.+/);
      assert.match(result.text, /Updated/);
    });
  });

  it("rejects a non-git destination that already exists", async () => {
    await withTeam(teamId, async () => {
      saveMemberGitHubSettings(memberId, {
        token: "ghp_test_clone",
        repo: "acme/clone-demo",
      });
      const workspace = ensureMemberWorkspace(memberId);
      const dest = join(workspace, "not-a-repo");
      if (existsSync(dest)) rmSync(dest, { recursive: true, force: true });
      mkdirSync(dest, { recursive: true });
      writeFileSync(join(dest, "note.txt"), "occupied\n");

      await assert.rejects(
        () => cloneWorkspaceRepo({ repo: "acme/clone-demo", memberId, path: dest }),
        /already exists and is not a git checkout/,
      );
    });
  });

  it("requires a member id", async () => {
    await withTeam(teamId, async () => {
      await assert.rejects(
        () => cloneWorkspaceRepo({ repo: "acme/clone-demo" }),
        /member is required/i,
      );
    });
  });
});

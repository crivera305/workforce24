import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { createWorkspaceWorktree, slugifyWorktreeSlug } from "../host/github.js";
import { saveMemberGitHubSettings } from "../host/github-app.js";
import { ensureMemberWorkspace, memberRuntimeRoot, withTeam } from "../../../../bot/lib/paths.js";

const memberId = "worktree-test-member";
const teamId = "1";

function git(cwd: string, args: string[]) {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();
}

function setupMainCheckout(workspace: string, repoName: string): string {
  const bare = join(workspace, `${repoName}.git`);
  const main = join(workspace, repoName);
  mkdirSync(workspace, { recursive: true });
  if (existsSync(bare)) rmSync(bare, { recursive: true, force: true });
  if (existsSync(main)) rmSync(main, { recursive: true, force: true });
  const siblingTrees = join(workspace, `${repoName}-worktrees`);
  if (existsSync(siblingTrees)) rmSync(siblingTrees, { recursive: true, force: true });

  execFileSync("git", ["init", "--bare", bare], { encoding: "utf8" });
  execFileSync("git", ["clone", bare, main], { encoding: "utf8" });
  git(main, ["checkout", "-b", "master"]);
  writeFileSync(join(main, "README.md"), "# demo\n");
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
  // Ensure HEAD is master (clone may have used main depending on git version).
  git(main, ["checkout", "master"]);
  return main;
}

after(() => {
  withTeam(teamId, () => {
    const runtimeDir = memberRuntimeRoot(memberId);
    if (existsSync(runtimeDir)) rmSync(runtimeDir, { recursive: true, force: true });
  });
});

describe("slugifyWorktreeSlug", () => {
  it("normalizes to lowercase kebab and defaults empty to work", () => {
    assert.equal(slugifyWorktreeSlug("Fix Login!!"), "fix-login");
    assert.equal(slugifyWorktreeSlug(""), "work");
  });
});

describe("createWorkspaceWorktree", () => {
  it("keeps main on master and isolates two ticket worktrees", async () => {
    await withTeam(teamId, async () => {
      saveMemberGitHubSettings(memberId, {
        token: "ghp_test_worktree",
        repo: "acme/demo-repo",
      });
      const workspace = ensureMemberWorkspace(memberId);
      const main = setupMainCheckout(workspace, "demo-repo");

      const a = await createWorkspaceWorktree({
        memberId,
        ticket: "111",
        slug: "fix-a",
        repo: "acme/demo-repo",
        base: "origin/master",
      });
      const b = await createWorkspaceWorktree({
        memberId,
        ticket: "222",
        slug: "feat-b",
        repo: "acme/demo-repo",
        base: "origin/master",
      });

      assert.equal(a.branch, "111/fix-a");
      assert.equal(b.branch, "222/feat-b");
      assert.notEqual(a.path, b.path);
      assert.equal(existsSync(a.path), true);
      assert.equal(existsSync(b.path), true);
      assert.equal(git(main, ["branch", "--show-current"]), "master");
      assert.equal(git(a.path, ["branch", "--show-current"]), "111/fix-a");
      assert.equal(git(b.path, ["branch", "--show-current"]), "222/feat-b");

      writeFileSync(join(a.path, "a.txt"), "a\n");
      writeFileSync(join(b.path, "b.txt"), "b\n");
      assert.equal(existsSync(join(a.path, "b.txt")), false);
      assert.equal(existsSync(join(b.path, "a.txt")), false);
      assert.equal(existsSync(join(main, "a.txt")), false);

      const reused = await createWorkspaceWorktree({
        memberId,
        ticket: "111",
        slug: "fix-a",
        repo: "acme/demo-repo",
      });
      assert.equal(reused.reused, true);
      assert.equal(reused.path, a.path);
      assert.equal(git(main, ["branch", "--show-current"]), "master");
    });
  });

  it("creates two worktrees concurrently without leaving master", async () => {
    await withTeam(teamId, async () => {
      saveMemberGitHubSettings(memberId, {
        token: "ghp_test_worktree",
        repo: "acme/demo-repo",
      });
      const workspace = ensureMemberWorkspace(memberId);
      const main = setupMainCheckout(workspace, "demo-repo");

      const [c, d] = await Promise.all([
        createWorkspaceWorktree({
          memberId,
          ticket: "333",
          slug: "parallel-c",
          repo: "acme/demo-repo",
        }),
        createWorkspaceWorktree({
          memberId,
          ticket: "444",
          slug: "parallel-d",
          repo: "acme/demo-repo",
        }),
      ]);

      assert.equal(c.branch, "333/parallel-c");
      assert.equal(d.branch, "444/parallel-d");
      assert.notEqual(c.path, d.path);
      assert.equal(git(main, ["branch", "--show-current"]), "master");
    });
  });
});

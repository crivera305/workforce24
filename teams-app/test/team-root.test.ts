import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PATHS_MODULE = pathToFileURL(join(PROJECT_ROOT, "bot/lib/paths.ts")).href;
const tempDirs: string[] = [];

function resolveTeamPaths(teamRootOverride?: string): {
  teamRoot: string;
  root: string;
  governancePolicyPath: string;
  retentionPolicyPath: string;
  piiRedactionPolicyPath: string;
} {
  const env = { ...process.env };
  delete env.TEAMS_TEAM_ROOT;
  if (teamRootOverride !== undefined) env.TEAMS_TEAM_ROOT = teamRootOverride;
  const script = [
    `import { teamRoot, teamPaths } from ${JSON.stringify(PATHS_MODULE)};`,
    "const paths = teamPaths('demo');",
    "console.log(JSON.stringify({",
    "  teamRoot,",
    "  root: paths.root,",
    "  governancePolicyPath: paths.governancePolicyPath,",
    "  retentionPolicyPath: paths.retentionPolicyPath,",
    "  piiRedactionPolicyPath: paths.piiRedactionPolicyPath,",
    "}));",
  ].join("\n");
  const output = execFileSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", script],
    { cwd: PROJECT_ROOT, env, encoding: "utf8" },
  );
  const line = output.trim().split("\n").filter(Boolean).pop() ?? "{}";
  return JSON.parse(line);
}

after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe("TEAMS_TEAM_ROOT configuration", () => {
  it("defaults to external host storage and derives policy paths under the team blueprint", () => {
    const resolvedPaths = resolveTeamPaths();
    const expectedRoot = join(homedir(), ".local", "state", "teams-app-config");
    assert.equal(resolvedPaths.teamRoot, expectedRoot);
    assert.equal(resolvedPaths.root, join(expectedRoot, "demo"));
    assert.equal(
      resolvedPaths.governancePolicyPath,
      join(expectedRoot, "demo", "policies", "governance.yaml"),
    );
    assert.equal(
      resolvedPaths.retentionPolicyPath,
      join(expectedRoot, "demo", "policies", "retention.yaml"),
    );
    assert.equal(
      resolvedPaths.piiRedactionPolicyPath,
      join(expectedRoot, "demo", "policies", "pii-redaction.yaml"),
    );
  });

  it("supports an absolute mounted storage path outside the checkout", () => {
    const mountedRoot = mkdtempSync(join(tmpdir(), "teams-root-mounted-"));
    tempDirs.push(mountedRoot);
    mkdirSync(join(mountedRoot, "demo"), { recursive: true });
    const resolvedPaths = resolveTeamPaths(mountedRoot);
    assert.equal(resolvedPaths.teamRoot, mountedRoot);
    assert.equal(
      resolvedPaths.governancePolicyPath,
      join(mountedRoot, "demo", "policies", "governance.yaml"),
    );
  });

  it("supports ~/ and project-relative overrides", () => {
    assert.equal(resolveTeamPaths("~/custom-teams").teamRoot, join(homedir(), "custom-teams"));
    assert.equal(
      resolveTeamPaths("custom-teams").teamRoot,
      resolve(PROJECT_ROOT, "custom-teams"),
    );
  });
});

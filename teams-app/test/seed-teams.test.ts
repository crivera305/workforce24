import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SEED_MODULE = pathToFileURL(join(PROJECT_ROOT, "bot/lib/seed-teams.ts")).href;
const tempDirs: string[] = [];

function runSeed(teamRoot: string): string[] {
  const script = [
    `import { ensureSeedTeams } from ${JSON.stringify(SEED_MODULE)};`,
    "console.log(JSON.stringify(ensureSeedTeams()));",
  ].join("\n");
  const output = execFileSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", script],
    {
      cwd: PROJECT_ROOT,
      env: { ...process.env, TEAMS_TEAM_ROOT: teamRoot },
      encoding: "utf8",
    },
  );
  return JSON.parse(output.trim().split("\n").filter(Boolean).pop() ?? "[]");
}

after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe("seed team provisioning", () => {
  it("copies shipped seeds into a fresh team root and is idempotent", () => {
    const teamRoot = mkdtempSync(join(tmpdir(), "teams-seed-fresh-"));
    tempDirs.push(teamRoot);

    const first = runSeed(teamRoot);
    assert.deepEqual(first.sort(), ["1", "skin-boutique"]);
    assert.ok(existsSync(join(teamRoot, "1", "team.yaml")));
    assert.ok(existsSync(join(teamRoot, "skin-boutique", "team.yaml")));

    const second = runSeed(teamRoot);
    assert.deepEqual(second, []);
  });

  it("never overwrites an existing customer team", () => {
    const teamRoot = mkdtempSync(join(tmpdir(), "teams-seed-existing-"));
    tempDirs.push(teamRoot);
    const existingTeam = join(teamRoot, "1");
    mkdirSync(existingTeam, { recursive: true });
    writeFileSync(join(existingTeam, "team.yaml"), "id: 1\nname: Custom\n");

    const seeded = runSeed(teamRoot);
    assert.deepEqual(seeded, ["skin-boutique"]);
    assert.equal(readFileSync(join(existingTeam, "team.yaml"), "utf8"), "id: 1\nname: Custom\n");
  });
});

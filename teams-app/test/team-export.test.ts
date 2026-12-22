import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { loadCatalogAppPlugins } from "../bot/lib/app-registry.js";
import { teamPaths, withTeam } from "../bot/lib/paths.js";
import { readTeam, readTeamConfigFile } from "../bot/lib/team-settings.js";
import {
  TEAM_EXPORT_FORMAT,
  TEAM_EXPORT_VERSION,
  exportTeamZip,
  importTeamZip,
  inspectTeamZip,
} from "../bot/lib/team-export.js";
import { createZip, readZip } from "../bot/lib/zip-archive.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

const SOURCE_TEAM = createMaterializedTempTeam("team-export-src");
const IMPORT_TEAM = createMaterializedTempTeam("team-export-dst");

function writeConfig(teamId: string, relPath: string, content: string): void {
  withTeam(teamId, () => {
    const full = join(teamPaths(teamId).root, relPath);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content, "utf8");
  });
}

function seedSourceTeam(): void {
  writeConfig(SOURCE_TEAM, "member/analyst/member.yaml", "id: analyst\nname: Analyst\n");
  writeConfig(SOURCE_TEAM, "member/analyst/instructions.md", "# Analyst\nBe concise.\n");
  writeConfig(SOURCE_TEAM, "member/analyst/permissions.yaml", "tools: []\nworkflows: []\n");
  writeConfig(
    SOURCE_TEAM,
    "workflows/daily-digest/workflow.yaml",
    "id: daily-digest\nname: 'Team: Daily Digest'\nsteps:\n  - name: Done\n    type: workflow.exit\n",
  );
  writeConfig(SOURCE_TEAM, "users.yaml", "users: []\n");
  // Runtime state that must never be exported.
  withTeam(SOURCE_TEAM, () => {
    const runtime = teamPaths(SOURCE_TEAM).runtimeRoot;
    mkdirSync(join(runtime, "member/analyst"), { recursive: true });
    writeFileSync(join(runtime, "chats.ndjson"), "{}\n");
    writeFileSync(join(runtime, "member/analyst/logs.ndjson"), "{}\n");
  });
}

function manifestZip(overrides: Record<string, string | Buffer> = {}): Buffer {
  const base: Record<string, string | Buffer> = {
    "manifest.json": JSON.stringify({
      format: TEAM_EXPORT_FORMAT,
      version: TEAM_EXPORT_VERSION,
      exported_at: "2026-01-01T00:00:00.000Z",
      team_id: SOURCE_TEAM,
      name: "Imported",
      description: "",
      files: ["team.yaml"],
    }),
    "team.yaml": `id: ${SOURCE_TEAM}\nname: Imported\ndescription: ''\nsettings: {}\n`,
  };
  return createZip({ ...base, ...overrides });
}

before(async () => {
  await loadCatalogAppPlugins();
});

after(() => {
  removeTempTeam(SOURCE_TEAM);
  removeTempTeam(IMPORT_TEAM);
});

describe("team zip export/import", () => {
  it("exports committed config with a manifest and no runtime state", () => {
    seedSourceTeam();
    const zip = exportTeamZip(SOURCE_TEAM);
    const entries = readZip(zip);
    const names = Object.keys(entries).sort();

    assert.equal(names.includes("manifest.json"), true);
    assert.equal(names.includes("team.yaml"), true);
    assert.equal(names.includes("users.yaml"), true);
    assert.equal(names.includes("member/analyst/member.yaml"), true);
    assert.equal(names.includes("member/analyst/instructions.md"), true);
    assert.equal(names.includes("workflows/daily-digest/workflow.yaml"), true);
    assert.equal(names.some((name) => name.startsWith("runtime")), false);
    assert.equal(names.includes("secrets.json"), false);

    const manifest = JSON.parse(entries["manifest.json"].toString("utf8"));
    assert.equal(manifest.format, TEAM_EXPORT_FORMAT);
    assert.equal(manifest.version, TEAM_EXPORT_VERSION);
    assert.equal(manifest.team_id, SOURCE_TEAM);
    assert.equal(manifest.files.includes("member/analyst/instructions.md"), true);
  });

  it("refuses to export when a config file contains a literal credential", () => {
    writeConfig(
      SOURCE_TEAM,
      "member/analyst/instructions.md",
      "# Analyst\nUse token ghp_abcdefghijklmnopqrstuvwxyz123456 here.\n",
    );
    try {
      assert.throws(() => exportTeamZip(SOURCE_TEAM), /refused|credential/i);
    } finally {
      writeConfig(SOURCE_TEAM, "member/analyst/instructions.md", "# Analyst\nBe concise.\n");
    }
  });

  it("inspects a zip without writing anything", () => {
    const zip = exportTeamZip(SOURCE_TEAM);
    const summary = inspectTeamZip(zip);
    assert.equal(summary.team_id, SOURCE_TEAM);
    assert.equal(summary.name, SOURCE_TEAM);
    assert.equal(summary.members.includes("analyst"), true);
    assert.deepEqual(summary.workflows, ["daily-digest"]);
    assert.equal(summary.exists, true);
    assert.equal(summary.files.includes("team.yaml"), true);
  });

  it("imports a zip under a new team id and rewrites team.yaml id", () => {
    const zip = exportTeamZip(SOURCE_TEAM);
    const targetId = `${IMPORT_TEAM}-new`;
    try {
      const result = importTeamZip(zip, { teamId: targetId });
      assert.equal(result.action, "created");
      assert.equal(result.team_id, targetId);
      assert.equal(result.members.includes("analyst"), true);
      assert.equal(result.workflows.includes("daily-digest"), true);

      const imported = withTeam(targetId, () => ({
        team: readTeam(),
        instructions: readTeamConfigFile("member/analyst/instructions.md").content,
        workflow: readTeamConfigFile("workflows/daily-digest/workflow.yaml").content,
      }));
      assert.equal(imported.team.id, targetId);
      assert.match(imported.instructions, /Be concise/);
      assert.match(imported.workflow, /daily-digest/);
      const paths = teamPaths(targetId);
      assert.equal(existsSync(join(paths.runtimeRoot, "secrets.json")), false);
      assert.equal(existsSync(join(paths.runtimeRoot, "chats.ndjson")), false);
    } finally {
      removeTempTeam(targetId);
    }
  });

  it("refuses to overwrite an existing team unless overwrite is enabled, and keeps runtime state", () => {
    const zip = exportTeamZip(SOURCE_TEAM);
    assert.throws(() => importTeamZip(zip), /already exists/i);

    writeConfig(SOURCE_TEAM, "member/local-only/member.yaml", "id: local-only\nname: Local\n");
    withTeam(SOURCE_TEAM, () => {
      const runtime = teamPaths(SOURCE_TEAM).runtimeRoot;
      mkdirSync(runtime, { recursive: true });
      writeFileSync(join(runtime, "keep-me.txt"), "runtime stays\n");
    });

    const replaced = importTeamZip(zip, { overwrite: true });
    assert.equal(replaced.action, "replaced");
    assert.equal(replaced.team_id, SOURCE_TEAM);
    assert.equal(
      existsSync(join(teamPaths(SOURCE_TEAM).root, "member/local-only/member.yaml")),
      false,
    );
    assert.equal(
      readFileSync(join(teamPaths(SOURCE_TEAM).runtimeRoot, "keep-me.txt"), "utf8"),
      "runtime stays\n",
    );
  });

  it("rejects archives missing a manifest or with blocked paths", () => {
    assert.throws(() => inspectTeamZip(createZip({ "team.yaml": "id: x\n" })), /manifest/i);
    assert.throws(
      () => inspectTeamZip(createZip({ "other/file.txt": "nope" })),
      /manifest|outside/i,
    );
    assert.throws(
      () => inspectTeamZip(manifestZip({ "secrets.json": "{}" })),
      /not allowed/i,
    );
    assert.throws(
      () => inspectTeamZip(manifestZip({ "runtime/secrets.json": "{}" })),
      /not allowed/i,
    );
    assert.throws(
      () => inspectTeamZip(manifestZip({ "notes/readme.md": "hi" })),
      /outside/i,
    );
    assert.throws(
      () =>
        inspectTeamZip(
          manifestZip({
            "member/analyst/instructions.md": "token ghp_abcdefghijklmnopqrstuvwxyz123456\n",
          }),
        ),
      /refused|credential/i,
    );
    assert.throws(
      () => inspectTeamZip(manifestZip({ "team.yaml": "- just\n- a list\n" })),
      /mapping/i,
    );
  });
});

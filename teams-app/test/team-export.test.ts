import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { loadCatalogAppPlugins } from "../bot/lib/app-registry.js";
import { teamPaths, withTeam } from "../bot/lib/paths.js";
import { readTeamSchedules } from "../bot/lib/schedules.js";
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
  writeConfig(
    SOURCE_TEAM,
    "policies/governance.yaml",
    [
      "version: 1",
      "policy:",
      "  require_approval_for_app_writes: true",
      "  approval_apps:",
      "    - hubspot",
      "",
    ].join("\n"),
  );
  writeConfig(
    SOURCE_TEAM,
    "schedules.yaml",
    [
      "schedules:",
      "  - id: sch_daily01",
      "    member_id: analyst",
      "    workflow_id: daily-digest",
      "    name: Daily digest",
      "    mode: recurring",
      "    run_at: null",
      "    interval_minutes: 1440",
      "    days_of_week: null",
      "    time_of_day: '09:00'",
      "    timezone_offset_minutes: 0",
      "    input: {}",
      "    enabled: true",
      "    created_at: '2026-01-01T00:00:00.000Z'",
      "",
    ].join("\n"),
  );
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
    assert.equal(names.includes("users.yaml"), false, "legacy users.yaml is never exported");
    assert.equal(names.includes("member/analyst/member.yaml"), true);
    assert.equal(names.includes("member/analyst/instructions.md"), true);
    assert.equal(names.includes("workflows/daily-digest/workflow.yaml"), true);
    assert.equal(names.includes("policies/governance.yaml"), true);
    assert.equal(names.includes("schedules.yaml"), true);
    assert.equal(names.some((name) => name.startsWith("runtime")), false);
    assert.equal(names.includes("secrets.json"), false);

    const manifest = JSON.parse(entries["manifest.json"].toString("utf8"));
    assert.equal(manifest.format, TEAM_EXPORT_FORMAT);
    assert.equal(manifest.version, TEAM_EXPORT_VERSION);
    assert.equal(manifest.schema_version, 1);
    assert.equal(manifest.team_id, SOURCE_TEAM);
    assert.equal(manifest.files.includes("member/analyst/instructions.md"), true);

    assert.equal(Array.isArray(manifest.lock), true);
    const memberLock = manifest.lock.find(
      (entry: { kind: string; id: string }) => entry.kind === "member" && entry.id === "analyst",
    );
    assert.equal(memberLock?.source, "team");
    assert.match(memberLock?.sha256 ?? "", /^[a-f0-9]{64}$/);
    const workflowLock = manifest.lock.find(
      (entry: { kind: string; id: string }) =>
        entry.kind === "workflow" && entry.id === "daily-digest",
    );
    assert.equal(workflowLock?.source, "team");
    assert.match(workflowLock?.sha256 ?? "", /^[a-f0-9]{64}$/);

    assert.equal(
      manifest.required_secrets.some(
        (entry: { key: string; kind: string; provider?: string }) =>
          entry.kind === "provider" &&
          entry.provider === "openai" &&
          entry.key === "OPENAI_API_KEY",
      ),
      true,
      "enabled providers contribute required secret keys",
    );
    assert.deepEqual(manifest.required_memberships, [{ role: "team_admin", min: 1 }]);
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
    assert.equal(summary.schema_version, 1);
    assert.equal(summary.preflight_ok, true);
    assert.deepEqual(summary.missing_dependencies, []);
    assert.equal(summary.lock.some((entry) => entry.kind === "member"), true);
    assert.deepEqual(summary.required_memberships, [{ role: "team_admin", min: 1 }]);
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
      const importedSchedules = withTeam(targetId, () => readTeamSchedules());
      assert.equal(importedSchedules.length, 1);
      assert.equal(importedSchedules[0]?.id, "sch_daily01");
      assert.equal(importedSchedules[0]?.name, "Daily digest");
      assert.ok(importedSchedules[0]?.next_run_at, "imported recurring schedule derives a next run");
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

  it("flags missing dependencies and workflow cross-reference errors during preflight", () => {
    const baseManifest = {
      format: TEAM_EXPORT_FORMAT,
      version: TEAM_EXPORT_VERSION,
      schema_version: 1,
      exported_at: "2026-01-01T00:00:00.000Z",
      team_id: SOURCE_TEAM,
      name: "Preflight",
      description: "",
      files: ["team.yaml"],
      required_secrets: [],
      required_memberships: [{ role: "team_admin", min: 1 }],
    };

    // Missing locked package: inspect reports it and import fails closed.
    const missingLock = manifestZip({
      "manifest.json": JSON.stringify({
        ...baseManifest,
        lock: [
          {
            kind: "app",
            id: "not-installed-app",
            version: null,
            sha256: null,
            source: "missing",
          },
        ],
      }),
    });
    const missingInspection = inspectTeamZip(missingLock);
    assert.equal(missingInspection.preflight_ok, false);
    assert.equal(
      missingInspection.missing_dependencies.some(
        (dep) => dep.kind === "app" && dep.id === "not-installed-app",
      ),
      true,
    );
    assert.throws(
      () => importTeamZip(missingLock, { teamId: `${IMPORT_TEAM}-missing` }),
      /preflight: missing dependencies/i,
    );
    assert.equal(existsSync(join(teamPaths(`${IMPORT_TEAM}-missing`).root, "team.yaml")), false);

    // Unregistered workflow step type.
    const unknownStepZip = manifestZip({
      "workflows/mystery/workflow.yaml": [
        "id: mystery",
        "name: Mystery",
        "steps:",
        "  - name: Unsupported",
        "    type: not.a_real_step",
        "",
      ].join("\n"),
    });
    const unknownInspection = inspectTeamZip(unknownStepZip);
    assert.equal(unknownInspection.preflight_ok, false);
    assert.equal(
      unknownInspection.missing_dependencies.some(
        (dep) => dep.kind === "workflow_step" && dep.id === "not.a_real_step",
      ),
      true,
    );

    // Workflow references an unknown member.
    const unknownMemberZip = manifestZip({
      "workflows/mystery/workflow.yaml": [
        "id: mystery",
        "name: Mystery",
        "members:",
        "  - ghost-member",
        "steps:",
        "  - name: Done",
        "    type: workflow.exit",
        "",
      ].join("\n"),
    });
    const friendInspection = inspectTeamZip(unknownMemberZip);
    assert.equal(friendInspection.preflight_ok, false);
    assert.equal(
      friendInspection.missing_dependencies.some(
        (dep) => dep.kind === "member" && dep.id === "ghost-member",
      ),
      true,
    );

    // Member permissions reference an unknown workflow.
    const unknownWorkflowZip = manifestZip({
      "member/analyst/permissions.yaml": [
        "tools: []",
        "workflows:",
        "  - ghost-workflow",
        "",
      ].join("\n"),
    });
    const permissionInspection = inspectTeamZip(unknownWorkflowZip);
    assert.equal(permissionInspection.preflight_ok, false);
    assert.equal(
      permissionInspection.missing_dependencies.some(
        (dep) => dep.kind === "workflow" && dep.id === "ghost-workflow",
      ),
      true,
    );

    // Newer team schema versions are rejected.
    assert.throws(
      () =>
        inspectTeamZip(
          manifestZip({
            "manifest.json": JSON.stringify({ ...baseManifest, schema_version: 99 }),
          }),
        ),
      /Unsupported team schema version/i,
    );
  });

  it("ignores legacy users.yaml during inspection and import", () => {
    const legacyZip = manifestZip({ "users.yaml": "users: []\n" });
    const inspection = inspectTeamZip(legacyZip);
    assert.equal(inspection.files.includes("users.yaml"), false);
    const targetId = `${IMPORT_TEAM}-legacy`;
    try {
      const result = importTeamZip(legacyZip, { teamId: targetId });
      assert.equal(result.action, "created");
      assert.equal(result.files.includes("users.yaml"), false);
      assert.equal(existsSync(join(teamPaths(targetId).root, "users.yaml")), false);
    } finally {
      removeTempTeam(targetId);
    }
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

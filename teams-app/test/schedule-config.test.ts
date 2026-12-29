import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import { readEncryptedJsonFile, writeEncryptedJsonFile } from "../bot/lib/data-crypto.js";
import { teamPaths, withTeam } from "../bot/lib/paths.js";
import {
  createSchedule,
  deleteSchedule,
  migrateLegacySchedulesForTeam,
  readTeamSchedules,
  updateSchedule,
} from "../bot/lib/schedules.js";
import { readYamlFile } from "../bot/lib/yaml.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

const TEAM_ID = createMaterializedTempTeam("schedule-config");

function resetScheduleFiles(): void {
  withTeam(TEAM_ID, () => {
    const paths = teamPaths();
    for (const path of [
      paths.schedulesPath,
      paths.schedulesStatePath,
      join(paths.runtimeRoot, "schedules.json"),
    ]) {
      if (existsSync(path)) rmSync(path, { force: true });
    }
  });
}

beforeEach(() => {
  resetScheduleFiles();
});

after(() => {
  removeTempTeam(TEAM_ID);
});

describe("schedule configuration and runtime state separation", () => {
  it("writes schedule configuration to team/<id>/schedules.yaml and runtime state to the state root", () => {
    withTeam(TEAM_ID, () => {
      const paths = teamPaths();
      const schedule = createSchedule({
        member_id: "eng-one",
        workflow_id: "wf-digest",
        name: "Morning brief",
        mode: "recurring",
        interval_minutes: 60,
        input: { greeting: "hello" },
      });

      assert.equal(existsSync(paths.schedulesPath), true);
      assert.equal(existsSync(paths.schedulesStatePath), true);

      const configText = readFileSync(paths.schedulesPath, "utf8");
      assert.match(configText, /schedules:/);
      assert.match(configText, /Morning brief/);
      assert.match(configText, /wf-digest/);
      assert.equal(configText.includes("next_run_at"), false);
      assert.equal(configText.includes("last_run_at"), false);

      const loadedConfig = readYamlFile<{ schedules: Array<Record<string, unknown>> }>(
        paths.schedulesPath,
      );
      assert.equal(loadedConfig.schedules.length, 1);
      assert.equal(loadedConfig.schedules[0]?.id, schedule.id);
      assert.deepEqual(loadedConfig.schedules[0]?.input, { greeting: "hello" });

      const stateRaw = readFileSync(paths.schedulesStatePath);
      assert.equal(stateRaw.subarray(0, 8).toString("ascii"), "TMDATA01");
      assert.equal(stateRaw.includes(Buffer.from("Morning brief")), false);

      const listed = readTeamSchedules();
      assert.equal(listed.length, 1);
      assert.equal(listed[0]?.name, "Morning brief");
      assert.equal(listed[0]?.next_run_at, schedule.next_run_at);
      assert.equal(listed[0]?.last_status, null);

      // Runtime execution updates do not rewrite committed config unless config changed.
      const beforeRuntimeUpdate = readFileSync(paths.schedulesPath, "utf8");
      const runAt = new Date().toISOString();
      updateSchedule(schedule.id, {
        last_status: "failed",
        last_run_at: runAt,
        last_execution_id: "EX-123",
      });
      assert.equal(readFileSync(paths.schedulesPath, "utf8"), beforeRuntimeUpdate);
      const stateAfterRun = readEncryptedJsonFile<{
        states: Record<string, Record<string, unknown>>;
      }>(paths.schedulesStatePath);
      assert.equal(stateAfterRun.states[schedule.id]?.last_status, "failed");
      assert.equal(stateAfterRun.states[schedule.id]?.last_run_at, runAt);
      assert.equal(stateAfterRun.states[schedule.id]?.last_execution_id, "EX-123");

      updateSchedule(schedule.id, { name: "Renamed brief" });
      assert.match(readFileSync(paths.schedulesPath, "utf8"), /Renamed brief/);

      assert.equal(deleteSchedule(schedule.id), true);
      const afterDelete = readYamlFile<{ schedules: unknown[] }>(paths.schedulesPath);
      assert.deepEqual(afterDelete.schedules, []);
      assert.equal(existsSync(paths.schedulesStatePath), false);
      assert.deepEqual(readTeamSchedules(), []);
    });
  });

  it("migrates a legacy encrypted runtime schedules.json into config plus encrypted state", () => {
    withTeam(TEAM_ID, () => {
      const paths = teamPaths();
      const legacyPath = join(paths.runtimeRoot, "schedules.json");
      const legacySchedule = {
        id: "sch_legacy1",
        member_id: "eng-one",
        workflow_id: "wf-legacy",
        name: "Legacy schedule",
        mode: "recurring",
        run_at: "2026-01-01T00:00:00.000Z",
        interval_minutes: 60,
        days_of_week: null,
        time_of_day: null,
        timezone_offset_minutes: null,
        input: { source: "legacy" },
        enabled: true,
        next_run_at: "2026-01-02T00:00:00.000Z",
        last_run_at: "2026-01-01T01:00:00.000Z",
        last_execution_id: "EX-LEGACY",
        last_status: "completed",
        created_at: "2025-12-31T00:00:00.000Z",
      };
      writeEncryptedJsonFile(legacyPath, [legacySchedule]);

      const migrated = migrateLegacySchedulesForTeam(TEAM_ID);
      assert.deepEqual(migrated, { legacyFound: true, migrated: true });
      assert.equal(existsSync(legacyPath), false);
      assert.equal(existsSync(paths.schedulesPath), true);
      assert.equal(existsSync(paths.schedulesStatePath), true);

      const configText = readFileSync(paths.schedulesPath, "utf8");
      assert.match(configText, /Legacy schedule/);
      assert.equal(configText.includes("next_run_at"), false);

      const stateRaw = readFileSync(paths.schedulesStatePath);
      assert.equal(stateRaw.subarray(0, 8).toString("ascii"), "TMDATA01");
      const state = readEncryptedJsonFile<{
        states: Record<string, Record<string, unknown>>;
      }>(paths.schedulesStatePath);
      assert.equal(state.states.sch_legacy1?.next_run_at, "2026-01-02T00:00:00.000Z");
      assert.equal(state.states.sch_legacy1?.last_status, "completed");

      const loaded = readTeamSchedules();
      assert.equal(loaded.length, 1);
      assert.equal(loaded[0]?.id, "sch_legacy1");
      assert.equal(loaded[0]?.name, "Legacy schedule");
      assert.equal(loaded[0]?.next_run_at, "2026-01-02T00:00:00.000Z");
      assert.equal(loaded[0]?.last_execution_id, "EX-LEGACY");
      assert.deepEqual(loaded[0]?.input, { source: "legacy" });
    });
  });

  it("migrates legacy plaintext runtime schedules.json on first read", () => {
    withTeam(TEAM_ID, () => {
      const paths = teamPaths();
      const legacyPath = join(paths.runtimeRoot, "schedules.json");
      const legacySchedule = {
        id: "sch_plain1",
        member_id: "eng-one",
        workflow_id: "wf-plain",
        name: "Plain legacy schedule",
        mode: "once",
        run_at: "2026-03-01T12:00:00.000Z",
        next_run_at: "2026-03-01T12:00:00.000Z",
        enabled: true,
        created_at: "2026-01-01T00:00:00.000Z",
      };
      writeFileSync(legacyPath, `${JSON.stringify([legacySchedule])}\n`, "utf8");

      const loaded = readTeamSchedules();
      assert.equal(loaded.length, 1);
      assert.equal(loaded[0]?.id, "sch_plain1");
      assert.equal(loaded[0]?.name, "Plain legacy schedule");
      assert.equal(loaded[0]?.next_run_at, "2026-03-01T12:00:00.000Z");
      assert.equal(existsSync(legacyPath), false);

      const configText = readFileSync(paths.schedulesPath, "utf8");
      assert.match(configText, /Plain legacy schedule/);
      const stateRaw = readFileSync(paths.schedulesStatePath);
      assert.equal(stateRaw.subarray(0, 8).toString("ascii"), "TMDATA01");
    });
  });
});

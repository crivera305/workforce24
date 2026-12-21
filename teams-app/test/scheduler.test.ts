import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import { teamPaths, withTeam } from "../bot/lib/paths.js";
import type { KvStore } from "../bot/lib/runtime.js";
import { createSchedule, readTeamSchedules } from "../bot/lib/schedules.js";
import { executeSchedule } from "../ui/scheduler.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

const TEAM_ID = createMaterializedTempTeam("scheduler");

function memoryKv(): KvStore {
  const store = new Map<string, unknown>();
  return {
    async get(key: string) {
      return store.get(key) ?? null;
    },
    async put(key: string, value: unknown) {
      store.set(key, value);
    },
  };
}

function resetSchedules(): void {
  withTeam(TEAM_ID, () => {
    const dir = teamPaths().runtimeRoot;
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "schedules.json"), "[]\n", "utf8");
  });
}

beforeEach(() => {
  resetSchedules();
});

after(() => {
  removeTempTeam(TEAM_ID);
});

describe("scheduler failure handling", () => {
  it("marks a failed recurring schedule and advances its next run", async () => {
    await withTeam(TEAM_ID, async () => {
      const sch = createSchedule({
        member_id: "ghost-member",
        workflow_id: "missing-workflow",
        name: "Recurring missing workflow",
        mode: "recurring",
        interval_minutes: 120,
      });
      const before = Date.now();
      await assert.rejects(() => executeSchedule(memoryKv(), sch), /Unknown workflow "missing-workflow"/);

      const updated = readTeamSchedules().find((item) => item.id === sch.id);
      assert.ok(updated, "schedule should still exist");
      assert.equal(updated.last_status, "failed");
      assert.ok(updated.last_run_at, "last_run_at should be recorded");
      assert.ok(Date.parse(updated.last_run_at!) >= before);
      assert.equal(updated.enabled, true);
      assert.ok(updated.next_run_at, "recurring schedule should get a future next_run_at");
      assert.ok(Date.parse(updated.next_run_at!) >= before + 119 * 60_000);
    });
  });

  it("disables a failed one-time schedule with no next run", async () => {
    await withTeam(TEAM_ID, async () => {
      const sch = createSchedule({
        member_id: "ghost-member",
        workflow_id: "missing-workflow",
        name: "Once missing workflow",
        mode: "once",
        run_at: new Date(Date.now() - 60_000).toISOString(),
      });
      await assert.rejects(() => executeSchedule(memoryKv(), sch), /Unknown workflow "missing-workflow"/);

      const updated = readTeamSchedules().find((item) => item.id === sch.id);
      assert.ok(updated, "schedule should still exist");
      assert.equal(updated.last_status, "failed");
      assert.equal(updated.enabled, false);
      assert.equal(updated.next_run_at, null);
    });
  });
});

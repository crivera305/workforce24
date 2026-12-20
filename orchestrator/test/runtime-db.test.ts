import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { createFileKv } from "../bot/lib/file-kv.js";
import { createChat, listChatSummaries } from "../bot/lib/member-chat.js";
import { createMember, createWorkflow } from "../bot/lib/org.js";
import { teamPaths, withTeam } from "../bot/lib/paths.js";
import {
  countExecutionsByMemberWorkflow,
  countExecutionsByWorkflow,
  finishExecution,
  listExecutions,
  recordEvent,
  startExecution,
} from "../bot/lib/runtime.js";
import {
  closeTeamRuntimeDb,
  queryExecutionsFromDb,
  queryRecentEventsForExecutions,
} from "../bot/lib/runtime-db.js";
import { createOrganization, deleteOrganization } from "../bot/lib/team-settings.js";
import { writeYamlFile } from "../bot/lib/yaml.js";

const TEST_TEAM_ID = `test-runtime-db-${Date.now()}`;

describe("SQLite runtime store (runtime-db)", () => {
  after(() => {
    try {
      closeTeamRuntimeDb(TEST_TEAM_ID);
      deleteOrganization(TEST_TEAM_ID);
    } catch {
      // Already cleaned up.
    }
  });

  it("migrates legacy kv.json, backfills existing executions from disk, and indexes live writes", async () => {
    createOrganization({ id: TEST_TEAM_ID, name: "Runtime DB Test Team" });
    const paths = teamPaths(TEST_TEAM_ID);

    // Seed a legacy kv.json and one pre-existing execution on disk BEFORE opening runtime.db.
    mkdirSync(join(paths.executionsRoot, "EX-00001", "events"), { recursive: true });
    writeFileSync(
      paths.kvPath,
      JSON.stringify({ "counters:execution": { next: 2 }, "legacy:key": { hello: "world" } }),
      "utf8",
    );
    writeYamlFile(join(paths.executionsRoot, "EX-00001", "execution.yaml"), {
      id: "EX-00001",
      workflow_id: "wf-legacy",
      status: "completed",
      created_at: "2026-01-01T00:00:00.000Z",
      config_ref: "team/test/workflows/wf-legacy/workflow.yaml",
    });
    writeYamlFile(join(paths.executionsRoot, "EX-00001", "state.yaml"), {
      status: "completed",
      current_task: null,
      updated_at: "2026-01-01T00:00:05.000Z",
    });
    writeYamlFile(
      join(paths.executionsRoot, "EX-00001", "events", "000001-execution-started.yaml"),
      {
        id: "000001",
        type: "execution-started",
        execution_id: "EX-00001",
        at: "2026-01-01T00:00:00.000Z",
        payload: { workflow_id: "wf-legacy", member_id: "eng-one" },
      },
    );
    writeYamlFile(
      join(paths.executionsRoot, "EX-00001", "events", "000002-step-succeeded.yaml"),
      {
        id: "000002",
        type: "step-succeeded",
        execution_id: "EX-00001",
        at: "2026-01-01T00:00:05.000Z",
        payload: {
          step_id: "s1",
          step_type: "slack.post_message",
          analytics: {
            provider: "cursor",
            model: "auto",
            cost_usd: 0.0125,
            cost_source: "estimated",
            usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150 },
          },
        },
      },
    );

    await withTeam(TEST_TEAM_ID, async () => {
      const kv = createFileKv();

      // 1. Legacy kv.json migrated automatically.
      assert.deepEqual(await kv.get("legacy:key"), { hello: "world" });
      await kv.put("new:key", { ok: true });
      assert.deepEqual(await kv.get("new:key"), { ok: true });

      // 2. Legacy execution backfilled automatically with precomputed metrics.
      const backfilled = queryExecutionsFromDb();
      assert.equal(backfilled.total, 1);
      assert.equal(backfilled.executions[0].id, "EX-00001");
      assert.equal(backfilled.executions[0].member_id, "eng-one");
      assert.equal(backfilled.executions[0].duration_ms, 5000);
      assert.deepEqual(backfilled.executions[0].steps, {
        total: 1,
        succeeded: 1,
        failed: 0,
        skipped: 0,
      });
      assert.deepEqual(backfilled.executions[0].apps, ["SLACK"]);
      assert.equal(backfilled.executions[0].tokens.total, 150);
      assert.equal(backfilled.executions[0].cost_usd, 0.0125);

      // 3. Create a member & workflow and run a live execution through runtime.ts.
      createMember({ id: "eng-one", name: "Eng One", description: "Test engineer" });
      const wf = createWorkflow({
        name: "Live Test Workflow",
        description: "Test",
        members: ["eng-one"],
        steps: [],
      });

      const started = await startExecution(kv, wf.id, { memberId: "eng-one" });
      assert.equal(started.execution.id, "EX-00002");

      await recordEvent(kv, {
        execution_id: started.execution.id,
        event_id: "000002",
        type: "step-succeeded",
        payload: {
          step_id: "step-a",
          step_type: "github.list_prs",
          member_id: "eng-one",
        },
      });
      await finishExecution(kv, started.execution.id, "completed");

      const all = await listExecutions(kv);
      assert.equal(all.length, 2);

      // 4. Pagination and filtering work via SQLite.
      const page1 = queryExecutionsFromDb({ memberId: "eng-one", limit: 1, offset: 0 });
      assert.equal(page1.total, 2);
      assert.equal(page1.executions.length, 1);
      assert.equal(page1.executions[0].id, "EX-00002");
      assert.deepEqual(page1.executions[0].apps, ["GITHUB"]);

      const page2 = queryExecutionsFromDb({ memberId: "eng-one", limit: 1, offset: 1 });
      assert.equal(page2.total, 2);
      assert.equal(page2.executions[0].id, "EX-00001");

      // 5. Counts & recent events come directly from SQLite.
      const byWf = countExecutionsByWorkflow();
      assert.equal(byWf["wf-legacy"], 1);
      assert.equal(byWf[wf.id], 1);

      const byMemberWf = countExecutionsByMemberWorkflow();
      assert.equal(byMemberWf[`eng-one::${wf.id}`], 1);

      const events = queryRecentEventsForExecutions(["EX-00001", "EX-00002"], 10);
      assert.equal(events.length, 4);

      // 6. Chat summaries index stays in sync with chat creation & deletion.
      const chat1 = createChat("eng-one");
      const chat2 = createChat("eng-one", {
        execution_id: "EX-00002",
        workflow_id: wf.id,
        source: "workflow",
      });
      const summaries = listChatSummaries("eng-one");
      assert.equal(summaries.length, 2);
      assert.ok(summaries.some((c) => c.id === chat1.id && c.source === "chat"));
      assert.ok(
        summaries.some(
          (c) => c.id === chat2.id && c.source === "workflow" && c.execution_id === "EX-00002",
        ),
      );

      // Deleting a chat file on disk is detected via directory mtime check.
      rmSync(join(paths.runtimeRoot, "member", "eng-one", "chats", `${chat1.id}.json`));
      const afterDelete = listChatSummaries("eng-one");
      assert.equal(afterDelete.length, 1);
      assert.equal(afterDelete[0].id, chat2.id);
    });
  });
});

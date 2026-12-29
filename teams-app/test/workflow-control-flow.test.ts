import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { isKnownWorkflowStepType } from "../bot/lib/app-metadata.js";
import { withTeam } from "../bot/lib/paths.js";
import { createWorkflow } from "../bot/lib/team.js";
import { createTeam, deleteTeam } from "../bot/lib/team-settings.js";
import {
  buildStepEventPayload,
  runWorkflowSteps,
  testWorkflowStep,
  workflowStepTypes,
} from "../bot/lib/workflow-steps.js";

type MockServer = {
  url: string;
  reset: () => void;
  flakyHits: () => number;
  alwaysFailHits: () => number;
  close: () => Promise<void>;
};

async function startMockServer(): Promise<MockServer> {
  let flaky = 0;
  let failing = 0;
  const sendJson = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/flaky") {
      flaky += 1;
      if (flaky <= 2) {
        sendJson(res, 500, { error: "temporary" });
        return;
      }
      sendJson(res, 200, { value: "third", hits: flaky });
      return;
    }
    if (url.pathname === "/always-fail") {
      failing += 1;
      sendJson(res, 500, { error: "boom" });
      return;
    }
    if (url.pathname === "/unhealthy") {
      sendJson(res, 400, { error: "bad request" });
      return;
    }
    sendJson(res, 200, { ok: true });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    reset: () => {
      flaky = 0;
      failing = 0;
    },
    flakyHits: () => flaky,
    alwaysFailHits: () => failing,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

const TEAM_ID = `test-workflow-control-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

type RunResult = Awaited<ReturnType<typeof runWorkflowSteps>>;
type LooseRecord = Record<string, unknown>;

function resultByStep(run: RunResult, stepId: string) {
  const result = run.results.find((item) => item.step_id === stepId);
  assert.ok(result, `missing result for ${stepId}`);
  return result;
}

function outputRecord(output: unknown): LooseRecord {
  assert.ok(output && typeof output === "object", "expected object output");
  return output as LooseRecord;
}

describe("bounded workflow control flow", { concurrency: 1 }, () => {
  let server: MockServer;

  before(async () => {
    createTeam({ id: TEAM_ID, name: "Workflow Control Flow Test Team" });
    server = await startMockServer();
  });

  after(async () => {
    await server.close();
    try {
      deleteTeam(TEAM_ID);
    } catch {
      // Already cleaned up.
    }
  });

  it("registers foreach/end markers and exposes per-step error policy fields", () => {
    for (const type of ["workflow.foreach", "workflow.end_foreach"]) {
      assert.equal(isKnownWorkflowStepType(type), true, `${type} should be a core step type`);
    }
    const foreach = workflowStepTypes().find((t) => t.type === "workflow.foreach");
    assert.ok(foreach, "missing workflow.foreach step type");
    assert.equal(foreach.label, "Workflow: For each");
    for (const key of [
      "items",
      "max_iterations",
      "item_var",
      "on_error",
      "retry_attempts",
      "retry_delay_ms",
      "when",
    ]) {
      assert.ok(foreach.fields.some((field) => field.key === key), `missing foreach field ${key}`);
    }
    const foreachOutputs = (foreach.outputs ?? []).map((output) => output.key);
    for (const key of ["count", "total", "results", "text"]) {
      assert.ok(foreachOutputs.includes(key), `missing foreach output ${key}`);
    }

    const endEach = workflowStepTypes().find((t) => t.type === "workflow.end_foreach");
    assert.ok(endEach, "missing workflow.end_foreach step type");
    assert.equal(endEach.label, "Workflow: End each");

    const httpDef = workflowStepTypes().find((t) => t.type === "http.request");
    assert.ok(httpDef, "missing http.request step type");
    for (const key of ["on_error", "retry_attempts", "retry_delay_ms", "when"]) {
      assert.ok(httpDef.fields.some((field) => field.key === key), `missing http field ${key}`);
    }
    assert.ok(
      workflowStepTypes()
        .filter((def) => def.type !== "workflow.end_foreach")
        .every((def) =>
          ["on_error", "retry_attempts", "retry_delay_ms", "when"].every((key) =>
            def.fields.some((field) => field.key === key),
          ),
        ),
      "every executable step type should expose error policy and when controls",
    );
  });

  it("iterates a JSON array with item/loop variables and exposes bounded results", async () => {
    await withTeam(TEAM_ID, async () => {
      const workflow = createWorkflow({
        name: "Team: Loop Basic",
        steps: [
          {
            name: "Load tickets",
            type: "set_value",
            config: {
              value:
                '[{"id":"T-1","owner":"Ada"},{"id":"T-2","owner":"Grace"}]',
            },
          },
          {
            name: "Each ticket",
            type: "workflow.foreach",
            config: {
              items: "{{steps.1.output.value}}",
              max_iterations: "5",
              item_var: "ticket",
            },
          },
          {
            name: "Format ticket",
            type: "set_value",
            config: {
              value:
                "{{ticket.id}}|{{loop.index}}|{{loop.index0}}|{{loop.first}}|{{loop.last}}|{{loop.length}}|{{item.id}}|{{ticket.owner}}",
            },
          },
          { name: "End each", type: "workflow.end_foreach", config: {} },
          {
            name: "Summarize",
            type: "set_value",
            config: {
              value:
                "count={{steps.2.output.count}}|total={{steps.2.output.total}}|prev={{previous.text}}|last={{steps.3.output.value}}",
            },
          },
        ],
      });

      const run = await runWorkflowSteps({ workflowId: workflow.id, input: {} });
      assert.equal(run.ok, true);
      assert.deepEqual(
        run.results.map((result) => [result.step_id, result.step_index]),
        [
          ["step-1", 0],
          ["step-2", 1],
          ["step-5", 4],
        ],
      );

      const each = resultByStep(run, "step-2");
      assert.equal(each.ok, true);
      const out = outputRecord(each.output);
      assert.equal(out.count, 2);
      assert.equal(out.total, 2);
      assert.equal(out.text, "Processed 2 item(s).");
      const iterations = out.results as Array<{
        index: number;
        index0: number;
        item: { id: string; owner: string };
        steps: Array<{ step_id: string; name: string; ok: boolean; output: { value?: string } }>;
      }>;
      assert.equal(iterations.length, 2);
      assert.equal(iterations[0].index, 1);
      assert.equal(iterations[0].index0, 0);
      assert.deepEqual(iterations[0].item, { id: "T-1", owner: "Ada" });
      assert.equal(iterations[0].steps.length, 1);
      assert.equal(iterations[0].steps[0].ok, true);
      assert.equal(
        iterations[0].steps[0].output.value,
        "T-1|1|0|true|false|2|T-1|Ada",
      );
      assert.equal(iterations[1].index, 2);
      assert.equal(iterations[1].index0, 1);
      assert.equal(
        iterations[1].steps[0].output.value,
        "T-2|2|1|false|true|2|T-2|Grace",
      );

      const summary = resultByStep(run, "step-5");
      assert.equal(
        outputRecord(summary.output).value,
        "count=2|total=2|prev=Processed 2 item(s).|last=T-2|2|1|false|true|2|T-2|Grace",
      );
      assert.equal(outputRecord(run.output).value, outputRecord(summary.output).value);
    });
  });

  it("enforces max_iterations bounds and supports empty arrays and when-skips", async () => {
    await withTeam(TEAM_ID, async () => {
      const tooMany = createWorkflow({
        name: "Team: Loop Too Many",
        steps: [
          {
            name: "Each",
            type: "workflow.foreach",
            config: { items: '["a","b"]', max_iterations: "1" },
          },
          { name: "Body", type: "set_value", config: { value: "{{item}}" } },
          { name: "End", type: "workflow.end_foreach", config: {} },
        ],
      });
      const tooManyRun = await runWorkflowSteps({ workflowId: tooMany.id, input: {} });
      assert.equal(tooManyRun.ok, false);
      assert.equal(tooManyRun.results.length, 1);
      assert.match(tooManyRun.results[0].error ?? "", /exceeds max_iterations=1/);

      const overCap = createWorkflow({
        name: "Team: Loop Over Cap",
        steps: [
          {
            name: "Each",
            type: "workflow.foreach",
            config: { items: "[]", max_iterations: "101" },
          },
          { name: "Body", type: "set_value", config: { value: "{{item}}" } },
          { name: "End", type: "workflow.end_foreach", config: {} },
        ],
      });
      const overCapRun = await runWorkflowSteps({ workflowId: overCap.id, input: {} });
      assert.equal(overCapRun.ok, false);
      assert.match(overCapRun.results[0].error ?? "", /between 1 and 100/);

      const notArray = createWorkflow({
        name: "Team: Loop Not Array",
        steps: [
          {
            name: "Each",
            type: "workflow.foreach",
            config: { items: '{"id":"T-1"}', max_iterations: "5" },
          },
          { name: "Body", type: "set_value", config: { value: "{{item}}" } },
          { name: "End", type: "workflow.end_foreach", config: {} },
        ],
      });
      const notArrayRun = await runWorkflowSteps({ workflowId: notArray.id, input: {} });
      assert.equal(notArrayRun.ok, false);
      assert.match(notArrayRun.results[0].error ?? "", /JSON array/i);

      const empty = createWorkflow({
        name: "Team: Loop Empty",
        steps: [
          {
            name: "Each",
            type: "workflow.foreach",
            config: { items: "[]", max_iterations: "5" },
          },
          {
            name: "Body",
            type: "set_value",
            config: { value: "should not run" },
          },
          { name: "End", type: "workflow.end_foreach", config: {} },
          {
            name: "After",
            type: "set_value",
            config: { value: "count={{steps.1.output.count}}|text={{previous.text}}" },
          },
        ],
      });
      const emptyRun = await runWorkflowSteps({ workflowId: empty.id, input: {} });
      assert.equal(emptyRun.ok, true);
      assert.equal(outputRecord(resultByStep(emptyRun, "step-1").output).count, 0);
      assert.equal(
        outputRecord(resultByStep(emptyRun, "step-4").output).value,
        "count=0|text=Processed 0 item(s).",
      );

      const gated = createWorkflow({
        name: "Team: Loop When",
        steps: [
          { name: "Before", type: "set_value", config: { value: "before" } },
          {
            name: "Each",
            type: "workflow.foreach",
            config: { items: '["a"]', max_iterations: "5", when: "false" },
          },
          {
            name: "Body",
            type: "set_value",
            config: { value: "SHOULD_NOT_RUN" },
          },
          { name: "End", type: "workflow.end_foreach", config: {} },
          {
            name: "After",
            type: "set_value",
            config: { value: "after={{previous.text}}" },
          },
        ],
      });
      const gatedRun = await runWorkflowSteps({ workflowId: gated.id, input: {} });
      assert.equal(gatedRun.ok, true);
      assert.deepEqual(
        gatedRun.results.map((result) => result.step_id),
        ["step-1", "step-2", "step-5"],
      );
      const gatedEach = resultByStep(gatedRun, "step-2");
      assert.equal(outputRecord(gatedEach.output).skipped, true);
      assert.equal(outputRecord(resultByStep(gatedRun, "step-5").output).value, "after=before");
    });
  });

  it("rejects unbalanced, nested, and approval-bearing foreach blocks on save", () => {
    const invalidCases: Array<{ steps: unknown[]; pattern: RegExp }> = [
      {
        steps: [
          { name: "Each", type: "workflow.foreach", config: { items: "[]" } },
          { name: "Body", type: "set_value", config: { value: "x" } },
        ],
        pattern: /matching workflow\.end_foreach/i,
      },
      {
        steps: [{ name: "End", type: "workflow.end_foreach", config: {} }],
        pattern: /no matching earlier workflow\.foreach/i,
      },
      {
        steps: [
          { name: "Outer", type: "workflow.foreach", config: { items: "[]" } },
          { name: "Inner", type: "workflow.foreach", config: { items: "[]" } },
          { name: "Inner end", type: "workflow.end_foreach", config: {} },
          { name: "Outer end", type: "workflow.end_foreach", config: {} },
        ],
        pattern: /nested workflow\.foreach/i,
      },
      {
        steps: [
          { name: "Each", type: "workflow.foreach", config: { items: "[]" } },
          { name: "Ask", type: "approval.request", config: { title: "Approve" } },
          { name: "End", type: "workflow.end_foreach", config: {} },
        ],
        pattern: /approval\.request.*not supported inside workflow\.foreach/i,
      },
    ];
    for (const [index, testCase] of invalidCases.entries()) {
      assert.throws(
        () => createWorkflow({ name: "Team: Invalid Loop", steps: testCase.steps }),
        testCase.pattern,
        `invalid case ${index} should be rejected`,
      );
    }
  });

  it("continues after a failing step when on_error is continue", async () => {
    server.reset();
    await withTeam(TEAM_ID, async () => {
      const workflow = createWorkflow({
        name: "Team: On Error Continue",
        steps: [
          {
            name: "Fail but continue",
            type: "http.request",
            config: {
              method: "GET",
              url: `${server.url}/always-fail`,
              on_error: "continue",
            },
          },
          {
            name: "After continue",
            type: "set_value",
            config: { value: "handled={{previous.handled_error}}|error={{previous.error}}" },
          },
        ],
      });
      const run = await runWorkflowSteps({ workflowId: workflow.id, input: {} });
      assert.equal(run.ok, true);
      assert.equal(server.alwaysFailHits(), 1, "continue does not retry");

      const failed = resultByStep(run, "step-1");
      assert.equal(failed.ok, true);
      assert.equal(failed.handled_error, true);
      assert.equal(failed.error, undefined);
      assert.equal(failed.logs.some((entry) => entry.level === "error"), true);
      const out = outputRecord(failed.output);
      assert.equal(out.handled_error, true);
      assert.match(String(out.error), /HTTP 500/);
      assert.match(String(out.text), /workflow continued/i);

      const payload = buildStepEventPayload(failed, failed.step_index);
      assert.equal(payload.handled_error, true);
      assert.match(String(payload.error), /HTTP 500/);
      assert.match(
        String(outputRecord(resultByStep(run, "step-2").output).value),
        /^handled=true\|error=HTTP 500/,
      );
    });
  });

  it("retries a failing step up to retry_attempts and fails when retries are exhausted", async () => {
    server.reset();
    await withTeam(TEAM_ID, async () => {
      const flaky = createWorkflow({
        name: "Team: On Error Retry",
        steps: [
          {
            name: "Flaky call",
            type: "http.request",
            config: {
              method: "GET",
              url: `${server.url}/flaky`,
              response_path: "value",
              on_error: "retry",
              retry_attempts: "2",
              retry_delay_ms: "1",
            },
          },
          {
            name: "After retry",
            type: "set_value",
            config: { value: "status={{steps.1.output.status}}|value={{steps.1.output.value}}" },
          },
        ],
      });
      const flakyRun = await runWorkflowSteps({ workflowId: flaky.id, input: {} });
      assert.equal(flakyRun.ok, true);
      assert.equal(server.flakyHits(), 3);
      const call = resultByStep(flakyRun, "step-1");
      assert.equal(call.ok, true);
      assert.equal(outputRecord(call.output).status, 200);
      assert.equal(outputRecord(call.output).value, "third");
      assert.equal(
        call.logs.some((entry) => /Attempt 1\/3 failed/.test(entry.message)),
        true,
      );
      assert.equal(
        call.logs.some((entry) => /retrying in 1ms/.test(entry.message)),
        true,
      );
      assert.equal(
        outputRecord(resultByStep(flakyRun, "step-2").output).value,
        "status=200|value=third",
      );

      server.reset();
      const exhausted = createWorkflow({
        name: "Team: On Error Retry Exhausted",
        steps: [
          {
            name: "Always fail",
            type: "http.request",
            config: {
              method: "GET",
              url: `${server.url}/always-fail`,
              on_error: "retry",
              retry_attempts: "2",
              retry_delay_ms: "0",
            },
          },
          { name: "Never runs", type: "set_value", config: { value: "after" } },
        ],
      });
      const exhaustedRun = await runWorkflowSteps({ workflowId: exhausted.id, input: {} });
      assert.equal(exhaustedRun.ok, false);
      assert.equal(exhaustedRun.results.length, 1);
      assert.equal(server.alwaysFailHits(), 3);
      assert.equal(exhaustedRun.results[0].ok, false);
      assert.match(exhaustedRun.results[0].error ?? "", /HTTP 500/);

      server.reset();
      const invalidRetries = createWorkflow({
        name: "Team: On Error Invalid Retry",
        steps: [
          {
            name: "Invalid retries",
            type: "http.request",
            config: {
              method: "GET",
              url: `${server.url}/unhealthy`,
              on_error: "retry",
              retry_attempts: "11",
            },
          },
        ],
      });
      const invalidRun = await runWorkflowSteps({ workflowId: invalidRetries.id, input: {} });
      assert.equal(invalidRun.ok, false);
      assert.match(invalidRun.results[0].error ?? "", /retry_attempts/i);

      const invalidPolicy = createWorkflow({
        name: "Team: On Error Invalid Policy",
        steps: [
          {
            name: "Bad policy",
            type: "http.request",
            config: {
              method: "GET",
              url: `${server.url}/unhealthy`,
              on_error: "explode",
            },
          },
        ],
      });
      const invalidPolicyRun = await runWorkflowSteps({ workflowId: invalidPolicy.id, input: {} });
      assert.equal(invalidPolicyRun.ok, false);
      assert.match(invalidPolicyRun.results[0].error ?? "", /Invalid on_error/i);
    });
  });

  it("applies per-step on_error continue inside foreach iterations", async () => {
    server.reset();
    await withTeam(TEAM_ID, async () => {
      const workflow = createWorkflow({
        name: "Team: Loop Continue",
        steps: [
          {
            name: "Each item",
            type: "workflow.foreach",
            config: { items: '[{"id":"A"},{"id":"B"}]', max_iterations: "5" },
          },
          {
            name: "Fail per item",
            type: "http.request",
            config: {
              method: "GET",
              url: `${server.url}/always-fail`,
              on_error: "continue",
            },
          },
          {
            name: "Observe per item",
            type: "set_value",
            config: { value: "after={{item.id}}:{{previous.handled_error}}" },
          },
          { name: "End each", type: "workflow.end_foreach", config: {} },
          {
            name: "Total",
            type: "set_value",
            config: { value: "count={{steps.1.output.count}}" },
          },
        ],
      });
      const run = await runWorkflowSteps({ workflowId: workflow.id, input: {} });
      assert.equal(run.ok, true);
      assert.equal(server.alwaysFailHits(), 2);
      const each = outputRecord(resultByStep(run, "step-1").output);
      const iterations = each.results as Array<{
        steps: Array<{ ok: boolean; output: Record<string, unknown> }>;
      }>;
      assert.equal(iterations.length, 2);
      assert.equal(iterations[0].steps[0].ok, true);
      assert.equal(iterations[0].steps[0].output.handled_error, true);
      assert.equal(iterations[0].steps[1].output.value, "after=A:true");
      assert.equal(iterations[1].steps[1].output.value, "after=B:true");
      assert.equal(outputRecord(resultByStep(run, "step-5").output).value, "count=2");
    });
  });

  it("stops a foreach early when workflow.exit runs inside the loop", async () => {
    await withTeam(TEAM_ID, async () => {
      const workflow = createWorkflow({
        name: "Team: Loop Exit",
        steps: [
          {
            name: "Each item",
            type: "workflow.foreach",
            config: {
              items: '[{"id":"A","stop":false},{"id":"B","stop":true},{"id":"C","stop":false}]',
              max_iterations: "5",
            },
          },
          { name: "Record item", type: "set_value", config: { value: "{{item.id}}" } },
          {
            name: "Stop when requested",
            type: "workflow.exit",
            config: { message: "stopped={{item.id}}", when: "{{item.stop}}" },
          },
          { name: "End each", type: "workflow.end_foreach", config: {} },
          { name: "Never runs", type: "set_value", config: { value: "after" } },
        ],
      });
      const run = await runWorkflowSteps({ workflowId: workflow.id, input: {} });
      assert.equal(run.ok, true);
      assert.equal(run.results.length, 1);
      assert.equal(run.results[0].step_id, "step-1");
      const each = outputRecord(run.results[0].output);
      assert.equal(each.exited, true);
      assert.equal(each.text, "stopped=B");
      assert.equal(each.count, 2);
      const iterations = each.results as Array<{
        index: number;
        steps: Array<{ output: Record<string, unknown> }>;
      }>;
      assert.equal(iterations.length, 2);
      assert.equal(iterations[0].steps[0].output.value, "A");
      assert.equal(iterations[0].steps[1].output.skipped, true);
      assert.equal(iterations[1].steps[0].output.value, "B");
      assert.equal(iterations[1].steps[1].output.exited, true);
      assert.equal(outputRecord(run.output).exited, true);
      assert.equal(
        run.results.some((result) => result.step_id === "step-5"),
        false,
        "steps after the loop must not run after exit",
      );
    });
  });

  it("supports testing the foreach step directly and guides users away from testing body steps alone", async () => {
    await withTeam(TEAM_ID, async () => {
      const workflow = createWorkflow({
        name: "Team: Loop Test Step",
        steps: [
          { name: "Load", type: "set_value", config: { value: '[{"id":"X"}]' } },
          {
            name: "Each",
            type: "workflow.foreach",
            config: { items: "{{steps.1.output.value}}", max_iterations: "3" },
          },
          { name: "Emit", type: "set_value", config: { value: "{{item.id}}" } },
          { name: "End", type: "workflow.end_foreach", config: {} },
        ],
      });
      const foreachTest = await testWorkflowStep({
        workflowId: workflow.id,
        stepId: "step-2",
        prior: { "1": { value: '[{"id":"X"}]' } },
      });
      assert.equal(foreachTest.ok, true);
      assert.equal(outputRecord(foreachTest.output).count, 1);

      const bodyTest = await testWorkflowStep({
        workflowId: workflow.id,
        stepId: "step-3",
        prior: { "1": { value: '[{"id":"X"}]' } },
      });
      assert.equal(bodyTest.ok, false);
      assert.match(bodyTest.error ?? "", /inside a Workflow: For each/i);
    });
  });
});

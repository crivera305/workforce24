import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { createFileKv } from "../bot/lib/file-kv.js";
import { withTeam } from "../bot/lib/paths.js";
import {
  finishExecution,
  listExecutionEvents,
  readExecution,
  startExecution,
} from "../bot/lib/runtime.js";
import { closeTeamRuntimeDb, queryExecutionsFromDb } from "../bot/lib/runtime-db.js";
import { createMember, createWorkflow } from "../bot/lib/team.js";
import { createTeam, deleteTeam } from "../bot/lib/team-settings.js";
import {
  ApprovalError,
  decideApproval,
  listPendingApprovals,
  listPendingApprovalsForTeam,
  recordWorkflowRunOutcome,
} from "../bot/lib/workflow-approvals.js";
import {
  isStepPaused,
  runWorkflowSteps,
  stepEventType,
  workflowStepTypes,
} from "../bot/lib/workflow-steps.js";

const TEAM_ID = `test-workflow-approvals-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
const MEMBER_ID = "approval-operator";

async function createTestMember(): Promise<void> {
  await createMember({
    id: MEMBER_ID,
    name: "Approval Operator",
    description: "Runs approval-gated workflows in tests",
    model: "auto",
    apps: [],
    skills: [],
  });
}

/** Run a workflow to its pause point and persist the outcome like the UI routes do. */
async function startAndRun(kv: ReturnType<typeof createFileKv>, workflowId: string) {
  const input = { ticket: "T-100" };
  const started = await startExecution(kv, workflowId, {
    memberId: MEMBER_ID,
    trigger: "manual",
    input,
  });
  const run = await runWorkflowSteps({
    workflowId,
    input,
    executionId: started.execution.id,
    executingMemberId: MEMBER_ID,
  });
  const outcome = await recordWorkflowRunOutcome(kv, started.execution.id, run, {
    workflowId,
    memberId: MEMBER_ID,
    input,
  });
  return { executionId: started.execution.id, run, outcome, input };
}

describe("workflow approval.request gate", () => {
  after(() => {
    try {
      closeTeamRuntimeDb(TEAM_ID);
      deleteTeam(TEAM_ID);
    } catch {
      // Already cleaned up.
    }
  });

  it("registers approval.request with title/message fields and an operator output contract", () => {
    const def = workflowStepTypes().find((t) => t.type === "approval.request");
    assert.ok(def, "missing approval.request step type");
    assert.equal(def.label, "Approval: request");
    for (const key of ["title", "message", "when"]) {
      assert.ok(def.fields.some((field) => field.key === key), `missing field ${key}`);
    }
    const outputs = (def.outputs ?? []).map((o) => o.key);
    for (const key of ["approved", "decision", "comment", "decided_by"]) {
      assert.ok(outputs.includes(key), `missing output ${key}`);
    }
  });

  it("pauses the run, parks it as waiting_approval, and resumes after approval without re-running prior steps", async () => {
    createTeam({ id: TEAM_ID, name: "Workflow Approval Test Team" });
    await withTeam(TEAM_ID, async () => {
      await createTestMember();
      const workflow = createWorkflow({
        name: "HubSpot: Approval Gate Approve",
        description: "Pauses before a refund and continues when approved",
        members: [MEMBER_ID],
        steps: [
          { name: "Prepare", type: "set_value", config: { value: "ready" } },
          {
            name: "Ask approver",
            type: "approval.request",
            config: {
              title: "Approve refund for {{input.ticket}}",
              message: "Refund $50 — prior step said {{steps.1.output.value}}",
            },
          },
          {
            name: "Continue after approval",
            type: "set_value",
            config: {
              value:
                "{{steps.2.output.decision}}|{{steps.2.output.approved}}|{{steps.2.output.comment}}|{{previous.decided_by}}",
            },
          },
        ],
      });
      const kv = createFileKv();
      const { executionId, run, outcome } = await startAndRun(kv, workflow.id);

      assert.equal(run.ok, true);
      assert.ok(run.paused, "run should pause at approval.request");
      assert.equal(run.paused?.step_id, "step-2");
      assert.equal(run.paused?.step_index, 1);
      assert.equal(run.paused?.title, "Approve refund for T-100");
      assert.equal(run.paused?.message, "Refund $50 — prior step said ready");
      assert.equal(run.results.length, 2);
      assert.equal(isStepPaused(run.results[1]), true);
      assert.equal(stepEventType(run.results[1]), "approval-requested");
      assert.equal(outcome.paused, true);
      assert.equal(readExecution(executionId).status, "waiting_approval");

      const pausedEvents = listExecutionEvents(executionId);
      assert.equal(
        pausedEvents.some((ev) => ev.type === "approval-requested" && ev.payload.step_id === "step-2"),
        true,
      );
      assert.equal(
        pausedEvents.some((ev) => {
          const p = ev.payload as Record<string, unknown>;
          return p.step_id === "step-3";
        }),
        false,
        "steps after the approval must not run while waiting",
      );

      const pending = listPendingApprovals(executionId);
      assert.equal(pending.length, 1);
      assert.equal(pending[0].status, "pending");
      assert.equal(pending[0].title, "Approve refund for T-100");
      assert.equal("resume" in pending[0], false, "resume snapshot must not leak to clients");
      assert.equal(listPendingApprovalsForTeam().some((ap) => ap.execution_id === executionId), true);
      assert.equal(
        queryExecutionsFromDb({ status: "waiting_approval", teamId: TEAM_ID }).executions.some(
          (ex) => ex.id === executionId,
        ),
        true,
      );

      const decision = await decideApproval(kv, executionId, "step-2", {
        approved: true,
        comment: "LGTM",
        decided_by: "alice",
      });
      assert.equal(decision.approved, true);
      assert.equal(decision.decision, "approved");
      assert.equal(decision.approval.status, "approved");
      assert.equal(decision.approval.comment, "LGTM");
      assert.equal(decision.execution?.status, "completed");
      assert.ok(decision.run, "approved runs continue into a follow-up run result");
      // Only step-3 executed on resume — steps 1 and 2 were not re-run.
      assert.equal(decision.run?.from_step_index, 2);
      assert.equal(decision.run?.results.length, 1);
      assert.equal(decision.run?.results[0].step_id, "step-3");
      assert.equal(
        (decision.run?.output as { value?: string } | undefined)?.value,
        "approved|true|LGTM|alice",
      );

      const events = listExecutionEvents(executionId);
      assert.equal(
        events.some((ev) => ev.type === "approval-decided" && ev.payload.approved === true),
        true,
      );
      assert.equal(
        events.some((ev) => {
          const p = ev.payload as Record<string, unknown>;
          return ev.type === "step-succeeded" && p.step_id === "step-3";
        }),
        true,
      );
      assert.equal(listPendingApprovals(executionId).length, 0);

      await assert.rejects(
        () =>
          decideApproval(kv, executionId, "step-2", {
            approved: false,
            decided_by: "mallory",
          }),
        (err: unknown) => err instanceof ApprovalError && err.code === "already_decided",
      );
    });
  });

  it("ends the run as rejected without executing remaining steps", async () => {
    await withTeam(TEAM_ID, async () => {
      const workflow = createWorkflow({
        name: "HubSpot: Approval Gate Reject",
        description: "Reject ends the run",
        members: [MEMBER_ID],
        steps: [
          {
            name: "Ask approver",
            type: "approval.request",
            config: { title: "Send refund?" },
          },
          { name: "Should not run", type: "set_value", config: { value: "ran" } },
        ],
      });
      const kv = createFileKv();
      const { executionId, outcome } = await startAndRun(kv, workflow.id);
      assert.equal(outcome.paused, true);
      assert.equal(readExecution(executionId).status, "waiting_approval");

      const decision = await decideApproval(kv, executionId, "step-1", {
        approved: false,
        comment: "Not eligible",
        decided_by: "bob",
      });
      assert.equal(decision.approved, false);
      assert.equal(decision.decision, "rejected");
      assert.equal(decision.run, null);
      assert.equal(decision.execution?.status, "rejected");
      assert.equal(readExecution(executionId).status, "rejected");

      const events = listExecutionEvents(executionId);
      assert.equal(
        events.some((ev) => ev.type === "approval-decided" && ev.payload.approved === false),
        true,
      );
      assert.equal(
        events.some((ev) => {
          const p = ev.payload as Record<string, unknown>;
          return p.step_id === "step-2";
        }),
        false,
        "steps after a rejected approval must not run",
      );
      assert.equal(listPendingApprovals(executionId).length, 0);
    });
  });

  it("supports chained approvals, pausing at each gate in turn", async () => {
    await withTeam(TEAM_ID, async () => {
      const workflow = createWorkflow({
        name: "HubSpot: Approval Gate Chain",
        description: "Two approvals in one workflow",
        members: [MEMBER_ID],
        steps: [
          { name: "First gate", type: "approval.request", config: { title: "First gate" } },
          { name: "Second gate", type: "approval.request", config: { title: "Second gate" } },
          {
            name: "After both",
            type: "set_value",
            config: { value: "second={{steps.2.output.decision}}" },
          },
        ],
      });
      const kv = createFileKv();
      const { executionId } = await startAndRun(kv, workflow.id);

      const first = await decideApproval(kv, executionId, "step-1", {
        approved: true,
        decided_by: "alice",
      });
      assert.equal(first.execution?.status, "waiting_approval");
      assert.equal(first.run?.paused?.step_id, "step-2");
      const pending = listPendingApprovals(executionId);
      assert.equal(pending.length, 1);
      assert.equal(pending[0].step_id, "step-2");
      assert.equal(pending[0].title, "Second gate");

      const second = await decideApproval(kv, executionId, "step-2", {
        approved: true,
        comment: "ok",
        decided_by: "carol",
      });
      assert.equal(second.execution?.status, "completed");
      assert.equal(
        (second.run?.output as { value?: string } | undefined)?.value,
        "second=approved",
      );
    });
  });

  it("skips the approval gate when its when condition is false and keeps finishExecution compatible", async () => {
    await withTeam(TEAM_ID, async () => {
      const workflow = createWorkflow({
        name: "HubSpot: Approval Gate Conditional",
        description: "Gated approval skipped by when",
        members: [MEMBER_ID],
        steps: [
          {
            name: "Optional gate",
            type: "approval.request",
            config: { title: "Never shown", when: "false" },
          },
          { name: "Runs regardless", type: "set_value", config: { value: "ok" } },
        ],
      });
      const kv = createFileKv();
      const started = await startExecution(kv, workflow.id, { memberId: MEMBER_ID });
      const run = await runWorkflowSteps({
        workflowId: workflow.id,
        input: {},
        executionId: started.execution.id,
        executingMemberId: MEMBER_ID,
      });
      assert.equal(run.ok, true);
      assert.equal(run.paused, undefined);
      assert.equal(run.results.length, 2);
      assert.equal(run.results[0].output && (run.results[0].output as { skipped?: boolean }).skipped, true);
      const finished = await finishExecution(kv, started.execution.id, "completed");
      assert.equal(finished?.status, "completed");
    });
  });
});

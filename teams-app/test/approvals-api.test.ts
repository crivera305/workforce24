import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { withTeam } from "../bot/lib/paths.js";
import { createWorkflow } from "../bot/lib/team.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";
import {
  loginUi,
  startUiServer,
  TEST_UI_USERNAME,
  waitForHealthy,
} from "./ui-server-support.js";

describe("approvals API + operator inbox", () => {
  const TEAM = createMaterializedTempTeam("approval-api");
  let approveWorkflowId = "";
  let rejectWorkflowId = "";
  withTeam(TEAM, () => {
    approveWorkflowId = createWorkflow({
      name: "HubSpot: Approval API Approve",
      members: [],
      steps: [
        {
          name: "Ask approver",
          type: "approval.request",
          config: { title: "Send refund?", message: "Refund $25 to {{input.customer}}" },
        },
        {
          name: "After approval",
          type: "set_value",
          config: { value: "{{steps.1.output.decision}} by {{steps.1.output.decided_by}}: {{steps.1.output.comment}}" },
        },
      ],
    }).id;
    rejectWorkflowId = createWorkflow({
      name: "HubSpot: Approval API Reject",
      members: [],
      steps: [
        {
          name: "Ask approver",
          type: "approval.request",
          config: { title: "Send refund?" },
        },
        { name: "After approval", type: "set_value", config: { value: "should not run" } },
      ],
    }).id;
  });

  after(() => {
    removeTempTeam(TEAM);
  });

  it("runs a workflow to waiting_approval, lists it in the inbox, and resumes on approve/reject", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-approval-api-"));
    const server = await startUiServer({ stateRoot, key: randomBytes(32).toString("base64") });
    const base = `http://127.0.0.1:${server.port}`;
    const teamApi = `${base}/api/team/${TEAM}`;
    try {
      await waitForHealthy(server);
      const cookie = await loginUi(server.port);
      const post = (url: string, body: unknown) =>
        fetch(url, {
          method: "POST",
          headers: { cookie, "content-type": "application/json" },
          body: JSON.stringify(body),
        });
      const getJson = async (url: string) => {
        const res = await fetch(url, { headers: { cookie } });
        assert.equal(res.status, 200, `GET ${url} -> ${res.status}`);
        return (await res.json()) as Record<string, any>;
      };

      // Starting the workflow parks it at the approval step.
      const runRes = await post(`${teamApi}/workflows/${approveWorkflowId}/run`, {
        input: { customer: "Pat" },
      });
      assert.equal(runRes.status, 200);
      const runBody = (await runRes.json()) as Record<string, any>;
      assert.equal(runBody.run?.paused?.step_id, "step-1");
      assert.equal(runBody.execution?.status, "waiting_approval");
      const executionId = String(runBody.execution.id);

      const inbox = await getJson(`${teamApi}/approvals`);
      assert.equal(inbox.approvals.length, 1);
      assert.equal(inbox.approvals[0].execution_id, executionId);
      assert.equal(inbox.approvals[0].step_id, "step-1");
      assert.equal(inbox.approvals[0].title, "Send refund?");
      assert.equal(inbox.approvals[0].message, "Refund $25 to Pat");
      assert.equal(inbox.approvals[0].workflow_name, "HubSpot: Approval API Approve");
      assert.equal("resume" in inbox.approvals[0], false);

      const detailBefore = await getJson(`${teamApi}/executions/${executionId}`);
      assert.equal(detailBefore.execution.status, "waiting_approval");
      assert.equal(detailBefore.approvals.length, 1);
      assert.equal(detailBefore.approvals[0].status, "pending");
      assert.equal(
        detailBefore.events.some((ev: any) => ev.type === "approval-requested"),
        true,
      );

      const approveRes = await post(
        `${teamApi}/executions/${executionId}/approvals/step-1/approve`,
        { comment: "ok to send" },
      );
      assert.equal(approveRes.status, 200);
      const approveBody = (await approveRes.json()) as Record<string, any>;
      assert.equal(approveBody.approved, true);
      assert.equal(approveBody.decision, "approved");
      assert.equal(approveBody.execution.status, "completed");
      assert.equal(approveBody.approval.decided_by, TEST_UI_USERNAME);
      assert.equal(approveBody.run.from_step_index, 1);

      const detailAfter = await getJson(`${teamApi}/executions/${executionId}`);
      assert.equal(detailAfter.execution.status, "completed");
      assert.equal(detailAfter.approvals[0].status, "approved");
      assert.equal(detailAfter.approvals[0].comment, "ok to send");
      assert.equal(
        detailAfter.events.some((ev: any) => ev.type === "approval-decided" && ev.payload.approved === true),
        true,
      );
      assert.equal(
        detailAfter.events.some(
          (ev: any) => ev.type === "step-succeeded" && ev.payload.step_id === "step-2",
        ),
        true,
      );
      assert.equal((await getJson(`${teamApi}/approvals`)).approvals.length, 0);

      // Deciding twice is rejected as a conflict.
      const again = await post(
        `${teamApi}/executions/${executionId}/approvals/step-1/approve`,
        {},
      );
      assert.equal(again.status, 409);
      assert.equal(((await again.json()) as Record<string, any>).code, "already_decided");

      // Reject path ends the run as rejected and never executes the next step.
      const rejectRunRes = await post(`${teamApi}/workflows/${rejectWorkflowId}/run`, { input: {} });
      assert.equal(rejectRunRes.status, 200);
      const rejectRun = (await rejectRunRes.json()) as Record<string, any>;
      const rejectExecutionId = String(rejectRun.execution.id);
      assert.equal(rejectRun.execution.status, "waiting_approval");

      const rejectRes = await post(
        `${teamApi}/executions/${rejectExecutionId}/approvals/step-1/reject`,
        { comment: "not eligible" },
      );
      assert.equal(rejectRes.status, 200);
      const rejectBody = (await rejectRes.json()) as Record<string, any>;
      assert.equal(rejectBody.approved, false);
      assert.equal(rejectBody.decision, "rejected");
      assert.equal(rejectBody.execution.status, "rejected");
      assert.equal((await getJson(`${teamApi}/approvals`)).approvals.length, 0);

      const rejectDetail = await getJson(`${teamApi}/executions/${rejectExecutionId}`);
      assert.equal(rejectDetail.execution.status, "rejected");
      assert.equal(
        rejectDetail.events.some(
          (ev: any) => ev.payload && ev.payload.step_id === "step-2",
        ),
        false,
      );
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });
});

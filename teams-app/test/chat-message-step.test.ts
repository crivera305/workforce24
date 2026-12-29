import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { isKnownWorkflowStepType } from "../bot/lib/app-metadata.js";
import { getChat, listChats } from "../bot/lib/member-chat.js";
import { withTeam } from "../bot/lib/paths.js";
import { createMember, createWorkflow } from "../bot/lib/team.js";
import { runWorkflowSteps, workflowStepTypes } from "../bot/lib/workflow-steps.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

const TEAM_ID = createMaterializedTempTeam("chat-message-step");
const MEMBER_ID = "ops-member";

before(async () => {
  await withTeam(TEAM_ID, async () => {
    await createMember({
      id: MEMBER_ID,
      name: "Ops Member",
      description: "Member used to test chat.message delivery.",
      model: "auto",
      apps: [],
    });
  });
});

after(() => {
  removeTempTeam(TEAM_ID);
});

type LooseRecord = Record<string, unknown>;

function outputRecord(output: unknown): LooseRecord {
  assert.ok(output && typeof output === "object", "expected object output");
  return output as LooseRecord;
}

describe("chat.message workflow step", () => {
  it("registers the chat.message step type as a core workflow step", () => {
    assert.equal(isKnownWorkflowStepType("chat.message"), true);
    const def = workflowStepTypes().find((item) => item.type === "chat.message");
    assert.ok(def, "missing chat.message step type");
    assert.equal(def.label, "Chat: post message");
    for (const key of ["member_id", "title", "text", "on_error", "when"]) {
      assert.ok(def.fields.some((field) => field.key === key), `missing chat.message field ${key}`);
    }
    const outputs = (def.outputs ?? []).map((output) => output.key);
    for (const key of ["chat_id", "title", "text", "member_id", "at"]) {
      assert.ok(outputs.includes(key), `missing chat.message output ${key}`);
    }
  });

  it("delivers a workflow result as a new automation chat with no execution", async () => {
    await withTeam(TEAM_ID, async () => {
      const workflow = createWorkflow({
        name: "Team: Delivery To Chat",
        description: "Two-step workflow delivering output to member chat.",
        members: [MEMBER_ID],
        steps: [
          {
            name: "Draft update",
            type: "set_value",
            config: { value: "Summary: 3 tickets closed." },
          },
          {
            name: "Post result to chat",
            type: "chat.message",
            config: { title: "Weekly summary", text: "{{previous.text}}" },
          },
        ],
      });

      const run = await runWorkflowSteps({ workflowId: workflow.id, input: {} });
      assert.equal(run.ok, true);
      const chatResult = run.results.find((result) => result.step_id === "step-2");
      assert.ok(chatResult, "missing chat.message step result");
      assert.equal(chatResult.ok, true);
      const output = outputRecord(chatResult.output);
      assert.equal(typeof output.chat_id, "string");
      assert.equal(output.title, "Weekly summary");
      assert.equal(output.text, "Summary: 3 tickets closed.");
      assert.equal(output.member_id, MEMBER_ID);
      assert.equal(typeof output.at, "string");

      const chat = getChat(MEMBER_ID, String(output.chat_id));
      assert.equal(chat.source, "automation");
      assert.equal(chat.title, "Weekly summary");
      assert.equal(chat.execution_id, undefined);
      assert.equal(chat.workflow_id, undefined);
      assert.equal(Object.prototype.hasOwnProperty.call(chat, "execution_id"), false);
      assert.equal(chat.messages.length, 1);
      assert.equal(chat.messages[0].role, "assistant");
      assert.equal(chat.messages[0].content, "Summary: 3 tickets closed.");

      // Mirrors the UI's isExecutionChat gate: automation chats show in Chats, not Executions.
      const isExecutionChat =
        ["workflow", "webhook"].includes(String(chat.source || "").toLowerCase()) ||
        Boolean(chat.execution_id);
      assert.equal(isExecutionChat, false);
      assert.equal(
        listChats(MEMBER_ID).some((item) => item.id === chat.id && !isExecutionChat),
        true,
      );
    });
  });

  it("falls back to the workflow name and rejects empty text or a missing member", async () => {
    await withTeam(TEAM_ID, async () => {
      const titled = createWorkflow({
        name: "Team: Weekly Summary",
        members: [],
        steps: [
          {
            name: "Post direct message",
            type: "chat.message",
            config: { member_id: MEMBER_ID, text: "Body: {{input.topic}}" },
          },
        ],
      });
      const titledRun = await runWorkflowSteps({
        workflowId: titled.id,
        input: { topic: "triage" },
      });
      assert.equal(titledRun.ok, true);
      const output = outputRecord(titledRun.results[0]?.output);
      assert.equal(output.title, "Team: Weekly Summary");
      assert.equal(output.member_id, MEMBER_ID);
      const chat = getChat(MEMBER_ID, String(output.chat_id));
      assert.equal(chat.title, "Team: Weekly Summary");
      assert.equal(chat.messages[0]?.content, "Body: triage");

      const chatsBefore = listChats(MEMBER_ID).length;
      const empty = createWorkflow({
        name: "Team: Empty Chat Message",
        members: [MEMBER_ID],
        steps: [
          {
            name: "Post empty",
            type: "chat.message",
            config: { text: "   " },
          },
        ],
      });
      const emptyRun = await runWorkflowSteps({ workflowId: empty.id, input: {} });
      assert.equal(emptyRun.ok, false);
      assert.equal(emptyRun.results.length, 1);
      assert.equal(emptyRun.results[0].ok, false);
      assert.match(emptyRun.results[0].error ?? "", /Message text is required/);
      assert.equal(listChats(MEMBER_ID).length, chatsBefore);

      const noMember = createWorkflow({
        name: "Team: No Member Chat",
        members: [],
        steps: [
          {
            name: "Post without member",
            type: "chat.message",
            config: { text: "Hello" },
          },
        ],
      });
      const noMemberRun = await runWorkflowSteps({ workflowId: noMember.id, input: {} });
      assert.equal(noMemberRun.ok, false);
      assert.match(noMemberRun.results[0]?.error ?? "", /No member is assigned/);
    });
  });
});

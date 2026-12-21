import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createFileKv } from "../bot/lib/file-kv.js";
import { createChat } from "../bot/lib/member-chat.js";
import { withTeam } from "../bot/lib/paths.js";
import {
  finishExecution,
  startExecution,
} from "../bot/lib/runtime.js";
import {
  createMember,
  createWorkflow,
  listMemberSummaries,
} from "../bot/lib/team.js";
import { createTeam, deleteTeam } from "../bot/lib/team-settings.js";
import { readClientAppSource } from "../ui/client-source.js";

describe("team member attributes", () => {
  it("summarizes each member with last activity, workflow count, and configured apps", async () => {
    const teamId = `test-member-summary-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    createTeam({ id: teamId, name: "Member Summary Test Team" });
    try {
      await withTeam(teamId, async () => {
        await createMember({
          id: "eng-one",
          name: "Eng One",
          description: "Builds things",
          model: "auto",
          apps: ["github", "slack"],
        });
        await createMember({
          id: "chatty",
          name: "Chatty",
          description: "Talks things through",
          model: "auto",
          apps: ["slack"],
        });
        await createMember({
          id: "idle",
          name: "Idle",
          description: "Waits for work",
          model: "auto",
          apps: [],
        });

        const wf = createWorkflow({
          name: "HubSpot: Ticket Autopilot",
          description: "Test workflow",
          members: ["eng-one"],
          steps: [],
        });
        createWorkflow({
          name: "Slack: Daily Digest",
          description: "Unassigned test workflow",
          members: ["chatty"],
          steps: [],
        });

        const kv = createFileKv();
        const started = await startExecution(kv, wf.id, { memberId: "eng-one" });
        await finishExecution(kv, started.execution.id, "completed");
        createChat("chatty");

        const summaries = listMemberSummaries();
        const byId = new Map(summaries.map((m) => [m.id, m]));

        const eng = byId.get("eng-one");
        assert.ok(eng);
        assert.equal(eng.workflows_count, 1);
        assert.deepEqual(eng.apps, ["github", "slack"]);
        assert.equal(eng.last_activity?.kind, "execution");
        assert.equal(eng.last_activity?.execution_id, started.execution.id);
        assert.equal(eng.last_activity?.workflow_id, wf.id);
        assert.equal(eng.last_activity?.workflow_name, "HubSpot: Ticket Autopilot");
        assert.equal(eng.last_activity?.status, "completed");
        assert.ok(eng.last_activity?.at);

        const chatty = byId.get("chatty");
        assert.ok(chatty);
        assert.equal(chatty.workflows_count, 1);
        assert.equal(chatty.last_activity?.kind, "chat");
        assert.equal(chatty.last_activity?.chat_title, "New chat");
        assert.equal(chatty.last_activity?.chat_id != null, true);

        const idle = byId.get("idle");
        assert.ok(idle);
        assert.equal(idle.workflows_count, 0);
        assert.equal(idle.last_activity, null);
        assert.deepEqual(idle.apps, []);
      });
    } finally {
      try {
        deleteTeam(teamId);
      } catch {
        // Already cleaned up.
      }
    }
  });

  it("renders per-member last activity, workflow count, and apps on the Team panel", () => {
    const src = readClientAppSource();
    assert.equal(src.includes("function memberActivitySummary"), true);
    assert.equal(src.includes("last_activity"), true);
    assert.equal(src.includes("e.workflows_count"), true);
    assert.equal(src.includes("memberAppLabels"), true);
    const dashStart = src.indexOf("const teamEl = document.getElementById(\"dash-members\")");
    const dashBody = src.slice(dashStart, dashStart + 3000);
    assert.equal(dashBody.includes("memberActivitySummary(e)"), true);
    assert.equal(dashBody.includes("memberAppLabels(e)"), true);
    assert.equal(dashBody.includes("dash-person-meta"), true);
  });
});

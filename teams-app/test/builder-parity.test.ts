import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { deleteCatalogSkill } from "../bot/lib/catalog.js";
import {
  createBuilderSession,
  executeBuilderTool,
} from "../bot/lib/builder-agent.js";
import { withTeam } from "../bot/lib/paths.js";
import { readTeamSchedules } from "../bot/lib/schedules.js";
import { readMember, readWorkflow } from "../bot/lib/team.js";
import {
  createTeam,
  deleteTeam,
  readTeam,
  updateTeamSecrets,
} from "../bot/lib/team-settings.js";

const TEAM_ID = `test-builder-parity-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
const createdSkillIds: string[] = [];

before(() => {
  createTeam({
    id: TEAM_ID,
    name: "Builder Parity Test Team",
    description: "Temporary team for Builder full-lifecycle tool tests",
  });
});

after(() => {
  for (const skillId of createdSkillIds) {
    try {
      deleteCatalogSkill(skillId);
    } catch {
      // already deleted or never created
    }
  }
  try {
    deleteTeam(TEAM_ID);
  } catch {
    // already removed
  }
});

describe("Builder native completeness tools", () => {
  it("exposes full step metadata, app credential readiness, and schedules in the overview", async () => {
    await withTeam(TEAM_ID, async () => {
      const session = createBuilderSession({ title: "Overview metadata" });
      const res = await executeBuilderTool(session, "get_team_overview", {});
      assert.equal(res.ok, true);
      const output = res.output as {
        team: { enabled_apps: string[]; enabled_skills: string[]; configured_providers: string[] };
        available_apps: Array<{ id: string; enabled: boolean; secret_keys: string[]; credentials_configured: boolean }>;
        workflow_step_types: Array<{
          type: string;
          description: string;
          fields: Array<{ key: string; label: string; options?: unknown }>;
        }>;
        schedules: unknown[];
      };
      assert.ok(Array.isArray(output.team.enabled_apps));
      assert.ok(Array.isArray(output.team.enabled_skills));
      assert.ok(Array.isArray(output.team.configured_providers));
      assert.ok(Array.isArray(output.schedules));

      const httpStep = output.workflow_step_types.find((step) => step.type === "http.request");
      assert.ok(httpStep);
      assert.match(httpStep.description, /HTTP\/JSON API/);
      const methodField = httpStep.fields.find((field) => field.key === "method");
      assert.ok(methodField);
      assert.ok(methodField.label);
      assert.ok(Array.isArray(methodField.options));
      assert.ok(httpStep.fields.some((field) => field.key === "when"));

      const hubspot = output.available_apps.find((app) => app.id === "hubspot");
      assert.ok(hubspot);
      assert.equal(typeof hubspot.enabled, "boolean");
      assert.ok(Array.isArray(hubspot.secret_keys));
      assert.equal(typeof hubspot.credentials_configured, "boolean");
    });
  });

  it("supports full member/workflow inspect, partial update, skills, schedules, and cleanup", async () => {
    await withTeam(TEAM_ID, async () => {
      const session = createBuilderSession({ title: "Full lifecycle" });
      const secret = "super_secret_builder_parity_value_123456";
      updateTeamSecrets({ TEST_BUILDER_PARITY_TOKEN: secret });

      const memberRes = await executeBuilderTool(session, "create_or_update_member", {
        id: "support-builder",
        name: "Support Builder",
        description: "Answers support requests",
        instructions: "Be helpful and concise.",
        apps: ["hubspot"],
      });
      assert.equal(memberRes.ok, true);
      let member = readMember("support-builder");
      assert.deepEqual(member.apps, ["hubspot"]);
      assert.equal(readTeam().settings?.enabled_apps.includes("hubspot"), true);

      // Omitting fields on update must preserve existing values and assignments.
      const partialUpdate = await executeBuilderTool(session, "create_or_update_member", {
        id: "support-builder",
        instructions: "Updated instructions only.",
      });
      assert.equal(partialUpdate.ok, true);
      member = readMember("support-builder");
      assert.equal(member.name, "Support Builder");
      assert.equal(member.description, "Answers support requests");
      assert.deepEqual(member.apps, ["hubspot"]);

      const detailRes = await executeBuilderTool(session, "get_member", { id: "support-builder" });
      assert.equal(detailRes.ok, true);
      const detail = detailRes.output as {
        instructions: string;
        apps: Array<{ id: string }>;
        config_path: string;
      };
      assert.match(detail.instructions, /Updated instructions only/);
      assert.deepEqual(detail.apps.map((app) => app.id), ["hubspot"]);
      assert.equal(detail.config_path, `team/${TEAM_ID}/member/support-builder/member.yaml`);

      const unknownApp = await executeBuilderTool(session, "create_or_update_member", {
        id: "support-builder",
        apps: ["missing-app-xyz"],
      });
      assert.equal(unknownApp.ok, false);
      assert.match(String((unknownApp.output as { error: string }).error), /Unknown app "missing-app-xyz"/);
      assert.deepEqual(readMember("support-builder").apps, ["hubspot"]);

      // Skill create / inspect / update, assignment replacement, and delete cleanup.
      const skillId = `builder-parity-skill-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
      createdSkillIds.push(skillId);
      const skillCreate = await executeBuilderTool(session, "create_or_update_skill", {
        id: skillId,
        name: "Builder Parity Skill",
        description: "Reusable procedure",
        software: ["BuilderTest"],
        tools: ["demo.lookup"],
        procedures: ["demo.lookup.run"],
        instructions: "1. Look up the record.\n2. Summarize it.",
      });
      assert.equal(skillCreate.ok, true);
      assert.equal((skillCreate.output as { skill_id: string }).skill_id, skillId);

      const skillGet = await executeBuilderTool(session, "get_skill", { id: skillId });
      assert.equal(skillGet.ok, true);
      assert.match(String((skillGet.output as { instructions: string }).instructions), /Look up the record/);

      const skillUpdate = await executeBuilderTool(session, "create_or_update_skill", {
        id: skillId,
        instructions: "1. Updated procedure.",
      });
      assert.equal(skillUpdate.ok, true);
      const skillAfterUpdate = await executeBuilderTool(session, "get_skill", { id: skillId });
      assert.equal(skillAfterUpdate.ok, true);
      assert.equal((skillAfterUpdate.output as { skill: { name: string } }).skill.name, "Builder Parity Skill");
      assert.match(String((skillAfterUpdate.output as { instructions: string }).instructions), /Updated procedure/);

      const assignSkill = await executeBuilderTool(session, "create_or_update_member", {
        id: "support-builder",
        skills: [skillId],
      });
      assert.equal(assignSkill.ok, true);
      member = readMember("support-builder");
      assert.deepEqual(member.apps, ["hubspot"]);
      assert.deepEqual(member.skills, [skillId]);

      const clearSkills = await executeBuilderTool(session, "create_or_update_member", {
        id: "support-builder",
        skills: [],
      });
      assert.equal(clearSkills.ok, true);
      assert.deepEqual(readMember("support-builder").skills, []);

      // Reassign then verify delete_skill unassigns from members and team settings.
      const reassign = await executeBuilderTool(session, "create_or_update_member", {
        id: "support-builder",
        skills: [skillId],
      });
      assert.equal(reassign.ok, true);
      const deleteSkill = await executeBuilderTool(session, "delete_skill", { id: skillId });
      assert.equal(deleteSkill.ok, true);
      assert.equal((deleteSkill.output as { members_unassigned: number }).members_unassigned, 1);
      assert.deepEqual(readMember("support-builder").skills, []);
      assert.equal(readTeam().settings?.enabled_skills.includes(skillId), false);
      createdSkillIds.splice(createdSkillIds.indexOf(skillId), 1);

      // Secret guard applies to Builder skill writes.
      const leakAttempt = await executeBuilderTool(session, "create_or_update_skill", {
        id: `${skillId}-leak`,
        name: "Leaky Skill",
        instructions: `Never store this: ${secret}`,
      });
      assert.equal(leakAttempt.ok, false);
      assert.match(String((leakAttempt.output as { error: string }).error), /Refusing to save/);

      // Workflow create / inspect / partial update preserves untouched fields.
      const workflowCreate = await executeBuilderTool(session, "create_or_update_workflow", {
        name: "Team: Builder Parity Flow",
        description: "Initial description",
        members: ["support-builder"],
        inputs: [{ key: "message", label: "Message", required: true }],
        steps: [
          {
            name: "Set greeting",
            type: "set_value",
            config: { value: "Hello {{input.message}}" },
          },
        ],
      });
      assert.equal(workflowCreate.ok, true);
      const workflowId = (workflowCreate.output as { workflow_id: string }).workflow_id;

      const workflowRead = await executeBuilderTool(session, "get_workflow", { id: workflowId });
      assert.equal(workflowRead.ok, true);
      const workflowDetail = workflowRead.output as {
        workflow: { steps: Array<{ type: string; config: { value: string } }>; inputs: unknown[]; members: string[] };
        schedules: unknown[];
      };
      assert.equal(workflowDetail.workflow.steps.length, 1);
      assert.equal(workflowDetail.workflow.steps[0].type, "set_value");
      assert.equal(workflowDetail.workflow.steps[0].config.value, "Hello {{input.message}}");
      assert.equal(workflowDetail.workflow.inputs.length, 1);
      assert.deepEqual(workflowDetail.workflow.members, ["support-builder"]);
      assert.deepEqual(workflowDetail.schedules, []);

      const workflowPartial = await executeBuilderTool(session, "create_or_update_workflow", {
        id: workflowId,
        description: "Updated description only",
      });
      assert.equal(workflowPartial.ok, true);
      const workflowAfter = readWorkflow(workflowId);
      assert.equal(workflowAfter.description, "Updated description only");
      assert.equal(workflowAfter.steps?.length, 1);
      assert.equal(workflowAfter.inputs?.length, 1);
      assert.deepEqual(workflowAfter.members, ["support-builder"]);

      const badWorkflowUpdate = await executeBuilderTool(session, "create_or_update_workflow", {
        id: "unknown-workflow-id",
        description: "Nope",
      });
      assert.equal(badWorkflowUpdate.ok, false);
      assert.match(String((badWorkflowUpdate.output as { error: string }).error), /Unknown workflow/);

      // Schedules: create, overview visibility, update, and delete.
      const scheduleCreate = await executeBuilderTool(session, "create_schedule", {
        workflow_id: workflowId,
        name: "Builder parity schedule",
        mode: "recurring",
        interval_minutes: 15,
        time_of_day: "09:30",
        input: { message: "scheduled" },
      });
      assert.equal(scheduleCreate.ok, true);
      const schedule = (scheduleCreate.output as { schedule: { id: string; member_id: string } }).schedule;
      assert.ok(schedule.id.startsWith("sch_"));
      assert.equal(schedule.member_id, "support-builder");
      assert.equal(readTeamSchedules().length, 1);

      const overview = await executeBuilderTool(session, "get_team_overview", {});
      assert.equal(overview.ok, true);
      const overviewSchedules = (overview.output as { schedules: Array<{ id: string; has_input: boolean }> }).schedules;
      assert.equal(overviewSchedules.length, 1);
      assert.equal(overviewSchedules[0].id, schedule.id);
      assert.equal(overviewSchedules[0].has_input, true);

      const scheduleUpdate = await executeBuilderTool(session, "update_schedule", {
        schedule_id: schedule.id,
        enabled: false,
        time_of_day: "10:00",
      });
      assert.equal(scheduleUpdate.ok, true);
      const updatedSchedule = readTeamSchedules()[0];
      assert.equal(updatedSchedule.enabled, false);
      assert.equal(updatedSchedule.time_of_day, "10:00");

      const scheduleDelete = await executeBuilderTool(session, "delete_schedule", {
        schedule_id: schedule.id,
      });
      assert.equal(scheduleDelete.ok, true);
      assert.equal(readTeamSchedules().length, 0);

      // Deleting a workflow also removes schedules that point at it.
      const secondSchedule = await executeBuilderTool(session, "create_schedule", {
        workflow_id: workflowId,
        mode: "once",
        run_at: "2030-01-01T12:00:00.000Z",
      });
      assert.equal(secondSchedule.ok, true);
      const deleteWorkflowRes = await executeBuilderTool(session, "delete_workflow", { id: workflowId });
      assert.equal(deleteWorkflowRes.ok, true);
      assert.equal((deleteWorkflowRes.output as { schedules_deleted: number }).schedules_deleted, 1);
      assert.equal(readTeamSchedules().length, 0);

      // Deleting a member removes schedules too.
      const secondWorkflow = await executeBuilderTool(session, "create_or_update_workflow", {
        name: "Team: Member Cleanup Flow",
        steps: [{ name: "Exit", type: "workflow.exit", config: { message: "done" } }],
        members: ["support-builder"],
      });
      assert.equal(secondWorkflow.ok, true);
      const secondWorkflowId = (secondWorkflow.output as { workflow_id: string }).workflow_id;
      const thirdSchedule = await executeBuilderTool(session, "create_schedule", {
        workflow_id: secondWorkflowId,
        mode: "recurring",
      });
      assert.equal(thirdSchedule.ok, true);
      const deleteMemberRes = await executeBuilderTool(session, "delete_member", {
        id: "support-builder",
      });
      assert.equal(deleteMemberRes.ok, true);
      assert.equal((deleteMemberRes.output as { schedules_deleted: number }).schedules_deleted, 1);
      assert.equal(readTeamSchedules().length, 0);
      assert.deepEqual(readWorkflow(secondWorkflowId).members, []);
    });
  });
});

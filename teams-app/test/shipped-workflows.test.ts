import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { loadCatalogAppPlugins } from "../bot/lib/app-registry.js";
import {
  catalogWorkflowsRoot,
  marketplaceWorkflowsRoot,
  withTeam,
} from "../bot/lib/paths.js";
import { duplicateWorkflow } from "../bot/lib/team.js";
import type { WorkflowStep } from "../bot/lib/types.js";
import { validateWorkflowControlFlow } from "../bot/lib/workflow-control-flow.js";
import { readYamlFile } from "../bot/lib/yaml.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

const TEAM_ID = createMaterializedTempTeam("shipped-workflows");

before(async () => {
  await loadCatalogAppPlugins();
});

after(() => removeTempTeam(TEAM_ID));

type RawWorkflow = {
  id?: string;
  name?: string;
  inputs?: Array<{ key: string; required?: boolean }>;
  steps?: Array<{ name: string; type: string; config?: Record<string, unknown> }>;
};

const FLAGSHIP_IDS = ["hubspot-batch-ticket-followup", "hubspot-refund-approval"] as const;

function loadTemplate(id: string): RawWorkflow {
  const marketplace = readYamlFile<RawWorkflow>(
    join(marketplaceWorkflowsRoot, id, "workflow.yaml"),
  );
  const catalog = readYamlFile<RawWorkflow>(
    join(catalogWorkflowsRoot, id, "workflow.yaml"),
  );
  assert.equal(marketplace.id, id);
  assert.deepEqual(catalog, marketplace, `${id} catalog copy should match marketplace source`);
  return marketplace;
}

describe("shipped flagship HubSpot workflows", () => {
  it("batch follow-up loops over tickets, tolerates note failures, and exits early when empty", () => {
    const wf = loadTemplate("hubspot-batch-ticket-followup");
    assert.equal(wf.name, "HubSpot: Batch Ticket Follow-up");
    assert.deepEqual(
      wf.steps?.map((step) => step.type),
      [
        "hubspot.list_tickets",
        "workflow.exit",
        "workflow.foreach",
        "ai.run",
        "hubspot.create_note",
        "workflow.end_foreach",
        "slack.send_channel",
      ],
    );

    const [list, exit, foreach, draft, note, , slack] = wf.steps ?? [];
    assert.equal(list.config?.stage, "{{input.stage}}");
    assert.equal(list.config?.limit, "{{input.limit}}");
    assert.equal(exit.config?.when, "{{steps.1.output.empty}}");
    assert.equal(foreach.config?.items, "{{steps.1.output.tickets}}");
    assert.equal(foreach.config?.max_iterations, "{{input.limit}}");
    assert.equal(foreach.config?.item_var, "ticket");
    assert.match(String(draft.config?.prompt), /\{\{ticket\.text\}\}/);
    assert.equal(note.config?.ticket_id, "{{ticket.id}}");
    assert.equal(note.config?.body, "{{previous.text}}");
    assert.equal(note.config?.on_error, "continue");
    assert.equal(slack.config?.channel, "{{input.slack_channel}}");
    assert.match(String(slack.config?.text), /\{\{steps\.3\.output\.count\}\}/);

    const byKey = new Map((wf.inputs ?? []).map((input) => [input.key, input]));
    assert.equal(byKey.get("slack_channel")?.required, true);
    assert.equal(byKey.get("stage")?.required, true);
    assert.equal(byKey.get("limit")?.required, false);
    assert.doesNotThrow(() =>
      validateWorkflowControlFlow(
        (wf.steps ?? []).map((step, i) => ({ ...step, id: `step-${i + 1}` })) as WorkflowStep[],
      ),
    );
  });

  it("refund approval retries fetch, pauses for operator approval, and gates changes on approval", () => {
    const wf = loadTemplate("hubspot-refund-approval");
    assert.equal(wf.name, "HubSpot: Refund Approval Gate");
    assert.deepEqual(
      wf.steps?.map((step) => step.type),
      [
        "hubspot.get_ticket",
        "ai.run",
        "approval.request",
        "hubspot.create_note",
        "hubspot.update_ticket",
        "slack.send_channel",
      ],
    );

    const [fetch, assess, approval, note, update, slack] = wf.steps ?? [];
    assert.equal(fetch.config?.ticket_id, "{{input.ticket_id}}");
    assert.equal(fetch.config?.on_error, "retry");
    assert.equal(fetch.config?.retry_attempts, "2");
    assert.equal(fetch.config?.retry_delay_ms, "500");
    assert.match(String(assess.config?.prompt), /\{\{steps\.1\.output\.text\}\}/);
    assert.equal(approval.type, "approval.request");
    assert.match(String(approval.config?.title), /\{\{steps\.1\.output\.id\}\}/);
    assert.match(String(approval.config?.message), /\{\{steps\.2\.output\.text\}\}/);
    for (const gated of [note, update, slack]) {
      assert.equal(gated.config?.when, "{{steps.3.output.approved}}");
    }
    assert.equal(note.config?.ticket_id, "{{steps.1.output.id}}");
    assert.match(String(note.config?.body), /\{\{steps\.3\.output\.decision\}\}/);
    assert.equal(update.config?.ticket_id, "{{steps.1.output.id}}");
    assert.equal(update.config?.stage, "{{input.approved_stage}}");
    assert.equal(slack.config?.channel, "{{input.slack_channel}}");

    const byKey = new Map((wf.inputs ?? []).map((input) => [input.key, input]));
    assert.equal(byKey.get("ticket_id")?.required, true);
    assert.equal(byKey.get("slack_channel")?.required, true);
    assert.equal(byKey.get("approved_stage")?.required, false);
    assert.doesNotThrow(() =>
      validateWorkflowControlFlow(
        (wf.steps ?? []).map((step, i) => ({ ...step, id: `step-${i + 1}` })) as WorkflowStep[],
      ),
    );
  });

  it("copies both shipped templates into a team with valid control flow", () => {
    withTeam(TEAM_ID, () => {
      for (const id of FLAGSHIP_IDS) {
        const source = loadTemplate(id);
        const copy = duplicateWorkflow(id, { name: `Team: ${id}` });
        assert.equal(copy.steps?.length, source.steps?.length);
        assert.doesNotThrow(() => validateWorkflowControlFlow(copy.steps ?? []));
      }
    });
  });
});

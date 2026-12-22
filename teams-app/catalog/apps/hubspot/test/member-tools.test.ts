import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { withTeam } from "../../../../bot/lib/paths.js";
import { updateTeam } from "../../../../bot/lib/team-settings.js";
import { createMaterializedTempTeam, removeTempTeam } from "../../../../test/temp-team.js";
import { buildHubspotMemberTools } from "../host/member-tools.js";

const TEAM = createMaterializedTempTeam("hubspot-member-tools");

type Assignment = {
  tools?: string[];
  procedures?: string[];
};

function toolNamesFor(permissions: Assignment): string[] {
  return withTeam(TEAM, () =>
    buildHubspotMemberTools({
      memberId: "hubspot-tools-test",
      secrets: { HUBSPOT_ACCESS_TOKEN: true },
      apps: [
        {
          id: "hubspot",
          assignment: { permissions },
        },
      ],
    }),
  ).map((tool) => tool.name);
}

after(() => removeTempTeam(TEAM));

describe("HubSpot chat member tools", () => {
  it("enables HubSpot in the temp team", () => {
    withTeam(TEAM, () => {
      updateTeam({ settings: { enabled_apps: ["hubspot"] } });
    });
  });

  it("exposes ticket writes and notes when those tools or procedures are assigned", () => {
    const names = toolNamesFor({
      tools: ["hubspot.tickets", "hubspot.notes"],
      procedures: ["hubspot.open-support-ticket", "hubspot.log-activity-note"],
    });
    assert.ok(names.includes("hubspot_search_tickets"));
    assert.ok(names.includes("hubspot_create_ticket"));
    assert.ok(names.includes("hubspot_create_note"));
    assert.equal(names.includes("hubspot_search_contacts"), false);
    assert.equal(names.includes("hubspot_list_deals"), false);
  });

  it("exposes contact search and create for hubspot.contacts or find-or-create-contact", () => {
    const byTool = toolNamesFor({ tools: ["hubspot.contacts"] });
    assert.ok(byTool.includes("hubspot_search_contacts"));
    assert.ok(byTool.includes("hubspot_create_contact"));
    assert.equal(byTool.includes("hubspot_list_deals"), false);

    const byProcedure = toolNamesFor({ procedures: ["hubspot.find-or-create-contact"] });
    assert.ok(byProcedure.includes("hubspot_search_contacts"));
    assert.ok(byProcedure.includes("hubspot_create_contact"));
    assert.equal(byProcedure.includes("hubspot_search_tickets"), false);
  });

  it("exposes deal list, pipeline list, and update for hubspot.deals or update-deal-stage", () => {
    const byTool = toolNamesFor({ tools: ["hubspot.deals"] });
    assert.ok(byTool.includes("hubspot_list_deals"));
    assert.ok(byTool.includes("hubspot_list_deal_pipelines"));
    assert.ok(byTool.includes("hubspot_update_deal"));
    assert.equal(byTool.includes("hubspot_search_contacts"), false);

    const byProcedure = toolNamesFor({ procedures: ["hubspot.update-deal-stage"] });
    assert.ok(byProcedure.includes("hubspot_list_deals"));
    assert.ok(byProcedure.includes("hubspot_list_deal_pipelines"));
    assert.ok(byProcedure.includes("hubspot_update_deal"));
  });
});

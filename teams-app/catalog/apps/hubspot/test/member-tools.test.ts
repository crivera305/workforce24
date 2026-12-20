import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildHubspotMemberTools } from "../host/member-tools.js";

const assigned = {
  memberId: "hubspot-tools-test",
  secrets: { HUBSPOT_ACCESS_TOKEN: true },
  apps: [
    {
      id: "hubspot",
      assignment: {
        permissions: {
          tools: ["hubspot.tickets", "hubspot.notes"],
          procedures: ["hubspot.open-support-ticket", "hubspot.log-activity-note"],
        },
      },
    },
  ],
};

describe("HubSpot chat member tools", () => {
  it("exposes ticket writes and notes when those tools or procedures are assigned", () => {
    const names = buildHubspotMemberTools(assigned).map((tool) => tool.name);
    assert.ok(names.includes("hubspot_search_tickets"));
    assert.ok(names.includes("hubspot_create_ticket"));
    assert.ok(names.includes("hubspot_create_note"));
  });
});

import assert from "node:assert/strict";
import { after, afterEach, before, describe, it } from "node:test";
import { withTeam } from "../../../../bot/lib/paths.js";
import { updateTeam, updateTeamSecrets } from "../../../../bot/lib/team-settings.js";
import { createMaterializedTempTeam, removeTempTeam } from "../../../../test/temp-team.js";
import {
  createHubSpotContact,
  listHubSpotDealPipelines,
  listHubSpotDeals,
  resolveHubSpotDealStageId,
  searchHubSpotContacts,
  updateHubSpotDeal,
} from "../host/hubspot.js";

const TEAM = createMaterializedTempTeam("hubspot-crm");
const originalFetch = globalThis.fetch;

type CapturedRequest = { url: string; method: string; body: unknown };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

before(() => {
  withTeam(TEAM, () => {
    updateTeam({ settings: { enabled_apps: ["hubspot"] } });
    updateTeamSecrets({ HUBSPOT_ACCESS_TOKEN: "pat-na1-test-token" });
  });
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

after(() => {
  globalThis.fetch = originalFetch;
  removeTempTeam(TEAM);
});

describe("HubSpot contact and deal API helpers", () => {
  it("searches contacts with OR filter groups across email, name, and company", async () => {
    const captured: CapturedRequest[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      captured.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return jsonResponse({
        total: 1,
        results: [
          {
            id: "101",
            properties: { email: "ada@example.com", firstname: "Ada", lastname: "Lovelace" },
          },
        ],
      });
    }) as typeof fetch;

    await withTeam(TEAM, async () => {
      const result = await searchHubSpotContacts({ query: "ada", limit: 10 });
      assert.equal(result.count, 1);
      assert.equal(result.contacts[0].id, "101");
      assert.equal(result.contacts[0].properties.email, "ada@example.com");
    });

    assert.equal(captured.length, 1);
    assert.equal(captured[0].url, "https://api.hubapi.com/crm/v3/objects/contacts/search");
    assert.equal(captured[0].method, "POST");
    const body = captured[0].body as {
      limit: number;
      filterGroups: Array<{ filters: Array<{ propertyName: string }> }>;
    };
    assert.equal(body.limit, 10);
    assert.deepEqual(
      body.filterGroups.map((group) => group.filters[0].propertyName),
      ["email", "firstname", "lastname", "company"],
    );
  });

  it("creates a contact and validates the email", async () => {
    const captured: CapturedRequest[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      captured.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return jsonResponse({
        id: "202",
        properties: {
          email: "grace@example.com",
          firstname: "Grace",
          lastname: "Hopper",
          company: "Navy",
        },
      });
    }) as typeof fetch;

    await withTeam(TEAM, async () => {
      await assert.rejects(
        () => createHubSpotContact({ email: "not-an-email" }),
        /valid contact email/,
      );
      const contact = await createHubSpotContact({
        email: "grace@example.com",
        firstName: "Grace",
        lastName: "Hopper",
        company: "Navy",
      });
      assert.equal(contact.id, "202");
      assert.equal(contact.properties.company, "Navy");
    });

    assert.equal(captured.length, 1);
    assert.equal(captured[0].url, "https://api.hubapi.com/crm/v3/objects/contacts");
    assert.deepEqual((captured[0].body as { properties: Record<string, string> }).properties, {
      email: "grace@example.com",
      firstname: "Grace",
      lastname: "Hopper",
      company: "Navy",
    });
  });

  it("lists deals with search filters and maps pipeline stages", async () => {
    const captured: CapturedRequest[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      captured.push({
        url,
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      if (url.endsWith("/crm/v3/pipelines/deals")) {
        return jsonResponse({
          results: [
            {
              id: "default",
              label: "Sales Pipeline",
              displayOrder: 0,
              stages: [
                { id: "appointmentscheduled", label: "Appointment Scheduled", displayOrder: 0, metadata: { probability: "0.2" } },
                { id: "closedwon", label: "Closed Won", displayOrder: 1, metadata: { probability: "1.0" } },
              ],
            },
          ],
        });
      }
      return jsonResponse({
        total: 1,
        results: [
          {
            id: "303",
            properties: { dealname: "Renewal", dealstage: "closedwon", amount: "5000" },
          },
        ],
      });
    }) as typeof fetch;

    await withTeam(TEAM, async () => {
      const pipelines = await listHubSpotDealPipelines();
      assert.equal(pipelines[0].label, "Sales Pipeline");
      assert.equal(pipelines[0].stages[1].probability, "1.0");
      const resolved = await resolveHubSpotDealStageId("Closed Won", "Sales Pipeline");
      assert.equal(resolved?.stageId, "closedwon");
      assert.equal(resolved?.pipelineId, "default");

      const result = await listHubSpotDeals({
        query: "Renewal",
        stageId: resolved?.stageId,
        pipelineId: resolved?.pipelineId,
        limit: 5,
      });
      assert.equal(result.count, 1);
      assert.equal(result.deals[0].properties.dealname, "Renewal");
    });

    const search = captured.find((req) => req.url.endsWith("/crm/v3/objects/deals/search"));
    assert.ok(search);
    const body = search.body as {
      limit: number;
      filterGroups: Array<{ filters: Array<{ propertyName: string; value: string }> }>;
    };
    assert.equal(body.limit, 5);
    assert.deepEqual(
      body.filterGroups[0].filters.map((filter) => [filter.propertyName, filter.value]),
      [
        ["dealname", "Renewal"],
        ["dealstage", "closedwon"],
        ["pipeline", "default"],
      ],
    );
  });

  it("updates deal properties and rejects empty updates", async () => {
    const captured: CapturedRequest[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      captured.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return jsonResponse({
        id: "303",
        properties: { dealname: "Renewal", dealstage: "closedwon", amount: "7500" },
      });
    }) as typeof fetch;

    await withTeam(TEAM, async () => {
      await assert.rejects(
        () => updateHubSpotDeal({ dealId: "303" }),
        /Nothing to update/,
      );
      const deal = await updateHubSpotDeal({
        dealId: "303",
        name: "Renewal",
        stageId: "closedwon",
        pipelineId: "default",
        amount: 7500,
      });
      assert.equal(deal.properties.dealstage, "closedwon");
      assert.equal(deal.properties.amount, "7500");
    });

    assert.equal(captured.length, 1);
    assert.equal(captured[0].url, "https://api.hubapi.com/crm/v3/objects/deals/303");
    assert.equal(captured[0].method, "PATCH");
    assert.deepEqual((captured[0].body as { properties: Record<string, string> }).properties, {
      dealname: "Renewal",
      dealstage: "closedwon",
      pipeline: "default",
      amount: "7500",
    });
  });
});

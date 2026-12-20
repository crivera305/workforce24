import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  matchHubSpotTicketStage,
  type HubSpotTicketPipeline,
} from "../host/hubspot.js";

const SAMPLE_PIPELINES: HubSpotTicketPipeline[] = [
  {
    id: "0",
    label: "Development Pipeline",
    displayOrder: 0,
    stages: [
      { id: "127325098", label: "Backlog", displayOrder: 0, ticketState: "OPEN" },
      { id: "1", label: "New", displayOrder: 1, ticketState: "OPEN" },
      { id: "1179111533", label: "Open", displayOrder: 2, ticketState: "OPEN" },
      { id: "127325099", label: "In Progress", displayOrder: 3, ticketState: "OPEN" },
      { id: "2", label: "Testing", displayOrder: 4, ticketState: "OPEN" },
      { id: "3", label: "Approved For Release", displayOrder: 5, ticketState: "OPEN" },
      { id: "4", label: "Closed", displayOrder: 6, ticketState: "CLOSED" },
    ],
  },
  {
    id: "148924273",
    label: "Sales",
    displayOrder: 1,
    stages: [
      { id: "252470295", label: "New", displayOrder: 0, ticketState: "OPEN" },
      { id: "252470296", label: "Waiting on contact", displayOrder: 1, ticketState: "OPEN" },
      { id: "252470298", label: "Closed", displayOrder: 2, ticketState: "CLOSED" },
    ],
  },
  {
    id: "980760358",
    label: "Customer Support",
    displayOrder: 2,
    stages: [
      { id: "1518726744", label: "New", displayOrder: 0, ticketState: "OPEN" },
      { id: "1518726745", label: "Waiting on contact", displayOrder: 1, ticketState: "OPEN" },
      { id: "1518726746", label: "Waiting on us", displayOrder: 2, ticketState: "OPEN" },
      { id: "1518726747", label: "Closed", displayOrder: 3, ticketState: "CLOSED" },
    ],
  },
];

describe("matchHubSpotTicketStage", () => {
  it("finds stages in non-Support pipelines even when a Customer Support pipeline exists", () => {
    const resolved = matchHubSpotTicketStage(SAMPLE_PIPELINES, "Open");
    assert.deepEqual(resolved, {
      stageId: "1179111533",
      stageLabel: "Open",
      pipelineId: "0",
      pipelineLabel: "Development Pipeline",
    });

    assert.equal(matchHubSpotTicketStage(SAMPLE_PIPELINES, "In Progress")?.stageId, "127325099");
    assert.equal(matchHubSpotTicketStage(SAMPLE_PIPELINES, "Testing")?.stageId, "2");
    assert.equal(matchHubSpotTicketStage(SAMPLE_PIPELINES, "Waiting on us")?.stageId, "1518726746");
  });

  it("prefers earlier displayOrder pipelines on shared stage names unless pipelineHint is provided", () => {
    const defaultNew = matchHubSpotTicketStage(SAMPLE_PIPELINES, "New");
    assert.equal(defaultNew?.pipelineLabel, "Development Pipeline");
    assert.equal(defaultNew?.stageId, "1");

    const supportNew = matchHubSpotTicketStage(SAMPLE_PIPELINES, "New", "Customer Support");
    assert.equal(supportNew?.pipelineLabel, "Customer Support");
    assert.equal(supportNew?.stageId, "1518726744");
  });

  it("supports matching by exact stage ID and partial stage label", () => {
    assert.equal(matchHubSpotTicketStage(SAMPLE_PIPELINES, "1179111533")?.stageLabel, "Open");
    assert.equal(
      matchHubSpotTicketStage(SAMPLE_PIPELINES, "approved")?.stageLabel,
      "Approved For Release",
    );
  });

  it("returns null for unknown stage or unknown explicit pipelineHint", () => {
    assert.equal(matchHubSpotTicketStage(SAMPLE_PIPELINES, "Nonexistent"), null);
    assert.equal(matchHubSpotTicketStage(SAMPLE_PIPELINES, "Open", "Customer Support"), null);
    assert.equal(matchHubSpotTicketStage(SAMPLE_PIPELINES, "Open", "Unknown Pipeline"), null);
  });
});

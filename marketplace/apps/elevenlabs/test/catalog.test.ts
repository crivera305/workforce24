import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getCatalogApp, readCatalogAppInstructions } from "../../../../bot/lib/catalog.js";
import { catalogAppsRoot } from "../../../../bot/lib/paths.js";
import { WORKFLOW_STEP_TYPES, stepTypeDefinition } from "../../../../bot/lib/workflow-steps.js";
import { workflowSteps } from "../host/workflow.js";

describe("ElevenLabs catalog app", () => {
  it("loads elevenlabs catalog definitions and instructions", () => {
    const el = getCatalogApp("elevenlabs");
    assert.equal(el?.id, "elevenlabs");
    assert.equal(el?.name, "ElevenLabs");
    assert.ok(el?.tools.includes("elevenlabs.agents"));
    assert.ok(el?.tools.includes("elevenlabs.calls"));
    assert.ok(readCatalogAppInstructions("elevenlabs").includes("ElevenLabs"));
  });

  it("registers all elevenlabs workflow step types", () => {
    const expected = [
      "elevenlabs.list_agents",
      "elevenlabs.list_conversations",
      "elevenlabs.outbound_call",
      "elevenlabs.get_conversation",
      "elevenlabs.text_to_speech",
    ];
    for (const type of expected) {
      const def = stepTypeDefinition(type);
      assert.ok(def, `expected step type ${type}`);
      assert.ok(WORKFLOW_STEP_TYPES.some((t) => t.type === type));
    }
  });

  it("keeps conversation fetch scoped to ElevenLabs", () => {
    const step = workflowSteps.find((item) => item.type === "elevenlabs.list_conversations");
    assert.ok(step);
    assert.equal(
      step.fields.some((field) => field.key === "skip_ticketed"),
      false,
    );
    assert.doesNotMatch(step.description, /HubSpot/i);
    const workflowSrc = readFileSync(join(catalogAppsRoot, "elevenlabs", "host", "workflow.ts"), "utf8");
    assert.doesNotMatch(workflowSrc, /hubspot/i);
    assert.doesNotMatch(workflowSrc, /skip_ticketed/);
  });

  it("does not import Twilio team secrets to link a phone number", () => {
    const hostSrc = readFileSync(join(catalogAppsRoot, "elevenlabs", "host", "elevenlabs.ts"), "utf8");
    const routesSrc = readFileSync(join(catalogAppsRoot, "elevenlabs", "ui", "routes.ts"), "utf8");
    const uiSrc = readFileSync(join(catalogAppsRoot, "elevenlabs", "ui", "index.js"), "utf8");
    assert.doesNotMatch(hostSrc, /TWILIO_/);
    assert.doesNotMatch(hostSrc, /importTwilioPhoneNumberToElevenLabs/);
    assert.doesNotMatch(routesSrc, /import-twilio-number/);
    assert.doesNotMatch(uiSrc, /Import from Twilio/);
  });
});

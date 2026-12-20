import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getCatalogApp, readCatalogAppInstructions } from "../../../../bot/lib/catalog.js";
import { WORKFLOW_STEP_TYPES, stepTypeDefinition } from "../../../../bot/lib/workflow-steps.js";

describe("Twilio catalog app", () => {
  it("loads twilio catalog definitions and instructions", () => {
    const tw = getCatalogApp("twilio");
    assert.equal(tw?.id, "twilio");
    assert.equal(tw?.name, "Twilio");
    assert.ok(tw?.tools.includes("twilio.numbers"));
    assert.ok(tw?.tools.includes("twilio.sms"));
    assert.ok(tw?.tools.includes("twilio.calls"));
    assert.ok(readCatalogAppInstructions("twilio").includes("Twilio"));
  });

  it("registers all twilio workflow step types", () => {
    const expected = [
      "twilio.send_sms",
      "twilio.list_messages",
      "twilio.make_call",
      "twilio.list_numbers",
    ];
    for (const type of expected) {
      const def = stepTypeDefinition(type);
      assert.ok(def, `expected step type ${type}`);
      assert.ok(WORKFLOW_STEP_TYPES.some((t) => t.type === type));
    }
  });
});

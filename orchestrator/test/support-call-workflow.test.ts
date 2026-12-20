import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { teamRoot } from "../bot/lib/paths.js";

describe("customer support call workflow composition", () => {
  it("dedupes HubSpot tickets in workflow steps instead of the ElevenLabs app", () => {
    const raw = readFileSync(
      join(teamRoot, "1", "workflows", "customer-support-call-to-hubspot", "workflow.yaml"),
      "utf8",
    );
    assert.doesNotMatch(raw, /skip_ticketed/);
    assert.match(raw, /type: elevenlabs\.list_conversations/);
    assert.match(raw, /type: hubspot\.list_tickets/);
    assert.match(raw, /type: elevenlabs\.get_conversation/);
  });
});

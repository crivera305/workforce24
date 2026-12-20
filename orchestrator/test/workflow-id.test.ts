import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { newWorkflowId } from "../bot/lib/org.js";

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The id shape every route regex in ui/server.ts and ui/public/app.js accepts. */
const ROUTE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

describe("newWorkflowId", () => {
  it("returns a v4 UUID", () => {
    assert.match(newWorkflowId(), UUID_V4);
  });

  it("is unique across calls", () => {
    const ids = new Set(Array.from({ length: 500 }, () => newWorkflowId()));
    assert.equal(ids.size, 500);
  });

  it("stays routable: matches the path-segment pattern used by every API route", () => {
    for (let i = 0; i < 50; i += 1) {
      assert.match(newWorkflowId(), ROUTE_ID);
    }
  });

  it("is filesystem-safe as a directory name", () => {
    const id = newWorkflowId();
    assert.equal(id, id.trim());
    assert.doesNotMatch(id, /[/\\]|\.\.|[\s\x00-\x1f]/);
  });
});

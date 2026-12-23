import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseByteRange } from "../ui/routes/members.js";

describe("workspace video byte ranges", () => {
  it("parses standard, open-ended, and suffix ranges", () => {
    assert.deepEqual(parseByteRange("bytes=0-99", 1000), { start: 0, end: 99 });
    assert.deepEqual(parseByteRange("bytes=500-", 1000), { start: 500, end: 999 });
    assert.deepEqual(parseByteRange("bytes=-100", 1000), { start: 900, end: 999 });
    assert.deepEqual(parseByteRange("bytes=900-5000", 1000), { start: 900, end: 999 });
    assert.deepEqual(parseByteRange("bytes=0-0", 1), { start: 0, end: 0 });
    assert.equal(parseByteRange(undefined, 1000), null);
  });

  it("rejects malformed or unsatisfiable ranges", () => {
    for (const header of [
      "bytes=",
      "bytes=-",
      "bytes=abc-def",
      "bytes=0-10,20-30",
      "bytes=1000-",
      "bytes=5-2",
      "bytes=-0",
    ]) {
      assert.equal(parseByteRange(header, 1000), "invalid", header);
    }
    assert.equal(parseByteRange("bytes=0-", 0), "invalid");
    assert.equal(parseByteRange("bytes=-10", 0), "invalid");
  });
});

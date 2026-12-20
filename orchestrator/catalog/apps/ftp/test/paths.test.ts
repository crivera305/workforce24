import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatFtpEntries,
  normalizeRemoteRoot,
  resolveRemotePath,
} from "../host/ftp.js";

describe("normalizeRemoteRoot", () => {
  it("normalizes configured roots", () => {
    assert.equal(normalizeRemoteRoot(""), "/");
    assert.equal(normalizeRemoteRoot("/"), "/");
    assert.equal(normalizeRemoteRoot("incoming/"), "/incoming");
    assert.equal(normalizeRemoteRoot("/clients/acme//2026/"), "/clients/acme/2026");
    assert.equal(normalizeRemoteRoot(".\\drop"), "/drop");
  });
});

describe("resolveRemotePath", () => {
  it("joins relative paths onto the root", () => {
    assert.equal(resolveRemotePath("/incoming", "a.txt"), "/incoming/a.txt");
    assert.equal(resolveRemotePath("/incoming", "sub/dir/a.txt"), "/incoming/sub/dir/a.txt");
    assert.equal(resolveRemotePath("/", "a.txt"), "/a.txt");
    assert.equal(resolveRemotePath(null, "a.txt"), "/a.txt");
    assert.equal(resolveRemotePath("", "./a.txt"), "/a.txt");
  });

  it("refuses escapes instead of silently rewriting them", () => {
    assert.throws(() => resolveRemotePath("/incoming", "../secrets.txt"), /\.\./);
    assert.throws(() => resolveRemotePath("/incoming", "sub/../../etc/passwd"), /\.\./);
    assert.throws(() => resolveRemotePath("/incoming", "/etc/passwd"), /relative/i);
    assert.throws(() => resolveRemotePath("/incoming", "  "), /required/i);
    assert.throws(() => resolveRemotePath("/incoming", "a.txt\r\nDELE b.txt"), /line break/i);
  });
});

describe("formatFtpEntries", () => {
  it("renders dirs with a trailing slash and file sizes", () => {
    const text = formatFtpEntries("/in", [
      { name: "sub", type: "dir", size: null, modified: null },
      { name: "a.txt", type: "file", size: 12, modified: "2026-01-02T03:04:05Z" },
    ]);
    assert.match(text, /\/in \(2 entries\)/);
    assert.match(text, /- sub\//);
    assert.match(text, /- a\.txt — 12 B — 2026-01-02T03:04:05Z/);
  });

  it("handles an empty folder", () => {
    assert.equal(formatFtpEntries("/in", []), "No files in /in.");
  });
});

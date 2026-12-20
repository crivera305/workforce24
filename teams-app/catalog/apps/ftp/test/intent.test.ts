import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseFtpIntent } from "../host/ftp-intent.js";

describe("parseFtpIntent", () => {
  it("ignores messages that do not mention FTP", () => {
    assert.equal(parseFtpIntent("download report.pdf"), null);
    assert.equal(parseFtpIntent("list the files"), null);
    assert.equal(parseFtpIntent("upload my notes to slack"), null);
  });

  it("parses list requests", () => {
    assert.deepEqual(parseFtpIntent("list the files on ftp"), { kind: "list", path: null });
    assert.deepEqual(parseFtpIntent("show me what's on the FTP server"), { kind: "list", path: null });
    assert.deepEqual(parseFtpIntent("what is in `/uploads/2026` on ftp?"), {
      kind: "list",
      path: "/uploads/2026",
    });
    assert.deepEqual(parseFtpIntent("browse ftp in reports"), { kind: "list", path: "reports" });
  });

  it("parses download requests", () => {
    assert.deepEqual(parseFtpIntent("download `reports/q4.csv` from ftp"), {
      kind: "download",
      remote_path: "reports/q4.csv",
    });
    assert.deepEqual(parseFtpIntent("grab invoices/2026-01.pdf off the ftp server"), {
      kind: "download",
      remote_path: "invoices/2026-01.pdf",
    });
  });

  it("parses upload requests", () => {
    assert.deepEqual(parseFtpIntent("upload `exports/report.csv` to ftp as drops/report.csv"), {
      kind: "upload",
      local_path: "exports/report.csv",
      remote_path: "drops/report.csv",
    });
    assert.deepEqual(parseFtpIntent("upload notes.txt to the ftp server"), {
      kind: "upload",
      local_path: "notes.txt",
      remote_path: null,
    });
  });

  it("prefers upload over download when both words appear", () => {
    assert.equal(parseFtpIntent("upload a.txt to ftp, do not download anything")?.kind, "upload");
  });

  it("parses delete requests and requires explicit confirmation", () => {
    assert.deepEqual(parseFtpIntent("delete `old/report.csv` from ftp"), {
      kind: "delete",
      remote_path: "old/report.csv",
      confirmed: false,
    });
    assert.deepEqual(parseFtpIntent("delete old/report.csv on ftp, confirmed"), {
      kind: "delete",
      remote_path: "old/report.csv",
      confirmed: true,
    });
  });

  it("keeps traversal segments so the resolver can reject them", () => {
    assert.deepEqual(parseFtpIntent("download ../secrets.txt from ftp"), {
      kind: "download",
      remote_path: "../secrets.txt",
    });
    assert.throws(
      () => parseFtpIntent("download ../secrets.txt from ftp", { resolve: true }),
      /\.\./,
    );
    assert.throws(
      () => parseFtpIntent("download `/etc/passwd` from ftp", { resolve: true }),
      /relative/i,
    );
  });

  it("does not fire on a question about FTP without an action verb", () => {
    assert.equal(parseFtpIntent("what is ftp?"), null);
    assert.equal(parseFtpIntent("is the ftp app enabled?"), null);
  });
});

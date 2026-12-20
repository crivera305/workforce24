import assert from "node:assert/strict";
import { describe, it } from "node:test";
import plugin from "../plugin.js";
import { buildFtpMemberTools } from "../host/member-tools.js";

describe("FTP chat member tools", () => {
  it("registers member tools on the drop-in plugin", () => {
    assert.equal(typeof plugin.buildMemberTools, "function");
  });

  it("exposes assigned FTP tools for direct chat use", () => {
    const names = buildFtpMemberTools({
      memberId: "ftp-tools-test",
      secrets: { FTP_HOST: true, FTP_USER: true, FTP_PASSWORD: true },
      apps: [
        {
          id: "ftp",
          assignment: {
            permissions: {
              tools: ["ftp.list", "ftp.download", "ftp.upload", "ftp.delete"],
              procedures: ["ftp.list-remote-files"],
            },
          },
        },
      ],
    }).map((tool) => tool.name);
    assert.deepEqual(names, ["ftp_list", "ftp_download", "ftp_upload", "ftp_delete"]);
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { markdownToSlackMrkdwn, sanitizeSlackUploadName } from "../host/slack.js";

describe("markdownToSlackMrkdwn", () => {
  it("converts bold, headings, links, strikethrough, and star bullets for Slack", () => {
    const md = [
      "**PR Review & Risk Brief**",
      "## 1. Review Priority Order",
      "1. **#32 (fixes-features-after-migration)**: High priority.",
      "* **#32 (High Risk)**: Touches DB migrations.",
      "See [PR #32](https://github.com/team/repo/pull/32) and ~~old~~ `**keep_code**`.",
    ].join("\n");

    const expected = [
      "*PR Review & Risk Brief*",
      "*1. Review Priority Order*",
      "1. *#32 (fixes-features-after-migration)*: High priority.",
      "• *#32 (High Risk)*: Touches DB migrations.",
      "See <https://github.com/team/repo/pull/32|PR #32> and ~old~ `**keep_code**`.",
    ].join("\n");

    assert.equal(markdownToSlackMrkdwn(md), expected);
  });

  it("leaves fenced code blocks untouched", () => {
    const md = "```ts\nconst x = **not_bold**;\n```";
    assert.equal(markdownToSlackMrkdwn(md), md);
  });

  it("sanitizes Slack upload filenames", () => {
    assert.equal(sanitizeSlackUploadName("Screenshot 2026-12-12 at 8.20.37 AM.png"), "Screenshot_2026-12-12_at_8.20.37_AM.png");
    assert.equal(sanitizeSlackUploadName("../../etc/passwd"), "passwd");
  });

  it("converts markdown tables into Slack-readable bullets", () => {
    const md = [
      "Runs this week:",
      "| Execution | When | Status | Error |",
      "|---|---|---|---|",
      "| EX-00007 | Wed Dec 10 | running (stalled) | Ticket ID is required |",
      "| EX-00008 | Thu Dec 11 | failed | same error |",
      "",
      "| Field | Value |",
      "|---|---|",
      "| Ticket ID | 52635271446 |",
      "| Stage | Backlog |",
    ].join("\n");

    const out = markdownToSlackMrkdwn(md);
    assert.match(
      out,
      /• \*EX-00007\* — \*When:\* Wed Dec 10 · \*Status:\* running \(stalled\) · \*Error:\* Ticket ID is required/,
    );
    assert.match(out, /• \*EX-00008\* — \*When:\* Thu Dec 11 · \*Status:\* failed · \*Error:\* same error/);
    assert.match(out, /• \*Ticket ID:\* 52635271446/);
    assert.match(out, /• \*Stage:\* Backlog/);
    assert.equal(out.includes("|---|"), false);
  });
});

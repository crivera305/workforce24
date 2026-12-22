import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  LONG_REPLY_CHARS,
  SUMMARY_MAX_CHARS,
  buildReplyTldr,
  extractReplyTldr,
  isLongReply,
  summarizeReplyText,
} from "../bot/lib/reply-tldr.js";

const ROOT = join(import.meta.dirname, "..");

describe("reply TL;DR derivation", () => {
  it("extracts an explicit TL;DR", () => {
    const reply = [
      "**TL;DR:** The deploy is blocked on a failing migration test.",
      "",
      "## Details",
      "- Fix the migration ordering first.",
      "- Re-run the suite in the 7.2 container.",
    ].join("\n");
    assert.equal(
      extractReplyTldr(reply),
      "The deploy is blocked on a failing migration test.",
    );
    assert.equal(buildReplyTldr(reply), "The deploy is blocked on a failing migration test.");

    assert.equal(
      buildReplyTldr("## TL;DR\n\nShip after adding the 7.2 check.\n\n## Why\nLots of detail."),
      "Ship after adding the 7.2 check.",
    );
    assert.equal(
      buildReplyTldr("**TL;DR:**\n\n- First point.\n- Second point.\n\n## Body\nMore."),
      "First point. Second point.",
    );

    // A natural spoken TL;DR longer than the extractive summary limit is kept whole.
    const spoken =
      "We still have 20 open Dependabot alerts. The JavaScript fixes are ready to go, but we have two Symfony CVEs that we can't address without upgrading from Symfony 4.4. There's also a mitigation that's currently turned off in the production config that we need to look at. Once those are addressed, I'd move on to the Crypto/WebSocket items and cleaning up the remaining secrets.";
    const conversational = `**TL;DR:** ${spoken}\n\n## Details\n- More.`;
    assert.equal(buildReplyTldr(conversational), spoken);
  });

  it("derives a concise summary for long replies and leaves short replies alone", () => {
    const longReply = [
      "# Test Plan — PR #32 (`fixes-features-after-migration` → `master`)",
      "",
      "**Scope check (just now):** open PRs unchanged — #32 is the only non-docs change queued for master; #49 docs-only; #43 draft/stale. No new commits on the release since the last plan.",
      "",
      "**Stack:** PHPUnit via `make test-phpunit`; browser checks via authenticated Playwright. Every suite must run on PHP 7.2 before sign-off.",
      "",
      "## 1. Happy paths",
      "| Area | Test |",
      "| --- | --- |",
      "| Company CRUD | Admin creates / edits / deactivates a company. |",
      "| Broadcast messages | Send as super admin and render in the participant view. |",
      "",
      "## 2. Edge cases",
      "- Participant with no documents; duplicate upload; oversized file.",
      "- Graph report with null, zero, and 1k+ rows.",
    ].join("\n");
    assert.ok(longReply.length > LONG_REPLY_CHARS);
    assert.equal(isLongReply(longReply), true);

    const tldr = buildReplyTldr(longReply);
    assert.ok(tldr.length > 0);
    assert.ok(tldr.length <= SUMMARY_MAX_CHARS, `summary too long: ${tldr.length}`);
    assert.match(tldr, /^Test Plan — PR #32/);
    assert.equal(tldr.includes("Happy paths"), false);
    assert.equal(tldr.includes("Edge cases"), false);
    assert.equal(tldr.includes("|"), false);

    assert.equal(summarizeReplyText("Short answer."), "Short answer.");
    assert.equal(isLongReply("Short answer."), false);
    assert.equal(buildReplyTldr("Short answer."), "");
    assert.equal(buildReplyTldr(""), "");
  });

  it("persists TL;DR on assistant messages, backfills older chats, and renders the card", () => {
    const chatSource = [
      "member-chat.ts",
      "member-chat-types.ts",
      "member-chat-store.ts",
      "member-chat-runtime.ts",
      "member-prompt.ts",
    ]
      .map((file) => readFileSync(join(ROOT, "bot/lib", file), "utf8"))
      .join("\n");
    assert.match(chatSource, /import \{ buildReplyTldr \} from "\.\/reply-tldr\.js";/);
    assert.match(chatSource, /tldr\?: string;/);
    assert.match(chatSource, /const replyTldr = buildReplyTldr\(reply\);/);
    assert.match(chatSource, /\.\.\.\(replyTldr \? \{ tldr: replyTldr \} : \{\}\),/);
    assert.match(chatSource, /Backfill TL;DRs for older long assistant replies/);
    assert.match(chatSource, /Write the spoken TL;DR like a person talking, not a technical summary/);
    assert.match(chatSource, /use first person/);
    assert.match(chatSource, /Spoken TL;DR example:/);

    const renderScript = readFileSync(
      join(ROOT, "ui/client/app/09-member-chat-and-logs.js"),
      "utf8",
    );
    assert.match(renderScript, /memberVoiceMessageTldr\(m\)/);
    assert.match(renderScript, /memberVoiceMessageBodyForDisplay\(m\)/);
    assert.match(renderScript, /class="chat-tldr"/);
    assert.match(renderScript, /<span class="chat-tldr-label">TL;DR<\/span>/);

    const voiceScript = readFileSync(join(ROOT, "ui/client/app/19-member-voice.js"), "utf8");
    assert.match(voiceScript, /function memberVoiceMessageTldr/);
    assert.match(voiceScript, /function memberVoiceMessageBodyForDisplay/);
    assert.match(voiceScript, /memberVoiceSpeak\(config, msg\.content, \{ key: `msg:\$\{idx\}`, tldr: msg\.tldr \}\);/);

    const css = readFileSync(join(ROOT, "ui/client/styles/15-member-voice.css"), "utf8");
    assert.match(css, /\.chat-tldr \{/);
    assert.match(css, /\.chat-tldr-label \{/);
    assert.match(css, /\.chat-tldr-text \{/);
  });
});

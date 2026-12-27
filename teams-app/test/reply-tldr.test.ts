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
    assert.ok(tldr.length > 300, `summary should cover more than the intro: ${tldr.length}`);
    assert.equal(tldr.includes("|"), false);
    // Draws from later sections too, not only the first paragraph.
    assert.match(tldr, /Company CRUD|Broadcast messages/);
    assert.match(tldr, /Participant with no documents|Graph report/);

    assert.equal(summarizeReplyText("Short answer."), "Short answer.");
    assert.equal(isLongReply("Short answer."), false);
    assert.equal(buildReplyTldr("Short answer."), "");
    assert.equal(buildReplyTldr(""), "");
  });

  it("strips emojis from explicit and derived TL;DR text", () => {
    assert.equal(
      buildReplyTldr("**TL;DR:** Ship it today 🎉🚀 — tests are green ✅.\n\n## Details\nMore."),
      "Ship it today — tests are green.",
    );
    const reply = [
      "Ah, great question! 😄 While I'm flattered you're thinking big, I should be upfront: I'm really just a customer support assistant, not a world-domination strategist. 👋 But if we're talking about taking over customer support instead, here are five things you could do to help me be the best I can be:",
      "",
      "1. **Grant me tool access** — Enable support platform integrations 🔌 so I can look up tickets, respond to customers, and keep records up to date without asking you to copy everything over.",
      "2. **Connect me to your knowledge base** — Upload support playbooks, product guides, and fresh FAQ updates 📚 so I can give accurate answers instead of guessing.",
      "3. **Define clear escalation workflows** — Set up automatic handoffs for complex cases, billing issues, and technical problems so the right humans get pulled in quickly.",
      "4. **Give me a delegation roster** — Add other team members or specialized assistants so I can triage and route work to them.",
      "5. **Set me up with Slack or email** — Keep things moving with the team 💬 so I can monitor inboxes, respond promptly, and flag urgent issues.",
    ].join("\n");
    const tldr = buildReplyTldr(reply);
    assert.ok(tldr.length > 0);
    assert.equal(/\p{Extended_Pictographic}/u.test(tldr), false, `emoji leaked: ${tldr}`);
    assert.equal(tldr.includes("😄"), false);
    assert.match(tldr, /customer support assistant/);
    assert.match(tldr, /Grant me tool access/);
    assert.match(tldr, /Connect me to your knowledge base/);
    assert.match(tldr, /Set me up with Slack or email/);
  });

  it("summarizes key points across the whole reply, not only the first paragraph", () => {
    const reply = [
      "Ah, great question! While I'm flattered you're thinking big, I should be upfront: I'm really just a customer support assistant, not a world-domination strategist. But if we're talking about taking over customer support instead, here are 5 things you could do:",
      "",
      "1. **Grant me tool access** — I don't have direct access to your helpdesk, email, or chat tools yet.",
      "2. **Connect me to your knowledge base** — Uploading more support playbooks would make me more effective.",
      "3. **Define clear escalation workflows** — Automated workflows for complex cases would help.",
      "4. **Give me a delegation roster** — I could triage and route work to specialists.",
      "5. **Set me up with Slack or email** — So I can monitor inboxes and respond to customers.",
    ].join("\n");
    const tldr = buildReplyTldr(reply);
    assert.ok(tldr.length > 0);
    assert.ok(tldr.length <= SUMMARY_MAX_CHARS, `summary too long: ${tldr.length}`);
    assert.ok(tldr.length > 250, `summary too short: ${tldr.length}`);
    assert.match(tldr, /customer support assistant/);
    for (const label of [
      "tool access",
      "knowledge base",
      "escalation workflows",
      "delegation roster",
      "Slack or email",
    ]) {
      assert.ok(tldr.includes(label), `summary missing "${label}": ${tldr}`);
    }
  });

  it("persists TL;DR on assistant messages and renders the card", () => {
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

    const voiceScript = [
      "19-member-voice.js",
      "19v3-member-voice-summary.js",
    ]
      .map((file) => readFileSync(join(ROOT, "ui/client/app", file), "utf8"))
      .join("\n");
    assert.match(voiceScript, /function memberVoiceMessageTldr/);
    assert.match(voiceScript, /function memberVoiceMessageBodyForDisplay/);
    assert.match(voiceScript, /memberVoiceSpeak\(config, msg\.content, \{ key: `msg:\$\{idx\}`, tldr: memberVoiceMessageTldr\(msg\) \}\);/);

    const css = readFileSync(join(ROOT, "ui/client/styles/15-member-voice.css"), "utf8");
    assert.match(css, /\.chat-tldr \{/);
    assert.match(css, /\.chat-tldr-label \{/);
    assert.match(css, /\.chat-tldr-text \{/);
  });
});

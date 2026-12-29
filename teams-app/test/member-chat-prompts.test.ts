import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";
import { readClientAppSource } from "../ui/client-source.js";

describe("member chat prompt picker", () => {
  const html = () => readFileSync(join(projectRoot, "ui/public/index.html"), "utf8");
  const js = () => readClientAppSource();
  const promptsJson = () =>
    JSON.parse(readFileSync(join(projectRoot, "catalog/proactivity-prompts.json"), "utf8")) as Array<{
      id: string;
      title: string;
      prompt: string;
      category: string;
      tags?: string[];
      apps?: string[];
    }>;
  const pickerSrc = () =>
    readFileSync(join(projectRoot, "ui/client/app/19c-member-prompt-picker.js"), "utf8");
  const css = () =>
    readFileSync(join(projectRoot, "ui/client/styles/16-member-prompt-picker.css"), "utf8");

  it("replaces the old prompt rows with a category-driven prompt library", () => {
    const page = html();
    assert.equal(page.includes('id="mw-prompt-picker"'), true);
    assert.equal(page.includes("mw-suggestions-row"), false);
    assert.equal(page.includes("mw-suggestions-row-outcomes"), false);
  });

  it("defaults straight to the proactivity library without type tabs", () => {
    const src = pickerSrc();
    assert.equal(src.includes("function memberPromptPickerTypeDefs"), false);
    assert.equal(src.includes("data-mw-prompt-type"), false);
    assert.equal(src.includes("Choose a type to browse app actions"), false);
    assert.equal(src.includes("function memberPromptPickerProactivityPanelHtml"), true);
    assert.equal(src.includes("memberPromptPickerProactivityPanelHtml()"), true);
    assert.equal(src.includes("memberPromptPickerState.proactivityCategory"), true);
  });

  it("omits the removed type, header, and tailored banner copy", () => {
    const src = pickerSrc();
    for (const removed of [
      "function memberPromptPickerAppsPanelHtml",
      "data-mw-prompt-app",
      "function memberPromptPickerWorkspacePanelHtml",
      "function memberPromptPickerSkillsPanelHtml",
      "Proactivity prompts",
      "Matched to ${escapeHtml(memberName)}",
      "Tailored for ${memberName}",
      "hidden — connect the required apps to unlock them.",
      "data-mw-proactivity-scope",
      "Show all ${total}",
      "Tailor to ${escapeHtml(memberName)}",
      "mw-proactivity-tailored",
      "mw-proactivity-count",
    ]) {
      assert.equal(src.includes(removed), false, `expected picker to omit ${removed}`);
    }
  });

  it("opens a searchable, filterable, sortable proactivity library", () => {
    const src = pickerSrc();
    assert.equal(src.includes("function memberPromptPickerProactivityList"), true);
    assert.equal(src.includes('id="mw-proactivity-search"'), true);
    assert.equal(src.includes('id="mw-proactivity-category"'), true);
    assert.equal(src.includes('id="mw-proactivity-app"'), true);
    assert.equal(src.includes('id="mw-proactivity-sort"'), true);
    assert.equal(src.includes('["recommended", "Recommended"]'), true);
    assert.equal(src.includes('["title", "Title A–Z"]'), true);
    assert.equal(src.includes('["category", "Category"]'), true);
    assert.equal(src.includes("tokens.every((token) => haystack.includes(token))"), true);
    assert.equal(src.includes("data-mw-prompt-clear"), true);
    assert.equal(src.includes("No prompts match those filters"), true);
    assert.equal(src.includes("renderMemberProactivityResults"), true);
  });

  it("ships an extensible proactivity prompt dataset shared with the client bundle", () => {
    const prompts = promptsJson();
    const ids = prompts.map((item) => item.id);
    assert.ok(ids.length >= 60, `expected at least 60 prompts, found ${ids.length}`);
    assert.equal(new Set(ids).size, ids.length, "prompt ids must be unique");
    assert.equal(prompts.some((item) => item.title === "What needs my attention today?"), true);
    for (const category of [
      "Operations",
      "Engineering",
      "Sales",
      "Support",
      "Marketing",
      "Finance",
      "Team",
      "Data",
    ]) {
      assert.equal(prompts.some((item) => item.category === category), true, `${category} prompts`);
    }
    assert.equal(prompts.every((item) => typeof item.prompt === "string" && item.prompt.length > 0), true);
    assert.equal(prompts.some((item) => Array.isArray(item.tags) && item.tags.length > 0), true);
    assert.equal(prompts.some((item) => Array.isArray(item.apps) && item.apps.length > 0), true);

    const bundle = js();
    assert.equal(bundle.includes("const MEMBER_PROACTIVITY_PROMPTS = ["), true);
    assert.equal(bundle.includes("What needs my attention today?"), true);
  });

  it("wires the picker into member chat and resets state per member", () => {
    const src = js();
    assert.equal(src.includes("function renderMemberPromptPicker"), true);
    assert.equal(src.includes("renderMemberPromptPicker();"), true);
    assert.equal(src.includes("function resetMemberPromptPicker"), true);
    assert.equal(src.includes("resetMemberPromptPicker();"), true);
    assert.equal(src.includes("function fillMemberPromptComposer"), true);
    assert.equal(src.includes("function initMemberPromptPicker"), true);
    assert.equal(src.includes("initMemberPromptPicker();"), true);
    assert.equal(src.includes("mw-suggestions-row"), false);
  });

  it("prepopulates the active composer without submitting when a prompt is clicked", () => {
    const src = pickerSrc();
    assert.equal(src.includes("fillMemberPromptComposer(prompt);"), true);
    const promptClickStart = src.indexOf('const promptBtn = target.closest("[data-mw-prompt]");');
    assert.ok(promptClickStart > 0, "prompt card click handler should exist");
    const promptClickEnd = src.indexOf("});", promptClickStart);
    const promptClickBlock = src.slice(promptClickStart, promptClickEnd);
    assert.equal(promptClickBlock.includes("startChatFromHome"), false);
    assert.equal(src.includes("requestSubmit"), false);
    assert.equal(src.includes("startMemberPromptFromPicker"), false);
    assert.match(src, /function memberPromptPickerComposerTarget\(\)/);
    assert.match(src, /document\.getElementById\("chat-input"\)/);
    assert.match(src, /document\.getElementById\("chat-send"\)/);
    assert.match(src, /document\.getElementById\("mw-hero-input"\)/);
    assert.match(src, /document\.getElementById\("mw-hero-send"\)/);
    assert.match(src, /input\.value = text;/);
    assert.match(src, /syncComposerSendReady\(input, send\);/);
  });

  it("offers a schedule button on every prompt card that opens a prefilled schedule dialog", () => {
    const src = pickerSrc();
    const styles = css();

    assert.equal(src.includes('class="mw-prompt-card-wrap"'), true);
    assert.equal(src.includes('class="mw-prompt-schedule-btn"'), true);
    assert.equal(src.includes("data-mw-prompt-schedule"), true);
    assert.equal(src.includes("Automate this prompt"), true);
    // The schedule control must be a sibling of the card button, never nested inside it.
    assert.match(
      src,
      /<\/button>\s*<button\s+type="button"\s+class="mw-prompt-schedule-btn"/,
    );
    assert.equal(src.includes("function openPromptScheduleModal"), true);
    assert.equal(src.includes("openPromptScheduleModal({"), true);
    assert.equal(src.includes('id="prompt-schedule-form"'), true);
    assert.equal(src.includes('id="prompt-schedule-prompt"'), true);
    assert.equal(src.includes('id="prompt-schedule-name"'), true);
    assert.equal(src.includes('id="prompt-schedule-delivery"'), true);
    assert.equal(src.includes('id="prompt-schedule-slack-channel"'), true);
    assert.equal(src.includes('id="prompt-schedule-slack-who"'), true);
    assert.equal(src.includes('id="prompt-schedule-mode"'), true);
    assert.equal(src.includes('id="prompt-schedule-run-at"'), true);
    assert.equal(src.includes('id="prompt-schedule-interval"'), true);
    assert.equal(src.includes('id="prompt-schedule-time"'), true);
    assert.equal(src.includes('type="time"'), true);
    assert.equal(src.includes('id="prompt-schedule-days-wrap"'), true);
    assert.equal(src.includes("data-prompt-schedule-day"), true);
    assert.equal(src.includes('aria-label="Days of week"'), true);
    assert.equal(src.includes('label: "M"'), true);
    assert.equal(src.includes('label: "T"'), true);
    assert.equal(src.includes('label: "W"'), true);
    assert.equal(src.includes('label: "F"'), true);
    assert.equal(src.includes("Pick at least one day to repeat on."), true);
    assert.equal(src.includes("Runs on ${names.join(\", \")} at ${timeText}."), true);
    // Submitting creates the prompt schedule through the member schedules API.
    assert.match(src, /\/api\/members\/\$\{encodeURIComponent\(activeMemberId\)\}\/schedules/);
    assert.equal(src.includes("prompt: promptVal"), true);
    assert.equal(src.includes("prompt_title: safeTitle"), true);
    assert.equal(src.includes("interval_minutes: interval"), true);
    assert.equal(src.includes("time_of_day: timeOfDay"), true);
    assert.equal(src.includes("days_of_week: days.length ? days : null"), true);
    assert.equal(src.includes("timezone_offset_minutes: -new Date().getTimezoneOffset()"), true);
    assert.equal(src.includes("run_at: runAt.toISOString()"), true);
    assert.equal(src.includes("Automation created — ${labelVal}"), true);

    assert.match(styles, /\.mw-prompt-schedule-btn\s*\{/);
    assert.match(styles, /\.prompt-schedule-backdrop\s*\{/);
    assert.match(styles, /\.prompt-schedule-modal\s*\{/);
    assert.match(styles, /\.prompt-schedule-field\.hidden\s*\{[^}]*display:\s*none/);
    assert.match(styles, /\.prompt-schedule-day\s*\{/);
    assert.match(styles, /\.prompt-schedule-day\[aria-pressed="true"\]\s*\{/);
    assert.match(styles, /\.prompt-schedule-recurring-grid\s*\{/);
  });

  it("styles the proactivity toolbar, cards, and empty state", () => {
    const styles = css();
    assert.match(styles, /\.mw-prompt-toolbar\s*\{/);
    assert.match(styles, /\.mw-prompt-list\s*\{/);
    assert.match(styles, /\.mw-prompt-list > \*\s*\{[^}]*flex: 0 0 auto/);
    assert.match(styles, /#member-view \.mw-prompt-card\s*\{/);
    assert.match(styles, /\.mw-prompt-proactivity-card\s*\{/);
    assert.match(styles, /\.mw-prompt-empty\s*\{/);
    assert.match(styles, /@media \(max-width: 720px\)/);
    assert.equal(styles.includes(".mw-prompt-type-chip"), false);
    assert.equal(styles.includes(".mw-prompt-tailored"), false);
    assert.equal(styles.includes(".mw-prompt-app-chip"), false);
  });

  it("docks the prompt library in a left sidebar beside the chat", () => {
    const page = html();
    const heroStart = page.indexOf('id="mw-chat-home"');
    const threadStart = page.indexOf('id="mw-chat-thread"');
    assert.ok(heroStart > -1 && threadStart > heroStart, "expected chat home and thread markup");
    assert.equal(
      page.slice(heroStart, threadStart).includes('id="mw-prompt-picker"'),
      false,
      "prompt picker should no longer sit under the chat hero",
    );

    const sidebarStart = page.indexOf('<aside class="mw-prompt-sidebar"');
    assert.ok(sidebarStart > -1, "expected prompt sidebar markup");
    assert.ok(sidebarStart < heroStart, "prompt sidebar should precede the chat column");
    const sidebarEnd = page.indexOf("</aside>", sidebarStart);
    const sidebarMarkup = page.slice(sidebarStart, sidebarEnd);
    assert.equal(sidebarMarkup.includes('id="mw-prompt-sidebar"'), true);
    assert.equal(sidebarMarkup.includes('id="mw-prompt-picker"'), true);

    const styles = css();
    const sidebarBlock = styles.slice(
      styles.indexOf(".mw-prompt-sidebar {"),
      styles.indexOf(".mw-prompt-picker {"),
    );
    assert.match(sidebarBlock, /flex: 0 0 \d+px;/);
    assert.match(sidebarBlock, /width: \d+px;/);
    assert.match(sidebarBlock, /border-right: 1px solid/);
    assert.equal(sidebarBlock.includes("border-left: 1px solid"), false);
    assert.equal(
      /\.mw-chat-page\[data-chat-mode="thread"\] \.mw-prompt-sidebar\s*\{[^}]*display:\s*none;/.test(styles),
      false,
      "prompt sidebar should stay visible in thread mode",
    );
    assert.match(styles, /\.mw-prompt-picker\s*\{[^}]*flex: 1 1 0;/);
    assert.match(styles, /\.mw-prompt-list\s*\{[^}]*flex: 1 1 0;[^}]*min-height: 0;/);
    assert.match(styles, /@media \(max-width: 1680px\)[\s\S]*\.mw-prompt-sidebar\s*\{[^}]*width: 100%;[^}]*border-right: 0;/);
  });
});

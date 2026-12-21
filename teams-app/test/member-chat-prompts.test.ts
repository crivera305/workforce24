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

  it("starts by choosing a prompt type", () => {
    const src = pickerSrc();
    assert.equal(src.includes("function memberPromptPickerTypeDefs"), true);
    assert.equal(src.includes('id: "apps"'), true);
    assert.equal(src.includes('label: "Apps"'), true);
    assert.equal(src.includes('id: "proactivity"'), true);
    assert.equal(src.includes('label: "Proactivity"'), true);
    assert.equal(src.includes('id: "workspace"'), true);
    assert.equal(src.includes('id: "skills"'), true);
    assert.equal(src.includes("data-mw-prompt-type"), true);
    assert.equal(src.includes("Choose a type to browse app actions"), true);
  });

  it("shows actions available for each app after choosing Apps", () => {
    const src = pickerSrc();
    assert.equal(src.includes("function memberPromptPickerAppActions"), true);
    assert.equal(src.includes("memberPromptPickerAppActions(activeApp)"), true);
    assert.equal(src.includes("data-mw-prompt-app"), true);
    assert.equal(src.includes("memberPromptPickerAppsPanelHtml"), true);
    assert.equal(src.includes("MEMBER_SLASH_ACTION_OVERRIDES"), true);
    assert.equal(src.includes("Needs details"), true);
    assert.equal(src.includes("data-mw-prompt-mode"), true);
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
    assert.equal(src.includes("function startMemberPromptFromPicker"), true);
    assert.equal(src.includes("function fillMemberHeroPrompt"), true);
    assert.equal(src.includes("function initMemberPromptPicker"), true);
    assert.equal(src.includes("initMemberPromptPicker();"), true);
    assert.equal(src.includes("mw-suggestions-row"), false);
  });

  it("styles the type chips, app browser, and proactivity cards", () => {
    const styles = css();
    assert.match(styles, /\.mw-prompt-types\s*\{/);
    assert.match(styles, /#member-view \.mw-prompt-type-chip\s*\{/);
    assert.match(styles, /\.mw-prompt-app-chips\s*\{/);
    assert.match(styles, /\.mw-prompt-toolbar\s*\{/);
    assert.match(styles, /\.mw-prompt-list\s*\{/);
    assert.match(styles, /\.mw-prompt-list > \*\s*\{[^}]*flex: 0 0 auto/);
    assert.match(styles, /\.mw-prompt-card\s*\{/);
    assert.match(styles, /\.mw-prompt-proactivity-card\s*\{/);
    assert.match(styles, /@media \(max-width: 720px\)/);
  });
});

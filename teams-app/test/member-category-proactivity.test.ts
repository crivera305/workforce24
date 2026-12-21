import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { listCatalogMemberTemplates } from "../bot/lib/catalog.js";
import {
  MEMBER_CATEGORIES,
  normalizeMemberCategory,
} from "../bot/lib/member-categories.js";
import { withTeam } from "../bot/lib/paths.js";
import { projectRoot } from "../bot/lib/paths.js";
import { createMember, readMember, updateMember } from "../bot/lib/team.js";
import { createTeam, deleteTeam } from "../bot/lib/team-settings.js";
import { readClientAppSource } from "../ui/client-source.js";

describe("member categories", () => {
  it("normalizes known categories and falls back when empty", () => {
    assert.equal(MEMBER_CATEGORIES.includes("Operations"), true);
    assert.equal(normalizeMemberCategory("engineering"), "Engineering");
    assert.equal(normalizeMemberCategory("custom", "Operations"), "custom");
    assert.equal(normalizeMemberCategory("", "Operations"), "Operations");
  });

  it("persists, updates, and defaults a member's category", async () => {
    const teamId = `test-member-category-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    createTeam({ id: teamId, name: "Member Category Test Team" });
    try {
      await withTeam(teamId, async () => {
        const ceo = await createMember({
          id: "ceo-role",
          name: "CEO",
          description: "Sets direction and priorities.",
          model: "auto",
        });
        assert.equal(ceo.category, "Operations");
        assert.equal(readMember("ceo-role").category, "Operations");

        const engineer = await createMember({
          id: "eng-role",
          name: "Software Engineer",
          description: "Ships product changes.",
          category: "Engineering",
          model: "auto",
        });
        assert.equal(engineer.category, "Engineering");

        const explicit = await createMember({
          id: "custom-role",
          name: "Generalist",
          description: "Helps everywhere.",
          category: "Data",
          model: "auto",
        });
        assert.equal(explicit.category, "Data");

        const updated = await updateMember("ceo-role", { category: "Finance" });
        assert.equal(updated.category, "Finance");
        assert.equal(readMember("ceo-role").category, "Finance");
      });
    } finally {
      try {
        deleteTeam(teamId);
      } catch {
        // Already cleaned up.
      }
    }
  });

  it("catalog templates declare matching categories", () => {
    const templates = listCatalogMemberTemplates();
    const byId = new Map(templates.map((t) => [t.id, t]));
    assert.equal(byId.get("ceo")?.category, "Operations");
    assert.equal(byId.get("software-engineer")?.category, "Engineering");
  });
});

describe("category-tailored proactivity prompts UI", () => {
  const html = () => readFileSync(join(projectRoot, "ui/public/index.html"), "utf8");
  const pickerSrc = () =>
    readFileSync(join(projectRoot, "ui/client/app/19c-member-prompt-picker.js"), "utf8");
  const wizardSrc = () =>
    readFileSync(join(projectRoot, "ui/client/app/12-navigation-and-member-wizard.js"), "utf8");
  const css = () =>
    readFileSync(join(projectRoot, "ui/client/styles/16-member-prompt-picker.css"), "utf8");

  it("exposes a member category in settings, wizard, and top bar", () => {
    const page = html();
    assert.equal(page.includes('id="settings-category"'), true);
    assert.equal(page.includes('id="mw-member-category"'), true);
    assert.equal(page.includes('id="detail-category"'), true);

    const wizard = wizardSrc();
    assert.equal(wizard.includes("MW_ROLE_CATEGORY_OVERRIDES"), true);
    assert.equal(wizard.includes("category: normalizeMemberCategory(memberWizardState.category)"), true);
    assert.equal(wizard.includes("Proactive prompts in chat are matched to this category"), true);
  });

  it("hides proactivity prompts whose required apps are not connected", () => {
    const src = pickerSrc();
    assert.equal(src.includes("function memberPromptPickerAssignedAppIds"), true);
    assert.equal(src.includes("function memberPromptPickerProactivityMissingApps"), true);
    assert.equal(src.includes("function memberPromptPickerProactivityItemAvailable"), true);
    assert.equal(src.includes("function memberPromptPickerProactivityEligiblePrompts"), true);
    assert.equal(src.includes("memberPromptPickerProactivityEligiblePrompts().filter"), true);
    assert.equal(src.includes('data-mw-prompt-id="${escapeHtml(item.id || "")}"'), true);
    assert.equal(src.includes("Connect ${names} to use this prompt."), true);
    assert.equal(src.includes("hidden — connect the required apps to unlock them."), true);
    assert.equal(src.includes("matched to ${escapeHtml(memberName)}'s category and connected apps"), false);
    assert.equal(src.includes("Matched to ${escapeHtml(memberName)}'s category and connected apps"), true);

    const styles = css();
    assert.match(styles, /\.mw-prompt-tailored-note\s*\{/);
  });

  it("defaults proactivity prompts to the active member's category", () => {
    const src = pickerSrc();
    assert.equal(src.includes("function memberPromptPickerMemberCategory"), true);
    assert.equal(src.includes("function memberPromptPickerProactivityCategory"), true);
    assert.equal(src.includes("memberPromptPickerTailoredCount"), true);
    assert.equal(src.includes("proactivityCategory: null"), true);
    assert.equal(src.includes("Tailored for ${memberName} · ${memberCategory}"), true);
    assert.equal(src.includes("data-mw-proactivity-scope"), true);
    assert.equal(src.includes("Show all ${total}"), true);
    assert.equal(src.includes("Tailor to ${escapeHtml(memberName)} · ${escapeHtml(memberCategory)}"), true);

    const styles = css();
    assert.match(styles, /\.mw-prompt-tailored\s*\{/);
    assert.match(styles, /\.mw-prompt-tailored-pill\s*\{/);
    assert.match(styles, /\.mw-prompt-tailored-btn\s*\{/);
  });
});

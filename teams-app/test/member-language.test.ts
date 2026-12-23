import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  DEFAULT_MEMBER_LANGUAGE,
  MEMBER_LANGUAGES,
  isHybridMemberLanguage,
  memberLanguageLabel,
  memberLanguagePromptLines,
  normalizeMemberLanguage,
} from "../bot/lib/member-language.js";
import { buildMemberContext } from "../bot/lib/member-prompt.js";
import { projectRoot, withTeam } from "../bot/lib/paths.js";
import { createMember, readMember, updateMember } from "../bot/lib/team.js";
import { createTeam, deleteTeam } from "../bot/lib/team-settings.js";
import { readClientAppSource } from "../ui/client-source.js";

describe("member language", () => {
  it("normalizes supported languages, BCP-47 tags, labels, and fallbacks", () => {
    assert.equal(DEFAULT_MEMBER_LANGUAGE, "en");
    assert.equal(MEMBER_LANGUAGES.some((entry) => entry.id === "es"), true);
    assert.equal(normalizeMemberLanguage("es"), "es");
    assert.equal(normalizeMemberLanguage("ES"), "es");
    assert.equal(normalizeMemberLanguage("es-MX"), "es");
    assert.equal(normalizeMemberLanguage("Portuguese"), "pt");
    assert.equal(normalizeMemberLanguage(""), "en");
    assert.equal(normalizeMemberLanguage("not-a-language"), "en");
    assert.equal(normalizeMemberLanguage("not-a-language", "fr"), "fr");
    assert.equal(memberLanguageLabel("ja"), "Japanese");
    assert.equal(memberLanguageLabel(undefined), "English");
  });

  it("supports cross-language mixes and resolves composite ids before primary tags", () => {
    assert.equal(MEMBER_LANGUAGES.some((entry) => "mix" in entry && entry.mix), true);
    assert.equal(isHybridMemberLanguage("es"), false);
    assert.equal(isHybridMemberLanguage("es-en"), true);

    // Composite ids must win over their primary language tag (`es-en` ≠ Spanish).
    assert.equal(normalizeMemberLanguage("es-en"), "es-en");
    assert.equal(normalizeMemberLanguage("ES_EN"), "es-en");
    assert.equal(normalizeMemberLanguage("Spanglish"), "es-en");
    assert.equal(normalizeMemberLanguage("Hinglish"), "hi-en");
    assert.equal(normalizeMemberLanguage("Portuñol"), "es-pt");
    assert.equal(normalizeMemberLanguage("Franglais"), "fr-en");
    assert.equal(normalizeMemberLanguage("Denglisch"), "de-en");
    assert.equal(normalizeMemberLanguage("Taglish"), "tl-en");
    assert.equal(normalizeMemberLanguage("Chinglish"), "zh-en");
    assert.equal(memberLanguageLabel("es-en"), "Spanglish");

    // Region tags still collapse to the single language.
    assert.equal(normalizeMemberLanguage("es-MX"), "es");
    assert.equal(normalizeMemberLanguage("pt_BR"), "pt");

    const lines = memberLanguagePromptLines("es-en");
    assert.match(lines.join("\n"), /Write replies in Spanglish by default/);
    assert.match(lines.join("\n"), /cross-language mix \(Spanish \+ English\)/);
    assert.match(lines.join("\n"), /code-switch between both languages mid-sentence/);
    assert.equal(memberLanguagePromptLines("de").join("\n").includes("cross-language"), false);
  });

  it("persists, updates, and defaults a member's language", async () => {
    const teamId = `test-member-language-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    createTeam({ id: teamId, name: "Member Language Test Team" });
    try {
      await withTeam(teamId, async () => {
        const defaultMember = await createMember({
          id: "default-member",
          name: "Default Member",
          description: "Uses the default language.",
          model: "auto",
        });
        assert.equal(defaultMember.language, "en");
        assert.equal(readMember("default-member").language, "en");

        const spanishMember = await createMember({
          id: "spanish-member",
          name: "Spanish Member",
          description: "Replies in Spanish by default.",
          language: "es-MX",
          model: "auto",
        });
        assert.equal(spanishMember.language, "es");
        assert.equal(readMember("spanish-member").language, "es");

        const updated = await updateMember("default-member", { language: "fr" });
        assert.equal(updated.language, "fr");
        assert.equal(readMember("default-member").language, "fr");

        const reset = await updateMember("default-member", { language: "" });
        assert.equal(reset.language, "en");
      });
    } finally {
      try {
        deleteTeam(teamId);
      } catch {
        // Already cleaned up.
      }
    }
  });

  it("injects the member's default language into the member prompt", async () => {
    const teamId = `test-member-language-prompt-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    createTeam({ id: teamId, name: "Member Language Prompt Team" });
    try {
      await withTeam(teamId, async () => {
        await createMember({
          id: "german-member",
          name: "German Member",
          description: "Replies in German by default.",
          language: "de",
          model: "auto",
        });

        const context = await buildMemberContext("german-member");
        assert.match(context, /- Default language: German \(de\)/);
        assert.match(context, /## Language/);
        assert.match(context, /Write replies in German by default/);
        assert.match(context, /explicitly asks you to reply in a different language/);

        await createMember({
          id: "spanglish-member",
          name: "Spanglish Member",
          description: "Mixes Spanish and English by default.",
          language: "Spanglish",
          model: "auto",
        });
        assert.equal(readMember("spanglish-member").language, "es-en");
        const hybridContext = await buildMemberContext("spanglish-member");
        assert.match(hybridContext, /- Default language: Spanglish \(es-en\)/);
        assert.match(hybridContext, /Write replies in Spanglish by default/);
        assert.match(hybridContext, /cross-language mix \(Spanish \+ English\)/);
      });
    } finally {
      try {
        deleteTeam(teamId);
      } catch {
        // Already cleaned up.
      }
    }
  });

  it("exposes language controls in member settings, wizard, and API", () => {
    const page = readFileSync(join(projectRoot, "ui/public/index.html"), "utf8");
    assert.equal(page.includes('id="settings-language"'), true);
    assert.equal(page.includes('name="language"'), true);
    assert.equal(page.includes('id="mw-member-language"'), true);

    const client = readClientAppSource();
    assert.equal(client.includes("const MEMBER_LANGUAGES = ["), true);
    assert.equal(client.includes('label: "Spanglish", mix: "Spanish + English"'), true);
    assert.equal(client.includes('hybrid.label = "Cross-language mixes"'), true);
    assert.equal(client.includes("function fillMemberLanguageSelect"), true);
    assert.equal(client.includes("fillMemberLanguageSelect(settingsLanguage, e.language)"), true);
    assert.equal(client.includes('language: normalizeMemberLanguage(fd.get("language"))'), true);
    assert.equal(
      client.includes("language: normalizeMemberLanguage(memberWizardState.language)"),
      true,
    );

    const routes = readFileSync(join(projectRoot, "ui/routes/members.ts"), "utf8");
    assert.equal(routes.includes("language?: string;"), true);
    assert.equal(routes.includes("language: body.language,"), true);
  });
});

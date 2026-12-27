import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const agentsRoot = join(import.meta.dirname, "..");
const repoRoot = join(agentsRoot, "..");
const marketplaceRoot = process.env.TEAMS_MARKETPLACE_ROOT || join(repoRoot, "marketplace");
const read = (rel: string) => readFileSync(join(agentsRoot, rel), "utf8");

const rosterExtras = JSON.parse(read("extras/roster-extras.json")) as Array<{
  id: string;
  name: string;
  category: string;
  desc: string;
  skills: string[];
  apps: string[];
  prompts: string[];
  instructions: string;
}>;
const extrasById = new Map(rosterExtras.map((r) => [r.id, r]));

const AGENCY_HELPERS = [
  "personal-brand-assistant",
  "email-outreach-writer",
  "social-media-captioner",
  "ai-deck-builder",
  "sop-builder",
  "lead-magnet-helper",
  "blog-writer",
];

describe("Agents agency playbook", () => {
  it("ships specialized helpers as installable marketplace members and roster roles", () => {
    for (const id of AGENCY_HELPERS) {
      const dir = join(marketplaceRoot, "members", id);
      for (const file of ["member.yaml", "instructions.md", "permissions.yaml"]) {
        assert.ok(existsSync(join(dir, file)), `${id} should include ${file}`);
      }
      const yaml = readFileSync(join(dir, "member.yaml"), "utf8");
      assert.match(yaml, new RegExp(`^id: ${id}$`, "m"));
      const role = extrasById.get(id);
      assert.ok(role, `${id} should have roster copy`);
      assert.ok(role!.prompts.length >= 4, `${id} should give zero-prompt starters`);
      assert.ok(role!.instructions.length > 60, `${id} should carry a real briefing`);
      assert.ok(role!.skills.length >= 2);
      assert.ok(role!.apps.length >= 1);
    }
  });

  it("maps every starter template to a real roster agent", () => {
    const src = read("public/app.js");
    const block = src.slice(src.indexOf("const TEMPLATES = ["), src.indexOf("/* First-run guided tour"));
    const roleIds = [...block.matchAll(/roleId: '([a-z0-9-]+)'/g)].map((m) => m[1]!);
    assert.ok(roleIds.length >= 8, "expected a useful starter template library");
    for (const roleId of roleIds) {
      const inExtras = extrasById.has(roleId);
      const inMarketplace = existsSync(
        join(marketplaceRoot, "members", roleId, "member.yaml"),
      );
      assert.ok(inExtras || inMarketplace, `template role ${roleId} should resolve`);
    }
    for (const templateId of [
      "cold-email-sequence",
      "linkedin-authority-week",
      "pitch-deck-outline",
      "client-onboarding-sop",
      "lead-magnet-from-post",
    ]) {
      assert.ok(block.includes(`id: '${templateId}'`), `missing template ${templateId}`);
    }
  });

  it("renders a Templates view with hire-or-use modal and search/filter", () => {
    const src = read("public/app.js");
    assert.ok(src.includes("templates: 'Templates'"));
    assert.ok(src.includes("navItem('templates', 'Templates', 'spark')"));
    assert.ok(src.includes("if (v === 'templates') return renderTemplates();"));
    assert.ok(src.includes("function renderTemplates()"));
    assert.ok(src.includes('data-action="template-use"'));
    assert.ok(src.includes('data-form="template-use"'));
    assert.ok(src.includes("async function useTemplate(form)"));
    assert.ok(src.includes("state.drafts['chat:' + target] = tpl.prompt"));
    assert.ok(src.includes("if (t.dataset.filter === 'template') applyTemplateFilter();"));
    assert.ok(src.includes("if (state.view === 'templates') applyTemplateFilter();"));
    const styles = read("public/styles.css");
    assert.match(styles, /\.template-grid\s*\{/);
    assert.match(styles, /\.template-prompt\s*\{/);
  });

  it("includes a guided 'show me how to use it' tour that opens on first run", () => {
    const src = read("public/app.js");
    assert.ok(src.includes("const TOUR_STEPS = ["));
    const tourBlock = src.slice(src.indexOf("const TOUR_STEPS = ["), src.indexOf("const VIEW_TITLES"));
    const steps = [...tourBlock.matchAll(/eyebrow: 'Step \d/g)];
    assert.ok(steps.length >= 5, "tour should cover chat, briefing, Brain, apps, automations");
    assert.ok(src.includes("function tourModalHtml(m)"));
    assert.ok(src.includes("data-action=\"tour-next\""));
    assert.ok(src.includes("data-action=\"tour-open\""));
    assert.ok(src.includes("function hasSeenTour()"));
    assert.ok(src.includes("if (!hasSeenTour()) openModal({ type: 'tour', step: 0 });"));
    assert.ok(src.includes("Show me how to use it"));
    assert.ok(read("public/index.html").includes('id="i-help"'), "help icon symbol is served");
  });

  it("labels per-agent instructions as a briefing", () => {
    const src = read("public/app.js");
    assert.ok(src.includes("Edit briefing"));
    assert.ok(src.includes("Briefing (instructions)"));
    assert.ok(src.includes("ctx-brief-label"));
  });

  it("presents Agents as cloud-hosted and Teams as cloud-hosted or run locally", () => {
    const src = read("public/app.js");
    assert.ok(src.includes("Agents is cloud-hosted. Teams is cloud-hosted or can run locally on the same account."));
    assert.ok(src.includes("Cloud-hosted or run locally"));
    assert.ok(src.includes("Cloud-hosted or local."));
    assert.ok(src.includes("Cloud-hosted — sign in anywhere, nothing to install or maintain"));
    assert.ok(src.includes("Continue to Teams"));
    assert.ok(!src.includes("Teams in the cloud"));
    assert.ok(!src.includes("Continue to Teams Cloud"));
    assert.ok(!/export (?:your team|to run locally)/i.test(src));
  });

  it("shows reply time and credits without model names or USD cost", () => {
    const src = read("public/app.js");
    const block = src.slice(
      src.indexOf("function assistantMessageHtml(m)"),
      src.indexOf("function userMessageHtml(m)"),
    );
    assert.ok(block.includes("formatDuration(m.analytics.duration_ms)"));
    assert.ok(block.includes("creditsCost().agent_chat} credits"));
    assert.ok(!block.includes("analytics.model"));
    assert.ok(!block.includes("analytics.provider"));
    assert.ok(!block.includes("cost_usd"));
    assert.ok(!src.includes("function formatUsd("));
  });

  it("keeps apps that still need setup out of the apps an agent can use", () => {
    const src = read("public/app.js");
    assert.ok(src.includes("function appReadyForAgent(app)"));
    assert.ok(
      src.includes("appCatalog().filter((app) => appReadyForAgent(app))"),
      "default agent apps should only include connected, configured apps",
    );
    assert.ok(
      src.includes("appCatalog().filter((app) => !appNeedsSetup(app))"),
      "the 'Apps this agent can use' list should omit apps that need setup",
    );
    assert.ok(
      !src.includes("appCatalog().filter((app) => app.connected)"),
      "apps needing setup must not be offered by connected-only filters",
    );
    assert.ok(
      src.includes("if (!app || appNeedsSetup(app)) return '';"),
      "the agent apps panel should hide apps that need setup",
    );
  });
});

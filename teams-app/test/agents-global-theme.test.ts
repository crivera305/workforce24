import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";
import { readClientAsset } from "../ui/client-source.js";

const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");

const GLOBAL_THEME = "ui/client/styles/30-agents-global-theme.css";

describe("Agents global theme", () => {
  const page = () => read("ui/public/index.html");
  const theme = () => read(GLOBAL_THEME);
  const bundle = () => readClientAsset("styles.css").text;

  it("hoists the Agents tokens to :root and loads the Agents typefaces", () => {
    const css = theme();
    const rootBlock = css.match(/:root\s*\{([\s\S]*?)\n\}/);
    assert.ok(rootBlock, "expected a :root token block");
    for (const token of [
      "--ag-bg: #f6f7f4;",
      "--ag-surface: #ffffff;",
      "--ag-line: #e7e8e1;",
      "--ag-ink: #1f2a20;",
      "--ag-primary: #254731;",
      "--ag-font:",
      "--ag-serif:",
      "--ag-mono:",
      "--ag-r-pill: 999px;",
    ]) {
      assert.ok(rootBlock![1].includes(token), `${token} should be hoisted to :root`);
    }
    assert.match(css, /body,\s*body\.hs-app\s*\{[^}]*font-family:\s*var\(--ag-font\);/s);
    assert.match(css, /body,\s*body\.hs-app\s*\{[^}]*background:\s*var\(--ag-bg\);/s);
    assert.ok(
      bundle().includes("14. Member workspace legacy controls"),
      "theme part should be concatenated into styles.css",
    );
    const html = page();
    for (const font of [
      "/landing/fonts/Inter-var.woff2",
      "/landing/fonts/InstrumentSerif-400.woff2",
      "/landing/fonts/InstrumentSerif-400-italic.woff2",
      "/landing/fonts/JetBrainsMono-var.woff2",
    ]) {
      assert.ok(html.includes(`rel="preload" href="${font}"`), `index.html should preload ${font}`);
    }
    assert.doesNotMatch(html, /fonts\.googleapis|fonts\.gstatic/);
  });

  it("centers every in-app non-member view on the #f6f7f4 canvas at 1040px", () => {
    const css = theme();
    for (const id of [
      "#home-view",
      "#knowledge-base-view",
      "#memory-view",
      "#workflows-view",
      "#schedules-view",
      "#executions-view",
      "#workspace-apps-view",
      "#workspace-marketplace-view",
      "#execution-view",
      "#workflow-view",
      "#workflow-new-view",
      "#member-new-view",
      "#team-settings-view",
      "#admin-view",
      "#builder-view",
    ]) {
      assert.ok(css.includes(id), `${id} should be styled by the global Agents theme`);
    }
    assert.match(css, /\.hs-main-canvas\s*\{[^}]*background:\s*var\(--ag-bg\);/s);
    assert.match(css, /\.hs-main-canvas > main\s*\{[^}]*max-width:\s*1040px;/s);
    assert.match(css, /#home-view,\s*\n\s*#workflows-view,[\s\S]*?max-width:\s*1040px;/);
  });

  it("restyles shared buttons, inputs, cards, tables, and dialogs with the Agents primitives", () => {
    const css = theme();
    assert.match(css, /\.primary\s*\{[^}]*background:\s*var\(--ag-primary\);[^}]*border-radius:\s*var\(--ag-r-pill\);/s);
    assert.match(css, /\.ghost\s*\{[^}]*border:\s*1px solid var\(--ag-line\);[^}]*border-radius:\s*var\(--ag-r-sm\);/s);
    assert.match(css, /\.panel\s*\{[^}]*border:\s*1px solid var\(--ag-line\);[^}]*border-radius:\s*14px;/s);
    assert.match(css, /\.item\s*\{[^}]*border:\s*1px solid var\(--ag-line\);[^}]*border-radius:\s*14px;/s);
    assert.match(css, /input:not\(\[type="checkbox"\]\)[\s\S]*?border:\s*1px solid var\(--ag-line\);[^}]*border-radius:\s*var\(--ag-r-sm\);/s);
    assert.match(css, /\.exec-modal[\s\S]*?border-radius:\s*20px;/);
    assert.match(css, /\.eyebrow\s*\{[^}]*font-family:\s*var\(--ag-mono\);[^}]*text-transform:\s*uppercase;/s);
  });

  it("gives each major dashboard and detail page Agents feature styling", () => {
    const css = theme();
    const expectations: Array<[string, RegExp]> = [
      ["home KPIs", /#home-view \.kpi-value\s*\{[^}]*font-family:\s*var\(--ag-serif\);/s],
      ["knowledge base heading", /:is\(#knowledge-base-view, #memory-view\) \.kb-title\s*\{[^}]*font-family:\s*var\(--ag-serif\);/s],
      ["workflow/executions headings", /:is\(\s*#workflows-view,\s*#schedules-view,\s*#executions-view\s*\) > \.panel > \.panel-head h2\s*\{[^}]*font-family:\s*var\(--ag-serif\);/s],
      ["apps cards", /\.ws-app-card\s*\{[^}]*border-radius:\s*14px;/s],
      ["execution detail", /#execution-view \.exec-detail-title-row h2\s*\{[^}]*font-family:\s*var\(--ag-serif\);/s],
      ["workflow studio", /#workflow-view \.wf-studio-title\s*\{[^}]*font-family:\s*var\(--ag-serif\);/s],
      ["member wizard", /#member-new-view :is\(\.member-wizard-choice, \.member-wizard-toggle-row\)\s*\{/],
      ["team settings", /#team-settings-view :is\(\.settings-page-heading h2, \.providers-panel-heading h2, \.priority-panel-head h2\)\s*\{[^}]*font-family:\s*var\(--ag-serif\);/s],
      ["admin compliance", /#admin-compliance-panel \.compliance-hero\s*\{/],
      ["builder studio", /#builder-view :is\(\.builder-chat-pane, \.builder-right-pane\)\s*\{[^}]*border-radius:\s*14px;/s],
    ];
    for (const [label, pattern] of expectations) {
      assert.match(css, pattern, `${label} should use the Agents design rules`);
    }
  });

  it("closes remaining legacy gaps in the member workspace", () => {
    const css = theme();
    assert.match(css, /#member-view \.mw-instr-tabs\s*\{[^}]*background:\s*var\(--ag-surface-2\);[^}]*border-radius:\s*var\(--ag-r-sm\);/s);
    assert.match(css, /#member-view \.mw-instr-tab\.active\s*\{[^}]*color:\s*var\(--ag-ink\);/s);
    assert.match(css, /#member-view \.mw-instr-path-bar\s*\{[^}]*border:\s*1px solid var\(--ag-line\);/s);
    assert.match(css, /\.mw-slash-menu\s*\{[^}]*background:\s*var\(--ag-surface\);[^}]*border-radius:\s*14px;/s);
    assert.match(css, /\.mw-prompt-modal-search-wrap\s*\{[^}]*border:\s*1px solid var\(--ag-line\);/s);
    assert.match(css, /\.mw-prompt-modal-badge\.is-rec\s*\{[^}]*background:\s*var\(--ag-success-bg\);/s);
    assert.match(css, /#member-view :is\(\.emp-exec-table-wrap, \.emp-analytics-table-wrap\)\s*\{[^}]*border-radius:\s*14px;/s);
  });

  it("themes the team files browser and re-skins the lander/onboarding dark card", () => {
    const css = theme();
    assert.match(
      css,
      /#team-settings-view #team-files-panel\.gh-files-panel\s*\{[^}]*--gh-border:\s*var\(--ag-line\);[^}]*border-radius:\s*14px !important;/s,
    );
    assert.match(
      css,
      /#team-settings-view \.onboarding-page \.onboarding-setup-title\s*\{[^}]*font-family:\s*var\(--ag-serif\);[^}]*color:\s*var\(--ag-ink\);/s,
    );
    assert.match(
      css,
      /#team-settings-view \.onboarding-page \.onboarding-step-link\s*\{[^}]*color:\s*var\(--ag-primary\);/s,
    );
    assert.match(
      css,
      /#team-settings-view \.onboarding-page :is\(\.hp-field input, \.hp-field select, \.team-app-config input, \.team-app-config select, \.team-app-config textarea\)\s*\{[^}]*background:\s*var\(--ag-surface\);/s,
    );
    assert.match(
      css,
      /#team-settings-view \.lander-panel h2\s*\{[^}]*font-family:\s*var\(--ag-serif\);/s,
    );
    assert.match(
      css,
      /#team-settings-view \.lander-how-tab\.is-active\s*\{[^}]*border-color:\s*var\(--ag-primary\);/s,
    );
  });
});

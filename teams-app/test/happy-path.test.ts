import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";

const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");

describe("simplified team onboarding", () => {
  it("renders one compact onboarding panel with no lander, demos, or happy-path clutter", () => {
    const page = read("ui/public/index.html");
    assert.equal(page.includes('id="team-onboarding-panel"'), true);
    assert.equal(page.includes('id="team-onboarding-body"'), true);
    assert.equal(page.includes('id="onboarding-total-label"'), true);
    assert.equal(page.includes('id="onboarding-total-bar"'), true);
    assert.equal(page.includes('id="onboarding-dont-show"'), true);
    assert.equal(page.includes("data-onboarding-continue"), true);
    assert.match(
      page,
      /<h2 class="onboarding-setup-title" id="team-onboarding-setup-title">Welcome to your <em>new team<\/em><\/h2>/,
    );
    assert.equal(page.includes("Four quick steps to get your team running."), true);
    assert.equal(page.includes("0 of 4 steps done"), true);
    assert.equal(page.includes('aria-valuemax="4"'), true);

    // Ornamental lander, example tabs, how-it-works bands, and member
    // happy-path sections are gone from the onboarding page.
    for (const removed of [
      'id="team-lander-panel"',
      'id="team-lander-more-panel"',
      'id="happy-path-home"',
      "lander-how",
      "lander-example",
      "lander-future",
      "How Teams work",
      "Build your AI workforce",
      "Set up your team in a few minutes",
      "Team Settings",
      "Member Settings",
    ]) {
      assert.equal(page.includes(removed), false, `onboarding should not include ${removed}`);
    }

    const onboardingStart = page.indexOf('id="team-onboarding-panel"');
    const filesStart = page.indexOf('id="team-files-panel"');
    assert.equal(onboardingStart > 0, true);
    assert.equal(filesStart > onboardingStart, true);
    const panel = page.slice(onboardingStart, filesStart);
    assert.equal(panel.includes("team-lander"), false);
    assert.equal(panel.includes("happy-path"), false);
    assert.equal(panel.includes("onboarding-section"), false);
  });

  it("wires onboarding to one panel and minimal four-step progress", () => {
    const team = read("ui/client/app/13-providers-and-team-settings.js");
    assert.equal(
      team.includes('onboarding: { panels: ["team-onboarding-panel"], title: "Onboarding", navId: "hs-nav-onboarding" }'),
      true,
    );
    assert.equal(team.includes("async function renderTeamOnboardingPanel(payload)"), true);
    assert.equal(team.includes("async function loadOnboardingProgress(payload)"), true);
    assert.equal(team.includes("function finishOnboardingAndContinue()"), true);
    assert.equal(team.includes("await renderTeamOnboardingPanel(payload)"), true);
    assert.equal(team.includes('if (adminPage === "onboarding")'), true);
    assert.equal(team.includes("renderHappyPathHome"), false);
    assert.equal(team.includes("happyPathRunPendingPrompt"), false);
    assert.equal(team.includes('title: "Connect AI"'), true);
    assert.equal(team.includes('title: "Add a teammate"'), true);
    assert.equal(team.includes('title: "Add an app"'), true);
    assert.equal(team.includes("Connect a tool your team uses so members can take real actions."), true);
    assert.equal(team.includes('title: "Go live"'), true);
    assert.equal(team.includes('href: teamHash("/settings")'), true);
    assert.equal(team.includes('href: teamHash(membersExist ? "/members" : "/members/new")'), true);
    assert.equal(team.includes('href: teamHash("/apps/install")'), true);
    assert.equal(team.includes('action: "Add app"'), true);
    assert.equal(team.includes('href: teamHash("/workflows")'), true);
    assert.equal(team.includes('const enabledApps = settings.enabled_apps || [];'), true);
    assert.equal(team.includes('const appAdded = enabledApps.length > 0;'), true);
    assert.equal(team.includes("onboarding-checks"), false);
    assert.equal(team.includes("onboarding-step-actions"), false);
    assert.equal(team.includes("const onboardingTotals = { setupDone: 0, setupTotal: 4 };"), true);
    assert.equal(team.includes("updateOnboardingTotalProgress();"), true);

    // Rendered step markup: number, title, one-line summary, one action link.
    const panel = team.slice(team.indexOf("async function renderTeamOnboardingPanel(payload)"));
    assert.equal(panel.includes('class="onboarding-steps"'), true);
    assert.equal(panel.includes("onboarding-step-copy"), true);
    assert.equal(panel.includes("onboarding-step-summary"), true);
    assert.equal(panel.includes("onboarding-step-link"), true);
    assert.equal(panel.includes("onboarding-checks"), false);
    assert.equal(panel.includes("onboarding-check-mark"), false);
    assert.equal(panel.includes("onboarding-step-head"), false);
  });

  it("keeps onboarding routing, dismiss state, sidebar order, and dashboard link", () => {
    const team = read("ui/client/app/13-providers-and-team-settings.js");
    assert.equal(team.includes("function onboardingDismissKey"), true);
    assert.equal(team.includes("function isOnboardingDismissed"), true);
    assert.equal(team.includes("function setOnboardingDismissed"), true);
    assert.equal(team.includes('document.getElementById("onboarding-dont-show")'), true);
    assert.equal(team.includes('navigate(teamHash("/home"))'), true);
    assert.equal(team.includes('link.href = workspaceHashFor(`/${key}`)'), true);
    assert.equal(team.includes('document.getElementById("dash-open-onboarding")'), true);

    const admin = read("ui/client/app/14-admin.js");
    assert.equal(admin.includes("teamSettingsMatch = rest.match(/^\\/(settings|users|files|onboarding)$/)"), true);
    assert.equal(admin.includes("isOnboardingDismissed()"), true);
    assert.equal(admin.includes('history.replaceState(null, "", teamHash("/onboarding"))'), true);

    const nav = read("ui/client/app/18-chat-submit-and-workflow-actions.js");
    assert.equal(nav.includes("[data-onboarding-continue]"), true);
    assert.equal(nav.includes("finishOnboardingAndContinue()"), true);
    assert.equal(
      nav.slice(nav.indexOf("hs-nav-onboarding")).includes('navigate(workspaceHashFor("/onboarding"))'),
      true,
    );
    assert.equal(
      nav.slice(nav.indexOf("dash-open-onboarding")).includes('navigate(workspaceHashFor("/onboarding"))'),
      true,
    );

    const page = read("ui/public/index.html");
    const navStart = page.indexOf('id="hs-workspace-nav"');
    const sidebarNav = page.slice(navStart, page.indexOf("</nav>", navStart));
    assert.equal(sidebarNav.indexOf('id="hs-nav-onboarding"') >= 0, true);
    assert.equal(sidebarNav.indexOf('id="hs-nav-home"') > sidebarNav.indexOf('id="hs-nav-onboarding"'), true);
  });

  it("offers an Add app entry point on the team Home dashboard", () => {
    const page = read("ui/public/index.html");
    const homeStart = page.indexOf('id="home-view"');
    const home = page.slice(homeStart, page.indexOf('id="members-view"', homeStart));
    assert.equal(home.includes('id="dash-add-app"'), true);
    assert.match(home, /<a class="primary small" href="#" id="dash-add-app">Add app<\/a>/);

    const nav = read("ui/client/app/18-chat-submit-and-workflow-actions.js");
    const addAppStart = nav.indexOf('document.getElementById("dash-add-app")');
    assert.ok(addAppStart > 0, "Home Add app click handler should exist");
    const handler = nav.slice(addAppStart, addAppStart + 280);
    assert.equal(handler.includes('navigate(workspaceHashFor("/apps/install"))'), true);

    const dashboard = read("ui/client/app/02-dashboard.js");
    assert.equal(
      dashboard.includes('setKpi("kpi-apps-sub", apps.length ? "Connectable by members" : "Add an app to get started");'),
      true,
    );
  });

  it("styles the simplified onboarding page in the Agents design language", () => {
    const css = read("ui/client/styles/30-agents-global-theme.css");
    assert.match(
      css,
      /#team-settings-view \.onboarding-page \.onboarding-setup-title\s*\{[^}]*font-family:\s*var\(--ag-serif\);[^}]*color:\s*var\(--ag-ink\);/s,
    );
    assert.match(css, /#team-settings-view \.onboarding-page \.onboarding-steps\s*\{[^}]*grid-template-columns:\s*1fr;/s);
    assert.match(css, /#team-settings-view \.onboarding-page \.onboarding-step\s*\{[^}]*display:\s*flex;/s);
    assert.match(
      css,
      /#team-settings-view \.onboarding-page \.onboarding-step-link\s*\{[^}]*border-radius:\s*var\(--ag-r-pill\);[^}]*color:\s*var\(--ag-primary\);/s,
    );
    assert.match(
      css,
      /#team-settings-view \.onboarding-page \.onboarding-step-copy \.onboarding-step-summary\s*\{[^}]*color:\s*var\(--ag-muted\);/s,
    );
  });
});

describe("member wizard and proactive prompts", () => {
  it("streamlines the member wizard to role, AI, app, and review", () => {
    const page = read("ui/public/index.html");
    assert.equal(page.includes('id="mw-member-provider"'), true);
    assert.equal(page.includes('id="mw-member-model"'), true);
    assert.equal(page.includes('data-mw-step="0"'), true);
    assert.equal(page.includes('data-mw-step="3"'), true);
    assert.equal(page.includes('data-mw-step="4"'), false);
    assert.equal(page.includes('data-mw-step="5"'), false);

    const wizard = read("ui/client/app/12-navigation-and-member-wizard.js");
    assert.equal(wizard.includes('const MW_STEP_LABELS = ["Role", "AI", "App", "Review"]'), true);
    assert.equal(wizard.includes('const MW_REVIEW_STEP = 3'), true);
    assert.equal(wizard.includes("provider: memberWizardState.provider"), true);
    assert.equal(wizard.includes("model:"), true);
    assert.equal(wizard.includes("Enable & open chat"), true);
    assert.equal(
      wizard.includes("navigate(teamHash(`/members/${encodeURIComponent(id)}/chat`))"),
      true,
    );
    assert.equal(wizard.includes("resetMemberPromptPicker();"), true);

    const bindings = read("ui/client/app/15-refresh-and-admin-bindings.js");
    assert.equal(bindings.includes("mwEls.provider?.addEventListener"), true);
    assert.equal(bindings.includes("mwEls.model?.addEventListener"), true);
  });

  it("opens proactive prompts by default on the member chat home", () => {
    const picker = read("ui/client/app/19c-member-prompt-picker.js");
    assert.equal(picker.includes("function memberPromptPickerProactivityPanelHtml"), true);
    assert.equal(picker.includes("panel.innerHTML = memberPromptPickerProactivityPanelHtml();"), true);
    assert.equal(picker.includes("renderMemberProactivityResults();"), true);
    assert.equal(picker.includes("data-mw-prompt-type"), false);
  });
});
